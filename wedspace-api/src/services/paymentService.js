/**
 * Layanan Transaksi Pembayaran Midtrans Snap Sandbox WedSpace (Stage 13).
 *
 * Tanggung jawab:
 * - Membuat atau menggunakan ulang Snap Token secara aman (row-locking + validasi pemilik & expiry).
 * - Menyediakan ringkasan sesi pembayaran read-only untuk pemilik invoice.
 * - Tidak pernah mengaktifkan Premium atau mengubah `subscriptions` (tahap verifikasi ada di Stage 14).
 */
const { sequelize, User, SubscriptionOrder, PaymentTransaction } = require('../models');
const { requireMidtransConfig, SUPPORTED_PAYMENT_METHODS } = require('../config/midtrans');
const {
  ORDER_STATUSES,
  deriveDisplayStatus,
  isOrderActivePending,
} = require('./subscriptionOrderService');
const {
  processVerifiedPaymentStatus,
  validateMerchantId,
  normalizeMidtransProviderStatus: normalizeWebhookProviderStatus,
} = require('./paymentWebhookService');
const {
  generateProviderOrderId,
  buildSnapTransactionPayload,
  createSnapTransaction,
} = require('./midtransService');
const {
  renderOfficialQrDataUrl,
  buildCoreChargePayload,
  chargeCoreTransaction,
  getCoreTransactionStatus,
} = require('./midtransCoreService');

const PAYMENT_TX_STATUSES = {
  INITIATED: 'initiated',
  TOKEN_CREATED: 'token_created',
  PENDING: 'pending',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
};

function createPaymentError(message, status = 400, code = 'PAYMENT_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function formatPaymentSummary(tx) {
  if (!tx) return null;
  const t = typeof tx.toJSON === 'function' ? tx.toJSON() : tx;
  return {
    provider: t.provider,
    provider_order_id: t.provider_order_id,
    amount: Number(t.amount),
    currency: t.currency,
    status: t.status,
    has_active_token:
      t.status === PAYMENT_TX_STATUSES.TOKEN_CREATED &&
      Boolean(t.snap_token) &&
      Boolean(t.token_expires_at) &&
      new Date(t.token_expires_at).getTime() > Date.now(),
    token_created_at: t.token_created_at || null,
    token_expires_at: t.token_expires_at || null,
    error_code: t.error_code || null,
    created_at: t.created_at || t.createdAt || null,
  };
}

/**
 * Membuat atau mengambil ulang Snap Token untuk invoice pending milik WO.
 *
 * Alur aman terhadap konkurensi:
 * 1. Transaksi DB mengunci baris `SubscriptionOrder` (`FOR UPDATE`).
 * 2. Memverifikasi akun WO aktif, kepemilikan order, status `pending`, dan belum kedaluwarsa.
 * 3. Jika sudah ada sesi `token_created` yang masih berlaku -> kembalikan token tersebut (`reused: true`).
 * 4. Jika ada sesi `initiated` -> tolak dengan `409 PAYMENT_SESSION_IN_PROGRESS`.
 * 5. Jika ada sesi `unknown` -> tolak dengan `503 PAYMENT_STATUS_UNCERTAIN` (jangan retry buta).
 * 6. Sisipkan baris `PaymentTransaction` berstatus `initiated` + `provider_order_id` baru, commit lock,
 *    lalu panggil Midtrans di luar transaksi DB dan perbarui status sesuai hasil.
 */
