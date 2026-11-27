require('dotenv').config();
const { Flagsmith } = require('@flagsmith/nodejs');

async function main() {
  // ── Init SDK with events enabled ────────────────────────────────────────
  const flagsmith = new Flagsmith({
    environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY,
    enableEvents: true,
  });

  const userId = 'user-demo-001';

  // ── Get experiment flag (records exposure automatically) ─────────────────
  const result = await flagsmith.getExperimentFlag('button_copy_test', userId);

  // Render based on variant value
  const variant = result?.value ?? 'control';
  const btnText = variant === 'control' ? 'Get Started' : 'Start Free Trial';

  console.log(`\n👤 User: ${userId}`);
  console.log(`🔀 Variant : ${variant}`);
  console.log(`🖱  Button  : "${btnText}"`);
  console.log(`📡 In experiment: ${result?.experiment?.inExperiment ?? false}`);

  // ── Conversion: user clicks the button ──────────────────────────────────
  await flagsmith.trackEvent('button_click', { identifier: userId });
  console.log(`✅ Conversion event "button_click" sent`);

  // ── Flush buffered events before exit ───────────────────────────────────
  await flagsmith.close();
  console.log(`🚀 Events flushed`);
}

main().catch(console.error);
