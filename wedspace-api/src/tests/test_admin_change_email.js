/**
 * Suite Pengujian Terisolasi Perubahan Email Akun Admin WedSpace.
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test` (tidak menyentuh database utama).
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-for-admin-email-change';

const express = require('express');
const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, EmailVerificationToken } = require('../models');
const { createAuthRouter } = require('../routes/auth');
const { requestAdminEmailChange, confirmAdminEmailChange } = require('../services/adminEmailService');
const {
  generateTotpSecret,
  generateTotpToken,
  encryptSecret,
  generateRecoveryCodes,
} = require('../services/totpService');
const { generateVerificationTokenData } = require('../services/emailService');

const app = express();
app.use(express.json());
app.use('/api/auth', createAuthRouter());

const TEST_PORT = 3099;
const BASE = `http://127.0.0.1:${TEST_PORT}/api/auth`;
let server;
const results = [];

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`);
}

const PREFIX = 'adm_chg_test_';

async function cleanup() {
  const users = await User.findAll({
    where: { username_email: { [Op.like]: `${PREFIX}%` } },
    attributes: ['id'],
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    await EmailVerificationToken.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const adminPass = 'AdminPassKuat!2026';
  const adminHash = await bcrypt.hash(adminPass, 10);
  const totpSecret = generateTotpSecret();
  const encryptedSecret = encryptSecret(totpSecret);
  const { hashedCodes } = generateRecoveryCodes(8);

  const oldEmail = `${PREFIX}admin_old@wedspace.test`;
  const otherEmail = `${PREFIX}existing_wo@wedspace.test`;
  const newEmailRaw = `  ${PREFIX}Admin.Asli@WedSpace.ID  `;
  const newEmailExpected = `${PREFIX}admin.asli@wedspace.id`;

  const adminUser = await User.create({
    nama: 'Admin Uji Perubahan Email',
    username_email: oldEmail,
    password: adminHash,
    role: 'admin',
    auth_provider: 'local',
    is_active: true,
    email_verified_at: new Date(),
    mfa_enabled: true,
    mfa_secret_encrypted: encryptedSecret,
    mfa_recovery_codes: hashedCodes,
    token_version: 2,
  });

  const woOther = await User.create({
    nama: 'WO Existing',
    username_email: otherEmail,
    password: adminHash,
    role: 'wo',
    auth_provider: 'local',
    is_active: true,
  });

  // Buat token verifikasi email lama yang belum dipakai untuk memastikan dibatalkan saat commit
  const oldVerif = generateVerificationTokenData(3600 * 1000);
  const oldVerifRow = await EmailVerificationToken.create({
    user_id: adminUser.id,
    token_hash: oldVerif.tokenHash,
    expires_at: oldVerif.expiresAt,
  });

  // Ambil JWT lama sebelum perubahan email (melalui alur login + MFA resmi)
  const loginRes1 = await fetch(`${BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username_email: oldEmail, password: adminPass }),
  }).then((r) => r.json());
  const verifyRes1 = await fetch(`${BASE}/mfa/verify-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mfa_token: loginRes1.mfa_token, code: generateTotpToken(totpSecret, Date.now() - 30_000) }),
  }).then((r) => r.json());
  const oldJwt = verifyRes1.token;

  const adminCountBefore = await User.count({ where: { role: 'admin' } });
  let capturedOtp = '';
  const mockEmailSender = async ({ to, otpCode }) => {
    capturedOtp = otpCode;
    return { sent: true, configured: true, pesan: `Sent to ${to}` };
  };

  try {
    // 1. Akun non-admin ditolak
    let errCode = '';
    try {
      await requestAdminEmailChange(
        { adminId: woOther.id, currentPassword: adminPass, newEmail: `${PREFIX}x@wedspace.id` },
        { emailSender: mockEmailSender }
      );
    } catch (e) { errCode = e.code; }
    record('Akun non-admin (WO) ditolak', errCode === 'ADMIN_NOT_FOUND', `code=${errCode}`);

    // 2. Password saat ini salah ditolak
    errCode = '';
    try {
      await requestAdminEmailChange(
        { adminId: adminUser.id, currentPassword: 'SalahPassword!', mfaCode: generateTotpToken(totpSecret), newEmail: newEmailRaw },
        { emailSender: mockEmailSender }
      );
    } catch (e) { errCode = e.code; }
    record('Autentikasi password salah ditolak', errCode === 'AUTH_FAILED', `code=${errCode}`);

    // 3. MFA aktif: tanpa kode MFA ditolak
    errCode = '';
    try {
      await requestAdminEmailChange(
        { adminId: adminUser.id, currentPassword: adminPass, mfaCode: '', newEmail: newEmailRaw },
        { emailSender: mockEmailSender }
      );
    } catch (e) { errCode = e.code; }
    record('MFA aktif tanpa kode MFA ditolak', errCode === 'MFA_REQUIRED', `code=${errCode}`);

    // 4. MFA aktif: kode MFA salah ditolak
    errCode = '';
    try {
      await requestAdminEmailChange(
        { adminId: adminUser.id, currentPassword: adminPass, mfaCode: '000000', newEmail: newEmailRaw },
        { emailSender: mockEmailSender }
      );
    } catch (e) { errCode = e.code; }
    record('MFA aktif dengan kode TOTP salah ditolak', errCode === 'MFA_INVALID', `code=${errCode}`);

    // 5. Format email baru tidak valid ditolak
    errCode = '';
    try {
      await requestAdminEmailChange(
        { adminId: adminUser.id, currentPassword: adminPass, mfaCode: generateTotpToken(totpSecret), newEmail: 'bukan-email-valid' },
        { emailSender: mockEmailSender }
      );
    } catch (e) { errCode = e.code; }
    record('Format email baru tidak valid ditolak', errCode === 'INVALID_EMAIL', `code=${errCode}`);

    // 6. Email baru duplikat (case-insensitive) ditolak
    errCode = '';
    try {
      await requestAdminEmailChange(
        { adminId: adminUser.id, currentPassword: adminPass, mfaCode: generateTotpToken(totpSecret), newEmail: otherEmail.toUpperCase() },
        { emailSender: mockEmailSender }
      );
    } catch (e) { errCode = e.code; }
    record('Email baru duplikat (case-insensitive) ditolak (409)', errCode === 'EMAIL_ALREADY_USED', `code=${errCode}`);

    // 7. Request valid menghasilkan challenge OTP kepemilikan email baru
    capturedOtp = '';
    const { challenge, delivery } = await requestAdminEmailChange(
      { adminId: adminUser.id, currentPassword: adminPass, mfaCode: generateTotpToken(totpSecret), newEmail: newEmailRaw },
      { emailSender: mockEmailSender }
    );
    record(
      'Request perubahan email valid mengirim OTP 6 digit & menormalisasi email',
      delivery.sent === true && /^\d{6}$/.test(capturedOtp) && challenge.newEmail === newEmailExpected,
      `normalized=${challenge.newEmail}, otpLen=${capturedOtp.length}`
    );

    // 8. OTP kepemilikan salah & kedaluwarsa ditolak tanpa mengubah DB
    const wrongOtp = capturedOtp === '123456' ? '654321' : '123456';
    let badOtpCode = '';
    try {
      await confirmAdminEmailChange({ challenge: { ...challenge }, otpCode: wrongOtp });
    } catch (e) { badOtpCode = e.code; }

    let expOtpCode = '';
    try {
      await confirmAdminEmailChange({
        challenge: { ...challenge, expiresAt: new Date(Date.now() - 1000) },
        otpCode: capturedOtp,
      });
    } catch (e) { expOtpCode = e.code; }

    const unchangedRow = await User.findByPk(adminUser.id);
    record(
      'OTP salah dan kedaluwarsa ditolak tanpa mengubah email di DB',
      badOtpCode === 'OTP_MISMATCH' && expOtpCode === 'OTP_EXPIRED' && unchangedRow.username_email === oldEmail,
      `bad=${badOtpCode}, exp=${expOtpCode}, email=${unchangedRow.username_email}`
    );

    // 8b. Batas percobaan OTP (3x salah -> OTP_MAX_ATTEMPTS, bahkan OTP benar sesudahnya ditolak)
    const rateLimitedChallenge = { ...challenge, attempts: 0, maxAttempts: 3 };
    const attemptCodes = [];
    for (let i = 0; i < 3; i++) {
      try {
        await confirmAdminEmailChange({ challenge: rateLimitedChallenge, otpCode: wrongOtp });
      } catch (e) { attemptCodes.push(e.code); }
    }
    let afterMaxCode = '';
    try {
      await confirmAdminEmailChange({ challenge: rateLimitedChallenge, otpCode: capturedOtp });
    } catch (e) { afterMaxCode = e.code; }
    record(
      'Batas percobaan OTP (3x salah) mengunci challenge dengan OTP_MAX_ATTEMPTS',
      attemptCodes[0] === 'OTP_MISMATCH' && attemptCodes[1] === 'OTP_MISMATCH' && attemptCodes[2] === 'OTP_MAX_ATTEMPTS' && afterMaxCode === 'OTP_MAX_ATTEMPTS',
      `attempts=${attemptCodes.join(',')}, afterMax=${afterMaxCode}`
    );

    // 9. Konfirmasi OTP valid mengubah email secara atomik & menjaga integritas data
    const committed = await confirmAdminEmailChange({ challenge, otpCode: capturedOtp });
    const afterRow = await User.findByPk(adminUser.id);
    const afterVerifRow = await EmailVerificationToken.findByPk(oldVerifRow.id);
    const adminCountAfter = await User.count({ where: { role: 'admin' } });

    const invariantsOk =
      committed.newEmail === newEmailExpected &&
      afterRow.id === adminUser.id &&
      afterRow.role === 'admin' &&
      afterRow.password === adminHash &&
      afterRow.mfa_enabled === true &&
      afterRow.mfa_secret_encrypted === encryptedSecret &&
      JSON.stringify(afterRow.mfa_recovery_codes) === JSON.stringify(hashedCodes) &&
      afterRow.token_version === 3 &&
      Boolean(afterRow.email_verified_at) &&
      Boolean(afterVerifRow.used_at) &&
      adminCountAfter === adminCountBefore;

    record(
      'Commit atomik ubah email, naikkan token_version, batalkan token lama, jaga ID/role/password/MFA, tanpa Admin kedua',
      invariantsOk,
      `id=${afterRow.id}, email=${afterRow.username_email}, tv=${afterRow.token_version}, oldTokUsed=${Boolean(afterVerifRow.used_at)}, admins=${adminCountBefore}->${adminCountAfter}`
    );

    // 10. JWT lama langsung dicabut (401) & login dengan email baru berhasil
    const meOldRes = await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${oldJwt}` } });
    const loginNewRes = await fetch(`${BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username_email: newEmailExpected, password: adminPass }),
    });
    const loginNewBody = await loginNewRes.json();
    record(
      'JWT lama ditolak (401) & login menggunakan email baru berhasil meminta MFA',
      meOldRes.status === 401 && loginNewRes.status === 200 && loginNewBody.mfa_required === true,
      `oldJwtStatus=${meOldRes.status}, newLoginStatus=${loginNewRes.status}, mfaRequired=${loginNewBody.mfa_required}`
    );
  } finally {
    await cleanup();
  }
}

server = app.listen(TEST_PORT, async () => {
  try {
    await runTests();
  } catch (err) {
    console.error('Fatal error:', err);
    process.exitCode = 1;
  } finally {
    server.close();
    await sequelize.close();
    const failed = results.filter((r) => !r.pass);
    console.log(`\nAdmin Change Email Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
