/**
 * Layanan Manajemen Langganan WO oleh Admin
 * Fitur: Admin Manajemen Langganan (dipakai oleh routes/adminSubscriptions.js).
 * Tanggung jawab utama:
 * - Menampilkan daftar dan detail langganan seluruh WO beserta riwayat order & pembayaran.
 * - Memproses pemberian (grant), perpanjangan (extend), ubah masa aktif, dan pencabutan (revoke)
 *   Premium manual secara transaksional serta mencatat setiap aksi ke SubscriptionAuditLog.
 * Relasi modul: services/subscription, utils/subscriptionCalendar, models/SubscriptionAuditLog.
 */
const { Op } = require('sequelize');
const {
  sequelize,
  User,
  Subscription,
  SubscriptionOrder,
  PaymentTransaction,
  SubscriptionAuditLog,
} = require('../models');
const {
  PAKET,
  STATUS_LANGGANAN,
  BILLING_CYCLES,
  ENTITLEMENT_KEYS,
  getPlanEntitlements,
  getPremiumPricingStatus,
} = require('../config/subscription');
const { calculateSubscriptionPeriod } = require('../utils/subscriptionCalendar');
const { escapeSqlLike } = require('../utils/validation');
const {
  tandaiKedaluwarsa,
  hitungProyekAktif,
  ringkasLangganan,
} = require('./subscription');

const SEHARI_MS = 24 * 60 * 60 * 1000;
const SAFE_USER_ATTRIBUTES = ['id', 'nama', 'username_email', 'role', 'is_active', 'email_verified_at', 'createdAt', 'updatedAt'];

function createAdminSubError(message, status = 400, code = 'ADMIN_SUBSCRIPTION_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function normalizeReason(raw) {
  const trimmed = String(raw || '').trim();
  if (trimmed.length < 5) {
    throw createAdminSubError('Alasan administratif wajib diisi minimal 5 karakter.', 400, 'REASON_REQUIRED');
  }
  if (trimmed.length > 1000) {
    throw createAdminSubError('Alasan administratif maksimal 1000 karakter.', 400, 'REASON_TOO_LONG');
  }
  return trimmed;
}

function parseFutureDate(raw, label = 'Tanggal kedaluwarsa', now = new Date()) {
  const d = new Date(raw);
  if (!raw || Number.isNaN(d.getTime())) {
    throw createAdminSubError(`${label} tidak valid.`, 400, 'INVALID_EXPIRATION_DATE');
  }
  if (d.getTime() <= now.getTime()) {
    throw createAdminSubError(`${label} harus berada di masa depan. Untuk mencabut akses sekarang, gunakan aksi Cabut Premium.`, 400, 'EXPIRATION_MUST_BE_FUTURE');
  }
  const maxFutureMs = now.getTime() + 10 * 366 * SEHARI_MS;
  if (d.getTime() > maxFutureMs) {
    throw createAdminSubError(`${label} terlalu jauh di masa depan (maksimal 10 tahun).`, 400, 'EXPIRATION_TOO_FAR');
  }
  return d;
}

function resolveSubscriptionView(subRow, hasPaidOrder = false, now = new Date()) {
  const nowMs = now.getTime();
  const expiresAt = subRow?.expires_at ? new Date(subRow.expires_at) : null;
  const isPremiumActive = Boolean(
    subRow &&
    subRow.plan === PAKET.PREMIUM &&
    subRow.status === STATUS_LANGGANAN.ACTIVE &&
    (!expiresAt || expiresAt.getTime() > nowMs)
  );

  const effectivePlan = isPremiumActive ? PAKET.PREMIUM : PAKET.FREE;
  let displayStatus = STATUS_LANGGANAN.ACTIVE;
  if (isPremiumActive) {
    displayStatus = STATUS_LANGGANAN.ACTIVE;
  } else if (subRow) {
    if (subRow.plan === PAKET.PREMIUM && subRow.status === STATUS_LANGGANAN.ACTIVE && expiresAt && expiresAt.getTime() <= nowMs) {
      displayStatus = STATUS_LANGGANAN.EXPIRED;
    } else {
      displayStatus = subRow.status || STATUS_LANGGANAN.ACTIVE;
    }
  }

  let source = 'free';
  if (subRow?.source === 'admin_manual') {
    source = 'admin_manual';
  } else if (subRow?.source === 'midtrans') {
    source = 'midtrans';
  } else if (subRow?.plan === PAKET.PREMIUM && hasPaidOrder) {
    source = 'midtrans';
  } else if (subRow?.plan === PAKET.PREMIUM) {
    source = 'system';
  }

  const remainingDays =
    isPremiumActive && expiresAt
      ? Math.max(0, Math.ceil((expiresAt.getTime() - nowMs) / SEHARI_MS))
      : null;

  return {
    plan: effectivePlan,
    raw_plan: subRow?.plan || PAKET.FREE,
    status: displayStatus,
    billing_cycle: subRow?.billing_cycle || null,
    started_at: subRow?.started_at || null,
    expires_at: subRow?.expires_at || null,
    remaining_days: remainingDays,
    source,
    updated_at: subRow?.updatedAt || subRow?.updated_at || null,
  };
}

