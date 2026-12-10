const express = require('express');
const { z } = require('zod');
const { Op } = require('sequelize');
const {
  sequelize,
  Project,
  Design,
  DesignItem,
  Design3DElement,
  DesignStructure,
  DesignNote,
  Decoration,
  User,
  Model3DLibrary,
  RecommendationUsage,
} = require('../models');
const { authWajib } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const {
  cekKuotaRekomendasi,
  reservasiKuotaRekomendasi,
} = require('../services/subscription');
const geminiService = require('../services/gemini');
const { bisaMenggunakanDekorasi, attachSignedMediaUrls } = require('../services/dekorasiAuth');
const {
  ambilDimensiVenue,
  hitungBatasPosisi2D,
  validasiItem2D,
} = require('../utils/venueBounds');

const router = express.Router();

const rekomendasiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_AI_MAX || 15),
  message: 'Terlalu banyak permintaan rekomendasi AI. Silakan coba lagi beberapa menit lagi.',
  keyGenerator: (req) => `rekom:${req.user?.id || req.ip}`,
});

async function muatProyek(req, res, next) {
  const proyek = await Project.findByPk(req.params.projectId);
  if (!proyek) {
    return res.status(404).json({ pesan: 'Proyek tidak ditemukan.' });
  }
  if (req.user.role !== 'admin' && proyek.user_id !== req.user.id) {
    return res.status(403).json({ pesan: 'Kamu tidak punya akses ke proyek ini.' });
  }
  req.proyek = proyek;
  return next();
}

function isDecorationRecommendationResult(resultData) {
  return Boolean(
    resultData &&
    typeof resultData === 'object' &&
    Array.isArray(resultData.rekomendasi) &&
    resultData.rekomendasi.length > 0
  );
}

function includeRancanganLengkap() {
  return [
    {
      model: DesignItem,
      include: [{
        model: Decoration,
        include: [
          { model: User, attributes: ['id', 'nama'] },
          { model: Model3DLibrary },
        ],
      }],
    },
    { model: Design3DElement },
    { model: DesignStructure },
    { model: DesignNote },
    { model: Project },
  ];
}

function signRancanganMedia(polos, user) {
  if (Array.isArray(polos?.DesignItems)) {
    for (const di of polos.DesignItems) {
      if (di?.Decoration) {
        attachSignedMediaUrls(di.Decoration, user);
      }
    }
  }
  return polos;
}

/**
 * Deterministic non-overlapping initial placement inside venue bounds.
 * Scans in 40cm increments from (margin, margin) and checks AABB overlap against
 * existing occupied boxes. Falls back to staggered valid coordinates within bounds
 * so multiple items never stack on the exact same center point.
 */
function findSafeInitialPlacement(panjangCm, lebarCm, venueWidthCm, venueHeightCm, occupiedBoxes, staggerIndex = 0) {
  const bounds = hitungBatasPosisi2D(panjangCm, lebarCm, 0, venueWidthCm, venueHeightCm);
  if (bounds.melebihiVenue) {
    return {
      ok: false,
      pesan: `Dimensi dekorasi (${panjangCm}×${lebarCm} cm) melebihi ukuran venue (${venueWidthCm / 100}m × ${venueHeightCm / 100}m).`,
    };
  }

  const gap = 25;
  const step = 40;
  const margin = Math.min(40, bounds.maxX, bounds.maxY);

  const overlapsAny = (x, y) => {
    for (const b of occupiedBoxes) {
      const sepX = x + panjangCm + gap <= b.x || b.x + b.w + gap <= x;
      const sepY = y + lebarCm + gap <= b.y || b.y + b.h + gap <= y;
      if (!sepX && !sepY) return true;
    }
    return false;
  };

  for (let y = margin; y <= bounds.maxY; y += step) {
    for (let x = margin; x <= bounds.maxX; x += step) {
      if (!overlapsAny(x, y)) {
        const px = Math.round(Math.max(bounds.minX, Math.min(x, bounds.maxX)));
        const py = Math.round(Math.max(bounds.minY, Math.min(y, bounds.maxY)));
        occupiedBoxes.push({ x: px, y: py, w: panjangCm, h: lebarCm });
        return { ok: true, posisi_x: px, posisi_y: py };
      }
    }
  }

  // Fallback: deterministic staggered placement inside valid bounds
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const px = Math.round(bounds.minX + ((staggerIndex * 90) % spanX));
  const py = Math.round(bounds.minY + ((Math.floor(staggerIndex / 3) * 90) % spanY));
  occupiedBoxes.push({ x: px, y: py, w: panjangCm, h: lebarCm });
  return { ok: true, posisi_x: px, posisi_y: py };
}

