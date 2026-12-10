/**
 * Migration 008: Menambahkan kolom `mfa_last_used_step` (BIGINT, nullable) pada tabel `users`
 * untuk mencegah TOTP replay attack di dalam jendela toleransi 90 detik.
 *
 * Non-destruktif: tidak mereset MFA Admin, tidak mengubah secret MFA maupun recovery codes yang ada.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableInfo = await queryInterface.describeTable('users');
    if (!tableInfo.mfa_last_used_step) {
      await queryInterface.addColumn('users', 'mfa_last_used_step', {
        type: Sequelize.BIGINT,
        allowNull: true,
        defaultValue: null,
      });
    }
  },

  async down(queryInterface) {
    const tableInfo = await queryInterface.describeTable('users');
    if (tableInfo.mfa_last_used_step) {
      await queryInterface.removeColumn('users', 'mfa_last_used_step');
    }
  },
};
