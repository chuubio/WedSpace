const express = require('express');
const { z } = require('zod');
const { authWajib, adminSaja } = require('../middleware/auth');
const { BILLING_CYCLES } = require('../config/subscription');
const {
  listWoSubscriptions,
  getWoSubscriptionDetail,
  grantPremiumManually,
  extendPremiumManually,
  modifySubscriptionExpiration,
  revokePremiumManually,
} = require('../services/adminSubscriptionService');

const router = express.Router();

// Semua endpoint di router ini hanya boleh diakses Admin terautentikasi
router.use(authWajib, adminSaja);

const reasonSchema = z
  .string({ required_error: 'Alasan administratif wajib diisi.' })
  .trim()
  .min(5, 'Alasan administratif minimal 5 karakter.')
  .max(1000, 'Alasan administratif maksimal 1000 karakter.');

function handleServiceError(res, err, fallbackMessage) {
  const status = Number(err?.status) || 500;
  return res.status(status).json({
    code: err?.code || 'ADMIN_SUBSCRIPTION_ERROR',
    pesan: status >= 500 ? fallbackMessage : err.message,
  });
}

router.get('/', async (req, res) => {
  try {
    const data = await listWoSubscriptions({
      q: req.query?.q,
      plan: req.query?.plan,
      status: req.query?.status,
      sort: req.query?.sort,
      page: req.query?.page,
      limit: req.query?.limit,
    });
    return res.json({ data });
  } catch (err) {
    return handleServiceError(res, err, 'Gagal memuat daftar langganan WO.');
  }
});

router.get('/:userId', async (req, res) => {
  try {
    const data = await getWoSubscriptionDetail(req.params.userId);
    return res.json({ data });
  } catch (err) {
    return handleServiceError(res, err, 'Gagal memuat detail langganan WO.');
  }
});

router.post('/:userId/grant', async (req, res) => {
  const parsed = z
    .object({
      billing_cycle: z.enum([BILLING_CYCLES.MONTHLY, BILLING_CYCLES.YEARLY]).optional(),
      expires_at: z.string().min(1).optional(),
      reason: reasonSchema,
    })
    .refine((d) => Boolean(d.billing_cycle || d.expires_at), {
      message: 'Pilih siklus durasi (monthly/yearly) atau tentukan tanggal kedaluwarsa.',
    })
    .safeParse(req.body || {});

  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  try {
    await grantPremiumManually({
      targetUserId: req.params.userId,
      adminUserId: req.user.id,
      billingCycle: parsed.data.billing_cycle || null,
      expiresAt: parsed.data.expires_at || null,
      reason: parsed.data.reason,
    });
    const detail = await getWoSubscriptionDetail(req.params.userId);
    return res.status(200).json({
      pesan: 'Akses Premium berhasil diberikan secara manual kepada akun WO.',
      data: detail,
    });
  } catch (err) {
    return handleServiceError(res, err, 'Gagal memberikan akses Premium.');
  }
});

router.post('/:userId/extend', async (req, res) => {
  const parsed = z
    .object({
      billing_cycle: z.enum([BILLING_CYCLES.MONTHLY, BILLING_CYCLES.YEARLY], {
        message: 'Siklus perpanjangan wajib dipilih (monthly atau yearly).',
      }),
      reason: reasonSchema,
    })
    .safeParse(req.body || {});

  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  try {
    await extendPremiumManually({
      targetUserId: req.params.userId,
      adminUserId: req.user.id,
      billingCycle: parsed.data.billing_cycle,
      reason: parsed.data.reason,
    });
    const detail = await getWoSubscriptionDetail(req.params.userId);
    return res.status(200).json({
      pesan: 'Masa berlaku langganan Premium berhasil diperpanjang.',
      data: detail,
    });
  } catch (err) {
    return handleServiceError(res, err, 'Gagal memperpanjang langganan Premium.');
  }
});

router.patch('/:userId/expiration', async (req, res) => {
  const parsed = z
    .object({
      expires_at: z.string().min(1, 'Tanggal kedaluwarsa baru wajib diisi.'),
      reason: reasonSchema,
    })
    .safeParse(req.body || {});

  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  try {
    await modifySubscriptionExpiration({
      targetUserId: req.params.userId,
      adminUserId: req.user.id,
      expiresAt: parsed.data.expires_at,
      reason: parsed.data.reason,
    });
    const detail = await getWoSubscriptionDetail(req.params.userId);
    return res.status(200).json({
      pesan: 'Tanggal kedaluwarsa langganan berhasil diperbarui.',
      data: detail,
    });
  } catch (err) {
    return handleServiceError(res, err, 'Gagal mengubah tanggal kedaluwarsa.');
  }
});

router.post('/:userId/revoke', async (req, res) => {
  const parsed = z
    .object({
      reason: reasonSchema,
    })
    .safeParse(req.body || {});

  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  try {
    await revokePremiumManually({
      targetUserId: req.params.userId,
      adminUserId: req.user.id,
      reason: parsed.data.reason,
    });
    const detail = await getWoSubscriptionDetail(req.params.userId);
    return res.status(200).json({
      pesan: 'Akses Premium berhasil dicabut dan akun dikembalikan ke paket Free.',
      data: detail,
    });
  } catch (err) {
    return handleServiceError(res, err, 'Gagal mencabut langganan Premium.');
  }
});

module.exports = router;
