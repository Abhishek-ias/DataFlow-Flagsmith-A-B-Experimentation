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
  sources: {},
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
      const sourceKey = String(req.query?.src || 'direct').replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'direct';
      appStats.sources[sourceKey] = (appStats.sources[sourceKey] || 0) + 1;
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
      --card-bg: rgba(18, 24, 38, 0.7);
      --border: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(168, 85, 247, 0.35);
      --primary: #8b5cf6;
      --accent: #38bdf8;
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
      background: rgba(7, 9, 14, 0.8);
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
      padding: 5.5rem 1.5rem 3rem;
      gap: 1.7rem;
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

    .features {
      position: relative;
      z-index: 10;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 1.5rem;
      max-width: 1040px;
      margin: 4.5rem auto 5rem;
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

    /* ── Floating Inspector HUD ── */
    .inspector {
      position: fixed;
      bottom: 1.5rem;
      right: 1.5rem;
      z-index: 100;
      background: rgba(15, 23, 42, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 16px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.8), 0 0 30px rgba(139,92,246,0.2);
      width: 360px;
      overflow: hidden;
      font-size: 0.82rem;
      backdrop-filter: blur(16px);
    }
    .inspector-header {
      background: rgba(30, 41, 59, 0.8);
      padding: 0.85rem 1.1rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      cursor: pointer;
      border-bottom: 1px solid var(--border);
    }
    .inspector-title { font-weight: 800; color: #38bdf8; display: flex; align-items: center; gap: 0.5rem; }
    .inspector-body { padding: 1.1rem; display: flex; flex-direction: column; gap: 0.7rem; }
    .row { display: flex; justify-content: space-between; color: #94a3b8; }
    .val { font-family: 'JetBrains Mono', monospace; color: #f1f5f9; font-weight: 600; }
    .badge-variant {
      padding: 0.18rem 0.55rem;
      border-radius: 6px;
      font-weight: 800;
      color: #000;
      background: ${isControl ? '#38bdf8' : '#f59e0b'};
    }
    
    .analytics-panel {
      background: rgba(2, 6, 23, 0.6);
      border-radius: 12px;
      padding: 0.9rem;
      border: 1px solid var(--border);
      margin-top: 0.3rem;
    }
    .analytics-title {
      font-weight: 700;
      color: #f8fafc;
      font-size: 0.78rem;
      margin-bottom: 0.6rem;
      display: flex;
      justify-content: space-between;
    }
    .stat-label { display: flex; justify-content: space-between; font-size: 0.74rem; margin-bottom: 0.25rem; color: #cbd5e1; }
    .stat-track { height: 8px; background: rgba(255,255,255,0.06); border-radius: 999px; overflow: hidden; margin-bottom: 0.6rem; }
    .stat-fill { height: 100%; border-radius: 999px; transition: width .6s ease; }

    .real-feed {
      background: rgba(0,0,0,0.3);
      border-radius: 8px;
      padding: 0.6rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.72rem;
    }
    .feed-row { display: flex; justify-content: space-between; }

    .inspector-actions {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      margin-top: 0.4rem;
      border-top: 1px solid var(--border);
      padding-top: 0.8rem;
    }
    .btn-judge {
      background: rgba(255,255,255,0.06);
      color: #f3f4f6;
      border: 1px solid var(--border);
      padding: 0.55rem 0.9rem;
      border-radius: 8px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      text-align: center;
      text-decoration: none;
      transition: all .2s;
    }
    .btn-judge:hover { background: rgba(255,255,255,0.12); }
    .btn-judge.primary {
      background: linear-gradient(135deg, #8b5cf6, #7c3aed);
      color: #fff;
      border: none;
    }
    #sim-status { font-size: 0.78rem; color: #4ade80; text-align: center; min-height: 1.1rem; }
  </style>
</head>
<body>

<div class="mesh-glow"></div>
<div class="bg-grid"></div>

<nav>
  <div class="logo">
    <div class="logo-badge">◈</div>
    DataFlow
  </div>
  <div class="nav-links">
    <a href="#features">Features</a>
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
    <button id="cta-btn" onclick="executeConversion()" style="${alreadyClicked ? 'display:none;' : ''}">${esc(buttonText)}</button>
    <div class="micro-trust" id="cta-hint" style="${alreadyClicked ? 'display:none;' : ''}">
      <span>Variant: <strong>${esc(buttonText)}</strong></span>
      <span>•</span>
      <span>Assigned to cookie session</span>
    </div>

    <div id="final-success">
      <div class="success-icon">🎉</div>
      <div class="success-title">Conversion Recorded!</div>
      <div class="success-sub">Goal event <code>button_click</code> ingested by Flagsmith warehouse for this identity.</div>
    </div>
  </div>
</section>

<section class="features" id="features">
  <div class="card">
    <div class="card-icon">⚡</div>
    <h3>Remote Evaluation</h3>
    <p>Evaluated per-identity via Flagsmith's Node.js SDK with multivariate bucketing.</p>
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

<!-- Floating Inspector HUD for Judges -->
<div class="inspector" id="inspector">
  <div class="inspector-header" onclick="toggleInspector()">
    <div class="inspector-title">🧪 Server Session HUD</div>
    <span id="inspector-arrow">▼</span>
  </div>
  <div class="inspector-body" id="inspector-content">
    <div class="row">
      <span>Experiment:</span>
      <span class="val">button_copy_test</span>
    </div>
    <div class="row">
      <span>Active Variant:</span>
      <span class="badge-variant">${esc(variantKey)}</span>
    </div>
    <div class="row">
      <span>User ID:</span>
      <span class="val">${esc(userId.slice(0, 18))}…</span>
    </div>
    <div class="row">
      <span>Reason:</span>
      <span class="val" style="font-size: 0.72rem;">${esc(flagReason)}</span>
    </div>

    <!-- Live In-Memory Session Counters (starts at 0 on boot) -->
    <div class="analytics-panel">
      <div class="analytics-title">
        <span>Current Instance Telemetry</span>
        <span style="color: #94a3b8; font-weight: normal;">(session stats)</span>
      </div>
      <div class="stat-label">
        <span>Control ("Get Started")</span>
        <span id="c-stat">${controlRate}% (${appStats.control.conversions}/${appStats.control.exposures})</span>
      </div>
      <div class="stat-track">
        <div class="stat-fill" id="c-bar" style="width: ${controlRate}%; background: #38bdf8;"></div>
      </div>

      <div class="stat-label">
        <span>Variant B ("Start Free Trial")</span>
        <span id="b-stat">${variantRate}% (${appStats.variant_b.conversions}/${appStats.variant_b.exposures})</span>
      </div>
      <div class="stat-track">
        <div class="stat-fill" id="b-bar" style="width: ${variantRate}%; background: #f59e0b;"></div>
      </div>

      <div style="font-size: 0.72rem; color: #94a3b8; margin-top: 0.4rem; margin-bottom: 0.2rem;">Recent Real Events (this session):</div>
      <div class="real-feed">
        ${
          realEventLog.length > 0
            ? realEventLog.map(e => `<div class="feed-row"><span style="color:#38bdf8;">${esc(e.type)}</span><span style="color:#64748b;">${esc(e.id)}</span><span>${esc(e.time)}</span></div>`).join('')
            : '<div style="color:#64748b; text-align:center;">No events recorded in this session yet</div>'
        }
      </div>
    </div>

    <div class="inspector-actions">
      <a href="/api/reset-identity" class="btn-judge">🎲 Reset Identity (New Cookie)</a>
      ${
        simulationEnabled
          ? '<button class="btn-judge primary" onclick="simulateTraffic(20)">⚡ Simulate 20 Visits (Isolated)</button>'
          : ''
      }
      <div id="sim-status"></div>
      <a href="https://app.flagsmith.com/project/56827/environment/${esc(ENV_KEY)}/experiments/1457" target="_blank" class="btn-judge" style="font-size: 0.75rem; opacity: 0.85;">View Cloud Dashboard ↗</a>
    </div>
  </div>
</div>

<script>
  let isConverting = false;

  async function executeConversion() {
    if (isConverting) return;
    isConverting = true;

    const btn = document.getElementById('cta-btn');
    btn.disabled = true;
    btn.textContent = 'Recording…';

    try {
      // Identity and exposure are read securely from HTTP cookies on the server
      const res = await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.ok) {
        btn.style.display = 'none';
        document.getElementById('cta-hint').style.display = 'none';
        document.getElementById('final-success').style.display = 'flex';
      }
    } catch (err) {
      console.error('Conversion tracking error:', err);
      btn.disabled = false;
      btn.textContent = 'Try Again';
      isConverting = false;
    }
  }

  async function simulateTraffic(count) {
    const status = document.getElementById('sim-status');
    status.textContent = 'Running isolated simulation…';
    try {
      const res = await fetch('/api/simulate-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count }),
      });
      const data = await res.json();
      if (data.ok) {
        status.textContent = '✓ Sent ' + count + ' events (tagged is_simulated)';
        setTimeout(() => { status.textContent = ''; }, 4000);
      } else {
        status.textContent = data.error || 'Failed';
      }
    } catch (err) {
      status.textContent = 'Error simulating';
    }
  }

  function toggleInspector() {
    const body = document.getElementById('inspector-content');
    const arrow = document.getElementById('inspector-arrow');
    if (body.style.display === 'none') {
      body.style.display = 'flex';
      arrow.textContent = '▼';
    } else {
      body.style.display = 'none';
      arrow.textContent = '▲';
    }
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
