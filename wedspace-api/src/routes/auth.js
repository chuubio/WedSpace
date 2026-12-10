/**
 * Route Autentikasi & Manajemen Akun (/api/auth)
 * Fitur: Registrasi WO, Login Email/Password, Login & Tautkan Google, Verifikasi Email,
 * Lupa/Reset Password, MFA TOTP Admin, Ubah Password, dan Profil Pengguna.
 * Tanggung jawab utama:
 * - Memvalidasi kredensial (bcrypt), menerbitkan JWT, serta membatasi percobaan (rate limit).
 * - Mengelola alur MFA wajib untuk Admin dan reset kata sandi berbasis token aman.
 * Relasi modul: googleAuthService, totpService, emailService, middleware/auth.
 */
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('node:path');
const fs = require('node:fs');
const { z } = require('zod');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, EmailVerificationToken, PasswordResetToken } = require('../models');
const { authWajib, authAdminMfaEnrollment, adminSaja } = require('../middleware/auth');
const {
  isAccountLocked,
  getLockoutRemainingSeconds,
  recordFailedPasswordLoginAtomic,
  resetLoginLockoutAtomic,
} = require('../services/loginLockoutService');
const { createRateLimiter } = require('../middleware/rateLimit');
const { validateUploadedFileContent } = require('../utils/validation');
const { PAKET, STATUS_LANGGANAN } = require('../config/subscription');
const { isGoogleAuthConfigured, verifyGoogleIdToken } = require('../services/googleAuthService');
const {
  PASSWORD_RESET_TTL_MS,
  isEmailConfigured,
  hashVerificationToken,
  generateVerificationTokenData,
  generatePasswordResetTokenData,
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require('../services/emailService');
const {
  generateTotpSecret,
  verifyTotpToken,
  verifyTotpTokenWithStep,
  consumeTotpStepAtomic,
  buildOtpAuthUri,
  generateQrDataUrl,
  encryptSecret,
  decryptSecret,
  generateRecoveryCodes,
  consumeRecoveryCode,
} = require('../services/totpService');

const dirProfil = path.join(__dirname, '..', '..', 'uploads', 'profil');
fs.mkdirSync(dirProfil, { recursive: true });

const penyimpanan = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, dirProfil);
  },
  filename(req, file, cb) {
    const unik = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`;
    cb(null, unik);
  },
});

const ALLOWED_PROFILE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const uploadFoto = multer({
  storage: penyimpanan,
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (/^image\/(png|jpe?g|webp)$/.test(file.mimetype) && ALLOWED_PROFILE_EXT.has(ext)) {
      return cb(null, true);
    }
    return cb(new Error('Foto profil harus PNG, JPG, atau WebP.'));
  },
  limits: { fileSize: 5 * 1024 * 1024 },
}).single('foto_profil');

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

async function findUserByEmailCaseInsensitive(email) {
  const normalized = normalizeEmail(email);
  return User.findOne({
    where: sequelize.where(sequelize.fn('LOWER', sequelize.col('username_email')), normalized),
  });
}

function userPublik(user) {
  return {
    id: user.id,
    nama: user.nama,
    username_email: user.username_email,
    role: user.role,
    foto_profil: user.foto_profil || null,
    auth_provider: user.auth_provider || 'local',
    email_verified: Boolean(user.email_verified_at),
    email_verified_at: user.email_verified_at || null,
    google_linked: Boolean(user.google_sub),
    mfa_enabled: Boolean(user.mfa_enabled),
  };
}

function issueSessionToken(user, extra = {}) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      nama: user.nama,
      tv: Number(user.token_version || 0),
      ...extra,
    },
    process.env.JWT_SECRET,
    { expiresIn: '8h', algorithm: 'HS256' }
  );
}

function issueMfaChallengeToken(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      type: 'mfa_challenge',
      tv: Number(user.token_version || 0),
    },
    process.env.JWT_SECRET,
    { expiresIn: '5m', algorithm: 'HS256' }
  );
}

function issueMfaEnrollmentToken(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      type: 'mfa_enrollment',
      tv: Number(user.token_version || 0),
    },
    process.env.JWT_SECRET,
    { expiresIn: '10m', algorithm: 'HS256' }
  );
}

async function ensureInitialFreeSubscription(userId, transaction) {
  const existing = await Subscription.findOne({ where: { user_id: userId }, transaction });
  if (!existing) {
    await Subscription.create(
      {
        user_id: userId,
        plan: PAKET.FREE,
        status: STATUS_LANGGANAN.ACTIVE,
        started_at: new Date(),
        expires_at: null,
      },
      { transaction }
    );
  }
}

const skemaLogin = z.object({
  username_email: z.string().trim().min(1, 'Email wajib diisi').email('Format email tidak valid'),
  password: z.string().min(1, 'Password wajib diisi'),
});

const skemaRegister = z.object({
  nama: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(100, 'Nama maksimal 100 karakter'),
  username_email: z.string().trim().min(1, 'Email wajib diisi').email('Format email tidak valid').max(150),
  password: z.string().min(8, 'Password minimal 8 karakter').max(128, 'Password maksimal 128 karakter'),
});

const GENERIC_FORGOT_PASSWORD_MESSAGE =
  'Jika alamat email tersebut terdaftar dan memenuhi syarat, kami akan mengirimkan instruksi untuk mengatur ulang password.';

function createAuthRouter({ googleVerifier = null, passwordResetEmailSender = sendPasswordResetEmail } = {}) {
  const router = express.Router();

  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_LOGIN_MAX || 20),
    message: 'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit lagi.',
    keyGenerator: (req) => `${req.ip}:${normalizeEmail(req.body?.username_email)}`,
  });

  const registerLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_REGISTER_MAX || 10),
    message: 'Terlalu banyak percobaan pendaftaran. Silakan coba lagi nanti.',
  });

  const googleLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_GOOGLE_MAX || 20),
    message: 'Terlalu banyak percobaan autentikasi Google. Silakan coba lagi nanti.',
  });

  const mfaLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MFA_MAX || 6),
    message: 'Terlalu banyak percobaan kode MFA. Silakan tunggu beberapa menit.',
  });

  const resendVerifyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_RESEND_VERIFY_MAX || 3),
    message: 'Batas pengiriman ulang email verifikasi tercapai. Silakan coba lagi dalam 15 menit.',
    keyGenerator: (req) => `verify:${req.user?.id || req.ip}`,
  });

  const forgotPasswordIpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_FORGOT_IP_MAX || 10),
    message: 'Terlalu banyak permintaan reset password dari alamat ini. Silakan coba lagi dalam 15 menit.',
    keyGenerator: (req) => `forgot-ip:${req.ip}`,
  });

  const forgotPasswordEmailLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_FORGOT_EMAIL_MAX || 3),
    message: 'Batas permintaan reset password untuk email ini tercapai. Silakan coba lagi dalam 15 menit.',
    keyGenerator: (req) => `forgot-email:${req.ip}:${normalizeEmail(req.body?.email || req.body?.username_email)}`,
  });

  const resetPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_RESET_MAX || 10),
    message: 'Terlalu banyak percobaan pengaturan ulang password. Silakan coba lagi nanti.',
    keyGenerator: (req) => `reset-ip:${req.ip}`,
  });

  const verifyEmailLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_VERIFY_EMAIL_MAX || 20),
    message: 'Terlalu banyak percobaan verifikasi email. Silakan coba lagi nanti.',
    keyGenerator: (req) => `verify-email:${req.ip}`,
  });

  const changePasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_CHANGE_PWD_MAX || 10),
    message: 'Terlalu banyak percobaan perubahan password. Silakan tunggu beberapa menit.',
    keyGenerator: (req) => `chg-pwd:${req.user?.id || req.ip}`,
  });

  // 1. Konfigurasi publik auth (tanpa secret)
  router.get('/config', (req, res) => {
    return res.json({
      google_enabled: isGoogleAuthConfigured(),
      email_verification_enabled: isEmailConfigured(),
    });
  });

  // 2. Pendaftaran akun WO publik (selalu role: 'wo', paket awal Free)
  router.post('/register', registerLimiter, async (req, res) => {
    // Tolak secara tegas percobaan penetapan role Admin dari pendaftaran publik
    if (req.body?.role !== undefined && String(req.body.role).trim().toLowerCase() !== 'wo') {
      return res.status(403).json({
        pesan: 'Pendaftaran publik hanya tersedia untuk akun Wedding Organizer.',
      });
    }

    const parsed = skemaRegister.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    const nama = parsed.data.nama;
    const email = normalizeEmail(parsed.data.username_email);
    const password = parsed.data.password;

    const existing = await findUserByEmailCaseInsensitive(email);
    if (existing) {
      return res.status(409).json({ pesan: 'Email tersebut sudah terdaftar. Silakan masuk ke akun Anda.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rawToken, tokenHash, expiresAt } = generateVerificationTokenData();

    let createdUser;
    try {
      createdUser = await sequelize.transaction(async (t) => {
        const u = await User.create(
          {
            nama,
            username_email: email,
            password: passwordHash,
            role: 'wo',
            auth_provider: 'local',
            is_active: true,
            email_verified_at: null,
          },
          { transaction: t }
        );
        await ensureInitialFreeSubscription(u.id, t);
        await EmailVerificationToken.create(
          {
            user_id: u.id,
            token_hash: tokenHash,
            expires_at: expiresAt,
          },
          { transaction: t }
        );
        return u;
      });
    } catch (err) {
      if (err?.name === 'SequelizeUniqueConstraintError') {
        return res.status(409).json({ pesan: 'Email tersebut sudah terdaftar. Silakan masuk ke akun Anda.' });
      }
      return res.status(500).json({ pesan: 'Gagal membuat akun. Silakan coba lagi.' });
    }

    // Kirim email verifikasi opsional (tidak menghalangi login pertama WO)
    let emailVerification = { sent: false, configured: isEmailConfigured() };
    try {
      emailVerification = await sendVerificationEmail({ to: email, nama, rawToken });
    } catch {
      emailVerification = {
        sent: false,
        configured: isEmailConfigured(),
        pesan: 'Akun berhasil dibuat, tetapi pengiriman email verifikasi gagal. Anda dapat mengirim ulang dari Pengaturan Akun.',
      };
    }

    const token = issueSessionToken(createdUser);
    return res.status(201).json({
      pesan: 'Pendaftaran berhasil! Selamat datang di WedSpace.',
      token,
      user: userPublik(createdUser),
      email_verification: emailVerification,
    });
  });

  // 3. Login Email & Password (mendukung WO & Admin + MFA challenge untuk Admin)
  router.post('/login', loginLimiter, async (req, res) => {
    const parsed = skemaLogin.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }
    const email = normalizeEmail(parsed.data.username_email);
    const { password } = parsed.data;

    const user = await findUserByEmailCaseInsensitive(email);
    if (!user || !user.password) {
      // Akun tidak ditemukan atau Google-only (tidak boleh dikunci lewat jalur login password)
      return res.status(401).json({ pesan: 'Email atau password salah.' });
    }

    const now = new Date();
    if (isAccountLocked(user, now)) {
      const retryAfter = getLockoutRemainingSeconds(user, now);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        code: 'ACCOUNT_TEMPORARILY_LOCKED',
        retry_after_seconds: retryAfter,
        pesan: 'Terlalu banyak percobaan login gagal. Silakan coba lagi setelah beberapa menit.',
      });
    }

    const cocok = await bcrypt.compare(password, user.password);
    if (!cocok) {
      const lockResult = await recordFailedPasswordLoginAtomic(sequelize, User, user.id, now);
      if (lockResult.locked) {
        res.setHeader('Retry-After', String(lockResult.retryAfterSeconds));
        return res.status(429).json({
          code: 'ACCOUNT_TEMPORARILY_LOCKED',
          retry_after_seconds: lockResult.retryAfterSeconds,
          pesan: 'Terlalu banyak percobaan login gagal. Silakan coba lagi setelah beberapa menit.',
        });
      }
      return res.status(401).json({ pesan: 'Email atau password salah.' });
    }

    // Reset counter kegagalan login persisten setelah password cocok
    await resetLoginLockoutAtomic(sequelize, User, user.id);

    if (user.is_active === false) {
      return res.status(403).json({ pesan: 'Akun Anda sedang dinonaktifkan. Hubungi administrator.' });
    }

    // Wajib MFA untuk seluruh akun Admin:
    // - Jika MFA sudah aktif -> tantangan TOTP 6 digit
    // - Jika MFA belum aktif -> tantangan enrollment sempit (tidak boleh akses penuh /api/admin/*)
    if (user.role === 'admin') {
      if (user.mfa_enabled) {
        const mfaToken = issueMfaChallengeToken(user);
        return res.json({
          mfa_required: true,
          mfa_token: mfaToken,
          pesan: 'Masukkan kode 6 digit dari aplikasi authenticator Anda untuk melanjutkan.',
        });
      }
      const enrollmentToken = issueMfaEnrollmentToken(user);
      return res.json({
        mfa_enrollment_required: true,
        mfa_enrollment_token: enrollmentToken,
        pesan: 'Akun Admin wajib mengaktifkan MFA TOTP sebelum mengakses panel Admin. Selesaikan pendaftaran MFA terlebih dahulu.',
      });
    }

    const token = issueSessionToken(user);
    return res.json({ token, user: userPublik(user) });
  });

  // 4. Verifikasi MFA Login Admin (TOTP 6 digit atau Recovery Code sekali pakai)
  router.post('/mfa/verify-login', mfaLimiter, async (req, res) => {
    const parsed = z.object({
      mfa_token: z.string().min(10, 'Token tantangan MFA tidak valid'),
      code: z.string().trim().min(6, 'Kode verifikasi wajib diisi').max(32),
    }).safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    let decoded;
    try {
      decoded = jwt.verify(parsed.data.mfa_token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ pesan: 'Sesi verifikasi MFA telah kedaluwarsa. Silakan login kembali.' });
    }

    if (decoded.type !== 'mfa_challenge' || decoded.role !== 'admin') {
      return res.status(401).json({ pesan: 'Token verifikasi MFA tidak valid.' });
    }

    const user = await User.findByPk(decoded.id);
    if (!user || user.role !== 'admin' || user.is_active === false) {
      return res.status(403).json({ pesan: 'Akses Admin tidak valid atau akun dinonaktifkan.' });
    }
    if (!user.mfa_enabled || !user.mfa_secret_encrypted) {
      return res.status(400).json({ pesan: 'MFA belum aktif pada akun ini.' });
    }
    const currentTokenVersion = Number(user.token_version || 0);
    const tokenVersionClaim = decoded.tv !== undefined ? Number(decoded.tv) : null;
    if (
      (tokenVersionClaim !== null && tokenVersionClaim !== currentTokenVersion) ||
      (tokenVersionClaim === null && currentTokenVersion > 0)
    ) {
      return res.status(401).json({ pesan: 'Sesi verifikasi MFA sudah tidak berlaku.' });
    }

    let plainSecret;
    try {
      plainSecret = decryptSecret(user.mfa_secret_encrypted);
    } catch {
      return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
    }
    const totpCheck = verifyTotpTokenWithStep(plainSecret, parsed.data.code, {
      lastUsedStep: user.mfa_last_used_step,
    });
    let verified = false;
    let usedRecoveryCode = false;

    if (totpCheck.valid) {
      const consumed = await consumeTotpStepAtomic(User, user.id, totpCheck.step);
      if (!consumed) {
        return res.status(401).json({
          code: 'TOTP_REPLAYED',
          pesan: 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.',
        });
      }
      verified = true;
    } else if (totpCheck.replayed) {
      return res.status(401).json({
        code: 'TOTP_REPLAYED',
        pesan: 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.',
      });
    } else {
      const recovery = consumeRecoveryCode(user.mfa_recovery_codes, parsed.data.code);
      if (recovery.valid) {
        verified = true;
        usedRecoveryCode = true;
        await user.update({ mfa_recovery_codes: recovery.remainingHashes });
      }
    }

    if (!verified) {
      return res.status(401).json({ pesan: 'Kode authenticator atau recovery code tidak valid.' });
    }

    const token = issueSessionToken(user, { mfa_verified: true });
    return res.json({
      token,
      user: userPublik(user),
      used_recovery_code: usedRecoveryCode,
    });
  });

  // 5. Pendaftaran & Login menggunakan Google Identity Services (WO only)
  router.post('/google', googleLimiter, async (req, res) => {
    const credential = req.body?.credential;
    let claims;
    try {
      claims = await verifyGoogleIdToken(credential, { customVerifier: googleVerifier });
    } catch (err) {
      return res.status(err.status || 401).json({
        pesan: err.message || 'Autentikasi Google gagal.',
        code: err.code || 'GOOGLE_AUTH_FAILED',
      });
    }

    // 1. Cari berdasarkan google_sub unik
    const bySub = await User.findOne({ where: { google_sub: claims.sub } });
    if (bySub) {
      if (bySub.is_active === false) {
        return res.status(403).json({ pesan: 'Akun Anda sedang dinonaktifkan. Hubungi administrator.' });
      }
      // Wajib MFA untuk seluruh akun Admin yang masuk via Google
      if (bySub.role === 'admin') {
        if (bySub.mfa_enabled) {
          const mfaToken = issueMfaChallengeToken(bySub);
          return res.json({
            mfa_required: true,
            mfa_token: mfaToken,
            pesan: 'Masukkan kode 6 digit dari aplikasi authenticator Anda untuk melanjutkan.',
          });
        }
        const enrollmentToken = issueMfaEnrollmentToken(bySub);
        return res.json({
          mfa_enrollment_required: true,
          mfa_enrollment_token: enrollmentToken,
          pesan: 'Akun Admin wajib mengaktifkan MFA TOTP sebelum mengakses panel Admin. Selesaikan pendaftaran MFA terlebih dahulu.',
        });
      }
      const token = issueSessionToken(bySub);
      return res.json({ token, user: userPublik(bySub) });
    }

    // 2. Cek apakah email sudah dipakai akun lama (mencegah automatic account takeover!)
    const byEmail = await findUserByEmailCaseInsensitive(claims.email);
    if (byEmail) {
      return res.status(409).json({
        code: 'ACCOUNT_LINK_REQUIRED',
        pesan: 'Email ini sudah terdaftar pada akun WedSpace menggunakan email dan password. Silakan masuk dengan akun lama Anda terlebih dahulu, lalu hubungkan akun Google melalui Pengaturan Akun.',
      });
    }

    // 3. Buat akun WO baru dengan paket awal Free
    let newUser;
    try {
      newUser = await sequelize.transaction(async (t) => {
        const u = await User.create(
          {
            nama: claims.nama,
            username_email: claims.email,
            password: null,
            role: 'wo',
            foto_profil: claims.picture || null,
            auth_provider: 'google',
            google_sub: claims.sub,
            is_active: true,
            email_verified_at: claims.emailVerified ? new Date() : null,
          },
          { transaction: t }
        );
        await ensureInitialFreeSubscription(u.id, t);
        return u;
      });
    } catch (err) {
      if (err?.name === 'SequelizeUniqueConstraintError') {
        return res.status(409).json({ pesan: 'Akun dengan email atau identitas Google ini sudah terdaftar.' });
      }
      return res.status(500).json({ pesan: 'Gagal membuat akun Google. Silakan coba lagi.' });
    }

    const token = issueSessionToken(newUser);
    return res.status(201).json({
      pesan: 'Akun WedSpace berhasil dibuat menggunakan Google.',
      token,
      user: userPublik(newUser),
    });
  });

  // 6. Hubungkan Akun Google ke akun lama (WO & Admin: wajib login + konfirmasi password + MFA bila Admin MFA aktif)
  router.post('/google/link', authWajib, googleLimiter, async (req, res) => {
    const parsed = z.object({
      credential: z.string().min(20, 'Kredensial Google wajib diisi'),
      current_password: z.string().min(1, 'Password akun saat ini wajib diisi untuk konfirmasi'),
      mfa_code: z.string().trim().max(32).optional(),
    }).safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
    if (!user.password) {
      return res.status(400).json({ pesan: 'Akun ini tidak memiliki password lokal untuk dikonfirmasi.' });
    }

    const cocok = await bcrypt.compare(parsed.data.current_password, user.password);
    if (!cocok) {
      return res.status(401).json({ pesan: 'Password konfirmasi salah.' });
    }

    // Jika akun Admin mengaktifkan MFA, wajib verifikasi TOTP (anti-replay) atau recovery code
    let remainingRecoveryHashes = null;
    let matchedTotpStep = null;
    if (user.role === 'admin' && user.mfa_enabled) {
      const mfaCode = String(parsed.data.mfa_code || '').trim();
      if (!mfaCode) {
        return res.status(401).json({
          code: 'MFA_REQUIRED',
          pesan: 'Kode MFA wajib diisi untuk menghubungkan akun Google pada akun Admin.',
        });
      }
      if (!user.mfa_secret_encrypted) {
        return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
      }
      let plainSecret;
      try {
        plainSecret = decryptSecret(user.mfa_secret_encrypted);
      } catch {
        return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
      }
      const totpCheck = verifyTotpTokenWithStep(plainSecret, mfaCode, {
        lastUsedStep: user.mfa_last_used_step,
      });
      if (totpCheck.valid) {
        matchedTotpStep = totpCheck.step;
      } else if (totpCheck.replayed) {
        return res.status(401).json({
          code: 'TOTP_REPLAYED',
          pesan: 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.',
        });
      } else {
        const recovery = consumeRecoveryCode(user.mfa_recovery_codes, mfaCode);
        if (!recovery.valid) {
          return res.status(401).json({
            code: 'MFA_INVALID',
            pesan: 'Kode authenticator atau recovery code tidak valid.',
          });
        }
        remainingRecoveryHashes = recovery.remainingHashes;
      }
    }

    let claims;
    try {
      claims = await verifyGoogleIdToken(parsed.data.credential, { customVerifier: googleVerifier });
    } catch (err) {
      return res.status(err.status || 401).json({
        code: err.code || 'GOOGLE_AUTH_FAILED',
        pesan: err.message || 'Token Google tidak valid.',
      });
    }

    // Email Google wajib sesuai dengan email akun WedSpace yang sedang login
    if (claims.email !== normalizeEmail(user.username_email)) {
      return res.status(400).json({
        code: 'GOOGLE_EMAIL_MISMATCH',
        pesan: 'Email akun Google harus sesuai dengan email akun WedSpace yang sedang login.',
      });
    }

    if (user.google_sub) {
      if (user.google_sub === claims.sub) {
        return res.json({
          already_linked: true,
          pesan: 'Akun Google ini sudah terhubung dengan akun WedSpace Anda.',
          user: userPublik(user),
        });
      }
      return res.status(409).json({
        code: 'ACCOUNT_ALREADY_LINKED',
        pesan: 'Akun WedSpace Anda sudah terhubung dengan akun Google lain.',
      });
    }

    try {
      const updatedUser = await sequelize.transaction(async (t) => {
        const freshUser = await User.findByPk(user.id, { transaction: t });
        if (!freshUser) {
          const err = new Error('Akun tidak ditemukan.');
          err.status = 404;
          throw err;
        }
        const existingGoogleOwner = await User.findOne({
          where: { google_sub: claims.sub },
          transaction: t,
        });
        if (existingGoogleOwner && existingGoogleOwner.id !== freshUser.id) {
          const err = new Error('Akun Google tersebut sudah terhubung ke akun WedSpace lain.');
          err.status = 409;
          err.code = 'GOOGLE_ALREADY_LINKED_OTHER';
          throw err;
        }

        if (matchedTotpStep !== null) {
          const consumed = await consumeTotpStepAtomic(User, freshUser.id, matchedTotpStep, t);
          if (!consumed) {
            const err = new Error('Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.');
            err.status = 401;
            err.code = 'TOTP_REPLAYED';
            throw err;
          }
        }

        // Hanya simpan google_sub & auth_provider (+ email_verified_at jika belum, + recovery codes bila terpakai)
        // Role, email utama, password lokal, ID, proyek, dan subscription tetap utuh!
        const updateData = {
          google_sub: claims.sub,
          auth_provider: 'hybrid',
        };
        if (!freshUser.email_verified_at && claims.emailVerified) {
          updateData.email_verified_at = new Date();
        }
        if (remainingRecoveryHashes) {
          updateData.mfa_recovery_codes = remainingRecoveryHashes;
        }

        await freshUser.update(updateData, { transaction: t });
        return freshUser;
      });

      return res.json({
        pesan: 'Akun Google berhasil dihubungkan. Sekarang Anda dapat menggunakan Google untuk login ke WedSpace.',
        user: userPublik(updatedUser),
      });
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({
          code: err.code || 'GOOGLE_LINK_FAILED',
          pesan: err.message,
        });
      }
      if (err?.name === 'SequelizeUniqueConstraintError') {
        return res.status(409).json({
          code: 'GOOGLE_ALREADY_LINKED_OTHER',
          pesan: 'Akun Google tersebut sudah terhubung ke akun WedSpace lain.',
        });
      }
      return res.status(500).json({ pesan: 'Gagal menyimpan penghubungan akun Google. Silakan coba lagi.' });
    }
  });

  // 7. Verifikasi email menggunakan token sekali pakai
  router.post('/verify-email', verifyEmailLimiter, async (req, res) => {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken || rawToken.length < 32) {
      return res.status(400).json({ pesan: 'Token verifikasi tidak valid.' });
    }

    const tokenHash = hashVerificationToken(rawToken);
    const record = await EmailVerificationToken.findOne({ where: { token_hash: tokenHash } });
    if (!record) {
      return res.status(400).json({ pesan: 'Token verifikasi tidak ditemukan atau tidak valid.' });
    }
    if (record.used_at) {
      return res.status(400).json({ pesan: 'Token verifikasi sudah pernah digunakan.' });
    }
    if (new Date(record.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ pesan: 'Token verifikasi telah kedaluwarsa. Silakan kirim ulang email verifikasi.' });
    }

    const user = await User.findByPk(record.user_id);
    if (!user) {
      return res.status(404).json({ pesan: 'Akun terkait tidak ditemukan.' });
    }

    const now = new Date();
    await sequelize.transaction(async (t) => {
      await record.update({ used_at: now }, { transaction: t });
      if (!user.email_verified_at) {
        await user.update({ email_verified_at: now }, { transaction: t });
      }
    });

    return res.json({
      pesan: 'Email Anda berhasil diverifikasi!',
      user: userPublik(user),
    });
  });

  // 8. Kirim ulang email verifikasi (opsional, dibatasi rate limit)
  router.post('/resend-verification', authWajib, resendVerifyLimiter, async (req, res) => {
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
    if (user.email_verified_at) {
      return res.json({
        already_verified: true,
        pesan: 'Email Anda sudah terverifikasi.',
        user: userPublik(user),
      });
    }

    const { rawToken, tokenHash, expiresAt } = generateVerificationTokenData();
    await sequelize.transaction(async (t) => {
      await EmailVerificationToken.update(
        { used_at: new Date() },
        { where: { user_id: user.id, used_at: null }, transaction: t }
      );
      await EmailVerificationToken.create(
        { user_id: user.id, token_hash: tokenHash, expires_at: expiresAt },
        { transaction: t }
      );
    });

    let result;
    try {
      result = await sendVerificationEmail({
        to: user.username_email,
        nama: user.nama,
        rawToken,
      });
    } catch (err) {
      return res.status(502).json({
        sent: false,
        configured: isEmailConfigured(),
        code: err.code || 'SMTP_SEND_FAILED',
        pesan: err.message || 'Gagal mengirim email verifikasi. Silakan coba lagi nanti.',
      });
    }

    return res.json({
      ...result,
      email_verified: false,
    });
  });

  // 8b. Permintaan Lupa Password (respons generik agar tidak membocorkan keberadaan akun)
  router.post('/forgot-password', forgotPasswordIpLimiter, forgotPasswordEmailLimiter, async (req, res) => {
    const rawEmail = req.body?.email !== undefined ? req.body.email : req.body?.username_email;
    const parsed = z.object({
      email: z.string().trim().min(1, 'Alamat email wajib diisi').email('Format alamat email tidak valid').max(150),
    }).safeParse({ email: rawEmail });
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    const email = normalizeEmail(parsed.data.email);
    const user = await findUserByEmailCaseInsensitive(email);

    // Syarat kelayakan reset password (jika tidak memenuhi, tetap kembalikan respons generik 200):
    // 1. Akun ada & aktif
    // 2. Akun memiliki password lokal (akun Google-only tidak boleh membuat password lokal via reset)
    // 3. Khusus Admin: email wajib sudah terverifikasi
    const eligible =
      Boolean(user) &&
      user.is_active !== false &&
      Boolean(user.password) &&
      (user.role !== 'admin' || Boolean(user.email_verified_at));

    if (!eligible) {
      return res.json({ pesan: GENERIC_FORGOT_PASSWORD_MESSAGE });
    }

    const { rawToken, tokenHash, expiresAt } = generatePasswordResetTokenData(PASSWORD_RESET_TTL_MS);
    const now = new Date();

    try {
      await sequelize.transaction(async (t) => {
        // Batalkan seluruh token reset lama yang belum dipakai milik akun ini
        await PasswordResetToken.update(
          { used_at: now },
          { where: { user_id: user.id, used_at: null }, transaction: t }
        );
        // Bersihkan token kedaluwarsa lama milik akun ini agar tabel tetap bersih
        await PasswordResetToken.destroy({
          where: { user_id: user.id, expires_at: { [Op.lt]: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
          transaction: t,
        });
        await PasswordResetToken.create(
          {
            user_id: user.id,
            token_hash: tokenHash,
            expires_at: expiresAt,
          },
          { transaction: t }
        );
      });
    } catch {
      console.error('[auth:forgot-password] Gagal menyimpan token reset password.');
      return res.json({ pesan: GENERIC_FORGOT_PASSWORD_MESSAGE });
    }

    try {
      await passwordResetEmailSender({
        to: user.username_email,
        nama: user.nama,
        rawToken,
        isAdmin: user.role === 'admin',
      });
    } catch (err) {
      // Catat kode error secara aman tanpa mencetak token, email, password, maupun stack trace
      console.error('[auth:forgot-password] Pengiriman email gagal:', err?.code || 'SMTP_SEND_FAILED');
    }

    return res.json({ pesan: GENERIC_FORGOT_PASSWORD_MESSAGE });
  });

  // 8c. Validasi status token reset password untuk tampilan /reset-password (mendukung POST body agar token tidak masuk query log, serta GET untuk kompatibilitas)
  async function handleValidateResetToken(req, res) {
    const rawToken = String(req.body?.token ?? req.query?.token ?? '').trim();
    if (!rawToken || rawToken.length < 32) {
      return res.status(400).json({
        valid: false,
        code: 'TOKEN_INVALID',
        pesan: 'Tautan reset password tidak valid.',
      });
    }

    const tokenHash = hashVerificationToken(rawToken);
    const record = await PasswordResetToken.findOne({ where: { token_hash: tokenHash } });
    if (!record) {
      return res.status(400).json({
        valid: false,
        code: 'TOKEN_INVALID',
        pesan: 'Tautan reset password tidak valid atau tidak ditemukan.',
      });
    }
    if (record.used_at) {
      return res.status(400).json({
        valid: false,
        code: 'TOKEN_USED',
        pesan: 'Tautan reset password sudah pernah digunakan. Silakan ajukan permintaan baru.',
      });
    }
    if (new Date(record.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({
        valid: false,
        code: 'TOKEN_EXPIRED',
        pesan: 'Tautan reset password telah kedaluwarsa. Silakan ajukan permintaan reset password baru.',
      });
    }

    const user = await User.findByPk(record.user_id, {
      attributes: ['id', 'role', 'password', 'is_active', 'email_verified_at', 'mfa_enabled'],
    });
    if (!user || user.is_active === false) {
      return res.status(400).json({
        valid: false,
        code: 'ACCOUNT_INACTIVE',
        pesan: 'Akun tidak tersedia untuk pengaturan ulang password.',
      });
    }
    if (!user.password) {
      return res.status(400).json({
        valid: false,
        code: 'GOOGLE_ONLY_ACCOUNT',
        pesan: 'Akun ini terdaftar menggunakan Google tanpa password lokal. Silakan masuk menggunakan tombol Continue with Google.',
      });
    }
    if (user.role === 'admin' && !user.email_verified_at) {
      return res.status(400).json({
        valid: false,
        code: 'ADMIN_EMAIL_UNVERIFIED',
        pesan: 'Email akun Admin belum terverifikasi.',
      });
    }

    return res.json({
      valid: true,
      is_admin: user.role === 'admin',
      mfa_required: Boolean(user.role === 'admin' && user.mfa_enabled),
      min_password_length: user.role === 'admin' ? 10 : 8,
    });
  }

  router.post('/reset-password/validate', resetPasswordLimiter, handleValidateResetToken);
  router.get('/reset-password/validate', resetPasswordLimiter, handleValidateResetToken);

  // 8d. Simpan password baru menggunakan token reset sekali pakai (wajib MFA bila Admin MFA aktif)
  router.post('/reset-password', resetPasswordLimiter, async (req, res) => {
    const parsed = z.object({
      token: z.string().trim().min(32, 'Token reset password tidak valid.'),
      new_password: z.string().min(8, 'Password baru minimal 8 karakter.').max(128, 'Password maksimal 128 karakter.'),
      confirm_password: z.string().min(1, 'Konfirmasi password wajib diisi.'),
      mfa_code: z.string().trim().max(32).optional(),
    }).safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    if (parsed.data.new_password !== parsed.data.confirm_password) {
      return res.status(400).json({
        code: 'PASSWORD_CONFIRM_MISMATCH',
        pesan: 'Konfirmasi password tidak cocok dengan password baru.',
      });
    }

    const tokenHash = hashVerificationToken(parsed.data.token);
    const record = await PasswordResetToken.findOne({ where: { token_hash: tokenHash } });
    if (!record) {
      return res.status(400).json({
        code: 'TOKEN_INVALID',
        pesan: 'Token reset password tidak valid atau tidak ditemukan.',
      });
    }
    if (record.used_at) {
      return res.status(400).json({
        code: 'TOKEN_USED',
        pesan: 'Token reset password sudah pernah digunakan. Silakan ajukan permintaan baru.',
      });
    }
    if (new Date(record.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({
        code: 'TOKEN_EXPIRED',
        pesan: 'Token reset password telah kedaluwarsa. Silakan ajukan permintaan reset password baru.',
      });
    }

    const user = await User.findByPk(record.user_id);
    if (!user || user.is_active === false) {
      return res.status(403).json({ pesan: 'Akun tidak aktif atau tidak ditemukan.' });
    }
    if (!user.password) {
      return res.status(400).json({
        code: 'GOOGLE_ONLY_ACCOUNT',
        pesan: 'Akun ini terdaftar menggunakan Google tanpa password lokal. Silakan masuk menggunakan tombol Continue with Google.',
      });
    }

    let remainingRecoveryHashes = null;
    let resetTotpStep = null;
    if (user.role === 'admin') {
      if (!user.email_verified_at) {
        return res.status(403).json({
          code: 'ADMIN_EMAIL_UNVERIFIED',
          pesan: 'Email akun Admin belum terverifikasi.',
        });
      }
      if (parsed.data.new_password.length < 10) {
        return res.status(400).json({
          code: 'PASSWORD_TOO_SHORT',
          pesan: 'Password Admin minimal 10 karakter.',
        });
      }
      if (user.mfa_enabled) {
        const mfaCode = String(parsed.data.mfa_code || '').trim();
        if (!mfaCode) {
          return res.status(401).json({
            code: 'MFA_REQUIRED',
            pesan: 'Kode MFA (TOTP 6 digit atau recovery code) wajib diisi untuk mengatur ulang password akun Admin.',
          });
        }
        if (!user.mfa_secret_encrypted) {
          return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
        }
        let plainSecret;
        try {
          plainSecret = decryptSecret(user.mfa_secret_encrypted);
        } catch {
          return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
        }
        const totpCheck = verifyTotpTokenWithStep(plainSecret, mfaCode, {
          lastUsedStep: user.mfa_last_used_step,
        });
        if (totpCheck.valid) {
          resetTotpStep = totpCheck.step;
        } else if (totpCheck.replayed) {
          return res.status(401).json({
            code: 'TOTP_REPLAYED',
            pesan: 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.',
          });
        } else {
          const recovery = consumeRecoveryCode(user.mfa_recovery_codes, mfaCode);
          if (!recovery.valid) {
            return res.status(401).json({
              code: 'MFA_INVALID',
              pesan: 'Kode authenticator atau recovery code tidak valid. Jika kehilangan akses MFA, gunakan prosedur pemulihan CLI (npm run admin:reset-mfa).',
            });
          }
          remainingRecoveryHashes = recovery.remainingHashes;
        }
      }
    }

    const cost = user.role === 'admin' ? 12 : 10;
    const newHash = await bcrypt.hash(parsed.data.new_password, cost);
    const now = new Date();

    try {
      await sequelize.transaction(async (t) => {
        if (resetTotpStep !== null) {
          const consumed = await consumeTotpStepAtomic(User, user.id, resetTotpStep, t);
          if (!consumed) {
            const err = new Error('Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.');
            err.status = 401;
            err.code = 'TOTP_REPLAYED';
            throw err;
          }
        }
        const [consumedCount] = await PasswordResetToken.update(
          { used_at: now },
          { where: { id: record.id, used_at: null }, transaction: t }
        );
        if (consumedCount !== 1) {
          const err = new Error('Token reset password sudah pernah digunakan.');
          err.status = 400;
          err.code = 'TOKEN_USED';
          throw err;
        }
        // Batalkan semua token reset lain yang masih terbuka milik user
        await PasswordResetToken.update(
          { used_at: now },
          { where: { user_id: user.id, used_at: null }, transaction: t }
        );

        // Perbarui password & naikkan token_version untuk mencabut semua JWT lama
        // Role, MFA, email, dan google_sub tetap utuh
        const freshUser = await User.findByPk(user.id, { transaction: t });
        const patch = {
          password: newHash,
          token_version: Number(freshUser.token_version || 0) + 1,
        };
        if (remainingRecoveryHashes) {
          patch.mfa_recovery_codes = remainingRecoveryHashes;
        }
        await freshUser.update(patch, { transaction: t });
      });
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ code: err.code, pesan: err.message });
      }
      return res.status(500).json({ pesan: 'Gagal memperbarui password. Silakan coba lagi.' });
    }

    return res.json({
      pesan: 'Password berhasil diperbarui. Silakan login menggunakan password baru.',
    });
  });

  // 9. Setup MFA TOTP (khusus Admin; wajib re-autentikasi password saat ini)
  router.post('/mfa/setup', authAdminMfaEnrollment, mfaLimiter, async (req, res) => {
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    if (!currentPassword) {
      return res.status(400).json({
        code: 'PASSWORD_REAUTH_REQUIRED',
        pesan: 'Password akun Admin saat ini wajib dimasukkan untuk memulai pengaturan MFA.',
      });
    }

    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ pesan: 'Akun Admin tidak ditemukan.' });
    if (!user.password) {
      return res.status(400).json({ pesan: 'Akun Admin tidak memiliki password lokal untuk re-autentikasi.' });
    }
    const passwordCocok = await bcrypt.compare(currentPassword, user.password);
    if (!passwordCocok) {
      return res.status(401).json({
        code: 'INVALID_CURRENT_PASSWORD',
        pesan: 'Password saat ini tidak sesuai.',
      });
    }
    if (user.mfa_enabled) {
      return res.status(400).json({ pesan: 'MFA sudah aktif pada akun Admin ini.' });
    }

    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret);
    await user.update({ mfa_secret_encrypted: encrypted, mfa_enabled: false, mfa_last_used_step: null });

    const otpauthUri = buildOtpAuthUri({ email: user.username_email, secret, issuer: 'WedSpace' });
    const qrDataUrl = await generateQrDataUrl(otpauthUri);

    return res.json({
      qr_data_url: qrDataUrl,
      otpauth_uri: otpauthUri,
      secret_manual: secret,
    });
  });

  // 10. Konfirmasi aktivasi MFA TOTP (khusus Admin; wajib re-autentikasi password saat ini) + terbitkan sesi Admin penuh & recovery codes
  router.post('/mfa/confirm', authAdminMfaEnrollment, mfaLimiter, async (req, res) => {
    const code = String(req.body?.code || '').trim();
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    if (!currentPassword) {
      return res.status(400).json({
        code: 'PASSWORD_REAUTH_REQUIRED',
        pesan: 'Password akun Admin saat ini wajib dimasukkan untuk mengonfirmasi aktivasi MFA.',
      });
    }
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ pesan: 'Masukkan kode 6 digit dari aplikasi authenticator.' });
    }

    const user = await User.findByPk(req.user.id);
    if (!user || !user.mfa_secret_encrypted) {
      return res.status(400).json({ pesan: 'Mulai proses setup MFA terlebih dahulu.' });
    }
    if (!user.password) {
      return res.status(400).json({ pesan: 'Akun Admin tidak memiliki password lokal untuk re-autentikasi.' });
    }
    const passwordCocok = await bcrypt.compare(currentPassword, user.password);
    if (!passwordCocok) {
      return res.status(401).json({
        code: 'INVALID_CURRENT_PASSWORD',
        pesan: 'Password saat ini tidak sesuai.',
      });
    }

    let plainSecret;
    try {
      plainSecret = decryptSecret(user.mfa_secret_encrypted);
    } catch {
      return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
    }
    const totpCheck = verifyTotpTokenWithStep(plainSecret, code, {
      lastUsedStep: user.mfa_last_used_step,
    });
    if (!totpCheck.valid) {
      return res.status(401).json({
        code: totpCheck.replayed ? 'TOTP_REPLAYED' : 'MFA_INVALID',
        pesan: totpCheck.replayed
          ? 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.'
          : 'Kode authenticator tidak cocok. Periksa waktu perangkat dan coba lagi.',
      });
    }

    const consumed = await consumeTotpStepAtomic(User, user.id, totpCheck.step);
    if (!consumed) {
      return res.status(401).json({
        code: 'TOTP_REPLAYED',
        pesan: 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.',
      });
    }

    const { plainCodes, hashedCodes } = generateRecoveryCodes(8);
    await user.update({
      mfa_enabled: true,
      mfa_recovery_codes: hashedCodes,
    });

    const token = issueSessionToken(user, { mfa_verified: true });
    return res.json({
      pesan: 'MFA TOTP berhasil diaktifkan! Simpan recovery codes berikut di tempat yang aman karena hanya ditampilkan satu kali.',
      token,
      recovery_codes: plainCodes,
      user: userPublik(user),
    });
  });

  // 11. Logout (cabut sesi JWT di server dengan menaikkan token_version)
  router.post('/logout', authWajib, async (req, res) => {
    const user = await User.findByPk(req.user.id);
    if (user) {
      await user.update({ token_version: Number(user.token_version || 0) + 1 });
    }
    return res.json({ pesan: 'Berhasil keluar dari sesi.' });
  });

  // 11b. Ubah Password secara aman (verifikasi password lama + MFA bila Admin MFA aktif, lalu cabut sesi lama)
  router.post('/change-password', authWajib, changePasswordLimiter, async (req, res) => {
    const parsed = z.object({
      current_password: z.string().min(1, 'Password saat ini wajib diisi'),
      new_password: z.string().min(8, 'Password baru minimal 8 karakter').max(128, 'Password maksimal 128 karakter'),
      mfa_code: z.string().trim().max(32).optional(),
    }).safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
    if (!user.password) {
      return res.status(400).json({ pesan: 'Akun Google-only tidak menggunakan password lokal.' });
    }
    if (user.role === 'admin' && parsed.data.new_password.length < 10) {
      return res.status(400).json({ pesan: 'Password Admin minimal 10 karakter.' });
    }
    if (parsed.data.current_password === parsed.data.new_password) {
      return res.status(400).json({ pesan: 'Password baru tidak boleh sama dengan password saat ini.' });
    }

    const cocok = await bcrypt.compare(parsed.data.current_password, user.password);
    if (!cocok) {
      return res.status(401).json({ pesan: 'Password saat ini salah.' });
    }

    let remainingRecoveryHashes = null;
    let changePwdTotpStep = null;
    if (user.role === 'admin' && user.mfa_enabled) {
      const mfaCode = String(parsed.data.mfa_code || '').trim();
      if (!mfaCode) {
        return res.status(401).json({ pesan: 'Kode MFA wajib diisi untuk mengubah password akun Admin.' });
      }
      let plainSecret;
      try {
        plainSecret = decryptSecret(user.mfa_secret_encrypted);
      } catch {
        return res.status(500).json({ pesan: 'Konfigurasi enkripsi MFA tidak valid. Hubungi administrator server.' });
      }
      const totpCheck = verifyTotpTokenWithStep(plainSecret, mfaCode, {
        lastUsedStep: user.mfa_last_used_step,
      });
      if (totpCheck.valid) {
        changePwdTotpStep = totpCheck.step;
      } else if (totpCheck.replayed) {
        return res.status(401).json({
          code: 'TOTP_REPLAYED',
          pesan: 'Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.',
        });
      } else {
        const recovery = consumeRecoveryCode(user.mfa_recovery_codes, mfaCode);
        if (!recovery.valid) {
          return res.status(401).json({ pesan: 'Kode authenticator atau recovery code tidak valid.' });
        }
        remainingRecoveryHashes = recovery.remainingHashes;
      }
    }

    const cost = user.role === 'admin' ? 12 : 10;
    const newHash = await bcrypt.hash(parsed.data.new_password, cost);

    try {
      await sequelize.transaction(async (t) => {
        if (changePwdTotpStep !== null) {
          const consumed = await consumeTotpStepAtomic(User, user.id, changePwdTotpStep, t);
          if (!consumed) {
            const err = new Error('Kode authenticator ini sudah pernah digunakan. Tunggu kode 6 digit berikutnya.');
            err.status = 401;
            err.code = 'TOTP_REPLAYED';
            throw err;
          }
        }
        const freshUser = await User.findByPk(user.id, { transaction: t });
        const patch = {
          password: newHash,
          token_version: Number(freshUser.token_version || 0) + 1,
        };
        if (remainingRecoveryHashes) {
          patch.mfa_recovery_codes = remainingRecoveryHashes;
        }
        await freshUser.update(patch, { transaction: t });
        user.token_version = freshUser.token_version;
      });
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ code: err.code, pesan: err.message });
      }
      return res.status(500).json({ pesan: 'Gagal memperbarui password.' });
    }
    const freshToken = issueSessionToken(user, user.role === 'admin' && user.mfa_enabled ? { mfa_verified: true } : {});
    return res.json({
      pesan: 'Password berhasil diperbarui dan seluruh sesi lama telah dicabut.',
      token: freshToken,
      user: userPublik(user),
    });
  });

  // 12. Profil user aktif
  router.get('/me', authWajib, async (req, res) => {
    const user = await User.findByPk(req.user.id, {
      attributes: [
        'id',
        'nama',
        'username_email',
        'role',
        'foto_profil',
        'auth_provider',
        'google_sub',
        'email_verified_at',
        'mfa_enabled',
      ],
    });
    if (!user) {
      return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
    }
    return res.json({
      user: userPublik(user),
      google_enabled: isGoogleAuthConfigured(),
      email_verification_enabled: isEmailConfigured(),
    });
  });

  // 13. Update profil (tetap kompatibel 100%)
  router.put('/profil', authWajib, (req, res, next) => {
    uploadFoto(req, res, (err) => {
      if (err) {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ pesan: err.message });
      }
      return next();
    });
  }, async (req, res) => {
    const parsed = z.object({
      nama: z.string().min(1, 'Nama tidak boleh kosong').max(100, 'Nama maksimal 100 karakter'),
    }).safeParse(req.body || {});
    if (!parsed.success) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ pesan: parsed.error.issues[0].message });
    }

    const user = await User.findByPk(req.user.id);
    if (!user) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(404).json({ pesan: 'Akun tidak ditemukan.' });
    }

    const dataBaru = { nama: parsed.data.nama.trim() };
    if (req.file) {
      const checkImg = validateUploadedFileContent(req.file.path, 'image');
      if (!checkImg.ok) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({ pesan: checkImg.pesan });
      }
      if (user.foto_profil && user.foto_profil.startsWith('/uploads/profil/')) {
        fs.unlink(path.join(__dirname, '..', '..', user.foto_profil), () => {});
      }
      dataBaru.foto_profil = `/uploads/profil/${req.file.filename}`;
    }

    await user.update(dataBaru);
    return res.json({ pesan: 'Pengaturan akun berhasil disimpan.', user: userPublik(user) });
  });

  router._rateLimiters = {
    loginLimiter,
    registerLimiter,
    googleLimiter,
    mfaLimiter,
    resendVerifyLimiter,
    forgotPasswordIpLimiter,
    forgotPasswordEmailLimiter,
    resetPasswordLimiter,
  };
  return router;
}

const defaultRouter = createAuthRouter();
defaultRouter.createAuthRouter = createAuthRouter;

module.exports = defaultRouter;
