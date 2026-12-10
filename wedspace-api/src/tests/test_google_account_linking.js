/**
 * Suite Pengujian Terisolasi Google Account Linking (WO & Admin + MFA)
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test`.
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-for-linking-suite';
process.env.RATE_LIMIT_GOOGLE_MAX = '100';
process.env.RATE_LIMIT_LOGIN_MAX = '100';
process.env.RATE_LIMIT_MFA_MAX = '100';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, Project } = require('../models');
const { createAuthRouter } = require('../routes/auth');
const { generateTotpToken } = require('../services/totpService');

const MOCK_GOOGLE_TOKENS = new Map();

const app = express();
app.use(cors());
app.use(express.json());
app.use(
  '/api/auth',
  createAuthRouter({
    googleVerifier: async (idToken) => {
      if (!MOCK_GOOGLE_TOKENS.has(idToken)) {
        throw new Error('Invalid mock Google ID token');
      }
      return MOCK_GOOGLE_TOKENS.get(idToken);
    },
  })
);

const TEST_PORT = 3096;
const BASE = `http://127.0.0.1:${TEST_PORT}/api/auth`;
const PREFIX = 'glink_test_';
const results = [];
let server;

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`);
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
    await Project.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Subscription.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const futureExp = Math.floor(Date.now() / 1000) + 3600;

  try {
    // 1. Setup WO lokal + proyek + subscription
    const woEmail = `${PREFIX}wo1@wedspace.test`;
    const woPass = 'WoPasswordKuat123!';
    const rReg = await req('/register', {
      method: 'POST',
      body: { nama: 'WO Linking Test', username_email: woEmail, password: woPass },
    });
    const woId = rReg.data.user.id;
    const projectBefore = await Project.create({
      user_id: woId,
      nama_proyek: 'Resepsi Melati',
      nama_venue: 'Ballroom Utama',
      panjang_venue: 20,
      lebar_venue: 15,
      jumlah_tamu: 300,
      tema: 'Maison Rouge',
      anggaran: 50000000,
    });
    const subBefore = await Subscription.findOne({ where: { user_id: woId } });

    // 1. WO login dengan password
    const rWoLogin = await req('/login', {
      method: 'POST',
      body: { username_email: woEmail, password: woPass },
    });
    const woToken = rWoLogin.data.token;
    record(
      '1. WO login dengan password berhasil',
      rWoLogin.status === 200 && Boolean(woToken) && rWoLogin.data.user?.role === 'wo',
      `status=${rWoLogin.status}, role=${rWoLogin.data.user?.role}`
    );

    // 13. Pengguna yang tidak login tidak dapat menghubungkan akun
    const woGoogleTok = 'mock_google_wo1_valid_token_1234567890';
    MOCK_GOOGLE_TOKENS.set(woGoogleTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: `${PREFIX}sub_wo1`,
      email: woEmail,
      email_verified: true,
      name: 'WO Linking Test',
    });
    const rUnauth = await req('/google/link', {
      method: 'POST',
      body: { credential: woGoogleTok, current_password: woPass },
    });
    record(
      '13. Pengguna yang tidak login ditolak saat menghubungkan Google (401)',
      rUnauth.status === 401,
      `status=${rUnauth.status}`
    );

    // 12. Password lokal yang salah ditolak
    const rBadPwd = await req('/google/link', {
      method: 'POST',
      token: woToken,
      body: { credential: woGoogleTok, current_password: 'PasswordSalah!' },
    });
    record(
      '12. Password lokal yang salah ditolak (401)',
      rBadPwd.status === 401,
      `status=${rBadPwd.status}`
    );

    // 11. Token Google tidak valid & email belum terverifikasi ditolak
    const unverifiedEmailTok = 'mock_google_unverified_email_1234567890';
    MOCK_GOOGLE_TOKENS.set(unverifiedEmailTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: `${PREFIX}sub_unverified`,
      email: woEmail,
      email_verified: false,
    });
    const rBadGoogle = await req('/google/link', {
      method: 'POST',
      token: woToken,
      body: { credential: 'invalid_google_token_00000000000000', current_password: woPass },
    });
    const rUnverifGoogle = await req('/google/link', {
      method: 'POST',
      token: woToken,
      body: { credential: unverifiedEmailTok, current_password: woPass },
    });
    record(
      '11. Token Google tidak valid (401) & email belum terverifikasi (403) ditolak',
      rBadGoogle.status === 401 && rUnverifGoogle.status === 403,
      `invalid=${rBadGoogle.status}, unverified=${rUnverifGoogle.status}`
    );

    // 14. Email Google yang berbeda ditolak untuk alur linking ini
    const diffEmailTok = 'mock_google_different_email_1234567890';
    MOCK_GOOGLE_TOKENS.set(diffEmailTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: `${PREFIX}sub_diff_email`,
      email: `${PREFIX}oranglain@gmail.com`,
      email_verified: true,
    });
    const rDiffEmail = await req('/google/link', {
      method: 'POST',
      token: woToken,
      body: { credential: diffEmailTok, current_password: woPass },
    });
    record(
      '14. Email Google berbeda dengan email akun login ditolak (400 GOOGLE_EMAIL_MISMATCH)',
      rDiffEmail.status === 400 && rDiffEmail.data.code === 'GOOGLE_EMAIL_MISMATCH',
      `status=${rDiffEmail.status}, code=${rDiffEmail.data.code}`
    );

    // 2. WO berhasil menghubungkan Google (meskipun body mencoba menyisipkan role=admin)
    const rWoLink = await req('/google/link', {
      method: 'POST',
      token: woToken,
      body: { credential: woGoogleTok, current_password: woPass, role: 'admin' },
    });
    // Linking ulang dengan akun Google yang sama mengembalikan status sudah terhubung
    const rWoLinkAgain = await req('/google/link', {
      method: 'POST',
      token: woToken,
      body: { credential: woGoogleTok, current_password: woPass },
    });
    record(
      '2. WO berhasil menghubungkan Google & linking ulang mengembalikan status sudah terhubung',
      rWoLink.status === 200 &&
        rWoLink.data.user?.google_linked === true &&
        rWoLink.data.user?.auth_provider === 'hybrid' &&
        rWoLinkAgain.status === 200 &&
        rWoLinkAgain.data.already_linked === true,
      `link=${rWoLink.status}, provider=${rWoLink.data.user?.auth_provider}, again=${rWoLinkAgain.data.already_linked}`
    );

    // 3, 4, 5, 15. WO login ulang dengan Google, tidak ada duplikat, role tetap wo, proyek & subscription utuh
    const rWoGoogleLogin = await req('/google', {
      method: 'POST',
      body: { credential: woGoogleTok },
    });
    const woCount = await User.count({ where: { username_email: woEmail } });
    const projectAfter = await Project.findByPk(projectBefore.id);
    const subAfter = await Subscription.findOne({ where: { user_id: woId } });
    record(
      '3-5 & 15. WO login Google pakai akun sama, tanpa duplikat, role=wo, proyek & subscription utuh',
      rWoGoogleLogin.status === 200 &&
        rWoGoogleLogin.data.user?.id === woId &&
        rWoGoogleLogin.data.user?.role === 'wo' &&
        woCount === 1 &&
        projectAfter?.user_id === woId &&
        subAfter?.id === subBefore?.id &&
        subAfter?.plan === subBefore?.plan,
      `login=${rWoGoogleLogin.status}, id=${rWoGoogleLogin.data.user?.id}/${woId}, role=${rWoGoogleLogin.data.user?.role}, count=${woCount}`
    );

    // 10. Google account yang sudah terhubung ke akun lain ditolak (409)
    const wo2Email = `${PREFIX}wo2@wedspace.test`;
    const wo2Pass = 'WoKeduaKuat123!';
    const rReg2 = await req('/register', {
      method: 'POST',
      body: { nama: 'WO Kedua', username_email: wo2Email, password: wo2Pass },
    });
    const stolenSubTok = 'mock_google_stolen_sub_for_wo2_1234567890';
    MOCK_GOOGLE_TOKENS.set(stolenSubTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: `${PREFIX}sub_wo1`, // sub sudah dimiliki WO1!
      email: wo2Email,
      email_verified: true,
    });
    const rStealSub = await req('/google/link', {
      method: 'POST',
      token: rReg2.data.token,
      body: { credential: stolenSubTok, current_password: wo2Pass },
    });
    record(
      '10. Google account yang sudah terhubung ke akun lain ditolak (409)',
      rStealSub.status === 409,
      `status=${rStealSub.status}, code=${rStealSub.data.code}`
    );

    // 6. Setup Admin + MFA aktif, lalu login dengan password + MFA
    const adminEmail = `${PREFIX}admin@wedspace.test`;
    const adminPass = 'AdminSuperKuat!2026';
    const adminHash = await bcrypt.hash(adminPass, 12);
    const adminRow = await User.create({
      nama: 'Admin Linking Test',
      username_email: adminEmail,
      password: adminHash,
      role: 'admin',
      auth_provider: 'local',
      is_active: true,
      email_verified_at: new Date(),
    });

    const rAdminLoginInit = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: adminPass },
    });
    const rMfaSetup = await req('/mfa/setup', { method: 'POST', token: rAdminLoginInit.data.token });
    const adminSecret = rMfaSetup.data.secret_manual;
    await req('/mfa/confirm', {
      method: 'POST',
      token: rAdminLoginInit.data.token,
      body: { code: generateTotpToken(adminSecret, Date.now() - 30_000) },
    });

    const rAdminChallenge = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: adminPass },
    });
    const rAdminVerify = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: rAdminChallenge.data.mfa_token, code: generateTotpToken(adminSecret) },
    });
    const adminToken = rAdminVerify.data.token;
    record(
      '6. Admin login dengan password + MFA berhasil',
      rAdminChallenge.data.mfa_required === true && rAdminVerify.status === 200 && rAdminVerify.data.user?.role === 'admin',
      `mfaReq=${rAdminChallenge.data.mfa_required}, verify=${rAdminVerify.status}, role=${rAdminVerify.data.user?.role}`
    );

    // Sebelum linking, login Google dengan email Admin wajib tetap ditolak 409 ACCOUNT_LINK_REQUIRED
    const adminGoogleTok = 'mock_google_admin_valid_token_1234567890';
    MOCK_GOOGLE_TOKENS.set(adminGoogleTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: `${PREFIX}sub_admin`,
      email: adminEmail,
      email_verified: true,
      name: 'Admin Linking Test',
    });
    const rAdminTakeover = await req('/google', {
      method: 'POST',
      body: { credential: adminGoogleTok },
    });
    record(
      'Anti-takeover: Login Google email Admin sebelum linking ditolak 409 ACCOUNT_LINK_REQUIRED',
      rAdminTakeover.status === 409 && rAdminTakeover.data.code === 'ACCOUNT_LINK_REQUIRED',
      `status=${rAdminTakeover.status}, code=${rAdminTakeover.data.code}`
    );

    // 7 & 8. Admin hubungkan Google: wajib MFA + password, role tetap admin
    const rAdminLinkNoMfa = await req('/google/link', {
      method: 'POST',
      token: adminToken,
      body: { credential: adminGoogleTok, current_password: adminPass },
    });
    const rAdminLinkBadMfa = await req('/google/link', {
      method: 'POST',
      token: adminToken,
      body: { credential: adminGoogleTok, current_password: adminPass, mfa_code: '000000' },
    });
    const rAdminLinkOk = await req('/google/link', {
      method: 'POST',
      token: adminToken,
      body: {
        credential: adminGoogleTok,
        current_password: adminPass,
        mfa_code: generateTotpToken(adminSecret, Date.now() + 30_000),
      },
    });
    const adminCount = await User.count({ where: { username_email: adminEmail } });
    record(
      '7-8. Admin hubungkan Google menolak tanpa/salah MFA, berhasil dengan MFA valid, role tetap admin & tanpa duplikat',
      rAdminLinkNoMfa.status === 401 &&
        rAdminLinkBadMfa.status === 401 &&
        rAdminLinkOk.status === 200 &&
        rAdminLinkOk.data.user?.id === adminRow.id &&
        rAdminLinkOk.data.user?.role === 'admin' &&
        rAdminLinkOk.data.user?.google_linked === true &&
        adminCount === 1,
      `noMfa=${rAdminLinkNoMfa.status}, badMfa=${rAdminLinkBadMfa.status}, ok=${rAdminLinkOk.status}, role=${rAdminLinkOk.data.user?.role}, count=${adminCount}`
    );

    // 9. Login Google Admin tetap mewajibkan MFA
    const rAdminGoogleStep1 = await req('/google', {
      method: 'POST',
      body: { credential: adminGoogleTok },
    });
    const rAdminGoogleBypass = await req('/me', { token: rAdminGoogleStep1.data.mfa_token });
    // Reset last_used_step antar fase uji independen agar dapat menguji login Google MFA berikutnya tanpa menunggu 30 detik
    await User.update({ mfa_last_used_step: null }, { where: { id: adminRow.id } });
    const rAdminGoogleStep2 = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: rAdminGoogleStep1.data.mfa_token, code: generateTotpToken(adminSecret) },
    });
    const rAdminMe = await req('/me', { token: rAdminGoogleStep2.data.token });
    record(
      '9. Login Google Admin tetap mewajibkan MFA, tolak bypass challenge token, dan berhasil setelah TOTP valid',
      rAdminGoogleStep1.status === 200 &&
        rAdminGoogleStep1.data.mfa_required === true &&
        !rAdminGoogleStep1.data.token &&
        rAdminGoogleBypass.status === 401 &&
        rAdminGoogleStep2.status === 200 &&
        rAdminMe.status === 200 &&
        rAdminMe.data.user?.id === adminRow.id &&
        rAdminMe.data.user?.role === 'admin',
      `step1Mfa=${rAdminGoogleStep1.data.mfa_required}, bypass=${rAdminGoogleBypass.status}, step2=${rAdminGoogleStep2.status}, meRole=${rAdminMe.data.user?.role}`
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
    console.log(`\nGoogle Account Linking Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
