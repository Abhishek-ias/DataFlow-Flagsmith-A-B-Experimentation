# DataFlow — Flagsmith Experimentation Pipeline

An A/B testing implementation built for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live Application:** [https://dataflow-flagsmith-a-b-experimentation.onrender.com](https://dataflow-flagsmith-a-b-experimentation.onrender.com)
- **What Was Tested:** SaaS hero Call-to-Action (CTA) copy: **Control** (`"Get Started"`) vs **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Real Traffic Progress:** Live on Render, accumulating genuine visitor traffic toward our pre-registered interim checkpoint.
- **Demo Video:** [Watch the 2-Minute Demo Video Walkthrough ↗](#)

<div align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Flagsmith Cloud Experiment Dashboard" width="850" />
  <p><em>Figure 1: Flagsmith Cloud experiment dashboard showing 201 enrolled identities, active rollout, and Bayesian analysis.</em></p>
</div>

### Quick Run Commands
```bash
npm install     # Install dependencies
npm test        # Run unit tests (determinism, SRM math, fail-safe fallback)
npm run server  # Start web app at http://localhost:3000
```

---

## Experiment Results

### 1. Pipeline Validation (Synthetic A/A Test, N=201)
Before gathering public traffic, an initial synthetic benchmark was run via `simulate.js` to verify that Flagsmith's managed ClickHouse warehouse, identity exposure joins, and Bayesian stats engine functioned end-to-end.

In `simulate.js`, both arms were executed with the **exact same flat 60% conversion probability** (`CONVERT_RATE = 0.60`), making this an A/A validation run:
- **Control:** 107 exposures, 71 clicks (66.4% click rate)
- **Variant B:** 94 exposures, 56 clicks (59.6% click rate)
- **Bayesian Output:** Flagsmith reported an 85% posterior probability for Control, with a 95% Credible Interval of `[-29.6%, +9.1%]`.
- **Finding:** Because both arms had identical underlying probabilities, the observed spread was pure random variance. Flagsmith's model appropriately captured this by reporting an interval spanning zero, which is consistent with no false-positive detection on underpowered data.

### 2. Real-World Traffic & Interim Checkpoint
Real-world traffic is governed by [PREREGISTRATION.md](PREREGISTRATION.md):
- **Full Target Sensitivity:** Detect a $+40\%$ relative lift ($10\% \to 14\%$) with $\approx 1,032$ visitors per arm ($\approx 2,064$ total).
- **Sunday Interim Checkpoint (Nov 29, 8:00 PM IST):** Because 2,064 visitors cannot be guaranteed over a weekend without paid traffic, Sunday's submission will report an **interim descriptive evaluation** on whatever genuine traffic has accumulated ($N \ge 150-300$), transparently documenting observed click rates, Bayesian posteriors, and credible intervals.
- **Flag State Note:** Because the feature flag `button_copy_test` is locked while Experiment `#1457` is running in Flagsmith Cloud, the live Render deployment accumulates traffic into this experiment. Real traffic is reported separately from the initial 201 benchmark records.

---

## Experiment Design & Timeline

```
Timeline:
[Phase 1: 50/50 Allocation] ➔ 201 exposures collected (107 Control / 94 Variant B) ➔ Validated with SRM Check
[Phase 2: 85/15 Reallocation] ➔ Tested dynamic runtime rollout via Flagsmith API without redeployment
[Phase 3: Interim Pre-Registration] ➔ Feasible hackathon sample sizes committed in PREREGISTRATION.md
[Phase 4: Live Render Deployment] ➔ Real visitors accumulating at https://dataflow-flagsmith-a-b-experimentation.onrender.com
```

### Clarification on "85%":
- **Bayesian Posterior Probability (85%):** The statistical probability that Control is the superior arm from the synthetic A/A benchmark (66.4% vs 59.6% across ~100 users per arm).
- **Traffic Allocation (85/15):** A subsequent rollout configuration applied via the Flagsmith API to test dynamic traffic redistribution without redeployment. These two numbers are coincidental.

### Pre-Registration Summary

| Parameter | Specification | Source |
|---|---|---|
| **Hypothesis** | Action-oriented copy (*"Start Free Trial"*) increases CTR over baseline (*"Get Started"*). | [PREREGISTRATION.md](PREREGISTRATION.md) |
| **Primary Metric** | `button_click` (Occurrence) | Metric ID `#1515` |
| **Target Split** | 50% Control / 50% Variant B | Balanced for maximum statistical power |
| **Declared Target ($N$)** | $\approx 1,032$ per arm ($\approx 2,064$ total) | Frequentist power calculation ($p_1=0.10, p_2=0.14$) |
| **Sunday Checkpoint** | Interim descriptive analysis on accumulated visitors ($N \ge 150-300$) | Hackathon timeline protocol |
| **Rollout Decision Rule** | Full sample ($N \ge 2,064$) satisfied AND Win Prob $\ge 95\%$ AND $CI_{\text{low}} > 0$ | Governed automated pipeline |

---

## Sample Ratio Mismatch (SRM) Validation

An SRM indicates that observed variant counts deviate significantly from the expected allocation, signaling potential caching skew, bot-filtering imbalance, or bucketing defects.

We implement a Pearson's Chi-Square Goodness-of-Fit test (`scripts/srm-check.js`) with 1 degree of freedom:

$$\chi^2 = \sum \frac{(O_i - E_i)^2}{E_i}$$

```
Evaluating Phase 1 Baseline (Target Split 50/50):
  • Observed Control:   107 (Expected: 100.5)
  • Observed Variant B:  94 (Expected: 100.5)
  • Chi-Square Stat:    0.8408
  • p-value:            0.3592 (Significance threshold: p < 0.01)
  Result: PASSED. Observed counts are statistically consistent with a 50/50 binomial draw.
```

Run the SRM check locally:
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

1. **Sample Size Gate:** Requires total exposures to satisfy the full pre-registered threshold ($N \ge 2,064$). Because the weekend hackathon operates as an interim descriptive checkpoint, the rollout gate will not prematurely trigger by Sunday.
2. **Statistical Significance Gate:** Requires Flagsmith Bayesian win probability $\ge 95\%$ with a strictly positive Credible Interval ($CI_{\text{low}} > 0$).
3. **Human Approval Gate:** Prompts the engineer for interactive sign-off before patching the live rollout.

```bash
# Run in safe dry-run mode (zero mutations):
npm run rollout:dry-run

# Run governed pipeline:
npm run rollout
```

---

## Deployment Guide

DataFlow is currently deployed on Render at:
👉 **[https://dataflow-flagsmith-a-b-experimentation.onrender.com](https://dataflow-flagsmith-a-b-experimentation.onrender.com)**

To deploy to your own Render account:
1. Push this repository to your GitHub account.
2. In [Render Dashboard](https://dashboard.render.com), click **New +** ➔ **Web Service**.
3. Select this repository. Set the runtime to **Docker** (or Node).
4. Add the environment variables:
   - `FLAGSMITH_ENVIRONMENT_KEY` = `<your-flagsmith-environment-key>`
   - `PORT` = `3000`
5. Click **Create Web Service**.

---

## Limitations and Next Steps

1. **Detectable Effect Size:** At a $+40\%$ relative MDE, the experiment is powered to detect large copy shifts ($N \approx 2,064$). Smaller effects (such as $+20\%$ or $\pm 10\%$) would require approximately 3,840 to 14,700 visitors per arm.
2. **Interim Checkpoint Constraints:** The data submitted for Sunday's hackathon deadline represents an interim checkpoint. Final decision rules require accumulating the full pre-registered sample size.
3. **Next Steps:**
   - Continue collecting live production traffic through the weekend checkpoint.
   - Attach secondary guardrail metrics (`signup_completed`) to test macro-conversion dropoff.

---

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**.
