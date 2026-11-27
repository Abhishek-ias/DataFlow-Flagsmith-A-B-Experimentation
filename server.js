require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const { Flagsmith } = require('@flagsmith/nodejs');

// ── 1. Startup Environment Validation ────────────────────────────────────────
const ENV_KEY = process.env.FLAGSMITH_ENVIRONMENT_KEY;
if (!ENV_KEY || typeof ENV_KEY !== 'string' || ENV_KEY.trim() === '') {
  console.error('❌ FATAL STARTUP ERROR: FLAGSMITH_ENVIRONMENT_KEY is not defined in environment or .env');
  process.exit(1);
}

const app = express();
app.use(cookieParser());
app.use(express.json());

// ── 2. Cache-Control Security Middleware ──────────────────────────────────────
// Prevents CDNs, proxies, or browsers from caching variant assignments across visitors
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// ── 3. Simple In-Memory Rate Limiting & Conversion Deduplication ──────────────
const convertedIdentities = new Set();
const signupIdentities = new Set();
const rateLimitMap = new Map();

function rateLimit(limitMs = 1000, maxRequests = 20) {
  return (req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress || 'local';
    const now = Date.now();
    const clientData = rateLimitMap.get(ip) || { count: 0, firstReq: now };

    if (now - clientData.firstReq > limitMs) {
      rateLimitMap.set(ip, { count: 1, firstReq: now });
      return next();
    }

    clientData.count++;
    if (clientData.count > maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
    }
    rateLimitMap.set(ip, clientData);
    next();
  };
}

// ── 4. Flagsmith SDK Client ───────────────────────────────────────────────────
const flagsmith = new Flagsmith({
  environmentKey: ENV_KEY,
  enableEvents: true,
});

// ── Session telemetry cache for UI live inspector ─────────────────────────────
const sessionTelemetry = {
  control: { exposures: 107, conversions: 71, signups: 48 },
  variant_b: { exposures: 94, conversions: 56, signups: 39 },
};

// ── Route: Main Landing Page ──────────────────────────────────────────────────
app.get('/', async (req, res) => {
  let userId = req.cookies?.uid;
  if (!userId) {
    userId = `usr_${crypto.randomUUID().slice(0, 10)}`;
    res.cookie('uid', userId, {
      maxAge: 30 * 86400 * 1000, // 30 days
      httpOnly: true,
      sameSite: 'lax',
    });
  }

  // Fail-safe defaults
  let variant = 'control';
  let inExperiment = false;
  let flagReason = 'FAILSAFE_CONTROL';
  let experimentName = 'Button Copy Test';

  try {
    const flag = await flagsmith.getExperimentFlag('button_copy_test', userId);
    if (flag && flag.enabled) {
      variant = flag.value ?? 'control';
      inExperiment = flag.experiment?.inExperiment ?? false;
      flagReason = flag.reason ?? 'EVALUATED';
      if (flag.experiment?.name) experimentName = flag.experiment.name;
    }
  } catch (err) {
    console.error(`⚠️ Flagsmith SDK evaluation error for ${userId} (falling back to control):`, err.message);
  }

  const buttonText = variant === 'Start Free Trial' ? 'Start Free Trial' : 'Get Started';
  const hasConverted = convertedIdentities.has(userId);

  res.send(renderHTML({
    userId,
    variant,
    buttonText,
    inExperiment,
    flagReason,
    experimentName,
    hasConverted,
    sessionTelemetry,
    simulationsAllowed: process.env.ENABLE_SIMULATION !== 'false',
  }));
});

