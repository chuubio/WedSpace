/**
 * Migration 015:
 * 1. Adds nullable `created_by_admin_id` on `decorations` (with FK -> users.id & index)
 *    to attribute Admin-created community decorations while keeping `created_by_user_id: null`
 *    and `visibility: 'public'` unchanged.
 * 2. Adds nullable `source` ENUM('midtrans', 'admin_manual') on `subscriptions` so manual
 *    Admin grants are clearly distinguishable from paid Midtrans subscriptions without
 *    modifying historical rows.
 * 3. Creates `subscription_audit_logs` table to record every administrative subscription
 *    mutation atomically.
 *
 * Non-destructive & reversible.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const dekCols = await queryInterface.describeTable('decorations');
    if (!dekCols.created_by_admin_id) {
      await queryInterface.addColumn('decorations', 'created_by_admin_id', {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      });
    }

    const dekIndexes = await queryInterface.showIndex('decorations');
    if (!dekIndexes.some((idx) => idx.name === 'idx_decorations_created_by_admin_id')) {
      await queryInterface.addIndex('decorations', ['created_by_admin_id'], {
        name: 'idx_decorations_created_by_admin_id',
      });
    }

    const subCols = await queryInterface.describeTable('subscriptions');
    if (!subCols.source) {
      await queryInterface.addColumn('subscriptions', 'source', {
        type: Sequelize.ENUM('midtrans', 'admin_manual'),
        allowNull: true,
        defaultValue: null,
      });
    }

    const tables = await queryInterface.showAllTables();
    const normalizedTables = tables.map((t) => (typeof t === 'string' ? t : t.tableName || Object.values(t)[0]));
    if (!normalizedTables.includes('subscription_audit_logs')) {
      await queryInterface.createTable('subscription_audit_logs', {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
        },
        target_user_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'users', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        admin_user_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'users', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        action_type: {
          type: Sequelize.ENUM('grant_premium', 'extend_premium', 'modify_expiration', 'revoke_premium'),
          allowNull: false,
        },
        previous_plan: {
          type: Sequelize.STRING(32),
          allowNull: false,
        },
        new_plan: {
          type: Sequelize.STRING(32),
          allowNull: false,
        },
        previous_status: {
          type: Sequelize.STRING(32),
          allowNull: true,
          defaultValue: null,
        },
        new_status: {
          type: Sequelize.STRING(32),
          allowNull: false,
        },
        previous_expires_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        new_expires_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        billing_cycle: {
          type: Sequelize.ENUM('monthly', 'yearly'),
          allowNull: true,
          defaultValue: null,
        },
        reason: {
          type: Sequelize.TEXT,
          allowNull: false,
        },
        created_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
        },
      });

      await queryInterface.addIndex('subscription_audit_logs', ['target_user_id', 'created_at'], {
        name: 'idx_sub_audit_target_created',
      });
      await queryInterface.addIndex('subscription_audit_logs', ['admin_user_id', 'created_at'], {
        name: 'idx_sub_audit_admin_created',
      });
    }
  },

  async down(queryInterface) {
    const tables = await queryInterface.showAllTables();
    const normalizedTables = tables.map((t) => (typeof t === 'string' ? t : t.tableName || Object.values(t)[0]));
    if (normalizedTables.includes('subscription_audit_logs')) {
      await queryInterface.dropTable('subscription_audit_logs');
    }

    const subCols = await queryInterface.describeTable('subscriptions');
    if (subCols.source) {
      await queryInterface.removeColumn('subscriptions', 'source');
    }

    const dekIndexes = await queryInterface.showIndex('decorations');
    if (dekIndexes.some((idx) => idx.name === 'idx_decorations_created_by_admin_id')) {
      await queryInterface.removeIndex('decorations', 'idx_decorations_created_by_admin_id');
    }

    const dekCols = await queryInterface.describeTable('decorations');
    if (dekCols.created_by_admin_id) {
      await queryInterface.removeColumn('decorations', 'created_by_admin_id');
    }
  },
};
