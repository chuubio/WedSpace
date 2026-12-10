/**
 * Layanan Webhook Notifikasi Midtrans & Aktivasi Premium Otomatis (Stage 14).
 *
 * Prinsip keamanan & keandalan:
 * - Verifikasi signature SHA-512 timing-safe memakai `MIDTRANS_SIGNATURE_SECRET_KEY`
 *   (Access Keys Midtrans pasca 28 Okt 2026; tidak pernah fallback diam-diam ke Server Key).
 * - Verifikasi independen server-to-server melalui `GET /v2/{order_id}/status` (Midtrans Core API).
 * - Pemrosesan status terpusat & atomik (`sequelize.transaction` + `FOR UPDATE` row lock).
 * - Idempotensi penuh: aktivasi dan reversal masing-masing hanya dapat terjadi sekali per order.
 * - Menggunakan ulang helper kalender `calculateSubscriptionPeriod` & model `Subscription`/`SubscriptionOrder`/`PaymentTransaction`.
 * - Tidak pernah mencatat Server Key, Signature Secret Key, atau header autentikasi ke log.
 */
const crypto = require('node:crypto');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, SubscriptionOrder, PaymentTransaction } = require('../models');
const { PAKET, STATUS_LANGGANAN } = require('../config/subscription');
const { requireMidtransWebhookConfig } = require('../config/midtrans');
const { calculateSubscriptionPeriod } = require('../utils/subscriptionCalendar');
const { ORDER_STATUSES, deriveDisplayStatus, isOrderActivePending } = require('./subscriptionOrderService');
const { getCoreTransactionStatus } = require('./midtransCoreService');

const TERMINAL_PROVIDER_STATUSES = Object.freeze(
  new Set(['settlement', 'capture_accept', 'expire', 'cancel', 'deny', 'failure', 'refund', 'chargeback'])
);
const REVERSAL_PROVIDER_STATUSES = Object.freeze(
  new Set(['deny', 'cancel', 'failure', 'refund', 'chargeback'])
);
const QUALIFYING_SUCCESS_STATUSES = Object.freeze(new Set(['settlement', 'capture_accept']));

function createWebhookError(message, status = 400, code = 'WEBHOOK_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Menghitung signature Midtrans sesuai dokumentasi Access Keys terkini:
 * SHA512(order_id + status_code + gross_amount + MIDTRANS_SIGNATURE_SECRET_KEY)
 */
function computeMidtransSignature({ orderId, statusCode, grossAmount, signatureSecretKey }) {
  const input = `${String(orderId)}${String(statusCode)}${String(grossAmount)}${String(signatureSecretKey)}`;
  return crypto.createHash('sha512').update(input, 'utf8').digest('hex');
}

/**
 * Memverifikasi signature_key secara timing-safe terhadap hash SHA-512 yang diharapkan.
 */
function verifyMidtransSignature({ orderId, statusCode, grossAmount, signatureKey, signatureSecretKey }) {
  if (!signatureSecretKey || !signatureKey) return false;
  const incoming = String(signatureKey).trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(incoming)) return false;

  const expected = computeMidtransSignature({
    orderId,
    statusCode,
    grossAmount,
    signatureSecretKey,
  });

  const expectedBuf = Buffer.from(expected, 'hex');
  const incomingBuf = Buffer.from(incoming, 'hex');
  if (expectedBuf.length !== incomingBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, incomingBuf);
}

/**
 * Normalisasi status transaksi Midtrans secara terpusat (Stage 14C).
 * Catatan penting: `capture` hanya dianggap sukses jika `fraud_status === 'accept'`;
 * `challenge` TIDAK pernah dianggap pembayaran berhasil.
 */
function normalizeMidtransProviderStatus(transactionStatus, fraudStatus = null) {
  const txSt = String(transactionStatus || '').trim().toLowerCase();
  const frSt = String(fraudStatus || '').trim().toLowerCase();

  if (txSt === 'settlement') return 'settlement';
  if (txSt === 'capture') {
    if (frSt === 'accept') return 'capture_accept';
    if (frSt === 'deny') return 'deny';
    // challenge atau fraud_status kosong pada capture -> tunggu verifikasi, JANGAN aktivasi
    return 'capture_challenge';
  }
  if (txSt === 'pending') return 'pending';
  if (txSt === 'expire') return 'expire';
  if (txSt === 'cancel') return 'cancel';
  if (txSt === 'deny') return 'deny';
  if (txSt === 'failure') return 'failure';
  if (txSt === 'refund' || txSt === 'partial_refund') return 'refund';
  if (txSt === 'chargeback' || txSt === 'partial_chargeback') return 'chargeback';
  return txSt || 'pending';
}