async function createOrReuseSnapToken(
  userId,
  orderNumber,
  { envSource = process.env, now = new Date(), httpClient = fetch, paymentMethod = null } = {}
) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createPaymentError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }

  // Validasi konfigurasi Sandbox sebelum menyentuh DB (fail-fast 503 bila belum lengkap / production)
  const midtransCfg = requireMidtransConfig(envSource);
  let targetEnabledPayments = midtransCfg.enabledPayments;
  if (paymentMethod !== null && paymentMethod !== undefined && String(paymentMethod).trim() !== '') {
    const normalizedMethod = String(paymentMethod).trim().toLowerCase();
    if (!midtransCfg.enabledPayments.includes(normalizedMethod)) {
      throw createPaymentError(
        'Metode pembayaran yang dipilih tidak tersedia atau tidak diaktifkan pada konfigurasi server.',
        400,
        'INVALID_PAYMENT_METHOD'
      );
    }
    targetEnabledPayments = [normalizedMethod];
  }
  const ts = new Date(now);

  // Fase 1: Verifikasi kepemilikan, lifecycle, reuse, dan reservasi attempt dalam transaksi atomik
  const prep = await sequelize.transaction(async (t) => {
    const user = await User.findByPk(Number(userId), {
      attributes: ['id', 'role', 'is_active'],
      transaction: t,
    });
    if (!user) {
      throw createPaymentError('Akun pengguna tidak ditemukan.', 404, 'USER_NOT_FOUND');
    }
    if (user.is_active === false) {
      throw createPaymentError('Akun Anda sedang dinonaktifkan.', 403, 'ACCOUNT_INACTIVE');
    }
    if (user.role !== 'wo') {
      throw createPaymentError(
        'Pembayaran paket Premium hanya tersedia untuk akun Wedding Organizer.',
        403,
        'ADMIN_CANNOT_PURCHASE'
      );
    }

    const order = await SubscriptionOrder.findOne({
      where: { order_number: cleanNumber, user_id: user.id },
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!order) {
      throw createPaymentError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
    }

    // Jika order pending sudah melewati batas waktu, tandai expired secara atomik
    if (order.status === ORDER_STATUSES.PENDING && new Date(order.expires_at).getTime() <= ts.getTime()) {
      await order.update(
        { status: ORDER_STATUSES.EXPIRED, expired_at: ts },
        { transaction: t }
      );
      return { expiredNow: true };
    }

    if (order.status !== ORDER_STATUSES.PENDING) {
      throw createPaymentError(
        `Pesanan dengan status "${order.status}" tidak dapat dibayar.`,
        409,
        'ORDER_NOT_PAYABLE'
      );
    }

    const amount = Number(order.amount);
    if (!Number.isInteger(amount) || amount <= 0 || order.currency !== 'IDR') {
      throw createPaymentError('Snapshot harga pesanan tidak valid.', 409, 'ORDER_NOT_PAYABLE');
    }

    // Periksa transaksi pembayaran terbaru untuk order ini
    const latestTx = await PaymentTransaction.findOne({
      where: { subscription_order_id: order.id },
      order: [['id', 'DESC']],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });

    if (latestTx) {
      // Kedaluwarsakan token lama jika sudah lewat token_expires_at
      if (
        latestTx.status === PAYMENT_TX_STATUSES.TOKEN_CREATED &&
        latestTx.token_expires_at &&
        new Date(latestTx.token_expires_at).getTime() <= ts.getTime()
      ) {
        await latestTx.update({ status: PAYMENT_TX_STATUSES.EXPIRED }, { transaction: t });
      } else if (latestTx.status === PAYMENT_TX_STATUSES.TOKEN_CREATED && latestTx.snap_token) {
        return {
          reused: true,
          tx: latestTx,
          order,
        };
      } else if (latestTx.status === PAYMENT_TX_STATUSES.INITIATED) {
        throw createPaymentError(
          'Permintaan sesi pembayaran sedang diproses. Mohon tunggu beberapa saat.',
          409,
          'PAYMENT_SESSION_IN_PROGRESS'
        );
      } else if (latestTx.status === PAYMENT_TX_STATUSES.UNKNOWN) {
        throw createPaymentError(
          'Status percobaan pembayaran sebelumnya belum pasti akibat gangguan koneksi Midtrans. Silakan periksa kembali atau tunggu rekonsiliasi sebelum mencoba ulang.',
          503,
          'PAYMENT_STATUS_UNCERTAIN'
        );
      }
    }

    // Buat payload terlebih dahulu (memvalidasi sisa waktu expiry >= 1 menit)
    const providerOrderId = generateProviderOrderId(order.order_number, ts);
    const snapPayload = buildSnapTransactionPayload({
      order,
      providerOrderId,
      enabledPayments: targetEnabledPayments,
      now: ts,
    });

    const createdTx = await PaymentTransaction.create(
      {
        subscription_order_id: order.id,
        provider: 'midtrans',
        provider_order_id: providerOrderId,
        amount,
        currency: order.currency,
        status: PAYMENT_TX_STATUSES.INITIATED,
      },
      { transaction: t }
    );

    return {
      reused: false,
      txId: createdTx.id,
      providerOrderId,
      snapPayload,
      orderExpiresAt: order.expires_at,
    };
  });

  if (prep.expiredNow) {
    throw createPaymentError('Invoice sudah melewati batas waktu pembayaran.', 409, 'ORDER_EXPIRED');
  }

  if (prep.reused) {
    return {
      reused: true,
      snap_token: prep.tx.snap_token,
      redirect_url: prep.tx.redirect_url,
      provider_order_id: prep.tx.provider_order_id,
      token_expires_at: prep.tx.token_expires_at,
      environment: 'sandbox',
      payment: formatPaymentSummary(prep.tx),
    };
  }

  // Fase 2: Panggil Midtrans Snap Sandbox API di luar kunci transaksi DB
  const remote = await createSnapTransaction(prep.snapPayload, midtransCfg, httpClient);

  if (remote.ok) {
    const tokenCreatedAt = new Date();
    const tx = await PaymentTransaction.findByPk(prep.txId);
    await tx.update({
      status: PAYMENT_TX_STATUSES.TOKEN_CREATED,
      snap_token: remote.token,
      redirect_url: remote.redirectUrl,
      token_created_at: tokenCreatedAt,
      token_expires_at: prep.orderExpiresAt,
      error_code: null,
    });

    return {
      reused: false,
      snap_token: tx.snap_token,
      redirect_url: tx.redirect_url,
      provider_order_id: tx.provider_order_id,
      token_expires_at: tx.token_expires_at,
      environment: 'sandbox',
      payment: formatPaymentSummary(tx),
    };
  }

  // Timeout / error jaringan -> tandai `unknown`, JANGAN retry otomatis dengan provider_order_id sama
  if (remote.uncertain) {
    await PaymentTransaction.update(
      {
        status: PAYMENT_TX_STATUSES.UNKNOWN,
        error_code: remote.errorCode || 'MIDTRANS_API_TIMEOUT',
      },
      { where: { id: prep.txId } }
    );
    throw createPaymentError(
      'Koneksi ke Midtrans terputus sebelum konfirmasi diterima. Status sesi pembayaran belum pasti — jangan lakukan pembayaran ganda sebelum status dipastikan.',
      504,
      'PAYMENT_STATUS_UNCERTAIN'
    );
  }

  // Error definitif dari Midtrans API -> tandai `failed` agar percobaan baru nanti membuat `provider_order_id` baru
  await PaymentTransaction.update(
    {
      status: PAYMENT_TX_STATUSES.FAILED,
      error_code: remote.errorCode || 'MIDTRANS_API_ERROR',
    },
    { where: { id: prep.txId } }
  );
  throw createPaymentError(
    'Gagal membuat sesi pembayaran pada Midtrans Sandbox. Silakan coba lagi beberapa saat.',
    502,
    'MIDTRANS_API_ERROR'
  );
}

