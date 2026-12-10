/**
 * Pemeriksaan status database lokal WedSpace (aman, tanpa mencetak password).
 * Digunakan oleh task VS Code "WedSpace: Database Status Check".
 */
const { execSync } = require('child_process');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { sequelize } = require('../models');

(async () => {
  console.log('=== WedSpace Database Status Check ===');
  console.log(`Target: ${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || 3306} / ${process.env.DB_NAME || 'wedspace'} (user: ${process.env.DB_USER || '-'})`);

  if (process.platform === 'win32') {
    try {
      const svcOut = execSync(
        'powershell -NoProfile -Command "Get-Service -Name MySQL84 -ErrorAction SilentlyContinue | Select-Object Name, Status, StartType | Format-Table -AutoSize"',
        { encoding: 'utf8' }
      ).trim();
      console.log('\nWindows Service (MySQL84):');
      console.log(svcOut || '  Service MySQL84 not found.');
    } catch {
      console.log('\nWindows Service: unable to query MySQL84.');
    }
  }

  try {
    await sequelize.authenticate();
    const [[info]] = await sequelize.query(
      'SELECT VERSION() AS version, DATABASE() AS db_name, @@port AS port, @@bind_address AS bind_address'
    );
    const [[tables]] = await sequelize.query(
      'SELECT COUNT(*) AS table_count FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()'
    );
    const [[migrations]] = await sequelize.query('SELECT COUNT(*) AS migration_count FROM sequelize_meta');
    console.log('\nConnection: OK');
    console.log(`  Engine       : MySQL ${info.version}`);
    console.log(`  Database     : ${info.db_name} (${tables.table_count} tables, ${migrations.migration_count} migrations)`);
    console.log(`  Port / Bind  : ${info.port} / ${info.bind_address}`);
  } catch (err) {
    console.error('\nConnection: FAILED');
    console.error(' ', err.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close().catch(() => {});
  }
})();
