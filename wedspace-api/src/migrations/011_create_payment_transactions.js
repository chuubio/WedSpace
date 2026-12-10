/**
 * Migration 011 (Stage 13): Membuat tabel `payment_transactions` untuk mencatat
 * percobaan sesi pembayaran Midtrans Snap Sandbox yang terhubung ke `subscription_orders`.
 *
 * Keamanan & Integritas Data:
 * - `subscription_order_id` FK ke `subscription_orders.id` dengan ON DELETE RESTRICT.
 * - `provider_order_id` bersifat UNIQUE (satu ID transaksi Midtrans per percobaan pembayaran).
 * - Tidak menyimpan Server Key maupun respons mentah sensitif.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));

    if (!tableNames.includes('payment_transactions')) {
      await queryInterface.createTable('payment_transactions', {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
        },
        subscription_order_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'subscription_orders', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        provider: {
          type: Sequelize.ENUM('midtrans'),
          allowNull: false,
          defaultValue: 'midtrans',
        },
        provider_order_id: {
          type: Sequelize.STRING(50),
          allowNull: false,
          unique: true,
        },
        provider_transaction_id: {
          type: Sequelize.STRING(100),
          allowNull: true,
          defaultValue: null,
        },
        amount: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: false,
        },
        currency: {
          type: Sequelize.STRING(8),
          allowNull: false,
          defaultValue: 'IDR',
        },
        status: {
          type: Sequelize.ENUM('initiated', 'token_created', 'pending', 'cancelled', 'expired', 'failed', 'unknown'),
          allowNull: false,
          defaultValue: 'initiated',
        },
        snap_token: {
          type: Sequelize.STRING(255),
          allowNull: true,
          defaultValue: null,
        },
        redirect_url: {
          type: Sequelize.STRING(512),
          allowNull: true,
          defaultValue: null,
        },
        token_created_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        token_expires_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        error_code: {
          type: Sequelize.STRING(64),
          allowNull: true,
          defaultValue: null,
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
    }

    const existingIndexes = await queryInterface.showIndex('payment_transactions');
    const existingIndexNames = new Set(existingIndexes.map((idx) => idx.name));

    if (!existingIndexNames.has('idx_payment_tx_order_created')) {
      await queryInterface.addIndex('payment_transactions', ['subscription_order_id', 'created_at'], {
        name: 'idx_payment_tx_order_created',
      });
    }
    if (!existingIndexNames.has('idx_payment_tx_order_status')) {
      await queryInterface.addIndex('payment_transactions', ['subscription_order_id', 'status'], {
        name: 'idx_payment_tx_order_status',
      });
    }
  },

  async down(queryInterface) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));
    if (tableNames.includes('payment_transactions')) {
      await queryInterface.dropTable('payment_transactions');
    }
  },
};
