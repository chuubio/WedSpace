/**
 * Layanan Pesanan Langganan & Manajemen Invoice WedSpace (Stage 12).
 *
 * Prinsip keamanan & integritas:
 * - Harga selalu diambil dari konfigurasi backend (`getConfiguredPremiumPrice`), tidak pernah dari klien.
 * - Nomor order dan invoice dibuat menggunakan `node:crypto` (CSPRNG, tidak dapat ditebak).
 * - Satu WO hanya boleh memiliki maksimal satu order `pending` yang belum kedaluwarsa.
 * - Pembuatan, pembacaan, pembatalan, maupun kedaluwarsa order TIDAK pernah mengubah `subscriptions`.
 * - Transisi `paid` dan `failed` dicadangkan khusus untuk pemrosesan pembayaran terverifikasi di Stage 13/14.
 */
const crypto = require('node:crypto');
const { Op } = require('sequelize');
const { sequelize, User, SubscriptionOrder, PaymentTransaction } = require('../models');
const {
  PAKET,
  BILLING_CYCLES,
  getConfiguredPremiumPrice,
  getInvoiceExpiryHours,
} = require('../config/subscription');
const { inspectMidtransConfig, requireMidtransConfig } = require('../config/midtrans');
const { cancelSnapSession } = require('./midtransService');
const { cancelCoreTransaction } = require('./midtransCoreService');

const ORDER_STATUSES = {
  PENDING: 'pending',
  PAID: 'paid',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
};

