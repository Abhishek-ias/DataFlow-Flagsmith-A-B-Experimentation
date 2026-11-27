require('dotenv').config();
const { Flagsmith } = require('@flagsmith/nodejs');
const crypto = require('crypto');
const { calculateSRM } = require('./srm-check');

const ENV_KEY = process.env.FLAGSMITH_ENVIRONMENT_KEY;
const TOTAL_USERS = 300;

// Plausible e-commerce/SaaS benchmarks:
const CONTROL_BASELINE_CTR = 0.105; // 10.5%
const VARIANT_CHALLENGER_CTR = 0.142; // 14.2% (+35% relative lift)

async function simulateRealisticTraffic() {
  console.log('====================================================');
  console.log('🧪 REALISTIC TELEMETRY SIMULATION PIPELINE');
  console.log(`   Simulating: ${TOTAL_USERS} unique visitors`);
  console.log(`   Baseline CTR:   ${(CONTROL_BASELINE_CTR * 100).toFixed(1)}%`);
  console.log(`   Challenger CTR: ${(VARIANT_CHALLENGER_CTR * 100).toFixed(1)}%`);
  console.log('====================================================\n');

  const flagsmith = new Flagsmith({
    environmentKey: ENV_KEY,
    enableEvents: true,
  });

  const stats = {
    control: { exposures: 0, clicks: 0 },
    variant_b: { exposures: 0, clicks: 0 },
  };

  for (let i = 0; i < TOTAL_USERS; i++) {
    // Explicitly prefix simulated identities to segregate from genuine traffic
    const simId = `sim_${crypto.randomUUID().slice(0, 10)}`;

    const flag = await flagsmith.getExperimentFlag('button_copy_test', simId);
    const variant = flag?.value ?? 'control';
    const isControl = variant !== 'Start Free Trial';
    const key = isControl ? 'control' : 'variant_b';

    stats[key].exposures++;

    // Ground-truth conversion probability
    const prob = isControl ? CONTROL_BASELINE_CTR : VARIANT_CHALLENGER_CTR;
    if (Math.random() < prob) {
      await flagsmith.trackEvent('button_click', {
        identifier: simId,
        traits: { is_simulated: true, generated_at: new Date().toISOString() },
      });
      stats[key].clicks++;
    }
  }

  console.log('📡 Flushing telemetry buffer to Flagsmith warehouse…');
  await flagsmith.close();
  console.log('✓ Flush complete.\n');

  console.log('📊 SIMULATION RESULTS:');
  const cRate = ((stats.control.clicks / stats.control.exposures) * 100).toFixed(2);
  const bRate = ((stats.variant_b.clicks / stats.variant_b.exposures) * 100).toFixed(2);
  console.log(`  • Control:   ${stats.control.exposures} exposures, ${stats.control.clicks} clicks (${cRate}% CTR)`);
  console.log(`  • Variant B: ${stats.variant_b.exposures} exposures, ${stats.variant_b.clicks} clicks (${bRate}% CTR)`);

  console.log('\n🔍 SAMPLE RATIO MISMATCH CHECK:');
  const srm = calculateSRM(stats.control.exposures, stats.variant_b.exposures, 0.50);
  console.log(`  • Chi-Square: ${srm.chiSquare}`);
  console.log(`  • p-value:    ${srm.pValue}`);
  console.log(`  • Status:     ${srm.srmDetected ? '🚨 SRM WARNING' : '✅ SRM Passed (Sample ratio valid)'}\n`);

  console.log('💡 Note: Next, refresh dashboard results via CLI:');
  console.log(`  flagsmith api api/v1/environments/${ENV_KEY}/experiments/1457/results/refresh/ --method POST`);
}

simulateRealisticTraffic().catch(console.error);
