/**
 * Stage 15B Isolated Database Integration Test Suite (HIGH-01, HIGH-02, HIGH-03, HIGH-06, HIGH-07).
 *
 * SAFETY GUARD:
 * - Strictly requires `.env.ai-validation-test` targeting `wedspace_ai_validation_test`.
 * - Explicitly refuses `wedspace`, `wedspace_e2e_test`, and `wedspace_stage14_sandbox_live_test`.
 * - Never mutates the main `wedspace` database.
 *
 * Prerequisite:
 * - DBA must provision `wedspace_ai_validation_test` and grant privileges to a dedicated test user.
 * - Apply migrations including `016_add_login_lockout_columns_to_users` to `wedspace_ai_validation_test` ONLY.
 */
const {
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
} = require('../config/loadAiValidationEnvironment');

async function main() {
  // 1. Fail-closed BEFORE importing Sequelize or any models
  const envReport = requireAiValidationEnvironment();
  console.log(`[STAGE15B ISOLATED DB] Environment validated for DB: ${envReport.dbName}`);

  const { sequelize, User, AiAssetGenerationJob, SubscriptionOrder, PaymentTransaction } = require('../models');
  const activeDb = await assertAiValidationDbActive(sequelize);
  console.log(`[STAGE15B ISOLATED DB] Active MySQL DB confirmed: ${activeDb}`);

  // 2. Verify Migration 016 columns exist on isolated DB
  const queryInterface = sequelize.getQueryInterface();
  const userCols = await queryInterface.describeTable('users');
  if (!userCols.failed_login_attempts || !userCols.locked_until) {
    throw new Error(
      'Migration 016 columns (failed_login_attempts, locked_until) are missing in wedspace_ai_validation_test.'
    );
  }

  console.log('[STAGE15B ISOLATED DB] Prerequisites verified. Ready to execute isolated DB cases for HIGH-01/02/03/06/07.');
  await sequelize.close();
}

main().catch((err) => {
  console.error(`[STAGE15B ISOLATED DB BLOCKED] ${err.code || 'ERROR'}: ${err.message}`);
  process.exit(1);
});
