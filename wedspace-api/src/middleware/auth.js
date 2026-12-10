const jwt = require('jsonwebtoken');
const { User } = require('../models');

async function authWajib(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ pesan: 'Token tidak ditemukan. Silakan login dulu.' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    // Token challenge MFA, enrollment MFA, dan token media terbatas tidak boleh dipakai mengakses API utama
    if (decoded.type === 'mfa_challenge') {
      return res.status(401).json({ pesan: 'Verifikasi MFA belum selesai. Selesaikan autentikasi dua faktor terlebih dahulu.' });
    }
    if (decoded.type === 'mfa_enrollment') {
      return res.status(401).json({
        code: 'ADMIN_MFA_ENROLLMENT_REQUIRED',
        pesan: 'Aktivasi MFA Admin wajib diselesaikan terlebih dahulu sebelum mengakses API.',
      });
    }
    if (decoded.type === 'media_access' || decoded.type !== undefined) {
      return res.status(401).json({ pesan: 'Token tidak dapat digunakan untuk mengakses API ini.' });
    }

    const user = await User.findByPk(decoded.id, {
      attributes: ['id', 'role', 'nama', 'is_active', 'token_version', 'mfa_enabled'],
    });
    if (!user) {
      return res.status(401).json({ pesan: 'Akun tidak ditemukan atau sesi tidak valid.' });
    }
    if (user.is_active === false) {
      return res.status(403).json({ pesan: 'Akun Anda dinonaktifkan. Hubungi administrator.' });
    }
    const currentTokenVersion = Number(user.token_version || 0);
    const tokenVersionClaim = decoded.tv !== undefined ? Number(decoded.tv) : null;
    if (
      (tokenVersionClaim !== null && tokenVersionClaim !== currentTokenVersion) ||
      (tokenVersionClaim === null && currentTokenVersion > 0)
    ) {
      return res.status(401).json({ pesan: 'Sesi Anda telah berakhir. Silakan login kembali.' });
    }

    req.user = {
      ...decoded,
      id: user.id,
      role: user.role, // selalu gunakan role aktual dari database
      nama: user.nama,
      mfa_enabled: Boolean(user.mfa_enabled),
      mfa_verified: Boolean(decoded.mfa_verified),
    };
    return next();
  } catch (err) {
    return res.status(401).json({ pesan: 'Token tidak valid atau kedaluwarsa.' });
  }
}

/**
 * Middleware khusus untuk endpoint pendaftaran MFA Admin (/mfa/setup & /mfa/confirm).
 * Menerima token tantangan sempit `mfa_enrollment` atau sesi Admin yang valid,
 * namun tetap memeriksa status aktif, role admin, dan `token_version` di database.
 */
async function authAdminMfaEnrollment(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ pesan: 'Token autentikasi diperlukan untuk pendaftaran MFA Admin.' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    const allowedType = decoded.type === undefined || decoded.type === 'mfa_enrollment';
    if (!allowedType) {
      return res.status(401).json({ pesan: 'Token ini tidak dapat digunakan untuk pendaftaran MFA.' });
    }

    const user = await User.findByPk(decoded.id, {
      attributes: ['id', 'role', 'nama', 'is_active', 'token_version', 'mfa_enabled'],
    });
    if (!user) {
      return res.status(401).json({ pesan: 'Akun tidak ditemukan atau sesi tidak valid.' });
    }
    if (user.is_active === false) {
      return res.status(403).json({ pesan: 'Akun Anda dinonaktifkan. Hubungi administrator.' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({ pesan: 'Hanya admin yang boleh mengakses.' });
    }
    const currentTokenVersion = Number(user.token_version || 0);
    const tokenVersionClaim = decoded.tv !== undefined ? Number(decoded.tv) : null;
    if (
      (tokenVersionClaim !== null && tokenVersionClaim !== currentTokenVersion) ||
      (tokenVersionClaim === null && currentTokenVersion > 0)
    ) {
      return res.status(401).json({ pesan: 'Sesi pendaftaran MFA telah berakhir. Silakan login kembali.' });
    }

    req.user = {
      ...decoded,
      id: user.id,
      role: user.role,
      nama: user.nama,
      mfa_enabled: Boolean(user.mfa_enabled),
      mfa_verified: Boolean(decoded.mfa_verified),
      enrollment_only: decoded.type === 'mfa_enrollment',
    };
    return next();
  } catch {
    return res.status(401).json({ pesan: 'Token pendaftaran MFA tidak valid atau kedaluwarsa.' });
  }
}

function adminSaja(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ pesan: 'Hanya admin yang boleh mengakses.' });
  }
  if (!req.user?.mfa_enabled || !req.user?.mfa_verified) {
    return res.status(403).json({
      code: 'ADMIN_MFA_REQUIRED',
      pesan: 'Akses Admin memerlukan MFA TOTP yang aktif dan terverifikasi. Selesaikan aktivasi MFA terlebih dahulu.',
    });
  }
  return next();
}

module.exports = { authWajib, authAdminMfaEnrollment, adminSaja };