function createOrderError(message, status = 400, code = 'SUBSCRIPTION_ORDER_ERROR', extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function formatUtcDateStamp(date = new Date()) {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function generateSecureOrderNumber(now = new Date()) {
  const rand = crypto.randomBytes(5).toString('hex').toUpperCase();
  return `WS-ORD-${formatUtcDateStamp(now)}-${rand}`;
}

function generateSecureInvoiceNumber(now = new Date()) {
  const rand = crypto.randomBytes(5).toString('hex').toUpperCase();
  return `INV-WS-${formatUtcDateStamp(now)}-${rand}`;
}

function formatOrderSummary(order) {
  const o = typeof order.toJSON === 'function' ? order.toJSON() : order;
  return {
    id: o.id,
    order_number: o.order_number,
    invoice_number: o.invoice_number,
    plan: o.plan,
    billing_cycle: o.billing_cycle,
    amount: Number(o.amount),
    currency: o.currency,
    status: o.status,
    billing_name: o.billing_name,
    billing_email: o.billing_email,
    issued_at: o.issued_at,
    expires_at: o.expires_at,
    paid_at: o.paid_at || null,
    cancelled_at: o.cancelled_at || null,
    expired_at: o.expired_at || null,
    created_at: o.created_at || o.createdAt || null,
  };
}

const SETTLED_PROVIDER_STATUSES = new Set(['settlement', 'capture_accept']);

function deriveDisplayStatus(orderStatus, latest = null) {
  const ps = String(latest?.provider_status || '').trim().toLowerCase();
  const txStatus = String(latest?.status || '').trim().toLowerCase();
  const os = String(orderStatus || '').trim().toLowerCase();

  // 1. Status terverifikasi dari penyedia pembayaran (settlement / capture_accept / challenge)
  if (ps === 'settlement' || ps === 'capture_accept') return 'success';
  if (ps === 'capture_challenge') return 'verifying';

  // 2. Status terminal pada order atau transaksi pembayaran (mencegah provider_status='pending' lama menutupi pembatalan/kedaluwarsa)
  if (os === ORDER_STATUSES.PAID) return 'success';
  if (os === ORDER_STATUSES.CANCELLED || ps === 'cancel' || txStatus === 'cancelled') return 'cancelled';
  if (os === ORDER_STATUSES.EXPIRED || ps === 'expire' || txStatus === 'expired') return 'expired';
  if (
    os === ORDER_STATUSES.FAILED ||
    ps === 'deny' ||
    ps === 'failure' ||
    ps === 'refund' ||
    ps === 'chargeback' ||
    txStatus === 'failed'
  ) {
    return 'failed';
  }

  return 'pending';
}

function isOrderActivePending(order, latest = null, now = new Date()) {
  if (!order) return false;
  const os = String(order.status || '').trim().toLowerCase();
  if (os !== ORDER_STATUSES.PENDING) return false;
  const displayStatus = deriveDisplayStatus(os, latest);
  if (displayStatus !== 'pending') return false;
  const expMs = order.expires_at ? new Date(order.expires_at).getTime() : NaN;
  return Number.isFinite(expMs) && expMs > new Date(now).getTime();
}

function buildInvoicePayload(order, latestTx = null) {
  const summary = formatOrderSummary(order);
  const displayPaymentStatus = deriveDisplayStatus(summary.status, latestTx);
  const paymentStatusMap = {
    pending: 'unpaid',
    verifying: 'verifying',
    success: 'paid',
    expired: 'expired',
    cancelled: 'cancelled',
    failed: 'failed',
  };

  const productName =
    summary.billing_cycle === BILLING_CYCLES.YEARLY
      ? 'WedSpace Premium — Tahunan (1 Tahun Kalender)'
      : 'WedSpace Premium — Bulanan (1 Bulan Kalender)';

  return {
    brand: {
      name: 'WedSpace',
      tagline: 'Perancangan Venue Pernikahan',
      merchant_legal_name: String(process.env.MERCHANT_LEGAL_NAME || '').trim() || '[PERLU KONFIRMASI PEMILIK: Nama Entitas Pengelola]',
      merchant_address: String(process.env.MERCHANT_ADDRESS || '').trim() || '[PERLU KONFIRMASI PEMILIK: Alamat Operasional]',
      merchant_contact_email: String(process.env.MERCHANT_SUPPORT_EMAIL || '').trim() || '[PERLU KONFIRMASI PEMILIK: Email Dukungan Resmi]',
    },
    invoice_number: summary.invoice_number,
    order_number: summary.order_number,
    issued_at: summary.issued_at,
    expires_at: summary.expires_at,
    paid_at: summary.paid_at,
    cancelled_at: summary.cancelled_at,
    expired_at: summary.expired_at,
    customer: {
      billing_name: summary.billing_name,
      billing_email: summary.billing_email,
    },
    item: {
      plan: summary.plan,
      product_name: productName,
      billing_cycle: summary.billing_cycle,
      quantity: 1,
      amount: summary.amount,
      currency: summary.currency,
    },
    amount: summary.amount,
    currency: summary.currency,
    invoice_status: summary.status,
    payment_status: paymentStatusMap[displayPaymentStatus] || 'unpaid',
    display_payment_status: displayPaymentStatus,
    provider_status: latestTx?.provider_status || null,
    payment_method: latestTx?.payment_method || null,
    bank_name: latestTx?.virtual_account_bank || null,
    provider_payment_type: latestTx?.provider_payment_type || null,
    payment_verified_at: latestTx?.provider_response_received_at || null,
    is_active_order: isOrderActivePending(summary, latestTx),
    is_tax_invoice: false,
    is_payment_proof: summary.status === ORDER_STATUSES.PAID,
    payment_gateway_ready: inspectMidtransConfig().ready,
    payment_environment: 'sandbox',
    disclaimer:
      'Dokumen ini merupakan tagihan pesanan langganan WedSpace dan bukan faktur pajak maupun bukti pembayaran resmi.',
    payment_notice: inspectMidtransConfig().ready
      ? 'Pembayaran menggunakan Midtrans Snap Sandbox (simulasi pengujian, tanpa transaksi uang asli). Keberhasilan pada tampilan Snap belum mengaktifkan paket Premium hingga verifikasi resmi server diterima (Stage 14).'
      : 'Konfigurasi Midtrans Snap Sandbox pada server belum lengkap. Pembayaran online akan tersedia setelah kredensial dan metode pembayaran Sandbox dikonfigurasi.',
  };
}

/**
 * Menandai seluruh order `pending` yang sudah melewati `expires_at` menjadi `expired`,
 * KECUALI order yang transaksi terbarunya sudah terverifikasi berhasil (`settlement` / `capture_accept`).
 * Aman dipanggil sebelum setiap operasi order agar order kedaluwarsa tidak pernah diproses sebagai aktif.
 */
async function expireStalePendingOrders(userId = null, transaction = undefined, now = new Date()) {
  const where = {
    status: ORDER_STATUSES.PENDING,
    expires_at: { [Op.lte]: now },
  };
  if (userId !== null && userId !== undefined) {
    where.user_id = Number(userId);
  }
  const staleOrders = await SubscriptionOrder.findAll({
    where,
    attributes: ['id'],
    transaction,
  });
  if (!staleOrders.length) return 0;

  const candidateIds = staleOrders.map((o) => o.id);
  const settledOrderIds = new Set();
  try {
    const settledTxs = await PaymentTransaction.findAll({
      where: {
        subscription_order_id: { [Op.in]: candidateIds },
        provider_status: { [Op.in]: ['settlement', 'capture_accept'] },
      },
      attributes: ['subscription_order_id'],
      transaction,
    });
    for (const tx of settledTxs) {
      settledOrderIds.add(tx.subscription_order_id);
    }
  } catch (err) {
    if (err?.original?.code !== 'ER_NO_SUCH_TABLE' && err?.parent?.code !== 'ER_NO_SUCH_TABLE') {
      throw err;
    }
  }

  const expirableIds = candidateIds.filter((id) => !settledOrderIds.has(id));
  if (!expirableIds.length) return 0;

  const [affected] = await SubscriptionOrder.update(
    { status: ORDER_STATUSES.EXPIRED, expired_at: now },
    { where: { id: { [Op.in]: expirableIds }, status: ORDER_STATUSES.PENDING }, transaction }
  );

  try {
    await PaymentTransaction.update(
      { status: 'expired', provider_status: 'expire' },
      {
        where: {
          subscription_order_id: { [Op.in]: expirableIds },
          status: { [Op.in]: ['pending', 'token_created'] },
        },
        transaction,
      }
    );
  } catch (err) {
    if (err?.original?.code !== 'ER_NO_SUCH_TABLE' && err?.parent?.code !== 'ER_NO_SUCH_TABLE') {
      throw err;
    }
  }
  return affected;
}

/**
 * Membuat pesanan langganan Premium + snapshot invoice dalam transaksi atomik.
 * - Mengunci baris User (`FOR UPDATE`) untuk mencegah race condition pembuatan order ganda.
 * - Jika WO sudah memiliki order `pending` belum kedaluwarsa dengan `billing_cycle` sama -> kembalikan order tersebut.
 * - Jika `billing_cycle` berbeda -> tolak dengan 409 (`PENDING_ORDER_CONFLICT`).
 */
async function createSubscriptionOrder(userId, billingCycle, { envSource = process.env, now = new Date() } = {}) {
  const cycle = String(billingCycle || '').trim().toLowerCase();
  if (cycle !== BILLING_CYCLES.MONTHLY && cycle !== BILLING_CYCLES.YEARLY) {
    throw createOrderError('Siklus tagihan tidak valid (pilih monthly atau yearly).', 400, 'INVALID_BILLING_CYCLE');
  }

  // Ambil harga terpercaya dari Stage 11B helper (menolak jika belum dikonfigurasi / <= 0)
  const price = getConfiguredPremiumPrice(cycle, envSource);
  const expiryHours = getInvoiceExpiryHours(envSource);
  const issuedAt = new Date(now);
  const expiresAt = new Date(issuedAt.getTime() + expiryHours * 60 * 60 * 1000);

  return sequelize.transaction(async (t) => {
    const user = await User.findByPk(Number(userId), {
      attributes: ['id', 'nama', 'username_email', 'role', 'is_active'],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!user) {
      throw createOrderError('Akun pengguna tidak ditemukan.', 404, 'USER_NOT_FOUND');
    }
    if (user.is_active === false) {
      throw createOrderError('Akun Anda sedang dinonaktifkan.', 403, 'ACCOUNT_INACTIVE');
    }
    if (user.role !== 'wo') {
      throw createOrderError('Pembelian paket Premium hanya tersedia untuk akun Wedding Organizer.', 403, 'ADMIN_CANNOT_PURCHASE');
    }

    // Kedaluwarsakan order pending yang sudah lewat batas waktu terlebih dahulu
    await expireStalePendingOrders(user.id, t, issuedAt);

    // Periksa apakah masih ada order pending yang benar-benar masih aktif menunggu pembayaran
    const pendingCandidates = await SubscriptionOrder.findAll({
      where: {
        user_id: user.id,
        status: ORDER_STATUSES.PENDING,
        expires_at: { [Op.gt]: issuedAt },
      },
      order: [['id', 'DESC']],
      transaction: t,
    });

    let existingPending = null;
    let existingLatestTx = null;
    for (const candidate of pendingCandidates) {
      let latestTx = null;
      try {
        latestTx = await PaymentTransaction.findOne({
          where: { subscription_order_id: candidate.id },
          order: [['id', 'DESC']],
          transaction: t,
        });
      } catch (err) {
        if (err?.original?.code !== 'ER_NO_SUCH_TABLE' && err?.parent?.code !== 'ER_NO_SUCH_TABLE') {
          throw err;
        }
      }
      if (isOrderActivePending(candidate, latestTx, issuedAt)) {
        existingPending = candidate;
        existingLatestTx = latestTx;
        break;
      }
    }

    if (existingPending) {
      if (existingPending.billing_cycle === cycle) {
        return {
          reused: true,
          order: formatOrderSummary(existingPending),
          invoice: buildInvoicePayload(existingPending, existingLatestTx),
        };
      }
      throw createOrderError(
        `Anda masih memiliki invoice tertunda (${existingPending.invoice_number}) untuk siklus ${existingPending.billing_cycle === 'yearly' ? 'Tahunan' : 'Bulanan'}. Batalkan invoice tersebut terlebih dahulu sebelum membuat pesanan baru.`,
        409,
        'PENDING_ORDER_CONFLICT',
        { existingOrderNumber: existingPending.order_number, existingInvoiceNumber: existingPending.invoice_number }
      );
    }

    const created = await SubscriptionOrder.create(
      {
        order_number: generateSecureOrderNumber(issuedAt),
        invoice_number: generateSecureInvoiceNumber(issuedAt),
        user_id: user.id,
        plan: PAKET.PREMIUM,
        billing_cycle: cycle,
        amount: price.amountIdr,
        currency: price.currency,
        status: ORDER_STATUSES.PENDING,
        billing_name: user.nama,
        billing_email: user.username_email,
        issued_at: issuedAt,
        expires_at: expiresAt,
      },
      { transaction: t }
    );

    return {
      reused: false,
      order: formatOrderSummary(created),
      invoice: buildInvoicePayload(created),
    };
  });
}

async function listUserOrders(userId, { page = 1, limit = 10 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 10));
  const offset = (safePage - 1) * safeLimit;

  await expireStalePendingOrders(userId);

  const { count, rows } = await SubscriptionOrder.findAndCountAll({
    where: { user_id: Number(userId) },
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit: safeLimit,
    offset,
  });

  // Muat status transaksi pembayaran terbaru untuk tiap order (aman bila order lama tanpa PaymentTransaction)
  const orderIds = rows.map((r) => r.id);
  const latestByOrderId = new Map();
  if (orderIds.length > 0) {
    try {
      const txs = await PaymentTransaction.findAll({
        where: { subscription_order_id: { [Op.in]: orderIds } },
        attributes: [
          'id',
          'subscription_order_id',
          'status',
          'provider_status',
          'payment_method',
          'provider_payment_type',
          'virtual_account_bank',
          'provider_response_received_at',
        ],
        order: [['id', 'DESC']],
      });
      for (const tx of txs) {
        if (!latestByOrderId.has(tx.subscription_order_id)) {
          latestByOrderId.set(tx.subscription_order_id, {
            status: tx.status,
            provider_status: tx.provider_status || null,
            payment_method: tx.payment_method || null,
            provider_payment_type: tx.provider_payment_type || null,
            virtual_account_bank: tx.virtual_account_bank || null,
            provider_response_received_at: tx.provider_response_received_at || null,
          });
        }
      }
    } catch (err) {
      if (err?.original?.code !== 'ER_NO_SUCH_TABLE' && err?.parent?.code !== 'ER_NO_SUCH_TABLE') {
        throw err;
      }
    }
  }

  const now = new Date();
  const formattedItems = rows.map((row) => {
    const summary = formatOrderSummary(row);
    const latest = latestByOrderId.get(row.id) || null;
    const displayPaymentStatus = deriveDisplayStatus(summary.status, latest);
    const activePending = isOrderActivePending(summary, latest, now);
    return {
      ...summary,
      payment_status: latest?.provider_status || latest?.status || null,
      provider_status: latest?.provider_status || null,
      display_payment_status: displayPaymentStatus,
      is_active_order: activePending,
      payment_method: latest?.payment_method || null,
      bank_name: latest?.virtual_account_bank || null,
      provider_payment_type: latest?.provider_payment_type || null,
      payment_verified_at: latest?.provider_response_received_at || null,
      subscription_activation_status:
        summary.status === ORDER_STATUSES.PAID
          ? 'active'
          : displayPaymentStatus === 'success'
            ? 'awaiting_verification'
            : 'not_applicable',
      latest_payment: latest,
    };
  });

  const activeOrder = formattedItems.find((item) => item.is_active_order) || null;

  return {
    items: formattedItems,
    active_order: activeOrder,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: count,
      total_pages: Math.max(1, Math.ceil(count / safeLimit)),
    },
  };
}

async function getUserOrderByNumber(userId, orderNumber) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createOrderError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }

  await expireStalePendingOrders(userId);

  const order = await SubscriptionOrder.findOne({
    where: { order_number: cleanNumber, user_id: Number(userId) },
  });
  if (!order) {
    throw createOrderError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
  }
  return order;
}

