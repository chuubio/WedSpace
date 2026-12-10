const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const User = sequelize.define('User', {
  nama: { type: DataTypes.STRING, allowNull: false },
  username_email: { type: DataTypes.STRING, allowNull: false, unique: true },
  password: { type: DataTypes.STRING, allowNull: true },
  role: { type: DataTypes.ENUM('wo', 'admin'), allowNull: false, defaultValue: 'wo' },
  foto_profil: { type: DataTypes.STRING, allowNull: true },
  auth_provider: {
    type: DataTypes.ENUM('local', 'google', 'hybrid'),
    allowNull: false,
    defaultValue: 'local',
  },
  google_sub: { type: DataTypes.STRING(128), allowNull: true, unique: true },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  email_verified_at: { type: DataTypes.DATE, allowNull: true },
  mfa_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  mfa_secret_encrypted: { type: DataTypes.TEXT, allowNull: true },
  mfa_recovery_codes: { type: DataTypes.JSON, allowNull: true },
  mfa_last_used_step: { type: DataTypes.BIGINT, allowNull: true, defaultValue: null },
  token_version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  failed_login_attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  locked_until: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
}, { tableName: 'users', underscored: true });

const EmailVerificationToken = sequelize.define('EmailVerificationToken', {
  user_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    references: { model: 'users', key: 'id' },
  },
  token_hash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  used_at: { type: DataTypes.DATE, allowNull: true },
}, { tableName: 'email_verification_tokens', underscored: true });

const PasswordResetToken = sequelize.define('PasswordResetToken', {
  user_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    references: { model: 'users', key: 'id' },
  },
  token_hash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  used_at: { type: DataTypes.DATE, allowNull: true },
}, { tableName: 'password_reset_tokens', underscored: true });

const Project = sequelize.define('Project', {
  nama_proyek: { type: DataTypes.STRING, allowNull: false },
  nama_venue: { type: DataTypes.STRING, allowNull: false },
  panjang_venue: { type: DataTypes.FLOAT, allowNull: false }, // meter
  lebar_venue: { type: DataTypes.FLOAT, allowNull: false },   // meter
  jumlah_tamu: { type: DataTypes.INTEGER },
  tema: { type: DataTypes.STRING },
  anggaran: { type: DataTypes.INTEGER },                      // rupiah
}, { tableName: 'venue_projects', underscored: true });

const Design = sequelize.define('Design', {
  nama_rancangan: { type: DataTypes.STRING, allowNull: false },
  scene_3d_settings: { type: DataTypes.JSON, allowNull: true },
}, { tableName: 'venue_designs', underscored: true });

const Decoration = sequelize.define('Decoration', {
  nama_dekorasi: { type: DataTypes.STRING, allowNull: false },
  kategori: { type: DataTypes.STRING, allowNull: false },
  harga: { type: DataTypes.INTEGER, allowNull: false },
  panjang: { type: DataTypes.FLOAT, allowNull: false }, // cm
  lebar: { type: DataTypes.FLOAT, allowNull: false },   // cm
  tinggi: { type: DataTypes.FLOAT, allowNull: false },  // cm
  model_3d: { type: DataTypes.STRING },
  gambar: { type: DataTypes.STRING },
  deskripsi: { type: DataTypes.TEXT },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  created_by_user_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: { model: 'users', key: 'id' },
  },
  created_by_admin_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    defaultValue: null,
    references: { model: 'users', key: 'id' },
  },
  visibility: {
    type: DataTypes.ENUM('private', 'public'),
    allowNull: false,
    defaultValue: 'private',
  },
  model_3d_source: {
    type: DataTypes.ENUM('library', 'upload', 'placeholder'),
    allowNull: false,
    defaultValue: 'placeholder',
  },
  library_model_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: { model: 'model_3d_library', key: 'id' },
  },
}, { tableName: 'decorations', underscored: true });

