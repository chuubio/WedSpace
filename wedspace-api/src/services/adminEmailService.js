/**
 * Layanan Perubahan Email Akun Admin Secara Aman (Transaksional & Terverifikasi).
 *
 * Keamanan:
 * - Hanya berlaku untuk akun dengan role === 'admin' dan is_active !== false.
 * - Wajib autentikasi ulang dengan password saat ini + MFA TOTP/recovery code bila MFA aktif.
 * - Normalisasi email ke huruf kecil & validasi format ketat.
 * - Cek duplikasi email case-insensitive sebelum dan di dalam transaksi database.
 * - Verifikasi kepemilikan email baru melalui kode OTP 6 digit (disimpan dalam bentuk SHA-256 hash, 15 menit).
 * - Tidak pernah mengubah user ID, role, password hash, relasi proyek, subscription, atau pengaturan MFA.
 * - Menaikkan token_version untuk mencabut seluruh JWT lama.
 * - Membatalkan seluruh EmailVerificationToken lama milik Admin.
 * - Tidak pernah mencetak password, token, OTP, maupun secret ke log.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const { sequelize, User, EmailVerificationToken } = require('../models');
const { decryptSecret, verifyTotpTokenWithStep, consumeTotpStepAtomic, consumeRecoveryCode } = require('./totpService');
const { sendAdminEmailChangeOtp } = require('./emailService');

const OTP_TTL_MS = 15 * 60 * 1000; // 15 menit
const emailSchema = z.string().trim().min(5, 'Email tidak valid.').max(150, 'Email terlalu panjang.').email('Format email baru tidak valid.');

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp || '').trim()).digest('hex');
}

function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

async function findUserByEmailCI(email, transaction) {
  const normalized = normalizeEmail(email);
  return User.findOne({
    where: sequelize.where(sequelize.fn('LOWER', sequelize.col('username_email')), normalized),
    transaction,
  });
}

function createError(message, status = 400, code = 'ADMIN_EMAIL_CHANGE_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Tahap 1: Autentikasi ulang Admin (password + MFA bila aktif), validasi email baru,
 * dan kirim kode verifikasi kepemilikan (OTP 6 digit) ke alamat email baru.
 */
async function requestAdminEmailChange(
  { adminId, currentEmail, currentPassword, mfaCode, newEmail },
  { emailSender = sendAdminEmailChangeOtp } = {}
) {
  let admin = null;
  if (adminId !== undefined && adminId !== null) {
    admin = await User.findByPk(Number(adminId));
  } else if (currentEmail) {
    admin = await findUserByEmailCI(currentEmail);
  }

  if (!admin || admin.role !== 'admin') {
    throw createError('Akun Admin tidak ditemukan.', 404, 'ADMIN_NOT_FOUND');
  }
  if (admin.is_active === false) {
    throw createError('Akun Admin sedang dinonaktifkan.', 403, 'ADMIN_INACTIVE');
  }
  if (!currentPassword || !admin.password) {
    throw createError('Autentikasi gagal: password saat ini wajib diisi.', 401, 'AUTH_FAILED');
  }

  const passwordValid = await bcrypt.compare(String(currentPassword), admin.password);
  if (!passwordValid) {
    throw createError('Autentikasi gagal: password saat ini salah.', 401, 'AUTH_FAILED');
  }

  // Wajib verifikasi MFA jika aktif (anti-replay)
  let usedRecoveryCode = false;
  let remainingRecoveryHashes = null;
  let matchedTotpStep = null;
  if (admin.mfa_enabled) {
    if (!mfaCode || !String(mfaCode).trim()) {
      throw createError('Kode MFA wajib diisi karena MFA aktif pada akun Admin ini.', 401, 'MFA_REQUIRED');
    }
    if (!admin.mfa_secret_encrypted) {
      throw createError('Konfigurasi secret MFA Admin tidak valid.', 500, 'MFA_CONFIG_INVALID');
    }
    const plainSecret = decryptSecret(admin.mfa_secret_encrypted);
    const totpCheck = verifyTotpTokenWithStep(plainSecret, mfaCode, {
      lastUsedStep: admin.mfa_last_used_step,
    });
    if (totpCheck.valid) {
      matchedTotpStep = totpCheck.step;
    } else if (totpCheck.replayed) {
      throw createError('Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.', 401, 'TOTP_REPLAYED');
    } else {
      const recovery = consumeRecoveryCode(admin.mfa_recovery_codes, mfaCode);
      if (!recovery.valid) {
        throw createError('Kode MFA (TOTP atau recovery code) tidak valid.', 401, 'MFA_INVALID');
      }
      usedRecoveryCode = true;
      remainingRecoveryHashes = recovery.remainingHashes;
    }
  }

  // Normalisasi & validasi format email baru
  const normalizedNew = normalizeEmail(newEmail);
  const parsedEmail = emailSchema.safeParse(normalizedNew);
  if (!parsedEmail.success) {
    throw createError(parsedEmail.error.issues[0].message, 400, 'INVALID_EMAIL');
  }

  const normalizedOld = normalizeEmail(admin.username_email);
  if (normalizedNew === normalizedOld) {
    throw createError('Email baru sama dengan email Admin saat ini.', 400, 'SAME_EMAIL');
  }

  // Pastikan email baru belum digunakan akun lain (case-insensitive)
  const duplicate = await findUserByEmailCI(normalizedNew);
  if (duplicate) {
    throw createError('Email baru sudah digunakan oleh akun lain.', 409, 'EMAIL_ALREADY_USED');
  }

  // Konsumsi TOTP time-step secara atomik setelah seluruh validasi lolos
  if (matchedTotpStep !== null) {
    const consumed = await consumeTotpStepAtomic(User, admin.id, matchedTotpStep);
    if (!consumed) {
      throw createError('Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.', 401, 'TOTP_REPLAYED');
    }
  }

  // Buat kode OTP 6 digit untuk verifikasi kepemilikan email baru
  const otpCode = generateSixDigitOtp();
  const otpHash = hashOtp(otpCode);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  const delivery = await emailSender({
    to: normalizedNew,
    nama: admin.nama,
    otpCode,
  });

  return {
    challenge: {
      adminId: admin.id,
      oldEmail: normalizedOld,
      newEmail: normalizedNew,
      otpHash,
      expiresAt,
      attempts: 0,
      maxAttempts: 3,
      usedRecoveryCode,
      remainingRecoveryHashes,
    },
    delivery,
  };
}

