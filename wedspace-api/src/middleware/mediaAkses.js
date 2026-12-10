const path = require('node:path');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { Decoration, User } = require('../models');
const { createStorageAdapter, resolveStorageDriver } = require('../services/storageService');

/**
 * Middleware untuk mengamankan akses file dekorasi (gambar dan model 3D).
 * - Mencegah path traversal (menolak separator path, "..", null byte, dan cek containment).
 * - Fail-closed: file yang tidak terdaftar pada tabel Decoration tidak disajikan (404).
 * - File dekorasi publik: dapat diakses langsung untuk kebutuhan rendering frontend (img/3D).
 * - File dekorasi privat: HANYA dapat diakses oleh WO pemilik aktif dengan sesi valid (token_version cocok, bukan mfa_challenge).
 */
async function periksaAksesMedia(req, res, next) {
  const { tipe, file } = req.params;
  if (!['gambar', 'model'].includes(tipe)) {
    return next();
  }

  // Validasi nama file ketat untuk mencegah path traversal (termasuk %5c / backslash pada Windows)
  const rawFile = String(file || '');
  if (
    !rawFile ||
    rawFile.includes('\0') ||
    rawFile.includes('/') ||
    rawFile.includes('\\') ||
    rawFile.includes('..') ||
    path.basename(rawFile) !== rawFile
  ) {
    return res.status(400).json({ pesan: 'Nama file tidak valid.' });
  }

  const driver = resolveStorageDriver();
  const baseDir = path.resolve(__dirname, '..', '..', 'uploads', tipe);
  const filePath = path.resolve(baseDir, rawFile);
  if (!filePath.startsWith(baseDir + path.sep)) {
    return res.status(400).json({ pesan: 'Path file tidak valid.' });
  }

  const storageKey = `${tipe}/${rawFile}`;
  const storageAdapter = driver === 's3' ? createStorageAdapter() : null;
  if (driver === 'local' && !fs.existsSync(filePath)) {
    return res.status(404).json({ pesan: 'File tidak ditemukan.' });
  }

  const urlRelatif = `/uploads/${tipe}/${rawFile}`;

  const ext = path.extname(rawFile).toLowerCase();
  const kirimFileAman = async (isPrivate = false) => {
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (isPrivate) {
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
      }
      // Format model berbasis teks/XML (.dae/.obj) wajib disajikan aman tanpa eksekusi dokumen inline
      if (tipe === 'model' && (ext === '.dae' || ext === '.obj')) {
        res.setHeader('Content-Type', ext === '.dae' ? 'application/octet-stream' : 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${rawFile}"`);
        res.setHeader('Content-Security-Policy', 'sandbox');
      }
    }
    if (storageAdapter) {
      const buf = await storageAdapter.getObjectBuffer(storageKey);
      if (!buf) {
        return res.status(404).json({ pesan: 'File tidak ditemukan.' });
      }
      if (typeof res.setHeader === 'function' && tipe === 'model' && ext === '.glb') {
        res.setHeader('Content-Type', 'model/gltf-binary');
      } else if (typeof res.setHeader === 'function' && tipe === 'gambar') {
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        res.setHeader('Content-Type', mime);
      }
      return res.status(200).send(buf);
    }
    return res.sendFile(filePath);
  };

  try {
    // Cari dekorasi yang menggunakan file ini
    const dekorasi = await Decoration.findOne({
      where: {
        [Op.or]: [
          { gambar: urlRelatif },
          { model_3d: urlRelatif },
        ],
      },
    });

    // Fail-closed: jangan sajikan file yatim / tidak terdaftar tanpa otorisasi
    if (!dekorasi) {
      return res.status(404).json({ pesan: 'File tidak ditemukan.' });
    }

    // Jika dekorasi publik atau aset bawaan platform WedSpace, izinkan akses publik
    if (dekorasi.visibility === 'public') {
      return kirimFileAman();
    }

    // Jika dekorasi berstatus privat, verifikasi Authorization Bearer (session JWT)
    // ATAU short-lived resource-scoped media token (?mt=). Tolak raw session JWT pada ?token=.
    if (req.query?.token) {
      return res.status(403).json({
        code: 'QUERY_SESSION_JWT_FORBIDDEN',
        pesan: 'Penggunaan token sesi pada query string (?token=) tidak diizinkan demi keamanan.',
      });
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
      return res.status(403).json({ pesan: 'Akses ditolak ke file dekorasi privat.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(String(token), process.env.JWT_SECRET);
    } catch {
      return res.status(403).json({ pesan: 'Token tidak valid atau kedaluwarsa untuk mengakses file privat.' });
    }

    if (decoded.type === 'mfa_challenge') {
      return res.status(403).json({ pesan: 'Verifikasi MFA belum selesai.' });
    }

    if (isMediaToken) {
      if (decoded.type !== 'media_access' || decoded.res !== urlRelatif) {
        return res.status(403).json({
          code: 'MEDIA_TOKEN_SCOPE_MISMATCH',
          pesan: 'Token media tidak berlaku untuk file ini.',
        });
      }
    } else if (decoded.type === 'media_access') {
      if (decoded.res !== urlRelatif) {
        return res.status(403).json({
          code: 'MEDIA_TOKEN_SCOPE_MISMATCH',
          pesan: 'Token media tidak berlaku untuk file ini.',
        });
      }
    }

    const dbUser = await User.findByPk(decoded.id, {
      attributes: ['id', 'role', 'is_active', 'token_version'],
    });
    if (!dbUser || dbUser.is_active === false) {
      return res.status(403).json({ pesan: 'Akses ditolak: akun tidak aktif atau tidak ditemukan.' });
    }

    const currentTokenVersion = Number(dbUser.token_version || 0);
    const tokenVersionClaim = decoded.tv !== undefined ? Number(decoded.tv) : null;
    if (
      (tokenVersionClaim !== null && tokenVersionClaim !== currentTokenVersion) ||
      (tokenVersionClaim === null && currentTokenVersion > 0)
    ) {
      return res.status(403).json({ pesan: 'Sesi Anda telah berakhir. Silakan login kembali.' });
    }

    // Hanya WO pemilik yang berhak mengakses file privat
    if (dbUser.role === 'wo' && dbUser.id === dekorasi.created_by_user_id) {
      return kirimFileAman(true);
    }

    return res.status(403).json({ pesan: 'Akses ditolak ke file dekorasi privat milik pengguna lain.' });
  } catch (error) {
    return next(error);
  }
}

module.exports = { periksaAksesMedia };
