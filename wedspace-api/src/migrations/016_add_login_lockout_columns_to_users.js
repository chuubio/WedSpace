/**
 * Migration 016: Menambahkan kolom pelacakan kegagalan login persisten (`failed_login_attempts`)
 * dan penguncian sementara (`locked_until`) pada tabel `users` (Stage 15B — HIGH-01).
 *
 * Aman dan reversibel:
 * - Mempertahankan seluruh baris `users` yang sudah ada.
 * - Default aman: `failed_login_attempts = 0`, `locked_until = NULL`.
 * - Jangan jalankan ke database utama tanpa persetujuan dan backup; uji di skema terisolasi terlebih dahulu.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('users');

    if (!table.failed_login_attempts) {
      await queryInterface.addColumn('users', 'failed_login_attempts', {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      });
    }

    if (!table.locked_until) {
      await queryInterface.addColumn('users', 'locked_until', {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: null,
      });
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('users');

    if (table.locked_until) {
      await queryInterface.removeColumn('users', 'locked_until');
    }

    if (table.failed_login_attempts) {
      await queryInterface.removeColumn('users', 'failed_login_attempts');
    }
  },
};
