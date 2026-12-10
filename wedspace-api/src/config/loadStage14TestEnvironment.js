/**
 * Dedicated environment loader for Stage 14 live Midtrans Sandbox webhook testing.
 *
 * Guarantees:
 * - Resolves `.env` and `.env.stage14-live-test` via absolute paths (CWD-independent).
 * - Loads base `.env` first, then `.env.stage14-live-test` with `override: true`.
 * - Executes strictly before application modules (`src/index.js`, `src/config/database.js`,
 *   `src/config/midtrans.js`, `src/models/index.js`) are imported.
 * - Enforces fail-safe guards: Sandbox-only Midtrans, dedicated `wedspace_stage14_sandbox_live_test`
 *   database target, and isolated port `3001`.
 * - Never returns or logs secret values, partial secrets, secret lengths, or fingerprints.
 */
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const EXPECTED_STAGE14_DB_NAME = 'wedspace_stage14_sandbox_live_test';
const EXPECTED_STAGE14_PORT = '3001';
const FORBIDDEN_DB_NAMES = Object.freeze(new Set(['wedspace', 'wedspace_e2e_test']));

const API_ROOT_DIR = path.resolve(__dirname, '..', '..');
const BASE_ENV_PATH = path.resolve(API_ROOT_DIR, '.env');
const DEDICATED_ENV_PATH = path.resolve(API_ROOT_DIR, '.env.stage14-live-test');

const ENV_DEPENDENT_MODULE_PATHS = Object.freeze([
  path.resolve(API_ROOT_DIR, 'src', 'index.js'),
  path.resolve(API_ROOT_DIR, 'src', 'config', 'database.js'),
  path.resolve(API_ROOT_DIR, 'src', 'config', 'midtrans.js'),
  path.resolve(API_ROOT_DIR, 'src', 'models', 'index.js'),
]);

function isAnyAppModuleAlreadyCached() {
  return ENV_DEPENDENT_MODULE_PATHS.some((modPath) => {
    try {
      const resolved = require.resolve(modPath);
      return Boolean(require.cache[resolved]);
    } catch {
      return false;
    }
  });
}

function isReadableFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function hasNonEmptyEnv(envObj, key) {
  return typeof envObj[key] === 'string' && envObj[key].trim().length > 0;
}