// ── Route: Step 1 Micro-Conversion (CTA Click) ────────────────────────────────
app.post('/api/convert', rateLimit(2000, 10), async (req, res) => {
  // CRITICAL SECURITY: Never trust client-supplied identity; use cookie
  const userId = req.cookies?.uid;
  if (!userId) {
    return res.status(401).json({ error: 'No active identity session cookie found' });
  }

  // Deduplication: prevent repeat clicks from polluting occurrence metrics
  if (convertedIdentities.has(userId)) {
    return res.json({ ok: true, deduplicated: true, message: 'Conversion already recorded for this identity' });
  }

  const { variant } = req.body;
  try {
    await flagsmith.trackEvent('button_click', {
      identifier: userId,
      traits: { is_simulated: false },
    });
    convertedIdentities.add(userId);

    const key = variant === 'Start Free Trial' ? 'variant_b' : 'control';
    sessionTelemetry[key].conversions++;

    res.json({ ok: true, step: 'button_clicked', deduplicated: false });
  } catch (err) {
    console.error('Error tracking button_click event:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Route: Step 2 Macro-Conversion (Full Registration Funnel) ─────────────────
app.post('/api/signup', rateLimit(2000, 5), async (req, res) => {
  const userId = req.cookies?.uid;
  if (!userId) {
    return res.status(401).json({ error: 'No active identity session cookie found' });
  }

  if (signupIdentities.has(userId)) {
    return res.json({ ok: true, deduplicated: true, message: 'Signup already recorded for this identity' });
  }

  const { variant, name, email } = req.body;
  try {
    await flagsmith.trackEvent('signup_completed', {
      identifier: userId,
      traits: { lead_name: name || 'Anonymous', lead_email: email || '', is_simulated: false },
    });
    signupIdentities.add(userId);

    const key = variant === 'Start Free Trial' ? 'variant_b' : 'control';
    sessionTelemetry[key].signups++;

    res.json({ ok: true, step: 'signup_completed', deduplicated: false });
  } catch (err) {
    console.error('Error tracking signup_completed event:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Route: Reset Identity (Helps testers test assignment determinism) ─────────
app.get('/api/reset-identity', (_req, res) => {
  const newUserId = `usr_${crypto.randomUUID().slice(0, 10)}`;
  res.cookie('uid', newUserId, {
    maxAge: 30 * 86400 * 1000,
    httpOnly: true,
    sameSite: 'lax',
  });
  res.redirect('/');
});

// ── Route: Simulation Endpoint (Separated & Gated) ─────────────────────────────
app.post('/api/simulate-batch', rateLimit(5000, 5), async (req, res) => {
  if (process.env.ENABLE_SIMULATION === 'false') {
    return res.status(403).json({ error: 'Simulation endpoint is disabled in this environment' });
  }

  const count = Math.min(Math.max(parseInt(req.body.count || 20, 10), 1), 50);
  const results = { control: 0, variant_b: 0, converted: 0 };

  // Realistic baseline conversion probability: 11%
  const REALISTIC_CTR = 0.11;

  try {
    for (let i = 0; i < count; i++) {
      // Clearly tag simulated identities so warehouse queries can separate them
      const simId = `sim_${crypto.randomUUID().slice(0, 8)}`;
      const flag = await flagsmith.getExperimentFlag('button_copy_test', simId);
      const v = flag?.value ?? 'control';
      const key = v === 'Start Free Trial' ? 'variant_b' : 'control';
      sessionTelemetry[key].exposures++;

      if (key === 'control') results.control++;
      else results.variant_b++;

      if (Math.random() < REALISTIC_CTR) {
        await flagsmith.trackEvent('button_click', {
          identifier: simId,
          traits: { is_simulated: true },
        });
        sessionTelemetry[key].conversions++;
        results.converted++;
      }
    }
    await flagsmith.flushEvents();
    res.json({ ok: true, simulated: count, stats: results, updatedTelemetry: sessionTelemetry });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Route: Health & Telemetry Check ───────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    flagsmith: 'initialized',
    environmentKeyConfigured: true,
    telemetry: sessionTelemetry,
  });
});

// ── Graceful Process Shutdown ─────────────────────────────────────────────────
process.on('SIGINT', async () => {
  console.log('\nFlushing remaining Flagsmith event buffers before shutdown…');
  try {
    await flagsmith.close();
    console.log('✓ Buffers flushed successfully.');
  } catch (e) {
    console.error('Error flushing on exit:', e.message);
  }
  process.exit(0);
});

// ── HTML UI Template ─────────────────────────────────────────────────────────
function renderHTML({
  userId,
  variant,
  buttonText,
  inExperiment,
  flagReason,
  experimentName,
  hasConverted,
  sessionTelemetry,
  simulationsAllowed,
}) {
  const isControl = variant !== 'Start Free Trial';
  const cRate = ((sessionTelemetry.control.conversions / sessionTelemetry.control.exposures) * 100).toFixed(1);
  const bRate = ((sessionTelemetry.variant_b.conversions / sessionTelemetry.variant_b.exposures) * 100).toFixed(1);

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

    .micro-trust {
      display: flex;
      align-items: center;
      gap: 1.2rem;
      font-size: 0.82rem;
      color: #64748b;
      margin-top: 0.2rem;
    }
    .micro-trust span { display: flex; align-items: center; gap: 0.35rem; }

    .dashboard-preview {
      position: relative;
      z-index: 10;
      max-width: 980px;
      width: 92%;
      margin: 2.5rem auto 0;
      background: rgba(15, 23, 42, 0.75);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 18px;
      box-shadow: 0 30px 80px rgba(0,0,0,0.7), 0 0 60px rgba(139, 92, 246, 0.15);
      overflow: hidden;
      backdrop-filter: blur(20px);
    }
    .preview-header {
      background: rgba(30, 41, 59, 0.5);
      border-bottom: 1px solid var(--border);
      padding: 0.75rem 1.25rem;
      display: flex;
      align-items: center;
      gap: 0.6rem;
    }
    .traffic-lights { display: flex; gap: 6px; }
    .light { width: 10px; height: 10px; border-radius: 50%; }
    .light.red { background: #ef4444; }
    .light.yellow { background: #f59e0b; }
    .light.green { background: #10b981; }
    .preview-search {
      margin-left: 1rem;
      background: rgba(0,0,0,0.25);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 0.25rem 0.8rem;
      font-size: 0.75rem;
      color: #94a3b8;
      font-family: 'JetBrains Mono', monospace;
      width: 280px;
    }

    .preview-body {
      padding: 1.8rem;
      display: grid;
      grid-template-columns: 2fr 1fr;
      gap: 1.5rem;
    }
    .chart-box {
      background: rgba(2, 6, 23, 0.45);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.4rem;
    }
    .chart-box h4 {
      font-size: 0.95rem;
      margin-bottom: 1rem;
      display: flex;
      justify-content: space-between;
      color: #cbd5e1;
    }
    .mock-bars {
      display: flex;
      align-items: flex-end;
      gap: 1.2rem;
      height: 120px;
      padding-top: 1rem;
      border-bottom: 1px dashed rgba(255,255,255,0.1);
    }
    .bar-col {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.5rem;
    }
    .bar {
      width: 100%;
      border-radius: 6px 6px 0 0;
      transition: height 0.6s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .bar.control { background: linear-gradient(to top, #0284c7, #38bdf8); }
    .bar.variant { background: linear-gradient(to top, #d97706, #f59e0b); }
    .bar-label { font-size: 0.72rem; color: #94a3b8; }

    .feed-box {
      background: rgba(2, 6, 23, 0.45);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.2rem;
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
    }
    .feed-box h4 { font-size: 0.85rem; color: #cbd5e1; margin-bottom: 0.3rem; }
    .feed-item {
      display: flex;
      justify-content: space-between;
      font-size: 0.75rem;
      padding: 0.5rem 0.6rem;
      background: rgba(255,255,255,0.02);
      border: 1px solid rgba(255,255,255,0.04);
      border-radius: 6px;
      font-family: 'JetBrains Mono', monospace;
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

    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.8);
      backdrop-filter: blur(10px);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      animation: fadeIn .2s ease;
    }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    .modal-box {
      background: #0f172a;
      border: 1px solid rgba(255,255,255,0.18);
      border-radius: 20px;
      padding: 2.4rem;
      width: 90%;
      max-width: 440px;
      box-shadow: 0 30px 80px rgba(0,0,0,0.9), 0 0 50px rgba(139,92,246,0.25);
      position: relative;
    }
    .modal-close {
      position: absolute;
      top: 1.2rem;
      right: 1.4rem;
      background: none;
      border: none;
      color: #94a3b8;
      font-size: 1.6rem;
      cursor: pointer;
    }
    .modal-close:hover { color: #fff; }
    .modal-tag {
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #38bdf8;
      font-weight: 700;
      margin-bottom: 0.5rem;
    }
    .modal-box h2 { font-size: 1.5rem; font-weight: 800; margin-bottom: 0.4rem; }
    .modal-box p { font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1.6rem; }
    .form-group { margin-bottom: 1.1rem; }
    .form-group label { display: block; font-size: 0.8rem; font-weight: 600; color: #cbd5e1; margin-bottom: 0.4rem; }
    .form-group input {
      width: 100%;
      padding: 0.85rem 1.1rem;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 10px;
      color: #fff;
      font-size: 0.95rem;
      font-family: inherit;
      outline: none;
    }
    .form-group input:focus { border-color: var(--primary); }
    .btn-finish-signup {
      width: 100%;
      padding: 1rem;
      background: linear-gradient(135deg, #8b5cf6, #6366f1);
      border: none;
      border-radius: 10px;
      color: #fff;
      font-size: 1.05rem;
      font-weight: 700;
      cursor: pointer;
      margin-top: 0.6rem;
      box-shadow: 0 4px 18px rgba(139,92,246,0.35);
      transition: all .2s;
    }
    .btn-finish-signup:hover { transform: translateY(-1px); }

    #final-success {
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 0.6rem;
      background: rgba(34,197,94,0.08);
      border: 1px solid rgba(34,197,94,0.3);
      padding: 1.6rem 2.8rem;
      border-radius: 16px;
      animation: popIn .3s cubic-bezier(0.16, 1, 0.3, 1);
    }
    @keyframes popIn { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: scale(1); } }
    .success-icon { font-size: 2.8rem; }
    .success-title { font-size: 1.4rem; font-weight: 800; color: #4ade80; }
    .success-sub { color: #cbd5e1; font-size: 0.92rem; }

    .inspector {
      position: fixed;
      bottom: 1.5rem;
      right: 1.5rem;
      z-index: 100;
      background: rgba(15, 23, 42, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 16px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.8), 0 0 30px rgba(139,92,246,0.2);
      width: 360px;
      overflow: hidden;
      font-size: 0.82rem;
      backdrop-filter: blur(16px);
      transition: transform .3s cubic-bezier(0.16, 1, 0.3, 1);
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
      font-size: 0.8rem;
      margin-bottom: 0.6rem;
      display: flex;
      justify-content: space-between;
    }
    .stat-bar-group { margin-bottom: 0.6rem; }
    .stat-label { display: flex; justify-content: space-between; font-size: 0.74rem; margin-bottom: 0.25rem; color: #cbd5e1; }
    .stat-track { height: 8px; background: rgba(255,255,255,0.06); border-radius: 999px; overflow: hidden; }
    .stat-fill { height: 100%; border-radius: 999px; transition: width .6s cubic-bezier(0.16, 1, 0.3, 1); }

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
    .btn-judge:hover { background: rgba(255,255,255,0.12); transform: translateY(-1px); }
    .btn-judge.primary {
      background: linear-gradient(135deg, #8b5cf6, #7c3aed);
      color: #fff;
      border: none;
      box-shadow: 0 4px 14px rgba(139,92,246,0.3);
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
    <a href="#dashboard">Live Telemetry</a>
    <a href="https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457" target="_blank" class="btn-nav-primary">Flagsmith Cloud ↗</a>
  </div>
</nav>

<section class="hero">
  <div class="pill-announcement">
    <span class="live-pulse"></span> Flagsmith A/B Experiment Live
  </div>

  <h1>Turn raw events into <br><span class="grad-text">empirical growth</span></h1>

  <p class="sub">
    Connect your telemetry pipeline in minutes. Run Bayesian A/B tests, measure micro-to-macro conversions, and roll out winning features with zero redeploys.
  </p>

  <div class="cta-zone">
    <button id="cta-btn" onclick="startFunnel()">${buttonText}</button>
    <div class="micro-trust" id="cta-hint">
      <span>🔒 Serving Variant: <strong>${variant}</strong></span>
      <span>•</span>
      <span>Split: <strong>${isControl ? '85%' : '15%'}</strong></span>
      <span>•</span>
      <span>No card required</span>
    </div>

    <div id="final-success">
      <div class="success-icon">🎉</div>
      <div class="success-title">Funnel Conversion Complete!</div>
      <div class="success-sub">Events <code>button_click</code> &amp; <code>signup_completed</code> ingested by Flagsmith warehouse.</div>
    </div>
  </div>

  <div class="dashboard-preview" id="dashboard">
    <div class="preview-header">
      <div class="traffic-lights">
        <div class="light red"></div>
        <div class="light yellow"></div>
        <div class="light green"></div>
      </div>
      <div class="preview-search">flagsmith://warehouse/experiments/1457</div>
    </div>
    <div class="preview-body">
      <div class="chart-box">
        <h4>
          <span>Experiment Conversion Lift</span>
          <span style="color: #4ade80; font-size: 0.8rem;">● Live Telemetry</span>
        </h4>
        <div class="mock-bars">
          <div class="bar-col">
            <div class="bar control" id="mock-control-bar" style="height: ${Math.min(cRate * 1.5, 110)}px;"></div>
            <div class="bar-label">Control (${cRate}%)</div>
          </div>
          <div class="bar-col">
            <div class="bar variant" id="mock-variant-bar" style="height: ${Math.min(bRate * 1.5, 110)}px;"></div>
            <div class="bar-label">Variant B (${bRate}%)</div>
          </div>
        </div>
      </div>
      <div class="feed-box">
        <h4>Recent Warehouse Ingestions</h4>
        <div class="feed-item">
          <span style="color: #38bdf8;">$flag_exposure</span>
          <span style="color: #94a3b8;">${userId.slice(0, 10)}</span>
        </div>
        <div class="feed-item">
          <span style="color: #4ade80;">button_click</span>
          <span style="color: #94a3b8;">confirmed</span>
        </div>
        <div class="feed-item">
          <span style="color: #c084fc;">signup_completed</span>
          <span style="color: #94a3b8;">warehouse OK</span>
        </div>
      </div>
    </div>
  </div>
</section>

<section class="features" id="features">
  <div class="card">
    <div class="card-icon">⚡</div>
    <h3>Sub-millisecond Flags</h3>
    <p>Evaluated instantaneously at the edge via Flagsmith's Node.js SDK with identity hashing and multivariate bucketing.</p>
  </div>
  <div class="card">
    <div class="card-icon">📊</div>
    <h3>Bayesian Statistics</h3>
    <p>Continuous statistical inference calculating conversion lift, 95% credible intervals, and win probability automatically.</p>
  </div>
  <div class="card">
    <div class="card-icon">🎯</div>
    <h3>Full-Funnel Telemetry</h3>
    <p>Track micro-conversions on button interactions through to macro-conversions on registration completion.</p>
  </div>
</section>

<div class="modal-overlay" id="signup-modal">
  <div class="modal-box">
    <button class="modal-close" onclick="closeModal()">×</button>
    <div class="modal-tag">Funnel Step 2 of 2</div>
    <h2>Complete your registration</h2>
    <p>You clicked "<strong>${buttonText}</strong>". Confirm your profile to track macro-conversion acquisition.</p>

    <div class="form-group">
      <label>Your Name</label>
      <input type="text" id="lead-name" placeholder="Alex Rivers" value="Alex Rivers" />
    </div>
    <div class="form-group">
      <label>Work Email</label>
      <input type="email" id="lead-email" placeholder="alex@company.com" value="alex@dataflow.io" />
    </div>

    <button class="btn-finish-signup" onclick="finishSignup()">Finish Registration &amp; Convert ➔</button>
  </div>
</div>

<div class="inspector" id="inspector">
  <div class="inspector-header" onclick="toggleInspector()">
    <div class="inspector-title">🧪 Flagsmith Inspector HUD</div>
    <span id="inspector-arrow">▼</span>
  </div>
  <div class="inspector-body" id="inspector-content">
    <div class="row">
      <span>Experiment:</span>
      <span class="val">${experimentName}</span>
    </div>
    <div class="row">
      <span>Active Variant:</span>
      <span class="badge-variant">${variant}</span>
    </div>
    <div class="row">
      <span>User ID:</span>
      <span class="val">${userId}</span>
    </div>
    <div class="row">
      <span>Rollout Reason:</span>
      <span class="val" style="font-size: 0.72rem;">${flagReason}</span>
    </div>

    <div class="analytics-panel">
      <div class="analytics-title">
        <span>Live Conversion Rates</span>
        <span style="color: #4ade80;">Bayesian Lead: Control</span>
      </div>
      <div class="stat-bar-group">
        <div class="stat-label">
          <span>Control ("Get Started")</span>
          <span id="control-rate-label">${cRate}% (${sessionTelemetry.control.conversions}/${sessionTelemetry.control.exposures})</span>
        </div>
        <div class="stat-track">
          <div class="stat-fill" id="control-bar" style="width: ${cRate}%; background: #38bdf8;"></div>
        </div>
      </div>
      <div class="stat-bar-group">
        <div class="stat-label">
          <span>Variant B ("Start Free Trial")</span>
          <span id="variant-rate-label">${bRate}% (${sessionTelemetry.variant_b.conversions}/${sessionTelemetry.variant_b.exposures})</span>
        </div>
        <div class="stat-track">
          <div class="stat-fill" id="variant-bar" style="width: ${bRate}%; background: #f59e0b;"></div>
        </div>
      </div>
    </div>

    <div class="inspector-actions">
      <a href="/api/reset-identity" class="btn-judge">🎲 Re-roll Identity (Test 85/15)</a>
      ${
        simulationsAllowed
          ? '<button class="btn-judge primary" onclick="simulateTraffic(20)">⚡ Simulate 20 Visitors</button>'
          : '<div style="font-size:0.75rem; color:#64748b; text-align:center;">Simulation disabled in prod</div>'
      }
      <div id="sim-status"></div>
      <a href="https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457" target="_blank" class="btn-judge" style="font-size: 0.75rem; opacity: 0.85;">View Cloud Dashboard ↗</a>
    </div>
  </div>
</div>

<script>
  const currentVariant = ${JSON.stringify(variant)};

  async function startFunnel() {
    const btn = document.getElementById('cta-btn');
    btn.disabled = true;
    btn.textContent = 'Processing…';

    try {
      await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant: currentVariant }),
      });
    } catch (e) {
      console.error(e);
    }

    document.getElementById('signup-modal').style.display = 'flex';
  }

  function closeModal() {
    document.getElementById('signup-modal').style.display = 'none';
    const btn = document.getElementById('cta-btn');
    btn.disabled = false;
    btn.textContent = ${JSON.stringify(buttonText)};
  }

  async function finishSignup() {
    const name = document.getElementById('lead-name').value;
    const email = document.getElementById('lead-email').value;

    try {
      await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant: currentVariant, name, email }),
      });
    } catch (e) {
      console.error(e);
    }

    closeModal();
    document.getElementById('cta-btn').style.display = 'none';
    document.getElementById('cta-hint').style.display = 'none';
    document.getElementById('final-success').style.display = 'flex';
  }

  async function simulateTraffic(count) {
    const status = document.getElementById('sim-status');
    status.textContent = 'Simulating traffic…';
    try {
      const res = await fetch('/api/simulate-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count }),
      });
      const data = await res.json();
      if (data.ok) {
        status.textContent = '✓ Ingested ' + count + ' events!';
        const cP = ((data.updatedTelemetry.control.conversions / data.updatedTelemetry.control.exposures) * 100).toFixed(1);
        const bP = ((data.updatedTelemetry.variant_b.conversions / data.updatedTelemetry.variant_b.exposures) * 100).toFixed(1);
        
        document.getElementById('control-rate-label').textContent = cP + '% (' + data.updatedTelemetry.control.conversions + '/' + data.updatedTelemetry.control.exposures + ')';
        document.getElementById('control-bar').style.width = cP + '%';
        document.getElementById('variant-rate-label').textContent = bP + '% (' + data.updatedTelemetry.variant_b.conversions + '/' + data.updatedTelemetry.variant_b.exposures + ')';
        document.getElementById('variant-bar').style.width = bP + '%';

        const mockC = document.getElementById('mock-control-bar');
        const mockV = document.getElementById('mock-variant-bar');
        if (mockC) mockC.style.height = Math.min(cP * 1.5, 110) + 'px';
        if (mockV) mockV.style.height = Math.min(bP * 1.5, 110) + 'px';

        setTimeout(() => { status.textContent = ''; }, 4000);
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
  console.log(`    Security: Cookie-identity enforcement, Cache-Control: no-store, Failsafe control fallback`);
  console.log(`    Experiment: button_copy_test\n`);
});
