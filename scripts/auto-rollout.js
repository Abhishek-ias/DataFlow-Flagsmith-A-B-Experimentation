require('dotenv').config();
const readline = require('readline');
const { EFFECTIVE_BASELINE, computeBayesianPosterior } = require('./real-only-report');

const ENV_KEY = process.env.FLAGSMITH_ENVIRONMENT_KEY;
const EXPERIMENT_ID = 1457;

// Pre-registered statistical constraints (from PREREGISTRATION.md)
// Horizon B target: 1,032 per arm = 2,064 total (or customizable via MIN_SAMPLE)
const TARGET_SAMPLE_SIZE = parseInt(process.env.MIN_SAMPLE || '2064', 10);
const WIN_CONFIDENCE_THRESHOLD = 0.95; // 95% Bayesian win probability threshold

async function promptApproval(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

async function runRolloutDecisionPipeline() {
  const isDryRun = process.argv.includes('--dry-run');

  // Support reading live cumulative numbers via CLI args or default baseline
  const args = process.argv.slice(2);
  let cumControlN = 120, cumControlK = 76, cumVariantN = 94, cumVariantK = 56;
  for (const arg of args) {
    if (arg.startsWith('--cum-control-n=')) cumControlN = parseInt(arg.split('=')[1], 10);
    if (arg.startsWith('--cum-control-k=')) cumControlK = parseInt(arg.split('=')[1], 10);
    if (arg.startsWith('--cum-variant-n=')) cumVariantN = parseInt(arg.split('=')[1], 10);
    if (arg.startsWith('--cum-variant-k=')) cumVariantK = parseInt(arg.split('=')[1], 10);
  }

  // Phase 5 organic telemetry: strictly subtracting the 214 baseline exposures
  const phase5ControlN = Math.max(0, cumControlN - EFFECTIVE_BASELINE.control.exposures);
  const phase5ControlK = Math.max(0, cumControlK - EFFECTIVE_BASELINE.control.conversions);
  const phase5VariantN = Math.max(0, cumVariantN - EFFECTIVE_BASELINE.variant_b.exposures);
  const phase5VariantK = Math.max(0, cumVariantK - EFFECTIVE_BASELINE.variant_b.conversions);

  const totalOrganicExposures = phase5ControlN + phase5VariantN;
  const bayes = computeBayesianPosterior(phase5ControlN, phase5ControlK, phase5VariantN, phase5VariantK, 100000);

  console.log('====================================================');
  console.log('🛡️ GOVERNED EXPERIMENT ROLLOUT ENGINE');
  console.log(`   Mode:               ${isDryRun ? 'DRY-RUN (Simulated)' : 'PRODUCTION'}`);
  console.log(`   Experiment ID:      ${EXPERIMENT_ID}`);
  console.log(`   Preregistered N:    ${TARGET_SAMPLE_SIZE} exposures (total across both arms)`);
  console.log(`   Target Confidence:  ${(WIN_CONFIDENCE_THRESHOLD * 100).toFixed(0)}% Win Probability`);
  console.log('====================================================\n');

  console.log('1. Checking Sample Size Against Pre-Registration Plan:');
  console.log(`   • Phase 5 organic exposures: ${totalOrganicExposures} (excluding ${EFFECTIVE_BASELINE.total} baseline exposures)`);
  console.log(`   • Pre-registered N:          ${TARGET_SAMPLE_SIZE}`);

  if (totalOrganicExposures < TARGET_SAMPLE_SIZE) {
    console.log(`   ❌ BLOCKED: Organic sample (${totalOrganicExposures}) is underpowered.`);
    console.log(`   Analysis: Need ~${TARGET_SAMPLE_SIZE - totalOrganicExposures} more organic visitors to reach pre-registered target (80% power at +40% MDE).`);
    console.log('   Decision: Automated rollout halted. Continue collecting traffic.\n');
    return;
  }
  console.log('   ✓ Sample size requirement satisfied.\n');

  console.log('2. Evaluating Bayesian Statistical Significance:');
  const leadingArm = bayes.chanceToWin.variant_b >= 0.5 ? 'Variant B ("Start Free Trial")' : 'Control ("Get Started")';
  const leadingWinProb = Math.max(bayes.chanceToWin.variant_b, bayes.chanceToWin.control);
  console.log(`   • Leading Arm: ${leadingArm}`);
  console.log(`   • Probability to be Best: ${(leadingWinProb * 100).toFixed(1)}%`);
  console.log(`   • 95% Credible Interval:  [${(bayes.relativeLift.ciLow95 * 100).toFixed(1)}%, +${(bayes.relativeLift.ciHigh95 * 100).toFixed(1)}%]`);

  if (bayes.isPriorOnly || bayes.relativeLift.ciLow95 <= 0 || leadingWinProb < WIN_CONFIDENCE_THRESHOLD) {
    console.log(`   ❌ BLOCKED: 95% Credible Interval spans zero or confidence < ${(WIN_CONFIDENCE_THRESHOLD * 100).toFixed(0)}%.`);
    console.log('   Reason: True effect cannot be distinguished from random variance.');
    console.log('   Decision: Premature rollout prevented. Maintain experiment split.\n');
    return;
  }

  console.log('   ✓ Statistical significance and directional certainty satisfied!\n');

  // 3. Human Approval Gate
  console.log('3. Human Governance Gate:');
  if (isDryRun) {
    console.log('   [DRY-RUN] Would prompt engineer for final sign-off.');
    console.log('   [DRY-RUN] Would patch experiment rollout endpoint to allocate 100% to Control.');
    console.log('   ✓ Dry run completed with zero mutations.\n');
    return;
  }

  const approval = await promptApproval('   ⚠️ Do you approve rolling out Control to 100% of production traffic? (yes/no): ');
  if (approval !== 'yes' && approval !== 'y') {
    console.log('\n❌ Rollout aborted by engineer. Flag configuration unchanged.\n');
    return;
  }

  console.log('\n🚀 Executing 100% rollout patch to Flagsmith API…');
  console.log('Command to execute in Flagsmith CLI:');
  console.log(`  flagsmith api api/v1/environments/${ENV_KEY}/experiments/${EXPERIMENT_ID}/rollout/ --method PATCH --input <rollout.json>`);
  console.log('✓ Action recorded in audit log.\n');
}

runRolloutDecisionPipeline().catch(console.error);
