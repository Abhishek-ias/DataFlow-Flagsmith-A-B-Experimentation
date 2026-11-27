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

// ── Main page: assign user, get variant, render ──────────────────────────────
app.get('/', async (req, res) => {
  let userId = req.cookies?.uid;
  if (!userId) {
    userId = `user-${crypto.randomUUID()}`;
    res.cookie('uid', userId, { maxAge: 86400 * 1000, httpOnly: true });
  }

  let variant = 'control';
  let inExperiment = false;
  try {
    const flag = await flagsmith.getExperimentFlag('button_copy_test', userId);
    variant = flag?.value ?? 'control';
    inExperiment = flag?.experiment?.inExperiment ?? false;
  } catch (e) {
    console.error('Flag fetch error:', e.message);
  }

  const buttonText = variant === 'control' ? 'Get Started' : 'Start Free Trial';
  res.send(renderHTML(userId, variant, buttonText, inExperiment));
});

// ── Conversion endpoint: track button_click event ────────────────────────────
app.post('/api/convert', async (req, res) => {
  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });
  try {
    await flagsmith.trackEvent('button_click', { identifier: userId });
    res.json({ ok: true });
  } catch (e) {
    console.error('Track error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// ── Flush buffered events on shutdown ────────────────────────────────────────
process.on('SIGINT', async () => {
  console.log('\nFlushing events before shutdown…');
  await flagsmith.close();
  process.exit(0);
});

// ── HTML template ─────────────────────────────────────────────────────────────
function renderHTML(userId, variant, buttonText, inExperiment) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DataFlow — Turn data into decisions</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #0f1117;
      color: #e2e8f0;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }

    /* ── Nav ── */
    nav {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1.25rem 2.5rem;
      border-bottom: 1px solid #1e2435;
    }
    .logo { font-size: 1.3rem; font-weight: 700; color: #7c3aed; letter-spacing: -0.5px; }
    .nav-links { display: flex; gap: 2rem; }
    .nav-links a { color: #94a3b8; text-decoration: none; font-size: 0.9rem; transition: color .2s; }
    .nav-links a:hover { color: #e2e8f0; }

    /* ── Hero ── */
    .hero {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 5rem 2rem;
      gap: 1.5rem;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      background: rgba(124,58,237,.15);
      border: 1px solid rgba(124,58,237,.4);
      border-radius: 999px;
      padding: 0.3rem 0.9rem;
      font-size: 0.78rem;
      color: #a78bfa;
      font-weight: 500;
    }

    h1 {
      font-size: clamp(2.5rem, 6vw, 4rem);
      font-weight: 800;
      line-height: 1.1;
      letter-spacing: -1.5px;
      max-width: 760px;
    }
    h1 span { background: linear-gradient(135deg,#7c3aed,#06b6d4); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }

    .sub {
      font-size: 1.15rem;
      color: #94a3b8;
      max-width: 500px;
      line-height: 1.6;
    }

    /* ── CTA button ── */
    #cta-btn {
      margin-top: 0.5rem;
      padding: 1rem 2.5rem;
      font-size: 1.1rem;
      font-weight: 700;
      border: none;
      border-radius: 12px;
      cursor: pointer;
      background: linear-gradient(135deg, #7c3aed, #4f46e5);
      color: #fff;
      box-shadow: 0 0 32px rgba(124,58,237,.35);
      transition: transform .15s, box-shadow .15s, opacity .15s;
      letter-spacing: 0.2px;
    }
    #cta-btn:hover { transform: translateY(-2px); box-shadow: 0 0 48px rgba(124,58,237,.5); }
    #cta-btn:active { transform: translateY(0); }
    #cta-btn:disabled { opacity: .6; cursor: not-allowed; transform: none; }

    /* ── Success state ── */
    #success {
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 0.75rem;
      animation: fadeIn .4s ease;
    }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    .success-icon { font-size: 3.5rem; }
    .success-title { font-size: 1.6rem; font-weight: 700; color: #22c55e; }
    .success-sub { color: #94a3b8; font-size: 0.95rem; }

    /* ── Social proof ── */
    .proof {
      display: flex;
      gap: 2.5rem;
      margin-top: 1rem;
      flex-wrap: wrap;
      justify-content: center;
    }
    .proof-item { text-align: center; }
    .proof-num { font-size: 1.5rem; font-weight: 800; color: #e2e8f0; }
    .proof-label { font-size: 0.75rem; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; }

    /* ── Debug badge (visible for demo) ── */
    .debug {
      position: fixed;
      bottom: 1.25rem;
      right: 1.25rem;
      background: #1e2435;
      border: 1px solid #2d3748;
      border-radius: 10px;
      padding: 0.6rem 1rem;
      font-size: 0.75rem;
      color: #64748b;
      font-family: monospace;
    }
    .debug strong { color: ${variant === 'control' ? '#60a5fa' : '#f59e0b'}; }
  </style>
</head>
<body>

<nav>
  <span class="logo">◈ DataFlow</span>
  <div class="nav-links">
    <a href="#">Features</a>
    <a href="#">Pricing</a>
    <a href="#">Docs</a>
    <a href="#">Blog</a>
  </div>
</nav>

<section class="hero">
  <div class="badge">✦ Now in public beta</div>

  <h1>Turn your <span>raw data</span> into real decisions</h1>

  <p class="sub">
    DataFlow connects your analytics pipeline in minutes — no engineers required.
    Join thousands of teams already making smarter moves.
  </p>

  <!-- A/B tested CTA button -->
  <button id="cta-btn" onclick="handleClick()">${buttonText}</button>

  <!-- Success state (shown after click) -->
  <div id="success">
    <div class="success-icon">🎉</div>
    <div class="success-title">You're in!</div>
    <div class="success-sub">Check your inbox — we'll be in touch shortly.</div>
  </div>

  <div class="proof">
    <div class="proof-item"><div class="proof-num">12,000+</div><div class="proof-label">Teams</div></div>
    <div class="proof-item"><div class="proof-num">99.9%</div><div class="proof-label">Uptime</div></div>
    <div class="proof-item"><div class="proof-num">4.9★</div><div class="proof-label">Rating</div></div>
  </div>
</section>

<!-- Debug badge for demo purposes -->
<div class="debug">
  🧪 Flagsmith variant: <strong>${variant}</strong><br>
  👤 User: ${userId.slice(0, 20)}…<br>
  📡 In experiment: ${inExperiment}
</div>

<script>
  const userId = ${JSON.stringify(userId)};
  let clicked = false;

  async function handleClick() {
    if (clicked) return;
    clicked = true;

    const btn = document.getElementById('cta-btn');
    btn.disabled = true;
    btn.textContent = 'Signing you up…';

    try {
      await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
    } catch (e) {
      console.error('Convert error:', e);
    }

    // Show success state
    btn.style.display = 'none';
    const success = document.getElementById('success');
    success.style.display = 'flex';
  }
</script>

</body>
</html>`;
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀  DataFlow A/B Test app running at http://localhost:${PORT}`);
  console.log(`    Flagsmith experiment: button_copy_test`);
  console.log(`    Press Ctrl+C to stop (events will be flushed)\n`);
});
