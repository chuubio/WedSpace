const express = require('express');
const { z } = require('zod');
const { authWajib } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const {
  ringkasLangganan,
  aktifkanPremium,
  batalkanPremium,
} = require('../services/subscription');
const {
  formatOrderSummary,
  buildInvoicePayload,
  createSubscriptionOrder,
  listUserOrders,
  getUserOrderWithLatestPayment,
  cancelUserOrder,
} = require('../services/subscriptionOrderService');
const {
  PAKET,
  BILLING_CYCLES,
  isSubscriptionSimulationEnabled,
} = require('../config/subscription');
const { getPublicPaymentConfig, isSandboxPaymentAllowedForEmail } = require('../config/midtrans');
const { User } = require('../models');
const {
  createOrReuseSnapToken,
  createOrReuseCorePayment,
  getOrderPaymentInstructions,
  checkOrderPaymentStatus,
  getOrderPaymentSummary,
} = require('../services/paymentService');
const { buildSubscriptionInvoicePdf } = require('../services/invoicePdfService');

const router = express.Router();

const orderCreateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_SUB_ORDER_MAX || 20),
  message: 'Terlalu banyak permintaan pembuatan pesanan langganan. Silakan coba lagi nanti.',
  keyGenerator: (req) => `sub-order:${req.user?.id || req.ip}`,
});

const orderCancelLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_SUB_CANCEL_MAX || 20),
  message: 'Terlalu banyak permintaan pembatalan pesanan. Silakan coba lagi nanti.',
  keyGenerator: (req) => `sub-cancel:${req.user?.id || req.ip}`,
});

const snapTokenLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_SNAP_TOKEN_MAX || 25),
  message: 'Terlalu banyak permintaan sesi pembayaran. Silakan coba lagi nanti.',
  keyGenerator: (req) => `sub-snap:${req.user?.id || req.ip}`,
});

const paymentStatusOrderLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_PAYMENT_STATUS_ORDER_MAX || 40),
  message: 'Terlalu banyak pemeriksaan status untuk pesanan ini. Silakan tunggu sebentar sebelum mencoba lagi.',
  keyGenerator: (req) => `sub-status-order:${req.user?.id || req.ip}:${String(req.params?.orderNumber || '').trim()}`,
});

const paymentStatusUserLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_PAYMENT_STATUS_USER_MAX || 60),
  message: 'Terlalu banyak pemeriksaan status pembayaran. Silakan tunggu sebentar sebelum mencoba lagi.',
  keyGenerator: (req) => `sub-status-user:${req.user?.id || req.ip}`,
});

/**
 * Endpoint simulasi langganan HANYA boleh dijalankan apabila:
 * NODE_ENV !== 'production' DAN ENABLE_SUBSCRIPTION_SIMULATION === 'true'.
 * Secara default nonaktif dan tidak pernah bisa diaktifkan pada produksi.
 */
function hanyaSimulasiAktif(req, res, next) {
  if (!isSubscriptionSimulationEnabled()) {
    return res.status(403).json({
      code: 'SIMULATION_DISABLED',
      pesan: 'Endpoint simulasi langganan dinonaktifkan.',
    });
  }
  return next();
}

/**
 * Penjaga backend untuk akses Midtrans Sandbox pada NODE_ENV=production.
 * Fail-closed: hanya akun WO uji yang terdaftar di MIDTRANS_SANDBOX_ALLOWED_EMAILS
 * yang dapat membuat pesanan atau transaksi Sandbox di lingkungan publik.
 */
async function requireSandboxPaymentAllowed(req, res, next) {
  try {
    const user = await User.findByPk(req.user.id, { attributes: ['id', 'username_email'] });
    const check = isSandboxPaymentAllowedForEmail(user?.username_email || '');
    if (!check.allowed) {
      return res.status(403).json({
        code: 'SANDBOX_PAYMENT_RESTRICTED',
        pesan: check.reason || 'Pembayaran Mode Simulasi Sandbox hanya tersedia untuk akun uji yang ditunjuk.',
      });
    }
    return next();
  } catch (err) {
    return res.status(500).json({
      code: 'SANDBOX_ACCESS_CHECK_ERROR',
      pesan: 'Gagal memverifikasi izin akses pembayaran Sandbox.',
    });
  }
}

router.get('/me', authWajib, async (req, res) => {
  const ringkasan = await ringkasLangganan(req.user.id);
  if (!ringkasan) {
    return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
  }
  return res.json(ringkasan);
});

// =========================================================================
// STAGE 12: SUBSCRIPTION ORDERS & INVOICE MANAGEMENT (TANPA PAYMENT GATEWAY)
// =========================================================================

