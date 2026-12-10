/**
 * Non-Blocking Hybrid AI Decoration Creator API Routes.
 * Mounted at `/api/katalog/ai-generation`.
 *
 * Endpoints:
 *  - GET    /api/katalog/ai-generation/provider-info   -> capabilities & Text-to-3D status
 *  - POST   /api/katalog/ai-generation                 -> create persistent queued job (HTTP 202 Accepted)
 *  - GET    /api/katalog/ai-generation                 -> list authenticated WO's active & recent jobs
 *  - GET    /api/katalog/ai-generation/:jobId          -> retrieve job status (owner only)
 *  - POST   /api/katalog/ai-generation/:jobId/cancel   -> cancel queued / request cancel on processing
 *  - GET    /api/katalog/ai-generation/:jobId/preview  -> retrieve preview metadata + signed media URLs
 *  - GET    /api/katalog/ai-generation/:jobId/media/:kind -> stream private temp GLB/PNG via signed ?mt= or Bearer
 *  - POST   /api/katalog/ai-generation/:jobId/save     -> explicit WO approval -> save private Decoration to Katalog Saya
 *  - POST   /api/katalog/ai-generation/:jobId/reject   -> reject preview & clean up temporary files
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { Op } = require('sequelize');
const { sequelize, AiAssetGenerationJob, Decoration, User, Model3DLibrary } = require('../models');
const { authWajib } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const { signPrivateMediaToken } = require('../services/mediaTokenService');
const { attachSignedMediaUrls } = require('../services/dekorasiAuth');
const { routeDecorationGeneration } = require('../services/aiDecorationRouter');
const { getProviderInfo, cancelTextTo3DJob } = require('../services/textTo3dProvider');
const { validateGlbFile, validatePngBuffer } = require('../services/glbValidator');
const {
  UPLOADS_AI_TEMP_DIR,
  MAX_ACTIVE_PER_USER,
  resolveTempFilePath,
  cleanupJobTempFiles,
  notifyJobEnqueued,
} = require('../services/aiGenerationWorker');
const { safeUnlink } = require('../services/customAssetGenerator');

const router = express.Router();

const aiGenCreateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_AI_GEN_CREATE_MAX || 15),
  message: 'Terlalu banyak permintaan pembuatan dekorasi AI. Silakan coba lagi beberapa menit lagi.',
  keyGenerator: (req) => `ai-gen-create:${req.user?.id || req.ip}`,
});

const UPLOADS_GAMBAR_DIR = path.join(__dirname, '..', '..', 'uploads', 'gambar');
const UPLOADS_MODEL_DIR = path.join(__dirname, '..', '..', 'uploads', 'model');
fs.mkdirSync(UPLOADS_GAMBAR_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_MODEL_DIR, { recursive: true });

const STATUS_LABELS_ID = {
  queued: 'Menunggu',
  processing: 'Sedang dibuat',
  validating: 'Memvalidasi model',
  completed_review: 'Siap diperiksa',
  saved: 'Tersimpan di Katalog Saya',
  rejected: 'Ditolak',
  failed: 'Gagal',
  cancel_requested: 'Membatalkan…',
  cancelled: 'Dibatalkan',
  expired: 'Kedaluwarsa',
};

function requireWo(req, res, next) {
  if (!req.user || req.user.role !== 'wo') {
    return res.status(403).json({ pesan: 'Fitur Buat Dekorasi dengan AI hanya tersedia untuk Wedding Organizer.' });
  }
  return next();
}

function serializeJob(job) {
  if (!job) return null;
  const plain = typeof job.toJSON === 'function' ? job.toJSON() : job;
  return {
    job_id: plain.id,
    status: plain.status,
    status_label: STATUS_LABELS_ID[plain.status] || plain.status,
    progress_stage: plain.progress_stage || null,
    prompt: plain.prompt,
    requested_method: plain.requested_method,
    resolved_method: plain.resolved_method || null,
    routing_reason: plain.routing_reason || null,
    provider_name: plain.provider_name || null,
    input_params: plain.input_params || {},
    resolved_spec: plain.resolved_spec || null,
    validation_report: plain.validation_report || null,
    error_message: plain.error_message || null,
    has_preview: plain.status === 'completed_review' && Boolean(plain.temp_glb_path),
    saved_decoration_id: plain.saved_decoration_id || null,
    attempts: plain.attempts || 0,
    started_at: plain.started_at || null,
    completed_at: plain.completed_at || null,
    expires_at: plain.expires_at || null,
    created_at: plain.created_at || plain.createdAt || null,
    updated_at: plain.updated_at || plain.updatedAt || null,
  };
}

function buildTempMediaUrl(jobId, kind, user) {
  const resourcePath = `/api/katalog/ai-generation/${jobId}/media/${kind}`;
  const mt = signPrivateMediaToken({
    userId: user.id,
    resourcePath,
    tokenVersion: Number(user.tv ?? user.token_version ?? 0),
    ttlSeconds: 300,
  });
  return `${resourcePath}?mt=${encodeURIComponent(mt)}`;
}

async function loadOwnedJob(req, res) {
  const jobId = String(req.params.jobId || '').trim();
  if (!jobId || jobId.length > 64) {
    res.status(400).json({ pesan: 'ID tugas tidak valid.' });
    return null;
  }
  const job = await AiAssetGenerationJob.findByPk(jobId);
  if (!job) {
    res.status(404).json({ pesan: 'Tugas generasi dekorasi tidak ditemukan.' });
    return null;
  }
  if (Number(job.user_id) !== Number(req.user.id)) {
    res.status(403).json({ pesan: 'Anda tidak memiliki akses ke tugas generasi ini.' });
    return null;
  }
  return job;
}

// =========================================================================
// GET /api/katalog/ai-generation/provider-info
// =========================================================================
router.get('/provider-info', authWajib, requireWo, (req, res) => {
  return res.json({
    data: {
      parametric: {
        available: true,
        preferred: true,
        label: 'Parametrik 3D Lokal',
      },
      text_to_3d: getProviderInfo(),
      limits: {
        max_active_per_user: MAX_ACTIVE_PER_USER,
      },
    },
  });
});

// =========================================================================
// POST /api/katalog/ai-generation  ->  HTTP 202 Accepted (non-blocking)
// =========================================================================
const createJobSchema = z.object({
  prompt: z.string().trim().min(5, 'Deskripsi dekorasi minimal 5 karakter.').max(1000, 'Deskripsi maksimal 1000 karakter.'),
  requested_method: z.enum(['auto', 'parametric', 'text_to_3d']).optional().default('auto'),
  nama_dekorasi: z.string().trim().max(120).optional(),
  kategori: z.string().trim().max(60).optional(),
  panjang: z.coerce.number().finite().positive().max(2000).nullable().optional(),
  lebar: z.coerce.number().finite().positive().max(2000).nullable().optional(),
  tinggi: z.coerce.number().finite().positive().max(600).nullable().optional(),
  warna_utama: z.string().trim().max(40).optional(),
  material: z.string().trim().max(80).optional(),
  gaya: z.string().trim().max(80).optional(),
  idempotency_key: z.string().trim().min(4).max(120).optional(),
});

router.post('/', authWajib, requireWo, aiGenCreateLimiter, async (req, res) => {
  const parsed = createJobSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }
  const d = parsed.data;

  const inputParams = {
    nama_dekorasi: d.nama_dekorasi || null,
    kategori: d.kategori || null,
    panjang: d.panjang ?? null,
    lebar: d.lebar ?? null,
    tinggi: d.tinggi ?? null,
    warna_utama: d.warna_utama || null,
    material: d.material || null,
    gaya: d.gaya || null,
  };

  const routingPreview = routeDecorationGeneration({
    prompt: d.prompt,
    inputParams,
    requestedMethod: d.requested_method,
  });

  // Kunci baris User secara atomik (FOR UPDATE) agar pemeriksaan idempotency & batas job aktif bebas TOCTOU race
  const txResult = await sequelize.transaction(async (t) => {
    const lockedUser = await User.findByPk(req.user.id, {
      attributes: ['id', 'role', 'is_active'],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!lockedUser || lockedUser.is_active === false || lockedUser.role !== 'wo') {
      return { status: 403, body: { pesan: 'Akses ditolak.' } };
    }

    if (d.idempotency_key) {
      const existing = await AiAssetGenerationJob.findOne({
        where: { user_id: req.user.id, idempotency_key: d.idempotency_key },
        transaction: t,
      });
      if (existing) {
        return {
          status: 202,
          body: {
            success: true,
            job_id: existing.id,
            status: existing.status,
            message: 'Permintaan pembuatan dekorasi sudah tercatat.',
            data: serializeJob(existing),
          },
        };
      }
    }

    const activeCount = await AiAssetGenerationJob.count({
      where: {
        user_id: req.user.id,
        status: { [Op.in]: ['queued', 'processing', 'validating', 'cancel_requested'] },
      },
      transaction: t,
    });
    if (activeCount >= MAX_ACTIVE_PER_USER) {
      return {
        status: 429,
        body: {
          code: 'AI_GEN_ACTIVE_LIMIT_REACHED',
          pesan: `Anda sudah memiliki ${activeCount} proses generasi dekorasi aktif (batas maksimal ${MAX_ACTIVE_PER_USER}). Tunggu hingga salah satu selesai atau batalkan terlebih dahulu.`,
        },
      };
    }

    const jobId = crypto.randomUUID();
    const created = await AiAssetGenerationJob.create(
      {
        id: jobId,
        user_id: req.user.id,
        idempotency_key: d.idempotency_key || null,
        prompt: d.prompt,
        requested_method: d.requested_method,
        resolved_method: routingPreview.resolvedMethod,
        routing_reason: routingPreview.routingReason,
        input_params: inputParams,
        status: 'queued',
        progress_stage: 'queued',
      },
      { transaction: t }
    );

    return {
      status: 202,
      body: {
        success: true,
        job_id: created.id,
        status: created.status,
        message: 'Permintaan pembuatan dekorasi berhasil dimulai. Anda dapat melanjutkan pekerjaan di halaman lain.',
        capability_warning: routingPreview.capabilityWarning || null,
        data: serializeJob(created),
      },
    };
  });

  if (txResult.status === 202) {
    notifyJobEnqueued();
  }
  return res.status(txResult.status).json(txResult.body);
});

// =========================================================================
// GET /api/katalog/ai-generation  ->  list authenticated WO's jobs
// =========================================================================
router.get('/', authWajib, requireWo, async (req, res) => {
  const limit = Math.max(1, Math.min(50, Number(req.query.limit || 20)));
  const jobs = await AiAssetGenerationJob.findAll({
    where: { user_id: req.user.id },
    order: [['created_at', 'DESC']],
    limit,
  });

  const serialized = jobs.map(serializeJob);
  const activeCount = serialized.filter((j) =>
    ['queued', 'processing', 'validating', 'cancel_requested'].includes(j.status)
  ).length;
  const reviewReadyCount = serialized.filter((j) => j.status === 'completed_review').length;

  return res.json({
    data: serialized,
    summary: {
      active_count: activeCount,
      review_ready_count: reviewReadyCount,
      total: serialized.length,
    },
  });
});

// =========================================================================
// GET /api/katalog/ai-generation/:jobId  ->  status for owner WO
// =========================================================================
router.get('/:jobId', authWajib, requireWo, async (req, res) => {
  const job = await loadOwnedJob(req, res);
  if (!job) return;
  return res.json({ data: serializeJob(job) });
});

// =========================================================================
// POST /api/katalog/ai-generation/:jobId/cancel
// =========================================================================
router.post('/:jobId/cancel', authWajib, requireWo, async (req, res) => {
  const job = await loadOwnedJob(req, res);
  if (!job) return;

  if (['saved', 'rejected', 'cancelled', 'expired', 'failed'].includes(job.status)) {
    return res.status(409).json({
      pesan: `Tugas dengan status "${STATUS_LABELS_ID[job.status] || job.status}" tidak dapat dibatalkan.`,
      data: serializeJob(job),
    });
  }

  if (job.status === 'completed_review') {
    return res.status(409).json({
      pesan: 'Generasi sudah selesai dan siap diperiksa. Gunakan tombol Tolak Pratinjau jika tidak ingin menyimpannya.',
      data: serializeJob(job),
    });
  }

  if (job.status === 'queued') {
    const [updated] = await AiAssetGenerationJob.update(
      {
        status: 'cancelled',
        progress_stage: 'cancelled',
        completed_at: new Date(),
      },
      { where: { id: job.id, status: 'queued' } }
    );
    if (updated === 1) {
      await job.reload();
      return res.json({
        pesan: 'Tugas generasi yang sedang mengantre berhasil dibatalkan.',
        data: serializeJob(job),
      });
    }
    await job.reload();
  }

  if (['processing', 'validating', 'cancel_requested'].includes(job.status)) {
    let note = 'Permintaan pembatalan dikirim ke worker latar belakang.';
    if (job.resolved_method === 'text_to_3d' && job.external_job_id) {
      const cancelRes = await cancelTextTo3DJob({
        provider: job.provider_name,
        externalJobId: job.external_job_id,
      });
      note = cancelRes.message;
    }
    await job.update({
      status: 'cancel_requested',
      progress_stage: 'cancel_requested',
    });
    return res.json({
      pesan: note,
      data: serializeJob(job),
    });
  }

  return res.status(409).json({ pesan: 'Status tugas tidak dapat dibatalkan saat ini.', data: serializeJob(job) });
});

// =========================================================================
// GET /api/katalog/ai-generation/:jobId/preview
// =========================================================================
router.get('/:jobId/preview', authWajib, requireWo, async (req, res) => {
  const job = await loadOwnedJob(req, res);
  if (!job) return;

  if (job.status !== 'completed_review') {
    return res.status(409).json({
      pesan: `Pratinjau hanya tersedia saat status Siap diperiksa (status saat ini: ${STATUS_LABELS_ID[job.status] || job.status}).`,
      data: serializeJob(job),
    });
  }

  if (job.expires_at && new Date(job.expires_at) < new Date()) {
    cleanupJobTempFiles(job);
    await job.update({ status: 'expired', progress_stage: 'expired', temp_glb_path: null, temp_png_path: null, temp_topdown_path: null });
    return res.status(410).json({ pesan: 'Pratinjau sementara sudah kedaluwarsa. Silakan buat ulang.' });
  }

  return res.json({
    data: {
      ...serializeJob(job),
      preview_urls: {
        glb: job.temp_glb_path ? buildTempMediaUrl(job.id, 'glb', req.user) : null,
        thumbnail: job.temp_png_path ? buildTempMediaUrl(job.id, 'thumbnail', req.user) : null,
        topdown: job.temp_topdown_path ? buildTempMediaUrl(job.id, 'topdown', req.user) : null,
      },
    },
  });
});

// =========================================================================
// GET /api/katalog/ai-generation/:jobId/media/:kind  (signed ?mt= or Bearer)
// =========================================================================
router.get('/:jobId/media/:kind', async (req, res) => {
  const jobId = String(req.params.jobId || '').trim();
  const kind = String(req.params.kind || '').trim();
  if (!['glb', 'thumbnail', 'topdown'].includes(kind)) {
    return res.status(400).json({ pesan: 'Jenis media pratinjau tidak valid.' });
  }

  if (req.query?.token) {
    return res.status(403).json({ pesan: 'Penggunaan token sesi pada query string (?token=) tidak diizinkan.' });
  }

  let token = null;
  let isMediaToken = false;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else if (req.query?.mt) {
    token = String(req.query.mt);
    isMediaToken = true;
  }
  if (!token) {
    return res.status(403).json({ pesan: 'Akses ditolak ke media pratinjau privat.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(403).json({ pesan: 'Token akses media tidak valid atau kedaluwarsa.' });
  }

  const expectedRes = `/api/katalog/ai-generation/${jobId}/media/${kind}`;
  if (isMediaToken || decoded.type === 'media_access') {
    if (decoded.type !== 'media_access' || decoded.res !== expectedRes) {
      return res.status(403).json({ pesan: 'Token media tidak cocok dengan resource ini.' });
    }
  } else if (decoded.type !== undefined) {
    // Tolak mfa_challenge, mfa_enrollment, atau token berjenis khusus lainnya
    return res.status(403).json({ pesan: 'Token ini tidak diizinkan untuk mengakses media pratinjau.' });
  }

  // Validasi status akun, role WO, dan token_version secara langsung dari database (HIGH-03)
  const user = await User.findByPk(decoded.id, {
    attributes: ['id', 'role', 'is_active', 'token_version'],
  });
  if (!user || user.is_active === false || user.role !== 'wo') {
    return res.status(403).json({ pesan: 'Akses ditolak ke media pratinjau ini.' });
  }
  const currentTokenVersion = Number(user.token_version || 0);
  const tokenVersionClaim = decoded.tv !== undefined ? Number(decoded.tv) : null;
  if (
    (tokenVersionClaim !== null && tokenVersionClaim !== currentTokenVersion) ||
    (tokenVersionClaim === null && currentTokenVersion > 0)
  ) {
    return res.status(403).json({ pesan: 'Sesi telah dicabut. Silakan login kembali.' });
  }

  const job = await AiAssetGenerationJob.findByPk(jobId);
  if (!job || Number(job.user_id) !== Number(user.id)) {
    return res.status(403).json({ pesan: 'Akses ditolak ke media pratinjau ini.' });
  }
  if (job.status !== 'completed_review') {
    return res.status(404).json({ pesan: 'Media pratinjau tidak tersedia.' });
  }
  if (job.expires_at && new Date(job.expires_at).getTime() < Date.now()) {
    return res.status(410).json({ pesan: 'Pratinjau AI sudah kedaluwarsa.' });
  }

  const filename = kind === 'glb' ? job.temp_glb_path : kind === 'thumbnail' ? job.temp_png_path : job.temp_topdown_path;
  const fullPath = resolveTempFilePath(filename);
  const resolvedRoot = path.resolve(UPLOADS_AI_TEMP_DIR) + path.sep;
  if (!fullPath || !path.resolve(fullPath).startsWith(resolvedRoot) || !fs.existsSync(fullPath)) {
    return res.status(404).json({ pesan: 'File pratinjau tidak ditemukan.' });
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', kind === 'glb' ? 'model/gltf-binary' : 'image/png');
  return res.sendFile(fullPath);
});

// =========================================================================
// POST /api/katalog/ai-generation/:jobId/save  ->  Explicit Approval to Katalog Saya
// =========================================================================
const saveSchema = z.object({
  nama_dekorasi: z.string().trim().min(2).max(120).optional(),
  kategori: z.string().trim().min(2).max(60).optional(),
  deskripsi: z.string().trim().max(1500).optional(),
});

router.post('/:jobId/save', authWajib, requireWo, async (req, res) => {
  const job = await loadOwnedJob(req, res);
  if (!job) return;

  if (job.status === 'saved' && job.saved_decoration_id) {
    const existingDek = await Decoration.findByPk(job.saved_decoration_id, {
      include: [{ model: User, attributes: ['id', 'nama'] }, { model: Model3DLibrary }],
    });
    return res.json({
      pesan: 'Dekorasi ini sudah tersimpan di Katalog Saya.',
      already_saved: true,
      data: existingDek ? attachSignedMediaUrls(existingDek.toJSON(), req.user) : null,
      job: serializeJob(job),
    });
  }

  if (job.status !== 'completed_review') {
    return res.status(409).json({
      pesan: `Hanya pratinjau dengan status Siap diperiksa yang dapat disimpan (status saat ini: ${STATUS_LABELS_ID[job.status] || job.status}).`,
    });
  }
  if (job.expires_at && new Date(job.expires_at).getTime() < Date.now()) {
    return res.status(410).json({ pesan: 'Pratinjau AI sudah kedaluwarsa dan tidak dapat disimpan lagi.' });
  }

  const parsed = saveSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const tempGlb = resolveTempFilePath(job.temp_glb_path);
  const tempThumb = resolveTempFilePath(job.temp_png_path);
  const tempTopDown = resolveTempFilePath(job.temp_topdown_path);

  // Re-validate temporary files right before permanent persistence
  const glbCheck = validateGlbFile(tempGlb);
  if (!glbCheck.ok) {
    return res.status(422).json({ pesan: `Model 3D gagal validasi ulang: ${glbCheck.errors[0]}` });
  }
  if (!tempThumb || !fs.existsSync(tempThumb)) {
    return res.status(422).json({ pesan: 'Gambar pratinjau tidak ditemukan.' });
  }
  const pngCheck = validatePngBuffer(fs.readFileSync(tempThumb));
  if (!pngCheck.ok) {
    return res.status(422).json({ pesan: `Gambar pratinjau tidak valid: ${pngCheck.errors[0]}` });
  }

  const spec = job.resolved_spec || {};
  const nama = parsed.data.nama_dekorasi || spec.nama_dekorasi || 'Dekorasi Custom AI';
  const kategori = parsed.data.kategori || spec.kategori || 'Aksesoris';
  const panjang = Math.max(20, Math.min(2000, Number(spec.panjang || 120)));
  const lebar = Math.max(20, Math.min(2000, Number(spec.lebar || 100)));
  const tinggi = Math.max(2, Math.min(600, Number(spec.tinggi || 140)));
  const deskripsi =
    parsed.data.deskripsi ||
    [
      spec.deskripsi || job.prompt,
      spec.gaya ? `Gaya: ${spec.gaya}` : '',
      spec.material ? `Material: ${spec.material}` : '',
      `Dibuat dengan AI (${job.resolved_method === 'text_to_3d' ? 'Text-to-3D' : 'Parametrik 3D'}) — harga referensi belum ditetapkan.`,
    ]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 2000);

  const uniqueToken = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const permGlbName = `ai-gen-${uniqueToken}.glb`;
  const permPngName = `ai-gen-${uniqueToken}.png`;
  const permGlbFull = path.join(UPLOADS_MODEL_DIR, permGlbName);
  const permPngFull = path.join(UPLOADS_GAMBAR_DIR, permPngName);

  try {
    fs.copyFileSync(tempGlb, permGlbFull);
    fs.copyFileSync(tempThumb, permPngFull);

    const savedDecoration = await sequelize.transaction(async (t) => {
      // Atomic status guard prevents duplicate saves from concurrent clicks
      const [claimed] = await AiAssetGenerationJob.update(
        { status: 'saved', progress_stage: 'saved' },
        { where: { id: job.id, status: 'completed_review' }, transaction: t }
      );
      if (claimed !== 1) {
        const err = new Error('Pratinjau ini sedang diproses atau sudah disimpan sebelumnya.');
        err.statusCode = 409;
        throw err;
      }

      const created = await Decoration.create(
        {
          nama_dekorasi: nama,
          kategori,
          harga: 0, // Never invent a price
          panjang,
          lebar,
          tinggi,
          gambar: `/uploads/gambar/${permPngName}`,
          model_3d: `/uploads/model/${permGlbName}`,
          model_3d_source: 'upload',
          library_model_id: null,
          deskripsi,
          created_by_user_id: Number(req.user.id),
          visibility: 'private',
          is_active: true,
        },
        { transaction: t }
      );

      await AiAssetGenerationJob.update(
        {
          saved_decoration_id: created.id,
          temp_glb_path: null,
          temp_png_path: null,
          temp_topdown_path: null,
        },
        { where: { id: job.id }, transaction: t }
      );

      return Decoration.findByPk(created.id, {
        include: [{ model: User, attributes: ['id', 'nama'] }, { model: Model3DLibrary }],
        transaction: t,
      });
    });

    // Clean up temp files after DB commit succeeds
    safeUnlink(tempGlb);
    safeUnlink(tempThumb);
    safeUnlink(tempTopDown);
    await job.reload();

    return res.status(201).json({
      pesan: `Dekorasi "${nama}" berhasil disimpan ke Katalog Saya (Privat).`,
      data: attachSignedMediaUrls(savedDecoration.toJSON(), req.user),
      job: serializeJob(job),
    });
  } catch (err) {
    safeUnlink(permGlbFull);
    safeUnlink(permPngFull);
    const code = err.statusCode || 500;
    return res.status(code).json({
      pesan: code < 500 ? err.message : 'Gagal menyimpan dekorasi ke Katalog Saya.',
    });
  }
});

// =========================================================================
// POST /api/katalog/ai-generation/:jobId/reject  ->  Reject & Clean Up Temp Files
// =========================================================================
router.post('/:jobId/reject', authWajib, requireWo, async (req, res) => {
  const job = await loadOwnedJob(req, res);
  if (!job) return;

  if (job.status !== 'completed_review') {
    return res.status(409).json({
      pesan: `Hanya pratinjau dengan status Siap diperiksa yang dapat ditolak (status saat ini: ${STATUS_LABELS_ID[job.status] || job.status}).`,
    });
  }

  cleanupJobTempFiles(job);
  await job.update({
    status: 'rejected',
    progress_stage: 'rejected',
    temp_glb_path: null,
    temp_png_path: null,
    temp_topdown_path: null,
  });

  return res.json({
    pesan: 'Pratinjau dekorasi ditolak dan file sementara telah dihapus.',
    data: serializeJob(job),
  });
});

module.exports = router;
