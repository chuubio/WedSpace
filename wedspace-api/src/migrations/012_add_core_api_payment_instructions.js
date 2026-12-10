/**
 * Migration 012: Menambahkan kolom instruksi pembayaran Midtrans Core API
 * pada tabel `payment_transactions` agar QRIS, Virtual Account, E-Wallet, Retail,
 * dan status provider dapat dipulihkan dengan aman setelah reload halaman.
 *
 * Keamanan:
 * - Tidak menyimpan Server Key, CVV, nomor kartu lengkap, maupun raw response tanpa filter.
 * - Kompatibel penuh dengan baris transaksi Stage 13 sebelumnya (seluruh kolom baru nullable).
 */

const NEW_COLUMNS = [
  { name: 'payment_method', def: (Sequelize) => ({ type: Sequelize.STRING(32), allowNull: true, defaultValue: null }) },
  { name: 'provider_payment_type', def: (Sequelize) => ({ type: Sequelize.STRING(32), allowNull: true, defaultValue: null }) },
  { name: 'provider_status', def: (Sequelize) => ({ type: Sequelize.STRING(32), allowNull: true, defaultValue: null }) },
  { name: 'payment_instruction_type', def: (Sequelize) => ({ type: Sequelize.STRING(32), allowNull: true, defaultValue: null }) },
  { name: 'qr_code_url', def: (Sequelize) => ({ type: Sequelize.STRING(512), allowNull: true, defaultValue: null }) },
  { name: 'qr_code_data', def: (Sequelize) => ({ type: Sequelize.TEXT, allowNull: true, defaultValue: null }) },
  { name: 'virtual_account_number', def: (Sequelize) => ({ type: Sequelize.STRING(64), allowNull: true, defaultValue: null }) },
  { name: 'virtual_account_bank', def: (Sequelize) => ({ type: Sequelize.STRING(32), allowNull: true, defaultValue: null }) },
  { name: 'payment_code', def: (Sequelize) => ({ type: Sequelize.STRING(64), allowNull: true, defaultValue: null }) },
  { name: 'payment_url', def: (Sequelize) => ({ type: Sequelize.STRING(512), allowNull: true, defaultValue: null }) },
  { name: 'payment_expired_at', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
  { name: 'provider_response_received_at', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const desc = await queryInterface.describeTable('payment_transactions');
    for (const col of NEW_COLUMNS) {
      if (!desc[col.name]) {
        await queryInterface.addColumn('payment_transactions', col.name, col.def(Sequelize));
      }
    }
  },

  async down(queryInterface) {
    const desc = await queryInterface.describeTable('payment_transactions');
    for (const col of [...NEW_COLUMNS].reverse()) {
      if (desc[col.name]) {
        await queryInterface.removeColumn('payment_transactions', col.name);
      }
    }
  },
};