async function getUserOrderWithLatestPayment(userId, orderNumber) {
  const order = await getUserOrderByNumber(userId, orderNumber);
  let latestTx = null;
  try {
    latestTx = await PaymentTransaction.findOne({
      where: { subscription_order_id: order.id },
      order: [['id', 'DESC']],
    });
  } catch (err) {
    if (err?.original?.code !== 'ER_NO_SUCH_TABLE' && err?.parent?.code !== 'ER_NO_SUCH_TABLE') {
      throw err;
    }
  }
  return { order, latestTx };
}

async function cancelUserOrder(
  userId,
  orderNumber,
  { now = new Date(), envSource = process.env, httpClient = fetch } = {}
) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createOrderError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }

  const ts = new Date(now);
  let expiredDuringCheck = false;

  const phase1 = await sequelize.transaction(async (t) => {
    const order = await SubscriptionOrder.findOne({
      where: { order_number: cleanNumber, user_id: Number(userId) },
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!order) {
      throw createOrderError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
    }

    if (order.status === ORDER_STATUSES.PENDING && new Date(order.expires_at).getTime() <= ts.getTime()) {
      await order.update({ status: ORDER_STATUSES.EXPIRED, expired_at: ts }, { transaction: t });
      expiredDuringCheck = true;
      return { order };
    }

    if (order.status !== ORDER_STATUSES.PENDING) {
      throw createOrderError(
        `Pesanan dengan status "${order.status}" tidak dapat dibatalkan.`,
        409,
        'ORDER_NOT_CANCELLABLE'
      );
    }

    // Periksa apakah order memiliki sesi pembayaran Midtrans yang sedang berjalan atau masih aktif
    let latestTx = null;
    try {
      latestTx = await PaymentTransaction.findOne({
        where: { subscription_order_id: order.id },
        order: [['id', 'DESC']],
        lock: t.LOCK.UPDATE,
        transaction: t,
      });
    } catch (err) {
      // Jika tabel payment_transactions belum dimigrasi pada database lama, anggap tidak ada sesi Snap
      if (err?.original?.code !== 'ER_NO_SUCH_TABLE' && err?.parent?.code !== 'ER_NO_SUCH_TABLE') {
        throw err;
      }
    }

    if (latestTx) {
      const latestProviderStatus = String(latestTx.provider_status || '').trim().toLowerCase();
      if (SETTLED_PROVIDER_STATUSES.has(latestProviderStatus)) {
        throw createOrderError(
          'Pembayaran untuk pesanan ini sudah berhasil sehingga tidak dapat dibatalkan.',
          409,
          'PAYMENT_IN_PROGRESS_CANNOT_CANCEL'
        );
      }
      if (latestTx.status === 'initiated') {
        throw createOrderError(
          'Sesi pembayaran sedang dibuat pada Midtrans. Tunggu sebentar sebelum membatalkan invoice.',
          409,
          'PAYMENT_SESSION_IN_PROGRESS'
        );
      }
      if (latestTx.status === 'unknown') {
        throw createOrderError(
          'Status sesi pembayaran Midtrans sebelumnya belum pasti. Invoice tidak dapat dibatalkan sampai status dipastikan.',
          409,
          'PAYMENT_STATUS_UNCERTAIN'
        );
      }
      const hasSnapToken = Boolean(latestTx.snap_token);
      const hasProviderTxId = Boolean(latestTx.provider_transaction_id);
      const tokenStillActive =
        (latestTx.status === 'token_created' || (latestTx.status === 'pending' && hasSnapToken)) &&
        hasSnapToken &&
        (!latestTx.token_expires_at || new Date(latestTx.token_expires_at).getTime() > ts.getTime());

      if (tokenStillActive) {
        return {
          needsRemoteCancel: true,
          cancelMode: hasProviderTxId ? 'snap_with_provider_tx' : 'snap_session',
          orderId: order.id,
          txId: latestTx.id,
          snapToken: latestTx.snap_token,
          providerOrderId: latestTx.provider_order_id,
        };
      }

      const coreTxStillPending =
        latestTx.status === 'pending' &&
        Boolean(latestTx.payment_instruction_type) &&
        Boolean(latestTx.provider_order_id) &&
        (!latestTx.payment_expired_at || new Date(latestTx.payment_expired_at).getTime() > ts.getTime());

      if (coreTxStillPending) {
        return {
          needsRemoteCancel: true,
          cancelMode: 'core_api',
          orderId: order.id,
          txId: latestTx.id,
          providerOrderId: latestTx.provider_order_id,
        };
      }
    }

    if (latestTx) {
      await latestTx.update(
        {
          status: 'cancelled',
          provider_status: 'cancel',
          provider_response_received_at: ts,
        },
        { transaction: t }
      );
    }
    await order.update(
      {
        status: ORDER_STATUSES.CANCELLED,
        cancelled_at: ts,
      },
      { transaction: t }
    );
    return { needsRemoteCancel: false, order };
  });

  if (expiredDuringCheck) {
    throw createOrderError(
      'Invoice sudah melewati batas waktu (kedaluwarsa) dan tidak dapat dibatalkan.',
      409,
      'ORDER_EXPIRED'
    );
  }

  if (!phase1.needsRemoteCancel) {
    return formatOrderSummary(phase1.order);
  }

  // Batalkan transaksi pada Midtrans Sandbox sesuai jenis transaksi (Core API, Snap session, atau Snap dengan provider_transaction_id)
  const midtransCfg = requireMidtransConfig(envSource);
  let remote;
  if (phase1.cancelMode === 'core_api') {
    remote = await cancelCoreTransaction(phase1.providerOrderId, midtransCfg, httpClient);
  } else if (phase1.cancelMode === 'snap_with_provider_tx') {
    remote = await cancelCoreTransaction(phase1.providerOrderId, midtransCfg, httpClient);
    if (!remote.ok && !remote.inProgress && phase1.snapToken) {
      remote = await cancelSnapSession(phase1.snapToken, midtransCfg, httpClient);
    }
  } else {
    remote = await cancelSnapSession(phase1.snapToken, midtransCfg, httpClient);
  }

  if (remote.inProgress) {
    throw createOrderError(
      'Pembayaran sedang diproses atau sudah tercatat di Midtrans sehingga invoice tidak dapat dibatalkan.',
      409,
      'PAYMENT_IN_PROGRESS_CANNOT_CANCEL'
    );
  }

  if (!remote.ok || remote.uncertain) {
    throw createOrderError(
      'Gagal mengonfirmasi pembatalan sesi pembayaran ke Midtrans. Invoice tetap berstatus tertunda demi keamanan.',
      503,
      remote.errorCode || 'REMOTE_CANCEL_UNCERTAIN'
    );
  }

  // Hanya setelah pembatalan remote terkonfirmasi, tandai sesi & invoice dibatalkan secara atomik
  const finalized = await sequelize.transaction(async (t) => {
    const order = await SubscriptionOrder.findOne({
      where: { id: phase1.orderId, user_id: Number(userId) },
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!order || order.status !== ORDER_STATUSES.PENDING) {
      throw createOrderError('Status pesanan telah berubah sebelum pembatalan selesai.', 409, 'ORDER_NOT_CANCELLABLE');
    }

    const lockedTx = await PaymentTransaction.findByPk(phase1.txId, {
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    const lockedProv = String(lockedTx?.provider_status || '').trim().toLowerCase();
    if (SETTLED_PROVIDER_STATUSES.has(lockedProv)) {
      throw createOrderError(
        'Pembayaran telah terverifikasi berhasil sebelum pembatalan selesai.',
        409,
        'PAYMENT_IN_PROGRESS_CANNOT_CANCEL'
      );
    }

    const cancelledAt = new Date();
    await PaymentTransaction.update(
      {
        status: 'cancelled',
        provider_status: 'cancel',
        provider_response_received_at: cancelledAt,
      },
      { where: { id: phase1.txId }, transaction: t }
    );
    await order.update(
      { status: ORDER_STATUSES.CANCELLED, cancelled_at: cancelledAt },
      { transaction: t }
    );
    return order;
  });

  return formatOrderSummary(finalized);
}

module.exports = {
  ORDER_STATUSES,
  deriveDisplayStatus,
  isOrderActivePending,
  generateSecureOrderNumber,
  generateSecureInvoiceNumber,
  formatOrderSummary,
  buildInvoicePayload,
  expireStalePendingOrders,
  createSubscriptionOrder,
  listUserOrders,
  getUserOrderByNumber,
  getUserOrderWithLatestPayment,
  cancelUserOrder,
};
