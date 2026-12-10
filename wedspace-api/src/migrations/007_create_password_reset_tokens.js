/**
 * Migration 007: Membuat tabel `password_reset_tokens` untuk fitur Lupa Password
 * yang aman (token disimpan sebagai hash SHA-256, berlaku maksimal 15 menit, sekali pakai).
 *
 * Non-destruktif: tidak mengubah atau menghapus data pengguna maupun akun Admin.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));

    if (!tableNames.includes('password_reset_tokens')) {
      await queryInterface.createTable('password_reset_tokens', {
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

      await queryInterface.addIndex('password_reset_tokens', ['user_id', 'used_at'], {
        name: 'idx_password_reset_tokens_user_used',
      });
      await queryInterface.addIndex('password_reset_tokens', ['expires_at'], {
        name: 'idx_password_reset_tokens_expires',
      });
    }
  },

  async down(queryInterface) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));
    if (tableNames.includes('password_reset_tokens')) {
      await queryInterface.dropTable('password_reset_tokens');
    }
  },
};