/**
 * Membaca status sesi pembayaran terbaru milik WO untuk satu order (read-only, tanpa secret).
 */
async function getOrderPaymentSummary(userId, orderNumber) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createPaymentError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }

  const order = await SubscriptionOrder.findOne({
    where: { order_number: cleanNumber, user_id: Number(userId) },
  });
  if (!order) {
    throw createPaymentError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
  }

  const latestTx = await PaymentTransaction.findOne({
    where: { subscription_order_id: order.id },
    order: [['id', 'DESC']],
  });

  return {
    order_number: order.order_number,
    invoice_number: order.invoice_number,
    order_status: order.status,
    environment: 'sandbox',
    payment: formatPaymentSummary(latestTx),
  };
}

function resolvePersistedBankName(tx) {
  const rawBank = String(tx?.virtual_account_bank || '').trim().toUpperCase();
  if (rawBank) return rawBank;
  const provType = String(tx?.provider_payment_type || '').trim().toLowerCase();
  if (provType === 'permata') return 'PERMATA';
  if (provType === 'echannel') return 'MANDIRI';
  return null;
}

function resolvePersistedMethodLabel(tx) {
  const code = String(tx?.payment_method || '').trim().toLowerCase();
  if (code && SUPPORTED_PAYMENT_METHODS[code]?.label) {
    return SUPPORTED_PAYMENT_METHODS[code].label;
  }
  const bank = resolvePersistedBankName(tx);
  if (bank) {
    if (bank === 'MANDIRI') return 'Mandiri Bill Payment';
    if (bank === 'CIMB') return 'CIMB Niaga Virtual Account';
    return `${bank} Virtual Account`;
  }
  const provType = String(tx?.provider_payment_type || '').trim().toLowerCase();
  if (provType === 'qris') return 'QRIS';
  if (provType === 'gopay') return 'GoPay';
  if (provType === 'shopeepay') return 'ShopeePay';
  if (provType === 'credit_card') return 'Kartu Kredit / Debit';
  return null;
}