function formatSavedSession(usage, dekMap, designItems, designId, user) {
  const resultData = usage.result_data || {};
  const rawItems = Array.isArray(resultData.rekomendasi) ? resultData.rekomendasi : [];
  const appliedMap = resultData.applied_records && typeof resultData.applied_records === 'object'
    ? resultData.applied_records
    : {};
  const designKey = designId ? String(designId) : null;
  const appliedForDesign = designKey && Array.isArray(appliedMap[designKey]) ? appliedMap[designKey] : [];

  const existingItemIdSet = new Set((designItems || []).map((di) => Number(di.id)));
  const designCountByDecId = new Map();
  for (const di of designItems || []) {
    const decId = Number(di.decoration_id);
    designCountByDecId.set(decId, (designCountByDecId.get(decId) || 0) + 1);
  }

  // Track decoration_ids that were applied from this session and still exist in the design
  const appliedDecIdsInDesign = new Set();
  for (const rec of appliedForDesign) {
    const decId = Number(rec.decoration_id);
    const diId = Number(rec.design_item_id);
    if (designId) {
      if (existingItemIdSet.has(diId)) appliedDecIdsInDesign.add(decId);
    } else if (Number.isInteger(decId)) {
      appliedDecIdsInDesign.add(decId);
    }
  }

  let appliedCount = 0;
  const items = rawItems.map((raw) => {
    const decId = Number(raw.decoration_id);
    const dek = dekMap.get(decId) || null;
    const isAuthorized = dek
      ? (user.role === 'wo' ? bisaMenggunakanDekorasi(user, dek) : dek.visibility === 'public')
      : false;
    const dekJson = dek && isAuthorized
      ? attachSignedMediaUrls(typeof dek.toJSON === 'function' ? dek.toJSON() : { ...dek }, user)
      : null;

    const harga = dekJson ? Number(dekJson.harga || 0) : Number(raw.harga || 0);
    const appliedViaRec = appliedDecIdsInDesign.has(decId);
    const inDesignCount = designCountByDecId.get(decId) || 0;
    if (appliedViaRec) appliedCount += 1;

    return {
      decoration_id: decId,
      nama_dekorasi: dekJson?.nama_dekorasi || raw.nama_dekorasi || 'Dekorasi',
      kategori: dekJson?.kategori || raw.kategori || '-',
      sumber_katalog: dekJson ? geminiService.klasifikasiSumberKatalog(dekJson, user.id) : (raw.sumber_katalog || 'platform'),
      harga,
      harga_belum_ditentukan: harga === 0,
      panjang: dekJson ? Number(dekJson.panjang || 0) : Number(raw.panjang || 0),
      lebar: dekJson ? Number(dekJson.lebar || 0) : Number(raw.lebar || 0),
      tinggi: dekJson ? Number(dekJson.tinggi || 0) : Number(raw.tinggi || 0),
      gambar: dekJson?.gambar || null,
      gambar_signed_url: dekJson?.gambar_signed_url || null,
      has_2d_image: Boolean(dekJson?.gambar),
      has_3d_model: Boolean(dekJson?.model_3d || dekJson?.library_model_id || raw.has_3d_model),
      alasan: raw.alasan || '',
      jumlah_disarankan: Math.max(1, Number(raw.jumlah_disarankan || 1)),
      can_add: Boolean(dekJson && dekJson.is_active !== false),
      applied_via_recommendation: appliedViaRec,
      in_design_count: inDesignCount,
    };
  });

  const totalItems = items.length;
  let applicationStatus = 'belum_ditambahkan';
  if (totalItems > 0 && appliedCount >= totalItems) {
    applicationStatus = 'sudah_ditambahkan';
  } else if (appliedCount > 0) {
    applicationStatus = 'ditambahkan_sebagian';
  }

  const totalEstimasi = items.reduce((sum, it) => sum + Number(it.harga || 0) * Number(it.jumlah_disarankan || 1), 0);

  return {
    id: usage.id,
    project_id: usage.project_id,
    created_at: usage.dipakai_pada || usage.createdAt,
    ringkasan: typeof resultData.ringkasan === 'string' ? resultData.ringkasan : '',
    request_snapshot: usage.request_data || null,
    application_status: applicationStatus,
    applied_count: appliedCount,
    total_items: totalItems,
    total_estimasi: totalEstimasi,
    rekomendasi: items,
  };
}

