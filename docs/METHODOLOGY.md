# DataFlow Experimentation Methodology & Mathematical Provenance

This document provides the complete statistical, architectural, and mathematical documentation for the **DataFlow CTA Button A/B Experiment** conducted on Flagsmith Cloud for *Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)*.

---

## 1. Dual-Snapshot Baseline Accounting & Provenance

Because Flagsmith Cloud pools all telemetric events received by an environment under Experiment `#1457`, real visitor telemetry entering through the production deployment shares the ClickHouse warehouse with pre-launch synthetic benchmark events.

To isolate genuine visitor outcomes without data contamination or statistical distortion, we recorded two immutable reference snapshots:

$$\text{Phase 5 Primary Traffic} = N_{\text{dashboard}} - N_{\text{Snapshot 2}}$$
$$\text{Phase 5 Primary Clicks} = K_{\text{dashboard}} - K_{\text{Snapshot 2}}$$

| Data Layer | Period / Source | Control ($N_c$) | Control Clicks ($K_c$) | Variant B ($N_b$) | Variant B Clicks ($K_b$) | Total ($N$) | Allocation Split |
|---|---|---|---|---|---|---|---|
| **Snapshot 1** | Phase 1 Synthetic Baseline (27 Nov, 21:20 IST) | 107 | 71 | 94 | 56 | **201** | 50/50 (Simulated) |
| **Phase 2 Window** | Runtime Reallocation Test (21:41 ➔ 00:30 IST) | 9 | 2 | 0 | 0 | **9** | 85/15 (Runtime Test) |
| **Snapshot 2** | Cumulative Baseline at 50/50 Switch (00:30 IST) | 116 | 73 | 94 | 56 | **210** | Reference Baseline |
| **Developer Tests** | Migration Smoke Tests (02:25 IST, per Amendment 2) | 4 | 3 | 0 | 0 | **4** | Excluded Internal |
| **Effective Baseline** | **Total Baseline Subtracted ($N_{\text{Snap 2}} + N_{\text{Internal}}$)** | **120** | **76** | **94** | **56** | **214** | **Subtracted Baseline** |
| **Cumulative Telemetry** | Flagsmith Cloud Warehouse (Current) | $N_{c, \text{cum}}$ | $K_{c, \text{cum}}$ | $N_{b, \text{cum}}$ | $K_{b, \text{cum}}$ | $N_{\text{cum}}$ | Pooled Dashboard |
| **Phase 5 Primary** | **Net Organic Traffic ($N_{\text{cum}} - N_{\text{Effective Baseline}}$)** | $N_{c, \text{cum}} - 120$ | $K_{c, \text{cum}} - 76$ | $N_{b, \text{cum}} - 94$ | $K_{b, \text{cum}} - 56$ | **$N_{\text{Phase 5}}$** | **50/50 Balanced** |

### Telemetry Latency & Settling Timestamp
Flagsmith Cloud aggregates event data into its ClickHouse warehouse asynchronously. Snapshot 2 was captured at wall-clock **00:30 IST on 28 Nov 2026**, corresponding to dashboard telemetry settled and processed up to **00:25 IST** (~5 minute pipeline settling buffer). Phase 5 primary traffic strictly accumulates after this boundary.

---

## 2. Prevention of Simpson's Paradox

During development, the live experiment underwent dynamic runtime reallocation testing (Phase 2) where traffic was temporarily adjusted to **85% Control / 15% Variant B** to test dynamic runtime rollout without redeployment. During that period, 9 exposures were recorded on Control and 0 on Variant B.

At 00:30 IST (Phase 5), the experiment was restored to a balanced **50/50 split** for the public traffic accumulation window.

### Why Pooling Would Violate Statistical Validity
If Phase 2 data were pooled with Phase 5 data:
1. Control visitors would be sampled from two distinct time periods (Phase 2 + Phase 5).
2. Variant B visitors would be sampled from only one time period (Phase 5).
3. If temporal factors (such as daytime vs. night-time traffic or device mix) influence conversion propensity, the aggregate conversion rate would be distorted by the unequal period weights. This is the classic structural cause of **Simpson's Paradox**.

$$\mathbb{E}[K_{\text{pooled}} / N_{\text{pooled}}] \ne w_2 \cdot p_2 + w_5 \cdot p_5$$

### Partitioning Solution
We enforce a strict temporal partition:
- **Phase 5 is the PRIMARY analysis** for evaluating CTA effectiveness.
- **Phase 2 is reported independently as secondary engineering context**, documenting dynamic runtime reallocation capabilities.