async function formatPaymentInstructionsPayload(order, tx) {
  if (!tx) return null;
  const displayStatus = deriveDisplayStatus(order.status, tx);
  const isActivePayment = isOrderActivePending(order, tx);
  const qrDataUrl = isActivePayment && tx.qr_code_data ? await renderOfficialQrDataUrl(tx.qr_code_data) : null;
  const bankName = resolvePersistedBankName(tx);
  return {
    order_number: order.order_number,
    invoice_number: order.invoice_number,
    order_status: order.status,
    display_payment_status: displayStatus,
    is_active_payment: isActivePayment,
    amount: Number(order.amount),
    currency: order.currency,
    provider_order_id: tx.provider_order_id,
    payment_method: tx.payment_method || null,
    payment_method_label: resolvePersistedMethodLabel(tx),
    provider_payment_type: tx.provider_payment_type || null,
    provider_status: tx.provider_status || tx.status,
    instruction_type: tx.payment_instruction_type || null,
    qr_data_url: qrDataUrl,
    qr_code_url: isActivePayment ? tx.qr_code_url || null : null,
    va_number: isActivePayment ? tx.virtual_account_number || null : null,
    bank_name: bankName,
    payment_code: isActivePayment ? tx.payment_code || null : null,
    payment_url: isActivePayment ? tx.payment_url || null : null,
    expires_at: tx.payment_expired_at || order.expires_at,
    payment_verified_at: tx.provider_response_received_at || null,
  };
}

/**
 * Membuat atau menggunakan ulang transaksi Midtrans Core API untuk invoice pending milik WO.
 * Menjamin idempotensi via row lock (`FOR UPDATE`), validasi kepemilikan, allowlist metode,
 * dan tidak pernah mempercayai amount/status dari frontend.
 */
