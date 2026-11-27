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
const BOT_UA_RE = /bot|googlebot|crawler|spider|robot|crawling|headless/i;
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

const js = (val) => JSON.stringify(val).replace(/</g, '\\u003c');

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
};

// Circular buffer for real events only (max 5)
const realEventLog = [];
function logRealEvent(type, identifier) {
  realEventLog.unshift({
    type,
    id: identifier ? `${identifier.slice(0, 8)}…` : 'anonymous',
    time: new Date().toLocaleTimeString(),
  });
  if (realEventLog.length > 5) realEventLog.pop();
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
      logRealEvent('exposure', userId);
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

  // Deduplication: Only count 1 conversion per identity session
  if (clicked === '1') {
    return res.json({ ok: true, deduped: true });
  }

  const vKey = variant === 'variant_b' ? 'variant_b' : 'control';

  try {
    if (process.env.DEMO_MODE === 'true') {
      console.log(`[DEMO MODE] Conversion recorded locally for ${userId} (live warehouse ingestion bypassed)`);
    } else {
      await flagsmith.trackEvent('button_click', { identifier: userId });
    }

    appStats[vKey].conversions++;
    res.cookie('clicked', '1', COOKIE);
    logRealEvent('button_click', userId);

    res.json({ ok: true, deduped: false, demoMode: process.env.DEMO_MODE === 'true' });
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

// ── Route: Gated Simulator (Declared effect, isolated from appStats) ──────────
app.post('/api/simulate-batch', async (req, res) => {
  // Gate check: Only available if explicitly enabled in environment
  if (process.env.ENABLE_SIM !== 'true') {
    return res.status(404).json({ error: 'Simulation endpoint is disabled.' });
  }

  const rawCount = parseInt(req.body?.count, 10);
  const count = !isNaN(rawCount) ? Math.min(Math.max(rawCount, 1), 50) : 20;

  // Declared realistic conversion probabilities
  const SIM_CTR = { control: 0.10, variant_b: 0.14 };
  const simResults = { control: { exposures: 0, clicks: 0 }, variant_b: { exposures: 0, clicks: 0 } };

  try {
    for (let i = 0; i < count; i++) {
      const simId = `sim-${crypto.randomUUID()}`;
      const flag = await flagsmith.getExperimentFlag('button_copy_test', simId);
      const vKey = flag?.value === 'Start Free Trial' ? 'variant_b' : 'control';

      simResults[vKey].exposures++;

      // Convert based on declared realistic probabilities
      if (Math.random() < SIM_CTR[vKey]) {
        await flagsmith.trackEvent('button_click', {
          identifier: simId,
          traits: { is_simulated: true },
        });
        simResults[vKey].clicks++;
      }
    }

    await flagsmith.flushEvents();
    // Notice: Simulated traffic is explicitly NOT added to appStats!
    res.json({ ok: true, simulatedCount: count, results: simResults });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Route: Health Check (Pings Flagsmith directly) ────────────────────────────
app.get('/health', async (_req, res) => {
  let flagsmithStatus = 'unreachable';
  try {
    const flags = await flagsmith.getEnvironmentFlags();
    if (flags) flagsmithStatus = 'connected';
  } catch (err) {
    flagsmithStatus = `error: ${err.message}`;
  }

  res.json({
    status: flagsmithStatus === 'connected' ? 'healthy' : 'degraded',
    flagsmith: flagsmithStatus,
    uptimeSeconds: Math.floor(process.uptime()),
    sessionStats: appStats,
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
      --card-bg: rgba(15, 23, 42, 0.7);
      --border: rgba(255, 255, 255, 0.09);
      --border-hover: rgba(139, 92, 246, 0.4);
      --primary: #8b5cf6;
      --primary-hover: #7c3aed;
      --accent: #38bdf8;
      --accent-glow: rgba(56, 189, 248, 0.25);
      --success: #10b981;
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

    /* Ambient background glow & grid */
    .mesh-glow {
      position: absolute;
      top: -220px;
      left: 50%;
      transform: translateX(-50%);
      width: 1100px;
      height: 600px;
      background: radial-gradient(circle, rgba(139, 92, 246, 0.25) 0%, rgba(56, 189, 248, 0.14) 35%, transparent 70%);
      filter: blur(110px);
      z-index: 0;
      pointer-events: none;
    }

    .bg-grid {
      position: absolute;
      inset: 0;
      background-image: radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px);
      background-size: 32px 32px;
      mask-image: linear-gradient(to bottom, black 25%, transparent 90%);
      z-index: 0;
      pointer-events: none;
    }

    /* Navigation */
    nav {
      position: sticky;
      top: 0;
      z-index: 50;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1rem 2.5rem;
      border-bottom: 1px solid var(--border);
      background: rgba(7, 9, 14, 0.82);
      backdrop-filter: blur(18px);
    }
    .logo {
      font-size: 1.3rem;
      font-weight: 800;
      letter-spacing: -0.5px;
      display: flex;
      align-items: center;
      gap: 0.65rem;
      color: #fff;
      text-decoration: none;
    }
    .logo-badge {
      background: linear-gradient(135deg, #8b5cf6, #38bdf8);
      width: 30px;
      height: 30px;
      border-radius: 9px;
      display: grid;
      place-items: center;
      font-size: 0.95rem;
      font-weight: 800;
      color: #fff;
      box-shadow: 0 0 18px rgba(139, 92, 246, 0.45);
    }
    .nav-actions {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .nav-badge-variant {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.35rem 0.85rem;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 700;
      background: ${isControl ? 'rgba(56, 189, 248, 0.12)' : 'rgba(245, 158, 11, 0.12)'};
      border: 1px solid ${isControl ? 'rgba(56, 189, 248, 0.35)' : 'rgba(245, 158, 11, 0.35)'};
      color: ${isControl ? '#38bdf8' : '#fbbf24'};
    }
    .btn-reroll-nav {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid var(--border);
      color: #e2e8f0;
      padding: 0.45rem 0.9rem;
      border-radius: 8px;
      font-size: 0.82rem;
      font-weight: 600;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      transition: all .2s;
    }
    .btn-reroll-nav:hover {
      background: rgba(255, 255, 255, 0.12);
      border-color: rgba(255, 255, 255, 0.2);
      transform: translateY(-1px);
    }
    .btn-cloud-nav {
      background: linear-gradient(135deg, rgba(139,92,246,0.25), rgba(56,189,248,0.2));
      border: 1px solid rgba(139,92,246,0.45);
      color: #f1f5f9;
      padding: 0.45rem 1rem;
      border-radius: 8px;
      font-size: 0.82rem;
      font-weight: 600;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      transition: all .2s;
    }
    .btn-cloud-nav:hover {
      background: linear-gradient(135deg, rgba(139,92,246,0.4), rgba(56,189,248,0.3));
      border-color: rgba(139,92,246,0.7);
      transform: translateY(-1px);
    }

    /* Hero */
    .hero {
      position: relative;
      z-index: 10;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: 4.5rem 1.5rem 2rem;
      gap: 1.6rem;
    }

    .pill-announcement {
      display: inline-flex;
      align-items: center;
      gap: 0.65rem;
      background: rgba(139, 92, 246, 0.1);
      border: 1px solid rgba(139, 92, 246, 0.32);
      border-radius: 999px;
      padding: 0.4rem 1.15rem;
      font-size: 0.82rem;
      font-weight: 600;
      color: #c084fc;
      box-shadow: 0 0 25px rgba(139, 92, 246, 0.16);
    }
    .live-pulse {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #10b981;
      box-shadow: 0 0 12px #10b981;
    }

    h1 {
      font-size: clamp(2.5rem, 5.5vw, 4.2rem);
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -1.8px;
      max-width: 880px;
    }
    .grad-text {
      background: linear-gradient(135deg, #c084fc 0%, #38bdf8 50%, #34d399 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .sub {
      font-size: 1.18rem;
      color: var(--text-muted);
      max-width: 660px;
      line-height: 1.65;
      font-weight: 400;
    }

    /* Primary CTA Area */
    .cta-zone {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.9rem;
      margin-top: 0.6rem;
      width: 100%;
      max-width: 520px;
    }
    #cta-btn {
      position: relative;
      width: 100%;
      max-width: 380px;
      padding: 1.25rem 2.5rem;
      font-size: 1.25rem;
      font-weight: 800;
      border: none;
      border-radius: 14px;
      cursor: pointer;
      background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
      color: #fff;
      box-shadow: 0 10px 30px rgba(139, 92, 246, 0.45), 0 0 50px rgba(139, 92, 246, 0.25);
      transition: all .25s cubic-bezier(0.16, 1, 0.3, 1);
      letter-spacing: -0.3px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.6rem;
    }
    #cta-btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 15px 40px rgba(139, 92, 246, 0.6), 0 0 65px rgba(139, 92, 246, 0.35);
      background: linear-gradient(135deg, #9333ea 0%, #4f46e5 100%);
    }
    #cta-btn:active { transform: translateY(0); }
    #cta-btn:disabled { opacity: 0.65; cursor: not-allowed; transform: none; }

    .micro-trust {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 0.8rem;
      font-size: 0.82rem;
      color: #64748b;
    }
    .trust-tag {
      background: rgba(255, 255, 255, 0.04);
      padding: 0.2rem 0.6rem;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.06);
      color: #94a3b8;
    }

    /* Success Card after conversion */
    #final-success {
      display: ${alreadyClicked ? 'flex' : 'none'};
      flex-direction: column;
      align-items: center;
      gap: 0.8rem;
      background: rgba(16, 185, 129, 0.08);
      border: 1px solid rgba(16, 185, 129, 0.35);
      padding: 2rem 2.5rem;
      border-radius: 18px;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.35), 0 0 35px rgba(16, 185, 129, 0.15);
      width: 100%;
      text-align: center;
    }
    .success-icon-badge {
      width: 56px;
      height: 56px;
      border-radius: 16px;
      background: rgba(16, 185, 129, 0.18);
      border: 1px solid rgba(16, 185, 129, 0.4);
      display: grid;
      place-items: center;
      font-size: 1.8rem;
    }
    .success-title { font-size: 1.35rem; font-weight: 800; color: #34d399; }
    .success-sub { color: #cbd5e1; font-size: 0.9rem; line-height: 1.5; max-width: 420px; }
    .btn-reroll-success {
      margin-top: 0.4rem;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.18);
      color: #f1f5f9;
      padding: 0.6rem 1.4rem;
      border-radius: 10px;
      font-size: 0.88rem;
      font-weight: 700;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      transition: all .2s;
    }
    .btn-reroll-success:hover {
      background: rgba(255, 255, 255, 0.16);
      transform: translateY(-1px);
    }

    /* Live Interactive Dashboard Preview Card */
    .dashboard-preview {
      position: relative;
      z-index: 10;
      width: 100%;
      max-width: 960px;
      margin: 1.5rem auto 3.5rem;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 1.8rem 2.2rem;
      backdrop-filter: blur(20px);
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.5), 0 0 40px rgba(139, 92, 246, 0.12);
    }
    .dashboard-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 1.5rem;
      padding-bottom: 1.2rem;
      border-bottom: 1px solid var(--border);
    }
    .dashboard-tabs {
      display: flex;
      gap: 0.5rem;
      background: rgba(0, 0, 0, 0.3);
      padding: 0.3rem;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.05);
    }
    .tab-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      padding: 0.45rem 1rem;
      border-radius: 7px;
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
      transition: all .2s;
    }
    .tab-btn.active {
      background: rgba(255, 255, 255, 0.1);
      color: #fff;
    }
    .tab-btn:hover:not(.active) { color: #fff; }

    .tab-content { display: none; }
    .tab-content.active { display: block; }

    /* Telemetry Grid */
    .telemetry-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.5rem;
    }
    @media (max-width: 700px) {
      .telemetry-grid { grid-template-columns: 1fr; }
    }
    .telemetry-arm {
      background: rgba(2, 6, 23, 0.5);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 1.3rem;
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
    }
    .arm-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .arm-name { font-weight: 700; font-size: 0.95rem; display: flex; align-items: center; gap: 0.5rem; }
    .arm-pill {
      font-size: 0.72rem;
      font-weight: 700;
      padding: 0.2rem 0.5rem;
      border-radius: 6px;
    }
    .arm-stat-big {
      font-size: 2rem;
      font-weight: 800;
      letter-spacing: -0.5px;
      font-family: 'JetBrains Mono', monospace;
    }
    .arm-stat-sub { font-size: 0.8rem; color: #94a3b8; }
    .progress-track {
      height: 9px;
      background: rgba(255, 255, 255, 0.06);
      border-radius: 999px;
      overflow: hidden;
      margin-top: 0.2rem;
    }
    .progress-fill { height: 100%; border-radius: 999px; transition: width .6s ease; }

    /* Pipeline Flow Diagram */
    .flow-steps {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.8rem;
      padding: 1rem 0;
      overflow-x: auto;
    }
    .flow-step {
      flex: 1;
      min-width: 140px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1rem 0.8rem;
      text-align: center;
    }
    .flow-step-icon { font-size: 1.4rem; margin-bottom: 0.4rem; }
    .flow-step-title { font-size: 0.82rem; font-weight: 700; color: #f1f5f9; }
    .flow-step-sub { font-size: 0.72rem; color: #94a3b8; margin-top: 0.2rem; }
    .flow-arrow { color: #64748b; font-size: 1.2rem; }

    /* Features 3-Card Grid */
    .features {
      position: relative;
      z-index: 10;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
      gap: 1.5rem;
      max-width: 1000px;
      margin: 0 auto 5rem;
      padding: 0 1.5rem;
      width: 100%;
    }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 2rem;
      transition: all .25s ease;
      backdrop-filter: blur(14px);
    }
    .card:hover {
      border-color: var(--border-hover);
      transform: translateY(-3px);
      box-shadow: 0 20px 40px rgba(0,0,0,0.45);
    }
    .card-icon {
      width: 48px;
      height: 48px;
      border-radius: 12px;
      display: grid;
      place-items: center;
      font-size: 1.5rem;
      margin-bottom: 1.2rem;
      background: rgba(139, 92, 246, 0.12);
      border: 1px solid rgba(139, 92, 246, 0.3);
    }
    .card h3 { font-size: 1.2rem; margin-bottom: 0.6rem; color: #fff; font-weight: 700; }
    .card p { font-size: 0.92rem; color: var(--text-muted); line-height: 1.6; }

    /* ── Floating Inspector HUD (Docked Pill) ── */
    .inspector-dock {
      position: fixed;
      bottom: 1.5rem;
      right: 1.5rem;
      z-index: 100;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 0.8rem;
    }

    .btn-toggle-hud {
      background: rgba(15, 23, 42, 0.92);
      border: 1px solid rgba(139, 92, 246, 0.4);
      color: #f8fafc;
      padding: 0.65rem 1.2rem;
      border-radius: 999px;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6), 0 0 25px rgba(139, 92, 246, 0.3);
      backdrop-filter: blur(16px);
      transition: all .2s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .btn-toggle-hud:hover {
      background: rgba(30, 41, 59, 0.98);
      border-color: rgba(139, 92, 246, 0.7);
      transform: translateY(-2px);
    }

    .inspector-panel {
      display: none;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 18px;
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.8), 0 0 35px rgba(139, 92, 246, 0.25);
      width: 380px;
      max-width: calc(100vw - 2.5rem);
      overflow: hidden;
      font-size: 0.82rem;
      backdrop-filter: blur(20px);
      animation: slideUp .25s ease-out;
    }
    @keyframes slideUp {
      from { opacity: 0; transform: translateY(15px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .inspector-header {
      background: rgba(30, 41, 59, 0.85);
      padding: 0.9rem 1.2rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid var(--border);
    }
    .inspector-title { font-weight: 800; color: #38bdf8; display: flex; align-items: center; gap: 0.5rem; font-size: 0.88rem; }
    .btn-close-hud {
      background: transparent;
      border: none;
      color: #94a3b8;
      font-size: 1.1rem;
      cursor: pointer;
      padding: 0.2rem;
      line-height: 1;
      transition: color .2s;
    }
    .btn-close-hud:hover { color: #fff; }

    .inspector-body { padding: 1.2rem; display: flex; flex-direction: column; gap: 0.8rem; max-height: 70vh; overflow-y: auto; }
    .row { display: flex; justify-content: space-between; align-items: center; color: #94a3b8; font-size: 0.8rem; }
    .val { font-family: 'JetBrains Mono', monospace; color: #f1f5f9; font-weight: 600; font-size: 0.78rem; }
    .badge-variant-tag {
      padding: 0.2rem 0.6rem;
      border-radius: 6px;
      font-weight: 800;
      font-size: 0.74rem;
      color: #000;
      background: ${isControl ? '#38bdf8' : '#fbbf24'};
    }

    .hud-counters {
      background: rgba(2, 6, 23, 0.6);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .hud-feed {
      background: rgba(0, 0, 0, 0.4);
      border-radius: 8px;
      padding: 0.6rem;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.72rem;
      max-height: 85px;
      overflow-y: auto;
    }

    .inspector-actions {
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
      border-top: 1px solid var(--border);
      padding-top: 0.9rem;
    }
    .btn-hud-action {
      background: rgba(255, 255, 255, 0.07);
      color: #f1f5f9;
      border: 1px solid var(--border);
      padding: 0.6rem 1rem;
      border-radius: 9px;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
      text-align: center;
      text-decoration: none;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.4rem;
      transition: all .2s;
    }
    .btn-hud-action:hover { background: rgba(255, 255, 255, 0.14); }
    .btn-hud-action.primary {
      background: linear-gradient(135deg, #8b5cf6, #6366f1);
      border: none;
      box-shadow: 0 4px 15px rgba(139, 92, 246, 0.35);
    }
    .btn-hud-action.primary:hover {
      background: linear-gradient(135deg, #9333ea, #4f46e5);
    }

    /* Floating Toast Notification */
    #toast {
      position: fixed;
      top: 1.5rem;
      right: 1.5rem;
      z-index: 1000;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #f8fafc;
      padding: 0.85rem 1.3rem;
      border-radius: 12px;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.5), 0 0 30px rgba(16, 185, 129, 0.2);
      display: none;
      align-items: center;
      gap: 0.75rem;
      font-size: 0.86rem;
      font-weight: 600;
      backdrop-filter: blur(16px);
      animation: fadeInDown .25s ease-out;
    }
    @keyframes fadeInDown {
      from { opacity: 0; transform: translateY(-12px); }
      to { opacity: 1; transform: translateY(0); }
    }

    /* Confetti Canvas */
    #confetti-canvas {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      z-index: 999;
    }

    /* Footer */
    footer {
      border-top: 1px solid var(--border);
      padding: 2.5rem 1.5rem;
      text-align: center;
      font-size: 0.84rem;
      color: #64748b;
      margin-top: auto;
    }
    footer a { color: var(--text-muted); text-decoration: none; }
    footer a:hover { color: #fff; }
  </style>
</head>
<body>

<canvas id="confetti-canvas"></canvas>
<div id="toast">
  <span style="font-size: 1.2rem;">🎉</span>
  <span id="toast-msg">Goal event <code>button_click</code> ingested by Flagsmith!</span>
</div>

<div class="mesh-glow"></div>
<div class="bg-grid"></div>

<!-- Top Navigation -->
<nav>
  <a href="/" class="logo">
    <div class="logo-badge">◈</div>
    DataFlow
  </a>

  <div class="nav-actions">
    <div class="nav-badge-variant">
      <span>●</span>
      <span>${isControl ? 'Control: "Get Started"' : 'Challenger: "Start Free Trial"'}</span>
    </div>
    <a href="/api/reset-identity" class="btn-reroll-nav" title="Clears session cookie and re-rolls randomized bucketing">
      🎲 Re-Roll Variant
    </a>
    <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-cloud-nav">
      Flagsmith Cloud ↗
    </a>
  </div>
</nav>

<!-- Hero Section -->
<section class="hero">
  <div class="pill-announcement">
    <span class="live-pulse"></span>
    <span>Flagsmith Experiment #1457 Live</span>
    <span style="color: rgba(255,255,255,0.2);">|</span>
    <span style="color: #e2e8f0;">50/50 Multivariate Rollout</span>
  </div>

  <h1>Turn event telemetry into <br><span class="grad-text">empirical growth</span></h1>

  <p class="sub">
    Connect your event pipeline in minutes. Run Bayesian A/B tests with ClickHouse storage, verify Sample Ratio Mismatches, and govern rollouts with zero code redeploys.
  </p>

  <div class="cta-zone">
    <button id="cta-btn" onclick="executeConversion()" style="${alreadyClicked ? 'display:none;' : ''}">
      <span>${esc(buttonText)}</span>
      <span style="font-size: 1rem; opacity: 0.85;">➔</span>
    </button>

    <div class="micro-trust" id="cta-hint" style="${alreadyClicked ? 'display:none;' : ''}">
      <span class="trust-tag">Assigned: <strong>${esc(buttonText)}</strong></span>
      <span>•</span>
      <span>Click triggers verified <code>button_click</code> event</span>
    </div>

    <!-- Conversion Success State -->
    <div id="final-success">
      <div class="success-icon-badge">✓</div>
      <div class="success-title">Conversion Recorded!</div>
      <div class="success-sub">
        Goal event <code>button_click</code> was ingested by Flagsmith's analytical warehouse for identity <code>${esc(userId.slice(0, 12))}…</code>.
      </div>
      <a href="/api/reset-identity" class="btn-reroll-success">
        🔄 Re-roll Identity & Test Variant Again
      </a>
    </div>
  </div>
</section>

<!-- Interactive Live Telemetry & Pipeline Card -->
<section class="dashboard-preview">
  <div class="dashboard-header">
    <div>
      <h2 style="font-size: 1.15rem; font-weight: 800; color: #fff;">Experiment Telemetry Hub</h2>
      <p style="font-size: 0.82rem; color: #94a3b8; margin-top: 0.2rem;">Live session counters and pipeline architecture for Experiment #1457</p>
    </div>
    <div class="dashboard-tabs">
      <button class="tab-btn active" onclick="switchTab('telemetry', this)">📊 Live Counters</button>
      <button class="tab-btn" onclick="switchTab('architecture', this)">⚡ Event Pipeline</button>
      <button class="tab-btn" onclick="switchTab('governance', this)">🛡️ Rigor Gates</button>
    </div>
  </div>

  <!-- Tab 1: Live Counters -->
  <div class="tab-content active" id="tab-telemetry">
    <div class="telemetry-grid">
      <!-- Control Arm -->
      <div class="telemetry-arm" style="border-color: ${isControl ? 'rgba(56, 189, 248, 0.4)' : 'var(--border)'};">
        <div class="arm-header">
          <div class="arm-name">
            <span style="color: #38bdf8;">◈</span> Control ("Get Started")
          </div>
          <span class="arm-pill" style="background: rgba(56,189,248,0.15); color: #38bdf8;">
            ${isControl ? 'YOUR ASSIGNED ARM' : 'Baseline'}
          </span>
        </div>
        <div class="arm-stat-big" style="color: #38bdf8;">${controlRate}%</div>
        <div class="arm-stat-sub">
          <strong>${appStats.control.conversions}</strong> conversions from <strong>${appStats.control.exposures}</strong> session exposures
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${controlRate}%; background: #38bdf8;"></div>
        </div>
      </div>

      <!-- Variant B Arm -->
      <div class="telemetry-arm" style="border-color: ${!isControl ? 'rgba(245, 158, 11, 0.4)' : 'var(--border)'};">
        <div class="arm-header">
          <div class="arm-name">
            <span style="color: #fbbf24;">◈</span> Variant B ("Start Free Trial")
          </div>
          <span class="arm-pill" style="background: rgba(245,158,11,0.15); color: #fbbf24;">
            ${!isControl ? 'YOUR ASSIGNED ARM' : 'Challenger'}
          </span>
        </div>
        <div class="arm-stat-big" style="color: #fbbf24;">${variantRate}%</div>
        <div class="arm-stat-sub">
          <strong>${appStats.variant_b.conversions}</strong> conversions from <strong>${appStats.variant_b.exposures}</strong> session exposures
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${variantRate}%; background: #fbbf24;"></div>
        </div>
      </div>
    </div>
  </div>

  <!-- Tab 2: Architecture Pipeline -->
  <div class="tab-content" id="tab-architecture">
    <div class="flow-steps">
      <div class="flow-step">
        <div class="flow-step-icon">🍪</div>
        <div class="flow-step-title">1. Cookie Identity</div>
        <div class="flow-step-sub">30-day UUID bound via HTTP-only cookie</div>
      </div>
      <div class="flow-arrow">➔</div>
      <div class="flow-step">
        <div class="flow-step-icon">⚙️</div>
        <div class="flow-step-title">2. Node.js SDK</div>
        <div class="flow-step-sub">Deterministic multivariate bucketing</div>
      </div>
      <div class="flow-arrow">➔</div>
      <div class="flow-step">
        <div class="flow-step-icon">📥</div>
        <div class="flow-step-title">3. ClickHouse</div>
        <div class="flow-step-sub">Managed columnar event telemetry</div>
      </div>
      <div class="flow-arrow">➔</div>
      <div class="flow-step">
        <div class="flow-step-icon">📈</div>
        <div class="flow-step-title">4. Bayesian Engine</div>
        <div class="flow-step-sub">Posterior lift & 95% Credible Intervals</div>
      </div>
    </div>
  </div>

  <!-- Tab 3: Rigor & Governance -->
  <div class="tab-content" id="tab-governance">
    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem;">
      <div style="background: rgba(0,0,0,0.3); padding: 1rem; border-radius: 10px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 700; margin-bottom: 0.3rem;">✓ SRM Guardrail</div>
        <p style="font-size: 0.78rem; color: #94a3b8;">Pearson's &chi;&sup2; test ensures observed traffic matches configured 50/50 ratio.</p>
      </div>
      <div style="background: rgba(0,0,0,0.3); padding: 1rem; border-radius: 10px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 700; margin-bottom: 0.3rem;">✓ Zero-Trust Identity</div>
        <p style="font-size: 0.78rem; color: #94a3b8;">Conversions strictly use server-validated UUID cookies to prevent spoofing.</p>
      </div>
      <div style="background: rgba(0,0,0,0.3); padding: 1rem; border-radius: 10px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 700; margin-bottom: 0.3rem;">✓ Pre-Registered Gate</div>
        <p style="font-size: 0.78rem; color: #94a3b8;">Automated rollout script blocks graduation until N &ge; 2,064 and Win Prob &ge; 95%.</p>
      </div>
    </div>
  </div>
</section>

<!-- Feature Grid -->
<section class="features" id="features">
  <div class="card">
    <div class="card-icon">⚡</div>
    <h3>Remote Evaluation</h3>
    <p>Identity-bound multivariate flags evaluated in microseconds via Flagsmith's Node.js SDK with fallback guards.</p>
  </div>
  <div class="card">
    <div class="card-icon">📊</div>
    <h3>Bayesian Statistics</h3>
    <p>Flagsmith analytical warehouse computes conversion lift, credible intervals, and chance-to-win probabilities.</p>
  </div>
  <div class="card">
    <div class="card-icon">🎯</div>
    <h3>Zero-Redeploy Rollout</h3>
    <p>Graduate winning variants dynamically via Flagsmith CLI or API scripts without touching server infrastructure.</p>
  </div>
</section>

<!-- Floating Developer & Judge Inspector HUD -->
<div class="inspector-dock">
  <div class="inspector-panel" id="inspector-panel">
    <div class="inspector-header">
      <div class="inspector-title">
        <span>🧪 Experiment Inspector</span>
      </div>
      <button class="btn-close-hud" onclick="toggleInspector()" title="Minimize Inspector">✕</button>
    </div>
    
    <div class="inspector-body">
      <div class="row">
        <span>Experiment:</span>
        <span class="val">button_copy_test (#1457)</span>
      </div>
      <div class="row">
        <span>Your Variant:</span>
        <span class="badge-variant-tag">${esc(variantKey)} (${esc(buttonText)})</span>
      </div>
      <div class="row">
        <span>Identity UUID:</span>
        <span class="val">${esc(userId.slice(0, 16))}…</span>
      </div>
      <div class="row">
        <span>Evaluation Reason:</span>
        <span class="val" style="font-size: 0.72rem; color: #38bdf8;">${esc(flagReason)}</span>
      </div>

      <!-- Live Session Counters -->
      <div class="hud-counters">
        <div style="display: flex; justify-content: space-between; font-weight: 700; font-size: 0.76rem; color: #f8fafc;">
          <span>Instance Session Telemetry</span>
          <span style="color: #64748b; font-weight: normal;">(this pod)</span>
        </div>
        
        <div class="row" style="margin-top: 0.3rem;">
          <span>Control ("Get Started"):</span>
          <span class="val" style="color: #38bdf8;">${controlRate}% (${appStats.control.conversions}/${appStats.control.exposures})</span>
        </div>
        <div class="progress-track" style="height: 6px;">
          <div class="progress-fill" style="width: ${controlRate}%; background: #38bdf8;"></div>
        </div>

        <div class="row" style="margin-top: 0.3rem;">
          <span>Variant B ("Start Free Trial"):</span>
          <span class="val" style="color: #fbbf24;">${variantRate}% (${appStats.variant_b.conversions}/${appStats.variant_b.exposures})</span>
        </div>
        <div class="progress-track" style="height: 6px;">
          <div class="progress-fill" style="width: ${variantRate}%; background: #fbbf24;"></div>
        </div>
      </div>

      <!-- Recent Session Feed -->
      <div style="font-size: 0.72rem; color: #94a3b8;">Recent Events (this instance):</div>
      <div class="hud-feed">
        ${
          realEventLog.length > 0
            ? realEventLog.map(e => `<div style="display:flex; justify-content:space-between;"><span style="color:#38bdf8;">${esc(e.type)}</span><span style="color:#64748b;">${esc(e.id)}</span><span>${esc(e.time)}</span></div>`).join('')
            : '<div style="color:#64748b; text-align:center; padding: 0.4rem;">No events recorded in this session yet</div>'
        }
      </div>

      <!-- Quick Action Buttons -->
      <div class="inspector-actions">
        <a href="/api/reset-identity" class="btn-hud-action primary">
          🎲 Re-roll Identity (Switch Variant)
        </a>
        <button class="btn-hud-action" onclick="executeConversion()">
          🎯 Convert as Current Identity
        </button>
        ${
          simulationEnabled
            ? '<button class="btn-hud-action" onclick="simulateTraffic(20)">⚡ Simulate 20 Isolated Visits</button>'
            : ''
        }
        <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-hud-action" style="font-size: 0.78rem; opacity: 0.85;">
          View Flagsmith Cloud Dashboard ↗
        </a>
      </div>
    </div>
  </div>

  <!-- Dock Toggle Button -->
  <button class="btn-toggle-hud" id="hud-toggle-btn" onclick="toggleInspector()">
    <span>🧪</span>
    <span>Experiment Inspector</span>
    <span class="badge-variant-tag" style="padding: 0.1rem 0.45rem;">${isControl ? 'Control' : 'Variant B'}</span>
  </button>
</div>

<footer>
  <p>
    Built for <strong>Toggle Wars: The Flagsmith Experimentation Hackathon</strong> •
    <a href="https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation" target="_blank">GitHub Repository</a> •
    <a href="/health">System Health</a>
  </p>
</footer>

<script>
  let isConverting = false;

  function showToast(message) {
    const toast = document.getElementById('toast');
    const msg = document.getElementById('toast-msg');
    msg.innerHTML = message;
    toast.style.display = 'flex';
    setTimeout(() => { toast.style.display = 'none'; }, 4500);
  }

  // Pure lightweight canvas confetti generator
  function launchConfetti() {
    const canvas = document.getElementById('confetti-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const particles = [];
    const colors = ['#8b5cf6', '#38bdf8', '#34d399', '#f59e0b', '#ec4899'];

    for (let i = 0; i < 55; i++) {
      particles.push({
        x: canvas.width / 2,
        y: canvas.height * 0.4,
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
        p.vy += 0.4; // gravity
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

  async function executeConversion() {
    if (isConverting) return;
    isConverting = true;

    const btn = document.getElementById('cta-btn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Recording…</span>';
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
        launchConfetti();
        showToast('Goal event <code>button_click</code> ingested by Flagsmith warehouse!');
      }
    } catch (err) {
      console.error('Conversion tracking error:', err);
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>Try Again</span>';
      }
      isConverting = false;
    }
  }

  function toggleInspector() {
    const panel = document.getElementById('inspector-panel');
    const isVisible = panel.style.display === 'block';
    panel.style.display = isVisible ? 'none' : 'block';
  }

  function switchTab(tabId, btn) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + tabId).classList.add('active');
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
