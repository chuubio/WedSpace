/**
 * Migration 010 (Stage 12): Membuat tabel `subscription_orders` untuk menyimpan
 * pesanan langganan Premium dan snapshot invoice yang immutable.
 *
 * Keamanan & Integritas Data:
 * - `order_number` dan `invoice_number` bersifat UNIQUE.
 * - `user_id` menggunakan ON DELETE RESTRICT agar catatan finansial tidak terhapus otomatis.
 * - `amount` bertipe INTEGER UNSIGNED (IDR bulat, snapshot saat order dibuat).
 * - Tidak mengubah tabel `subscriptions` maupun data pengguna/proyek yang sudah ada.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));

    if (!tableNames.includes('subscription_orders')) {
      await queryInterface.createTable('subscription_orders', {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
        },
        order_number: {
          type: Sequelize.STRING(64),
          allowNull: false,
          unique: true,
        },
        invoice_number: {
          type: Sequelize.STRING(64),
          allowNull: false,
          unique: true,
        },
        user_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'users', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        plan: {
          type: Sequelize.ENUM('premium'),
          allowNull: false,
          defaultValue: 'premium',
        },
        billing_cycle: {
          type: Sequelize.ENUM('monthly', 'yearly'),
          allowNull: false,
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
          type: Sequelize.ENUM('pending', 'paid', 'expired', 'cancelled', 'failed'),
          allowNull: false,
          defaultValue: 'pending',
        },
        billing_name: {
          type: Sequelize.STRING(150),
          allowNull: false,
        },
        billing_email: {
          type: Sequelize.STRING(150),
          allowNull: false,
        },
        issued_at: {
          type: Sequelize.DATE,
          allowNull: false,
        },
        expires_at: {
          type: Sequelize.DATE,
          allowNull: false,
        },
        paid_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        cancelled_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        expired_at: {
          type: Sequelize.DATE,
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

    const existingIndexes = await queryInterface.showIndex('subscription_orders');
    const existingIndexNames = new Set(existingIndexes.map((idx) => idx.name));

    if (!existingIndexNames.has('idx_subscription_orders_user_created')) {
      await queryInterface.addIndex('subscription_orders', ['user_id', 'created_at'], {
        name: 'idx_subscription_orders_user_created',
      });
    }
    if (!existingIndexNames.has('idx_subscription_orders_user_status_exp')) {
      await queryInterface.addIndex('subscription_orders', ['user_id', 'status', 'expires_at'], {
        name: 'idx_subscription_orders_user_status_exp',
      });
    }
    if (!existingIndexNames.has('idx_subscription_orders_status_exp')) {
      await queryInterface.addIndex('subscription_orders', ['status', 'expires_at'], {
        name: 'idx_subscription_orders_status_exp',
      });
    }
  },

  async down(queryInterface) {
    const tables = await queryInterface.showAllTables();
    const tableNames = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]));
    if (tableNames.includes('subscription_orders')) {
      await queryInterface.dropTable('subscription_orders');
    }
  },
};
