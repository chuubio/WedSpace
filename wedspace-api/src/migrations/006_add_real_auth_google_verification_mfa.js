/**
 * Migration 006: Menambahkan dukungan pendaftaran publik, Google OAuth,
 * verifikasi email opsional, status akun aktif, token_version (revokasi sesi),
 * serta MFA TOTP untuk Admin.
 *
 * Aman untuk data lama: seluruh kolom baru bersifat nullable atau memiliki
 * nilai default yang mempertahankan akun WO/Admin lama tetap berfungsi penuh.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableInfo = await queryInterface.describeTable('users');

    // Izinkan password NULL untuk akun Google-only
    await queryInterface.changeColumn('users', 'password', {
      type: Sequelize.STRING,
      allowNull: true,
    });

    if (!tableInfo.auth_provider) {
      await queryInterface.addColumn('users', 'auth_provider', {
        type: Sequelize.ENUM('local', 'google', 'hybrid'),
        allowNull: false,
        defaultValue: 'local',
      });
    }

    if (!tableInfo.google_sub) {
      await queryInterface.addColumn('users', 'google_sub', {
        type: Sequelize.STRING(128),
        allowNull: true,
        unique: true,
      });
    }

    if (!tableInfo.is_active) {
      await queryInterface.addColumn('users', 'is_active', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      });
    }

    if (!tableInfo.email_verified_at) {
      await queryInterface.addColumn('users', 'email_verified_at', {
        type: Sequelize.DATE,
        allowNull: true,
      });
    }

    if (!tableInfo.mfa_enabled) {
      await queryInterface.addColumn('users', 'mfa_enabled', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      });
    }

    if (!tableInfo.mfa_secret_encrypted) {
      await queryInterface.addColumn('users', 'mfa_secret_encrypted', {
        type: Sequelize.TEXT,
        allowNull: true,
      });
    }

    if (!tableInfo.mfa_recovery_codes) {
      await queryInterface.addColumn('users', 'mfa_recovery_codes', {
        type: Sequelize.JSON,
        allowNull: true,
      });
    }

    if (!tableInfo.token_version) {
      await queryInterface.addColumn('users', 'token_version', {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      });
    }

    // Tabel token verifikasi email (disimpan dalam bentuk SHA-256 hash, single-use, ber-expired)
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));
    if (!tableNames.includes('email_verification_tokens')) {
      await queryInterface.createTable('email_verification_tokens', {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
        },
        user_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'users', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        token_hash: {
          type: Sequelize.STRING(64),
          allowNull: false,
          unique: true,
        },
        expires_at: {
          type: Sequelize.DATE,
          allowNull: false,
        },
        used_at: {
          type: Sequelize.DATE,
          allowNull: true,
        },
        created_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
        },
        updated_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
        },
      });
    } else {
      const tokenTableInfo = await queryInterface.describeTable('email_verification_tokens');
      if (!tokenTableInfo.user_id) {
        await queryInterface.addColumn('email_verification_tokens', 'user_id', {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'users', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        });
      }
    }
  },

  async down(queryInterface) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));
    if (tableNames.includes('email_verification_tokens')) {
      await queryInterface.dropTable('email_verification_tokens');
    }

    const tableInfo = await queryInterface.describeTable('users');
    for (const col of [
      'token_version',
      'mfa_recovery_codes',
      'mfa_secret_encrypted',
      'mfa_enabled',
      'email_verified_at',
      'is_active',
      'google_sub',
      'auth_provider',
    ]) {
      if (tableInfo[col]) {
        await queryInterface.removeColumn('users', col);
      }
    }
  },
};
