# Real-Traffic Telemetry & Independent Bayesian Report

**Evaluation Timestamp:** Fri, 27 Nov 2026 18:58:58 GMT  
**Analytical Method:** Independent Beta-Binomial conjugate posterior simulation with baseline subtraction  
**Data Provenance Note:** Flagsmith Cloud pools all environment events in Experiment #1457. This report isolates verified production visitors by subtracting the pre-launch synthetic baseline.

---

## 1. Traffic Separation & Cumulative Accounting

| Data Layer | Period / Source | Control ($N_c$) | Control Clicks ($K_c$) | Variant B ($N_b$) | Variant B Clicks ($K_b$) | Total ($N$) |
|---|---|---|---|---|---|---|
| **Baseline Snapshot** | Phase 1 Synthetic A/A Run (concluded 27 Nov 21:20 IST) | 107 | 71 | 94 | 56 | **201** |
| **Cumulative Telemetry** | Flagsmith Cloud Warehouse (as of evaluation) | 116 | 73 | 94 | 56 | **210** |
| **Net Real-Only Traffic** | **Subtracting Baseline ($N_{\text{cum}} - N_{\text{base}}$)** | **9** | **2** | **0** | **0** | **9** |

---

## 2. Partitioned Sample Ratio Mismatch (SRM) Diagnostics

Because rollout allocation was adjusted dynamically over the experiment lifecycle, a single pooled SRM check would be mathematically invalid. Each phase is evaluated against its respective expected split:

### Phase 2 Period (85% Control / 15% Variant B)
- **Time Window:** 27 Nov 2026, 21:41 IST ➔ 28 Nov 2026, 00:30 IST
- **Target Allocation:** 85.0% Control / 15.0% Variant B
- **Observed Counts:** 9 Control, 0 Variant B ($N = 9$)
- **Chi-Square Statistic ($\chi^2$):** `1.5882`
- **p-value:** `0.207579` (Significance threshold $\alpha = 0.01$)
- **SRM Status:** **PASSED (Consistent with 85/15 draw)**

### Phase 5 Period (50% Control / 50% Variant B Balanced)
- **Time Window:** 28 Nov 2026, 00:30 IST forward
- **Target Allocation:** 50.0% Control / 50.0% Variant B
- **Status:** Balanced traffic currently accumulating toward Sunday interim checkpoint.

---

## 3. Independent Bayesian Inference (Beta-Binomial)

*Prior Specification: Uniform uninformative prior $Beta(1, 1)$ for both variants.*

- **Empirical Real Conversion Rates:**
  - **Control ("Get Started"):** **22.2%** (2 conversions / 9 exposures)
  - **Variant B ("Start Free Trial"):** **0.0%** (0 conversions / 0 exposures)
- **Posterior Mean Conversion Rates:**
  - Control: **27.3%**
  - Variant B: **50.0%**
- **Posterior Win Probability:**
  - $P(\text{Control is Best}) = \mathbf{27.2\%}$
  - $P(\text{Variant B is Best}) = \mathbf{72.8\%}$
- **Estimated Relative Lift (Posterior Mean):** `149.4%`
- **95% Credible Interval:** `[-90.8%, +805.9%]`

### Statistical Interpretation
At current sample volume ($N = 9$), the 95% Credible Interval spans zero. This reflects proper Bayesian conservatism: small real-world samples contain insufficient information to declare statistical superiority, preventing premature graduation.

---

*Generated independently by `scripts/real-only-report.js` to guarantee transparent separation from synthetic baseline data.*