router.get('/:projectId/kuota', authWajib, muatProyek, async (req, res) => {
  try {
    const kuota = await cekKuotaRekomendasi(req.user.id, req.proyek.id);
    return res.json({ data: kuota });
  } catch (err) {
    return res.status(500).json({ pesan: 'Gagal memeriksa kuota rekomendasi.' });
  }
});

/**
 * GET /api/rekomendasi/:projectId/riwayat
 * Mengambil seluruh riwayat rekomendasi dekorasi tersimpan milik proyek ini
 * TANPA memanggil Gemini API dan TANPA mengurangi kuota AI.
 */
router.get('/:projectId/riwayat', authWajib, muatProyek, async (req, res) => {
  try {
    const rawDesignId = req.query.design_id ? Number(req.query.design_id) : null;
    let targetDesign = null;
    let designItems = [];

    if (rawDesignId && Number.isInteger(rawDesignId) && rawDesignId > 0) {
      targetDesign = await Design.findOne({
        where: { id: rawDesignId, project_id: req.proyek.id },
      });
      if (!targetDesign) {
        return res.status(404).json({ pesan: 'Rancangan tidak ditemukan pada proyek ini.' });
      }
      designItems = await DesignItem.findAll({
        where: { design_id: targetDesign.id },
        attributes: ['id', 'decoration_id', 'jumlah'],
      });
    }

    const whereUsage = { project_id: req.proyek.id };
    if (req.user.role !== 'admin') {
      whereUsage.user_id = req.user.id;
    }

    const usages = await RecommendationUsage.findAll({
      where: whereUsage,
      order: [['dipakai_pada', 'DESC'], ['id', 'DESC']],
    });

    const validUsages = usages.filter((u) => isDecorationRecommendationResult(u.result_data));

    const allDecIds = new Set();
    for (const u of validUsages) {
      for (const item of u.result_data.rekomendasi) {
        const id = Number(item?.decoration_id);
        if (Number.isInteger(id) && id > 0) allDecIds.add(id);
      }
    }

    const dekRows = allDecIds.size > 0
      ? await Decoration.findAll({ where: { id: { [Op.in]: [...allDecIds] } } })
      : [];
    const dekMap = new Map(dekRows.map((d) => [d.id, d]));

    const sessions = validUsages.map((u) =>
      formatSavedSession(u, dekMap, designItems, targetDesign?.id || null, req.user)
    );

    return res.json({ data: sessions });
  } catch (err) {
    console.error('[rekomendasi:riwayat] Gagal memuat riwayat rekomendasi:', err?.name || 'Error');
    return res.status(500).json({ pesan: 'Gagal memuat riwayat rekomendasi tersimpan.' });
  }
});

/**
 * POST /api/rekomendasi/:projectId/riwayat/:usageId/terapkan
 * Menambahkan dekorasi terpilih dari rekomendasi tersimpan ke DesignItem bersama (2D & 3D)
 * secara transaksional dengan validasi otorisasi, batas venue, dan proteksi duplikasi.
 * TIDAK memanggil Gemini API dan TIDAK mengurangi kuota AI.
 */
