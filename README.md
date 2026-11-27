# DataFlow — Flagsmith Experimentation Pipeline

An empirical A/B test implementation for **Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)**. Testing multivariate feature flags, ClickHouse event telemetry, and Bayesian statistical governance.

---

## Judge in 60 Seconds

- **Live Application:** [Deploy to Render / Railway / Fly in 1-Click](#deployment-guide) or run locally via `npm run server`
- **What We Tested:** SaaS hero CTA copy: **Control** (`"Get Started"`) vs. **Variant B** (`"Start Free Trial"`).
- **Primary Metric:** `button_click` (Occurrence aggregation, Flagsmith Metric `#1515`).
- **Pipeline Validation Result ($N=201$):** Control achieved a 66.4% click rate vs 59.6% for Variant B. Flagsmith's Bayesian engine reported an 85% posterior probability favoring Control, with a 95% Credible Interval of `[-29.6%, +9.1%]`.
- **Governed Decision:** Because the credible interval spans zero, the true effect is indistinguishable from variance. The automated governance script safely **blocked premature rollout**, proving the pipeline prevents false positives.
- **Pre-Registration Plan:** Formally committed in [PREREGISTRATION.md](PREREGISTRATION.md) prior to production data collection.

<div align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Flagsmith Cloud Experiment Dashboard" width="850" />
  <p><em>Figure 1: Flagsmith Cloud experiment dashboard showing 201 enrolled identities, active rollout, and Bayesian analysis.</em></p>
</div>

### Quick Run Commands
```bash
npm install     # Install dependencies
npm test        # Run assignment determinism, SRM math, and fail-safe tests
npm run server  # Start web app at http://localhost:3000
```

---

## Traffic Disclosure & Methodology

To maintain complete scientific integrity, this project separates synthetic pipeline validation from real-traffic evaluation:

1. **Synthetic Pipeline Validation ($N=201$):** Prior to public traffic collection, an initial benchmark run of 201 visitors was conducted via `simulate.js` to verify that Flagsmith's managed ClickHouse warehouse, identity exposure join, and Bayesian statistical engine operated correctly end-to-end.
2. **Production Pre-Registration ($N=7,680$):** Real-world traffic collection is governed by our formal plan in [PREREGISTRATION.md](PREREGISTRATION.md).

> **Statistical Note:** We combine frequentist power calculations ($\alpha=0.05, 1-\beta=0.80$) for upfront sample size determination with Bayesian posterior modeling in Flagsmith for live decision analysis.

---

## Experiment Design & Timeline

```
Timeline:
[Phase 1: 50/50 Allocation] ➔ 201 exposures collected (107 Control / 94 Variant B) ➔ Validated with SRM Check
[Phase 2: 85/15 Reallocation] ➔ Tested dynamic runtime rollout via Flagsmith API without redeployment
[Phase 3: Production Governance] ➔ Pre-registered MDE & sample size targets committed in PREREGISTRATION.md
```

### Clarification on "85%":
- **Bayesian Posterior Probability (85%):** The statistical probability that Control is the superior arm, derived from the observed conversion data (66.4% vs 59.6% across ~100 users per arm).
- **Traffic Allocation (85/15):** A subsequent rollout configuration applied via the Flagsmith API to demonstrate dynamic traffic redistribution without code changes. These two numbers are coincidental.

### Pre-Registration Summary

| Parameter | Specification | Source |
|---|---|---|
| **Hypothesis** | Variant B (*"Start Free Trial"*) increases CTR by at least +20% relative lift over Control (*"Get Started"*). | [PREREGISTRATION.md](PREREGISTRATION.md) |
| **Primary Metric** | `button_click` (Occurrence) | Metric ID `#1515` |
| **Secondary Metric** | `signup_completed` | Application funnel guardrail |
| **Target Allocation** | 50% Control / 50% Variant B | Balanced for maximum statistical power |
| **Sample Size ($N$)** | $\approx 3,840$ visitors per arm ($\approx 7,680$ total) | Standard two-proportion formula ($p_1=0.10, p_2=0.12$) |
| **Win Criterion** | Posterior Probability $\ge 95\%$ AND $CI_{\text{low}} > 0$ | Bayesian Credible Interval must clear zero |

---

## Sample Ratio Mismatch (SRM) Validation

A Sample Ratio Mismatch occurs when observed variant counts deviate significantly from the expected allocation, signaling potential upstream caching, bot-filtering skew, or bucketing defects.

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

Run the diagnostic locally:
```bash
npm run srm
```

---

## Code Hardening & Security Safeguards

The following safeguards were implemented and verified in `server.js`:

1. **Anti-Caching Headers:** All responses send `Cache-Control: no-store, no-cache, must-revalidate, private` to prevent proxies, CDNs, or browser caches from serving cached variant HTML to new visitors.
2. **Zero-Trust Identity Validation:** The conversion endpoint (`/api/convert`) rejects client-supplied user IDs. It strictly reads the HTTP-only `uid` cookie and validates it against a strict UUID regex (`/^[0-9a-f-]{36}$/i`).
3. **Conversion Deduplication:** Repeat clicks from the same cookie session are deduplicated, ensuring occurrence metrics reflect unique visitors.
4. **Fail-Safe Fallback:** If Flagsmith Cloud is unreachable, the application falls back to Control and flags `exposed=0`, preventing downstream orphaned conversions.
5. **Clean Process Termination:** Handles both `SIGINT` and `SIGTERM` signals, ensuring buffered telemetry is flushed to the warehouse before container termination.
6. **Local Demo Isolation:** Judges running locally can set `DEMO_MODE=true` in `.env` to test the application locally without sending synthetic traffic to the live production experiment.

---

## Governed Rollout Engine

Automated rollout pipelines must guard against premature action. Our governance engine (`scripts/auto-rollout.js`) blocks graduation until three pre-declared conditions are satisfied:

1. **Sample Size Gate:** Requires total exposures to reach the pre-registered threshold ($N \ge 7,680$).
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
1. Fork or push this repository to your GitHub account.
2. In [Render Dashboard](https://dashboard.render.com), click **New +** ➔ **Web Service**.
3. Select this repository. Set the runtime to **Node** (or use the included `Dockerfile`).
4. Add the environment variable:
   - `FLAGSMITH_ENVIRONMENT_KEY` = `i9DYkVgUwWmiDsvJEA2nFx`
   - `PORT` = `3000`
5. Click **Deploy Web Service**.

---

## Limitations and Next Steps

1. **Sample Size & Precision:** With $N=201$ visitors in the initial pipeline validation, the credible interval is wide (`[-29.6%, +9.1%]`). Detecting a true $+20\%$ relative lift at a realistic 10% baseline CTR requires approximately 3,840 visitors per arm.
2. **Warehouse Segregation:** In an enterprise production architecture, synthetic pipeline tests should run against an isolated Staging environment, keeping the Production warehouse strictly reserved for genuine user traffic.
3. **Next Steps:**
   - Accumulate live production traffic following the pre-registered plan in [PREREGISTRATION.md](PREREGISTRATION.md).
   - Evaluate secondary guardrail metric (`signup_completed`) against click-through rates to detect potential post-click bounce effects.

---

## Demo Video

- **Video Link:** `[Watch the 2-Minute Demo Video Walkthrough (Loom / YouTube) ↗](#)`
- Covers the core problem, pre-registered hypothesis, live application walkthrough, deterministic identity re-rolling, Flagsmith Cloud dashboard analysis, and governed rollout blocking.

---

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**.
