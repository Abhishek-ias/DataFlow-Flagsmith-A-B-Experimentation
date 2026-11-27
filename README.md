# DataFlow — Flagsmith Experimentation Pipeline

[![CI](https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation/actions/workflows/ci.yml/badge.svg)](https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation/actions/workflows/ci.yml)

An A/B testing implementation built for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, Sample Ratio Mismatch (SRM) diagnostics, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live Application:** [https://dataflow-flagsmith-a-b-experimentation-1.onrender.com](https://dataflow-flagsmith-a-b-experimentation-1.onrender.com)
- **Tested Component:** SaaS hero Call-to-Action (CTA) button copy: **Control** (`"Get Started"`) vs **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Pipeline Check (A/A Benchmark):** Evaluated $N=201$ synthetic exposures across identical 60% conversion probabilities. Data reconciled exactly between local simulator and ClickHouse warehouse (107/71 vs 94/56); result correctly inconclusive with 95% Credible Interval spanning zero (`[-29.6%, +9.1%]`).
- **Real Traffic Status:** Interim public collection active on live Render service. Interim sample size accumulates toward Sunday checkpoint ($N \ge 150-300$ total target); currently underpowered to distinguish small true copy differences from chance (interim descriptive evaluation only, not enough data to declare a winner).
- **Demo Video:** [2-Minute Screen Walkthrough (Live App, Flagsmith Dashboard & Rollout Gate)](#demo-video)

<div align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Flagsmith Cloud Experiment Dashboard" width="850" />
  <p><em>Figure 1: Baseline snapshot of synthetic pipeline validation (A/A benchmark, N=201 total) captured 27 Nov 2026 prior to public launch.</em></p>
</div>

### Quick Run Commands
```bash
npm install         # Install dependencies
npm test            # Run rigor test suite (zero secrets required; determinism, SRM math, Bayesian engine)
npm run srm         # Run Sample Ratio Mismatch (SRM) diagnostic on both allocation periods
npm run report:real # (Maintainer only) Generate real-traffic Bayesian report from warehouse numbers
npm run server      # Start web app locally at http://localhost:3000
```

---

## Experiment Results Overview

### 1. Synthetic Pipeline Validation (A/A Benchmark Run, N=201 total across both arms)
Before opening the system to public traffic, an initial synthetic benchmark was executed via `simulate.js` to verify that Flagsmith's managed ClickHouse warehouse, identity exposure joins, and stats engine functioned end-to-end.

In `simulate.js`, both arms were executed with the **exact same flat 60% conversion probability** (`CONVERT_RATE = 0.60`), making this an A/A validation run:
- **Control:** 107 exposures, 71 clicks (66.4% click rate)
- **Variant B:** 94 exposures, 56 clicks (59.6% click rate)
- **Exact Telemetry Reconciliation:** The strongest proof of pipeline integrity is that `simulate.js` transmitted exactly 107/71 and 94/56, and the Flagsmith Cloud warehouse query returned the identical counts. Raw payload archived at [`docs/snapshots/snapshot-1-phase1-synthetic.json`](docs/snapshots/snapshot-1-phase1-synthetic.json).
- **Bayesian Engine Output:** Flagsmith reported an 85% posterior probability for Control, with a 95% Credible Interval of `[-29.6%, +9.1%]`.
- **Statistical Interpretation:** Under an A/A run where true lift is zero, the Bayesian posterior win probability is approximately uniformly distributed $U(0, 1)$ across repeated realizations. An observed value of 85% is simply random sampling noise. **Crucially, an interval spanning zero is the mathematically expected outcome of an A/A run.** This step strictly validates event ingestion, identity joins, and analytical computation—it does not claim the sample was powered to detect true subtle effects.

### 2. Summary of Experimentation Phases

| Phase | Description | Allocation Split | Primary Purpose | Evaluation Role | Raw Snapshot |
|---|---|---|---|---|---|
| **Phase 1** | Pre-launch Synthetic A/A Benchmark | 50/50 ($N=201$ total) | Ingestion & ClickHouse stats pipeline validation | Benchmark | [`snapshot-1.json`](docs/snapshots/snapshot-1-phase1-synthetic.json) |
| **Phase 2** | Dynamic Runtime Reallocation Test | 85/15 ($N=9$ total) | Zero-redeploy runtime weight adjustments | Engineering context | [`snapshot-2.json`](docs/snapshots/snapshot-2-phase2-switch.json) |
| **Phase 3** | Infrastructure Service Migration | N/A (23m window) | Zero-loss migration to replacement container | Infrastructure | Documented |
| **Phase 4** | Post-Migration Sanity Verification | Internal ($N=4$ total) | Smoke testing routing, cookies & dedupe | Excluded (Amendment 2) | [`snapshot-3.json`](docs/snapshots/snapshot-3-effective-baseline.json) |
| **Phase 5** | Public Real-World Production Traffic | 50/50 Balanced | Hero CTA copy evaluation on organic visitors | **Primary Analysis** | [`REAL_TRAFFIC_REPORT.md`](docs/REAL_TRAFFIC_REPORT.md) |

### 3. Primary Real-Traffic Interim Results (Phase 5)

Real-world traffic is governed by [PREREGISTRATION.md](PREREGISTRATION.md) (with pre-declared amendments committed prior to examining outcome data; detailed provenance in [docs/METHODOLOGY.md](docs/METHODOLOGY.md)):
- **Partitioning Principle (Simpson's Paradox Prevention):** During runtime reallocation testing (Phase 2), the split was temporarily set to 85/15, resulting in 9 Control and 0 Variant B exposures. If Phase 2 were pooled with subsequent 50/50 traffic, Control would span two time periods while Variant B spans only one — introducing classic Simpson's paradox. We therefore **designate Phase 5 (50/50 balanced traffic) as the primary analysis**, and report Phase 2 separately as historical runtime-testing context.
- **Sensitivity & Baseline Assumptions:** Pre-registration planned for an assumed 10% baseline click rate:
  - **Horizon A:** $\pm 20\%$ relative lift, $n \approx 3,838 \text{ per arm}$ ($N \approx 7,676 \text{ total across both arms}$).
  - **Horizon B:** $\pm 40\%$ relative lift, $n \approx 1,032 \text{ per arm}$ ($N \approx 2,064 \text{ total across both arms}$).
  Because traffic accumulates naturally over a single weekend, Sunday's submission (Nov 29, 8:00 PM IST) will report an **interim descriptive evaluation** ($N \ge 150-300 \text{ total}$), recomputing required sample sizes and credible intervals directly from the observed real baseline.

#### Baseline Subtraction Arithmetic
Because Flagsmith Cloud displays cumulative pooled totals in its dashboard, organic Phase 5 visitors are calculated via baseline subtraction of Snapshot 3:

$$\text{Organic Phase 5 Visitors} = N_{\text{cumulative}} - N_{\text{Effective Baseline}}$$
$$\text{Control Visitors} = N_{c, \text{cum}} - 120, \quad \text{Control Clicks} = K_{c, \text{cum}} - 76$$
$$\text{Variant B Visitors} = N_{b, \text{cum}} - 94, \quad \text{Variant B Clicks} = K_{b, \text{cum}} - 56$$

> *Note: The subtracted baseline of 120 Control (76 clicks) and 94 Variant B (56 clicks) (total 214 exposures across both arms) explicitly accounts for the 201 Phase 1 benchmark exposures, the 9 Phase 2 runtime reallocation test visits, and the 4 developer migration sanity check exposures. Raw snapshots are committed in [`docs/snapshots/`](docs/snapshots/).*

#### Interim Results Table (Updated at Sunday Checkpoint)

| Variant Arm | Button Copy | Visitors ($N$) | Clicks ($k$) | Click-Through Rate ($p$) | 95% Credible Interval | SRM Status |
|---|---|---|---|---|---|---|
| **Control** | *"Get Started"* | *Pending Sunday* | *Pending Sunday* | *Pending Sunday* | Baseline | PASS ($\chi^2 = 0.00, p = 1.0$) |
| **Variant B** | *"Start Free Trial"* | *Pending Sunday* | *Pending Sunday* | *Pending Sunday* | `[Pending, Pending]` | PASS |

*Evaluation Timestamp: Pending Sunday, 29 Nov 2026 interim evaluation checkpoint.*  
*Detailed Bayesian posterior derivations and absolute difference ($\Delta p$) intervals available in [docs/REAL_TRAFFIC_REPORT.md](docs/REAL_TRAFFIC_REPORT.md).*

<div align="center">
  <img src="docs/screenshots/dashboard-real-traffic.png" alt="Flagsmith Cloud Real-Traffic Telemetry Dashboard" width="850" />
  <p><em>Figure 2: Real-world traffic telemetry and Bayesian posterior distributions captured from Flagsmith Cloud during the Sunday interim checkpoint.</em></p>
</div>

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

1. **Detectable Effect Size:** At a $+40\%$ relative MDE (Horizon B), the experiment is powered to detect large copy shifts ($n \approx 1,032 \text{ per arm}$, $N \approx 2,064 \text{ total across both arms}$). Detecting smaller effects requires approximately $3,838 \text{ per arm}$ ($7,676 \text{ total}$) for $+20\%$ relative lift, or up to $14,700 \text{ per arm}$ ($29,400 \text{ total}$) for $\pm 10\%$ relative lift.
2. **Dynamic Allocation & Time-Partitioning:** Because allocation was adjusted from 50/50 to 85/15 during dynamic runtime testing (Phase 2) and subsequently restored to 50/50 for public traffic (Phase 5), pooling data across both periods would compare Control from two distinct periods against Variant B from one, creating conditions for Simpson's paradox. We strictly partition the analysis: Phase 5 is the primary analysis ($N_{\text{cum}} - N_{\text{Effective Baseline}}$), and Phase 2 is reported independently as runtime-reallocation engineering context in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).
3. **Interim Checkpoint Constraints:** The data submitted for Sunday's hackathon deadline represents an interim descriptive checkpoint ($N \ge 150-300 \text{ total across both arms}$, roughly 75–150 per arm). At roughly 100 visitors per arm, only very large differences are detectable, so the interim result is descriptive and does not support a rollout decision. Final decision rules require accumulating the full pre-registered sample size.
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