router.post('/:projectId/riwayat/:usageId/terapkan', authWajib, muatProyek, async (req, res) => {
  if (req.user.role !== 'wo') {
    return res.status(403).json({ pesan: 'Hanya Wedding Organizer yang dapat menerapkan rekomendasi ke rancangan.' });
  }

  const skemaTerapkan = z.object({
    design_id: z.coerce.number().int().positive('design_id wajib diisi dan valid.'),
    decoration_ids: z.array(z.coerce.number().int().positive()).optional(),
    allow_duplicate: z.boolean().optional().default(false),
  });
  const parsed = skemaTerapkan.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const venue = ambilDimensiVenue(req.proyek);
  if (!venue.ok) {
    return res.status(400).json({ pesan: venue.pesan });
  }

  const design = await Design.findOne({
    where: { id: parsed.data.design_id, project_id: req.proyek.id },
  });
  if (!design) {
    return res.status(404).json({ pesan: 'Rancangan tidak ditemukan pada proyek ini.' });
  }

  const usageId = Number(req.params.usageId);
  if (!Number.isInteger(usageId) || usageId <= 0) {
    return res.status(400).json({ pesan: 'ID rekomendasi tidak valid.' });
  }

  const usage = await RecommendationUsage.findOne({
    where: {
      id: usageId,
      project_id: req.proyek.id,
      user_id: req.user.id,
    },
  });
  if (!usage || !isDecorationRecommendationResult(usage.result_data)) {
    return res.status(404).json({ pesan: 'Rekomendasi tersimpan tidak ditemukan untuk proyek ini.' });
  }

  const recItems = usage.result_data.rekomendasi;
  let targetRecs = recItems;
  if (Array.isArray(parsed.data.decoration_ids)) {
    const requestedSet = new Set(parsed.data.decoration_ids.map(Number));
    targetRecs = recItems.filter((r) => requestedSet.has(Number(r.decoration_id)));
  }
  if (targetRecs.length === 0) {
    return res.status(400).json({ pesan: 'Pilih minimal satu dekorasi dari rekomendasi untuk ditambahkan.' });
  }

  let txResult;
  try {
    txResult = await sequelize.transaction(async (t) => {
      const lockedUsage = await RecommendationUsage.findByPk(usage.id, {
        lock: t.LOCK.UPDATE,
        transaction: t,
      });

      const currentData = lockedUsage.result_data || {};
      const appliedRecords = currentData.applied_records && typeof currentData.applied_records === 'object'
        ? { ...currentData.applied_records }
        : {};
      const designKey = String(design.id);
      const existingAppliedList = Array.isArray(appliedRecords[designKey]) ? [...appliedRecords[designKey]] : [];

      const existingDesignItems = await DesignItem.findAll({
        where: { design_id: design.id },
        include: [{ model: Decoration, attributes: ['id', 'panjang', 'lebar'] }],
        transaction: t,
      });
      const existingItemIdSet = new Set(existingDesignItems.map((di) => Number(di.id)));
      const alreadyAppliedDecIds = new Set(
        existingAppliedList
          .filter((entry) => existingItemIdSet.has(Number(entry.design_item_id)))
          .map((entry) => Number(entry.decoration_id))
      );

      const occupiedBoxes = existingDesignItems.map((di) => ({
        x: Number(di.posisi_x || 0),
        y: Number(di.posisi_y || 0),
        w: Number(di.Decoration?.panjang || 100),
        h: Number(di.Decoration?.lebar || 100),
      }));

      const addedItems = [];
      const skippedDuplicates = [];
      const skippedUnavailable = [];
      let staggerIdx = existingDesignItems.length;

      for (const rec of targetRecs) {
        const decId = Number(rec.decoration_id);
        if (alreadyAppliedDecIds.has(decId) && !parsed.data.allow_duplicate) {
          skippedDuplicates.push({
            decoration_id: decId,
            nama_dekorasi: rec.nama_dekorasi || 'Dekorasi',
          });
          continue;
        }

        const dek = await Decoration.findByPk(decId, { transaction: t });
        if (!dek || !bisaMenggunakanDekorasi(req.user, dek)) {
          skippedUnavailable.push({
            decoration_id: decId,
            nama_dekorasi: rec.nama_dekorasi || 'Dekorasi',
            alasan: 'Dekorasi sudah tidak aktif atau tidak dapat diakses.',
          });
          continue;
        }

        const placement = findSafeInitialPlacement(
          Number(dek.panjang || 100),
          Number(dek.lebar || 100),
          venue.venueWidthCm,
          venue.venueHeightCm,
          occupiedBoxes,
          staggerIdx++
        );
        if (!placement.ok) {
          skippedUnavailable.push({
            decoration_id: decId,
            nama_dekorasi: dek.nama_dekorasi,
            alasan: placement.pesan,
          });
          continue;
        }

        const cek2D = validasiItem2D(
          { decoration_id: dek.id, posisi_x: placement.posisi_x, posisi_y: placement.posisi_y, rotasi: 0 },
          dek,
          req.proyek
        );
        if (!cek2D.ok) {
          skippedUnavailable.push({
            decoration_id: decId,
            nama_dekorasi: dek.nama_dekorasi,
            alasan: cek2D.pesan,
          });
          continue;
        }

        const qty = Math.max(1, Math.min(200, Math.round(Number(rec.jumlah_disarankan || 1))));
        const created = await DesignItem.create(
          {
            design_id: design.id,
            decoration_id: dek.id,
            posisi_x: placement.posisi_x,
            posisi_y: placement.posisi_y,
            rotasi: 0,
            jumlah: qty,
            harga_satuan_snapshot: Number(dek.harga || 0),
          },
          { transaction: t }
        );

        existingAppliedList.push({
          decoration_id: dek.id,
          design_item_id: created.id,
          quantity: qty,
          applied_at: new Date().toISOString(),
        });
        alreadyAppliedDecIds.add(dek.id);

        addedItems.push({
          design_item_id: created.id,
          decoration_id: dek.id,
          nama_dekorasi: dek.nama_dekorasi,
          kategori: dek.kategori,
          posisi_x: created.posisi_x,
          posisi_y: created.posisi_y,
          rotasi: created.rotasi,
          jumlah: created.jumlah,
          harga_satuan: Number(dek.harga || 0),
        });
      }

      if (addedItems.length > 0) {
        appliedRecords[designKey] = existingAppliedList;
        await lockedUsage.update(
          {
            result_data: {
              ...currentData,
              applied_records: appliedRecords,
            },
          },
          { transaction: t }
        );
      }

      return { addedItems, skippedDuplicates, skippedUnavailable };
    });
  } catch (err) {
    console.error('[rekomendasi:terapkan] Gagal menerapkan rekomendasi:', err?.name || 'Error');
    return res.status(500).json({ pesan: 'Gagal menambahkan dekorasi dari rekomendasi ke rancangan.' });
  }

  const [segar, freshUsage] = await Promise.all([
    Design.findByPk(design.id, { include: includeRancanganLengkap() }),
    RecommendationUsage.findByPk(usage.id),
  ]);
  const segarPolos = signRancanganMedia(segar.toJSON(), req.user);

  const allDecIds = (freshUsage.result_data?.rekomendasi || []).map((r) => Number(r.decoration_id)).filter(Boolean);
  const dekRows = allDecIds.length > 0
    ? await Decoration.findAll({ where: { id: { [Op.in]: allDecIds } } })
    : [];
  const dekMap = new Map(dekRows.map((d) => [d.id, d]));
  const session = formatSavedSession(freshUsage, dekMap, segar.DesignItems || [], design.id, req.user);

  return res.json({
    data: {
      recommendation_id: usage.id,
      already_applied: txResult.addedItems.length === 0 && txResult.skippedDuplicates.length > 0,
      added_items: txResult.addedItems,
      skipped_duplicates: txResult.skippedDuplicates,
      skipped_unavailable: txResult.skippedUnavailable,
      session,
      rancangan: {
        ...segarPolos,
        proyek: segarPolos.Project,
      },
    },
  });
});