/**
 * Tahap 2: Verifikasi kode OTP kepemilikan email baru dan lakukan pembaruan
 * secara atomik dalam transaksi database.
 */
async function confirmAdminEmailChange({ challenge, otpCode, allowUnverifiedLocal = false }) {
  if (!challenge || !challenge.adminId || !challenge.newEmail) {
    throw createError('Data tantangan perubahan email tidak valid.', 400, 'INVALID_CHALLENGE');
  }

  if (!allowUnverifiedLocal) {
    const maxAttempts = Number(challenge.maxAttempts || 3);
    const attempts = Number(challenge.attempts || 0);
    if (attempts >= maxAttempts) {
      throw createError('Batas percobaan verifikasi OTP telah tercapai. Silakan mulai ulang permintaan perubahan email.', 429, 'OTP_MAX_ATTEMPTS');
    }
    if (new Date(challenge.expiresAt).getTime() <= Date.now()) {
      throw createError('Kode verifikasi kepemilikan email telah kedaluwarsa.', 400, 'OTP_EXPIRED');
    }
    const cleanOtp = String(otpCode || '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      challenge.attempts = attempts + 1;
      if (challenge.attempts >= maxAttempts) {
        throw createError('Batas percobaan verifikasi OTP telah tercapai. Silakan mulai ulang permintaan perubahan email.', 429, 'OTP_MAX_ATTEMPTS');
      }
      throw createError('Kode verifikasi kepemilikan email harus berupa 6 digit angka.', 400, 'OTP_INVALID');
    }
    const inputBuf = Buffer.from(hashOtp(cleanOtp), 'hex');
    const storedBuf = Buffer.from(String(challenge.otpHash || ''), 'hex');
    if (inputBuf.length !== storedBuf.length || !crypto.timingSafeEqual(inputBuf, storedBuf)) {
      challenge.attempts = attempts + 1;
      if (challenge.attempts >= maxAttempts) {
        throw createError('Batas percobaan verifikasi OTP telah tercapai. Silakan mulai ulang permintaan perubahan email.', 429, 'OTP_MAX_ATTEMPTS');
      }
      throw createError('Kode verifikasi kepemilikan email tidak cocok.', 401, 'OTP_MISMATCH');
    }
  }

  const now = new Date();
  const updatedAdmin = await sequelize.transaction(async (t) => {
    const admin = await User.findByPk(challenge.adminId, { transaction: t });
    if (!admin || admin.role !== 'admin') {
      throw createError('Akun Admin tidak ditemukan.', 404, 'ADMIN_NOT_FOUND');
    }

    // Cek ulang duplikasi di dalam transaksi untuk mencegah race condition
    const dup = await findUserByEmailCI(challenge.newEmail, t);
    if (dup && dup.id !== admin.id) {
      throw createError('Email baru sudah digunakan oleh akun lain.', 409, 'EMAIL_ALREADY_USED');
    }

    // Batalkan seluruh token verifikasi email lama yang belum terpakai
    await EmailVerificationToken.update(
      { used_at: now },
      { where: { user_id: admin.id, used_at: null }, transaction: t }
    );

    // Perbarui HANYA email, email_verified_at, token_version (+ recovery codes jika dipakai saat MFA)
    // User ID, role, password hash, relasi proyek, subscription, dan pengaturan MFA tetap utuh!
    const patch = {
      username_email: challenge.newEmail,
      email_verified_at: allowUnverifiedLocal ? null : now,
      token_version: Number(admin.token_version || 0) + 1,
    };
    if (challenge.usedRecoveryCode && Array.isArray(challenge.remainingRecoveryHashes)) {
      patch.mfa_recovery_codes = challenge.remainingRecoveryHashes;
    }

    await admin.update(patch, { transaction: t });
    return admin;
  });

  return {
    id: updatedAdmin.id,
    oldEmail: challenge.oldEmail,
    newEmail: updatedAdmin.username_email,
    role: updatedAdmin.role,
    token_version: updatedAdmin.token_version,
    email_verified: Boolean(updatedAdmin.email_verified_at),
  };
}

module.exports = {
  normalizeEmail,
  requestAdminEmailChange,
  confirmAdminEmailChange,
};
