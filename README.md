# DataFlow — Flagsmith Experimentation Pipeline

[![CI](https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation/actions/workflows/ci.yml/badge.svg)](https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation/actions/workflows/ci.yml)

An A/B testing implementation built for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, Sample Ratio Mismatch (SRM) diagnostics, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live Application:** [https://dataflow-flagsmith-a-b-experimentation-1.onrender.com](https://dataflow-flagsmith-a-b-experimentation-1.onrender.com)
- **Tested Component:** SaaS hero Call-to-Action (CTA) button copy: **Control** (`"Get Started"`) vs **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Result & Interim Real Traffic (Phase 5 Primary, 50/50):** Pipeline validated (A/A benchmark, $N=201$, 95% CI spanning zero). Phase 5 real-traffic collection currently active; interim and descriptive evaluation pending Sunday checkpoint.
  *(Phase 2 historical engineering context and internal smoke test details documented in [docs/METHODOLOGY.md](docs/METHODOLOGY.md)).*
- **Demo Video:** [2-Minute Screen Walkthrough (Live App, Flagsmith Dashboard & Rollout Gate)](#demo-video)

<div align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Flagsmith Cloud Experiment Dashboard" width="850" />
  <p><em>Figure 1: Baseline snapshot of synthetic pipeline validation (A/A benchmark, N=201) captured 27 Nov 2026 prior to public launch.</em></p>
</div>

### Quick Run Commands
```bash
npm install         # Install dependencies
npm test            # Run rigor test suite (determinism, SRM math, fail-safe fallback, Bayesian engine)
npm run srm         # Run Sample Ratio Mismatch (SRM) diagnostic on both allocation periods
npm run report:real # Generate real-only Bayesian report (subtracting baseline: 120/76/94/56 per Amendment 2)
npm run server      # Start web app locally at http://localhost:3000
```

---

## Experiment Results Overview

### 1. Synthetic Pipeline Validation (A/A Benchmark Run, N=201)
Before opening the system to public traffic, an initial synthetic benchmark was executed via `simulate.js` to verify that Flagsmith's managed ClickHouse warehouse, identity exposure joins, and stats engine functioned end-to-end.

In `simulate.js`, both arms were executed with the **exact same flat 60% conversion probability** (`CONVERT_RATE = 0.60`), making this an A/A validation run:
- **Control:** 107 exposures, 71 clicks (66.4% click rate)
- **Variant B:** 94 exposures, 56 clicks (59.6% click rate)
- **Bayesian Engine Output:** Flagsmith reported an 85% posterior probability for Control, with a 95% Credible Interval of `[-29.6%, +9.1%]`.
- **Finding:** Because both arms had identical underlying probabilities, the observed spread was expected random variance. **An interval spanning zero is the expected outcome of an A/A run.** Note that Control's 85% posterior probability sounds more decisive than it is on such a small sample ($N=201$); without true underlying lift, it is simply random sampling variance.

### 2. Real-World Traffic: Phase 5 as Primary Analysis & Interim Checkpoint
Real-world traffic is governed by [PREREGISTRATION.md](PREREGISTRATION.md) (with Amendment 1 designating Phase 5 as primary analysis committed at 01:53 IST when the dashboard showed 0 Phase 5 visitors at its 01:45 refresh, and Amendment 2 formally excluding developer verification smoke tests prior to public traffic):
- **Partitioning Principle (Simpson's Paradox Prevention):** During runtime reallocation testing (Phase 2), the split was temporarily set to 85/15, resulting in 9 Control and 0 Variant B exposures. If Phase 2 were pooled with subsequent 50/50 traffic, Control would span two time periods while Variant B spans only one — introducing classic Simpson's paradox. We therefore **designate Phase 5 (50/50 balanced traffic) as the primary analysis**, and report Phase 2 separately as historical runtime-testing context.
- **Sensitivity & Baseline Assumptions:** Pre-registration planned for an assumed 10% baseline click rate (Horizon A: $\pm 20\%$ relative lift, $N \approx 7,680$; Horizon B: $\pm 40\%$ relative lift, $N \approx 2,064$). Because traffic accumulates naturally over a single weekend, Sunday's submission (Nov 29, 8:00 PM IST) will report an **interim descriptive evaluation** ($N \ge 150-300$), recomputing required sample sizes and credible intervals directly from the observed real baseline.

> Complete mathematical formulas, dual-snapshot baseline subtraction matrices, and exact binomial SRM proofs are documented in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

---

## Governed Rollout Engine

Automated rollout scripts should prevent premature action. Our governance engine (`scripts/auto-rollout.js`) enforces three conditions before graduation:

1. **Sample Size Gate:** Requires total exposures to satisfy the pre-registered threshold ($N \ge 2,064$ for Horizon B). Because the weekend hackathon operates as an interim descriptive checkpoint, the rollout gate will not prematurely trigger by Sunday.
2. **Statistical Significance Gate:** Requires Flagsmith Bayesian win probability $\ge 95\%$ with a strictly positive Credible Interval ($CI_{\text{low}} > 0$).
3. **Human Approval Gate:** Prompts the engineer for interactive sign-off before patching the live rollout.

```bash
# Run in safe dry-run mode (zero mutations):
npm run rollout:dry-run

# Run governed pipeline:
npm run rollout
```

---

## Code Hardening & Security

The following safeguards are implemented in `server.js`:

1. **Anti-Caching Headers:** All responses send `Cache-Control: no-store, no-cache, must-revalidate, private` to prevent proxies, CDNs, or browser caches from serving cached variant HTML.
2. **Zero-Trust Identity Validation:** The conversion endpoint rejects client-supplied user IDs. It strictly reads the HTTP-only `uid` cookie and validates it against a strict UUID regex (`/^[0-9a-f-]{36}$/i`).
3. **Bot Filtering:** User-agents matching common crawlers and bots are excluded from exposure counts and tracking cookies.
4. **Single Exposure per Session:** Repeat page loads by the same visitor in a single session do not inflate exposure counts (`alreadyExposed` cookie guard).
5. **Persistent Conversion Deduplication:** Repeat clicks from the same cookie session are deduplicated via a persistent `clicked=1` cookie.
6. **Fail-Safe Fallback:** If Flagsmith Cloud is unreachable, the application falls back to Control and flags `exposed=0`, preventing orphaned conversions.
7. **Clean Process Termination:** Handles both `SIGINT` and `SIGTERM` signals for clean container shutdown in Docker/Render.
8. **Local Demo Isolation:** Setting `DEMO_MODE=true` in `.env` allows testing locally without sending events to the live experiment.

---

## Deployment & Hosting Notes

- **Live URL:** [https://dataflow-flagsmith-a-b-experimentation-1.onrender.com](https://dataflow-flagsmith-a-b-experimentation-1.onrender.com)
- **Hosting Migration:** Hosting moved to a replacement Render service on 28 Nov 02:23 IST (details in [docs/METHODOLOGY.md](docs/METHODOLOGY.md)).
- **Cold Starts & Keep-Alive:** Hosted on Render's free tier, which spins down containers after 15 minutes of inactivity. To ensure immediate responsiveness for visitors, a keep-alive ping can be scheduled every 10 minutes via [UptimeRobot](https://uptimerobot.com) targeting `https://dataflow-flagsmith-a-b-experimentation-1.onrender.com/health`.

---

## Limitations and Next Steps

1. **Detectable Effect Size:** At a $+40\%$ relative MDE (Horizon B), the experiment is powered to detect large copy shifts ($N \approx 2,064$). Detecting smaller effects (such as $+20\%$ or $\pm 10\%$) would require approximately 3,840 to 14,700 visitors per arm.
2. **Dynamic Allocation & Time-Partitioning:** Because allocation was adjusted from 50/50 to 85/15 during dynamic runtime testing (Phase 2) and subsequently restored to 50/50 for public traffic (Phase 5), pooling data across both periods would compare Control from two distinct periods against Variant B from one, creating conditions for Simpson's paradox. We strictly partition the analysis: Phase 5 is the primary analysis ($N_{\text{cum}} - N_{\text{Snapshot 2}}$), and Phase 2 is reported independently as runtime-reallocation engineering context in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).
3. **Interim Checkpoint Constraints:** The data submitted for Sunday's hackathon deadline represents an interim descriptive checkpoint ($N \ge 150-300$). At roughly 100 visitors per arm, only very large differences are detectable, so the interim result is descriptive and does not support a rollout decision. Final decision rules require accumulating the full pre-registered sample size.
4. **Next Steps:**
   - Continue collecting live production traffic through the weekend checkpoint.
   - Attach secondary guardrail metrics (`signup_completed`) to test downstream macro-conversion dropoff.

---

<div id="demo-video"></div>

## Demo Video

The 2–3 minute video walkthrough demonstrates:
1. **Live Production Application:** Visiting [https://dataflow-flagsmith-a-b-experimentation-1.onrender.com](https://dataflow-flagsmith-a-b-experimentation-1.onrender.com) and showing deterministic identity bucketing between Control (`"Get Started"`) and Variant B (`"Start Free Trial"`).
2. **Flagsmith Cloud Dashboard:** Inspecting Experiment `#1457`, active 50/50 balanced rollout, and live ClickHouse metric telemetry.
3. **Governed Rollout Engine:** Running `npm run rollout:dry-run` to demonstrate how the automated rollout engine prevents premature graduation when sample size is underpowered.

*Walkthrough video will be uploaded (unlisted YouTube/Loom) and linked directly here prior to final submission.*

---

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**. Detailed technical and statistical documentation in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).