const Model3DLibrary = sequelize.define('Model3DLibrary', {
  nama_model: { type: DataTypes.STRING, allowNull: false },
  kategori: { type: DataTypes.STRING, allowNull: false },
  file_path: { type: DataTypes.STRING, allowNull: false },
  thumbnail_path: { type: DataTypes.STRING, allowNull: true },
  panjang: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 100 },
  lebar: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 100 },
  tinggi: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 100 },
  sumber: { type: DataTypes.STRING, defaultValue: 'WedSpace Master 3D Studio' },
  license_name: { type: DataTypes.STRING, defaultValue: 'CC-BY-4.0' },
  license_url: { type: DataTypes.STRING, defaultValue: 'https://creativecommons.org/licenses/by/4.0/' },
  attribution_text: { type: DataTypes.TEXT, defaultValue: 'WedSpace Platform Library Asset' },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, { tableName: 'model_3d_library', underscored: true });

const DesignItem = sequelize.define('DesignItem', {
  posisi_x: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // cm
  posisi_y: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // cm
  rotasi: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },   // derajat
  jumlah: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  harga_satuan_snapshot: { type: DataTypes.INTEGER, allowNull: true },    // rupiah (snapshot saat penambahan)
  transform_3d: { type: DataTypes.JSON, allowNull: true },                // properti tambahan 3D (elevationY, rotX/Z, scale, mirror, groupId)
}, { tableName: 'design_items', underscored: true });

const Design3DElement = sequelize.define('Design3DElement', {
  parent_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
  element_type: { type: DataTypes.ENUM('wall', 'door', 'window', 'ceiling', 'primitive'), allowNull: false, defaultValue: 'wall' },
  name: { type: DataTypes.STRING(120), allowNull: false, defaultValue: 'Elemen 3D' },
  geometry_data: { type: DataTypes.JSON, allowNull: true },
  position_data: { type: DataTypes.JSON, allowNull: true },
  rotation_data: { type: DataTypes.JSON, allowNull: true },
  scale_data: { type: DataTypes.JSON, allowNull: true },
  material_data: { type: DataTypes.JSON, allowNull: true },
  is_visible: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  is_locked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, { tableName: 'design_3d_elements', underscored: true });

const DesignStructure = sequelize.define('DesignStructure', {
  tipe: { type: DataTypes.ENUM('wall', 'door', 'window'), allowNull: false, defaultValue: 'wall' },
  label: { type: DataTypes.STRING(120), allowNull: false, defaultValue: 'Tembok' },
  posisi_x: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // cm
  posisi_y: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // cm
  panjang: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 300 }, // cm
  tebal: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 15 },    // cm
  tinggi: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 300 },  // cm
  rotasi: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },    // derajat
  warna: { type: DataTypes.STRING(32), allowNull: false, defaultValue: '#EFE7DD' },
}, { tableName: 'design_structures', underscored: true });

