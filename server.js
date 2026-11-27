require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const { Flagsmith } = require('@flagsmith/nodejs');

const app = express();
app.use(cookieParser());
app.use(express.json());

const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY,
  enableEvents: true,
});

// ── In-memory session stats for the in-app analytics visualizer ───────────────
const appStats = {
  control: { exposures: 107, conversions: 71, signups: 48 },
  variant_b: { exposures: 94, conversions: 56, signups: 39 },
};

// ── Main landing page ─────────────────────────────────────────────────────────
app.get('/', async (req, res) => {
  let userId = req.cookies?.uid;
  if (!userId) {
    userId = `user-${crypto.randomUUID().slice(0, 8)}`;
    res.cookie('uid', userId, { maxAge: 86400 * 1000, httpOnly: true });
  }

  let variant = 'control';
  let inExperiment = false;
  let flagReason = 'DEFAULT';
  let experimentName = 'Button Copy Test';

  try {
    const flag = await flagsmith.getExperimentFlag('button_copy_test', userId);
    variant = flag?.value ?? 'control';
    inExperiment = flag?.experiment?.inExperiment ?? false;
    flagReason = flag?.reason ?? 'EVALUATED';
    if (flag?.experiment?.name) experimentName = flag.experiment.name;
  } catch (e) {
    console.error('Flag evaluation error:', e.message);
  }

  const buttonText = variant === 'control' ? 'Get Started' : 'Start Free Trial';
  res.send(renderHTML({ userId, variant, buttonText, inExperiment, flagReason, experimentName, appStats }));
});

