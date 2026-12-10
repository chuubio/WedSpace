/**
 * Layanan email WedSpace via SMTP / Nodemailer:
 * - Verifikasi email opsional untuk akun WO (token CSPRNG 32-byte, hash SHA-256).
 * - Pengiriman OTP 6 digit verifikasi kepemilikan untuk perubahan email Admin.
 *
 * Keamanan:
 * - Tidak pernah mencetak SMTP_USER, SMTP_PASS, token verifikasi, maupun OTP ke console/log.
 * - Otomatis menghapus spasi pada Google App Password (SMTP_PASS).
 * - Menggunakan STARTTLS pada port 587 (SMTP_SECURE=false) dengan timeout koneksi aman.
 */
const crypto = require('node:crypto');
const nodemailer = require('nodemailer');

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 menit

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSmtpConfig() {
  const host = String(process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || 'false').trim().toLowerCase() === 'true';
  const user = String(process.env.SMTP_USER || '').trim();
  // Google App Password sering disalin dengan spasi ("xxxx xxxx xxxx xxxx") -> bersihkan spasi
  const pass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const from = String(process.env.SMTP_FROM || '').trim() || (user ? `WedSpace <${user}>` : '');

  const missing = [];
  if (!host) missing.push('SMTP_HOST');
  if (!Number.isFinite(port) || port <= 0) missing.push('SMTP_PORT');
  if (!user) missing.push('SMTP_USER');
  if (!pass) missing.push('SMTP_PASS');

  return {
    configured: missing.length === 0,
    missing,
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure,
    user,
    pass,
    from,
  };
}

function isEmailConfigured() {
  return getSmtpConfig().configured;
}

function classifySmtpError(err) {
  const code = String(err?.code || '').toUpperCase();
  const responseCode = Number(err?.responseCode || 0);
  const msg = String(err?.message || '').toLowerCase();

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534 || msg.includes('invalid login') || msg.includes('username and password not accepted')) {
    return {
      code: 'SMTP_AUTH_FAILED',
      pesan: 'Autentikasi SMTP gagal. Pastikan SMTP_USER adalah alamat Gmail valid dan SMTP_PASS menggunakan Google App Password 16 karakter (bukan password login utama, dan 2-Step Verification aktif).',
    };
  }
  if (code === 'ESOCKET' || msg.includes('wrong version number') || msg.includes('tls') || msg.includes('ssl')) {
    return {
      code: 'SMTP_TLS_ERROR',
      pesan: 'Koneksi TLS/SSL SMTP gagal. Untuk Gmail port 587, pastikan SMTP_PORT=587 dan SMTP_SECURE=false (STARTTLS).',
    };
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'ENOTFOUND' || msg.includes('timeout')) {
    return {
      code: 'SMTP_CONNECTION_ERROR',
      pesan: 'Tidak dapat terhubung ke server SMTP. Periksa koneksi internet, firewall port 587, dan nilai SMTP_HOST (smtp.gmail.com).',
    };
  }
  return {
    code: 'SMTP_SEND_FAILED',
    pesan: 'Gagal mengirim email melalui SMTP. Periksa kembali konfigurasi SMTP pada environment server.',
  };
}

function createSmtpTransporter(cfg = getSmtpConfig()) {
  if (!cfg.configured) {
    const err = new Error(`Konfigurasi SMTP belum lengkap (${cfg.missing.join(', ')} belum diisi).`);
    err.code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure && cfg.port === 587,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });
}

async function verifySmtpConnection({ transporterFactory = createSmtpTransporter } = {}) {
  const cfg = getSmtpConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      configured: false,
      code: 'SMTP_NOT_CONFIGURED',
      missing: cfg.missing,
      pesan: `Konfigurasi SMTP belum lengkap (${cfg.missing.join(', ')}).`,
    };
  }

  try {
    const transporter = transporterFactory(cfg);
    await transporter.verify();
    return {
      ok: true,
      configured: true,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      pesan: 'Koneksi SMTP dan autentikasi berhasil diverifikasi.',
    };
  } catch (err) {
    const classified = classifySmtpError(err);
    return {
      ok: false,
      configured: true,
      code: classified.code,
      pesan: classified.pesan,
    };
  }
}

function hashVerificationToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function generateVerificationTokenData(ttlMs = VERIFICATION_TTL_MS) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashVerificationToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);
  return { rawToken, tokenHash, expiresAt };
}

function generatePasswordResetTokenData(ttlMs = PASSWORD_RESET_TTL_MS) {
  const safeTtl = Math.min(Number(ttlMs) || PASSWORD_RESET_TTL_MS, PASSWORD_RESET_TTL_MS);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashVerificationToken(rawToken);
  const expiresAt = new Date(Date.now() + safeTtl);
  return { rawToken, tokenHash, expiresAt };
}

