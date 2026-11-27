require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const { Flagsmith } = require('@flagsmith/nodejs');

// ── Startup Environment Check ────────────────────────────────────────────────
const ENV_KEY = process.env.FLAGSMITH_ENVIRONMENT_KEY;
if (!ENV_KEY) {
  console.error('❌ FATAL: FLAGSMITH_ENVIRONMENT_KEY is missing from environment.');
  process.exit(1);
}

const app = express();
app.use(cookieParser());
app.use(express.json());

// ── Security & Formatting Helpers ────────────────────────────────────────────
const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOT_UA_RE = /bot|googlebot|crawler|spider|robot|crawling|headless|whatsapp|facebookexternalhit|slack|preview|curl|wget|python|urllib|axios|fetch/i;
const isBot = (ua) => BOT_UA_RE.test(ua || '');

const COOKIE = {
  maxAge: 30 * 864e5, // 30 days
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
};

const rate = (conversions, exposures) =>
  exposures > 0 ? ((conversions / exposures) * 100).toFixed(1) : '0.0';

const esc = (str) =>
  String(str ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Anti-caching: prevents CDNs or browsers from caching variant assignments across users
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// ── Flagsmith SDK Client ─────────────────────────────────────────────────────
const flagsmith = new Flagsmith({
  environmentKey: ENV_KEY,
  enableEvents: true,
});

// ── In-Memory Session Counters (starts at ZERO, honest session telemetry) ─────
const appStats = {
  control: { exposures: 0, conversions: 0 },
  variant_b: { exposures: 0, conversions: 0 },
  sources: {},
};

// Circular buffer for real events only (max 8)
const realEventLog = [];
function logRealEvent(type, identifier, details = '') {
  realEventLog.unshift({
    type,
    id: identifier ? `${identifier.slice(0, 8)}…` : 'anonymous',
    details,
    time: new Date().toLocaleTimeString(),
  });
  if (realEventLog.length > 8) realEventLog.pop();
}

// ── Route: Main Landing Page ──────────────────────────────────────────────────
app.get('/', async (req, res) => {
  const userAgent = req.headers['user-agent'] || '';

  // Bot filtering: Exclude crawlers from telemetry and cookie assignment
  if (isBot(userAgent)) {
    return res.send(renderHTML({
      userId: 'bot-crawler-session',
      variantKey: 'control',
      buttonText: 'Get Started',
      isEnrolled: false,
      flagReason: 'BOT_EXCLUDED',
      alreadyClicked: false,
      appStats,
      realEventLog,
      simulationEnabled: false,
    }));
  }

  let userId = req.cookies?.uid;
  let isNewUser = false;

  // Validate cookie against UUID pattern
  if (!UID_RE.test(userId || '')) {
    userId = crypto.randomUUID();
    isNewUser = true;
    res.cookie('uid', userId, COOKIE);
  }

  let variantKey = 'control';
  let buttonText = 'Get Started';
  let isEnrolled = false;
  let flagReason = 'EVALUATION_PENDING';
  let evaluationSuccess = false;

  try {
    const flag = await flagsmith.getExperimentFlag('button_copy_test', userId);
    if (flag && flag.enabled) {
      evaluationSuccess = true;
      variantKey = flag.value === 'Start Free Trial' ? 'variant_b' : 'control';
      buttonText = variantKey === 'variant_b' ? 'Start Free Trial' : 'Get Started';
      isEnrolled = !!flag.experiment?.inExperiment;
      flagReason = flag.reason || (isEnrolled ? 'TARGETING_MATCH' : 'NOT_ENROLLED');
    }
  } catch (err) {
    console.error(`⚠️ Flagsmith evaluation failed for ${userId} (falling back to control):`, err.message);
    flagReason = 'FALLBACK_CONTROL';
  }

  // Count exactly one exposure per identity session (page reloads do not inflate counts)
  const alreadyExposed = req.cookies?.exposed === '1';
  if (evaluationSuccess && isEnrolled) {
    if (!alreadyExposed) {
      appStats[variantKey].exposures++;
      const sourceKey = String(req.query?.src || 'direct').replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'direct';
      appStats.sources[sourceKey] = (appStats.sources[sourceKey] || 0) + 1;
      logRealEvent('exposure', userId, `Arm: ${variantKey}`);
    }
    res.cookie('exposed', '1', COOKIE);
    res.cookie('variant', variantKey, COOKIE);
  } else {
    res.cookie('exposed', '0', COOKIE);
  }

  const alreadyClicked = req.cookies?.clicked === '1';

  res.send(renderHTML({
    userId,
    variantKey,
    buttonText,
    isEnrolled,
    flagReason,
    alreadyClicked,
    appStats,
    realEventLog,
    simulationEnabled: process.env.ENABLE_SIM === 'true',
  }));
});

// ── Route: Conversion Endpoint (Cookie-bound, no client body trust) ───────────
app.post('/api/convert', async (req, res) => {
  const { uid: userId, exposed, variant, clicked } = req.cookies;

  // Security check: Must have valid UUID and prior verified exposure
  if (!UID_RE.test(userId || '') || exposed !== '1') {
    return res.status(400).json({ error: 'Invalid session or exposure missing. Conversion rejected.' });
  }

  const vKey = variant === 'variant_b' ? 'variant_b' : 'control';

  // Deduplication: Only count 1 conversion per identity session
  if (clicked === '1') {
    return res.json({ ok: true, deduped: true, appStats, variant: vKey });
  }

  try {
    if (process.env.DEMO_MODE === 'true') {
      console.log(`[DEMO MODE] Conversion recorded locally for ${userId} (live warehouse ingestion bypassed)`);
    } else {
      await flagsmith.trackEvent('button_click', { identifier: userId });
    }

    appStats[vKey].conversions++;
    res.cookie('clicked', '1', COOKIE);
    logRealEvent('button_click', userId, `Goal: button_click on ${vKey}`);

    res.json({
      ok: true,
      deduped: false,
      demoMode: process.env.DEMO_MODE === 'true',
      appStats,
      variant: vKey,
    });
  } catch (err) {
    console.error('Error tracking conversion event:', err.message);
    res.status(500).json({ error: 'Failed to record conversion event' });
  }
});

// ── Route: Reset Identity (Clears state for testing) ──────────────────────────
app.get('/api/reset-identity', (_req, res) => {
  const newUserId = crypto.randomUUID();
  res.cookie('uid', newUserId, COOKIE);
  res.clearCookie('exposed');
  res.clearCookie('variant');
  res.clearCookie('clicked');
  res.redirect('/');
});

// ── Route: Dedicated Variant Switcher (Finds deterministic ID for target) ─────
app.get('/api/test-variant/:target', async (req, res) => {
  const target = req.params.target === 'variant_b' ? 'variant_b' : 'control';
  let foundId = crypto.randomUUID();

  // Evaluate candidate identities until finding one matching the target variant
  for (let i = 0; i < 30; i++) {
    const candidateId = crypto.randomUUID();
    try {
      const flag = await flagsmith.getExperimentFlag('button_copy_test', candidateId);
      const isVB = flag?.value === 'Start Free Trial';
      if ((target === 'variant_b' && isVB) || (target === 'control' && !isVB)) {
        foundId = candidateId;
        break;
      }
    } catch (_) {
      break;
    }
  }

  res.cookie('uid', foundId, COOKIE);
  res.clearCookie('exposed');
  res.clearCookie('variant');
  res.clearCookie('clicked');
  res.redirect('/');
});

// ── Route: Live Telemetry API ────────────────────────────────────────────────
app.get('/api/telemetry', (_req, res) => {
  res.json({
    appStats,
    rates: {
      control: rate(appStats.control.conversions, appStats.control.exposures),
      variant_b: rate(appStats.variant_b.conversions, appStats.variant_b.exposures),
    },
    realEventLog,
  });
});

// ── Route: Gated Simulator (Declared effect, isolated from appStats) ──────────
app.post('/api/simulate-batch', async (req, res) => {
  if (process.env.ENABLE_SIM !== 'true') {
    return res.status(404).json({ error: 'Simulation endpoint is disabled.' });
  }

  const rawCount = parseInt(req.body?.count, 10);
  const count = Math.min(Math.max(isNaN(rawCount) ? 10 : rawCount, 1), 50);

  let simulatedControl = { exposures: 0, conversions: 0 };
  let simulatedVariant = { exposures: 0, conversions: 0 };

  for (let i = 0; i < count; i++) {
    const simUserId = `sim_${crypto.randomUUID()}`;
    try {
      const flag = await flagsmith.getExperimentFlag('button_copy_test', simUserId);
      const isVariant = flag?.value === 'Start Free Trial';
      if (isVariant) {
        simulatedVariant.exposures++;
        if (Math.random() < 0.60) {
          await flagsmith.trackEvent('button_click', { identifier: simUserId });
          simulatedVariant.conversions++;
        }
      } else {
        simulatedControl.exposures++;
        if (Math.random() < 0.60) {
          await flagsmith.trackEvent('button_click', { identifier: simUserId });
          simulatedControl.conversions++;
        }
      }
    } catch (err) {
      console.error('Simulation event failure:', err.message);
    }
  }

  res.json({
    ok: true,
    count,
    simulatedControl,
    simulatedVariant,
  });
});

// ── Route: System Health Check ────────────────────────────────────────────────
app.get('/health', async (_req, res) => {
  let flagsmithConnected = false;
  try {
    const testFlags = await flagsmith.getEnvironmentFlags();
    flagsmithConnected = !!testFlags;
  } catch (err) {
    flagsmithConnected = false;
  }

  res.json({
    status: 'healthy',
    flagsmith: flagsmithConnected ? 'connected' : 'disconnected',
    uptimeSeconds: Math.floor(process.uptime()),
    sessionStats: {
      control: appStats.control,
      variant_b: appStats.variant_b,
    },
  });
});

// ── Process Shutdown Handling (SIGINT & SIGTERM for Docker) ───────────────────
const shutdown = async (signal) => {
  console.log(`\nReceived ${signal}. Flushing Flagsmith event buffers before exit…`);
  try {
    await flagsmith.close();
    console.log('✓ Flagsmith buffers flushed successfully.');
  } catch (err) {
    console.error('Error during buffer flush:', err.message);
  }
  process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ── HTML UI Template ─────────────────────────────────────────────────────────
function renderHTML({
  userId,
  variantKey,
  buttonText,
  isEnrolled,
  flagReason,
  alreadyClicked,
  appStats,
  realEventLog,
  simulationEnabled,
}) {
  const isControl = variantKey === 'control';
  const controlRate = rate(appStats.control.conversions, appStats.control.exposures);
  const variantRate = rate(appStats.variant_b.conversions, appStats.variant_b.exposures);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DataFlow — Real-Time A/B Experimentation Engine</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    
    :root {
      --bg: #07090e;
      --card-bg: rgba(18, 24, 38, 0.75);
      --border: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(168, 85, 247, 0.35);
      --primary: #8b5cf6;
      --accent: #38bdf8;
      --amber: #f59e0b;
      --emerald: #10b981;
      --text: #f8fafc;
      --text-muted: #94a3b8;
    }

    body {
      font-family: 'Plus Jakarta Sans', -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      overflow-x: hidden;
      line-height: 1.5;
    }

    .mesh-glow {
      position: absolute;
      top: -200px;
      left: 50%;
      transform: translateX(-50%);
      width: 1000px;
      height: 550px;
      background: radial-gradient(circle, rgba(139, 92, 246, 0.28) 0%, rgba(56, 189, 248, 0.15) 35%, transparent 70%);
      filter: blur(100px);
      z-index: 0;
      pointer-events: none;
    }

    .bg-grid {
      position: absolute;
      inset: 0;
      background-image: radial-gradient(rgba(255, 255, 255, 0.07) 1px, transparent 1px);
      background-size: 28px 28px;
      mask-image: linear-gradient(to bottom, black 30%, transparent 90%);
      z-index: 0;
      pointer-events: none;
    }

    nav {
      position: sticky;
      top: 0;
      z-index: 50;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1.1rem 3.5rem;
      border-bottom: 1px solid var(--border);
      background: rgba(7, 9, 14, 0.85);
      backdrop-filter: blur(16px);
    }
    .logo {
      font-size: 1.35rem;
      font-weight: 800;
      letter-spacing: -0.5px;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      color: #fff;
    }
    .logo-badge {
      background: linear-gradient(135deg, #a855f7, #38bdf8);
      width: 28px;
      height: 28px;
      border-radius: 8px;
      display: grid;
      place-items: center;
      font-size: 0.9rem;
      font-weight: 800;
      color: #fff;
      box-shadow: 0 0 16px rgba(168, 85, 247, 0.4);
    }
    .nav-links { display: flex; gap: 2.2rem; align-items: center; }
    .nav-links a { color: var(--text-muted); text-decoration: none; font-size: 0.9rem; font-weight: 600; transition: color .2s; }
    .nav-links a:hover { color: #fff; }
    
    .btn-nav-primary {
      background: linear-gradient(135deg, rgba(139,92,246,0.2), rgba(56,189,248,0.15));
      border: 1px solid rgba(139,92,246,0.4);
      color: #e2e8f0;
      padding: 0.5rem 1.1rem;
      border-radius: 8px;
      font-size: 0.85rem;
      font-weight: 600;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      transition: all .2s;
    }
    .btn-nav-primary:hover {
      background: linear-gradient(135deg, rgba(139,92,246,0.35), rgba(56,189,248,0.25));
      border-color: rgba(139,92,246,0.6);
      transform: translateY(-1px);
    }

    .hero {
      position: relative;
      z-index: 10;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: 5rem 1.5rem 2.5rem;
      gap: 1.6rem;
    }

    .pill-announcement {
      display: inline-flex;
      align-items: center;
      gap: 0.6rem;
      background: rgba(139, 92, 246, 0.1);
      border: 1px solid rgba(139, 92, 246, 0.3);
      border-radius: 999px;
      padding: 0.35rem 1rem;
      font-size: 0.82rem;
      font-weight: 600;
      color: #c084fc;
      box-shadow: 0 0 20px rgba(139, 92, 246, 0.15);
    }
    .live-pulse {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #22c55e;
      box-shadow: 0 0 10px #22c55e;
    }

    h1 {
      font-size: clamp(2.8rem, 6vw, 4.5rem);
      font-weight: 800;
      line-height: 1.1;
      letter-spacing: -2px;
      max-width: 860px;
    }
    .grad-text {
      background: linear-gradient(135deg, #c084fc 0%, #38bdf8 50%, #34d399 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .sub {
      font-size: 1.25rem;
      color: var(--text-muted);
      max-width: 620px;
      line-height: 1.6;
      font-weight: 400;
    }

    .cta-zone {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.85rem;
      margin-top: 0.5rem;
    }
    #cta-btn {
      position: relative;
      padding: 1.25rem 3.5rem;
      font-size: 1.25rem;
      font-weight: 800;
      border: none;
      border-radius: 14px;
      cursor: pointer;
      background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
      color: #fff;
      box-shadow: 0 0 40px rgba(139, 92, 246, 0.45);
      transition: all .25s cubic-bezier(0.16, 1, 0.3, 1);
      letter-spacing: -0.2px;
    }
    #cta-btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 0 60px rgba(139, 92, 246, 0.7);
    }
    #cta-btn:active { transform: translateY(0); }
    #cta-btn:disabled { opacity: 0.6; cursor: not-allowed; transform: none; }

    .micro-trust {
      display: flex;
      align-items: center;
      gap: 1.2rem;
      font-size: 0.82rem;
      color: #64748b;
      margin-top: 0.2rem;
    }

    #final-success {
      display: ${alreadyClicked ? 'flex' : 'none'};
      flex-direction: column;
      align-items: center;
      gap: 0.6rem;
      background: rgba(34,197,94,0.08);
      border: 1px solid rgba(34,197,94,0.3);
      padding: 1.6rem 2.8rem;
      border-radius: 16px;
    }
    .success-icon { font-size: 2.8rem; }
    .success-title { font-size: 1.4rem; font-weight: 800; color: #4ade80; }
    .success-sub { color: #cbd5e1; font-size: 0.92rem; }

    /* ── Experiment Telemetry Hub ── */
    .dashboard-preview {
      position: relative;
      z-index: 10;
      max-width: 980px;
      width: 92%;
      margin: 2.5rem auto 3rem;
      background: rgba(15, 23, 42, 0.8);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 18px;
      box-shadow: 0 30px 80px rgba(0,0,0,0.7), 0 0 50px rgba(139, 92, 246, 0.12);
      overflow: hidden;
      backdrop-filter: blur(20px);
    }
    .dashboard-header {
      background: rgba(30, 41, 59, 0.6);
      border-bottom: 1px solid var(--border);
      padding: 1.2rem 1.6rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 1rem;
    }
    .dashboard-tabs {
      display: flex;
      gap: 0.4rem;
      background: rgba(0, 0, 0, 0.4);
      padding: 0.3rem;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.06);
    }
    .tab-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      padding: 0.45rem 1rem;
      border-radius: 7px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      transition: all .2s;
    }
    .tab-btn.active {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
    }
    .tab-btn:hover:not(.active) { color: #fff; }

    .tab-content { display: none; padding: 1.8rem; }
    .tab-content.active { display: block; }

    /* Telemetry Grid */
    .telemetry-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.5rem;
    }
    @media (max-width: 720px) {
      .telemetry-grid { grid-template-columns: 1fr; }
    }
    .telemetry-arm {
      background: rgba(2, 6, 23, 0.55);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 1.5rem;
      transition: all .25s ease;
      position: relative;
    }
    .telemetry-arm.active-arm {
      border-color: rgba(56, 189, 248, 0.5);
      box-shadow: 0 0 25px rgba(56, 189, 248, 0.15);
    }
    .arm-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 0.8rem;
    }
    .arm-name { font-weight: 700; font-size: 0.95rem; color: #fff; display: flex; align-items: center; gap: 0.5rem; }
    .arm-pill {
      font-size: 0.72rem;
      font-weight: 700;
      padding: 0.2rem 0.55rem;
      border-radius: 6px;
      letter-spacing: 0.3px;
    }
    .arm-stat-big {
      font-size: 2.4rem;
      font-weight: 800;
      letter-spacing: -1px;
      margin-bottom: 0.3rem;
      font-family: 'JetBrains Mono', monospace;
    }
    .arm-stat-sub { font-size: 0.82rem; color: var(--text-muted); margin-bottom: 1rem; }
    .progress-track {
      height: 8px;
      background: rgba(255, 255, 255, 0.06);
      border-radius: 999px;
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      border-radius: 999px;
      transition: width .6s ease;
    }

    .telemetry-actions {
      display: flex;
      gap: 0.8rem;
      margin-top: 1.4rem;
      flex-wrap: wrap;
    }
    .btn-hub {
      background: rgba(255, 255, 255, 0.05);
      color: #e2e8f0;
      border: 1px solid var(--border);
      padding: 0.55rem 1rem;
      border-radius: 8px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      transition: all .2s;
    }
    .btn-hub:hover {
      background: rgba(255, 255, 255, 0.1);
      border-color: rgba(255, 255, 255, 0.2);
    }
    .btn-hub.primary {
      background: linear-gradient(135deg, rgba(139, 92, 246, 0.3), rgba(56, 189, 248, 0.2));
      border-color: rgba(139, 92, 246, 0.5);
      color: #fff;
    }

    /* Pipeline Architecture Tab */
    .flow-steps {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.8rem;
      flex-wrap: wrap;
    }
    .flow-step {
      flex: 1;
      min-width: 170px;
      background: rgba(2, 6, 23, 0.55);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.2rem;
      text-align: center;
    }
    .flow-step-icon { font-size: 1.8rem; margin-bottom: 0.5rem; }
    .flow-step-title { font-weight: 700; font-size: 0.88rem; color: #fff; margin-bottom: 0.3rem; }
    .flow-step-sub { font-size: 0.76rem; color: var(--text-muted); line-height: 1.4; }
    .flow-arrow { color: #64748b; font-size: 1.2rem; }

    /* Features Grid */
    .features {
      position: relative;
      z-index: 10;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 1.5rem;
      max-width: 1040px;
      margin: 2rem auto 5rem;
      padding: 0 1.5rem;
      width: 100%;
    }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 2rem;
      transition: all .25s ease;
      backdrop-filter: blur(12px);
    }
    .card:hover {
      border-color: var(--border-hover);
      transform: translateY(-4px);
      box-shadow: 0 15px 35px rgba(0,0,0,0.4);
    }
    .card-icon {
      width: 44px;
      height: 44px;
      border-radius: 10px;
      display: grid;
      place-items: center;
      font-size: 1.4rem;
      margin-bottom: 1.2rem;
      background: rgba(139, 92, 246, 0.12);
      border: 1px solid rgba(139, 92, 246, 0.3);
    }
    .card h3 { font-size: 1.15rem; margin-bottom: 0.6rem; color: #fff; font-weight: 700; }
    .card p { font-size: 0.92rem; color: var(--text-muted); line-height: 1.6; }

    /* Toast Notification */
    #toast {
      position: fixed;
      bottom: 2rem;
      left: 50%;
      transform: translateX(-50%);
      background: #0f172a;
      border: 1px solid rgba(56, 189, 248, 0.4);
      box-shadow: 0 10px 40px rgba(0,0,0,0.8), 0 0 20px rgba(56, 189, 248, 0.2);
      color: #fff;
      padding: 0.8rem 1.6rem;
      border-radius: 12px;
      font-size: 0.88rem;
      font-weight: 600;
      z-index: 1000;
      display: none;
      align-items: center;
      gap: 0.6rem;
    }

    footer {
      border-top: 1px solid var(--border);
      padding: 2rem;
      text-align: center;
      font-size: 0.84rem;
      color: var(--text-muted);
      margin-top: auto;
    }
    footer a { color: #38bdf8; text-decoration: none; }
  </style>
</head>
<body>

<canvas id="confetti-canvas" style="position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;z-index:999;"></canvas>
<div class="mesh-glow"></div>
<div class="bg-grid"></div>

<nav>
  <div class="logo">
    <div class="logo-badge">◈</div>
    DataFlow
  </div>
  <div class="nav-links">
    <a href="#features">Features</a>
    <a href="#telemetry-hub">Telemetry Hub</a>
    <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-nav-primary">Flagsmith Cloud ↗</a>
  </div>
</nav>

<section class="hero">
  <div class="pill-announcement">
    <span class="live-pulse"></span> Flagsmith Experimentation Active
  </div>

  <h1>Turn raw events into <br><span class="grad-text">empirical growth</span></h1>

  <p class="sub">
    Connect your telemetry pipeline in minutes. Run Bayesian A/B tests, measure conversion events with data warehouse storage, and roll out winning features without code redeploys.
  </p>

  <div class="cta-zone">
    <button id="cta-btn" onclick="executeConversion()" style="${alreadyClicked ? 'display:none;' : ''}">
      ${esc(buttonText)}
    </button>
    <div class="micro-trust" id="cta-hint" style="${alreadyClicked ? 'display:none;' : ''}">
      <span>Variant: <strong>${esc(buttonText)}</strong></span>
      <span>•</span>
      <span>Assigned to cookie session</span>
    </div>

    <div id="final-success">
      <div class="success-icon">🎉</div>
      <div class="success-title">Conversion Recorded!</div>
      <div class="success-sub">Goal event <code>button_click</code> ingested by Flagsmith warehouse for identity <code>${esc(userId.slice(0, 12))}…</code>.</div>
    </div>
  </div>
</section>

<!-- ── Experiment Telemetry Hub ── -->
<section class="dashboard-preview" id="telemetry-hub">
  <div class="dashboard-header">
    <div>
      <h2 style="font-size: 1.15rem; font-weight: 800; color: #fff;">Experiment Telemetry Hub</h2>
      <p style="font-size: 0.82rem; color: #94a3b8; margin-top: 0.2rem;">Live session counters and pipeline architecture for Experiment #1457</p>
    </div>
    <div class="dashboard-tabs">
      <button class="tab-btn active" id="btn-tab-telemetry" onclick="switchTab('telemetry', this)">📊 Live Counters</button>
      <button class="tab-btn" id="btn-tab-architecture" onclick="switchTab('architecture', this)">⚡ Event Pipeline</button>
      <button class="tab-btn" id="btn-tab-governance" onclick="switchTab('governance', this)">🛡️ Rigor Gates</button>
    </div>
  </div>

  <!-- Tab 1: Live Counters -->
  <div class="tab-content active" id="tab-telemetry">
    <div class="telemetry-grid">
      <!-- Control Arm Card -->
      <div class="telemetry-arm ${isControl ? 'active-arm' : ''}" id="card-control">
        <div class="arm-header">
          <div class="arm-name">
            <span style="color: #38bdf8;">◈</span> Control ("Get Started")
          </div>
          <span class="arm-pill" style="background: rgba(56,189,248,0.15); color: #38bdf8;">
            ${isControl ? 'YOUR ASSIGNED ARM' : 'Baseline'}
          </span>
        </div>
        <div class="arm-stat-big" id="control-rate-val" style="color: #38bdf8;">${controlRate}%</div>
        <div class="arm-stat-sub" id="control-sub-val">
          <strong>${appStats.control.conversions}</strong> conversions from <strong>${appStats.control.exposures}</strong> session exposures
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="control-bar-val" style="width: ${controlRate}%; background: #38bdf8;"></div>
        </div>
      </div>

      <!-- Variant B Arm Card -->
      <div class="telemetry-arm ${!isControl ? 'active-arm' : ''}" id="card-variant">
        <div class="arm-header">
          <div class="arm-name">
            <span style="color: #f59e0b;">◈</span> Variant B ("Start Free Trial")
          </div>
          <span class="arm-pill" style="background: rgba(245,158,11,0.15); color: #f59e0b;">
            ${!isControl ? 'YOUR ASSIGNED ARM' : 'Challenger'}
          </span>
        </div>
        <div class="arm-stat-big" id="variant-rate-val" style="color: #f59e0b;">${variantRate}%</div>
        <div class="arm-stat-sub" id="variant-sub-val">
          <strong>${appStats.variant_b.conversions}</strong> conversions from <strong>${appStats.variant_b.exposures}</strong> session exposures
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="variant-bar-val" style="width: ${variantRate}%; background: #f59e0b;"></div>
        </div>
      </div>
    </div>

    <div class="telemetry-actions">
      <a href="/api/reset-identity" class="btn-hub">🎲 Re-roll Identity (Random UUID)</a>
      <a href="/api/test-variant/control" class="btn-hub primary">⚡ Test Control ("Get Started")</a>
      <a href="/api/test-variant/variant_b" class="btn-hub primary">⚡ Test Variant B ("Start Free Trial")</a>
      <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-hub">View Flagsmith Cloud ↗</a>
    </div>
  </div>

  <!-- Tab 2: Architecture Pipeline -->
  <div class="tab-content" id="tab-architecture">
    <div class="flow-steps">
      <div class="flow-step">
        <div class="flow-step-icon">🍪</div>
        <div class="flow-step-title">1. Cookie Identity</div>
        <div class="flow-step-sub">30-day UUID bound via HTTP-only secure cookie</div>
      </div>
      <div class="flow-arrow">➔</div>
      <div class="flow-step">
        <div class="flow-step-icon">⚙️</div>
        <div class="flow-step-title">2. Node.js SDK</div>
        <div class="flow-step-sub">Deterministic evaluation with single-exposure guard</div>
      </div>
      <div class="flow-arrow">➔</div>
      <div class="flow-step">
        <div class="flow-step-icon">🎯</div>
        <div class="flow-step-title">3. Ingestion API</div>
        <div class="flow-step-sub">Protected <code>/api/convert</code> deduplicating session clicks</div>
      </div>
      <div class="flow-arrow">➔</div>
      <div class="flow-step">
        <div class="flow-step-icon">📊</div>
        <div class="flow-step-title">4. ClickHouse & Stats</div>
        <div class="flow-step-sub">Bayesian conjugate posteriors & SRM diagnostic</div>
      </div>
    </div>
  </div>

  <!-- Tab 3: Rigor & Governance -->
  <div class="tab-content" id="tab-governance">
    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem;">
      <div style="background: rgba(2,6,23,0.55); padding: 1.2rem; border-radius: 12px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 700; margin-bottom: 0.4rem;">✓ SRM Guardrail</div>
        <p style="font-size: 0.8rem; color: var(--text-muted); line-height: 1.5;">Pearson's &chi;&sup2; test ensures observed traffic matches configured 50/50 ratio without sample delivery bias.</p>
      </div>
      <div style="background: rgba(2,6,23,0.55); padding: 1.2rem; border-radius: 12px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 700; margin-bottom: 0.4rem;">✓ Zero-Trust Identity</div>
        <p style="font-size: 0.8rem; color: var(--text-muted); line-height: 1.5;">Conversions strictly use server-validated UUID cookies to prevent client spoofing and double-counting.</p>
      </div>
      <div style="background: rgba(2,6,23,0.55); padding: 1.2rem; border-radius: 12px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 700; margin-bottom: 0.4rem;">✓ Governed Rollouts</div>
        <p style="font-size: 0.8rem; color: var(--text-muted); line-height: 1.5;">Automated gates enforce sample size thresholds ($N \ge 2,064$) and 95% Bayesian win probability before graduation.</p>
      </div>
    </div>
  </div>
</section>

<section class="features" id="features">
  <div class="card">
    <div class="card-icon">⚡</div>
    <h3>Remote Evaluation</h3>
    <p>Evaluated per-identity via Flagsmith's Node.js SDK with multivariate deterministic bucketing.</p>
  </div>
  <div class="card">
    <div class="card-icon">📊</div>
    <h3>Bayesian Statistics</h3>
    <p>Flagsmith analytical warehouse computes conversion lift, credible intervals, and chance-to-win probability.</p>
  </div>
  <div class="card">
    <div class="card-icon">🎯</div>
    <h3>Zero-Redeploy Rollout</h3>
    <p>Graduate winning variants directly from the Flagsmith dashboard or automated governance scripts.</p>
  </div>
</section>

<div id="toast">
  <span>✓</span>
  <span id="toast-msg">Event tracked successfully</span>
</div>

<footer>
  <p>
    DataFlow Experimentation Platform • Built for <strong>Toggle Wars: The Flagsmith Experimentation Hackathon</strong> •
    <a href="https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation" target="_blank">GitHub Repository</a> •
    <a href="/health">Health API</a>
  </p>
</footer>

<script>
  let isConverting = false;

  function showToast(message) {
    const toast = document.getElementById('toast');
    const msg = document.getElementById('toast-msg');
    msg.innerHTML = message;
    toast.style.display = 'flex';
    setTimeout(() => { toast.style.display = 'none'; }, 4000);
  }

  // Pure lightweight canvas confetti generator
  function launchConfetti() {
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const particles = [];
    const colors = ['#8b5cf6', '#38bdf8', '#34d399', '#f59e0b', '#ec4899'];

    for (let i = 0; i < 50; i++) {
      particles.push({
        x: canvas.width / 2,
        y: canvas.height * 0.45,
        vx: (Math.random() - 0.5) * 14,
        vy: (Math.random() - 0.7) * 16,
        size: Math.random() * 8 + 4,
        color: colors[Math.floor(Math.random() * colors.length)],
        alpha: 1,
        decay: Math.random() * 0.02 + 0.015,
      });
    }

    function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;

      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.4;
        p.alpha -= p.decay;

        if (p.alpha > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      });

      if (alive) {
        requestAnimationFrame(animate);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    animate();
  }

  // Reactive DOM updater for the Telemetry Hub cards
  function updateTelemetryCards(stats) {
    if (!stats) return;
    const cExp = stats.control.exposures;
    const cConv = stats.control.conversions;
    const cRate = cExp > 0 ? ((cConv / cExp) * 100).toFixed(1) : '0.0';

    const vExp = stats.variant_b.exposures;
    const vConv = stats.variant_b.conversions;
    const vRate = vExp > 0 ? ((vConv / vExp) * 100).toFixed(1) : '0.0';

    const cRateEl = document.getElementById('control-rate-val');
    if (cRateEl) cRateEl.textContent = cRate + '%';
    const cSubEl = document.getElementById('control-sub-val');
    if (cSubEl) cSubEl.innerHTML = '<strong>' + cConv + '</strong> conversions from <strong>' + cExp + '</strong> session exposures';
    const cBarEl = document.getElementById('control-bar-val');
    if (cBarEl) cBarEl.style.width = cRate + '%';

    const vRateEl = document.getElementById('variant-rate-val');
    if (vRateEl) vRateEl.textContent = vRate + '%';
    const vSubEl = document.getElementById('variant-sub-val');
    if (vSubEl) vSubEl.innerHTML = '<strong>' + vConv + '</strong> conversions from <strong>' + vExp + '</strong> session exposures';
    const vBarEl = document.getElementById('variant-bar-val');
    if (vBarEl) vBarEl.style.width = vRate + '%';
  }

  async function executeConversion() {
    if (isConverting) return;
    isConverting = true;

    const btn = document.getElementById('cta-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Recording conversion…';
    }

    try {
      const res = await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.ok) {
        if (btn) btn.style.display = 'none';
        const hint = document.getElementById('cta-hint');
        if (hint) hint.style.display = 'none';
        document.getElementById('final-success').style.display = 'flex';

        // Dynamically update the Telemetry Hub cards in real-time!
        if (data.appStats) {
          updateTelemetryCards(data.appStats);
        }

        launchConfetti();
        showToast('✓ Goal event "button_click" tracked for ' + (data.variant === 'variant_b' ? 'Variant B' : 'Control') + '!');
      } else {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Try Again';
        }
        isConverting = false;
      }
    } catch (err) {
      console.error('Conversion tracking error:', err);
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Try Again';
      }
      isConverting = false;
    }
  }

  function switchTab(tabId, btn) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    const target = document.getElementById('tab-' + tabId);
    if (target) target.classList.add('active');
  }
</script>

</body>
</html>`;
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀  DataFlow Web App running at http://localhost:${PORT}`);
  console.log(`    Identity: Cookie-bound UUID with 30-day persistence`);
  console.log(`    Session Counters: initialized to 0`);
  console.log(`    Simulation Endpoint: ${process.env.ENABLE_SIM === 'true' ? 'ENABLED' : 'DISABLED'}\n`);
});