async function listWoSubscriptions({ q = '', plan = '', status = '', sort = 'updated_desc', page = 1, limit = 20 } = {}) {
  const now = new Date();
  // Sinkronkan status langganan Premium yang sudah melewati expires_at
  await Subscription.update(
    { status: STATUS_LANGGANAN.EXPIRED },
    {
      where: {
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
        expires_at: { [Op.lte]: now },
      },
    }
  );

  const userWhere = { role: 'wo' };
  const qSafe = escapeSqlLike(q);
  if (qSafe) {
    userWhere[Op.or] = [
      { nama: { [Op.like]: `%${qSafe}%` } },
      { username_email: { [Op.like]: `%${qSafe}%` } },
    ];
  }

  const [users, paidOrders] = await Promise.all([
    User.findAll({
      where: userWhere,
      attributes: SAFE_USER_ATTRIBUTES,
      include: [{ model: Subscription }],
      order: [['id', 'ASC']],
    }),
    SubscriptionOrder.findAll({
      attributes: ['user_id'],
      where: { status: 'paid' },
      group: ['user_id'],
    }),
  ]);

  const paidUserSet = new Set(paidOrders.map((o) => Number(o.user_id)));

  let rows = users.map((u) => {
    const sub = resolveSubscriptionView(u.Subscription, paidUserSet.has(Number(u.id)), now);
    return {
      user_id: u.id,
      nama: u.nama,
      email: u.username_email,
      is_active: u.is_active !== false,
      registered_at: u.createdAt,
      ...sub,
    };
  });

  const summary = {
    total_wo: rows.length,
    total_premium_active: rows.filter((r) => r.plan === PAKET.PREMIUM).length,
    total_free: rows.filter((r) => r.plan === PAKET.FREE).length,
    total_admin_manual: rows.filter((r) => r.plan === PAKET.PREMIUM && r.source === 'admin_manual').length,
    total_expired_or_cancelled: rows.filter((r) => r.status === STATUS_LANGGANAN.EXPIRED || r.status === STATUS_LANGGANAN.CANCELLED).length,
  };

  if (plan && [PAKET.FREE, PAKET.PREMIUM].includes(plan)) {
    rows = rows.filter((r) => r.plan === plan);
  }
  if (status && [STATUS_LANGGANAN.ACTIVE, STATUS_LANGGANAN.EXPIRED, STATUS_LANGGANAN.CANCELLED].includes(status)) {
    rows = rows.filter((r) => r.status === status);
  }

  const dateVal = (d, fallback) => (d ? new Date(d).getTime() : fallback);
  if (sort === 'expires_asc') {
    rows.sort((a, b) => dateVal(a.expires_at, Infinity) - dateVal(b.expires_at, Infinity));
  } else if (sort === 'expires_desc') {
    rows.sort((a, b) => dateVal(b.expires_at, -Infinity) - dateVal(a.expires_at, -Infinity));
  } else if (sort === 'name_asc') {
    rows.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
  } else {
    rows.sort((a, b) => dateVal(b.updated_at || b.registered_at, 0) - dateVal(a.updated_at || a.registered_at, 0));
  }

  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const totalFiltered = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / safeLimit));
  const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const startIdx = (safePage - 1) * safeLimit;
  const items = rows.slice(startIdx, startIdx + safeLimit);

  return {
    summary,
    items,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: totalFiltered,
      total_pages: totalPages,
    },
  };
}