router.post('/:projectId', authWajib, rekomendasiLimiter, muatProyek, async (req, res) => {
  if (req.user.role === 'admin') {
    return res.status(403).json({ pesan: 'Fitur rekomendasi dekorasi hanya tersedia untuk Wedding Organizer.' });
  }

  let reservedUsageId = null;
  try {
    const requestData = {
      nama_venue: req.proyek.nama_venue,
      panjang_venue: req.proyek.panjang_venue,
      lebar_venue: req.proyek.lebar_venue,
      jumlah_tamu: req.proyek.jumlah_tamu,
      tema: req.proyek.tema,
      anggaran: req.proyek.anggaran,
    };

    const kuota = await reservasiKuotaRekomendasi(req.user.id, req.proyek.id, requestData);
    if (!kuota.boleh) {
      return res.status(403).json({ pesan: kuota.pesan, data: kuota });
    }
    reservedUsageId = kuota.usageId;

    const hasil = await geminiService.buatRekomendasiDekorasi(requestData, req.user.id);
    const rekomendasi = hasil.rekomendasi;

    const persistedPayload = {
      ...hasil,
      applied_records: {},
    };
    await RecommendationUsage.update({ result_data: persistedPayload }, { where: { id: reservedUsageId } });
    const savedId = reservedUsageId;
    reservedUsageId = null;

    const kuotaTerbaru = await cekKuotaRekomendasi(req.user.id, req.proyek.id);

    return res.json({
      data: {
        recommendation_id: savedId,
        created_at: new Date().toISOString(),
        rekomendasi,
        ringkasan: hasil.ringkasan,
        kuota: kuotaTerbaru,
      },
    });
  } catch (err) {
    if (reservedUsageId) {
      await RecommendationUsage.destroy({ where: { id: reservedUsageId } }).catch(() => {});
    }
    if (err?.kode === 'GEMINI_API_KEY_TIDAK_ADA') {
      return res.status(503).json({ pesan: 'Rekomendasi AI belum diaktifkan. Silakan coba lagi nanti.' });
    }
    if (err?.kode === 'GEMINI_ERROR' || err?.kode === 'GEMINI_RESPONSE_INVALID' || err?.kode === 'REKOMENDASI_TIDAK_VALID') {
      return res.status(502).json({ pesan: 'Gagal membuat rekomendasi dari AI. Silakan coba lagi.' });
    }
    return res.status(500).json({ pesan: 'Gagal membuat rekomendasi dekorasi. Silakan coba lagi.' });
  }
});

module.exports = router;