const DesignNote = sequelize.define('DesignNote', {
  judul: { type: DataTypes.STRING(150), allowNull: false, defaultValue: 'Catatan WO' },
  isi: { type: DataTypes.TEXT, allowNull: false },
  warna: { type: DataTypes.STRING(32), allowNull: false, defaultValue: '#F7E3A8' },
  posisi_x: { type: DataTypes.FLOAT, allowNull: true, defaultValue: null }, // cm (opsional untuk pin di canvas)
  posisi_y: { type: DataTypes.FLOAT, allowNull: true, defaultValue: null }, // cm
  selesai: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { tableName: 'design_notes', underscored: true });

const Subscription = sequelize.define('Subscription', {
  plan: { type: DataTypes.ENUM('free', 'premium'), allowNull: false, defaultValue: 'free' },
  status: { type: DataTypes.ENUM('active', 'expired', 'cancelled'), allowNull: false, defaultValue: 'active' },
  billing_cycle: { type: DataTypes.ENUM('monthly', 'yearly'), allowNull: true, defaultValue: null },
  source: { type: DataTypes.ENUM('midtrans', 'admin_manual'), allowNull: true, defaultValue: null },
  started_at: { type: DataTypes.DATE, allowNull: true },
  expires_at: { type: DataTypes.DATE, allowNull: true },
}, { tableName: 'subscriptions', underscored: true });

const SubscriptionOrder = sequelize.define('SubscriptionOrder', {
  order_number: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  invoice_number: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  user_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    references: { model: 'users', key: 'id' },
  },
  plan: { type: DataTypes.ENUM('premium'), allowNull: false, defaultValue: 'premium' },
  billing_cycle: { type: DataTypes.ENUM('monthly', 'yearly'), allowNull: false },
  amount: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
  currency: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'IDR' },
  status: {
    type: DataTypes.ENUM('pending', 'paid', 'expired', 'cancelled', 'failed'),
    allowNull: false,
    defaultValue: 'pending',
  },
  billing_name: { type: DataTypes.STRING(150), allowNull: false },
  billing_email: { type: DataTypes.STRING(150), allowNull: false },
  issued_at: { type: DataTypes.DATE, allowNull: false },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  paid_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  cancelled_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  expired_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  entitlement_applied_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  entitlement_period_start: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  entitlement_period_end: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  entitlement_reversed_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  entitlement_reversal_reason: { type: DataTypes.STRING(120), allowNull: true, defaultValue: null },
}, { tableName: 'subscription_orders', underscored: true });

const RecommendationUsage = sequelize.define('RecommendationUsage', {
  plan: { type: DataTypes.STRING, allowNull: true },
  dipakai_pada: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  request_data: { type: DataTypes.JSON, allowNull: true },
  result_data: { type: DataTypes.JSON, allowNull: true },
}, { tableName: 'recommendation_usages', underscored: true });

User.hasMany(Project, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'CASCADE' });
Project.belongsTo(User, { foreignKey: 'user_id' });

User.hasMany(Decoration, { foreignKey: 'created_by_user_id', onDelete: 'RESTRICT' });
Decoration.belongsTo(User, { foreignKey: 'created_by_user_id' });

User.hasOne(Subscription, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'CASCADE' });
Subscription.belongsTo(User, { foreignKey: 'user_id' });

User.hasMany(SubscriptionOrder, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'RESTRICT' });
SubscriptionOrder.belongsTo(User, { foreignKey: 'user_id' });

const PaymentTransaction = sequelize.define(
  'PaymentTransaction',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    subscription_order_id: { type: DataTypes.INTEGER, allowNull: false },
    provider: { type: DataTypes.ENUM('midtrans'), allowNull: false, defaultValue: 'midtrans' },
    provider_order_id: { type: DataTypes.STRING(50), allowNull: false, unique: true },
    provider_transaction_id: { type: DataTypes.STRING(100), allowNull: true, defaultValue: null },
    amount: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    currency: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'IDR' },
    status: {
      type: DataTypes.ENUM('initiated', 'token_created', 'pending', 'cancelled', 'expired', 'failed', 'unknown'),
      allowNull: false,
      defaultValue: 'initiated',
    },
    snap_token: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
    redirect_url: { type: DataTypes.STRING(512), allowNull: true, defaultValue: null },
    token_created_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    token_expires_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    error_code: { type: DataTypes.STRING(64), allowNull: true, defaultValue: null },
    payment_method: { type: DataTypes.STRING(32), allowNull: true, defaultValue: null },
    provider_payment_type: { type: DataTypes.STRING(32), allowNull: true, defaultValue: null },
    provider_status: { type: DataTypes.STRING(32), allowNull: true, defaultValue: null },
    payment_instruction_type: { type: DataTypes.STRING(32), allowNull: true, defaultValue: null },
    qr_code_url: { type: DataTypes.STRING(512), allowNull: true, defaultValue: null },
    qr_code_data: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    virtual_account_number: { type: DataTypes.STRING(64), allowNull: true, defaultValue: null },
    virtual_account_bank: { type: DataTypes.STRING(32), allowNull: true, defaultValue: null },
    payment_code: { type: DataTypes.STRING(64), allowNull: true, defaultValue: null },
    payment_url: { type: DataTypes.STRING(512), allowNull: true, defaultValue: null },
    payment_expired_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    provider_response_received_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    settlement_time: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    last_notification_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
  },
  { tableName: 'payment_transactions', underscored: true, timestamps: true }
);

