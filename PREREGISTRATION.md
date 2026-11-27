# Pre-Registration Plan: DataFlow CTA Button Experiment

**Registered:** November 2026  
**Git Commit Proof:** Tracked in version control prior to real-traffic analysis  
**Experiment Identifier:** `button_copy_test` (Flagsmith Cloud Exp #1457)  
**Primary Endpoint:** Hero Call-to-Action Click-Through Rate (CTR)

---

## 1. Research Question & Hypotheses

- **Context:** SaaS landing page visitors make split-second evaluations. We test whether action-oriented, value-centric copy outperforms generic baseline copy.
- **Null Hypothesis ($H_0$):** Visitors seeing Variant B (*"Start Free Trial"*) convert at a rate less than or equal to visitors seeing Control (*"Get Started"*):
  $$p_{\text{variant\_b}} \le p_{\text{control}}$$
- **Alternative Hypothesis ($H_1$):** Visitors seeing Variant B convert at a higher rate with a Minimum Detectable Effect (MDE) of at least +20% relative lift over baseline:
  $$p_{\text{variant\_b}} \ge 1.20 \times p_{\text{control}}$$

---

## 2. Experimental Design & Metrics

- **Unit of Randomization:** Persistent visitor identity, stored in a 30-day HTTP-only session cookie (`uid`).
- **Variants Behind Flag:**
  - **Control:** `"Get Started"` (Baseline)
  - **Variant B (Key: `variant_b`):** `"Start Free Trial"` (Challenger)
- **Primary Metric:** `button_click` (Occurrence aggregation). Registered in Flagsmith as Metric `#1515`.
- **Secondary / Guardrail Metric:** `signup_completed` (Application-level registration completion event to track post-click funnel dropoff).
- **Target Allocation:** 50% Control / 50% Variant B.

---

## 3. Power Analysis & Sample Size Determination

*Note on methodology:* We calculate sample size requirements using standard frequentist power analysis ($\alpha = 0.05, 1 - \beta = 0.80$) to guarantee adequate data collection, while evaluating ongoing Bayesian posterior distributions in Flagsmith's warehouse engine.

Using the standard two-proportion sample size formula:

$$n \approx \frac{(Z_{\alpha/2} + Z_{\beta})^2 \cdot [p_1(1-p_1) + p_2(1-p_2)]}{(p_1 - p_2)^2}$$

Where:
- $Z_{\alpha/2} = 1.96$ (for two-sided $\alpha = 0.05$)
- $Z_{\beta} = 0.8416$ (for $80\%$ statistical power)
- $(Z_{\alpha/2} + Z_{\beta})^2 \approx 7.849$
- $p_1 = 0.10$ (Assumed realistic 10.0% baseline CTR)
- $p_2 = 0.12$ (+20% relative lift, 12.0% challenger CTR)

$$n \approx 7.849 \times \frac{0.10(0.90) + 0.12(0.88)}{(0.02)^2} = 7.849 \times \frac{0.0900 + 0.1056}{0.0004} \approx 3,838 \text{ visitors per arm}$$

- **Target Sample Size:** $\approx 3,840$ per arm ($\approx 7,680$ total visitors).
- **Small-Effect Sensitivity:** For a subtle $\pm 10\%$ relative lift (10.0% to 11.0%), the required sample size increases to $\approx 14,700$ visitors per arm ($\approx 29,400$ total).

---

## 4. Stopping Rules & Graduation Criteria

Data collection will continue until either:
1. **Planned Sample Completion:** Total unique visitor exposures reach $N \ge 7,600$.
2. **Early Termination / Inconclusive Stop:** If neither variant achieves separation and total traffic reaches the observation limit.
3. **Safety / SRM Stop:** If the Sample Ratio Mismatch check detects significant skew ($\chi^2$ test $p < 0.01$), collection will halt immediately to investigate caching or bucketing defects.

### Rollout Decision Rule:
A variant is graduated to 100% production rollout if and only if:
1. Minimum sample size ($N \ge 7,600$) is met.
2. Flagsmith Bayesian win probability $\ge 95\%$.
3. The 95% Credible Interval lower bound is strictly greater than zero ($CI_{\text{low}} > 0$).
4. The engineer approves graduation via the governed rollout pipeline (`npm run rollout`).
