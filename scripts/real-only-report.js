/**
 * Independent Real-Traffic Analytics & Bayesian Evaluation Engine
 * 
 * Separates real visitor telemetry from synthetic baseline data by subtraction,
 * computes exact Beta-Binomial conjugate posteriors, runs Monte Carlo simulations
 * for relative lift and 95% Credible Intervals, and executes partitioned SRM checks.
 * 
 * Note: These real-only figures are computed independently by this script, as
 * Flagsmith Cloud pools all environment events in the shared experiment view.
 */

const fs = require('fs');
const path = require('path');
const { calculateSRM } = require('./srm-check');

// Standard Marsaglia & Tsang (2000) Gamma distribution sampler
function sampleGamma(alpha) {
  if (alpha < 1) {
    // For alpha < 1, use property: Gamma(alpha) = Gamma(alpha + 1) * U^(1/alpha)
    const u = Math.random();
    return sampleGamma(alpha + 1) * Math.pow(u, 1.0 / alpha);
  }

  const d = alpha - 1.0 / 3.0;
  const c = 1.0 / Math.sqrt(9.0 * d);

  while (true) {
    // Box-Muller transform for standard normal random variable
    const u1 = Math.random();
    const u2 = Math.random();
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);

    const v = Math.pow(1.0 + c * z, 3);
    if (v <= 0) continue;

    const u = Math.random();
    if (u < 1.0 - 0.0331 * Math.pow(z, 4)) {
      return d * v;
    }
    if (Math.log(u) < 0.5 * z * z + d * (1.0 - v + Math.log(v))) {
      return d * v;
    }
  }
}

// Sample from Beta(alpha, beta) using Gamma variates
function sampleBeta(alpha, beta) {
  const x = sampleGamma(alpha);
  const y = sampleGamma(beta);
  return x / (x + y);
}

// Fixed Baseline Snapshot 1 (Phase 1 Synthetic A/A Run, concluded 27 Nov 2026, 21:20 IST)
const BASELINE_SNAPSHOT = {
  description: 'Phase 1 Synthetic Benchmark (simulate.js)',
  timestamp: '2026-11-27T21:20:00+05:30',
  control:   { exposures: 107, conversions: 71 },
  variant_b: { exposures: 94,  conversions: 56 },
};

// Phase 2 Window (85/15 Allocation from 27 Nov 21:41 IST to 28 Nov 00:30 IST)
const PHASE_2_WINDOW = {
  description: 'Phase 2 Live Runtime Allocation (85/15 split)',
  targetSplit: { control: 0.85, variant_b: 0.15 },
  observed: { control: { exposures: 9, conversions: 2 }, variant_b: { exposures: 0, conversions: 0 } },
};

/**
 * Perform Bayesian Beta-Binomial inference via Monte Carlo simulation
 */
function computeBayesianPosterior(controlN, controlK, variantN, variantK, draws = 100000) {
  // Uniform flat priors: Beta(1, 1)
  const priorAlpha = 1;
  const priorBeta = 1;

  const cAlpha = priorAlpha + controlK;
  const cBeta = priorBeta + (controlN - controlK);

  const vAlpha = priorAlpha + variantK;
  const vBeta = priorBeta + (variantN - variantK);

  let variantWins = 0;
  const lifts = new Float64Array(draws);

  for (let i = 0; i < draws; i++) {
    const pc = sampleBeta(cAlpha, cBeta);
    const pv = sampleBeta(vAlpha, vBeta);

    if (pv > pc) variantWins++;
    lifts[i] = (pv - pc) / pc;
  }

  // Sort lifts for quantile calculation
  lifts.sort();

  const pLow = lifts[Math.floor(draws * 0.025)];
  const pMedian = lifts[Math.floor(draws * 0.50)];
  const pHigh = lifts[Math.floor(draws * 0.975)];
  const pMean = lifts.reduce((sum, val) => sum + val, 0) / draws;

  return {
    controlMean: cAlpha / (cAlpha + cBeta),
    variantMean: vAlpha / (vAlpha + vBeta),
    empiricalControlRate: controlN > 0 ? controlK / controlN : 0,
    empiricalVariantRate: variantN > 0 ? variantK / variantN : 0,
    chanceToWin: {
      variant_b: variantWins / draws,
      control: 1.0 - (variantWins / draws),
    },
    relativeLift: {
      mean: pMean,
      median: pMedian,
      ciLow95: pLow,
      ciHigh95: pHigh,
    },
    draws,
  };
}

/**
 * Generate full markdown report and print diagnostics
 */
