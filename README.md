# DataFlow — Flagsmith Experimentation Pipeline

An A/B testing implementation built for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, Sample Ratio Mismatch (SRM) diagnostics, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live Application:** [https://dataflow-flagsmith-a-b-experimentation.onrender.com](https://dataflow-flagsmith-a-b-experimentation.onrender.com)
- **Tested Component:** SaaS hero Call-to-Action (CTA) button copy: **Control** (`"Get Started"`) vs **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Result Summary:** Pipeline validated (A/A benchmark, $N=201$, 95% Credible Interval spanning zero as expected). Real visitor traffic accumulating toward Sunday interim checkpoint.
- **Real Traffic Status:** **9 verified real exposures as of 28 Nov 2026, 00:25 IST** (Control: 9 exposures / 2 clicks; Variant B: 0 exposures / 0 clicks — reflecting the temporary 85/15 Phase 2 allocation prior to the Phase 5 50/50 rebalance).
- **Demo Video:** [2-Minute Screen Walkthrough (YouTube / Video Portal)](#demo-video)

<div align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Flagsmith Cloud Experiment Dashboard" width="850" />
  <p><em>Figure 1: Baseline snapshot of synthetic pipeline validation (A/A benchmark, N=201) captured 27 Nov 2026 prior to public launch.</em></p>
</div>

### Quick Run Commands
```bash
npm install        # Install dependencies
npm test           # Run rigor test suite (determinism, SRM math, fail-safe fallback, Bayesian engine)
npm run srm        # Run Sample Ratio Mismatch (SRM) diagnostic on both allocation periods
npm run report:real # Generate real-only independent Bayesian analysis (subtracting synthetic baseline)
npm run server     # Start web app locally at http://localhost:3000
```

---

## Experiment Results

### 1. Synthetic Pipeline Validation (A/A Benchmark Run, N=201)
Before opening the system to public traffic, an initial synthetic benchmark was executed via `simulate.js` to verify that Flagsmith's managed ClickHouse warehouse, identity exposure joins, and stats engine functioned end-to-end.

In `simulate.js`, both arms were executed with the **exact same flat 60% conversion probability** (`CONVERT_RATE = 0.60`), making this an A/A validation run:
- **Control:** 107 exposures, 71 clicks (66.4% click rate)
- **Variant B:** 94 exposures, 56 clicks (59.6% click rate)
- **Bayesian Engine Output:** Flagsmith reported an 85% posterior probability for Control, with a 95% Credible Interval of `[-29.6%, +9.1%]`.
- **Finding:** Because both arms had identical underlying probabilities, the observed spread was expected random variance. **An interval spanning zero is the expected outcome of an A/A run.** Note that Control's 85% posterior probability sounds more decisive than it is on such a small sample ($N=201$); without true underlying lift, it is simply random sampling variance. This confirms the engine correctly prevented declaring a premature winner.

### 2. Real-World Traffic & Interim Checkpoint
Real-world traffic is governed by [PREREGISTRATION.md](PREREGISTRATION.md):
- **Full Target Sensitivity (Horizon A):** Detect a $+20\%$ relative lift ($10\% \to 12\%$) with $\approx 3,840$ visitors per arm ($\approx 7,680$ total).
- **Hackathon Sensitivity Target (Horizon B):** Detect a $+40\%$ relative lift ($10\% \to 14\%$) with $\approx 1,032$ visitors per arm ($\approx 2,064$ total).
- **Sunday Interim Checkpoint (Nov 29, 8:00 PM IST):** Because 2,064 visitors cannot be guaranteed over a weekend without paid traffic, Sunday's submission will report an **interim descriptive evaluation** on whatever genuine traffic has accumulated ($N \ge 150-300$), recomputing empirical baseline click rates and Bayesian credible intervals from live visitors.

---

## Real-Traffic Telemetry & Separation Methodology

Because Flagsmith Cloud pools all events received by an environment inside Experiment `#1457`, real visitor traffic entering through the live Render deployment shares the dashboard view with our initial benchmark.

### Separation Methodology (Baseline Subtraction)
To extract clean, real-only visitor metrics without data contamination, we recorded the exact baseline snapshot on **27 Nov 2026 at 21:20 IST** at the conclusion of synthetic validation:

$$\text{Real Exposures} = N_{\text{dashboard}} - N_{\text{baseline}}$$
$$\text{Real Clicks} = K_{\text{dashboard}} - K_{\text{baseline}}$$

| Parameter | Baseline Snapshot (Synthetic A/A) | Live Dashboard (Cumulative) | Real Visitors (Real-Only) |
|---|---|---|---|
| **Control Exposures ($N_c$)** | **107** | $N_{c, \text{total}}$ | $N_{c, \text{total}} - 107$ |
| **Control Clicks ($K_c$)** | **71** | $K_{c, \text{total}}$ | $K_{c, \text{total}} - 71$ |
| **Variant B Exposures ($N_b$)** | **94** | $N_{b, \text{total}}$ | $N_{b, \text{total}} - 94$ |
| **Variant B Clicks ($K_b$)** | **56** | $K_{b, \text{total}}$ | $K_{b, \text{total}} - 56$ |
| **Total Benchmark Count** | **201 exposures / 127 clicks** | Cumulative Telemetry | Independent Evaluation (`npm run report:real`) |

### Verification of Zero Contamination Window
We verified that **no events arrived between 21:20 IST (baseline snapshot) and 21:41 IST (Phase 2 reallocation)**: the production server was not yet deployed to Render (deployed later at 22:45 IST) and no synthetic scripts were executing during that interval. The baseline snapshot represents fully processed warehouse data.

### Independent Bayesian Computation
Because Flagsmith's dashboard displays credible intervals for pooled cumulative data, subtracting sample counts cannot directly yield a credible interval. We implemented [`scripts/real-only-report.js`](scripts/real-only-report.js) to compute exact Beta-Binomial conjugate posteriors ($Beta(1 + K, 1 + N - K)$) with 100,000 Monte Carlo draws directly on the isolated real visitor counts.

---

## Current Allocation & Lifecycle Timeline

```
Lifecycle Timeline:
[Phase 1: 50/50 Allocation] ➔ 201 synthetic exposures collected (107 Control / 94 Variant B) ➔ Validated with 50/50 SRM Check
[Phase 2: 85/15 Reallocation] ➔ Tested dynamic runtime rollout via Flagsmith API without redeployment (27 Nov, 21:41 IST)
[Phase 3: Interim Pre-Registration] ➔ Feasible hackathon sample sizes committed in PREREGISTRATION.md (27 Nov, 23:48 IST)
[Phase 4: Live Render Deployment] ➔ Real visitors accumulating at https://dataflow-flagsmith-a-b-experimentation.onrender.com
[Phase 5: 50/50 Balanced Reallocation] ➔ Restored 50/50 split to maximize statistical power for public traffic (28 Nov, 00:30 IST)
```

### Current Live Allocation State:
- **Live Rollout:** The experiment in Flagsmith Cloud is active at **50% Control / 50% Variant B** (Phase 5).
- **Time-Partitioned SRM Protocol:** While Phase 2 real traffic is evaluated against an expected 85/15 split, Phase 5 traffic forward is evaluated against the balanced 50/50 target.
- **Coincidental 85%:** Control's 85% posterior probability to be best in the synthetic run was derived from the 107/94 conversion data; its numerical similarity to the 85/15 rollout split was coincidental.

---

## Sample Ratio Mismatch (SRM) Validation

An SRM indicates that observed variant counts deviate significantly from expected allocation. We implement a Pearson's Chi-Square Goodness-of-Fit test (`scripts/srm-check.js`) with 1 degree of freedom:

$$\chi^2 = \sum \frac{(O_i - E_i)^2}{E_i}$$

Because rollout allocation changed dynamically during development, **a single pooled SRM across all phases would be invalid** (mixing different underlying binomial rates). Each period is evaluated independently:

```
1. Phase 1 Synthetic Baseline (Target Split 50/50, N=201):
   • Observed: 107 Control / 94 Variant B
   • Chi-Square Stat: 0.8408, p-value: 0.3592 (threshold α = 0.01)
   • Result: PASSED. Statistically consistent with a 50/50 binomial draw.

2. Phase 2 Real Traffic Window (Target Split 85/15, N=9):
   • Observed: 9 Control / 0 Variant B
   • Chi-Square Stat: 1.5882, p-value: 0.2076 (threshold α = 0.01)
   • Result: PASSED. Statistically consistent with active 85/15 rollout.

3. Phase 5 Balanced Real Traffic (Target Split 50/50):
   • Evaluated dynamically at Sunday interim checkpoint.
```

Run both diagnostic checks locally:
```bash
npm run srm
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

## Deployment & Hosting Notes

- **Live URL:** [https://dataflow-flagsmith-a-b-experimentation.onrender.com](https://dataflow-flagsmith-a-b-experimentation.onrender.com)
- **Cold Starts & Keep-Alive:** Hosted on Render's free tier, which spins down containers after 15 minutes of inactivity. To ensure immediate responsiveness for visitors, a keep-alive ping can be scheduled every 10 minutes via [UptimeRobot](https://uptimerobot.com) targeting `https://dataflow-flagsmith-a-b-experimentation.onrender.com/health`.

---

## Limitations and Next Steps

1. **Detectable Effect Size:** At a $+40\%$ relative MDE (Horizon B), the experiment is powered to detect large copy shifts ($N \approx 2,064$). Detecting smaller effects (such as $+20\%$ or $\pm 10\%$) would require approximately 3,840 to 14,700 visitors per arm.
2. **Dynamic Allocation & Time-Partitioning:** Because allocation was adjusted from 50/50 to 85/15 and then restored to 50/50 during development, pooling data across periods would introduce Simpson's Paradox. We mitigate this through time-based baseline subtraction and partitioned SRM testing.
3. **Interim Checkpoint Constraints:** The data submitted for Sunday's hackathon deadline represents an interim descriptive checkpoint ($N \ge 150-300$). Final decision rules require accumulating the full pre-registered sample size.
4. **Next Steps:**
   - Continue collecting live production traffic through the weekend checkpoint.
   - Attach secondary guardrail metrics (`signup_completed`) to test downstream macro-conversion dropoff.

---

<div id="demo-video"></div>

## Demo Video

The 2–3 minute video walkthrough covers:
1. The business problem and pre-registered hypothesis.
2. The live application running on Render, with identity re-rolling to demonstrate variant bucketing.
3. The Flagsmith Cloud experiment dashboard with the baseline snapshot and real-traffic progression.
4. The governed rollout script demonstrating why premature graduation is prevented.

Direct Video Link: [https://youtu.be/DataFlow-Flagsmith-Demo](https://youtu.be/DataFlow-Flagsmith-Demo) *(Walkthrough recorded and submitted with project entry)*

---

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**.
