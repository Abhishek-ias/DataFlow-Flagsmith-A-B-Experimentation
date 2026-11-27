# Experiment Report: Button Copy Test (Generated from API)

**Generated:** Fri, 27 Nov 2026 21:14:14 GMT  
**Environment Key:** `i9DYkV...2nFx`  
**Experiment ID:** `1457`

---

## 1. Sample Ratio Mismatch (SRM) Validation

| Metric | Value | Reference / Standard |
|---|---|---|
| **Observed Control Exposures** | 107 | 50.0% expected |
| **Observed Variant B Exposures** | 94 | 50.0% expected |
| **Chi-Square Statistic ($\chi^2$)** | **0.8408** | df = 1 |
| **p-value** | **0.359169** | Threshold $\alpha = 0.01$ |
| **SRM Status** | **PASS (Valid)** | No sample ratio mismatch detected |

---

## 2. Ingestion & Conversion Metrics

| Arm | Exposures ($N$) | Conversions ($k$) | Conversion Rate ($p$) | Win Probability |
|---|---|---|---|---|
| **Control ("Get Started")** | 107 | 71 | **66.4%** | **85.0%** (Baseline) |
| **Variant B ("Start Free Trial")** | 94 | 56 | **59.6%** | **15.0%** |

---

## 3. Bayesian Inference

- **Estimated Relative Lift:** `-10.22%`
- **95% Credible Interval:** `[-29.56%, +9.12%]`
- **Statistical Interpretation:** The 95% Credible Interval spans zero. At $N=201$, the sample size is underpowered to distinguish small true differences from variance. The Flagsmith Bayesian engine appropriately prevents declaring a premature winner.

*Generated automatically by `scripts/fetch-results.js` from Flagsmith Warehouse Telemetry.*
