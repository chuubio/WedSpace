/**
 * Migration 000: Create baseline WedSpace tables on a fresh empty database.
 * Idempotent (checks existing tables before creation) so existing databases are never overwritten.
 * Subsequent migrations 001..016 incrementally alter/add tables on top of this baseline.
 */

async function tableExists(sequelize, tableName) {
  const [rows] = await sequelize.query('SHOW TABLES LIKE ?', { replacements: [tableName] });
  return rows.length > 0;
}

async function up(queryInterface, Sequelize) {
  const { sequelize } = queryInterface;

  // 1. users (pre-006 baseline)
  if (!(await tableExists(sequelize, 'users'))) {
    await queryInterface.createTable('users', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      nama: { type: Sequelize.STRING, allowNull: false },
      username_email: { type: Sequelize.STRING, allowNull: false, unique: true },
      password: { type: Sequelize.STRING, allowNull: true },
      role: { type: Sequelize.ENUM('wo', 'admin'), allowNull: false, defaultValue: 'wo' },
      foto_profil: { type: Sequelize.STRING, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }

  // 2. venue_projects
  if (!(await tableExists(sequelize, 'venue_projects'))) {
    await queryInterface.createTable('venue_projects', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      nama_proyek: { type: Sequelize.STRING, allowNull: false },
      nama_venue: { type: Sequelize.STRING, allowNull: false },
      panjang_venue: { type: Sequelize.FLOAT, allowNull: false },
      lebar_venue: { type: Sequelize.FLOAT, allowNull: false },
      jumlah_tamu: { type: Sequelize.INTEGER, allowNull: true },
      tema: { type: Sequelize.STRING, allowNull: true },
      anggaran: { type: Sequelize.INTEGER, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }

  // 3. venue_designs (pre-005 baseline)
  if (!(await tableExists(sequelize, 'venue_designs'))) {
    await queryInterface.createTable('venue_designs', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      project_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'venue_projects', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      nama_rancangan: { type: Sequelize.STRING, allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }

  // 4. decorations (pre-001 baseline)
  if (!(await tableExists(sequelize, 'decorations'))) {
    await queryInterface.createTable('decorations', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      nama_dekorasi: { type: Sequelize.STRING, allowNull: false },
      kategori: { type: Sequelize.STRING, allowNull: false },
      harga: { type: Sequelize.INTEGER, allowNull: false },
      panjang: { type: Sequelize.FLOAT, allowNull: false },
      lebar: { type: Sequelize.FLOAT, allowNull: false },
      tinggi: { type: Sequelize.FLOAT, allowNull: false },
      model_3d: { type: Sequelize.STRING, allowNull: true },
      gambar: { type: Sequelize.STRING, allowNull: true },
      deskripsi: { type: Sequelize.TEXT, allowNull: true },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }

  // 5. design_items (pre-002 baseline)
  if (!(await tableExists(sequelize, 'design_items'))) {
    await queryInterface.createTable('design_items', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      design_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'venue_designs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      decoration_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'decorations', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      posisi_x: { type: Sequelize.FLOAT, allowNull: false, defaultValue: 0 },
      posisi_y: { type: Sequelize.FLOAT, allowNull: false, defaultValue: 0 },
      rotasi: { type: Sequelize.FLOAT, allowNull: false, defaultValue: 0 },
      jumlah: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }

  // 6. subscriptions (pre-009 baseline)
  if (!(await tableExists(sequelize, 'subscriptions'))) {
    await queryInterface.createTable('subscriptions', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      plan: { type: Sequelize.ENUM('free', 'premium'), allowNull: false, defaultValue: 'free' },
      status: { type: Sequelize.ENUM('active', 'expired', 'cancelled'), allowNull: false, defaultValue: 'active' },
      started_at: { type: Sequelize.DATE, allowNull: true },
      expires_at: { type: Sequelize.DATE, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }

  // 7. recommendation_usages
  if (!(await tableExists(sequelize, 'recommendation_usages'))) {
    await queryInterface.createTable('recommendation_usages', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      project_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'venue_projects', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      plan: { type: Sequelize.STRING, allowNull: true },
      dipakai_pada: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      request_data: { type: Sequelize.JSON, allowNull: true },
      result_data: { type: Sequelize.JSON, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
  }
}

async function down(queryInterface) {
  // Drop in reverse FK dependency order
  for (const tbl of [
    'recommendation_usages',
    'subscriptions',
    'design_items',
    'decorations',
    'venue_designs',
    'venue_projects',
    'users',
  ]) {
    await queryInterface.dropTable(tbl).catch(() => {});
  }
}

module.exports = { up, down };
