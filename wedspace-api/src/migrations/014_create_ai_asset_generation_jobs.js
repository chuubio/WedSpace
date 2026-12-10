/**
 * Migration 014: Create persistent `ai_asset_generation_jobs` table for
 * non-blocking background Hybrid AI Decoration Generation (Parametric + Text-to-3D).
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await queryInterface.showAllTables();
    const normalized = tables.map((t) => (typeof t === 'string' ? t : Object.values(t)[0]).toLowerCase());
    if (normalized.includes('ai_asset_generation_jobs')) {
      return;
    }

    await queryInterface.createTable('ai_asset_generation_jobs', {
      id: {
        type: Sequelize.STRING(36),
        primaryKey: true,
        allowNull: false,
      },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      idempotency_key: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      prompt: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      requested_method: {
        type: Sequelize.ENUM('auto', 'parametric', 'text_to_3d'),
        allowNull: false,
        defaultValue: 'auto',
      },
      resolved_method: {
        type: Sequelize.ENUM('parametric', 'text_to_3d'),
        allowNull: true,
      },
      routing_reason: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      provider_name: {
        type: Sequelize.STRING(64),
        allowNull: true,
      },
      external_job_id: {
        type: Sequelize.STRING(160),
        allowNull: true,
      },
      input_params: {
        type: Sequelize.JSON,
        allowNull: true,
      },
      resolved_spec: {
        type: Sequelize.JSON,
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM(
          'queued',
          'processing',
          'validating',
          'completed_review',
          'saved',
          'rejected',
          'failed',
          'cancel_requested',
          'cancelled',
          'expired'
        ),
        allowNull: false,
        defaultValue: 'queued',
      },
      progress_stage: {
        type: Sequelize.STRING(64),
        allowNull: true,
      },
      error_message: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      temp_glb_path: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      temp_png_path: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      temp_topdown_path: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      validation_report: {
        type: Sequelize.JSON,
        allowNull: true,
      },
      saved_decoration_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'decorations', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      worker_id: {
        type: Sequelize.STRING(100),
        allowNull: true,
      },
      locked_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      attempts: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      max_attempts: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 2,
      },
      started_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      completed_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      expires_at: {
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
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addIndex('ai_asset_generation_jobs', ['user_id', 'status'], {
      name: 'idx_ai_gen_jobs_user_status',
    });
    await queryInterface.addIndex('ai_asset_generation_jobs', ['status', 'created_at'], {
      name: 'idx_ai_gen_jobs_status_created',
    });
    await queryInterface.addIndex('ai_asset_generation_jobs', ['user_id', 'idempotency_key'], {
      name: 'uq_ai_gen_jobs_user_idempotency',
      unique: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('ai_asset_generation_jobs');
  },
};
