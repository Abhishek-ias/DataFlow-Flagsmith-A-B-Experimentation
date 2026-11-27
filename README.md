# DataFlow — Flagsmith Experimentation Pipeline

An empirical A/B testing implementation built for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live URL:** [Deploy to Render in 2 minutes](#deployment-guide) *(or run locally via `npm run server`)*
- **What Was Tested:** SaaS hero Call-to-Action (CTA) copy: **Control** (`"Get Started"`) vs **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Pipeline Validation Result ($N=201$):** Flagsmith correctly reported an inconclusive result ($CI=[-29.6\%, +9.1\%]$ spanning zero). The automated governance engine halted on sample size, preventing an ungrounded rollout.
- **Pre-Registration Protocol:** Committed in [PREREGISTRATION.md](PREREGISTRATION.md) with a defined interim checkpoint target ($N \ge 150-300$).

<div align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Flagsmith Cloud Experiment Dashboard" width="850" />
  <p><em>Figure 1: Flagsmith Cloud experiment dashboard showing 201 enrolled identities, active rollout, and Bayesian analysis.</em></p>
</div>

### Quick Commands
```bash
npm install     # Install dependencies
npm test        # Run unit tests (determinism, SRM math, fail-safe fallback)
npm run server  # Start web app at http://localhost:3000
```

---

## Experiment Results

### 1. Synthetic Pipeline Validation (A/A Benchmark Run, N=201)
Before gathering public traffic, an initial synthetic benchmark was run via `simulate.js` to verify that Flagsmith's managed ClickHouse warehouse, identity exposure joins, and Bayesian stats engine functioned end-to-end.

In this validation run, both arms were evaluated with identical baseline conversion probabilities:
- **Control:** 107 exposures, 71 clicks (66.4% click rate)
- **Variant B:** 94 exposures, 56 clicks (59.6% click rate)
- **Bayesian Output:** Flagsmith reported an 85% posterior probability for Control, with a 95% Credible Interval of `[-29.6%, +9.1%]`.
- **Finding:** Because both arms were simulated with equal baseline rates, the observed difference was expected noise. Flagsmith's model correctly flagged this by spanning zero, showing the platform does not declare false positives on underpowered data.

### 2. Real-Traffic Protocol & Interim Checkpoint
Real-world traffic is governed by [PREREGISTRATION.md](PREREGISTRATION.md). For a 4-day hackathon window, we establish an interim evaluation checkpoint:
- **Target Sensitivity:** Detect $+40\%$ relative lift ($10\% \to 14\%$) with $\approx 1,032$ visitors per arm ($\approx 2,064$ total).
- **Sunday Interim Checkpoint (Nov 29, 8:00 PM IST):** Results will be reported as an interim descriptive checkpoint on accumulated traffic, with live Bayesian posteriors and credible intervals documented.

---

## Experiment Design & Timeline

```
Timeline:
[Phase 1: 50/50 Allocation] ➔ 201 exposures collected (107 Control / 94 Variant B) ➔ Validated with SRM Check
[Phase 2: 85/15 Reallocation] ➔ Tested dynamic runtime rollout via Flagsmith API without redeployment
[Phase 3: Interim Pre-Registration] ➔ Feasible hackathon sample sizes committed in PREREGISTRATION.md
```

### Clarification on "85%":
- **Bayesian Posterior Probability (85%):** The statistical probability that Control is the superior arm from the synthetic benchmark (66.4% vs 59.6% across ~100 users per arm).
- **Traffic Allocation (85/15):** A subsequent rollout configuration applied via the Flagsmith API to test dynamic traffic redistribution without redeployment. These two numbers are coincidental.

### Pre-Registration Summary

| Parameter | Specification | Source |
|---|---|---|
| **Hypothesis** | Action-oriented copy (*"Start Free Trial"*) increases CTR over baseline (*"Get Started"*). | [PREREGISTRATION.md](PREREGISTRATION.md) |
| **Primary Metric** | `button_click` (Occurrence) | Metric ID `#1515` |
| **Target Split** | 50% Control / 50% Variant B | Balanced for maximum statistical power |
| **Interim Target ($N$)** | $\approx 1,032$ per arm ($\approx 2,064$ total) | Frequentist power calculation ($p_1=0.10, p_2=0.14$) |
| **Decision Rule** | Posterior Probability $\ge 95\%$ AND $CI_{\text{low}} > 0$ | Bayesian Credible Interval must clear zero |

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
4. **Single Exposure per Session:** Repeat page loads in the same session do not inflate exposure counts.
5. **Conversion Deduplication:** Repeat clicks from the same cookie session are deduplicated in memory.
6. **Fail-Safe Fallback:** If Flagsmith Cloud is unreachable, the application falls back to Control and flags `exposed=0`, preventing orphaned conversions.
7. **Clean Process Termination:** Handles both `SIGINT` and `SIGTERM` signals for clean container shutdown in Docker/Render.
8. **Local Demo Isolation:** Setting `DEMO_MODE=true` in `.env` allows testing locally without sending events to the live experiment.

---

## Governed Rollout Engine

Automated rollout scripts should prevent premature action. Our governance engine (`scripts/auto-rollout.js`) enforces three conditions before graduation:

1. **Sample Size Gate:** Requires total exposures to satisfy the pre-registered threshold ($N \ge 2,064$).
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

Deploy DataFlow to a public container host in under two minutes:

### Deploy to Render
1. Push this repository to your GitHub account.
2. In [Render Dashboard](https://dashboard.render.com), click **New +** ➔ **Web Service**.
3. Select this repository. Set the runtime to **Node** (or use the included `Dockerfile`).
4. Add the environment variables:
   - `FLAGSMITH_ENVIRONMENT_KEY` = `<your-flagsmith-environment-key>`
   - `PORT` = `3000`
5. Click **Deploy Web Service**.

---

## Limitations and Next Steps

1. **Sample Size & Precision:** Detecting a true $+20\%$ relative lift at a 10% baseline CTR with 80% power requires approximately 3,840 visitors per arm ($7,680$ total). The hackathon evaluation is an interim checkpoint.
2. **Environment Isolation:** In an enterprise setting, synthetic pipeline tests should run against an isolated Staging environment, keeping the Production warehouse strictly reserved for genuine user traffic.
3. **Key Rotation Notice:** Rotate your Flagsmith environment key in the dashboard if it was previously committed to any public branches.

---

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**.
