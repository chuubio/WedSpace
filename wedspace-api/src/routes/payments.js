/**
 * Route Publik Webhook Pembayaran Midtrans (Stage 14A).
 *
 * Endpoint: `POST /api/payments/midtrans/notification`
 * - Tidak menggunakan middleware login user (`authWajib`) karena dipanggil langsung oleh server Midtrans.
 * - Dilindungi oleh rate limiter khusus webhook, verifikasi signature SHA-512 timing-safe,
 *   validasi payload ketat, serta verifikasi independen server-to-server Midtrans GET Status.
 * - Tidak pernah membocorkan secret, stack trace, atau detail internal pada respons HTTP.
 */
const express = require('express');
const { createRateLimiter } = require('../middleware/rateLimit');
const { handleMidtransNotification } = require('../services/paymentWebhookService');

const router = express.Router();

const webhookLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MIDTRANS_WEBHOOK_MAX || 120),
  message: 'Terlalu banyak permintaan notifikasi pembayaran.',
  keyGenerator: (req) => `midtrans-webhook:${req.ip}`,
});

router.post('/midtrans/notification', webhookLimiter, async (req, res) => {
  try {
    const result = await handleMidtransNotification(req.body);
    return res.status(200).json(result);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = err?.code || 'WEBHOOK_PROCESSING_ERROR';
    console.error(`[webhook:midtrans:error] status=${status} code=${code}`);
    return res.status(status).json({
      status: 'error',
      code,
      pesan: status >= 500 && !err?.code
        ? 'Terjadi kesalahan internal saat memproses notifikasi pembayaran.'
        : err.message,
    });
  }
});

module.exports = router;
