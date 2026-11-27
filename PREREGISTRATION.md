# Pre-Registration Plan: DataFlow CTA Button Experiment

**Registered:** November 2026  
**Git Commit Proof:** Recorded in version control prior to real-traffic collection  
**Experiment Identifier:** `button_copy_test` (Flagsmith Cloud Experiment #1457)  
**Primary Endpoint:** Hero Call-to-Action Click-Through Rate (CTR)

---

## 1. Research Question & Hypotheses

- **Context:** SaaS landing page visitors make split-second evaluations. We test whether action-oriented copy (*"Start Free Trial"*) outperforms generic baseline copy (*"Get Started"*).
- **Null Hypothesis ($H_0$):** Visitors seeing Variant B convert at a rate less than or equal to visitors seeing Control:
  $$p_{\text{variant\_b}} \le p_{\text{control}}$$
- **Alternative Hypothesis ($H_1$):** Visitors seeing Variant B convert at a higher rate with an empirical relative lift over baseline:
  $$p_{\text{variant\_b}} > p_{\text{control}}$$

---

## 2. Experimental Design & Metrics

- **Unit of Randomization:** Persistent visitor identity, stored in a 30-day HTTP-only session cookie (`uid`).
- **Variants Behind Flag:**
  - **Control:** `"Get Started"` (Baseline)
  - **Variant B (Key: `variant_b`):** `"Start Free Trial"` (Challenger)
- **Primary Metric:** `button_click` (Occurrence aggregation). Registered in Flagsmith as Metric `#1515`.
- **Target Allocation:** 50% Control / 50% Variant B (Balanced for maximum statistical power).

---

## 3. Power Analysis & Dual-Horizon Sample Size

*Methodology Note:* We plan sample size using frequentist power calculations ($\alpha = 0.05, 1 - \beta = 0.80$) while evaluating ongoing Bayesian posterior distributions in Flagsmith.

Using the standard two-proportion sample size formula:

$$n \approx \frac{(Z_{\alpha/2} + Z_{\beta})^2 \cdot [p_1(1-p_1) + p_2(1-p_2)]}{(p_1 - p_2)^2} \approx 7.849 \times \frac{p_1(1-p_1) + p_2(1-p_2)}{(p_1 - p_2)^2}$$

### Horizon A: Full Scale Target (+20% Relative Lift)
- Baseline $p_1 = 0.10$, Challenger $p_2 = 0.12$
- $n \approx 7.849 \times \frac{0.10(0.90) + 0.12(0.88)}{(0.02)^2} \approx 3,838 \text{ per arm} \quad (\approx 7,676 \text{ total across both arms})$

### Horizon B: Hackathon Weekend Interim Checkpoint (+40% Detectable Lift)
For a 4-day hackathon window without paid marketing, reaching 7,676 visitors is infeasible. We pre-declare an interim sensitivity threshold:
- Baseline $p_1 = 0.10$, Challenger $p_2 = 0.14$ (+40% relative lift):
- $n \approx 7.849 \times \frac{0.10(0.90) + 0.14(0.86)}{(0.04)^2} \approx 1,032 \text{ per arm} \quad (\approx 2,064 \text{ total across both arms})$
- **Sunday Submission Protocol (Nov 29, 8:00 PM IST):** The submission will be evaluated as an **interim descriptive checkpoint** on whatever real traffic has accumulated ($N \ge 150-300 \text{ total across both arms}$, roughly 75–150 per arm), transparently reporting the current sample size, Bayesian posterior probabilities, and credible intervals.

---

## 4. Stopping Rules & Rollout Decision Protocol

Data collection will proceed until the interim checkpoint or full sample completion:
1. **SRM Guardrail:** If Sample Ratio Mismatch check fails ($\chi^2$ test $p < 0.01$), collection is immediately halted to investigate tracking defects.
2. **Rollout Decision Rule:** A variant will only be graduated to 100% production rollout if:
   - Full power sample size is satisfied ($N \ge 2,064 \text{ total across both arms}$ for interim horizon, $N \ge 7,676 \text{ total across both arms}$ for long-term horizon).
   - Flagsmith Bayesian posterior win probability $\ge 95\%$.
   - 95% Credible Interval lower bound is strictly positive ($CI_{\text{low}} > 0$).
   - A human engineer approves graduation via `npm run rollout`.

---

## 5. Formal Pre-Analysis Amendments

### Amendment 1: Primary Analysis Window Designated as Phase 5 (50/50 Balanced Traffic)
- **Timestamp of Decision:** 28 November 2026, 01:45 IST (formally committed prior to examining Phase 5 cumulative outcomes).
- **Specification:** The primary experimental evaluation for real visitor traffic is formally designated as **Phase 5** (the balanced 50/50 rollout initiated at 28 Nov 2026, 00:30 IST, evaluated via baseline subtraction of Snapshot 2: $N_{\text{cum}} - N_{\text{Snapshot 2}}$).
- **Timing Validity:** 
  1. The original pre-registration plan was committed at **27 Nov 2026, 23:48 IST** (commit `a69ba87`).
  2. The primary evaluation window (Phase 5) commenced at **28 Nov 2026, 00:30 IST**—strictly *after* the original pre-registration commit.
  3. Amendment 1 was formally committed to version control at **28 Nov 2026, 01:53 IST** (commit `e1e2268`), when the dashboard showed 0 Phase 5 visitors at its 01:45 IST refresh, so no outcome data could have influenced the analysis plan.
- **Methodological Rationale (Simpson's Paradox Prevention):** Phase 2 operated at 85/15, resulting in 9 Control and 0 Variant B exposures. Pooling Phase 2 with Phase 5 would compare Control over two distinct time periods against Variant B over one, creating the exact conditions for Simpson's paradox. Primary evaluation is therefore strictly confined to the balanced Phase 5 period.

### Amendment 2: Formal Exclusion of Developer Verification Traffic from Primary Evaluation
- **Timestamp of Decision:** 28 November 2026, 02:45 IST (formally committed prior to examining post-migration Phase 5 organic outcomes).
- **Specification:** Developer verification sessions conducted on the live production services (including the 4 exposures and 3 clicks generated on the replacement `-1` service at 02:25 IST during routing, cookie validation, and deduplication testing) are formally excluded from the primary real-visitor evaluation dataset.
- **Timing & Epistemic Validity:** 
  1. The exclusion rule is established and committed before public traffic accumulates on the replacement service.
  2. The exclusion is determined strictly by actor identity (engineering verification from internal developer environments), not by the variant assigned or conversion outcome.
- **Accounting & Effective Baseline Specification:**
  - In Flagsmith Cloud's cumulative warehouse counters, these internal verification requests appear under Control (4 exposures, 3 conversions).
  - The effective baseline subtracted for Phase 5 primary evaluation is established as **120 Control exposures (76 clicks) and 94 Variant B exposures (56 clicks)** (total 214 exposures, 132 clicks), explicitly incorporating Snapshot 2 (116/73/94/56) plus the 4 Control verification exposures and 3 clicks ($N_{\text{organic}} = N_{\text{cum}} - N_{\text{Snapshot 2}} - N_{\text{internal}}$) to guarantee that reported Phase 5 metrics reflect 100% organic visitor behavior.