function getFrontendBaseUrl() {
  return String(process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
}

async function sendVerificationEmail({ to, nama, rawToken }, { transporterFactory = createSmtpTransporter } = {}) {
  const cfg = getSmtpConfig();
  if (!cfg.configured) {
    return {
      sent: false,
      configured: false,
      pesan: 'Layanan SMTP belum dikonfigurasi pada server. Akun WO tetap dapat digunakan, dan verifikasi email dapat diaktifkan setelah SMTP diatur.',
    };
  }

  try {
    const transporter = transporterFactory(cfg);
    const verifyUrl = `${getFrontendBaseUrl()}/verifikasi-email?token=${encodeURIComponent(rawToken)}`;

    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: 'Verifikasi Email Akun WedSpace Anda',
      text: `Halo ${nama},\n\nSilakan verifikasi email akun WedSpace Anda melalui tautan berikut (berlaku 24 jam):\n${verifyUrl}\n\nJika Anda tidak merasa mendaftar di WedSpace, abaikan email ini.`,
      html: `<p>Halo <strong>${escapeHtml(nama)}</strong>,</p><p>Silakan verifikasi alamat email akun WedSpace Anda dengan mengklik tombol di bawah ini (berlaku 24 jam):</p><p><a href="${verifyUrl}" style="display:inline-block;padding:10px 18px;background:#7E131D;color:#FFF5E1;text-decoration:none;border-radius:3px;">Verifikasi Email</a></p><p>Jika Anda tidak merasa mendaftar di WedSpace, abaikan email ini.</p>`,
    });

    return {
      sent: true,
      configured: true,
      pesan: 'Email verifikasi berhasil dikirim. Periksa kotak masuk atau folder spam Anda.',
    };
  } catch (err) {
    const classified = classifySmtpError(err);
    const wrapped = new Error(classified.pesan);
    wrapped.code = classified.code;
    throw wrapped;
  }
}

async function sendAdminEmailChangeOtp({ to, nama, otpCode }, { transporterFactory = createSmtpTransporter } = {}) {
  const cfg = getSmtpConfig();
  if (!cfg.configured) {
    return {
      sent: false,
      configured: false,
      pesan: 'Layanan SMTP belum dikonfigurasi pada server.',
    };
  }

  try {
    const transporter = transporterFactory(cfg);
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: 'Kode Verifikasi Perubahan Email Admin WedSpace',
      text: `Halo ${nama},\n\nKode verifikasi kepemilikan email baru untuk akun Admin WedSpace Anda adalah: ${otpCode}\n\nKode berlaku selama 15 menit. Jika Anda tidak meminta perubahan ini, abaikan email ini.`,
      html: `<p>Halo <strong>${escapeHtml(nama)}</strong>,</p><p>Kode verifikasi kepemilikan email baru untuk akun Admin WedSpace Anda adalah:</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px;color:#7E131D;">${escapeHtml(otpCode)}</p><p>Kode berlaku selama 15 menit. Jika Anda tidak meminta perubahan ini, segera periksa keamanan akun Anda.</p>`,
    });

    return {
      sent: true,
      configured: true,
      pesan: 'Kode verifikasi kepemilikan email telah dikirim ke alamat email baru.',
    };
  } catch (err) {
    const classified = classifySmtpError(err);
    const wrapped = new Error(classified.pesan);
    wrapped.code = classified.code;
    throw wrapped;
  }
}

async function sendPasswordResetEmail(
  { to, nama, rawToken, isAdmin = false },
  { transporterFactory = createSmtpTransporter } = {}
) {
  const cfg = getSmtpConfig();
  if (!cfg.configured) {
    return {
      sent: false,
      configured: false,
      pesan: 'Layanan SMTP belum dikonfigurasi pada server.',
    };
  }

  try {
    const transporter = transporterFactory(cfg);
    const resetUrl = `${getFrontendBaseUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const adminNoteText = isAdmin
      ? '\nCatatan Keamanan Admin: Jika MFA aktif pada akun Anda, Anda tetap akan diminta memasukkan kode TOTP atau recovery code saat mengatur password baru.\n'
      : '';
    const adminNoteHtml = isAdmin
      ? '<p style="font-size:13px;color:#5a2a2e;"><strong>Catatan Keamanan Admin:</strong> Jika MFA aktif pada akun Anda, verifikasi kode TOTP atau recovery code tetap diwajibkan saat menyimpan password baru.</p>'
      : '';

    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: 'Atur Ulang Password Akun WedSpace Anda',
      text: `Halo ${nama},\n\nKami menerima permintaan untuk mengatur ulang password akun WedSpace Anda.\nSilakan buka tautan berikut (berlaku 15 menit dan hanya dapat digunakan satu kali):\n${resetUrl}\n${adminNoteText}\nJika Anda tidak meminta pengaturan ulang password, abaikan email ini. Password akun Anda tidak akan berubah.`,
      html: `<p>Halo <strong>${escapeHtml(nama)}</strong>,</p><p>Kami menerima permintaan untuk mengatur ulang password akun WedSpace Anda. Klik tombol berikut untuk membuat password baru (berlaku <strong>15 menit</strong> dan hanya dapat digunakan <strong>satu kali</strong>):</p><p><a href="${resetUrl}" style="display:inline-block;padding:11px 20px;background:#7E131D;color:#FFF5E1;text-decoration:none;border-radius:3px;font-weight:bold;">Atur Ulang Password</a></p>${adminNoteHtml}<p style="font-size:13px;color:#666;">Jika Anda tidak meminta pengaturan ulang password, abaikan email ini.</p>`,
    });

    return {
      sent: true,
      configured: true,
      pesan: 'Instruksi reset password telah dikirim.',
    };
  } catch (err) {
    const classified = classifySmtpError(err);
    const wrapped = new Error(classified.pesan);
    wrapped.code = classified.code;
    throw wrapped;
  }
}

module.exports = {
  PASSWORD_RESET_TTL_MS,
  getSmtpConfig,
  isEmailConfigured,
  classifySmtpError,
  createSmtpTransporter,
  verifySmtpConnection,
  hashVerificationToken,
  generateVerificationTokenData,
  generatePasswordResetTokenData,
  sendVerificationEmail,
  sendAdminEmailChangeOtp,
  sendPasswordResetEmail,
};