function parseGrossAmount(rawAmount) {
  if (rawAmount === undefined || rawAmount === null) return null;
  const str = String(rawAmount).trim();
  if (!str || !/^\d+(\.\d{1,2})?$/.test(str)) return null;
  const num = Number(str);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseSettlementTime(settlementTimeStr, fallbackDate = new Date()) {
  if (settlementTimeStr) {
    const normalized = String(settlementTimeStr).trim();
    const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(normalized)
      ? normalized.replace(' ', 'T') + '+07:00'
      : normalized;
    const d = new Date(isoCandidate);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(fallbackDate);
}

function mapProviderToOrderStatus(providerStatus) {
  if (providerStatus === 'expire') return ORDER_STATUSES.EXPIRED;
  if (providerStatus === 'cancel') return ORDER_STATUSES.CANCELLED;
  if (
    providerStatus === 'deny' ||
    providerStatus === 'failure' ||
    providerStatus === 'refund' ||
    providerStatus === 'chargeback'
  ) {
    return ORDER_STATUSES.FAILED;
  }
  return null;
}

function mapProviderToTxStatus(providerStatus) {
  if (providerStatus === 'expire') return 'expired';
  if (providerStatus === 'cancel') return 'cancelled';
  if (
    providerStatus === 'deny' ||
    providerStatus === 'failure' ||
    providerStatus === 'refund' ||
    providerStatus === 'chargeback'
  ) {
    return 'failed';
  }
  return null;
}

/**
 * Validasi fail-closed untuk `merchant_id` Midtrans.
 * Jika `expectedMerchantId` dikonfigurasi pada server, respons penyedia WAJIB
 * menyertakan `merchant_id` non-kosong yang cocok persis.
 */
function validateMerchantId(expectedMerchantId, actualMerchantId) {
  const expected = typeof expectedMerchantId === 'string' ? expectedMerchantId.trim() : '';
  if (!expected) {
    return { valid: true, reason: null };
  }
  const actual = typeof actualMerchantId === 'string' ? actualMerchantId.trim() : '';
  if (!actual) {
    return { valid: false, reason: 'merchant_id_missing' };
  }
  if (actual !== expected) {
    return { valid: false, reason: 'merchant_id_mismatch' };
  }
  return { valid: true, reason: null };
}

/**
 * Memeriksa apakah respons GET Status Midtrans memenuhi seluruh syarat ketat aktivasi Premium (Stage 14D).
 */
function canActivatePremiumFromProviderResponse(
  lockedOrder,
  lockedTx,
  user,
  providerResponse,
  nextProviderStatus,
  expectedMerchantId = null
) {
  if (!QUALIFYING_SUCCESS_STATUSES.has(nextProviderStatus)) {
    return { eligible: false, reason: 'status_not_qualifying' };
  }
  if (!user || user.role !== 'wo') {
    return { eligible: false, reason: 'user_not_wo' };
  }
  const sc = String(providerResponse?.statusCode || '').trim();
  if (sc !== '200' && sc !== '201') {
    return { eligible: false, reason: 'provider_status_code_invalid' };
  }
  if (!providerResponse?.orderId || providerResponse.orderId !== lockedTx.provider_order_id) {
    return { eligible: false, reason: 'provider_order_id_missing_or_mismatch' };
  }
  const merchantCheck = validateMerchantId(expectedMerchantId, providerResponse?.merchantId);
  if (!merchantCheck.valid) {
    return { eligible: false, reason: merchantCheck.reason };
  }
  const parsedAmount = parseGrossAmount(providerResponse?.grossAmount);
  if (parsedAmount === null || parsedAmount !== Number(lockedOrder.amount)) {
    return { eligible: false, reason: 'amount_missing_or_mismatch' };
  }
  const currency = String(providerResponse?.currency || '').trim().toUpperCase();
  if (!currency || currency !== String(lockedOrder.currency || 'IDR').toUpperCase()) {
    return { eligible: false, reason: 'currency_missing_or_mismatch' };
  }
  if (
    lockedTx.provider_transaction_id &&
    providerResponse?.transactionId &&
    providerResponse.transactionId !== lockedTx.provider_transaction_id
  ) {
    return { eligible: false, reason: 'transaction_id_mismatch' };
  }
  return { eligible: true, reason: null };
}

/**
 * Rekonsiliasi langganan ketika order yang sebelumnya sudah mengaktifkan Premium
 * mengalami reversal terkonfirmasi dari Midtrans (`deny`, `cancel`, `refund`, `chargeback`, `failure`).
 *
 * Kebijakan Stage 14E:
 * - Tidak pernah mencabut Premium jika masih ada order `paid` lain milik user yang valid
 *   (tidak di-reverse) dan mencakup periode aktif (`entitlement_period_end > now`).
 * - Jika ada order valid lain -> sesuaikan `expires_at` & `billing_cycle` ke order valid terjauh.
 * - Jika tidak ada order valid lain -> tandai langganan `cancelled` dengan `expires_at = now`
 *   sehingga `getUserPlan` kembali ke `free` sambil mempertahankan histori transaksi.
 */
async function reconcileSubscriptionAfterReversal(userId, reversedOrderId, now, transaction) {
  const otherValidOrders = await SubscriptionOrder.findAll({
    where: {
      user_id: userId,
      id: { [Op.ne]: reversedOrderId },
      status: ORDER_STATUSES.PAID,
      entitlement_applied_at: { [Op.ne]: null },
      entitlement_reversed_at: null,
      entitlement_period_end: { [Op.gt]: now },
    },
    order: [['entitlement_period_end', 'DESC'], ['id', 'DESC']],
    transaction,
  });

  const subRow = await Subscription.findOne({
    where: { user_id: userId },
    order: [['id', 'DESC']],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });

  if (!subRow) {
    return { action: 'no_subscription_row', activeRemaining: false };
  }

  if (otherValidOrders.length > 0) {
    const covering = otherValidOrders[0];
    await subRow.update(
      {
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
        billing_cycle: covering.billing_cycle,
        expires_at: covering.entitlement_period_end,
      },
      { transaction }
    );
    return {
      action: 'adjusted_to_remaining_paid_order',
      activeRemaining: true,
      coveringOrderNumber: covering.order_number,
      adjustedExpiresAt: covering.entitlement_period_end,
    };
  }

  await subRow.update(
    {
      status: STATUS_LANGGANAN.CANCELLED,
      expires_at: now,
    },
    { transaction }
  );
  return {
    action: 'revoked_no_remaining_paid_order',
    activeRemaining: false,
  };
}

/**
 * Pemroses status pembayaran terverifikasi secara terpusat & atomik (Stage 14C/14D/14E).
 * Digunakan bersama oleh webhook notifikasi Midtrans dan endpoint `payment-status` polling.
 */
async function processVerifiedPaymentStatus({
  orderId,
  txId,
  providerResponse,
  source = 'polling',
  now = new Date(),
  expectedMerchantId = undefined,
}) {
  const effectiveExpectedMerchantId =
    expectedMerchantId === undefined
      ? String(process.env.MIDTRANS_MERCHANT_ID || '').trim() || null
      : expectedMerchantId;
  const ts = new Date(now);
  const nextProviderStatus = normalizeMidtransProviderStatus(
    providerResponse?.transactionStatus,
    providerResponse?.fraudStatus
  );

  return sequelize.transaction(async (t) => {
    const lockedOrder = await SubscriptionOrder.findByPk(orderId, {
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!lockedOrder) {
      throw createWebhookError('Pesanan langganan tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
    }

    // Kunci baris User untuk menyerialisasi seluruh operasi aktivasi/perpanjangan/rekonsiliasi user ini
    const user = await User.findByPk(lockedOrder.user_id, {
      attributes: ['id', 'role', 'is_active'],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });

    const lockedTx = await PaymentTransaction.findByPk(txId, {
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!lockedTx) {
      throw createWebhookError('Transaksi pembayaran tidak ditemukan.', 404, 'PAYMENT_TX_NOT_FOUND');
    }

    const prevProviderStatus = String(lockedTx.provider_status || '').trim().toLowerCase();
    const prevDisplayStatus = deriveDisplayStatus(lockedOrder.status, lockedTx);

    const txUpdates = {};
    if (source === 'webhook') {
      txUpdates.last_notification_at = ts;
    }
    if (providerResponse?.transactionId && !lockedTx.provider_transaction_id) {
      txUpdates.provider_transaction_id = providerResponse.transactionId;
    }

    // 1. Stale `pending` tidak boleh menurunkan status terminal yang sudah terverifikasi
    const isTerminalPrev =
      TERMINAL_PROVIDER_STATUSES.has(prevProviderStatus) ||
      lockedOrder.status !== ORDER_STATUSES.PENDING;

    if (isTerminalPrev && nextProviderStatus === 'pending') {
      if (Object.keys(txUpdates).length > 0) {
        await lockedTx.update(txUpdates, { transaction: t });
      }
      const displayStatus = deriveDisplayStatus(lockedOrder.status, lockedTx);
      return {
        order: lockedOrder,
        tx: lockedTx,
        providerStatus: prevProviderStatus || nextProviderStatus,
        displayStatus,
        activationResult: lockedOrder.entitlement_applied_at ? 'already_activated' : 'ignored_stale_pending',
        subscriptionUpdated: false,
        verifiedAt: lockedTx.provider_response_received_at || ts,
      };
    }

    // 2. Pembayaran terverifikasi berhasil (`settlement` / `capture_accept`)
    if (QUALIFYING_SUCCESS_STATUSES.has(nextProviderStatus)) {
      const settledAt = parseSettlementTime(providerResponse?.settlementTime, ts);
      txUpdates.provider_status = nextProviderStatus;
      txUpdates.provider_response_received_at = ts;
      if (!lockedTx.settlement_time) {
        txUpdates.settlement_time = settledAt;
      }

      // Idempotensi: jika entitlement sudah pernah diterapkan untuk order ini, jangan perpanjang lagi
      if (lockedOrder.entitlement_applied_at) {
        await lockedTx.update(txUpdates, { transaction: t });
        return {
          order: lockedOrder,
          tx: lockedTx,
          providerStatus: nextProviderStatus,
          displayStatus: 'success',
          activationResult: 'already_activated',
          subscriptionUpdated: false,
          verifiedAt: ts,
        };
      }

      const eligibility = canActivatePremiumFromProviderResponse(
        lockedOrder,
        lockedTx,
        user,
        providerResponse,
        nextProviderStatus,
        effectiveExpectedMerchantId
      );

      if (!eligibility.eligible) {
        await lockedTx.update(txUpdates, { transaction: t });
        return {
          order: lockedOrder,
          tx: lockedTx,
          providerStatus: nextProviderStatus,
          displayStatus: deriveDisplayStatus(lockedOrder.status, lockedTx),
          activationResult: `skipped:${eligibility.reason}`,
          subscriptionUpdated: false,
          verifiedAt: ts,
        };
      }

      // Aktivasi / perpanjangan Premium otomatis menggunakan helper kalender eksisting
      const currentSub = await Subscription.findOne({
        where: { user_id: lockedOrder.user_id },
        order: [['id', 'DESC']],
        lock: t.LOCK.UPDATE,
        transaction: t,
      });

      const calc = calculateSubscriptionPeriod(currentSub, settledAt, lockedOrder.billing_cycle);
      const subData = {
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
        billing_cycle: calc.billingCycle,
        source: 'midtrans',
        started_at: calc.isEarlyRenewal && currentSub?.started_at ? currentSub.started_at : calc.periodStart,
        expires_at: calc.periodEnd,
      };

      let updatedSub;
      if (currentSub) {
        await currentSub.update(subData, { transaction: t });
        updatedSub = currentSub;
      } else {
        updatedSub = await Subscription.create(
          { user_id: lockedOrder.user_id, ...subData },
          { transaction: t }
        );
      }

      await lockedOrder.update(
        {
          status: ORDER_STATUSES.PAID,
          paid_at: settledAt,
          entitlement_applied_at: ts,
          entitlement_period_start: calc.periodStart,
          entitlement_period_end: calc.periodEnd,
        },
        { transaction: t }
      );
      await lockedTx.update(txUpdates, { transaction: t });

      return {
        order: lockedOrder,
        tx: lockedTx,
        subscription: updatedSub,
        providerStatus: nextProviderStatus,
        displayStatus: 'success',
        activationResult: calc.isEarlyRenewal ? 'extended' : 'activated',
        subscriptionUpdated: true,
        periodStart: calc.periodStart,
        periodEnd: calc.periodEnd,
        verifiedAt: ts,
      };
    }

    // 3. Reversal terkonfirmasi dari provider setelah order sebelumnya sudah mengaktifkan Premium (Stage 14E)
    if (REVERSAL_PROVIDER_STATUSES.has(nextProviderStatus) && lockedOrder.entitlement_applied_at) {
      txUpdates.provider_status = nextProviderStatus;
      txUpdates.provider_response_received_at = ts;
      const mappedTxSt = mapProviderToTxStatus(nextProviderStatus);
      if (mappedTxSt) txUpdates.status = mappedTxSt;

      if (lockedOrder.entitlement_reversed_at) {
        await lockedTx.update(txUpdates, { transaction: t });
        return {
          order: lockedOrder,
          tx: lockedTx,
          providerStatus: nextProviderStatus,
          displayStatus: deriveDisplayStatus(lockedOrder.status, lockedTx),
          activationResult: 'already_reversed',
          subscriptionUpdated: false,
          verifiedAt: ts,
        };
      }

      const mappedOrderSt = mapProviderToOrderStatus(nextProviderStatus) || ORDER_STATUSES.FAILED;
      const orderUpdates = {
        status: mappedOrderSt,
        entitlement_reversed_at: ts,
        entitlement_reversal_reason: `provider_reversal:${nextProviderStatus}`,
      };
      if (mappedOrderSt === ORDER_STATUSES.CANCELLED && !lockedOrder.cancelled_at) {
        orderUpdates.cancelled_at = ts;
      }

      await lockedOrder.update(orderUpdates, { transaction: t });
      await lockedTx.update(txUpdates, { transaction: t });

      const reconciliation = await reconcileSubscriptionAfterReversal(
        lockedOrder.user_id,
        lockedOrder.id,
        ts,
        t
      );

      return {
        order: lockedOrder,
        tx: lockedTx,
        providerStatus: nextProviderStatus,
        displayStatus: deriveDisplayStatus(lockedOrder.status, lockedTx),
        activationResult: `reversed:${reconciliation.action}`,
        reconciliation,
        subscriptionUpdated: true,
        verifiedAt: ts,
      };
    }

    // 4. Transisi status non-settlement lainnya (pending, capture_challenge, expire, cancel, deny, failure, refund, chargeback)
    if (prevProviderStatus !== nextProviderStatus) {
      txUpdates.provider_status = nextProviderStatus;
      txUpdates.provider_response_received_at = ts;
    } else if (!lockedTx.provider_response_received_at) {
      txUpdates.provider_response_received_at = ts;
    }

    const mappedTxStatus = mapProviderToTxStatus(nextProviderStatus);
    if (mappedTxStatus && lockedTx.status !== mappedTxStatus) {
      txUpdates.status = mappedTxStatus;
    }

    const mappedOrderStatus = mapProviderToOrderStatus(nextProviderStatus);
    if (mappedOrderStatus && lockedOrder.status === ORDER_STATUSES.PENDING) {
      const orderUpdates = { status: mappedOrderStatus };
      if (mappedOrderStatus === ORDER_STATUSES.EXPIRED) orderUpdates.expired_at = ts;
      if (mappedOrderStatus === ORDER_STATUSES.CANCELLED) orderUpdates.cancelled_at = ts;
      await lockedOrder.update(orderUpdates, { transaction: t });
    }

    if (Object.keys(txUpdates).length > 0) {
      await lockedTx.update(txUpdates, { transaction: t });
    }

    const finalDisplay = deriveDisplayStatus(lockedOrder.status, lockedTx);
    return {
      order: lockedOrder,
      tx: lockedTx,
      providerStatus: lockedTx.provider_status || nextProviderStatus,
      displayStatus: finalDisplay,
      activationResult: 'not_applicable',
      subscriptionUpdated: false,
      verifiedAt: lockedTx.provider_response_received_at || ts,
    };
  });
}

/**
 * Handler utama Webhook Notifikasi Midtrans (`POST /api/payments/midtrans/notification`).
 * Menjalankan seluruh rangkaian verifikasi Stage 14A -> 14B -> 14C -> 14D -> 14E.
 */
async function handleMidtransNotification(
  payload,
  { envSource = process.env, httpClient = fetch, now = new Date() } = {}
) {
  // 1. Validasi konfigurasi Signature Secret Key (fail-closed 503 bila belum diisi)
  const cfg = requireMidtransWebhookConfig(envSource);

  // 2. Validasi struktur dasar payload notifikasi
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw createWebhookError('Payload notifikasi Midtrans tidak valid.', 400, 'INVALID_NOTIFICATION_PAYLOAD');
  }

  const orderId = typeof payload.order_id === 'string' ? payload.order_id.trim() : '';
  const statusCode =
    payload.status_code !== undefined && payload.status_code !== null
      ? String(payload.status_code).trim()
      : '';
  const grossAmountRaw =
    payload.gross_amount !== undefined && payload.gross_amount !== null
      ? String(payload.gross_amount).trim()
      : '';
  const signatureKey = typeof payload.signature_key === 'string' ? payload.signature_key.trim() : '';

  if (!orderId || !statusCode || !grossAmountRaw || !signatureKey) {
    throw createWebhookError(
      'Field wajib notifikasi Midtrans (order_id, status_code, gross_amount, signature_key) tidak lengkap.',
      400,
      'MISSING_NOTIFICATION_FIELDS'
    );
  }

  // 3. Verifikasi kriptografis signature_key memakai MIDTRANS_SIGNATURE_SECRET_KEY
  const signatureOk = verifyMidtransSignature({
    orderId,
    statusCode,
    grossAmount: grossAmountRaw,
    signatureKey,
    signatureSecretKey: cfg.signatureSecretKey,
  });
  if (!signatureOk) {
    console.warn(`[webhook:midtrans] Signature tidak valid untuk provider_order_id=${orderId}`);
    throw createWebhookError('Signature notifikasi Midtrans tidak valid.', 403, 'INVALID_SIGNATURE');
  }

  // 4. Validasi fail-closed merchant_id bila dikonfigurasi pada server
  const notifMerchantId = typeof payload.merchant_id === 'string' ? payload.merchant_id.trim() : '';
  const notifMerchantCheck = validateMerchantId(cfg.merchantId, notifMerchantId);
  if (!notifMerchantCheck.valid) {
    console.warn(`[webhook:midtrans] Validasi Merchant ID gagal (${notifMerchantCheck.reason}) untuk provider_order_id=${orderId}`);
    throw createWebhookError(
      notifMerchantCheck.reason === 'merchant_id_missing'
        ? 'Merchant ID wajib disertakan pada notifikasi Midtrans.'
        : 'Merchant ID notifikasi tidak sesuai konfigurasi.',
      422,
      notifMerchantCheck.reason === 'merchant_id_missing' ? 'MERCHANT_ID_MISSING' : 'MERCHANT_MISMATCH'
    );
  }

  // 5. Cari PaymentTransaction & SubscriptionOrder lokal berdasarkan provider_order_id
  const localTx = await PaymentTransaction.findOne({
    where: { provider_order_id: orderId },
  });
  if (!localTx) {
    console.warn(`[webhook:midtrans] Transaksi lokal tidak ditemukan untuk provider_order_id=${orderId}`);
    throw createWebhookError('Transaksi pembayaran tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
  }

  const localOrder = await SubscriptionOrder.findByPk(localTx.subscription_order_id);
  if (!localOrder) {
    throw createWebhookError('Pesanan langganan terkait tidak ditemukan.', 404, 'ORDER_NOT_FOUND');
  }

  // 6. Validasi nominal, mata uang, dan transaction_id pada payload notifikasi
  const notifAmount = parseGrossAmount(grossAmountRaw);
  if (notifAmount === null || notifAmount !== Number(localOrder.amount)) {
    console.warn(
      `[webhook:midtrans] Nominal tidak cocok untuk order=${localOrder.order_number} provider_order_id=${orderId}`
    );
    throw createWebhookError('Nominal transaksi pada notifikasi tidak sesuai pesanan.', 422, 'AMOUNT_MISMATCH');
  }

  const notifCurrency = typeof payload.currency === 'string' ? payload.currency.trim().toUpperCase() : '';
  if (notifCurrency && notifCurrency !== String(localOrder.currency || 'IDR').toUpperCase()) {
    throw createWebhookError('Mata uang transaksi tidak sesuai.', 422, 'CURRENCY_MISMATCH');
  }

  const notifTxId = typeof payload.transaction_id === 'string' ? payload.transaction_id.trim() : '';
  if (localTx.provider_transaction_id && notifTxId && notifTxId !== localTx.provider_transaction_id) {
    throw createWebhookError('ID transaksi penyedia tidak cocok dengan catatan lokal.', 422, 'TRANSACTION_ID_MISMATCH');
  }

  // 7. Verifikasi independen server-to-server ke Midtrans Core API GET /v2/{order_id}/status (Stage 14B)
  const remote = await getCoreTransactionStatus(localTx.provider_order_id, cfg, httpClient);
  if (!remote.ok) {
    console.warn(
      `[webhook:midtrans] Verifikasi GET Status gagal untuk order=${localOrder.order_number} provider_order_id=${orderId} err=${remote.errorCode}`
    );
    throw createWebhookError(
      'Gagal memverifikasi status transaksi secara independen ke Midtrans. Silakan coba ulang.',
      503,
      'PROVIDER_VERIFICATION_UNAVAILABLE'
    );
  }

  // 8. Validasi respons independen dari Midtrans GET Status terhadap order lokal
  if (!remote.orderId || remote.orderId !== localTx.provider_order_id) {
    throw createWebhookError('ID transaksi dari Midtrans GET Status tidak cocok.', 422, 'PROVIDER_ORDER_MISMATCH');
  }
  const remoteAmount = parseGrossAmount(remote.grossAmount);
  if (remoteAmount === null || remoteAmount !== Number(localOrder.amount)) {
    throw createWebhookError('Nominal dari Midtrans GET Status tidak cocok dengan pesanan.', 422, 'PROVIDER_AMOUNT_MISMATCH');
  }
  if (remote.currency && remote.currency !== String(localOrder.currency || 'IDR').toUpperCase()) {
    throw createWebhookError('Mata uang dari Midtrans GET Status tidak sesuai.', 422, 'PROVIDER_CURRENCY_MISMATCH');
  }
  const remoteMerchantCheck = validateMerchantId(cfg.merchantId, remote.merchantId);
  if (!remoteMerchantCheck.valid) {
    throw createWebhookError(
      remoteMerchantCheck.reason === 'merchant_id_missing'
        ? 'Merchant ID tidak disertakan pada respons Midtrans GET Status.'
        : 'Merchant ID dari Midtrans GET Status tidak sesuai.',
      422,
      remoteMerchantCheck.reason === 'merchant_id_missing' ? 'PROVIDER_MERCHANT_MISSING' : 'PROVIDER_MERCHANT_MISMATCH'
    );
  }
  if (localTx.provider_transaction_id && remote.transactionId && remote.transactionId !== localTx.provider_transaction_id) {
    throw createWebhookError('Transaction ID dari Midtrans GET Status tidak cocok.', 422, 'PROVIDER_TX_ID_MISMATCH');
  }

  // 9. Proses status terverifikasi secara terpusat & atomik (sumber kebenaran = respons GET Status)
  const result = await processVerifiedPaymentStatus({
    orderId: localOrder.id,
    txId: localTx.id,
    providerResponse: remote,
    source: 'webhook',
    now,
    expectedMerchantId: cfg.merchantId,
  });

  // Log diagnostik tersanitasi (tanpa secret, tanpa header, tanpa data sensitif)
  console.info(
    `[webhook:midtrans] processed order=${result.order.order_number} provider_order_id=${result.tx.provider_order_id} ` +
      `provider_tx_id=${result.tx.provider_transaction_id || '-'} verified_status=${result.providerStatus} ` +
      `display=${result.displayStatus} activation=${result.activationResult}`
  );

  return {
    status: 'ok',
    processed: true,
    order_number: result.order.order_number,
    provider_order_id: result.tx.provider_order_id,
    provider_status: result.providerStatus,
    display_payment_status: result.displayStatus,
    order_status: result.order.status,
    is_active_order: isOrderActivePending(result.order, result.tx, now),
    activation_result: result.activationResult,
    subscription_updated: result.subscriptionUpdated,
  };
}

module.exports = {
  computeMidtransSignature,
  verifyMidtransSignature,
  validateMerchantId,
  canActivatePremiumFromProviderResponse,
  normalizeMidtransProviderStatus,
  parseGrossAmount,
  parseSettlementTime,
  processVerifiedPaymentStatus,
  handleMidtransNotification,
};