async function getWoSubscriptionDetail(targetUserId) {
  const uid = Number(targetUserId);
  if (!Number.isInteger(uid) || uid <= 0) {
    throw createAdminSubError('ID akun WO tidak valid.', 400, 'INVALID_USER_ID');
  }

  const user = await User.findByPk(uid, { attributes: SAFE_USER_ATTRIBUTES });
  if (!user) {
    throw createAdminSubError('Akun WO tidak ditemukan.', 404, 'USER_NOT_FOUND');
  }
  if (user.role !== 'wo') {
    throw createAdminSubError('Akun admin memiliki akses tak terbatas dan tidak dikelola melalui langganan WO.', 400, 'TARGET_NOT_WO');
  }

  await tandaiKedaluwarsa(uid);
  const now = new Date();

  const [subRow, ringkasan, orders, auditLogs] = await Promise.all([
    Subscription.findOne({ where: { user_id: uid }, order: [['id', 'DESC']] }),
    ringkasLangganan(uid),
    SubscriptionOrder.findAll({
      where: { user_id: uid },
      include: [{ model: PaymentTransaction, separate: true, order: [['id', 'DESC']] }],
      order: [['issued_at', 'DESC'], ['id', 'DESC']],
    }),
    SubscriptionAuditLog.findAll({
      where: { target_user_id: uid },
      include: [{ model: User, as: 'AdminUser', attributes: ['id', 'nama', 'username_email'] }],
      order: [['created_at', 'DESC'], ['id', 'DESC']],
    }),
  ]);

  const hasPaidOrder = orders.some((o) => o.status === 'paid');
  const subscription = resolveSubscriptionView(subRow, hasPaidOrder, now);
  const entitlements = getPlanEntitlements(subscription.plan);
  const activeProjects = ringkasan?.pemakaian?.proyek_aktif ?? (await hitungProyekAktif(uid));

  return {
    account: {
      id: user.id,
      nama: user.nama,
      email: user.username_email,
      role: user.role,
      is_active: user.is_active !== false,
      email_verified: Boolean(user.email_verified_at),
      registered_at: user.createdAt,
    },
    subscription,
    entitlements: {
      plan: subscription.plan,
      active_projects: activeProjects,
      active_project_limit: entitlements[ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT],
      ai_recommendations_this_week: ringkasan?.pemakaian?.rekomendasi_minggu_ini ?? 0,
      ai_recommendation_limit: entitlements[ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT],
      pdf_export_enabled: entitlements[ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED],
      premium_ai_enabled: entitlements[ENTITLEMENT_KEYS.PREMIUM_AI_ENABLED],
    },
    pricing: getPremiumPricingStatus(),
    payment_history: orders.map((o) => {
      const latestTx = Array.isArray(o.PaymentTransactions) ? o.PaymentTransactions[0] : null;
      return {
        id: o.id,
        order_number: o.order_number,
        invoice_number: o.invoice_number,
        billing_cycle: o.billing_cycle,
        amount: Number(o.amount || 0),
        currency: o.currency || 'IDR',
        status: o.status,
        payment_method: latestTx?.payment_method || latestTx?.provider_payment_type || null,
        provider_status: latestTx?.provider_status || null,
        issued_at: o.issued_at,
        paid_at: o.paid_at,
        expires_at: o.expires_at,
      };
    }),
    audit_logs: auditLogs.map((log) => ({
      id: log.id,
      action_type: log.action_type,
      previous_plan: log.previous_plan,
      new_plan: log.new_plan,
      previous_status: log.previous_status,
      new_status: log.new_status,
      previous_expires_at: log.previous_expires_at,
      new_expires_at: log.new_expires_at,
      billing_cycle: log.billing_cycle,
      reason: log.reason,
      created_at: log.createdAt || log.created_at,
      admin: log.AdminUser
        ? { id: log.AdminUser.id, nama: log.AdminUser.nama, email: log.AdminUser.username_email }
        : { id: log.admin_user_id, nama: 'Admin', email: null },
    })),
  };
}

