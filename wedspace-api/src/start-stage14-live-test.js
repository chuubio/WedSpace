/**
 * Dedicated bootstrap entry point for the isolated Stage 14 live Sandbox test backend.
 *
 * Loads `.env` and `.env.stage14-live-test` (with override) BEFORE requiring `./index`,
 * validates Midtrans Sandbox & isolated database/port guards, and refuses to start if
 * any fail-safe guard is not satisfied.
 */
const {
  loadStage14TestEnvironment,
  formatStage14EnvReport,
} = require('./config/loadStage14TestEnvironment');

let report;
try {
  report = loadStage14TestEnvironment();
} catch (err) {
  console.error(`[STAGE14 ENV] Startup aborted: ${err.message}`);
  process.exit(1);
}

// Import Midtrans config module only AFTER dedicated environment loading completes
const { requireMidtransWebhookConfig } = require('./config/midtrans');

let webhookValidatorPassed = false;
let webhookValidatorError = null;
try {
  requireMidtransWebhookConfig(process.env);
  webhookValidatorPassed = true;
} catch (err) {
  webhookValidatorError = `${err.code || 'MIDTRANS_CONFIG_ERROR'}: ${err.message}`;
}

for (const line of formatStage14EnvReport(report, webhookValidatorPassed)) {
  console.log(line);
}

if (!report.eligibleToStart || !webhookValidatorPassed) {
  console.error('[STAGE14 ENV] Refusing to start isolated backend because preflight guards failed:');
  for (const reason of report.blockers) {
    console.error(`  - ${reason}`);
  }
  if (webhookValidatorError) {
    console.error(`  - ${webhookValidatorError}`);
  }
  process.exit(1);
}

// Safe to import and boot the regular Express application with isolated process.env
require('./index');