function loadStage14TestEnvironment({
  baseEnvPath = BASE_ENV_PATH,
  dedicatedEnvPath = DEDICATED_ENV_PATH,
  targetEnv = process.env,
} = {}) {
  const loadedBeforeAppImports = !isAnyAppModuleAlreadyCached();

  const resolvedBasePath = path.resolve(baseEnvPath);
  const resolvedDedicatedPath = path.resolve(dedicatedEnvPath);

  const baseEnvExists = isReadableFile(resolvedBasePath);
  let baseEnvLoaded = false;
  if (baseEnvExists) {
    const baseRes = dotenv.config({
      path: resolvedBasePath,
      processEnv: targetEnv,
      override: false,
      quiet: true,
    });
    if (baseRes.error) {
      throw new Error(`Failed to parse base environment file: ${baseRes.error.message}`);
    }
    baseEnvLoaded = true;
  }

  const dedicatedEnvFound = isReadableFile(resolvedDedicatedPath);
  if (!dedicatedEnvFound) {
    const err = new Error(
      `Dedicated Stage 14 environment file is missing or unreadable: ${resolvedDedicatedPath}`
    );
    err.code = 'STAGE14_ENV_FILE_MISSING';
    throw err;
  }

  const dedicatedRes = dotenv.config({
    path: resolvedDedicatedPath,
    processEnv: targetEnv,
    override: true,
    quiet: true,
  });

  if (dedicatedRes.error) {
    const err = new Error(
      `Failed to parse dedicated Stage 14 environment file: ${dedicatedRes.error.message}`
    );
    err.code = 'STAGE14_ENV_FILE_PARSE_ERROR';
    throw err;
  }

  const parsedDedicatedKeys = dedicatedRes.parsed || {};
  const dedicatedEnvParsed = true;

  const midtransEnvironment = String(targetEnv.MIDTRANS_ENVIRONMENT || '').trim().toLowerCase();
  const serverKeyConfigured = hasNonEmptyEnv(targetEnv, 'MIDTRANS_SERVER_KEY');
  const clientKeyConfigured = hasNonEmptyEnv(targetEnv, 'MIDTRANS_CLIENT_KEY');
  const signatureSecretKeyConfigured = hasNonEmptyEnv(targetEnv, 'MIDTRANS_SIGNATURE_SECRET_KEY');
  const signatureSecretFromDedicatedFile =
    Object.prototype.hasOwnProperty.call(parsedDedicatedKeys, 'MIDTRANS_SIGNATURE_SECRET_KEY') &&
    String(parsedDedicatedKeys.MIDTRANS_SIGNATURE_SECRET_KEY || '').trim().length > 0;
  const enabledPaymentsConfigured = hasNonEmptyEnv(targetEnv, 'MIDTRANS_ENABLED_PAYMENTS');

  const dbName = String(targetEnv.DB_NAME || '').trim();
  const dbNameFromDedicatedFile = Object.prototype.hasOwnProperty.call(parsedDedicatedKeys, 'DB_NAME');
  const dbTargetValidated =
    dbName === EXPECTED_STAGE14_DB_NAME &&
    !FORBIDDEN_DB_NAMES.has(dbName.toLowerCase());

  const port = String(targetEnv.PORT || '').trim();
  const portFromDedicatedFile = Object.prototype.hasOwnProperty.call(parsedDedicatedKeys, 'PORT');
  const portValidated = port === EXPECTED_STAGE14_PORT;

  const blockers = [];
  if (!loadedBeforeAppImports) {
    blockers.push('Environment loader was invoked after application modules were already imported.');
  }
  if (midtransEnvironment !== 'sandbox') {
    blockers.push(`MIDTRANS_ENVIRONMENT must be "sandbox" (received "${midtransEnvironment || 'empty'}").`);
  }
  if (!serverKeyConfigured) {
    blockers.push('MIDTRANS_SERVER_KEY is missing.');
  }
  if (!clientKeyConfigured) {
    blockers.push('MIDTRANS_CLIENT_KEY is missing.');
  }
  if (!signatureSecretKeyConfigured) {
    blockers.push('MIDTRANS_SIGNATURE_SECRET_KEY is missing.');
  }
  if (!signatureSecretFromDedicatedFile) {
    blockers.push('MIDTRANS_SIGNATURE_SECRET_KEY must be defined in .env.stage14-live-test.');
  }
  if (!enabledPaymentsConfigured) {
    blockers.push('MIDTRANS_ENABLED_PAYMENTS is missing.');
  }
  if (!dbTargetValidated) {
    blockers.push(
      `DB_NAME must be "${EXPECTED_STAGE14_DB_NAME}" (current: "${dbName || 'empty'}"; never use "wedspace" or "wedspace_e2e_test").`
    );
  }
  if (!portValidated) {
    blockers.push(
      `PORT must be "${EXPECTED_STAGE14_PORT}" for the isolated Stage 14 backend (current: "${port || 'empty'}").`
    );
  }

  return {
    baseEnvPath: resolvedBasePath,
    dedicatedEnvPath: resolvedDedicatedPath,
    baseEnvLoaded,
    dedicatedEnvFound,
    dedicatedEnvParsed,
    loadedBeforeAppImports,
    midtransEnvironment,
    serverKeyConfigured,
    clientKeyConfigured,
    signatureSecretKeyConfigured,
    signatureSecretFromDedicatedFile,
    enabledPaymentsConfigured,
    dbName,
    dbNameFromDedicatedFile,
    dbTargetValidated,
    port,
    portFromDedicatedFile,
    portValidated,
    eligibleToStart: blockers.length === 0,
    blockers,
  };
}

function formatStage14EnvReport(report, webhookValidatorPassed = null) {
  const lines = [
    `[STAGE14 ENV] Base environment loaded: ${report.baseEnvLoaded}`,
    `[STAGE14 ENV] Dedicated environment file found: ${report.dedicatedEnvFound}`,
    `[STAGE14 ENV] Dedicated environment file parsed: ${report.dedicatedEnvParsed}`,
    `[STAGE14 ENV] Signature Secret Key configured: ${report.signatureSecretKeyConfigured}`,
    `[STAGE14 ENV] Signature Secret Key sourced from dedicated file: ${report.signatureSecretFromDedicatedFile}`,
    `[STAGE14 ENV] Midtrans Server Key configured: ${report.serverKeyConfigured}`,
    `[STAGE14 ENV] Midtrans Client Key configured: ${report.clientKeyConfigured}`,
    `[STAGE14 ENV] Midtrans enabled payments configured: ${report.enabledPaymentsConfigured}`,
    `[STAGE14 ENV] Midtrans environment: ${report.midtransEnvironment || 'unset'}`,
    `[STAGE14 ENV] Database target: ${report.dbName || 'unset'}`,
    `[STAGE14 ENV] Database target validated: ${report.dbTargetValidated}`,
    `[STAGE14 ENV] Backend port: ${report.port || 'unset'}`,
    `[STAGE14 ENV] Backend port validated (${EXPECTED_STAGE14_PORT}): ${report.portValidated}`,
    `[STAGE14 ENV] Environment loaded before application imports: ${report.loadedBeforeAppImports}`,
  ];
  if (typeof webhookValidatorPassed === 'boolean') {
    lines.push(`[STAGE14 ENV] Midtrans webhook config validator passed: ${webhookValidatorPassed}`);
  }
  lines.push(`[STAGE14 ENV] Isolated backend eligible to start: ${report.eligibleToStart}`);
  return lines;
}

module.exports = {
  EXPECTED_STAGE14_DB_NAME,
  EXPECTED_STAGE14_PORT,
  BASE_ENV_PATH,
  DEDICATED_ENV_PATH,
  loadStage14TestEnvironment,
  formatStage14EnvReport,
};