async function lockTargetWoAndSubscription(targetUserId, transaction) {
  const uid = Number(targetUserId);
  if (!Number.isInteger(uid) || uid <= 0) {
    throw createAdminSubError('ID akun WO tidak valid.', 400, 'INVALID_USER_ID');
  }
  const user = await User.findByPk(uid, {
    attributes: SAFE_USER_ATTRIBUTES,
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  if (!user) {
    throw createAdminSubError('Akun WO tidak ditemukan.', 404, 'USER_NOT_FOUND');
  }
  if (user.role !== 'wo') {
    throw createAdminSubError('Akun admin memiliki akses tak terbatas dan tidak dapat diubah melalui manajemen langganan WO.', 400, 'TARGET_NOT_WO');
  }
  const subRow = await Subscription.findOne({
    where: { user_id: uid },
    order: [['id', 'DESC']],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  return { user, subRow };
}

async function grantPremiumManually({ targetUserId, adminUserId, billingCycle = null, expiresAt = null, reason }) {
  const cleanReason = normalizeReason(reason);
  const now = new Date();

  if (!billingCycle && !expiresAt) {
    throw createAdminSubError('Pilih siklus durasi (monthly/yearly) atau tentukan tanggal kedaluwarsa.', 400, 'DURATION_REQUIRED');
  }

  return sequelize.transaction(async (t) => {
    const { user, subRow } = await lockTargetWoAndSubscription(targetUserId, t);
    const prevView = resolveSubscriptionView(subRow, false, now);

    let newStartedAt = now;
    let newExpiresAt;
    let resolvedCycle = null;

    if (billingCycle) {
      const calc = calculateSubscriptionPeriod(subRow, now, billingCycle);
      newStartedAt = calc.isEarlyRenewal && subRow?.started_at ? subRow.started_at : calc.periodStart;
      newExpiresAt = calc.periodEnd;
      resolvedCycle = calc.billingCycle;
    } else {
      newExpiresAt = parseFutureDate(expiresAt, 'Tanggal kedaluwarsa', now);
      newStartedAt = prevView.plan === PAKET.PREMIUM && subRow?.started_at ? subRow.started_at : now;
    }

    const nextData = {
      plan: PAKET.PREMIUM,
      status: STATUS_LANGGANAN.ACTIVE,
      billing_cycle: resolvedCycle,
      source: 'admin_manual',
      started_at: newStartedAt,
      expires_at: newExpiresAt,
    };

    let updatedSub;
    if (subRow) {
      await subRow.update(nextData, { transaction: t });
      updatedSub = subRow;
    } else {
      updatedSub = await Subscription.create({ user_id: user.id, ...nextData }, { transaction: t });
    }

    const audit = await SubscriptionAuditLog.create(
      {
        target_user_id: user.id,
        admin_user_id: adminUserId,
        action_type: 'grant_premium',
        previous_plan: prevView.plan,
        new_plan: PAKET.PREMIUM,
        previous_status: prevView.status,
        new_status: STATUS_LANGGANAN.ACTIVE,
        previous_expires_at: prevView.expires_at,
        new_expires_at: newExpiresAt,
        billing_cycle: resolvedCycle,
        reason: cleanReason,
      },
      { transaction: t }
    );

    return { subscription: updatedSub, audit };
  });
}

async function extendPremiumManually({ targetUserId, adminUserId, billingCycle, reason }) {
  const cleanReason = normalizeReason(reason);
  const cycle = String(billingCycle || '').trim().toLowerCase();
  if (cycle !== BILLING_CYCLES.MONTHLY && cycle !== BILLING_CYCLES.YEARLY) {
    throw createAdminSubError('Siklus perpanjangan harus monthly atau yearly.', 400, 'INVALID_BILLING_CYCLE');
  }
  const now = new Date();

  return sequelize.transaction(async (t) => {
    const { user, subRow } = await lockTargetWoAndSubscription(targetUserId, t);
    const prevView = resolveSubscriptionView(subRow, false, now);

    if (prevView.plan !== PAKET.PREMIUM) {
      throw createAdminSubError('Akun WO belum memiliki langganan Premium aktif. Gunakan aksi Berikan Premium.', 400, 'NOT_ACTIVE_PREMIUM');
    }

    const calc = calculateSubscriptionPeriod(subRow, now, cycle);
    const nextData = {
      plan: PAKET.PREMIUM,
      status: STATUS_LANGGANAN.ACTIVE,
      billing_cycle: calc.billingCycle,
      source: 'admin_manual',
      started_at: subRow.started_at || calc.periodStart,
      expires_at: calc.periodEnd,
    };

    await subRow.update(nextData, { transaction: t });

    const audit = await SubscriptionAuditLog.create(
      {
        target_user_id: user.id,
        admin_user_id: adminUserId,
        action_type: 'extend_premium',
        previous_plan: prevView.plan,
        new_plan: PAKET.PREMIUM,
        previous_status: prevView.status,
        new_status: STATUS_LANGGANAN.ACTIVE,
        previous_expires_at: prevView.expires_at,
        new_expires_at: calc.periodEnd,
        billing_cycle: calc.billingCycle,
        reason: cleanReason,
      },
      { transaction: t }
    );

    return { subscription: subRow, audit, isEarlyRenewal: calc.isEarlyRenewal };
  });
}

async function modifySubscriptionExpiration({ targetUserId, adminUserId, expiresAt, reason }) {
  const cleanReason = normalizeReason(reason);
  const now = new Date();
  const newExpiresAt = parseFutureDate(expiresAt, 'Tanggal kedaluwarsa baru', now);

  return sequelize.transaction(async (t) => {
    const { user, subRow } = await lockTargetWoAndSubscription(targetUserId, t);
    const prevView = resolveSubscriptionView(subRow, false, now);

    if (prevView.plan !== PAKET.PREMIUM || !subRow) {
      throw createAdminSubError('Hanya langganan Premium aktif yang tanggal kedaluwarsanya dapat diubah.', 400, 'NOT_ACTIVE_PREMIUM');
    }

    await subRow.update(
      {
        expires_at: newExpiresAt,
        status: STATUS_LANGGANAN.ACTIVE,
        source: 'admin_manual',
      },
      { transaction: t }
    );

    const audit = await SubscriptionAuditLog.create(
      {
        target_user_id: user.id,
        admin_user_id: adminUserId,
        action_type: 'modify_expiration',
        previous_plan: prevView.plan,
        new_plan: PAKET.PREMIUM,
        previous_status: prevView.status,
        new_status: STATUS_LANGGANAN.ACTIVE,
        previous_expires_at: prevView.expires_at,
        new_expires_at: newExpiresAt,
        billing_cycle: subRow.billing_cycle || null,
        reason: cleanReason,
      },
      { transaction: t }
    );

    return { subscription: subRow, audit };
  });
}

async function revokePremiumManually({ targetUserId, adminUserId, reason }) {
  const cleanReason = normalizeReason(reason);
  const now = new Date();

  return sequelize.transaction(async (t) => {
    const { user, subRow } = await lockTargetWoAndSubscription(targetUserId, t);
    const prevView = resolveSubscriptionView(subRow, false, now);

    if (prevView.plan !== PAKET.PREMIUM || !subRow) {
      throw createAdminSubError('Akun WO saat ini tidak memiliki langganan Premium aktif.', 400, 'NOT_ACTIVE_PREMIUM');
    }

    await subRow.update(
      {
        status: STATUS_LANGGANAN.CANCELLED,
        expires_at: now,
        source: 'admin_manual',
      },
      { transaction: t }
    );

    const audit = await SubscriptionAuditLog.create(
      {
        target_user_id: user.id,
        admin_user_id: adminUserId,
        action_type: 'revoke_premium',
        previous_plan: prevView.plan,
        new_plan: PAKET.FREE,
        previous_status: prevView.status,
        new_status: STATUS_LANGGANAN.CANCELLED,
        previous_expires_at: prevView.expires_at,
        new_expires_at: now,
        billing_cycle: subRow.billing_cycle || null,
        reason: cleanReason,
      },
      { transaction: t }
    );

    return { subscription: subRow, audit };
  });
}

module.exports = {
  listWoSubscriptions,
  getWoSubscriptionDetail,
  grantPremiumManually,
  extendPremiumManually,
  modifySubscriptionExpiration,
  revokePremiumManually,
  resolveSubscriptionView,
};