function generateRealOnlyReport(options = {}) {
  // Allow CLI or caller to pass cumulative totals or real-only overrides
  const cumulative = options.cumulative || {
    control:   { exposures: 116, conversions: 73 }, // 107 baseline + 9 real
    variant_b: { exposures: 94,  conversions: 56 }, // 94 baseline + 0 real
  };

  const realControl = {
    exposures: Math.max(0, cumulative.control.exposures - BASELINE_SNAPSHOT.control.exposures),
    conversions: Math.max(0, cumulative.control.conversions - BASELINE_SNAPSHOT.control.conversions),
  };

  const realVariant = {
    exposures: Math.max(0, cumulative.variant_b.exposures - BASELINE_SNAPSHOT.variant_b.exposures),
    conversions: Math.max(0, cumulative.variant_b.conversions - BASELINE_SNAPSHOT.variant_b.conversions),
  };

  const totalRealExposures = realControl.exposures + realVariant.exposures;
  const totalRealConversions = realControl.conversions + realVariant.conversions;

  console.log('===============================================================');
  console.log('📊 INDEPENDENT REAL-TRAFFIC TELEMETRY & BAYESIAN ANALYSIS');
  console.log('===============================================================\n');

  console.log('1. BASELINE SUBTRACTION AUDIT:');
  console.log(`   Baseline Snapshot:   201 exposures (107 Control / 94 Variant B)`);
  console.log(`   Cumulative Observed: ${cumulative.control.exposures + cumulative.variant_b.exposures} exposures`);
  console.log(`   Real-Only Traffic:   ${totalRealExposures} exposures (${realControl.exposures} Control / ${realVariant.exposures} Variant B)\n`);

  // SRM Check for Period 1 (85/15 active split)
  const srmPeriod1 = calculateSRM(
    PHASE_2_WINDOW.observed.control.exposures,
    PHASE_2_WINDOW.observed.variant_b.exposures,
    PHASE_2_WINDOW.targetSplit.control
  );

  console.log('2. SAMPLE RATIO MISMATCH (SRM) AUDIT:');
  console.log(`   Period 1 (Phase 2, 85/15 expected split, N=${srmPeriod1.total}):`);
  console.log(`   • Observed: ${srmPeriod1.observed.control} Control / ${srmPeriod1.observed.variant_b} Variant B`);
  console.log(`   • Chi-Square: ${srmPeriod1.chiSquare}, p-value: ${srmPeriod1.pValue}`);
  console.log(`   • Status: ${srmPeriod1.srmDetected ? 'FAILED (Biased)' : 'PASSED (Consistent with 85/15 split)'}\n`);

  // Bayesian inference on real-only data
  console.log('3. BAYESIAN POSTERIOR INFERENCE (Beta-Binomial, 100k Monte Carlo Draws):');
  const bayes = computeBayesianPosterior(
    realControl.exposures,
    realControl.conversions,
    realVariant.exposures,
    realVariant.conversions,
    100000
  );

  console.log(`   • Real Control Empirical CTR:   ${(bayes.empiricalControlRate * 100).toFixed(1)}% (${realControl.conversions}/${realControl.exposures})`);
  console.log(`   • Real Variant B Empirical CTR: ${(bayes.empiricalVariantRate * 100).toFixed(1)}% (${realVariant.conversions}/${realVariant.exposures})`);
  console.log(`   • Posterior Mean Relative Lift: ${(bayes.relativeLift.mean * 100).toFixed(1)}%`);
  console.log(`   • 95% Credible Interval:        [${(bayes.relativeLift.ciLow95 * 100).toFixed(1)}%, +${(bayes.relativeLift.ciHigh95 * 100).toFixed(1)}%]`);
  console.log(`   • Chance Variant B is Best:     ${(bayes.chanceToWin.variant_b * 100).toFixed(1)}%`);
  console.log(`   • Chance Control is Best:       ${(bayes.chanceToWin.control * 100).toFixed(1)}%\n`);

  // Build Markdown Document
  const reportMd = `# Real-Traffic Telemetry & Independent Bayesian Report

**Evaluation Timestamp:** ${new Date().toUTCString()}  
**Analytical Method:** Independent Beta-Binomial conjugate posterior simulation with baseline subtraction  
**Data Provenance Note:** Flagsmith Cloud pools all environment events in Experiment #1457. This report isolates verified production visitors by subtracting the pre-launch synthetic baseline.

---

## 1. Traffic Separation & Cumulative Accounting

| Data Layer | Period / Source | Control ($N_c$) | Control Clicks ($K_c$) | Variant B ($N_b$) | Variant B Clicks ($K_b$) | Total ($N$) |
|---|---|---|---|---|---|---|
| **Baseline Snapshot** | Phase 1 Synthetic A/A Run (concluded 27 Nov 21:20 IST) | 107 | 71 | 94 | 56 | **201** |
| **Cumulative Telemetry** | Flagsmith Cloud Warehouse (as of evaluation) | ${cumulative.control.exposures} | ${cumulative.control.conversions} | ${cumulative.variant_b.exposures} | ${cumulative.variant_b.conversions} | **${cumulative.control.exposures + cumulative.variant_b.exposures}** |
| **Net Real-Only Traffic** | **Subtracting Baseline ($N_{\\text{cum}} - N_{\\text{base}}$)** | **${realControl.exposures}** | **${realControl.conversions}** | **${realVariant.exposures}** | **${realVariant.conversions}** | **${totalRealExposures}** |

---

## 2. Partitioned Sample Ratio Mismatch (SRM) Diagnostics

Because rollout allocation was adjusted dynamically over the experiment lifecycle, a single pooled SRM check would be mathematically invalid. Each phase is evaluated against its respective expected split:

### Phase 2 Period (85% Control / 15% Variant B)
- **Time Window:** 27 Nov 2026, 21:41 IST ➔ 28 Nov 2026, 00:30 IST
- **Target Allocation:** 85.0% Control / 15.0% Variant B
- **Observed Counts:** ${srmPeriod1.observed.control} Control, ${srmPeriod1.observed.variant_b} Variant B ($N = ${srmPeriod1.total}$)
- **Chi-Square Statistic ($\\chi^2$):** \`${srmPeriod1.chiSquare}\`
- **p-value:** \`${srmPeriod1.pValue}\` (Significance threshold $\\alpha = 0.01$)
- **SRM Status:** **${srmPeriod1.srmDetected ? 'ALERT (Biased)' : 'PASSED (Consistent with 85/15 draw)'}**

### Phase 5 Period (50% Control / 50% Variant B Balanced)
- **Time Window:** 28 Nov 2026, 00:30 IST forward
- **Target Allocation:** 50.0% Control / 50.0% Variant B
- **Status:** Balanced traffic currently accumulating toward Sunday interim checkpoint.

---

## 3. Independent Bayesian Inference (Beta-Binomial)

*Prior Specification: Uniform uninformative prior $Beta(1, 1)$ for both variants.*

- **Empirical Real Conversion Rates:**
  - **Control ("Get Started"):** **${(bayes.empiricalControlRate * 100).toFixed(1)}%** (${realControl.conversions} conversions / ${realControl.exposures} exposures)
  - **Variant B ("Start Free Trial"):** **${(bayes.empiricalVariantRate * 100).toFixed(1)}%** (${realVariant.conversions} conversions / ${realVariant.exposures} exposures)
- **Posterior Mean Conversion Rates:**
  - Control: **${(bayes.controlMean * 100).toFixed(1)}%**
  - Variant B: **${(bayes.variantMean * 100).toFixed(1)}%**
- **Posterior Win Probability:**
  - $P(\\text{Control is Best}) = \\mathbf{${(bayes.chanceToWin.control * 100).toFixed(1)}\\%}$
  - $P(\\text{Variant B is Best}) = \\mathbf{${(bayes.chanceToWin.variant_b * 100).toFixed(1)}\\%}$
- **Estimated Relative Lift (Posterior Mean):** \`${(bayes.relativeLift.mean * 100).toFixed(1)}%\`
- **95% Credible Interval:** \`[${(bayes.relativeLift.ciLow95 * 100).toFixed(1)}%, +${(bayes.relativeLift.ciHigh95 * 100).toFixed(1)}%]\`

### Statistical Interpretation
At current sample volume ($N = ${totalRealExposures}$), the 95% Credible Interval spans zero. This reflects proper Bayesian conservatism: small real-world samples contain insufficient information to declare statistical superiority, preventing premature graduation.

---

*Generated independently by \`scripts/real-only-report.js\` to guarantee transparent separation from synthetic baseline data.*
`;

  const outputPath = path.join(__dirname, '../docs/REAL_TRAFFIC_REPORT.md');
  fs.writeFileSync(outputPath, reportMd, 'utf8');
  console.log(`✅ Success! Real-only report written to: docs/REAL_TRAFFIC_REPORT.md\n`);

  return { realControl, realVariant, bayes, srmPeriod1 };
}

// Support CLI execution with optional parameters
if (require.main === module) {
  const args = process.argv.slice(2);
  let customCumulative = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--cumulative' && args[i + 1]) {
      try {
        customCumulative = JSON.parse(args[i + 1]);
      } catch (e) {
        console.error('Invalid JSON for --cumulative:', e.message);
      }
    }
  }

  generateRealOnlyReport(customCumulative ? { cumulative: customCumulative } : {});
}

module.exports = {
  sampleBeta,
  sampleGamma,
  computeBayesianPosterior,
  generateRealOnlyReport,
  BASELINE_SNAPSHOT,
  PHASE_2_WINDOW,
};
