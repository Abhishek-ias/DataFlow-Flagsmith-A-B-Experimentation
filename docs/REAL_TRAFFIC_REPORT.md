# Real-Traffic Telemetry & Independent Bayesian Report

**Evaluation Timestamp:** Fri, 27 Nov 2026 20:29:12 GMT  
**Analytical Framework:** Independent Beta-Binomial conjugate posterior simulation with dual-snapshot baseline subtraction  
**Simpson's Paradox Guardrail:** Phase 5 (50/50 balanced allocation) is the **primary analysis**. Phase 2 (85/15 allocation) is partitioned and reported separately as historical context to avoid mixing differing time periods.

---

## 1. Dual-Snapshot Accounting & Data Provenance

| Data Layer | Period / Source | Control ($N_c$) | Control Clicks ($K_c$) | Variant B ($N_b$) | Variant B Clicks ($K_b$) | Total ($N$) | Allocation |
|---|---|---|---|---|---|---|---|
| **Snapshot 1** | Phase 1 Synthetic Baseline (27 Nov, 21:20 IST) | 107 | 71 | 94 | 56 | **201** | 50/50 (Simulated) |
| **Phase 2 Window** | Runtime Reallocation Window (21:41 ➔ 00:30 IST) | 9 | 2 | 0 | 0 | **9** | 85/15 (Runtime Test) |
| **Snapshot 2** | Cumulative Baseline at 50/50 Switch (00:30 IST) | 116 | 73 | 94 | 56 | **210** | Reference Snapshot |
| **Cumulative Telemetry** | Flagsmith Cloud Warehouse (Current) | 116 | 73 | 94 | 56 | **210** | Pooled |
| **Phase 5 Primary** | **Net Balanced Traffic ($N_{\text{cum}} - N_{\text{Snapshot 2}}$)** | **0** | **0** | **0** | **0** | **0** | **50/50 Balanced** |

### Timing, Telemetry Latency & Smoke Test Disclosures
1. **Dashboard Refresh Timestamp:** Snapshot 2 was recorded at wall-clock 00:30 IST on 28 Nov, reflecting Flagsmith Cloud telemetry processed and settled up to **00:25 IST** (due to warehouse ingestion latency). Phase 5 strictly counts events accumulating after this boundary.
2. **Phase 2 Internal Smoke Tests & Clicks:** Render deployment went live at 22:45 IST; `PREREGISTRATION.md` was formally committed at 23:48 IST. Of the 9 Phase 2 exposures, **4 were internal deployment smoke tests** (verifying cookie issuance, bot filtering, and conversion deduplication endpoints), and **both (2) Phase 2 clicks were internal tests** validating the deduplication mechanism. The remaining 5 visits (0 clicks) were early external visits arriving prior to the Phase 5 50/50 rebalance.
3. **Team Testing Guardrail:** Internal contributors test strictly with `DEMO_MODE=true` in local environments. Team members are instructed not to browse the production Render URL during the live evaluation window to avoid distorting organic real-traffic counts.
4. **Simpson's Paradox Prevention:** Because Phase 2 operated at 85/15 with 0 Variant B exposures, pooling Phase 2 with Phase 5 would compare Control exposures from two distinct periods against Variant B from one. We strictly partition the analysis and report **Phase 5 as the primary evaluation**.

---

## 2. Partitioned Sample Ratio Mismatch (SRM)

### Phase 2 Window (85/15 Target, N=9)
- **Observed:** 9 Control / 0 Variant B
- **Expected:** 7.65 Control / 1.35 Variant B
- **Asymptotic Validity:** **FALSE** ($E_{\text{variant}} = 1.35 < 5$). The chi-square approximation is mathematically invalid for this sample size.
- **Exact Binomial Probability:** $P(X = 0 \mid p=0.15) = (0.85)^9 \approx \mathbf{23.2\%}$. Having 0 Variant B visits is fully consistent with an 85/15 draw, but the sample is too small for statistical hypothesis testing.

### Phase 5 Primary Window (50/50 Balanced Target)
- **Observed:** 0 Control / 0 Variant B
- **Status:** Balanced traffic currently accumulating toward Sunday interim checkpoint (Nov 29, 8:00 PM IST).

---

## 3. Independent Bayesian Inference (Phase 5 Primary Traffic)

*Prior Specification: Uniform flat prior $Beta(1, 1)$.*

- **Phase 5 Empirical Rates:**
  - Control: **0.0%** (0/0)
  - Variant B: **0.0%** (0/0)
- **Posterior Relative Lift (Mean):** `478.3%`
- **95% Credible Interval:** `[-94.9%, +1949.2%]`

---

*Generated independently by `scripts/real-only-report.js` to guarantee transparent statistical partitioning.*