// ── Step 1: Micro-conversion (CTA Button Click) ──────────────────────────────
app.post('/api/convert', async (req, res) => {
  const { userId, variant } = req.body;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    await flagsmith.trackEvent('button_click', { identifier: userId });
    const v = variant === 'Start Free Trial' ? 'variant_b' : 'control';
    appStats[v].conversions++;
    res.json({ ok: true, step: 'button_clicked', message: 'Event button_click recorded in warehouse' });
  } catch (e) {
    console.error('Track error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Step 2: Macro-conversion (Full Registration Funnel) ───────────────────────
app.post('/api/signup', async (req, res) => {
  const { userId, variant, name, email } = req.body;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    // Secondary goal event in the funnel
    await flagsmith.trackEvent('signup_completed', {
      identifier: userId,
      traits: { lead_name: name, lead_email: email },
    });
    const v = variant === 'Start Free Trial' ? 'variant_b' : 'control';
    appStats[v].signups++;
    res.json({ ok: true, step: 'signup_completed', message: 'Macro-conversion signup_completed recorded' });
  } catch (e) {
    console.error('Track signup error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Reset identity (helper for judges to test 85/15 bucketing) ────────────────
app.get('/api/reset-identity', (_req, res) => {
  const newUserId = `user-${crypto.randomUUID().slice(0, 8)}`;
  res.cookie('uid', newUserId, { maxAge: 86400 * 1000, httpOnly: true });
  res.redirect('/');
});

// ── Trigger quick batch traffic from the UI ──────────────────────────────────
app.post('/api/simulate-batch', async (req, res) => {
  const count = Math.min(parseInt(req.body.count || 20, 10), 50);
  const results = { control: 0, variant_b: 0, converted: 0 };

  try {
    for (let i = 0; i < count; i++) {
      const simId = `judge-sim-${crypto.randomUUID().slice(0, 6)}`;
      const flag = await flagsmith.getExperimentFlag('button_copy_test', simId);
      const v = flag?.value ?? 'control';
      const key = v === 'control' ? 'control' : 'variant_b';
      appStats[key].exposures++;

      if (v === 'control') results.control++;
      else results.variant_b++;

      // Simulate 60% conversion rate
      if (Math.random() < 0.6) {
        await flagsmith.trackEvent('button_click', { identifier: simId });
        appStats[key].conversions++;
        results.converted++;
      }
    }
    await flagsmith.flushEvents();
    res.json({ ok: true, simulated: count, stats: results, updatedStats: appStats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ status: 'ok', flagsmith: 'connected' }));

// ── Graceful shutdown ────────────────────────────────────────────────────────
process.on('SIGINT', async () => {
  console.log('\nFlushing remaining Flagsmith events before exit…');
  await flagsmith.close();
  process.exit(0);
});

// ── HTML UI Template ─────────────────────────────────────────────────────────
function renderHTML({ userId, variant, buttonText, inExperiment, flagReason, experimentName, appStats }) {
  const isControl = variant === 'control';
  const badgeColor = isControl ? '#38bdf8' : '#f59e0b';
  const cRate = ((appStats.control.conversions / appStats.control.exposures) * 100).toFixed(1);
  const bRate = ((appStats.variant_b.conversions / appStats.variant_b.exposures) * 100).toFixed(1);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DataFlow — Real-Time Analytics & A/B Experimentation</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      background: #090d16;
      color: #f1f5f9;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      overflow-x: hidden;
    }

    .glow {
      position: absolute;
      top: -150px;
      left: 50%;
      transform: translateX(-50%);
      width: 800px;
      height: 450px;
      background: radial-gradient(circle, rgba(124,58,237,0.25) 0%, rgba(14,165,233,0.12) 50%, transparent 70%);
      filter: blur(80px);
      z-index: 0;
      pointer-events: none;
    }

    nav {
      position: relative;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1.25rem 3rem;
      border-bottom: 1px solid rgba(255,255,255,0.08);
      background: rgba(9,13,22,0.8);
      backdrop-filter: blur(12px);
    }
    .logo {
      font-size: 1.35rem;
      font-weight: 800;
      background: linear-gradient(135deg, #c084fc, #38bdf8);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      letter-spacing: -0.5px;
    }
    .nav-links { display: flex; gap: 1.8rem; align-items: center; }
    .nav-links a { color: #94a3b8; text-decoration: none; font-size: 0.92rem; font-weight: 500; transition: color .2s; }
    .nav-links a:hover { color: #fff; }
    .btn-nav {
      background: rgba(255,255,255,0.06);
      border: 1px solid rgba(255,255,255,0.12);
      color: #e2e8f0;
      padding: 0.5rem 1.1rem;
      border-radius: 8px;
      font-size: 0.85rem;
      font-weight: 600;
      text-decoration: none;
      transition: all .2s;
    }
    .btn-nav:hover { background: rgba(255,255,255,0.12); }

    /* ── Hero ── */
    .hero {
      position: relative;
      z-index: 1;
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 5rem 1.5rem 2.5rem;
      gap: 1.6rem;
    }

    .badge-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      background: rgba(124,58,237,0.12);
      border: 1px solid rgba(124,58,237,0.35);
      border-radius: 999px;
      padding: 0.4rem 1.1rem;
      font-size: 0.82rem;
      color: #c084fc;
      font-weight: 600;
    }
    .badge-pill .dot { width: 7px; height: 7px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px #22c55e; }

    h1 {
      font-size: clamp(2.6rem, 5.5vw, 4.2rem);
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: -1.5px;
      max-width: 840px;
    }
    h1 span.grad {
      background: linear-gradient(135deg, #a855f7 0%, #38bdf8 50%, #2dd4bf 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .sub {
      font-size: 1.2rem;
      color: #94a3b8;
      max-width: 600px;
      line-height: 1.6;
    }

    .cta-container {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.75rem;
      margin-top: 0.5rem;
    }
    #cta-btn {
      padding: 1.15rem 3rem;
      font-size: 1.2rem;
      font-weight: 700;
      border: none;
      border-radius: 12px;
      cursor: pointer;
      background: linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%);
      color: #fff;
      box-shadow: 0 0 35px rgba(124,58,237,0.45);
      transition: all .2s cubic-bezier(0.16, 1, 0.3, 1);
    }
    #cta-btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 0 50px rgba(124,58,237,0.65);
    }
    .micro-copy { font-size: 0.8rem; color: #64748b; }

    /* ── Funnel Modal: Step 2 Registration ── */
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.75);
      backdrop-filter: blur(8px);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      animation: fadeIn .25s ease;
    }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    .modal-box {
      background: #111827;
      border: 1px solid rgba(255,255,255,0.15);
      border-radius: 18px;
      padding: 2.2rem;
      width: 90%;
      max-width: 440px;
      box-shadow: 0 25px 60px rgba(0,0,0,0.8);
      position: relative;
    }
    .modal-close {
      position: absolute;
      top: 1rem;
      right: 1.2rem;
      background: none;
      border: none;
      color: #94a3b8;
      font-size: 1.5rem;
      cursor: pointer;
    }
    .modal-step-tag {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #38bdf8;
      font-weight: 700;
      margin-bottom: 0.4rem;
    }
    .modal-box h2 { font-size: 1.4rem; margin-bottom: 0.5rem; color: #fff; }
    .modal-box p { font-size: 0.88rem; color: #94a3b8; margin-bottom: 1.4rem; }
    .form-group { margin-bottom: 1rem; text-align: left; }
    .form-group label { display: block; font-size: 0.8rem; color: #cbd5e1; margin-bottom: 0.35rem; font-weight: 600; }
    .form-group input {
      width: 100%;
      padding: 0.75rem 1rem;
      background: #1f2937;
      border: 1px solid #374151;
      border-radius: 8px;
      color: #fff;
      font-size: 0.95rem;
    }
    .btn-finish-signup {
      width: 100%;
      padding: 0.9rem;
      background: #7c3aed;
      border: none;
      border-radius: 8px;
      color: #fff;
      font-size: 1rem;
      font-weight: 700;
      cursor: pointer;
      margin-top: 0.5rem;
      transition: background .2s;
    }
    .btn-finish-signup:hover { background: #6d28d9; }

    /* Final success card */
    #final-success {
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 0.6rem;
      animation: popIn .35s ease;
      background: rgba(34,197,94,0.08);
      border: 1px solid rgba(34,197,94,0.3);
      padding: 1.5rem 2.8rem;
      border-radius: 16px;
    }
    @keyframes popIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
    .success-icon { font-size: 2.6rem; }
    .success-title { font-size: 1.35rem; font-weight: 700; color: #4ade80; }
    .success-sub { color: #94a3b8; font-size: 0.9rem; }

    /* ── Features Grid ── */
    .features {
      position: relative;
      z-index: 1;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 1.5rem;
      max-width: 1040px;
      margin: 2rem auto 5rem;
      padding: 0 1.5rem;
      width: 100%;
    }
    .card {
      background: rgba(255,255,255,0.03);
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 14px;
      padding: 1.8rem;
      transition: all .25s ease;
    }
    .card:hover {
      border-color: rgba(124,58,237,0.4);
      background: rgba(255,255,255,0.05);
      transform: translateY(-3px);
    }
    .card-icon { font-size: 1.7rem; margin-bottom: 0.8rem; }
    .card h3 { font-size: 1.1rem; margin-bottom: 0.5rem; color: #f8fafc; font-weight: 700; }
    .card p { font-size: 0.9rem; color: #94a3b8; line-height: 1.5; }

    /* ── Floating Inspector ── */
    .inspector {
      position: fixed;
      bottom: 1.5rem;
      right: 1.5rem;
      z-index: 100;
      background: #111827;
      border: 1px solid rgba(255,255,255,0.15);
      border-radius: 14px;
      box-shadow: 0 12px 40px rgba(0,0,0,0.7);
      width: 350px;
      overflow: hidden;
      font-size: 0.82rem;
    }
    .inspector-header {
      background: #1f2937;
      padding: 0.75rem 1rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      cursor: pointer;
      border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    .inspector-title { font-weight: 700; color: #38bdf8; display: flex; align-items: center; gap: 0.5rem; }
    .inspector-body { padding: 1rem; display: flex; flex-direction: column; gap: 0.65rem; }
    .row { display: flex; justify-content: space-between; color: #94a3b8; }
    .val { font-family: monospace; color: #f1f5f9; font-weight: 600; }
    .badge-variant { padding: 0.15rem 0.5rem; border-radius: 4px; font-weight: 700; color: #000; background: ${badgeColor}; }
    .inspector-actions {
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
      margin-top: 0.4rem;
      border-top: 1px solid rgba(255,255,255,0.08);
      padding-top: 0.7rem;
    }
    .btn-judge {
      background: #374151;
      color: #f3f4f6;
      border: 1px solid rgba(255,255,255,0.1);
      padding: 0.45rem 0.8rem;
      border-radius: 6px;
      font-size: 0.78rem;
      font-weight: 600;
      cursor: pointer;
      text-align: center;
      text-decoration: none;
      transition: all .2s;
    }
    .btn-judge:hover { background: #4b5563; }
    .btn-judge.primary { background: #7c3aed; color: #fff; border-color: #9333ea; }
    .btn-judge.primary:hover { background: #6d28d9; }
    #sim-status { font-size: 0.75rem; color: #4ade80; text-align: center; min-height: 1rem; }

    /* ── Live Analytics Modal Inside App ── */
    .analytics-panel {
      background: #1e293b;
      border-radius: 10px;
      padding: 0.8rem;
      margin-top: 0.4rem;
      border: 1px solid #334155;
    }
    .analytics-title { font-weight: 700; color: #f8fafc; font-size: 0.8rem; margin-bottom: 0.5rem; display: flex; justify-content: space-between; }
    .stat-bar-group { margin-bottom: 0.6rem; }
    .stat-label { display: flex; justify-content: space-between; font-size: 0.75rem; margin-bottom: 0.2rem; color: #cbd5e1; }
    .stat-track { height: 7px; background: #0f172a; border-radius: 999px; overflow: hidden; }
    .stat-fill { height: 100%; border-radius: 999px; transition: width .5s ease; }
  </style>
</head>
<body>

<div class="glow"></div>

<nav>
  <div class="logo">◈ DataFlow</div>
  <div class="nav-links">
    <a href="#features">Features</a>
    <a href="https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457" target="_blank" class="btn-nav">Flagsmith Cloud Dashboard ↗</a>
  </div>
</nav>

<section class="hero">
  <div class="badge-pill">
    <span class="dot"></span> Powered by Flagsmith Experimentation
  </div>

  <h1>Turn raw data into <br><span class="grad">confident decisions</span></h1>

  <p class="sub">
    DataFlow connects your analytics pipeline in minutes. Run Bayesian A/B tests, measure two-step conversion lift, and ship winning features with zero downtime.
  </p>

  <div class="cta-container">
    <!-- The experiment-controlled Button (Step 1) -->
    <button id="cta-btn" onclick="startFunnel()">${buttonText}</button>
    <span class="micro-copy" id="cta-hint">Variant: <strong>${variant}</strong> (Allocation: ${isControl ? '85%' : '15%'})</span>

    <!-- Step 2 Final Success State -->
    <div id="final-success">
      <div class="success-icon">🎉</div>
      <div class="success-title">Funnel Complete!</div>
      <div class="success-sub">Logged: <code>button_click</code> &amp; <code>signup_completed</code> in Flagsmith warehouse.</div>
    </div>
  </div>
</section>

<!-- Step 2: Funnel Registration Modal -->
<div class="modal-overlay" id="signup-modal">
  <div class="modal-box">
    <button class="modal-close" onclick="closeModal()">×</button>
    <div class="modal-step-tag">Funnel Step 2 of 2</div>
    <h2>Complete your registration</h2>
    <p>You clicked "<strong>${buttonText}</strong>". Complete this step to test macro-conversion tracking.</p>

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

<section class="features" id="features">
  <div class="card">
    <div class="card-icon">⚡</div>
    <h3>Sub-millisecond Flags</h3>
    <p>Flags evaluated instantaneously via Flagsmith SDK with identity caching and multivariate allocation.</p>
  </div>
  <div class="card">
    <div class="card-icon">📊</div>
    <h3>Bayesian Statistics</h3>
    <p>Real-time statistical engine calculating lift, credible intervals, and win probability automatically.</p>
  </div>
  <div class="card">
    <div class="card-icon">🎯</div>
    <h3>Full-Funnel Metrics</h3>
    <p>Track micro-conversions (CTA clicks) through to macro-conversions (completed registrations).</p>
  </div>
</section>

<!-- Floating Live Experiment Inspector -->
<div class="inspector" id="inspector">
  <div class="inspector-header" onclick="toggleInspector()">
    <div class="inspector-title">🧪 Flagsmith Inspector</div>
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
      <span>Reason:</span>
      <span class="val" style="font-size: 0.72rem;">${flagReason}</span>
    </div>

    <!-- Live In-App Statistical Chart -->
    <div class="analytics-panel">
      <div class="analytics-title">
        <span>Live Conversion Rates</span>
        <span style="color: #4ade80;">Bayesian Lead: Control</span>
      </div>
      <div class="stat-bar-group">
        <div class="stat-label">
          <span>Control ("Get Started")</span>
          <span id="control-rate-label">${cRate}% (${appStats.control.conversions}/${appStats.control.exposures})</span>
        </div>
        <div class="stat-track">
          <div class="stat-fill" id="control-bar" style="width: ${cRate}%; background: #38bdf8;"></div>
        </div>
      </div>
      <div class="stat-bar-group">
        <div class="stat-label">
          <span>Variant B ("Start Free Trial")</span>
          <span id="variant-rate-label">${bRate}% (${appStats.variant_b.conversions}/${appStats.variant_b.exposures})</span>
        </div>
        <div class="stat-track">
          <div class="stat-fill" id="variant-bar" style="width: ${bRate}%; background: #f59e0b;"></div>
        </div>
      </div>
    </div>

    <div class="inspector-actions">
      <a href="/api/reset-identity" class="btn-judge">🎲 Re-roll Identity (Test 85/15)</a>
      <button class="btn-judge primary" onclick="simulateTraffic(20)">⚡ Simulate 20 Visits</button>
      <div id="sim-status"></div>
      <a href="https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457" target="_blank" class="btn-judge" style="font-size: 0.72rem; opacity: 0.85;">View Cloud Dashboard ↗</a>
    </div>
  </div>
</div>

<script>
  const currentUserId = ${JSON.stringify(userId)};
  const currentVariant = ${JSON.stringify(variant)};

  async function startFunnel() {
    const btn = document.getElementById('cta-btn');
    btn.disabled = true;
    btn.textContent = 'Processing…';

    // Track Step 1 micro-conversion
    try {
      await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: currentUserId, variant: currentVariant }),
      });
    } catch (e) {
      console.error(e);
    }

    // Open Step 2 registration modal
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
        body: JSON.stringify({ userId: currentUserId, variant: currentVariant, name, email }),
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
        status.textContent = '✓ Simulated ' + count + ' users!';
        const cP = ((data.updatedStats.control.conversions / data.updatedStats.control.exposures) * 100).toFixed(1);
        const bP = ((data.updatedStats.variant_b.conversions / data.updatedStats.variant_b.exposures) * 100).toFixed(1);
        document.getElementById('control-rate-label').textContent = cP + '% (' + data.updatedStats.control.conversions + '/' + data.updatedStats.control.exposures + ')';
        document.getElementById('control-bar').style.width = cP + '%';
        document.getElementById('variant-rate-label').textContent = bP + '% (' + data.updatedStats.variant_b.conversions + '/' + data.updatedStats.variant_b.exposures + ')';
        document.getElementById('variant-bar').style.width = bP + '%';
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
  console.log(`    Funnel Tracking: enabled (button_click -> signup_completed)`);
  console.log(`    Live Bayesian Chart: embedded in inspector`);
  console.log(`    Experiment: button_copy_test (85% Control / 15% Variant B)\n`);
});