router.post('/orders', authWajib, requireSandboxPaymentAllowed, orderCreateLimiter, async (req, res) => {
  const parsed = z.object({
    billing_cycle: z.enum([BILLING_CYCLES.MONTHLY, BILLING_CYCLES.YEARLY], {
      message: 'Siklus tagihan wajib dipilih (monthly atau yearly).',
    }),
  }).safeParse(req.body || {});

  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  try {
    const result = await createSubscriptionOrder(req.user.id, parsed.data.billing_cycle);
    return res.status(result.reused ? 200 : 201).json({
      pesan: result.reused
        ? 'Anda sudah memiliki invoice tertunda untuk siklus tagihan ini.'
        : 'Pesanan langganan dan invoice berhasil dibuat.',
      reused: result.reused,
      order: result.order,
      invoice: result.invoice,
    });
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'SUBSCRIPTION_ORDER_ERROR',
      pesan: status >= 500 ? 'Gagal membuat pesanan langganan.' : err.message,
      ...(err?.existingOrderNumber ? { existing_order_number: err.existingOrderNumber } : {}),
    });
  }
});

router.get('/orders', authWajib, async (req, res) => {
  try {
    const result = await listUserOrders(req.user.id, {
      page: req.query?.page,
      limit: req.query?.limit,
    });
    return res.json(result);
  } catch {
    return res.status(500).json({ pesan: 'Gagal memuat riwayat pesanan langganan.' });
  }
});

router.get('/orders/:orderNumber', authWajib, async (req, res) => {
  try {
    const { order, latestTx } = await getUserOrderWithLatestPayment(req.user.id, req.params.orderNumber);
    return res.json({
      order: formatOrderSummary(order),
      invoice: buildInvoicePayload(order, latestTx),
    });
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'ORDER_FETCH_ERROR',
      pesan: status >= 500 ? 'Gagal memuat detail pesanan.' : err.message,
    });
  }
});

router.get('/orders/:orderNumber/invoice', authWajib, async (req, res) => {
  try {
    const { order, latestTx } = await getUserOrderWithLatestPayment(req.user.id, req.params.orderNumber);
    return res.json({
      invoice: buildInvoicePayload(order, latestTx),
    });
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'INVOICE_FETCH_ERROR',
      pesan: status >= 500 ? 'Gagal memuat detail invoice.' : err.message,
    });
  }
});

router.get('/orders/:orderNumber/invoice.pdf', authWajib, async (req, res) => {
  try {
    const { order, latestTx } = await getUserOrderWithLatestPayment(req.user.id, req.params.orderNumber);
    const { buffer, filename } = buildSubscriptionInvoicePdf(order, latestTx);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'INVOICE_PDF_ERROR',
      pesan: status >= 500 ? 'Gagal membuat dokumen PDF invoice.' : err.message,
    });
  }
});

router.post('/orders/:orderNumber/cancel', authWajib, orderCancelLimiter, async (req, res) => {
  try {
    const order = await cancelUserOrder(req.user.id, req.params.orderNumber);
    return res.json({
      pesan: 'Pesanan langganan berhasil dibatalkan.',
      order,
    });
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'ORDER_CANCEL_ERROR',
      pesan: status >= 500 ? 'Gagal membatalkan pesanan.' : err.message,
    });
  }
});

// =========================================================================
// STAGE 13: MIDTRANS SNAP SANDBOX INTEGRATION (TOKEN & CHECKOUT SESSION)
// =========================================================================

router.get('/payment-config', authWajib, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, { attributes: ['id', 'username_email'] });
    return res.json(getPublicPaymentConfig(process.env, user?.username_email || ''));
  } catch {
    return res.json(getPublicPaymentConfig(process.env, ''));
  }
});

router.post('/orders/:orderNumber/snap-token', authWajib, requireSandboxPaymentAllowed, snapTokenLimiter, async (req, res) => {
  try {
    // Seluruh data transaksi (amount, currency, customer, expiry) diambil ketat dari DB server.
    // Hanya `payment_method` opsional yang dibaca dan divalidasi ketat terhadap allowlist `MIDTRANS_ENABLED_PAYMENTS`.
    const requestedMethod =
      typeof req.body?.payment_method === 'string' && req.body.payment_method.trim()
        ? req.body.payment_method.trim()
        : null;
    const result = await createOrReuseSnapToken(req.user.id, req.params.orderNumber, {
      paymentMethod: requestedMethod,
    });
    return res.status(result.reused ? 200 : 201).json({
      pesan: result.reused
        ? 'Menggunakan kembali sesi pembayaran Midtrans Sandbox yang masih berlaku.'
        : 'Sesi pembayaran Midtrans Sandbox berhasil dibuat.',
      reused: result.reused,
      environment: result.environment,
      snap_token: result.snap_token,
      redirect_url: result.redirect_url,
      provider_order_id: result.provider_order_id,
      token_expires_at: result.token_expires_at,
      payment: result.payment,
    });
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'PAYMENT_TOKEN_ERROR',
      pesan:
        status >= 500 && !err?.code
          ? 'Gagal membuat sesi pembayaran.'
          : err.message,
    });
  }
});

