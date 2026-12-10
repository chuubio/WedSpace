require('dotenv').config();
const { Sequelize } = require('sequelize');
const sequelize = require('../config/database');
const migration000 = require('./000_create_base_tables');
const migration001 = require('./001_add_owner_and_visibility_to_decorations');
const migration002 = require('./002_add_harga_satuan_snapshot_to_design_items');
const migration003 = require('./003_create_model_3d_library_and_update_decorations');
const migration004 = require('./004_add_workspace_structures_and_notes');
const migration005 = require('./005_add_workspace_3d_scene_elements');
const migration006 = require('./006_add_real_auth_google_verification_mfa');
const migration007 = require('./007_create_password_reset_tokens');
const migration008 = require('./008_add_mfa_last_used_step_to_users');
const migration009 = require('./009_add_billing_cycle_and_subscription_indexes');
const migration010 = require('./010_create_subscription_orders');
const migration011 = require('./011_create_payment_transactions');
const migration012 = require('./012_add_core_api_payment_instructions');
const migration013 = require('./013_add_stage14_activation_and_reconciliation');
const migration014 = require('./014_create_ai_asset_generation_jobs');
const migration015 = require('./015_add_admin_decoration_authorship_and_subscription_audit');
const migration016 = require('./016_add_login_lockout_columns_to_users');

const migrations = [
  { name: '000_create_base_tables', module: migration000 },
  { name: '001_add_owner_and_visibility_to_decorations', module: migration001 },
  { name: '002_add_harga_satuan_snapshot_to_design_items', module: migration002 },
  { name: '003_create_model_3d_library_and_update_decorations', module: migration003 },
  { name: '004_add_workspace_structures_and_notes', module: migration004 },
  { name: '005_add_workspace_3d_scene_elements', module: migration005 },
  { name: '006_add_real_auth_google_verification_mfa', module: migration006 },
  { name: '007_create_password_reset_tokens', module: migration007 },
  { name: '008_add_mfa_last_used_step_to_users', module: migration008 },
  { name: '009_add_billing_cycle_and_subscription_indexes', module: migration009 },
  { name: '010_create_subscription_orders', module: migration010 },
  { name: '011_create_payment_transactions', module: migration011 },
  { name: '012_add_core_api_payment_instructions', module: migration012 },
  { name: '013_add_stage14_activation_and_reconciliation', module: migration013 },
  { name: '014_create_ai_asset_generation_jobs', module: migration014 },
  { name: '015_add_admin_decoration_authorship_and_subscription_audit', module: migration015 },
  { name: '016_add_login_lockout_columns_to_users', module: migration016 },
];

async function ensureMetaTable() {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS sequelize_meta (
      name VARCHAR(255) NOT NULL PRIMARY KEY,
      executed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;
  `);
}

async function run() {
  const isDown = process.argv.includes('--down') || process.argv.includes('down');
  const untilArg = process.argv.find((a) => a.startsWith('--until='));
  const untilPrefix = untilArg ? untilArg.slice('--until='.length).trim() : null;
  const queryInterface = sequelize.getQueryInterface();

  try {
    await sequelize.authenticate();
    await ensureMetaTable();

    const [rows] = await sequelize.query('SELECT name FROM sequelize_meta ORDER BY executed_at ASC');
    const executed = rows.map((r) => r.name);

    if (isDown) {
      console.log('--- Running Migration Rollback (DOWN) ---');
      const toRollback = [...migrations].reverse().filter((m) => executed.includes(m.name));
      if (toRollback.length === 0) {
        console.log('Tidak ada migration yang perlu di-rollback.');
        return;
      }
      for (const m of toRollback) {
        console.log(`Rollback migration: ${m.name}`);
        await m.module.down(queryInterface, Sequelize);
        await sequelize.query('DELETE FROM sequelize_meta WHERE name = ?', { replacements: [m.name] });
        console.log(`Rollback ${m.name} berhasil.`);
      }
    } else {
      console.log('--- Running Migration (UP) ---');
      let targetMigrations = migrations;
      if (untilPrefix) {
        const stopIdx = migrations.findIndex((m) => m.name === untilPrefix || m.name.startsWith(`${untilPrefix}_`));
        if (stopIdx === -1) {
          throw new Error(`Target --until=${untilPrefix} tidak ditemukan pada daftar migrasi.`);
        }
        targetMigrations = migrations.slice(0, stopIdx + 1);
        console.log(`Membatasi migrasi hingga: ${targetMigrations[stopIdx].name}`);
      }
      const pending = targetMigrations.filter((m) => !executed.includes(m.name));
      if (pending.length === 0) {
        console.log('Semua migration sudah dijalankan.');
        return;
      }
      for (const m of pending) {
        console.log(`Menjalankan migration: ${m.name}`);
        await m.module.up(queryInterface, Sequelize);
        await sequelize.query('INSERT INTO sequelize_meta (name, executed_at) VALUES (?, NOW())', {
          replacements: [m.name],
        });
        console.log(`Migration ${m.name} berhasil.`);
      }
    }
  } catch (err) {
    console.error('Migration error:', err);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

run();