SubscriptionOrder.hasMany(PaymentTransaction, {
  foreignKey: { name: 'subscription_order_id', allowNull: false },
  onDelete: 'RESTRICT',
});
PaymentTransaction.belongsTo(SubscriptionOrder, { foreignKey: 'subscription_order_id' });

User.hasMany(RecommendationUsage, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'CASCADE' });
RecommendationUsage.belongsTo(User, { foreignKey: 'user_id' });

Project.hasMany(RecommendationUsage, { foreignKey: { name: 'project_id', allowNull: false }, onDelete: 'CASCADE' });
RecommendationUsage.belongsTo(Project, { foreignKey: 'project_id' });

Project.hasMany(Design, { foreignKey: { name: 'project_id', allowNull: false }, onDelete: 'CASCADE' });
Design.belongsTo(Project, { foreignKey: 'project_id' });

Design.hasMany(DesignItem, { foreignKey: { name: 'design_id', allowNull: false }, onDelete: 'CASCADE' });
DesignItem.belongsTo(Design, { foreignKey: 'design_id' });

Design.hasMany(DesignStructure, { foreignKey: { name: 'design_id', allowNull: false }, onDelete: 'CASCADE' });
DesignStructure.belongsTo(Design, { foreignKey: 'design_id' });

Design.hasMany(DesignNote, { foreignKey: { name: 'design_id', allowNull: false }, onDelete: 'CASCADE' });
DesignNote.belongsTo(Design, { foreignKey: 'design_id' });

Design.hasMany(Design3DElement, { foreignKey: { name: 'design_id', allowNull: false }, onDelete: 'CASCADE' });
Design3DElement.belongsTo(Design, { foreignKey: 'design_id' });

Design3DElement.hasMany(Design3DElement, { as: 'HostedElements', foreignKey: 'parent_id', onDelete: 'CASCADE' });
Design3DElement.belongsTo(Design3DElement, { as: 'HostElement', foreignKey: 'parent_id' });

Decoration.hasMany(DesignItem, { foreignKey: { name: 'decoration_id', allowNull: false }, onDelete: 'RESTRICT' });
DesignItem.belongsTo(Decoration, { foreignKey: 'decoration_id' });

Model3DLibrary.hasMany(Decoration, { foreignKey: 'library_model_id', onDelete: 'SET NULL' });
Decoration.belongsTo(Model3DLibrary, { foreignKey: 'library_model_id' });

