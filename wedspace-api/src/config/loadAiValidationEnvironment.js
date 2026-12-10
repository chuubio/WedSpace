/**
 * Dedicated environment loader for WedSpace AI Validation & Regression Tests.
 *
 * Guarantees:
 * - Resolves `.env` and `.env.ai-validation-test` via absolute paths (CWD-independent).
 * - Loads base `.env` first (`override: false`), then `.env.ai-validation-test` (`override: true`).
 * - Executes strictly before application modules (`src/index.js`, `src/config/database.js`,
 *   `src/models/index.js`) are imported.
 * - Enforces fail-safe guards: dedicated `wedspace_ai_validation_test` database target ONLY;
 *   explicitly refuses `wedspace`, `wedspace_e2e_test`, and `wedspace_stage14_sandbox_live_test`.
 * - Never falls back silently to `.env` for `DB_NAME`.
 * - Never returns or logs API keys, passwords, or secrets.
 */
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const EXPECTED_AI_VALIDATION_DB_NAME = 'wedspace_ai_validation_test';
const FORBIDDEN_DB_NAMES = Object.freeze(
  new Set([
    'wedspace',
    'wedspace_e2e_test',
    'wedspace_stage14_sandbox_live_test',
  ])
);

const API_ROOT_DIR = path.resolve(__dirname, '..', '..');
const BASE_ENV_PATH = path.resolve(API_ROOT_DIR, '.env');
const DEDICATED_ENV_PATH = path.resolve(API_ROOT_DIR, '.env.ai-validation-test');

const ENV_DEPENDENT_MODULE_PATHS = Object.freeze([
  path.resolve(API_ROOT_DIR, 'src', 'index.js'),
  path.resolve(API_ROOT_DIR, 'src', 'config', 'database.js'),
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

function loadAiValidationEnvironment({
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
      `Dedicated AI validation environment file is missing or unreadable: ${resolvedDedicatedPath}`
    );
    err.code = 'AI_VALIDATION_ENV_FILE_MISSING';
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
      `Failed to parse dedicated AI validation environment file: ${dedicatedRes.error.message}`
    );
    err.code = 'AI_VALIDATION_ENV_FILE_PARSE_ERROR';
    throw err;
  }

  const parsedDedicatedKeys = dedicatedRes.parsed || {};
  const dbName = String(targetEnv.DB_NAME || '').trim();
  const dbNameFromDedicatedFile =
    Object.prototype.hasOwnProperty.call(parsedDedicatedKeys, 'DB_NAME') &&
    String(parsedDedicatedKeys.DB_NAME || '').trim().length > 0;

  const isForbiddenDb = FORBIDDEN_DB_NAMES.has(dbName.toLowerCase());
  const dbTargetValidated =
    dbName === EXPECTED_AI_VALIDATION_DB_NAME &&
    dbNameFromDedicatedFile &&
    !isForbiddenDb;

  const blockers = [];
  if (!loadedBeforeAppImports) {
    blockers.push(
      'AI validation environment loader was invoked AFTER application/Sequelize modules were already imported.'
    );
  }
  if (!dbNameFromDedicatedFile) {
    blockers.push('DB_NAME must be explicitly defined in .env.ai-validation-test (no silent .env fallback).');
  }
  if (isForbiddenDb) {
    blockers.push(`Refusing forbidden database target "${dbName}".`);
  }
  if (dbName !== EXPECTED_AI_VALIDATION_DB_NAME) {
    blockers.push(
      `DB_NAME must be "${EXPECTED_AI_VALIDATION_DB_NAME}" (received "${dbName || 'empty'}").`
    );
  }

  return {
    baseEnvPath: resolvedBasePath,
    dedicatedEnvPath: resolvedDedicatedPath,
    baseEnvLoaded,
    dedicatedEnvFound,
    loadedBeforeAppImports,
    dbName,
    dbNameFromDedicatedFile,
    isForbiddenDb,
    dbTargetValidated,
    eligibleToStart: blockers.length === 0,
    blockers,
  };
}

function requireAiValidationEnvironment(options = {}) {
  const report = loadAiValidationEnvironment(options);
  if (!report.eligibleToStart) {
    const err = new Error(
      `[AI VALIDATION ENV] Refusing to start: ${report.blockers.join(' | ')}`
    );
    err.code = 'AI_VALIDATION_ENV_GUARD_FAILED';
    err.report = report;
    throw err;
  }
  return report;
}

async function assertAiValidationDbActive(sequelize) {
  await sequelize.authenticate();
  const [[row]] = await sequelize.query('SELECT DATABASE() AS db');
  const activeDb = String(row?.db || '').trim();
  if (activeDb !== EXPECTED_AI_VALIDATION_DB_NAME || FORBIDDEN_DB_NAMES.has(activeDb.toLowerCase())) {
    const err = new Error(
      `[AI VALIDATION DB GUARD] Active MySQL database "${activeDb || 'empty'}" does not match "${EXPECTED_AI_VALIDATION_DB_NAME}".`
    );
    err.code = 'AI_VALIDATION_DB_MISMATCH';
    throw err;
  }
  return activeDb;
}

async function assertMigration013Present(sequelize) {
  const [rows] = await sequelize.query(
    "SELECT name FROM sequelize_meta WHERE name = '013_add_stage14_activation_and_reconciliation'"
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    const err = new Error(
      `[AI VALIDATION DB GUARD] Migration 013 is missing in "${EXPECTED_AI_VALIDATION_DB_NAME}". Run migrateAiValidationTest.js first.`
    );
    err.code = 'AI_VALIDATION_MIGRATION_013_MISSING';
    throw err;
  }
  return true;
}

module.exports = {
  EXPECTED_AI_VALIDATION_DB_NAME,
  FORBIDDEN_DB_NAMES,
  BASE_ENV_PATH,
  DEDICATED_ENV_PATH,
  loadAiValidationEnvironment,
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
  assertMigration013Present,
};