router.post('/orders/:orderNumber/payment', authWajib, requireSandboxPaymentAllowed, snapTokenLimiter, async (req, res) => {
  try {
    const requestedMethod =
      typeof req.body?.payment_method === 'string' ? req.body.payment_method.trim() : '';
    const cardTokenId =
      typeof req.body?.card_token_id === 'string' ? req.body.card_token_id.trim() : null;
    const result = await createOrReuseCorePayment(req.user.id, req.params.orderNumber, {
      paymentMethod: requestedMethod,
      cardTokenId,
    });
    return res.status(result.reused ? 200 : 201).json({
      reused: result.reused,
      instruction: result.instruction,
    });
  } catch (err) {
    const dbCode = err?.original?.code || err?.parent?.code;
    if (dbCode === 'ER_BAD_FIELD_ERROR' || dbCode === 'ER_NO_SUCH_TABLE') {
      return res.status(503).json({
        code: 'DATABASE_SCHEMA_NOT_READY',
        pesan: 'Struktur database belum diperbarui.',
      });
    }
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'PAYMENT_CREATE_ERROR',
      pesan: status >= 500 && !err?.code ? 'Gagal membuat transaksi pembayaran.' : err.message,
    });
  }
});

router.get('/orders/:orderNumber/payment-instructions', authWajib, async (req, res) => {
  try {
    const result = await getOrderPaymentInstructions(req.user.id, req.params.orderNumber);
    return res.json(result);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'PAYMENT_INSTRUCTION_ERROR',
      pesan: status >= 500 ? 'Gagal memuat instruksi pembayaran.' : err.message,
    });
  }
});

router.get(
  '/orders/:orderNumber/payment-status',
  authWajib,
  paymentStatusUserLimiter,
  paymentStatusOrderLimiter,
  async (req, res) => {
  try {
    const result = await checkOrderPaymentStatus(req.user.id, req.params.orderNumber);
    return res.json(result);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'PAYMENT_STATUS_ERROR',
      pesan: status >= 500 && !err?.code ? 'Gagal memeriksa status transaksi.' : err.message,
    });
  }
});

router.get('/orders/:orderNumber/payment', authWajib, async (req, res) => {
  try {
    const summary = await getOrderPaymentSummary(req.user.id, req.params.orderNumber);
    return res.json(summary);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return res.status(status).json({
      code: err?.code || 'PAYMENT_FETCH_ERROR',
      pesan: status >= 500 ? 'Gagal memuat informasi sesi pembayaran.' : err.message,
    });
  }
});

router.post('/activate', authWajib, hanyaSimulasiAktif, async (req, res) => {
  const parsed = z.object({
    billing_cycle: z.enum([BILLING_CYCLES.MONTHLY, BILLING_CYCLES.YEARLY]).optional(),
    hari: z.coerce.number().int('Durasi harus bilangan bulat').positive('Durasi harus lebih dari 0').max(365, 'Durasi maksimal 365 hari').optional(),
  }).safeParse(req.body || {});

  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const sebelum = await ringkasLangganan(req.user.id);
  if (!sebelum) {
    return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
  }
  if (sebelum.plan === PAKET.ADMIN) {
    return res.status(400).json({ pesan: 'Admin tidak dibatasi paket, jadi tidak perlu upgrade.' });
  }

  if (parsed.data.hari) {
    await aktifkanPremium(req.user.id, parsed.data.hari);
  } else {
    const billingCycle = parsed.data.billing_cycle || BILLING_CYCLES.MONTHLY;
    await aktifkanPremium(req.user.id, { billingCycle });
  }

  const sesudah = await ringkasLangganan(req.user.id);
  return res.json({
    pesan: 'Paket Premium simulasi berhasil diaktifkan (mode pengembangan).',
    ...sesudah,
  });
});

router.post('/reset', authWajib, hanyaSimulasiAktif, async (req, res) => {
  const sebelum = await ringkasLangganan(req.user.id);
  if (!sebelum) {
    return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
  }
  if (sebelum.plan === PAKET.ADMIN) {
    return res.status(400).json({ pesan: 'Admin tidak dibatasi paket, jadi tidak ada langganan untuk dibatalkan.' });
  }

  await batalkanPremium(req.user.id);

  const sesudah = await ringkasLangganan(req.user.id);
  return res.json({
    pesan: 'Langganan Premium dibatalkan (simulasi). Akun kembali ke paket Free.',
    ...sesudah,
  });
});

module.exports = router;
