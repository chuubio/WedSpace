/**
 * Migration 013 (Stage 14): Menambahkan kolom idempotensi aktivasi Premium & rekonsiliasi reversal
 * pada `subscription_orders` serta kolom `settlement_time` & `last_notification_at` pada `payment_transactions`.
 *
 * Keamanan & kompatibilitas:
 * - Seluruh kolom bersifat additive (nullable), tidak mengubah/menghapus data lama.
 * - Mendukung proteksi aktivasi ganda (entitlement_applied_at) dan rekonsiliasi reversal (entitlement_reversed_at).
 */

const ORDER_COLUMNS = [
  { name: 'entitlement_applied_at', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
  { name: 'entitlement_period_start', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
  { name: 'entitlement_period_end', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
  { name: 'entitlement_reversed_at', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
  { name: 'entitlement_reversal_reason', def: (Sequelize) => ({ type: Sequelize.STRING(120), allowNull: true, defaultValue: null }) },
];

const PAYMENT_COLUMNS = [
  { name: 'settlement_time', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
  { name: 'last_notification_at', def: (Sequelize) => ({ type: Sequelize.DATE, allowNull: true, defaultValue: null }) },
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const orderDesc = await queryInterface.describeTable('subscription_orders');
    for (const col of ORDER_COLUMNS) {
      if (!orderDesc[col.name]) {
        await queryInterface.addColumn('subscription_orders', col.name, col.def(Sequelize));
      }
    }

    const txDesc = await queryInterface.describeTable('payment_transactions');
    for (const col of PAYMENT_COLUMNS) {
      if (!txDesc[col.name]) {
        await queryInterface.addColumn('payment_transactions', col.name, col.def(Sequelize));
      }
    }
  },

  async down(queryInterface) {
    const txDesc = await queryInterface.describeTable('payment_transactions');
    for (const col of [...PAYMENT_COLUMNS].reverse()) {
      if (txDesc[col.name]) {
        await queryInterface.removeColumn('payment_transactions', col.name);
      }
    }

    const orderDesc = await queryInterface.describeTable('subscription_orders');
    for (const col of [...ORDER_COLUMNS].reverse()) {
      if (orderDesc[col.name]) {
        await queryInterface.removeColumn('subscription_orders', col.name);
      }
    }
  },
};
