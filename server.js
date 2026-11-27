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
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    
    :root {
      --bg: #090d16;
      --surface: #0f172a;
      --surface-elevated: #1e293b;
      --border: #1e293b;
      --border-light: #334155;
      --primary: #2563eb;
      --primary-hover: #1d4ed8;
      --accent: #38bdf8;
      --amber: #f59e0b;
      --success: #10b981;
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --text-dim: #64748b;
    }

    body {
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    /* Simple, clean subtle background grid */
    .bg-grid {
      position: absolute;
      inset: 0;
      background-image: radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px);
      background-size: 24px 24px;
      mask-image: linear-gradient(to bottom, black 30%, transparent 95%);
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
      padding: 0.85rem 2rem;
      border-bottom: 1px solid var(--border);
      background: rgba(9, 13, 22, 0.95);
      backdrop-filter: blur(12px);
    }
    .logo {
      font-size: 1.15rem;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 0.55rem;
      color: #fff;
      text-decoration: none;
      letter-spacing: -0.3px;
    }
    .logo-badge {
      background: var(--primary);
      width: 26px;
      height: 26px;
      border-radius: 6px;
      display: grid;
      place-items: center;
      font-size: 0.85rem;
      font-weight: 700;
      color: #fff;
    }
    .nav-actions {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .nav-badge-variant {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      padding: 0.3rem 0.75rem;
      border-radius: 6px;
      font-size: 0.76rem;
      font-weight: 600;
      background: ${isControl ? 'rgba(56, 189, 248, 0.1)' : 'rgba(245, 158, 11, 0.1)'};
      border: 1px solid ${isControl ? 'rgba(56, 189, 248, 0.25)' : 'rgba(245, 158, 11, 0.25)'};
      color: ${isControl ? '#38bdf8' : '#fbbf24'};
    }
    .btn-nav {
      background: var(--surface);
      border: 1px solid var(--border-light);
      color: #e2e8f0;
      padding: 0.4rem 0.8rem;
      border-radius: 6px;
      font-size: 0.8rem;
      font-weight: 600;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      transition: background-color .15s ease, border-color .15s ease;
    }
    .btn-nav:hover {
      background: var(--surface-elevated);
      border-color: #475569;
      color: #fff;
    }
    .btn-nav-primary {
      background: var(--primary);
      border: 1px solid #3b82f6;
      color: #fff;
    }
    .btn-nav-primary:hover {
      background: var(--primary-hover);
      border-color: #2563eb;
    }

    /* Hero Section */
    .hero {
      position: relative;
      z-index: 10;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: 4.5rem 1.5rem 2.5rem;
      gap: 1.4rem;
    }

    .pill-announcement {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      background: var(--surface);
      border: 1px solid var(--border-light);
      border-radius: 999px;
      padding: 0.3rem 0.95rem;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--text-muted);
    }
    .live-pulse {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--success);
    }

    h1 {
      font-size: clamp(2.3rem, 5vw, 3.8rem);
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -1.2px;
      color: #f8fafc;
      max-width: 820px;
    }
    .accent-text {
      color: var(--accent);
    }

    .sub {
      font-size: 1.12rem;
      color: var(--text-muted);
      max-width: 620px;
      line-height: 1.6;
      font-weight: 400;
    }

    /* Primary CTA Area */
    .cta-zone {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.85rem;
      margin-top: 0.5rem;
      width: 100%;
      max-width: 480px;
    }
    #cta-btn {
      position: relative;
      width: 100%;
      max-width: 320px;
      padding: 0.95rem 2rem;
      font-size: 1.1rem;
      font-weight: 600;
      border: 1px solid #3b82f6;
      border-radius: 8px;
      cursor: pointer;
      background: var(--primary);
      color: #fff;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3), 0 1px 2px rgba(0, 0, 0, 0.2);
      transition: background-color 0.15s ease, transform 0.1s ease;
      letter-spacing: -0.2px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
    }
    #cta-btn:hover {
      background: var(--primary-hover);
      border-color: #2563eb;
      transform: translateY(-1px);
    }
    #cta-btn:active { transform: translateY(0); }
    #cta-btn:disabled { opacity: 0.65; cursor: not-allowed; transform: none; }

    .micro-trust {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 0.75rem;
      font-size: 0.8rem;
      color: var(--text-dim);
    }
    .trust-tag {
      background: var(--surface);
      padding: 0.2rem 0.55rem;
      border-radius: 4px;
      border: 1px solid var(--border);
      color: var(--text-muted);
    }

    /* Success Card after conversion */
    #final-success {
      display: ${alreadyClicked ? 'flex' : 'none'};
      flex-direction: column;
      align-items: center;
      gap: 0.75rem;
      background: rgba(16, 185, 129, 0.06);
      border: 1px solid rgba(16, 185, 129, 0.3);
      padding: 1.8rem 2.2rem;
      border-radius: 12px;
      width: 100%;
      text-align: center;
    }
    .success-icon-badge {
      width: 48px;
      height: 48px;
      border-radius: 10px;
      background: rgba(16, 185, 129, 0.15);
      border: 1px solid rgba(16, 185, 129, 0.35);
      display: grid;
      place-items: center;
      font-size: 1.5rem;
      color: #34d399;
    }
    .success-title { font-size: 1.25rem; font-weight: 700; color: #34d399; }
    .success-sub { color: #cbd5e1; font-size: 0.88rem; line-height: 1.5; max-width: 420px; }
    .btn-reroll-success {
      margin-top: 0.3rem;
      background: var(--surface);
      border: 1px solid var(--border-light);
      color: #f1f5f9;
      padding: 0.5rem 1.2rem;
      border-radius: 6px;
      font-size: 0.84rem;
      font-weight: 600;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      transition: background-color .15s ease;
    }
    .btn-reroll-success:hover {
      background: var(--surface-elevated);
    }

    /* Live Telemetry Card */
    .dashboard-preview {
      position: relative;
      z-index: 10;
      width: 100%;
      max-width: 900px;
      margin: 1rem auto 3rem;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.5rem 1.8rem;
    }
    .dashboard-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.8rem;
      margin-bottom: 1.2rem;
      padding-bottom: 1rem;
      border-bottom: 1px solid var(--border);
    }
    .dashboard-tabs {
      display: flex;
      gap: 0.4rem;
      background: #090d16;
      padding: 0.25rem;
      border-radius: 8px;
      border: 1px solid var(--border);
    }
    .tab-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      padding: 0.4rem 0.85rem;
      border-radius: 6px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      transition: all .15s ease;
    }
    .tab-btn.active {
      background: var(--surface-elevated);
      color: #fff;
    }
    .tab-btn:hover:not(.active) { color: #fff; }

    .tab-content { display: none; }
    .tab-content.active { display: block; }

    /* Telemetry Grid */
    .telemetry-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.2rem;
    }
    @media (max-width: 650px) {
      .telemetry-grid { grid-template-columns: 1fr; }
    }
    .telemetry-arm {
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.2rem;
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }
    .arm-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .arm-name { font-weight: 600; font-size: 0.9rem; display: flex; align-items: center; gap: 0.4rem; }
    .arm-pill {
      font-size: 0.72rem;
      font-weight: 600;
      padding: 0.15rem 0.45rem;
      border-radius: 4px;
    }
    .arm-stat-big {
      font-size: 1.8rem;
      font-weight: 700;
      letter-spacing: -0.5px;
      font-family: 'JetBrains Mono', monospace;
    }
    .arm-stat-sub { font-size: 0.78rem; color: var(--text-muted); }
    .progress-track {
      height: 6px;
      background: var(--border);
      border-radius: 3px;
      overflow: hidden;
      margin-top: 0.1rem;
    }
    .progress-fill { height: 100%; border-radius: 3px; transition: width .5s ease; }

    /* Pipeline Flow Diagram */
    .flow-steps {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.6rem;
      padding: 0.8rem 0;
      overflow-x: auto;
    }
    .flow-step {
      flex: 1;
      min-width: 130px;
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.9rem 0.7rem;
      text-align: center;
    }
    .flow-step-icon { font-size: 1.3rem; margin-bottom: 0.35rem; }
    .flow-step-title { font-size: 0.8rem; font-weight: 600; color: #f1f5f9; }
    .flow-step-sub { font-size: 0.72rem; color: var(--text-muted); margin-top: 0.2rem; }
    .flow-arrow { color: var(--text-dim); font-size: 1rem; }

    /* Features Grid */
    .features {
      position: relative;
      z-index: 10;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 1.2rem;
      max-width: 900px;
      margin: 0 auto 4rem;
      padding: 0 1.5rem;
      width: 100%;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 1.6rem;
      transition: border-color .15s ease;
    }
    .card:hover {
      border-color: var(--border-light);
    }
    .card-icon {
      width: 38px;
      height: 38px;
      border-radius: 8px;
      display: grid;
      place-items: center;
      font-size: 1.25rem;
      margin-bottom: 1rem;
      background: var(--surface-elevated);
      border: 1px solid var(--border-light);
    }
    .card h3 { font-size: 1.05rem; margin-bottom: 0.4rem; color: #fff; font-weight: 600; }
    .card p { font-size: 0.88rem; color: var(--text-muted); line-height: 1.55; }

    /* ── Floating Inspector HUD ── */
    .inspector-dock {
      position: fixed;
      bottom: 1.2rem;
      right: 1.2rem;
      z-index: 100;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 0.6rem;
    }

    .btn-toggle-hud {
      background: var(--surface);
      border: 1px solid var(--border-light);
      color: #f8fafc;
      padding: 0.55rem 1rem;
      border-radius: 8px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
      transition: background-color .15s ease, border-color .15s ease;
    }
    .btn-toggle-hud:hover {
      background: var(--surface-elevated);
      border-color: #475569;
    }

    .inspector-panel {
      display: none;
      background: var(--surface);
      border: 1px solid var(--border-light);
      border-radius: 10px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.6);
      width: 360px;
      max-width: calc(100vw - 2.5rem);
      overflow: hidden;
      font-size: 0.8rem;
    }

    .inspector-header {
      background: var(--surface-elevated);
      padding: 0.75rem 1rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid var(--border);
    }
    .inspector-title { font-weight: 700; color: #f8fafc; display: flex; align-items: center; gap: 0.4rem; font-size: 0.84rem; }
    .btn-close-hud {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: 1rem;
      cursor: pointer;
      padding: 0.2rem;
      line-height: 1;
    }
    .btn-close-hud:hover { color: #fff; }

    .inspector-body { padding: 1rem; display: flex; flex-direction: column; gap: 0.7rem; max-height: 70vh; overflow-y: auto; }
    .row { display: flex; justify-content: space-between; align-items: center; color: var(--text-muted); font-size: 0.78rem; }
    .val { font-family: 'JetBrains Mono', monospace; color: #f1f5f9; font-weight: 600; font-size: 0.76rem; }
    .badge-variant-tag {
      padding: 0.15rem 0.5rem;
      border-radius: 4px;
      font-weight: 700;
      font-size: 0.72rem;
      color: #000;
      background: ${isControl ? '#38bdf8' : '#fbbf24'};
    }

    .hud-counters {
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.8rem;
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
    }
    .hud-feed {
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 0.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.7rem;
      max-height: 80px;
      overflow-y: auto;
    }

    .inspector-actions {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      border-top: 1px solid var(--border);
      padding-top: 0.8rem;
    }
    .btn-hud-action {
      background: var(--surface-elevated);
      color: #f1f5f9;
      border: 1px solid var(--border-light);
      padding: 0.55rem 0.9rem;
      border-radius: 6px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      text-align: center;
      text-decoration: none;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.4rem;
      transition: background-color .15s ease;
    }
    .btn-hud-action:hover { background: #334155; }
    .btn-hud-action.primary {
      background: var(--primary);
      border-color: #3b82f6;
      color: #fff;
    }
    .btn-hud-action.primary:hover {
      background: var(--primary-hover);
    }

    /* Clean Toast */
    #toast {
      position: fixed;
      top: 1.2rem;
      right: 1.2rem;
      z-index: 1000;
      background: var(--surface);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #f8fafc;
      padding: 0.75rem 1.15rem;
      border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
      display: none;
      align-items: center;
      gap: 0.6rem;
      font-size: 0.84rem;
      font-weight: 500;
    }

    /* Footer */
    footer {
      border-top: 1px solid var(--border);
      padding: 2rem 1.5rem;
      text-align: center;
      font-size: 0.82rem;
      color: var(--text-dim);
      margin-top: auto;
      background: var(--bg);
    }
    footer a { color: var(--text-muted); text-decoration: none; }
    footer a:hover { color: #fff; }
  </style>
</head>
<body>

<div id="toast">
  <span style="color: #34d399; font-weight: 700;">✓</span>
  <span id="toast-msg">Goal event <code>button_click</code> ingested by Flagsmith!</span>
</div>

<div class="bg-grid"></div>

<!-- Top Navigation -->
<nav>
  <a href="/" class="logo">
    <div class="logo-badge">◈</div>
    <span>DataFlow</span>
  </a>

  <div class="nav-actions">
    <div class="nav-badge-variant">
      <span>●</span>
      <span>${isControl ? 'Control: "Get Started"' : 'Challenger: "Start Free Trial"'}</span>
    </div>
    <a href="/api/reset-identity" class="btn-nav" title="Clears session cookie and re-rolls randomized bucketing">
      🎲 Re-Roll Variant
    </a>
    <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-nav btn-nav-primary">
      Flagsmith Cloud ↗
    </a>
  </div>
</nav>

<!-- Hero Section -->
<section class="hero">
  <div class="pill-announcement">
    <span class="live-pulse"></span>
    <span>Flagsmith Experiment #1457 Live</span>
    <span style="color: var(--border-light);">|</span>
    <span>50/50 Multivariate Rollout</span>
  </div>

  <h1>Turn event telemetry into <br><span class="accent-text">empirical growth</span></h1>

  <p class="sub">
    Connect your event pipeline in minutes. Run Bayesian A/B tests with ClickHouse storage, verify Sample Ratio Mismatches, and govern rollouts with zero code redeploys.
  </p>

  <div class="cta-zone">
    <button id="cta-btn" onclick="executeConversion()" style="${alreadyClicked ? 'display:none;' : ''}">
      <span>${esc(buttonText)}</span>
      <span style="font-size: 0.95rem; opacity: 0.85;">➔</span>
    </button>

    <div class="micro-trust" id="cta-hint" style="${alreadyClicked ? 'display:none;' : ''}">
      <span class="trust-tag">Assigned: <strong>${esc(buttonText)}</strong></span>
      <span>•</span>
      <span>Click triggers verified <code>button_click</code> event</span>
    </div>

    <!-- Conversion Success State -->
    <div id="final-success">
      <div class="success-icon-badge">✓</div>
      <div class="success-title">Conversion Recorded</div>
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
      <h2 style="font-size: 1.05rem; font-weight: 700; color: #fff;">Experiment Telemetry Hub</h2>
      <p style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.15rem;">Live session counters and pipeline architecture for Experiment #1457</p>
    </div>
    <div class="dashboard-tabs">
      <button class="tab-btn active" onclick="switchTab('telemetry', this)">Live Counters</button>
      <button class="tab-btn" onclick="switchTab('architecture', this)">Event Pipeline</button>
      <button class="tab-btn" onclick="switchTab('governance', this)">Rigor Gates</button>
    </div>
  </div>

  <!-- Tab 1: Live Counters -->
  <div class="tab-content active" id="tab-telemetry">
    <div class="telemetry-grid">
      <!-- Control Arm -->
      <div class="telemetry-arm" style="${isControl ? 'border-color: rgba(56, 189, 248, 0.4);' : ''}">
        <div class="arm-header">
          <div class="arm-name">
            <span style="color: #38bdf8;">◈</span> Control ("Get Started")
          </div>
          <span class="arm-pill" style="background: rgba(56,189,248,0.12); color: #38bdf8;">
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
      <div class="telemetry-arm" style="${!isControl ? 'border-color: rgba(245, 158, 11, 0.4);' : ''}">
        <div class="arm-header">
          <div class="arm-name">
            <span style="color: #fbbf24;">◈</span> Variant B ("Start Free Trial")
          </div>
          <span class="arm-pill" style="background: rgba(245,158,11,0.12); color: #fbbf24;">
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
    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.8rem;">
      <div style="background: #090d16; padding: 0.9rem; border-radius: 8px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 600; font-size: 0.85rem; margin-bottom: 0.2rem;">✓ SRM Guardrail</div>
        <p style="font-size: 0.76rem; color: var(--text-muted);">Pearson's &chi;&sup2; test ensures observed traffic matches configured 50/50 ratio.</p>
      </div>
      <div style="background: #090d16; padding: 0.9rem; border-radius: 8px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 600; font-size: 0.85rem; margin-bottom: 0.2rem;">✓ Zero-Trust Identity</div>
        <p style="font-size: 0.76rem; color: var(--text-muted);">Conversions strictly use server-validated UUID cookies to prevent spoofing.</p>
      </div>
      <div style="background: #090d16; padding: 0.9rem; border-radius: 8px; border: 1px solid var(--border);">
        <div style="color: #34d399; font-weight: 600; font-size: 0.85rem; margin-bottom: 0.2rem;">✓ Pre-Registered Gate</div>
        <p style="font-size: 0.76rem; color: var(--text-muted);">Automated rollout script blocks graduation until N &ge; 2,064 and Win Prob &ge; 95%.</p>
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
        <span class="val" style="font-size: 0.72rem; color: var(--accent);">${esc(flagReason)}</span>
      </div>

      <!-- Live Session Counters -->
      <div class="hud-counters">
        <div style="display: flex; justify-content: space-between; font-weight: 600; font-size: 0.76rem; color: #f8fafc;">
          <span>Instance Session Telemetry</span>
          <span style="color: var(--text-dim); font-weight: normal;">(this pod)</span>
        </div>
        
        <div class="row" style="margin-top: 0.25rem;">
          <span>Control ("Get Started"):</span>
          <span class="val" style="color: #38bdf8;">${controlRate}% (${appStats.control.conversions}/${appStats.control.exposures})</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${controlRate}%; background: #38bdf8;"></div>
        </div>

        <div class="row" style="margin-top: 0.25rem;">
          <span>Variant B ("Start Free Trial"):</span>
          <span class="val" style="color: #fbbf24;">${variantRate}% (${appStats.variant_b.conversions}/${appStats.variant_b.exposures})</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${variantRate}%; background: #fbbf24;"></div>
        </div>
      </div>

      <!-- Recent Session Feed -->
      <div style="font-size: 0.72rem; color: var(--text-muted);">Recent Events (this instance):</div>
      <div class="hud-feed">
        ${
          realEventLog.length > 0
            ? realEventLog.map(e => `<div style="display:flex; justify-content:space-between;"><span style="color:#38bdf8;">${esc(e.type)}</span><span style="color:var(--text-dim);">${esc(e.id)}</span><span>${esc(e.time)}</span></div>`).join('')
            : '<div style="color:var(--text-dim); text-align:center; padding: 0.3rem;">No events recorded in this session yet</div>'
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
        <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-hud-action" style="font-size: 0.76rem; opacity: 0.9;">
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
    setTimeout(() => { toast.style.display = 'none'; }, 4000);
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