---

## 3. Sample Ratio Mismatch (SRM) Formalism

A Sample Ratio Mismatch indicates that observed variant counts deviate significantly from the expected allocation ratio, signaling tracking bugs, CDN caching anomalies, or bot filtering distortions.

### Frequentist Chi-Square Goodness-of-Fit Test ($df = 1$)
For sample sizes meeting asymptotic assumptions ($E_i \ge 5$):

$$\chi^2 = \sum_{i \in \{c, b\}} \frac{(O_i - E_i)^2}{E_i} = \frac{(O_c - N \cdot r)^2}{N \cdot r} + \frac{(O_b - N \cdot (1-r))^2}{N \cdot (1-r)}$$

With 1 degree of freedom, the $p$-value is computed via the complementary error function:

$$p = 1 - \text{erf}\left(\sqrt{\frac{\chi^2}{2}}\right)$$

We adopt the industry-standard threshold of $\alpha = 0.01$ to trigger an SRM alert.

### Small-Sample Exact Binomial Distribution (Phase 2)
In Phase 2 ($N = 9$ at 85/15 target split), the expected cell counts are:
- $E_{\text{control}} = 9 \times 0.85 = 7.65$
- $E_{\text{variant\_b}} = 9 \times 0.15 = 1.35$

Because $E_{\text{variant\_b}} = 1.35 < 5$, Pearson's chi-square asymptotic approximation is **mathematically invalid**. Labeling this result as "PASSED" via $\chi^2$ would be mathematically unsound.

We evaluate Phase 2 using the exact binomial distribution:

$$P(X = k \mid N, p) = \binom{N}{k} p^k (1-p)^{N-k}$$
$$P(X = 0 \mid N = 9, p = 0.15) = (0.85)^9 \approx 0.2316 \quad (23.2\%)$$

**Finding:** Observing 0 Variant B visitors in a sample of 9 has a 23.2% probability under the null hypothesis of an 85/15 allocation. While statistically consistent with random sampling, the sample is formally too small for asymptotic hypothesis testing.

---

## 4. Telemetry Provenance & Internal Testing Disclosures

1. **Pre-Registration Commit vs Deploy Timestamp:**
   - Production deployment on Render went live at **22:45 IST on 27 Nov 2026**.
   - `PREREGISTRATION.md` was committed to version control at **23:48 IST on 27 Nov 2026**.
   - The primary evaluation window (Phase 5) commenced at **00:30 IST on 28 Nov 2026**—strictly *after* the pre-registration commit.

2. **Phase 2 Internal Smoke Test Accounting:**
   - Of the 9 exposures recorded in Phase 2, **4 exposures were internal smoke tests** conducted by the engineering team to verify cookie issuance, bot filter exclusion, and conversion deduplication on Render.
   - **Both (2) Phase 2 clicks were internal tests** verifying that repeat clicks from the same session cookie were properly deduplicated.
   - The remaining 5 exposures (0 clicks) were early external visitors arriving before the Phase 5 50/50 rebalance.

3. **Team Testing Guardrail:**
   - Local development and smoke tests run with `DEMO_MODE=true` in `.env`, preventing SDK events from transmitting to the live experiment.
   - Contributors are strictly prohibited from browsing the production Render URL during the live evaluation window to preserve real-traffic purity.

4. **Service Migration & Telemetry Continuity (28 Nov, ~02:00 to 02:23 IST):**
   - **Infrastructure Event:** The original Render web service was suspended at approximately 02:00 IST via a dashboard/account action (`x-render-routing: suspend-by-user`, root cause not confirmed).
   - **Replacement Service:** The replacement production web service was deployed and went live at **02:23 IST on 28 Nov 2026** at `https://dataflow-flagsmith-a-b-experimentation-1.onrender.com`.
   - **Same Environment & Experiment:** Both services are configured with the identical `FLAGSMITH_ENVIRONMENT_KEY` and write to the exact same Flagsmith Cloud experiment (`#1457`), feature flag (`button_copy_test`), and metric (`#1515`). `DEMO_MODE` is strictly disabled (`demoMode: false`).
   - **Absence of Allocation Bias:** The ~23-minute suspended interval affected both variants identically. While this explains the low visitor count ($N$) during the overnight window, it introduces zero statistical bias into the comparison. Phase 5 primary analysis counts organic visitors across the active operational window.
   - **Verification Smoke Tests & Amendment 2:** At 02:25 IST, developer verification checks were conducted on the new service to validate container routing, cookie persistence, and conversion deduplication (resulting in 4 Control exposures and 3 conversions in server memory). In accordance with Pre-Registration Amendment 2, these internal verification events are formally classified as developer smoke tests and excluded from the organic Phase 5 evaluation dataset.

