/**
 * Safe runtime verification utility for Stage 14 dedicated environment loading.
 *
 * Uses the exact same loader (`loadStage14TestEnvironment`) as `src/start-stage14-live-test.js`.
 * Never prints secret values, partial secrets, secret lengths, or derived fingerprints.
 * Never opens a database connection or starts an HTTP server.
 */
const {
  loadStage14TestEnvironment,
  formatStage14EnvReport,
} = require('../config/loadStage14TestEnvironment');

let report;
try {
  report = loadStage14TestEnvironment();
} catch (err) {
  console.error(`[STAGE14 ENV] Verification failed: ${err.message}`);
  process.exit(1);
}

// Import Midtrans config AFTER environment loading to confirm runtime consumption
const { inspectMidtransConfig, requireMidtransWebhookConfig } = require('../config/midtrans');

const inspected = inspectMidtransConfig(process.env);
let webhookValidatorPassed = false;
let webhookValidatorCode = null;
try {
  requireMidtransWebhookConfig(process.env);
  webhookValidatorPassed = true;
} catch (err) {
  webhookValidatorCode = err.code || 'MIDTRANS_CONFIG_ERROR';
}

for (const line of formatStage14EnvReport(report, webhookValidatorPassed)) {
  console.log(line);
}
console.log(`[STAGE14 ENV] Midtrans Core/Snap config ready: ${Boolean(inspected.ready)}`);

if (webhookValidatorCode) {
  console.log(`[STAGE14 ENV] Midtrans webhook validator error code: ${webhookValidatorCode}`);
}

if (report.blockers.length > 0) {
  console.log('[STAGE14 ENV] Remaining requirements before starting isolated backend:');
  for (const b of report.blockers) {
    console.log(`  - ${b}`);
  }
}

const runtimeCoreVerified =
  report.dedicatedEnvFound &&
  report.dedicatedEnvParsed &&
  report.signatureSecretKeyConfigured &&
  report.signatureSecretFromDedicatedFile &&
  report.midtransEnvironment === 'sandbox' &&
  report.loadedBeforeAppImports &&
  webhookValidatorPassed;

if (!runtimeCoreVerified) {
  process.exit(1);
}