async function createOrReuseCorePayment(
  userId,
  orderNumber,
  { paymentMethod, cardTokenId = null, envSource = process.env, now = new Date(), httpClient = fetch } = {}
) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createPaymentError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }

  const midtransCfg = requireMidtransConfig(envSource);
  const normalizedMethod = String(paymentMethod || '').trim().toLowerCase();
  if (!normalizedMethod || !midtransCfg.enabledPayments.includes(normalizedMethod)) {
    throw createPaymentError(
      'Metode pembayaran yang dipilih tidak tersedia pada konfigurasi server.',
      400,
      'INVALID_PAYMENT_METHOD'
    );
  }

  const ts = new Date(now);

  const prep = await sequelize.transaction(async (t) => {
    const user = await User.findByPk(Number(userId), {
      attributes: ['id', 'role', 'is_active'],
      transaction: t,
    });
    if (!user) throw createPaymentError('Akun pengguna tidak ditemukan.', 404, 'USER_NOT_FOUND');
    if (user.is_active === false) throw createPaymentError('Akun Anda sedang dinonaktifkan.', 403, 'ACCOUNT_INACTIVE');
    if (user.role !== 'wo') {
      throw createPaymentError('Pembayaran paket Premium hanya tersedia untuk akun Wedding Organizer.', 403, 'ADMIN_CANNOT_PURCHASE');
    }

    const order = await SubscriptionOrder.findOne({
      where: { order_number: cleanNumber, user_id: user.id },
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!order) throw createPaymentError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');

    if (order.status === ORDER_STATUSES.PENDING && new Date(order.expires_at).getTime() <= ts.getTime()) {
      await order.update({ status: ORDER_STATUSES.EXPIRED, expired_at: ts }, { transaction: t });
      return { expiredNow: true };
    }
    if (order.status !== ORDER_STATUSES.PENDING) {
      throw createPaymentError(`Pesanan dengan status "${order.status}" tidak dapat dibayar.`, 409, 'ORDER_NOT_PAYABLE');
    }

    const latestTx = await PaymentTransaction.findOne({
      where: { subscription_order_id: order.id },
      order: [['id', 'DESC']],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });

    if (latestTx) {
      const latestDisplay = deriveDisplayStatus(order.status, latestTx);
      if (latestDisplay === 'success') {
        throw createPaymentError(
          'Pembayaran untuk pesanan ini sudah berhasil dan tidak dapat diproses ulang.',
          409,
          'ORDER_ALREADY_PAID'
        );
      }
      const expTime = latestTx.payment_expired_at || latestTx.token_expires_at;
      if (latestTx.status === PAYMENT_TX_STATUSES.PENDING && expTime && new Date(expTime).getTime() <= ts.getTime()) {
        await latestTx.update({ status: PAYMENT_TX_STATUSES.EXPIRED, provider_status: 'expire' }, { transaction: t });
      } else if (latestTx.status === PAYMENT_TX_STATUSES.PENDING && latestTx.payment_instruction_type) {
        return { reused: true, order, tx: latestTx };
      } else if (latestTx.status === PAYMENT_TX_STATUSES.INITIATED) {
        throw createPaymentError('Permintaan pembayaran sedang diproses. Mohon tunggu sebentar.', 409, 'PAYMENT_SESSION_IN_PROGRESS');
      } else if (latestTx.status === PAYMENT_TX_STATUSES.UNKNOWN) {
        throw createPaymentError(
          'Status percobaan pembayaran sebelumnya belum pasti akibat gangguan koneksi. Periksa status sebelum mencoba ulang.',
          503,
          'PAYMENT_STATUS_UNCERTAIN'
        );
      }
    }

    const providerOrderId = generateProviderOrderId(order.order_number, ts);
    const chargePayload = buildCoreChargePayload({
      order,
      providerOrderId,
      paymentMethod: normalizedMethod,
      cardTokenId,
      now: ts,
    });

    const createdTx = await PaymentTransaction.create(
      {
        subscription_order_id: order.id,
        provider: 'midtrans',
        provider_order_id: providerOrderId,
        amount: Number(order.amount),
        currency: order.currency,
        status: PAYMENT_TX_STATUSES.INITIATED,
        payment_method: normalizedMethod,
      },
      { transaction: t }
    );

    return {
      reused: false,
      txId: createdTx.id,
      order,
      chargePayload,
    };
  });

  if (prep.expiredNow) {
    throw createPaymentError('Invoice sudah melewati batas waktu pembayaran.', 409, 'ORDER_EXPIRED');
  }
  if (prep.reused) {
    return {
      reused: true,
      instruction: await formatPaymentInstructionsPayload(prep.order, prep.tx),
    };
  }

  const remote = await chargeCoreTransaction(
    prep.chargePayload,
    normalizedMethod,
    prep.order.expires_at,
    midtransCfg,
    httpClient
  );

  if (remote.ok && remote.parsed) {
    const tx = await PaymentTransaction.findByPk(prep.txId);
    await tx.update({
      status: PAYMENT_TX_STATUSES.PENDING,
      provider_transaction_id: remote.parsed.provider_transaction_id,
      provider_payment_type: remote.parsed.provider_payment_type,
      provider_status: remote.parsed.provider_status,
      payment_instruction_type: remote.parsed.payment_instruction_type,
      qr_code_url: remote.parsed.qr_code_url,
      qr_code_data: remote.parsed.qr_code_data,
      virtual_account_number: remote.parsed.virtual_account_number,
      virtual_account_bank: remote.parsed.virtual_account_bank,
      payment_code: remote.parsed.payment_code,
      payment_url: remote.parsed.payment_url,
      payment_expired_at: remote.parsed.payment_expired_at,
      provider_response_received_at: new Date(),
      error_code: null,
    });
    return {
      reused: false,
      instruction: await formatPaymentInstructionsPayload(prep.order, tx),
    };
  }

  if (remote.uncertain) {
    await PaymentTransaction.update(
      { status: PAYMENT_TX_STATUSES.UNKNOWN, error_code: remote.errorCode || 'MIDTRANS_API_TIMEOUT' },
      { where: { id: prep.txId } }
    );
    throw createPaymentError(
      'Koneksi ke Midtrans terputus sebelum konfirmasi diterima. Status pembayaran belum pasti.',
      504,
      'PAYMENT_STATUS_UNCERTAIN'
    );
  }

  await PaymentTransaction.update(
    { status: PAYMENT_TX_STATUSES.FAILED, error_code: remote.errorCode || 'MIDTRANS_CORE_API_ERROR' },
    { where: { id: prep.txId } }
  );

  const errorMessageMap = {
    MIDTRANS_PERMISSION_DENIED: 'Konfigurasi akses pembayaran belum memiliki izin yang diperlukan.',
    MIDTRANS_CHANNEL_NOT_ACTIVE: 'Metode pembayaran belum aktif pada akun merchant.',
    MIDTRANS_PAYMENT_METHOD_MISMATCH: 'Respons bank/metode dari penyedia pembayaran tidak sesuai dengan metode yang dipilih.',
    ORDER_ID_CONFLICT: 'Terjadi konflik ID transaksi. Silakan coba lagi.',
    INVALID_REQUEST_PAYLOAD: 'Permintaan transaksi pembayaran tidak valid.',
    MIDTRANS_PROVIDER_UNAVAILABLE: 'Layanan penyedia pembayaran sedang tidak tersedia. Silakan coba lagi nanti.',
  };
  const code = remote.errorCode || 'MIDTRANS_CORE_API_ERROR';
  throw createPaymentError(
    errorMessageMap[code] || 'Gagal membuat instruksi pembayaran melalui penyedia pembayaran.',
    code === 'INVALID_REQUEST_PAYLOAD' ? 400 : 502,
    code
  );
}

