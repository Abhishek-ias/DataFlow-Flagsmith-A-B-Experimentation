/**
 * Sample Ratio Mismatch (SRM) Diagnostic Utility
 * 
 * Performs a Pearson's Chi-Square Goodness-of-Fit test on observed variant counts
 * against the configured traffic split. Flags sample ratio mismatches that indicate
 * caching issues, bot filtering anomalies, or bucketing defects.
 */

// Approximate complementary error function for df=1 chi-square p-value
function erf(x) {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);
  const t = 1.0 / (1.0 + p * x);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return sign * y;
}

function calculateSRM(observedControl, observedVariant, expectedControlRatio = 0.50) {
  const total = observedControl + observedVariant;
  if (total === 0) return { chiSquare: 0, pValue: 1, srmDetected: false };

  const expectedVariantRatio = 1.0 - expectedControlRatio;
  const expectedControl = total * expectedControlRatio;
  const expectedVariant = total * expectedVariantRatio;

  const chiSquare =
    Math.pow(observedControl - expectedControl, 2) / expectedControl +
    Math.pow(observedVariant - expectedVariant, 2) / expectedVariant;

  // With 1 degree of freedom (2 variants), p-value = 1 - erf(sqrt(chi2 / 2))
  const pValue = 1.0 - erf(Math.sqrt(chiSquare / 2.0));
  const srmDetected = pValue < 0.01; // Alpha = 0.01 threshold for SRM

  return {
    total,
    observed: { control: observedControl, variant_b: observedVariant },
    expected: { control: Math.round(expectedControl), variant_b: Math.round(expectedVariant) },
    chiSquare: Number(chiSquare.toFixed(4)),
    pValue: Number(pValue.toFixed(6)),
    srmDetected,
  };
}

// Standalone execution runner
if (require.main === module) {
  console.log('====================================================');
  console.log('📊 SAMPLE RATIO MISMATCH (SRM) DIAGNOSTIC');
  console.log('====================================================\n');

  // Test case 1: Initial 50/50 test run (107 vs 94)
  console.log('Evaluating Run 1 (50/50 target, Observed: 107 vs 94):');
  const run1 = calculateSRM(107, 94, 0.50);
  console.log(`  • Total Exposures: ${run1.total}`);
  console.log(`  • Chi-Square Stat: ${run1.chiSquare}`);
  console.log(`  • p-value:         ${run1.pValue}`);
  if (run1.srmDetected) {
    console.log('  ❌ RESULT: Severe SRM Detected (p < 0.01)! Data invalid.');
  } else {
    console.log('  ✅ RESULT: No SRM detected (p >= 0.01). Sample ratio is statistically valid.\n');
  }

  // Test case 2: Phase 2 Real Traffic Allocation Window (85/15 target, observed: 9 vs 0)
  console.log('Evaluating Phase 2 Real Traffic Window (85/15 target, Observed: 9 vs 0):');
  const run2 = calculateSRM(9, 0, 0.85);
  console.log(`  • Total Exposures: ${run2.total}`);
  console.log(`  • Chi-Square Stat: ${run2.chiSquare}`);
  console.log(`  • p-value:         ${run2.pValue}`);
  if (run2.srmDetected) {
    console.log('  ❌ RESULT: Severe SRM Detected (p < 0.01)! Data invalid.\n');
  } else {
    console.log('  ✅ RESULT: No SRM detected (p >= 0.01). Sample ratio matches active 85/15 allocation.\n');
  }
}

module.exports = { calculateSRM };