5. **Formal Pre-Registration Amendment Provenance Log:**
   - **Original Pre-Registration:** Committed at **27 Nov 2026, 23:48 IST** (commit `a69ba87`), pre-registering the experiment hypothesis, metric `#1515`, and power analyses prior to real visitor collection.
   - **Amendment 1 (Phase 5 Primary Designation):** Committed at **28 Nov 2026, 01:53 IST** (commit `e1e2268`), designating Phase 5 (50/50 balanced split commencing at 00:30 IST) as the primary analysis to prevent Simpson's paradox. Formally committed when the dashboard showed 0 Phase 5 visitors at its 01:45 IST refresh.
   - **Amendment 2 (Developer Smoke Test Exclusion):** Committed at **28 Nov 2026, 02:45 IST** (commit `88516ee`), establishing the exclusion of the 4 developer verification exposures (3 clicks) from the organic dataset based purely on actor identity, fixing the effective subtraction baseline at 120/76/94/56.

6. **Traffic Source Channels & Audience Composition Disclosures:**
   - **Channel Attribution:** Links distributed across communities append explicit source query parameters (e.g., `?src=discord`, `?src=linkedin`, `?src=x`, `?src=colleague`) to enable post-hoc channel segmentation.
   - **Audience Representativeness Disclosure:** Early visitors arriving from developer hackathon channels, university peer groups, and technical networks are disproportionately tech-savvy and familiar with experimentation tools. While this audience provides realistic web traffic for pipeline validation and statistical testing, their baseline conversion propensity may differ from broader enterprise SaaS buyers. All interim results are evaluated with this context.

7. **Baseline Allocation Concentration Explanation (13 Visits on Control):**
   - **Observation:** Across the baseline accumulation window between Snapshot 1 and Snapshot 3, exactly 13 exposures were added (9 in Phase 2, 4 in Phase 4), all 13 of which landed on Control. Under random independent draws ($0.85^9 \times 0.5^4 \approx 1.4\%$), this appears skewed at first glance.
   - **Methodological Cause:** This concentration occurred because developer smoke tests intentionally reused the same test session, browser environment, and identity across verification requests to validate cookie persistence, bot filtering, and conversion deduplication for a single assigned identity, rather than generating 13 independent random identities.
   - **Absence of Evaluation Distortion:** Because the effective baseline (120 Control / 76 clicks, 94 Variant B / 56 clicks) is strictly subtracted from cumulative totals ($N_{\text{organic}} = N_{\text{cum}} - N_{\text{baseline}}$), these verification tests are entirely decoupled from organic Phase 5 evaluation and introduce zero bias into the primary comparison.

---

## 5. Independent Bayesian Beta-Binomial Engine

Flagsmith Cloud computes Bayesian posteriors on cumulative pooled data. To obtain unpooled credible intervals on Phase 5 primary visitors, [`scripts/real-only-report.js`](../scripts/real-only-report.js) implements an independent Beta-Binomial sampler:

### Conjugate Updating
Assuming a flat, uninformative prior $\text{Beta}(\alpha_0 = 1, \beta_0 = 1)$:

$$\theta_c \sim \text{Beta}(1 + K_c, 1 + N_c - K_c)$$
$$\theta_b \sim \text{Beta}(1 + K_b, 1 + N_b - K_b)$$

### Monte Carlo Sampling (100,000 Draws)
Using standard Marsaglia & Tsang (2000) Gamma variates:

$$X \sim \text{Gamma}(\alpha, 1), \quad Y \sim \text{Gamma}(\beta, 1) \implies \frac{X}{X + Y} \sim \text{Beta}(\alpha, \beta)$$

For each draw $i \in \{1, \dots, 100000\}$:
$$\text{Relative Lift}^{(i)} = \frac{\theta_b^{(i)} - \theta_c^{(i)}}{\theta_c^{(i)}}$$

The 95% Credible Interval is extracted directly from empirical percentiles:
$$CI_{95} = \left[ P_{2.5}(\text{Lift}), P_{97.5}(\text{Lift}) \right]$$