/**
 * Mengambil instruksi pembayaran Core API yang tersimpan milik WO (read-only, dilindungi kepemilikan).
 */
async function getOrderPaymentInstructions(userId, orderNumber) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createPaymentError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }
  const order = await SubscriptionOrder.findOne({
    where: { order_number: cleanNumber, user_id: Number(userId) },
  });
  if (!order) {
    throw createPaymentError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
  }
  const latestTx = await PaymentTransaction.findOne({
    where: { subscription_order_id: order.id },
    order: [['id', 'DESC']],
  });
  if (!latestTx || !latestTx.payment_instruction_type) {
    return {
      order_number: order.order_number,
      invoice_number: order.invoice_number,
      order_status: order.status,
      instruction: null,
    };
  }
  return {
    order_number: order.order_number,
    invoice_number: order.invoice_number,
    order_status: order.status,
    instruction: await formatPaymentInstructionsPayload(order, latestTx),
  };
}

function normalizeMidtransProviderStatus(transactionStatus, fraudStatus = null) {
  const txSt = String(transactionStatus || '').trim().toLowerCase();
  const frSt = String(fraudStatus || '').trim().toLowerCase();
  if (txSt === 'settlement') return 'settlement';
  if (txSt === 'capture') {
    if (frSt === 'challenge') return 'capture_challenge';
    if (frSt === 'deny') return 'deny';
    return 'capture_accept';
  }
  if (txSt === 'pending') return 'pending';
  if (txSt === 'expire') return 'expire';
  if (txSt === 'cancel') return 'cancel';
  if (txSt === 'deny' || txSt === 'failure') return 'deny';
  return txSt || 'pending';
}

