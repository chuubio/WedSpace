/**
 * Dedicated database provisioning & migration script for `wedspace_ai_validation_test`.
 *
 * Guarantees:
 * - Loads `.env` + `.env.ai-validation-test` via `requireAiValidationEnvironment()` BEFORE
 *   importing any Sequelize or migration module.
 * - Creates `wedspace_ai_validation_test` ONLY if it does not already exist, using
 *   utf8mb4 / utf8mb4_0900_ai_ci to match `wedspace`.
 * - Never executes DROP DATABASE, TRUNCATE, reset, force:true, or alter:true.
 * - Initializes base tables via safe `sequelize.sync()` ONLY when the isolated database
 *   has 0 tables, then runs the unmodified `src/migrations/run-migration.js --up` runner
 *   so migrations 001-013 are executed and recorded in `sequelize_meta`.
 */
const mysql = require('mysql2/promise');
const {
  EXPECTED_AI_VALIDATION_DB_NAME,
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
} = require('../config/loadAiValidationEnvironment');

requireAiValidationEnvironment();

async function ensureDatabaseExists() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
  });
  try {
    const [existing] = await conn.query(
      'SELECT SCHEMA_NAME, DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
      [EXPECTED_AI_VALIDATION_DB_NAME]
    );
    if (existing.length > 0) {
      console.log(
        `[AI VALIDATION MIGRATE] Database "${EXPECTED_AI_VALIDATION_DB_NAME}" already exists ` +
          `(charset=${existing[0].DEFAULT_CHARACTER_SET_NAME}, collation=${existing[0].DEFAULT_COLLATION_NAME}).`
      );
      return false;
    }

    await conn.query(
      `CREATE DATABASE \`${EXPECTED_AI_VALIDATION_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
    );
    console.log(
      `[AI VALIDATION MIGRATE] Created isolated database "${EXPECTED_AI_VALIDATION_DB_NAME}" (utf8mb4 / utf8mb4_0900_ai_ci).`
    );
    return true;
  } finally {
    await conn.end();
  }
}

async function main() {
  await ensureDatabaseExists();

  const { sequelize } = require('../models');
  const activeDb = await assertAiValidationDbActive(sequelize);
  console.log(`[AI VALIDATION MIGRATE] Connected and verified active database: ${activeDb}`);

  const [tables] = await sequelize.query('SHOW TABLES');
  if (tables.length === 0) {
    console.log(
      `[AI VALIDATION MIGRATE] Empty isolated database "${activeDb}" detected; bootstrapping base tables via safe sequelize.sync()...`
    );
    await sequelize.sync();
  }

  console.log(
    `[AI VALIDATION MIGRATE] Running existing migration runner (UP) on "${activeDb}"...`
  );
  if (!process.argv.includes('--up')) {
    process.argv.push('--up');
  }
  require('../migrations/run-migration');
}

main().catch((err) => {
  console.error('[AI VALIDATION MIGRATE] Fatal error:', err.message);
  process.exit(1);
});
