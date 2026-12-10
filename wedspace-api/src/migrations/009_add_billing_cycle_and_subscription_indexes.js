/**
 * Migration 009 (Stage 11B):
 * 1. Menambahkan kolom nullable `billing_cycle` ENUM('monthly', 'yearly') pada `subscriptions`
 *    (data Premium lama tetap NULL, tidak diberi nilai buatan).
 * 2. Menambahkan unique index `uniq_subscriptions_user_id` pada `subscriptions(user_id)`
 *    HANYA jika tidak ada duplikasi `user_id` (jika ada duplikasi, migrasi berhenti aman tanpa menghapus data).
 * 3. Menambahkan composite indexes pada `recommendation_usages` untuk mempercepat kueri kuota mingguan:
 *    - `idx_recommendation_usages_project_created` (project_id, created_at)
 *    - `idx_recommendation_usages_user_created` (user_id, created_at)
 *
 * Non-destruktif & reversibel.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const subCols = await queryInterface.describeTable('subscriptions');
    if (!subCols.billing_cycle) {
      await queryInterface.addColumn('subscriptions', 'billing_cycle', {
        type: Sequelize.ENUM('monthly', 'yearly'),
        allowNull: true,
        defaultValue: null,
      });
    }

    // Pastikan tidak ada duplikat user_id sebelum menambahkan unique index
    const [dups] = await queryInterface.sequelize.query(
      'SELECT user_id, COUNT(*) AS cnt FROM subscriptions GROUP BY user_id HAVING COUNT(*) > 1'
    );
    if (Array.isArray(dups) && dups.length > 0) {
      throw new Error(
        `Ditemukan ${dups.length} duplikasi user_id pada tabel subscriptions. Selesaikan rekonsiliasi manual sebelum menerapkan unique index.`
      );
    }

    const subIndexes = await queryInterface.showIndex('subscriptions');
    const hasUniqueUserIdx = subIndexes.some(
      (idx) => idx.name === 'uniq_subscriptions_user_id' || (idx.unique && idx.fields?.length === 1 && idx.fields[0].attribute === 'user_id')
    );
    if (!hasUniqueUserIdx) {
      await queryInterface.addIndex('subscriptions', ['user_id'], {
        unique: true,
        name: 'uniq_subscriptions_user_id',
      });
    }

    const recIndexes = await queryInterface.showIndex('recommendation_usages');
    const recIdxNames = new Set(recIndexes.map((i) => i.name));
    if (!recIdxNames.has('idx_recommendation_usages_project_created')) {
      await queryInterface.addIndex('recommendation_usages', ['project_id', 'created_at'], {
        name: 'idx_recommendation_usages_project_created',
      });
    }
    if (!recIdxNames.has('idx_recommendation_usages_user_created')) {
      await queryInterface.addIndex('recommendation_usages', ['user_id', 'created_at'], {
        name: 'idx_recommendation_usages_user_created',
      });
    }
  },

  async down(queryInterface) {
    const recIndexes = await queryInterface.showIndex('recommendation_usages');
    const recIdxNames = new Set(recIndexes.map((i) => i.name));
    if (recIdxNames.has('idx_recommendation_usages_user_created')) {
      await queryInterface.removeIndex('recommendation_usages', 'idx_recommendation_usages_user_created');
    }
    if (recIdxNames.has('idx_recommendation_usages_project_created')) {
      await queryInterface.removeIndex('recommendation_usages', 'idx_recommendation_usages_project_created');
    }

    const subIndexes = await queryInterface.showIndex('subscriptions');
    if (subIndexes.some((i) => i.name === 'uniq_subscriptions_user_id')) {
      await queryInterface.removeIndex('subscriptions', 'uniq_subscriptions_user_id');
    }

    const subCols = await queryInterface.describeTable('subscriptions');
    if (subCols.billing_cycle) {
      await queryInterface.removeColumn('subscriptions', 'billing_cycle');
    }
  },
};