const AiAssetGenerationJob = sequelize.define(
  'AiAssetGenerationJob',
  {
    id: { type: DataTypes.STRING(36), primaryKey: true },
    user_id: { type: DataTypes.INTEGER, allowNull: false },
    idempotency_key: { type: DataTypes.STRING(120), allowNull: true },
    prompt: { type: DataTypes.TEXT, allowNull: false },
    requested_method: {
      type: DataTypes.ENUM('auto', 'parametric', 'text_to_3d'),
      allowNull: false,
      defaultValue: 'auto',
    },
    resolved_method: {
      type: DataTypes.ENUM('parametric', 'text_to_3d'),
      allowNull: true,
    },
    routing_reason: { type: DataTypes.STRING(500), allowNull: true },
    provider_name: { type: DataTypes.STRING(64), allowNull: true },
    external_job_id: { type: DataTypes.STRING(160), allowNull: true },
    input_params: { type: DataTypes.JSON, allowNull: true },
    resolved_spec: { type: DataTypes.JSON, allowNull: true },
    status: {
      type: DataTypes.ENUM(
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
    progress_stage: { type: DataTypes.STRING(64), allowNull: true },
    error_message: { type: DataTypes.STRING(500), allowNull: true },
    temp_glb_path: { type: DataTypes.STRING(255), allowNull: true },
    temp_png_path: { type: DataTypes.STRING(255), allowNull: true },
    temp_topdown_path: { type: DataTypes.STRING(255), allowNull: true },
    validation_report: { type: DataTypes.JSON, allowNull: true },
    saved_decoration_id: { type: DataTypes.INTEGER, allowNull: true },
    worker_id: { type: DataTypes.STRING(100), allowNull: true },
    locked_at: { type: DataTypes.DATE, allowNull: true },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    max_attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 2 },
    started_at: { type: DataTypes.DATE, allowNull: true },
    completed_at: { type: DataTypes.DATE, allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'ai_asset_generation_jobs',
    underscored: true,
  }
);

User.hasMany(EmailVerificationToken, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'CASCADE' });
EmailVerificationToken.belongsTo(User, { foreignKey: 'user_id' });

User.hasMany(PasswordResetToken, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'CASCADE' });
PasswordResetToken.belongsTo(User, { foreignKey: 'user_id' });

User.hasMany(AiAssetGenerationJob, { foreignKey: { name: 'user_id', allowNull: false }, onDelete: 'CASCADE' });
AiAssetGenerationJob.belongsTo(User, { foreignKey: 'user_id' });

const SubscriptionAuditLog = sequelize.define(
  'SubscriptionAuditLog',
  {
    target_user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'users', key: 'id' },
    },
    admin_user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'users', key: 'id' },
    },
    action_type: {
      type: DataTypes.ENUM('grant_premium', 'extend_premium', 'modify_expiration', 'revoke_premium'),
      allowNull: false,
    },
    previous_plan: { type: DataTypes.STRING(32), allowNull: false },
    new_plan: { type: DataTypes.STRING(32), allowNull: false },
    previous_status: { type: DataTypes.STRING(32), allowNull: true, defaultValue: null },
    new_status: { type: DataTypes.STRING(32), allowNull: false },
    previous_expires_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    new_expires_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    billing_cycle: { type: DataTypes.ENUM('monthly', 'yearly'), allowNull: true, defaultValue: null },
    reason: { type: DataTypes.TEXT, allowNull: false },
  },
  {
    tableName: 'subscription_audit_logs',
    underscored: true,
    timestamps: true,
    updatedAt: false,
  }
);

Decoration.belongsTo(User, { as: 'AdminCreator', foreignKey: 'created_by_admin_id' });

User.hasMany(SubscriptionAuditLog, { as: 'SubscriptionAuditLogs', foreignKey: 'target_user_id', onDelete: 'RESTRICT' });
SubscriptionAuditLog.belongsTo(User, { as: 'TargetUser', foreignKey: 'target_user_id' });
SubscriptionAuditLog.belongsTo(User, { as: 'AdminUser', foreignKey: 'admin_user_id' });

Decoration.hasMany(AiAssetGenerationJob, { foreignKey: 'saved_decoration_id', onDelete: 'SET NULL' });
AiAssetGenerationJob.belongsTo(Decoration, { as: 'SavedDecoration', foreignKey: 'saved_decoration_id' });

module.exports = {
  sequelize,
  User,
  EmailVerificationToken,
  PasswordResetToken,
  Project,
  Design,
  Decoration,
  DesignItem,
  Design3DElement,
  DesignStructure,
  DesignNote,
  Model3DLibrary,
  Subscription,
  SubscriptionOrder,
  SubscriptionAuditLog,
  PaymentTransaction,
  RecommendationUsage,
  AiAssetGenerationJob,
};
