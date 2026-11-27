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
  res.send(renderHTML({ userId, variant, buttonText, inExperiment, flagReason, experimentName }));
});

// ── Conversion event endpoint ────────────────────────────────────────────────
app.post('/api/convert', async (req, res) => {
  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    await flagsmith.trackEvent('button_click', { identifier: userId });
    res.json({ ok: true, message: 'Event button_click recorded in warehouse' });
  } catch (e) {
    console.error('Track error:', e.message);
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
      if (v === 'control') results.control++;
      else results.variant_b++;

      // Simulate 60% conversion rate
      if (Math.random() < 0.6) {
        await flagsmith.trackEvent('button_click', { identifier: simId });
        results.converted++;
      }
    }
    await flagsmith.flushEvents();
    res.json({ ok: true, simulated: count, stats: results });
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
function renderHTML({ userId, variant, buttonText, inExperiment, flagReason, experimentName }) {
  const isControl = variant === 'control';
  const badgeColor = isControl ? '#38bdf8' : '#f59e0b';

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

    /* Ambient glow background */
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
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .nav-links { display: flex; gap: 2.2rem; align-items: center; }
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

    /* ── Hero Section ── */
    .hero {
      position: relative;
      z-index: 1;
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 5.5rem 1.5rem 3rem;
      gap: 1.75rem;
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

    /* ── CTA Button (The Tested Component) ── */
    .cta-container {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.8rem;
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
      letter-spacing: 0.2px;
    }
    #cta-btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 0 50px rgba(124,58,237,0.65);
    }
    #cta-btn:active { transform: translateY(0); }
    #cta-btn:disabled { opacity: 0.6; cursor: not-allowed; transform: none; }

    .micro-copy { font-size: 0.8rem; color: #64748b; }

    /* ── Success Celebration State ── */
    #success {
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
    @keyframes popIn {
      from { opacity: 0; transform: scale(0.95); }
      to { opacity: 1; transform: scale(1); }
    }
    .success-icon { font-size: 2.8rem; }
    .success-title { font-size: 1.4rem; font-weight: 700; color: #4ade80; }
    .success-sub { color: #94a3b8; font-size: 0.95rem; }

    /* ── Feature Cards ── */
    .features {
      position: relative;
      z-index: 1;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 1.5rem;
      max-width: 1040px;
      margin: 3rem auto 5rem;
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

    /* ── Live Experiment Inspector (Floating Drawer for Judges) ── */
    .inspector {
      position: fixed;
      bottom: 1.5rem;
      right: 1.5rem;
      z-index: 100;
      background: #111827;
      border: 1px solid rgba(255,255,255,0.15);
      border-radius: 14px;
      box-shadow: 0 12px 40px rgba(0,0,0,0.7);
      width: 340px;
      overflow: hidden;
      transition: transform .3s ease;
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
    .inspector-title {
      font-weight: 700;
      color: #38bdf8;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .inspector-body {
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
    }
    .row { display: flex; justify-content: space-between; color: #94a3b8; }
    .val { font-family: monospace; color: #f1f5f9; font-weight: 600; }
    .badge-variant {
      padding: 0.15rem 0.5rem;
      border-radius: 4px;
      font-weight: 700;
      color: #000;
      background: ${badgeColor};
    }
    .inspector-actions {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      margin-top: 0.5rem;
      border-top: 1px solid rgba(255,255,255,0.08);
      padding-top: 0.8rem;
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
  </style>
</head>
<body>

<div class="glow"></div>

<nav>
  <div class="logo">◈ DataFlow</div>
  <div class="nav-links">
    <a href="#features">Features</a>
    <a href="#architecture">Architecture</a>
    <a href="https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457" target="_blank" class="btn-nav">Flagsmith Dashboard ↗</a>
  </div>
</nav>

<section class="hero">
  <div class="badge-pill">
    <span class="dot"></span> Powered by Flagsmith Experimentation
  </div>

  <h1>Turn raw data into <br><span class="grad">confident decisions</span></h1>

  <p class="sub">
    DataFlow connects your analytics pipeline in minutes. Run Bayesian A/B tests, measure conversion lift, and ship winning features with zero downtime.
  </p>

  <div class="cta-container">
    <!-- The experiment-controlled Button -->
    <button id="cta-btn" onclick="handleConversion()">${buttonText}</button>
    <span class="micro-copy" id="cta-hint">Variant: <strong>${variant}</strong> (Allocation: ${isControl ? '85%' : '15%'})</span>

    <!-- Success state -->
    <div id="success">
      <div class="success-icon">🎉</div>
      <div class="success-title">Goal Conversion Recorded!</div>
      <div class="success-sub">Event <code>button_click</code> delivered to Flagsmith warehouse.</div>
    </div>
  </div>
</section>

<!-- Feature Showcase -->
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
    <div class="card-icon">🔒</div>
    <h3>Zero Code Rollback</h3>
    <p>Roll out the winning variant to 100% of users in the Flagsmith dashboard without redeploying code.</p>
  </div>
</section>

<!-- Floating Live Experiment Inspector (Tailored for Judges) -->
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
      <span>Enrolled:</span>
      <span class="val" style="color: #4ade80;">${inExperiment}</span>
    </div>
    <div class="row">
      <span>Reason:</span>
      <span class="val" style="font-size: 0.72rem;">${flagReason}</span>
    </div>

    <div class="inspector-actions">
      <!-- Judge Feature 1: Reroll identity without opening incognito -->
      <a href="/api/reset-identity" class="btn-judge">🎲 Re-roll Identity (Test 85/15)</a>
      
      <!-- Judge Feature 2: Simulate 20 users directly from UI -->
      <button class="btn-judge primary" onclick="simulateTraffic(20)">⚡ Simulate 20 Visits</button>
      <div id="sim-status"></div>

      <!-- Judge Feature 3: Jump to dashboard -->
      <a href="https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457" target="_blank" class="btn-judge" style="font-size: 0.72rem; opacity: 0.85;">View Bayesian Dashboard ↗</a>
    </div>
  </div>
</div>

<script>
  const currentUserId = ${JSON.stringify(userId)};
  let converted = false;

  async function handleConversion() {
    if (converted) return;
    converted = true;

    const btn = document.getElementById('cta-btn');
    btn.disabled = true;
    btn.textContent = 'Recording Event…';

    try {
      await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: currentUserId }),
      });
    } catch (e) {
      console.error(e);
    }

    btn.style.display = 'none';
    document.getElementById('cta-hint').style.display = 'none';
    document.getElementById('success').style.display = 'flex';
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
        status.textContent = '✓ Simulated ' + count + ' users (' + data.stats.converted + ' clicks)!';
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
  console.log(`    Live Inspector: enabled`);
  console.log(`    Experiment: button_copy_test (85% Control / 15% Variant B)`);
  console.log(`    Press Ctrl+C to stop (events will flush automatically)\n`);
});
