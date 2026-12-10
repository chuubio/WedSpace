/**
 * Dedicated migration entry point for the isolated Stage 14 live Sandbox test database.
 *
 * Guarantees:
 * - Loads `.env` + `.env.stage14-live-test` via `loadStage14TestEnvironment()` BEFORE
 *   importing any Sequelize or migration module.
 * - Refuses to execute unless `DB_NAME === 'wedspace_stage14_sandbox_live_test'`.
 * - Verifies `SELECT DATABASE()` at runtime before touching schema.
 * - Initializes base model tables (via safe `sequelize.sync()`, never `force`/`alter`)
 *   ONLY if the isolated test database is brand-new (empty), then invokes the existing
 *   unmodified `src/migrations/run-migration.js --up` runner so migrations 001–013
 *   are executed and recorded cleanly in `sequelize_meta`.
 */
const {
  EXPECTED_STAGE14_DB_NAME,
  loadStage14TestEnvironment,
} = require('../config/loadStage14TestEnvironment');

const report = loadStage14TestEnvironment();

if (!report.dbTargetValidated || report.dbName !== EXPECTED_STAGE14_DB_NAME) {
  console.error(
    `[STAGE14 MIGRATE] Aborted: DB_NAME must be "${EXPECTED_STAGE14_DB_NAME}" (got "${report.dbName || 'unset'}").`
  );
  process.exit(1);
}

async function main() {
  const { sequelize } = require('../models');
  await sequelize.authenticate();
  const [[row]] = await sequelize.query('SELECT DATABASE() AS db');
  if (!row || row.db !== EXPECTED_STAGE14_DB_NAME) {
    console.error(
      `[STAGE14 MIGRATE] Aborted: active MySQL database "${row?.db}" does not match "${EXPECTED_STAGE14_DB_NAME}".`
    );
    await sequelize.close();
    process.exit(1);
  }

  const [tables] = await sequelize.query('SHOW TABLES');
  if (tables.length === 0) {
    console.log(
      `[STAGE14 MIGRATE] Empty isolated database "${EXPECTED_STAGE14_DB_NAME}" detected; bootstrapping base tables via sequelize.sync()...`
    );
    await sequelize.sync();
  }

  console.log(
    `[STAGE14 MIGRATE] Executing existing migration runner (UP) on "${EXPECTED_STAGE14_DB_NAME}"...`
  );
  if (!process.argv.includes('--up')) {
    process.argv.push('--up');
  }
  require('../migrations/run-migration');
}

main().catch((err) => {
  console.error('[STAGE14 MIGRATE] Fatal error:', err.message);
  process.exit(1);
});
