# DataFlow — Flagsmith Experimentation Pipeline

An A/B testing implementation built for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, Sample Ratio Mismatch (SRM) diagnostics, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live Application:** [https://dataflow-flagsmith-a-b-experimentation.onrender.com](https://dataflow-flagsmith-a-b-experimentation.onrender.com)
- **Tested Component:** SaaS hero Call-to-Action (CTA) button copy: **Control** (`"Get Started"`) vs **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Result Summary:** Pipeline validated (A/A benchmark, $N=201$, 95% Credible Interval spanning zero as expected). Real visitor traffic accumulating toward Sunday interim checkpoint.
- **Real Traffic Status:**
  - *Phase 2 Runtime Reallocation Window (85/15, 27 Nov 21:41 ➔ 28 Nov 00:30 IST):* 9 exposures (9 Control / 0 Variant B), 2 clicks (4 internal deployment smoke tests, 5 external visits).
  - *Phase 5 Primary Analysis Window (50/50 Balanced, 28 Nov 00:30 IST ➔ Present):* Active public accumulation toward Sunday interim checkpoint (sample size and credible intervals recomputed from observed real baseline).
- **Demo Video:** [2-Minute Screen Walkthrough (Recording in progress — will be linked prior to Nov 29 deadline)](#demo-video)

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
- **Finding:** Because both arms had identical underlying probabilities, the observed spread was expected random variance. **An interval spanning zero is the expected outcome of an A/A run.** Note that Control's 85% posterior probability sounds more decisive than it is on such a small sample ($N=201$); without true underlying lift, it is simply random sampling variance.

### 2. Real-World Traffic: Phase 5 as Primary Analysis & Interim Checkpoint
Real-world traffic is governed by [PREREGISTRATION.md](PREREGISTRATION.md):
- **Partitioning Principle (Simpson's Paradox Prevention):** During runtime reallocation testing (Phase 2), the split was temporarily set to 85/15, resulting in 9 Control and 0 Variant B exposures. If Phase 2 were pooled with subsequent 50/50 traffic, Control would span two time periods while Variant B spans only one — introducing classic Simpson's paradox. We therefore **designate Phase 5 (50/50 balanced traffic) as the primary analysis**, and report Phase 2 separately as historical runtime-testing context.
- **Sensitivity & Baseline Assumptions:** Pre-registration planned for an assumed 10% baseline click rate (Horizon A: $\pm 20\%$ relative lift, $N \approx 7,680$; Horizon B: $\pm 40\%$ relative lift, $N \approx 2,064$). Because traffic accumulates naturally over a single weekend, Sunday's submission (Nov 29, 8:00 PM IST) will report an **interim descriptive evaluation** ($N \ge 150-300$), recomputing required sample sizes and credible intervals directly from the observed real baseline.

---

## Real-Traffic Telemetry & Separation Methodology

Because Flagsmith Cloud pools all events received by an environment inside Experiment `#1457`, real visitor traffic entering through the live Render deployment shares the dashboard view with our initial benchmark.

### Dual-Snapshot Accounting & Data Provenance
To cleanly extract real visitor telemetry without synthetic data contamination, we recorded two immutable baseline snapshots:
- **Snapshot 1 (27 Nov 2026, 21:20 IST):** Conclusion of Phase 1 synthetic validation (201 exposures, 127 clicks).
- **Snapshot 2 (28 Nov 2026, 00:30 IST):** Cumulative baseline at the moment the live allocation was switched back to 50/50 for public traffic (210 exposures, 129 clicks).

$$\text{Phase 5 Primary Traffic} = N_{\text{dashboard}} - N_{\text{Snapshot 2}}$$
$$\text{Phase 5 Primary Clicks} = K_{\text{dashboard}} - K_{\text{Snapshot 2}}$$

| Data Layer | Period / Source | Control ($N_c$) | Control Clicks ($K_c$) | Variant B ($N_b$) | Variant B Clicks ($K_b$) | Total ($N$) | Allocation |
|---|---|---|---|---|---|---|---|
| **Snapshot 1** | Phase 1 Synthetic Baseline (27 Nov, 21:20 IST) | 107 | 71 | 94 | 56 | **201** | 50/50 (Simulated) |
| **Phase 2 Window** | Runtime Reallocation Window (21:41 ➔ 00:30 IST) | 9 | 2 | 0 | 0 | **9** | 85/15 (Runtime Test) |
| **Snapshot 2** | Cumulative Baseline at 50/50 Switch (00:30 IST) | 116 | 73 | 94 | 56 | **210** | Reference Baseline |
| **Cumulative Telemetry** | Flagsmith Cloud Warehouse (Current) | $N_{c, \text{cum}}$ | $K_{c, \text{cum}}$ | $N_{b, \text{cum}}$ | $K_{b, \text{cum}}$ | $N_{\text{cum}}$ | Pooled Dashboard |
| **Phase 5 Primary** | **Net Balanced Traffic ($N_{\text{cum}} - N_{\text{Snapshot 2}}$)** | $N_{c, \text{cum}} - 116$ | $K_{c, \text{cum}} - 73$ | $N_{b, \text{cum}} - 94$ | $K_{b, \text{cum}} - 56$ | **$N_{\text{Phase 5}}$** | **50/50 Balanced** |

### Timing & Internal Smoke Test Disclosures
1. **Pre-Registration Commit vs Deploy Timing:** Render deployment went live at 22:45 IST; `PREREGISTRATION.md` was committed at 23:48 IST. Approximately 4 of the 9 Phase 2 exposures were internal deployment smoke tests (testing cookie issuance, bot filtering, and conversion deduplication on the live Render environment). The remaining 5 visits were initial external visitors arriving prior to the Phase 5 reallocation.
2. **Team Visit Guardrail:** Internal contributors and local testers run with `DEMO_MODE=true` in `.env`, ensuring local testing does not send events to the live experiment.
3. **Verification of Zero Contamination Window:** No events arrived between 21:20 IST (Snapshot 1) and 21:41 IST (Phase 2 reallocation). The baseline snapshot represents fully settled, warehouse-processed telemetry.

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
   • Asymptotic Validity: Invalid for chi-square (expected Variant B = 1.35 < 5).
   • Exact Binomial Evaluation: P(X = 0 | N = 9, p = 0.15) = (0.85)^9 ≈ 23.2%.
   • Result: Consistent with random draws from an 85/15 split, but sample size is too small for asymptotic hypothesis testing.

3. Phase 5 Primary Balanced Real Traffic (Target Split 50/50):
   • Evaluated dynamically at Sunday interim checkpoint via scripts/real-only-report.js.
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
2. **Dynamic Allocation & Time-Partitioning:** Because allocation was adjusted from 50/50 to 85/15 during dynamic runtime testing (Phase 2) and subsequently restored to 50/50 for public traffic (Phase 5), pooling data across both periods would compare Control from two distinct periods against Variant B from one, creating conditions for Simpson's paradox. We strictly partition the analysis: Phase 5 is the primary analysis ($N_{\text{cum}} - N_{\text{Snapshot 2}}$), and Phase 2 is reported independently as runtime-reallocation engineering context.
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

Direct Video Link: [2-Minute Screen Walkthrough (Recording in progress — will be linked prior to Nov 29 deadline)](#demo-video)  
*(Walkthrough is being recorded during live traffic accumulation and will be linked to an unlisted YouTube/Loom video before the Sunday 8:00 PM IST deadline. The 4 agenda items above will be demonstrated live.)*

---

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**.
