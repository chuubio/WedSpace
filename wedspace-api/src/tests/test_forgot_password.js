/**
 * Suite Pengujian Terisolasi Fitur Lupa Password & Reset Password (WO, Admin + MFA, Google-only)
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test` dengan mock SMTP.
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-for-reset-suite';
process.env.RATE_LIMIT_FORGOT_IP_MAX = '50';
process.env.RATE_LIMIT_FORGOT_EMAIL_MAX = '2';
process.env.RATE_LIMIT_RESET_MAX = '50';
process.env.RATE_LIMIT_LOGIN_MAX = '100';
process.env.RATE_LIMIT_MFA_MAX = '100';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, PasswordResetToken } = require('../models');
const { createAuthRouter } = require('../routes/auth');
const { generateTotpToken } = require('../services/totpService');
const { generatePasswordResetTokenData } = require('../services/emailService');

const sentEmails = [];
const capturedLogs = [];
const origLog = console.log;
const origErr = console.error;

const app = express();
app.use(cors());
app.use(express.json());
app.use(
  '/api/auth',
  createAuthRouter({
    passwordResetEmailSender: async ({ to, nama, rawToken, isAdmin }) => {
      const resetUrl = `${String(process.env.FRONTEND_URL).replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(rawToken)}`;
      sentEmails.push({ to, nama, rawToken, isAdmin, resetUrl });
      return { sent: true, configured: true };
    },
  })
);

const TEST_PORT = 3095;
const BASE = `http://127.0.0.1:${TEST_PORT}/api/auth`;
const PREFIX = 'fpwd_test_';
const results = [];
let server;

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  origLog(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`);
}

async function req(endpoint, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function cleanup() {
  const users = await User.findAll({
    where: { username_email: { [Op.like]: `${PREFIX}%` } },
    attributes: ['id'],
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    await PasswordResetToken.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Subscription.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  // Tangkap log selama pengujian untuk memastikan token mentah tidak pernah tercetak
  console.log = (...args) => {
    capturedLogs.push(args.map(String).join(' '));
  };
  console.error = (...args) => {
    capturedLogs.push(args.map(String).join(' '));
  };

  try {
    // Setup akun WO terdaftar
    const woEmail = `${PREFIX}wo1@wedspace.test`;
    const woOldPass = 'WoPasswordLama123!';
    const rReg = await req('/register', {
      method: 'POST',
      body: { nama: 'WO Reset Test', username_email: woEmail, password: woOldPass },
    });
    const woId = rReg.data.user.id;
    const oldWoJwt = rReg.data.token;

    // 1, 2, 3. Permintaan reset email terdaftar vs tidak terdaftar -> respons generik identik + mock SMTP terkirim
    const rForgotExist = await req('/forgot-password', {
      method: 'POST',
      body: { email: woEmail },
    });
    const rForgotMissing = await req('/forgot-password', {
      method: 'POST',
      body: { email: `${PREFIX}tidak_terdaftar@wedspace.test` },
    });
    const woEmailSent = sentEmails.find((m) => m.to === woEmail);
    const dbTokenRow = await PasswordResetToken.findOne({ where: { user_id: woId, used_at: null } });

    record(
      '1-3. Reset terdaftar & tidak terdaftar memberi respons generik sama; mock SMTP terkirim & DB simpan hash bukan token mentah',
      rForgotExist.status === 200 &&
        rForgotMissing.status === 200 &&
        rForgotExist.data.pesan === rForgotMissing.data.pesan &&
        Boolean(woEmailSent) &&
        woEmailSent.resetUrl.startsWith('http://localhost:5173/reset-password?token=') &&
        Boolean(dbTokenRow) &&
        dbTokenRow.token_hash !== woEmailSent.rawToken &&
        dbTokenRow.token_hash.length === 64,
      `exist=${rForgotExist.status}, missing=${rForgotMissing.status}, sameMsg=${rForgotExist.data.pesan === rForgotMissing.data.pesan}, sent=${Boolean(woEmailSent)}`
    );

    // 5. Token salah ditolak
    const rWrongTok = await req('/reset-password', {
      method: 'POST',
      body: {
        token: 'a'.repeat(64),
        new_password: 'PasswordBaruKuat123!',
        confirm_password: 'PasswordBaruKuat123!',
      },
    });
    record('5. Token salah ditolak (400)', rWrongTok.status === 400, `status=${rWrongTok.status}`);

    // 6. Token kedaluwarsa ditolak
    const expData = generatePasswordResetTokenData(-1000);
    await PasswordResetToken.create({
      user_id: woId,
      token_hash: expData.tokenHash,
      expires_at: new Date(Date.now() - 10_000),
    });
    const rExpTok = await req('/reset-password', {
      method: 'POST',
      body: {
        token: expData.rawToken,
        new_password: 'PasswordBaruKuat123!',
        confirm_password: 'PasswordBaruKuat123!',
      },
    });
    record(
      '6. Token kedaluwarsa ditolak (400 TOKEN_EXPIRED)',
      rExpTok.status === 400 && rExpTok.data.code === 'TOKEN_EXPIRED',
      `status=${rExpTok.status}, code=${rExpTok.data.code}`
    );

    // 8 & 9. Password terlalu pendek & konfirmasi berbeda ditolak
    const rShortPwd = await req('/reset-password', {
      method: 'POST',
      body: {
        token: woEmailSent.rawToken,
        new_password: 'short',
        confirm_password: 'short',
      },
    });
    const rMismatchPwd = await req('/reset-password', {
      method: 'POST',
      body: {
        token: woEmailSent.rawToken,
        new_password: 'PasswordBaruKuat123!',
        confirm_password: 'PasswordBerbeda123!',
      },
    });
    record(
      '8-9. Password lemah (<8) dan konfirmasi tidak cocok ditolak (400)',
      rShortPwd.status === 400 && rMismatchPwd.status === 400 && rMismatchPwd.data.code === 'PASSWORD_CONFIRM_MISMATCH',
      `short=${rShortPwd.status}, mismatch=${rMismatchPwd.status}`
    );

    // 4 & 7. Token valid berhasil digunakan sekali, lalu penggunaan ulang ditolak
    const woNewPass = 'WoPasswordBaru!2026';
    const rValidateOk = await req(`/reset-password/validate?token=${encodeURIComponent(woEmailSent.rawToken)}`);
    const rResetOk = await req('/reset-password', {
      method: 'POST',
      body: {
        token: woEmailSent.rawToken,
        new_password: woNewPass,
        confirm_password: woNewPass,
      },
    });
    const rResetReuse = await req('/reset-password', {
      method: 'POST',
      body: {
        token: woEmailSent.rawToken,
        new_password: 'WoPasswordLain!2026',
        confirm_password: 'WoPasswordLain!2026',
      },
    });
    record(
      '4 & 7. Token valid berhasil digunakan sekali (tanpa auto-login) & reuse ditolak (400 TOKEN_USED)',
      rValidateOk.status === 200 &&
        rValidateOk.data.valid === true &&
        rResetOk.status === 200 &&
        !rResetOk.data.token &&
        rResetReuse.status === 400 &&
        rResetReuse.data.code === 'TOKEN_USED',
      `validate=${rValidateOk.status}, ok=${rResetOk.status}, reuse=${rResetReuse.status}/${rResetReuse.data.code}`
    );

    // 10, 11, 12. Password lama gagal, password baru berhasil login, JWT lama dicabut
    const rOldPwdLogin = await req('/login', {
      method: 'POST',
      body: { username_email: woEmail, password: woOldPass },
    });
    const rNewPwdLogin = await req('/login', {
      method: 'POST',
      body: { username_email: woEmail, password: woNewPass },
    });
    const rOldJwtCheck = await req('/me', { token: oldWoJwt });
    record(
      '10-12. Password lama ditolak (401), password baru bisa login (200), JWT lama dicabut (401)',
      rOldPwdLogin.status === 401 && rNewPwdLogin.status === 200 && rOldJwtCheck.status === 401,
      `oldPwd=${rOldPwdLogin.status}, newPwd=${rNewPwdLogin.status}, oldJwt=${rOldJwtCheck.status}`
    );

    // 13. Rate limiting berfungsi (max=2 per email -> ke-3 ditolak 429)
    const rateEmail = `${PREFIX}ratelimit@wedspace.test`;
    const rRate1 = await req('/forgot-password', { method: 'POST', body: { email: rateEmail } });
    const rRate2 = await req('/forgot-password', { method: 'POST', body: { email: rateEmail } });
    const rRate3 = await req('/forgot-password', { method: 'POST', body: { email: rateEmail } });
    record(
      '13. Rate limiting membatasi permintaan reset berulang (429 pada percobaan ke-3)',
      rRate1.status === 200 && rRate2.status === 200 && rRate3.status === 429,
      `statuses=${rRate1.status},${rRate2.status},${rRate3.status}`
    );

    // 15 & 16. Admin dengan MFA aktif: wajib MFA saat reset & recovery code sekali pakai
    const adminEmail = `${PREFIX}admin_mfa@wedspace.test`;
    const adminOldPass = 'AdminLamaKuat!2026';
    const adminRow = await User.create({
      nama: 'Admin Reset MFA',
      username_email: adminEmail,
      password: await bcrypt.hash(adminOldPass, 12),
      role: 'admin',
      auth_provider: 'local',
      is_active: true,
      email_verified_at: new Date(),
    });
    const rAdminLogin = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: adminOldPass },
    });
    const rSetup = await req('/mfa/setup', { method: 'POST', token: rAdminLogin.data.token });
    const adminSecret = rSetup.data.secret_manual;
    const rConfirm = await req('/mfa/confirm', {
      method: 'POST',
      token: rAdminLogin.data.token,
      body: { code: generateTotpToken(adminSecret, Date.now() - 30_000) },
    });
    const recoveryCodes = rConfirm.data.recovery_codes || [];

    // Request forgot-password Admin
    await req('/forgot-password', { method: 'POST', body: { email: adminEmail } });
    const adminSent = sentEmails.find((m) => m.to === adminEmail);

    const rAdminVal = await req(`/reset-password/validate?token=${encodeURIComponent(adminSent.rawToken)}`);
    const rAdminNoMfa = await req('/reset-password', {
      method: 'POST',
      body: {
        token: adminSent.rawToken,
        new_password: 'AdminBaruKuat!2026',
        confirm_password: 'AdminBaruKuat!2026',
      },
    });
    const rAdminBadMfa = await req('/reset-password', {
      method: 'POST',
      body: {
        token: adminSent.rawToken,
        new_password: 'AdminBaruKuat!2026',
        confirm_password: 'AdminBaruKuat!2026',
        mfa_code: '000000',
      },
    });
    const rAdminShortPwd = await req('/reset-password', {
      method: 'POST',
      body: {
        token: adminSent.rawToken,
        new_password: 'Short8!!',
        confirm_password: 'Short8!!',
        mfa_code: generateTotpToken(adminSecret),
      },
    });

    // Berhasil menggunakan recovery code 0
    const rc0 = recoveryCodes[0];
    const rAdminResetOk = await req('/reset-password', {
      method: 'POST',
      body: {
        token: adminSent.rawToken,
        new_password: 'AdminBaruKuat!2026',
        confirm_password: 'AdminBaruKuat!2026',
        mfa_code: rc0,
      },
    });
    const refreshedAdmin = await User.findByPk(adminRow.id);

    // Recovery code 0 tidak boleh bisa dipakai kedua kalinya (uji saat login MFA)
    const rAdminLoginNew = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: 'AdminBaruKuat!2026' },
    });
    const rRcReuse = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: rAdminLoginNew.data.mfa_token, code: rc0 },
    });
    const rTotpAfterReset = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: rAdminLoginNew.data.mfa_token, code: generateTotpToken(adminSecret) },
    });

    record(
      '15-16. Admin MFA wajib verifikasi MFA, min 10 char, role & MFA tetap aktif, recovery code sekali pakai',
      rAdminVal.data.mfa_required === true &&
        rAdminNoMfa.status === 401 &&
        rAdminBadMfa.status === 401 &&
        rAdminShortPwd.status === 400 &&
        rAdminResetOk.status === 200 &&
        refreshedAdmin.role === 'admin' &&
        refreshedAdmin.mfa_enabled === true &&
        rAdminLoginNew.data.mfa_required === true &&
        rRcReuse.status === 401 &&
        rTotpAfterReset.status === 200,
      `valMfa=${rAdminVal.data.mfa_required}, noMfa=${rAdminNoMfa.status}, badMfa=${rAdminBadMfa.status}, ok=${rAdminResetOk.status}, rcReuse=${rRcReuse.status}, totpOk=${rTotpAfterReset.status}`
    );

    // 17. Akun Google-only tidak bisa membuat password lokal via reset password
    const gOnlyEmail = `${PREFIX}google_only@gmail.com`;
    const gOnlyUser = await User.create({
      nama: 'WO Google Only',
      username_email: gOnlyEmail,
      password: null,
      role: 'wo',
      auth_provider: 'google',
      google_sub: `${PREFIX}sub_gonly`,
      is_active: true,
      email_verified_at: new Date(),
    });
    const beforeSentCount = sentEmails.length;
    const rForgotGOnly = await req('/forgot-password', {
      method: 'POST',
      body: { email: gOnlyEmail },
    });
    // Bahkan jika token disisipkan secara manual, endpoint reset wajib menolak akun Google-only
    const forcedTok = generatePasswordResetTokenData(60_000);
    await PasswordResetToken.create({
      user_id: gOnlyUser.id,
      token_hash: forcedTok.tokenHash,
      expires_at: forcedTok.expiresAt,
    });
    const rForcedReset = await req('/reset-password', {
      method: 'POST',
      body: {
        token: forcedTok.rawToken,
        new_password: 'CobaBuatPassword123!',
        confirm_password: 'CobaBuatPassword123!',
      },
    });
    const refreshedGOnly = await User.findByPk(gOnlyUser.id);
    record(
      '17. Akun Google-only tidak menerima email reset & ditolak jika mencoba membuat password lokal via reset (400)',
      rForgotGOnly.status === 200 &&
        sentEmails.length === beforeSentCount &&
        rForcedReset.status === 400 &&
        rForcedReset.data.code === 'GOOGLE_ONLY_ACCOUNT' &&
        refreshedGOnly.password === null,
      `forgot=${rForgotGOnly.status}, emailsAdded=${sentEmails.length - beforeSentCount}, forced=${rForcedReset.status}/${rForcedReset.data.code}`
    );

    // 14. Token tidak muncul di log
    const allLogs = capturedLogs.join('\n');
    const leaked = sentEmails.some((m) => allLogs.includes(m.rawToken));
    record(
      '14. Token reset mentah tidak pernah muncul di log',
      !leaked,
      `leaked=${leaked}, checkedTokens=${sentEmails.length}`
    );
  } finally {
    console.log = origLog;
    console.error = origErr;
    await cleanup();
  }
}

server = app.listen(TEST_PORT, async () => {
  try {
    await runTests();
  } catch (err) {
    origErr('Fatal error:', err);
    process.exitCode = 1;
  } finally {
    server.close();
    await sequelize.close();
    const failed = results.filter((r) => !r.pass);
    origLog(`\nForgot Password Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
