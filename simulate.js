require('dotenv').config();
const { Flagsmith } = require('@flagsmith/nodejs');

const ENV_KEY       = process.env.FLAGSMITH_ENVIRONMENT_KEY;
const EXPERIMENT_ID = 1457;
const TOTAL_USERS   = 200;
const CONVERT_RATE  = 0.6; // 60% of users click the button

async function main() {
  const flagsmith = new Flagsmith({
    environmentKey: ENV_KEY,
    enableEvents: true,
  });

  const counts = {};

  for (let i = 0; i < TOTAL_USERS; i++) {
    const userId = `sim-user-${i.toString().padStart(4, '0')}`;

    // Exposure — recorded automatically by getExperimentFlag
    const result = await flagsmith.getExperimentFlag('button_copy_test', userId);
    const variant = result?.value ?? 'control';
    counts[variant] = (counts[variant] ?? 0) + 1;

    // Conversion (~60% chance) — same identifier as exposure
    if (Math.random() < CONVERT_RATE) {
      await flagsmith.trackEvent('button_click', { identifier: userId });
    }
  }

  console.log(`\n📊 Exposures: ${JSON.stringify(counts)}`);

  // Flush all buffered events before exit
  await flagsmith.close();
  console.log(`🚀 All events flushed`);

  // Results refresh and read require your user auth token — run via CLI:
  console.log('\n📋 Next: run these two commands in your terminal to refresh and read results:');
  console.log(`  flagsmith api api/v1/environments/${ENV_KEY}/experiments/${EXPERIMENT_ID}/results/refresh/ --method POST`);
  console.log(`  flagsmith api api/v1/environments/${ENV_KEY}/experiments/${EXPERIMENT_ID}/results/`);
  console.log(
    `\n🔗 Dashboard: https://app.flagsmith.com/project/56827/environment/${ENV_KEY}/experiments/${EXPERIMENT_ID}`
  );
}

main().catch(console.error);
