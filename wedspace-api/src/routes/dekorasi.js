const express = require('express');
const multer = require('multer');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { z } = require('zod');
const { Op } = require('sequelize');
const { Decoration, DesignItem, User, Model3DLibrary } = require('../models');
const { authWajib } = require('../middleware/auth');
const { zStrictBoolean, escapeSqlLike, validateUploadedFileContent } = require('../utils/validation');
const {
  adalahPemilik,
  bisaMelihatDekorasi,
  bisaMengubahDekorasi,
  bisaMenghapusDekorasi,
  bisaMengubahVisibilitas,
  formatDekorasiRespons,
  filterKatalogAkses,
} = require('../services/dekorasiAuth');

const router = express.Router();

const dirGambar = path.join(__dirname, '..', '..', 'uploads', 'gambar');
const dirModel = path.join(__dirname, '..', '..', 'uploads', 'model');
for (const dir of [dirGambar, dirModel]) fs.mkdirSync(dir, { recursive: true });

const penyimpanan = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, file.fieldname === 'model_3d' ? dirModel : dirGambar);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const unik = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${ext}`;
    cb(null, unik);
  },
});

const ALLOWED_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function filterFile(req, file, cb) {
  if (file.fieldname === 'gambar') {
    const ekstensi = path.extname(file.originalname || '').toLowerCase();
    if (/^image\/(png|jpe?g|webp)$/.test(file.mimetype) && ALLOWED_IMAGE_EXT.has(ekstensi)) {
      return cb(null, true);
    }
    return cb(new Error('File gambar harus berformat PNG, JPG, atau WebP.'));
  }
  if (file.fieldname === 'model_3d') {
    const ekstensi = path.extname(file.originalname || '').toLowerCase();
    if (['.glb', '.gltf', '.obj', '.dae'].includes(ekstensi)) return cb(null, true);
    return cb(new Error('File model 3D harus berformat GLB, glTF, OBJ, atau DAE (ekspor SketchUp).'));
  }
  return cb(new Error(`Field file tidak dikenal: ${file.fieldname}.`));
}

const upload = multer({ storage: penyimpanan, fileFilter: filterFile, limits: { fileSize: 20 * 1024 * 1024 } });
const uploadDuaFile = upload.fields([
  { name: 'gambar', maxCount: 1 },
  { name: 'model_3d', maxCount: 1 },
]);

function hapusFileUpload(req) {
  const semua = [...(req.files?.gambar || []), ...(req.files?.model_3d || [])];
  for (const f of semua) fs.unlink(f.path, () => {});
}

// Middleware: Hanya Wedding Organizer (bukan admin) yang boleh mengubah/menghapus dekorasi miliknya
function hanyaWO(req, res, next) {
  if (req.user?.role !== 'wo') {
    return res.status(403).json({ pesan: 'Hanya Wedding Organizer yang berhak mengelola dekorasi.' });
  }
  return next();
}

// Middleware: WO (untuk katalog pribadi) atau Admin (untuk Katalog Komunitas platform) boleh menambah dekorasi
function hanyaWOAtauAdmin(req, res, next) {
  if (!['wo', 'admin'].includes(req.user?.role)) {
    return res.status(403).json({ pesan: 'Hanya Wedding Organizer atau Admin yang berhak menambahkan dekorasi.' });
  }
  return next();
}

const skemaDekorasi = z.object({
  nama_dekorasi: z.string().trim().min(1, 'Nama dekorasi wajib diisi'),
  kategori: z.string().trim().min(1, 'Kategori wajib diisi'),
  harga: z.coerce.number().int('Harga harus bilangan bulat').nonnegative('Harga tidak boleh negatif'),
  panjang: z.coerce.number().finite('Panjang tidak valid').positive('Panjang harus lebih dari 0'),
  lebar: z.coerce.number().finite('Lebar tidak valid').positive('Lebar harus lebih dari 0'),
  tinggi: z.coerce.number().finite('Tinggi tidak valid').positive('Tinggi harus lebih dari 0'),
  deskripsi: z.string().max(2000).optional().default(''),
  is_active: zStrictBoolean(true),
  model_3d_source: z.enum(['library', 'upload', 'placeholder']).optional(),
  library_model_id: z.coerce.number().int().positive().nullable().optional(),
});

async function validasiLibraryModelId(libraryModelId) {
  if (!libraryModelId) return { ok: true };
  const libModel = await Model3DLibrary.findByPk(libraryModelId);
  if (!libModel || !libModel.is_active) {
    return { ok: false, pesan: 'Model 3D library tidak ditemukan atau tidak aktif.' };
  }
  return { ok: true };
}

const skemaVisibilitas = z.object({
  visibility: z.enum(['private', 'public'], {
    errorMap: () => ({ message: 'Visibilitas harus private atau public.' }),
  }),
});

/**
 * GET /api/dekorasi
 * Mengambil katalog dekorasi aktif yang dapat diakses pengguna:
 * - WO: Dekorasi miliknya (private/public), dekorasi public WO lain, dan dekorasi platform WedSpace.
 * - Admin: Hanya dekorasi public platform / komunitas (tidak boleh mengakses dekorasi private).
 */
router.get('/', authWajib, async (req, res) => {
  const { q, kategori, scope, visibility, include_inactive } = req.query;

  const kondisiAnd = [...filterKatalogAkses(req.user)];

  // Default: hanya dekorasi aktif yang muncul di katalog.
  // Hanya Admin yang diizinkan menyertakan dekorasi nonaktif/diarsipkan melalui ?include_inactive=true.
  const bolehSertakanNonaktif = req.user.role === 'admin' && String(include_inactive || '').toLowerCase() === 'true';
  if (!bolehSertakanNonaktif) {
    kondisiAnd.push({ is_active: true });
  }

  if (kategori) {
    kondisiAnd.push({ kategori });
  }

  if (q) {
    const qSafe = escapeSqlLike(q);
    if (qSafe) {
      kondisiAnd.push({ nama_dekorasi: { [Op.like]: `%${qSafe}%` } });
    }
  }

  // Filter opsional untuk fleksibilitas (mendukung Tahap 3)
  if (visibility && ['private', 'public'].includes(visibility)) {
    kondisiAnd.push({ visibility });
  }

  if (scope === 'mine' && req.user.role === 'wo') {
    kondisiAnd.push({ created_by_user_id: req.user.id });
  } else if (scope === 'community') {
    kondisiAnd.push({
      visibility: 'public',
      [Op.or]: [
        { created_by_user_id: { [Op.ne]: req.user.id } },
        { created_by_user_id: null },
      ],
    });
  }

  const data = await Decoration.findAll({
    where: { [Op.and]: kondisiAnd },
    include: [
      { model: User, attributes: ['id', 'nama'] },
      { model: Model3DLibrary },
    ],
    order: [['id', 'ASC']],
  });

  return res.json({
    data: data.map((d) => formatDekorasiRespons(d, req.user)),
  });
});

/**
 * GET /api/dekorasi/library-3d
 * Mengambil daftar aset 3D bawaan platform (Platform 3D Library).
 * Dapat diakses oleh pengguna yang sudah terotentikasi.
 */
router.get('/library-3d', authWajib, async (req, res) => {
  try {
    const list = await Model3DLibrary.findAll({
      where: { is_active: true },
      order: [['kategori', 'ASC'], ['nama_model', 'ASC']],
    });
    return res.json({
      pesan: 'Daftar model 3D library berhasil diambil.',
      data: list,
    });
  } catch (error) {
    return res.status(500).json({ pesan: 'Gagal memuat model 3D library.' });
  }
});

/**
 * GET /api/dekorasi/:id
 * Melihat detail dekorasi.
 * Ditolak jika dekorasi private milik pengguna lain.
 */
router.get('/:id', authWajib, async (req, res) => {
  const item = await Decoration.findByPk(req.params.id, {
    include: [
      { model: User, attributes: ['id', 'nama'] },
      { model: Model3DLibrary },
    ],
  });

  if (!item) {
    return res.status(404).json({ pesan: 'Dekorasi tidak ditemukan.' });
  }

  // Cek hak akses melihat dekorasi
  if (!bisaMelihatDekorasi(req.user, item)) {
    return res.status(403).json({ pesan: 'Kamu tidak memiliki akses ke dekorasi ini.' });
  }

  // Jika dekorasi tidak aktif, hanya pemilik yang boleh melihatnya
  if (!item.is_active && !adalahPemilik(req.user, item)) {
    return res.status(404).json({ pesan: 'Dekorasi tidak ditemukan.' });
  }

  return res.json({ data: formatDekorasiRespons(item, req.user) });
});

/**
 * POST /api/dekorasi
 * Menambahkan dekorasi baru.
 * - WO: created_by_user_id otomatis diisi dari req.user.id (JWT), visibility otomatis private.
 * - Admin: created_by_user_id otomatis null (platform WedSpace), visibility otomatis public (tampil di Katalog Komunitas).
 * - Input created_by_user_id dan visibility dari client selalu diabaikan demi keamanan.
 */
router.post('/', authWajib, hanyaWOAtauAdmin, (req, res, next) => {
  uploadDuaFile(req, res, (err) => {
    if (err) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: err.message });
    }
    return next();
  });
}, async (req, res) => {
  const parsed = skemaDekorasi.safeParse(req.body);
  if (!parsed.success) {
    hapusFileUpload(req);
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const fileGambar = req.files?.gambar?.[0];
  const fileModel = req.files?.model_3d?.[0];

  if (fileGambar) {
    const checkImg = validateUploadedFileContent(fileGambar.path, 'image');
    if (!checkImg.ok) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: checkImg.pesan });
    }
  }
  if (fileModel) {
    const checkModel = validateUploadedFileContent(fileModel.path, 'model_3d');
    if (!checkModel.ok) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: checkModel.pesan });
    }
  }

  const cekLib = await validasiLibraryModelId(parsed.data.library_model_id);
  if (!cekLib.ok) {
    hapusFileUpload(req);
    return res.status(400).json({ pesan: cekLib.pesan });
  }

  // Tentukan model_3d_source
  let modelSource = parsed.data.model_3d_source;
  if (fileModel) {
    modelSource = 'upload';
  } else if (parsed.data.library_model_id) {
    modelSource = 'library';
  } else if (!modelSource) {
    modelSource = 'placeholder';
  }

  const isAdmin = req.user.role === 'admin';
  const ownerUserId = isAdmin ? null : req.user.id;
  const assignedVisibility = isAdmin ? 'public' : 'private';

  // Cegah duplikasi tidak sengaja akibat klik ganda dalam jendela 10 detik
  const recentCutoff = new Date(Date.now() - 10 * 1000);
  const duplikatBaru = await Decoration.findOne({
    where: {
      created_by_user_id: ownerUserId,
      nama_dekorasi: parsed.data.nama_dekorasi.trim(),
      kategori: parsed.data.kategori.trim(),
      created_at: { [Op.gte]: recentCutoff },
    },
  });
  if (duplikatBaru) {
    hapusFileUpload(req);
    return res.status(409).json({
      pesan: 'Dekorasi dengan nama dan kategori yang sama baru saja ditambahkan. Hindari pengiriman ganda.',
      data: formatDekorasiRespons(duplikatBaru, req.user),
    });
  }

  // Identitas pemilik dan visibilitas awal ditentukan backend secara ketat (mengabaikan input client)
  const payload = {
    ...parsed.data,
    nama_dekorasi: parsed.data.nama_dekorasi.trim(),
    kategori: parsed.data.kategori.trim(),
    gambar: fileGambar ? `/uploads/gambar/${fileGambar.filename}` : null,
    model_3d: fileModel ? `/uploads/model/${fileModel.filename}` : null,
    model_3d_source: modelSource,
    library_model_id: parsed.data.library_model_id || null,
    created_by_user_id: ownerUserId,
    created_by_admin_id: isAdmin ? req.user.id : null,
    visibility: assignedVisibility,
    is_active: isAdmin ? true : parsed.data.is_active,
  };

  const dibuat = await Decoration.create(payload);
  const baru = await Decoration.findByPk(dibuat.id, {
    include: [
      { model: User, attributes: ['id', 'nama'] },
      { model: Model3DLibrary },
    ],
  });

  return res.status(201).json({
    pesan: isAdmin
      ? 'Dekorasi berhasil ditambahkan ke Katalog Komunitas.'
      : 'Dekorasi berhasil ditambahkan ke katalog pribadi.',
    data: formatDekorasiRespons(baru, req.user),
  });
});

/**
 * PUT /api/dekorasi/:id
 * Mengubah informasi dekorasi.
 * Hanya WO pemilik atau Admin pembuat dekorasi komunitas tersebut yang berhak mengubah.
 * Perubahan created_by_user_id & created_by_admin_id selalu diabaikan.
 */
async function cekIzinUbahDekorasi(req, res, next) {
  const item = await Decoration.findByPk(req.params.id, {
    include: [{ model: User, attributes: ['id', 'nama', 'username_email'] }],
  });
  if (!item) {
    return res.status(404).json({ pesan: 'Dekorasi tidak ditemukan.' });
  }
  if (!bisaMengubahDekorasi(req.user, item)) {
    return res.status(403).json({ pesan: 'Kamu tidak memiliki hak untuk mengubah dekorasi ini.' });
  }
  req.dekorasiTarget = item;
  return next();
}

router.put('/:id', authWajib, hanyaWOAtauAdmin, cekIzinUbahDekorasi, (req, res, next) => {
  uploadDuaFile(req, res, (err) => {
    if (err) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: err.message });
    }
    return next();
  });
}, async (req, res) => {
  const item = req.dekorasiTarget;

  const parsed = skemaDekorasi.partial().safeParse(req.body);
  if (!parsed.success) {
    hapusFileUpload(req);
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const dataUpdate = { ...parsed.data };
  // Cegah manipulasi pemilik dekorasi
  delete dataUpdate.created_by_user_id;
  delete dataUpdate.created_by_admin_id;
  if (req.user.role === 'admin') {
    // Dekorasi komunitas milik Admin wajib tetap publik & aktif saat diedit
    dataUpdate.visibility = 'public';
    delete dataUpdate.is_active;
  }

  // Perbarui file jika ada file baru diunggah
  const fileGambar = req.files?.gambar?.[0];
  const fileModel = req.files?.model_3d?.[0];

  if (fileGambar) {
    const checkImg = validateUploadedFileContent(fileGambar.path, 'image');
    if (!checkImg.ok) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: checkImg.pesan });
    }
  }
  if (fileModel) {
    const checkModel = validateUploadedFileContent(fileModel.path, 'model_3d');
    if (!checkModel.ok) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: checkModel.pesan });
    }
  }
  if (fileGambar) {
    dataUpdate.gambar = `/uploads/gambar/${fileGambar.filename}`;
  }
  if (fileModel) {
    dataUpdate.model_3d = `/uploads/model/${fileModel.filename}`;
    dataUpdate.model_3d_source = 'upload';
  } else if (parsed.data.library_model_id) {
    const cekLib = await validasiLibraryModelId(parsed.data.library_model_id);
    if (!cekLib.ok) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: cekLib.pesan });
    }
    dataUpdate.model_3d_source = 'library';
  }

  // Jika payload mengirimkan perubahan visibility (hanya untuk WO pemilik)
  if (req.user.role === 'wo' && req.body.visibility !== undefined) {
    const validasiVis = skemaVisibilitas.safeParse({ visibility: req.body.visibility });
    if (!validasiVis.success) {
      hapusFileUpload(req);
      return res.status(400).json({ pesan: validasiVis.error.issues[0].message });
    }
    dataUpdate.visibility = validasiVis.data.visibility;
  }

  const oldGambar = fileGambar && item.gambar && item.gambar.startsWith('/uploads/gambar/') ? item.gambar : null;
  const oldModel = fileModel && item.model_3d && item.model_3d.startsWith('/uploads/model/') ? item.model_3d : null;

  await item.update(dataUpdate);

  // Hapus file lama yang tergantikan secara aman jika tidak lagi direferensikan dekorasi lain
  for (const oldRel of [oldGambar, oldModel].filter(Boolean)) {
    const masihDipakai = await Decoration.count({
      where: { [Op.or]: [{ gambar: oldRel }, { model_3d: oldRel }] },
    });
    if (masihDipakai === 0) {
      const target = path.resolve(__dirname, '..', '..', oldRel.replace(/^\/+/, ''));
      const uploadsRoot = path.resolve(__dirname, '..', '..', 'uploads');
      if (target.startsWith(uploadsRoot + path.sep)) {
        fs.unlink(target, () => {});
      }
    }
  }
  const segar = await Decoration.findByPk(item.id, {
    include: [
      { model: User, attributes: ['id', 'nama'] },
      { model: Model3DLibrary },
    ],
  });

  return res.json({
    pesan: 'Dekorasi berhasil diperbarui.',
    data: formatDekorasiRespons(segar, req.user),
  });
});

/**
 * PATCH /api/dekorasi/:id/visibility
 * Mengatur visibilitas dekorasi (private atau public).
 * Hanya WO pemilik yang dapat mengubah visibilitas.
 */
router.patch('/:id/visibility', authWajib, hanyaWO, async (req, res) => {
  const parsed = skemaVisibilitas.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const item = await Decoration.findByPk(req.params.id, {
    include: [{ model: User, attributes: ['id', 'nama', 'username_email'] }],
  });

  if (!item) {
    return res.status(404).json({ pesan: 'Dekorasi tidak ditemukan.' });
  }

  if (!bisaMengubahVisibilitas(req.user, item)) {
    return res.status(403).json({ pesan: 'Hanya pemilik yang dapat mengubah visibilitas dekorasi.' });
  }

  await item.update({ visibility: parsed.data.visibility });

  const segar = await Decoration.findByPk(item.id, {
    include: [{ model: User, attributes: ['id', 'nama', 'username_email'] }],
  });

  return res.json({
    pesan: `Visibilitas dekorasi berhasil diubah menjadi ${parsed.data.visibility}.`,
    data: formatDekorasiRespons(segar, req.user),
  });
});

/**
 * DELETE /api/dekorasi/:id
 * Mengarsipkan / menonaktifkan dekorasi (is_active = false) untuk menjaga integritas rancangan lama.
 * Hanya WO pemilik atau Admin pembuat dekorasi komunitas yang berhak menonaktifkan.
 */
router.delete('/:id', authWajib, hanyaWOAtauAdmin, async (req, res) => {
  const item = await Decoration.findByPk(req.params.id, {
    include: [{ model: User, attributes: ['id', 'nama'] }],
  });

  if (!item) {
    return res.status(404).json({ pesan: 'Dekorasi tidak ditemukan.' });
  }

  if (!bisaMenghapusDekorasi(req.user, item)) {
    return res.status(403).json({ pesan: 'Kamu tidak memiliki hak untuk menghapus dekorasi ini.' });
  }

  // Gunakan mekanisme pengarsipan lunak (is_active = false) agar rancangan lama tetap utuh
  await item.update({ is_active: false });

  return res.json({
    pesan: req.user.role === 'admin'
      ? 'Dekorasi berhasil diarsipkan dari Katalog Komunitas.'
      : 'Dekorasi dinonaktifkan.',
    data: formatDekorasiRespons(item, req.user),
  });
});

module.exports = router;