function mapProviderStatusToDisplay(providerStatus, fallbackOrderStatus = 'pending') {
  const ps = String(providerStatus || '').trim().toLowerCase();
  if (ps === 'settlement' || ps === 'capture_accept') return 'success';
  if (ps === 'capture_challenge') return 'verifying';
  if (ps === 'pending') return 'pending';
  if (ps === 'expire') return 'expired';
  if (ps === 'cancel') return 'cancelled';
  if (ps === 'deny' || ps === 'failure') return 'failed';
  if (fallbackOrderStatus === 'paid') return 'success';
  if (fallbackOrderStatus === 'expired') return 'expired';
  if (fallbackOrderStatus === 'cancelled') return 'cancelled';
  if (fallbackOrderStatus === 'failed') return 'failed';
  return 'pending';
}

/**
 * Memeriksa status transaksi resmi langsung ke Midtrans Core API (`GET /v2/{order_id}/status`).
 * TIDAK pernah mengaktifkan Premium atau mengubah `subscriptions` (tahap Stage 14).
 */
const TERMINAL_CACHED_PROVIDER_STATUSES = new Set([
  'settlement',
  'capture_accept',
  'expire',
  'cancel',
  'deny',
  'failure',
  'refund',
  'chargeback',
]);

async function checkOrderPaymentStatus(
  userId,
  orderNumber,
  { envSource = process.env, httpClient = fetch, now = new Date() } = {}
) {
  const cleanNumber = String(orderNumber || '').trim();
  if (!cleanNumber || cleanNumber.length > 64) {
    throw createPaymentError('Nomor pesanan tidak valid.', 400, 'INVALID_ORDER_NUMBER');
  }
  const midtransCfg = requireMidtransConfig(envSource);
  const order = await SubscriptionOrder.findOne({
    where: { order_number: cleanNumber, user_id: Number(userId) },
  });
  if (!order) {
    throw createPaymentError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
  }
  const latestTx = await PaymentTransaction.findOne({
    where: { subscription_order_id: order.id },
    order: [['id', 'DESC']],
  });
  if (!latestTx) {
    return {
      order_number: order.order_number,
      order_status: order.status,
      provider_status: null,
      display_payment_status: mapProviderStatusToDisplay(null, order.status),
      checked_via_provider: false,
    };
  }

  const tsNow = new Date(now);
  const persistedProviderStatus = String(latestTx.provider_status || '').trim().toLowerCase();
  const isAlreadyTerminal =
    order.status !== ORDER_STATUSES.PENDING &&
    TERMINAL_CACHED_PROVIDER_STATUSES.has(persistedProviderStatus);

  // Hindari panggilan Midtrans & lock FOR UPDATE yang tidak perlu untuk order yang sudah final
  if (isAlreadyTerminal) {
    const displayStatus = mapProviderStatusToDisplay(persistedProviderStatus, order.status);
    const activationStatus =
      order.status === ORDER_STATUSES.PAID && order.entitlement_applied_at
        ? 'active'
        : displayStatus === 'success'
          ? 'awaiting_verification'
          : 'not_applicable';
    return {
      order_number: order.order_number,
      order_status: order.status,
      provider_order_id: latestTx.provider_order_id,
      provider_status: persistedProviderStatus,
      display_payment_status: displayStatus,
      is_active_order: isOrderActivePending(order, latestTx, tsNow),
      payment_method: latestTx.payment_method || null,
      bank_name: resolvePersistedBankName(latestTx),
      settlement_time: latestTx.settlement_time || null,
      payment_verified_at: latestTx.provider_response_received_at || null,
      subscription_activation_status: activationStatus,
      activation_result: order.entitlement_applied_at ? 'already_activated' : 'cached_terminal',
      subscription_updated: false,
      checked_via_provider: false,
    };
  }

  // Cooldown singkat sisi server (default 3 detik) untuk mencegah amplifikasi request & lock FOR UPDATE
  const cooldownMs = Number(envSource.PAYMENT_STATUS_POLL_COOLDOWN_MS ?? 3000);
  if (
    Number.isFinite(cooldownMs) &&
    cooldownMs > 0 &&
    latestTx.provider_response_received_at &&
    tsNow.getTime() - new Date(latestTx.provider_response_received_at).getTime() < cooldownMs
  ) {
    const displayStatus = mapProviderStatusToDisplay(persistedProviderStatus, order.status);
    return {
      order_number: order.order_number,
      order_status: order.status,
      provider_order_id: latestTx.provider_order_id,
      provider_status: persistedProviderStatus || 'pending',
      display_payment_status: displayStatus,
      is_active_order: isOrderActivePending(order, latestTx, tsNow),
      payment_method: latestTx.payment_method || null,
      bank_name: resolvePersistedBankName(latestTx),
      settlement_time: latestTx.settlement_time || null,
      payment_verified_at: latestTx.provider_response_received_at,
      subscription_activation_status: 'not_applicable',
      activation_result: 'cooldown_cached',
      subscription_updated: false,
      checked_via_provider: false,
    };
  }

  const remote = await getCoreTransactionStatus(latestTx.provider_order_id, midtransCfg, httpClient);
  if (!remote.ok) {
    throw createPaymentError(
      remote.errorCode === 'MIDTRANS_CORE_API_ACCESS_DENIED'
        ? 'Midtrans Core API Status belum dapat diakses pada akun Midtrans ini (HTTP 403).'
        : 'Gagal memeriksa status transaksi dari Midtrans.',
      502,
      remote.errorCode || 'MIDTRANS_STATUS_ERROR'
    );
  }

  // Pastikan response provider benar-benar cocok dengan provider_order_id transaksi milik order ini
  if (!remote.orderId || remote.orderId !== latestTx.provider_order_id) {
    throw createPaymentError('Respons status penyedia tidak cocok dengan ID transaksi pesanan.', 502, 'MIDTRANS_ORDER_MISMATCH');
  }

  // Validasi fail-closed merchant_id bila MIDTRANS_MERCHANT_ID dikonfigurasi
  const merchantCheck = validateMerchantId(midtransCfg.merchantId, remote.merchantId);
  if (!merchantCheck.valid) {
    throw createPaymentError(
      merchantCheck.reason === 'merchant_id_missing'
        ? 'Merchant ID tidak disertakan pada respons status Midtrans.'
        : 'Merchant ID pada respons status Midtrans tidak sesuai konfigurasi.',
      502,
      merchantCheck.reason === 'merchant_id_missing' ? 'PROVIDER_MERCHANT_MISSING' : 'PROVIDER_MERCHANT_MISMATCH'
    );
  }

  // Delegasikan seluruh pemrosesan status & aktivasi Premium terverifikasi ke layanan terpusat (Stage 14C/14D)
  const synced = await processVerifiedPaymentStatus({
    orderId: order.id,
    txId: latestTx.id,
    providerResponse: remote,
    source: 'polling',
    now: tsNow,
    expectedMerchantId: midtransCfg.merchantId,
  });

  const activationStatus =
    synced.order.status === ORDER_STATUSES.PAID && synced.order.entitlement_applied_at
      ? 'active'
      : synced.displayStatus === 'success'
        ? 'awaiting_verification'
        : 'not_applicable';

  return {
    order_number: synced.order.order_number,
    order_status: synced.order.status,
    provider_order_id: synced.tx.provider_order_id,
    provider_status: synced.providerStatus,
    display_payment_status: synced.displayStatus,
    is_active_order: isOrderActivePending(synced.order, synced.tx, tsNow),
    payment_method: synced.tx.payment_method || null,
    bank_name: resolvePersistedBankName(synced.tx),
    settlement_time: remote.settlementTime,
    payment_verified_at: synced.verifiedAt,
    subscription_activation_status: activationStatus,
    activation_result: synced.activationResult,
    subscription_updated: Boolean(synced.subscriptionUpdated),
    checked_via_provider: true,
  };
}

module.exports = {
  PAYMENT_TX_STATUSES,
  formatPaymentSummary,
  createOrReuseSnapToken,
  createOrReuseCorePayment,
  getOrderPaymentInstructions,
  checkOrderPaymentStatus,
  getOrderPaymentSummary,
};
