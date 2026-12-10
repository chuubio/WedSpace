/**
 * Suite Pengujian Terisolasi Sistem Autentikasi Real WedSpace
 * (Pendaftaran WO, Login, Google OAuth, Verifikasi Email, MFA TOTP Admin, Logout Revocation)
 *
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test`.
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-for-isolated-suite-only';
process.env.RATE_LIMIT_RESEND_VERIFY_MAX = '2';
// Pastikan test terisolasi tidak mengirim email sungguhan ke alamat dummy .test
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, EmailVerificationToken } = require('../models');
const { createAuthRouter } = require('../routes/auth');
const { generateTotpToken } = require('../services/totpService');
const { generateVerificationTokenData } = require('../services/emailService');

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

const TEST_PORT = 3098;
const BASE = `http://127.0.0.1:${TEST_PORT}/api/auth`;
let server;
const results = [];

function record(group, name, pass, detail) {
  results.push({ group, name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] [${group}] ${name} -> ${detail}`);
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

const PREFIX = 'auth_test_';

async function cleanup() {
  const users = await User.findAll({
    where: { username_email: { [Op.like]: `${PREFIX}%` } },
    attributes: ['id'],
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    await EmailVerificationToken.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Subscription.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const pastExp = Math.floor(Date.now() / 1000) - 3600;

  try {
    // =========================================================================
    // 1. PENDAFTARAN WO
    // =========================================================================
    const email1 = `${PREFIX}wo1@wedspace.test`;
    const rReg = await req('/register', {
      method: 'POST',
      body: { nama: 'Studio Melati', username_email: email1, password: 'PasswordKuat123!' },
    });
    const dbWo1 = await User.findOne({ where: { username_email: email1 } });
    const subWo1 = dbWo1 ? await Subscription.findOne({ where: { user_id: dbWo1.id } }) : null;
    record(
      'Register',
      'Pendaftaran WO berhasil, password ter-hash, role=wo, paket awal Free',
      rReg.status === 201 &&
        rReg.data.user?.role === 'wo' &&
        Boolean(rReg.data.token) &&
        dbWo1 &&
        dbWo1.password !== 'PasswordKuat123!' &&
        subWo1?.plan === 'free',
      `status=${rReg.status}, role=${rReg.data.user?.role}, plan=${subWo1?.plan}`
    );

    const rDup = await req('/register', {
      method: 'POST',
      body: { nama: 'Duplikat', username_email: email1.toUpperCase(), password: 'PasswordKuat123!' },
    });
    record(
      'Register',
      'Email duplikat (case-insensitive) ditolak (409)',
      rDup.status === 409,
      `status=${rDup.status}`
    );

    const rAdminAttempt = await req('/register', {
      method: 'POST',
      body: { nama: 'Hacker', username_email: `${PREFIX}hacker@wedspace.test`, password: 'PasswordKuat123!', role: 'admin' },
    });
    record(
      'Register',
      'Pendaftaran dengan role=admin ditolak (403) dan tidak membuat akun',
      rAdminAttempt.status === 403 && !(await User.findOne({ where: { username_email: `${PREFIX}hacker@wedspace.test` } })),
      `status=${rAdminAttempt.status}`
    );

    const rInvalid = await req('/register', {
      method: 'POST',
      body: { nama: 'A', username_email: 'bukan-email', password: '123' },
    });
    record('Register', 'Input pendaftaran tidak valid ditolak (400)', rInvalid.status === 400, `status=${rInvalid.status}`);

    // =========================================================================
    // 2. LOGIN EMAIL/PASSWORD, DISABLED ACCOUNT, LOGOUT REVOCATION
    // =========================================================================
    const rLoginOk = await req('/login', {
      method: 'POST',
      body: { username_email: email1, password: 'PasswordKuat123!' },
    });
    record(
      'Login',
      'Login WO berhasil meski email belum diverifikasi',
      rLoginOk.status === 200 && Boolean(rLoginOk.data.token) && rLoginOk.data.user?.email_verified === false,
      `status=${rLoginOk.status}, verified=${rLoginOk.data.user?.email_verified}`
    );

    const rWrongPass = await req('/login', {
      method: 'POST',
      body: { username_email: email1, password: 'SalahPassword!' },
    });
    record('Login', 'Password salah ditolak (401)', rWrongPass.status === 401, `status=${rWrongPass.status}`);

    // Logout mencabut token JWT di server
    const wo1Token = rLoginOk.data.token;
    const rLogout = await req('/logout', { method: 'POST', token: wo1Token });
    const rMeAfterLogout = await req('/me', { token: wo1Token });
    record(
      'Login',
      'Logout mencabut JWT lama di server (401 setelah logout)',
      rLogout.status === 200 && rMeAfterLogout.status === 401,
      `logout=${rLogout.status}, meAfter=${rMeAfterLogout.status}`
    );

    // Akses endpoint tanpa token, token invalid, dan token kedaluwarsa ditolak (401)
    const rNoToken = await req('/me');
    const rBadToken = await req('/me', { token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.invalid.sig' });
    const expiredJwt = jwt.sign(
      { id: dbWo1.id, role: 'wo', nama: dbWo1.nama, tv: Number(dbWo1.token_version || 0) },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    );
    const rExpToken = await req('/me', { token: expiredJwt });
    record(
      'Login',
      'Akses tanpa token, token tidak valid, dan token kedaluwarsa semuanya ditolak (401)',
      rNoToken.status === 401 && rBadToken.status === 401 && rExpToken.status === 401,
      `noTok=${rNoToken.status}, badTok=${rBadToken.status}, expTok=${rExpToken.status}`
    );

    // Akun nonaktif ditolak
    await dbWo1.update({ is_active: false });
    const rDisabled = await req('/login', {
      method: 'POST',
      body: { username_email: email1, password: 'PasswordKuat123!' },
    });
    await dbWo1.update({ is_active: true });
    record('Login', 'Akun nonaktif ditolak login (403)', rDisabled.status === 403, `status=${rDisabled.status}`);

    // =========================================================================
    // 3. GOOGLE OAUTH (VERIFIKASI, ANTI-TAKEOVER, ACCOUNT LINKING)
    // =========================================================================
    const validGoogleTok = 'mock_google_valid_token_1234567890';
    MOCK_GOOGLE_TOKENS.set(validGoogleTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: 'google_sub_e2e_001',
      email: `${PREFIX}google_wo@gmail.com`,
      email_verified: true,
      name: 'Google WO Studio',
    });

    const rGNew = await req('/google', { method: 'POST', body: { credential: validGoogleTok } });
    const dbGUser = await User.findOne({ where: { google_sub: 'google_sub_e2e_001' } });
    record(
      'Google',
      'Token Google valid membuat akun WO Free baru dengan google_sub & email_verified_at',
      rGNew.status === 201 &&
        rGNew.data.user?.role === 'wo' &&
        rGNew.data.user?.auth_provider === 'google' &&
        Boolean(dbGUser?.email_verified_at) &&
        dbGUser?.password === null,
      `status=${rGNew.status}, provider=${dbGUser?.auth_provider}`
    );

    // Login ulang dengan google_sub yang sama tidak membuat duplikat
    const rGAgain = await req('/google', { method: 'POST', body: { credential: validGoogleTok } });
    const countG = await User.count({ where: { google_sub: 'google_sub_e2e_001' } });
    record(
      'Google',
      'Login ulang Google dengan sub sama tidak membuat akun duplikat',
      rGAgain.status === 200 && countG === 1 && rGAgain.data.user?.id === dbGUser.id,
      `status=${rGAgain.status}, count=${countG}`
    );

    // Akun Google-only tidak bisa login dengan password kosong / sembarang
    const rGPassLogin = await req('/login', {
      method: 'POST',
      body: { username_email: `${PREFIX}google_wo@gmail.com`, password: 'any-password' },
    });
    record('Google', 'Akun Google-only ditolak pada login password (401)', rGPassLogin.status === 401, `status=${rGPassLogin.status}`);

    // Token palsu, wrong aud, expired, wrong iss -> semua ditolak 401
    const badAudTok = 'mock_google_bad_aud_1234567890';
    MOCK_GOOGLE_TOKENS.set(badAudTok, {
      aud: 'other-app.apps.googleusercontent.com',
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: 'sub_bad_aud',
      email: `${PREFIX}badaud@gmail.com`,
      email_verified: true,
    });
    const expTok = 'mock_google_expired_1234567890';
    MOCK_GOOGLE_TOKENS.set(expTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: pastExp,
      sub: 'sub_exp',
      email: `${PREFIX}exp@gmail.com`,
      email_verified: true,
    });
    const badIssTok = 'mock_google_bad_iss_1234567890';
    MOCK_GOOGLE_TOKENS.set(badIssTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://evil.example.com',
      exp: futureExp,
      sub: 'sub_iss',
      email: `${PREFIX}iss@gmail.com`,
      email_verified: true,
    });

    const rFake = await req('/google', { method: 'POST', body: { credential: 'fake_invalid_token_00000000000' } });
    const rCancelled = await req('/google', { method: 'POST', body: { credential: '' } });
    const rBadAud = await req('/google', { method: 'POST', body: { credential: badAudTok } });
    const rExp = await req('/google', { method: 'POST', body: { credential: expTok } });
    const rBadIss = await req('/google', { method: 'POST', body: { credential: badIssTok } });
    record(
      'Google',
      'Token palsu, kosong/batal (400), wrong aud, expired, dan wrong iss semuanya ditolak',
      rFake.status === 401 && rCancelled.status === 400 && rBadAud.status === 401 && rExp.status === 401 && rBadIss.status === 401,
      `fake=${rFake.status}, cancel=${rCancelled.status}, aud=${rBadAud.status}, exp=${rExp.status}, iss=${rBadIss.status}`
    );

    // Anti account takeover: Google dengan email akun lama -> 409 ACCOUNT_LINK_REQUIRED
    const sameEmailGoogleTok = 'mock_google_same_email_1234567890';
    MOCK_GOOGLE_TOKENS.set(sameEmailGoogleTok, {
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: futureExp,
      sub: 'google_sub_for_wo1',
      email: email1,
      email_verified: true,
      name: 'Studio Melati',
    });
    const rTakeover = await req('/google', { method: 'POST', body: { credential: sameEmailGoogleTok } });
    record(
      'Google',
      'Email sama dengan akun lama ditolak 409 ACCOUNT_LINK_REQUIRED (cegah account takeover)',
      rTakeover.status === 409 && rTakeover.data.code === 'ACCOUNT_LINK_REQUIRED',
      `status=${rTakeover.status}, code=${rTakeover.data.code}`
    );

    // Hubungkan akun Google membutuhkan login akun lama + konfirmasi password
    const rLoginWo1Fresh = await req('/login', {
      method: 'POST',
      body: { username_email: email1, password: 'PasswordKuat123!' },
    });
    const freshWo1Tok = rLoginWo1Fresh.data.token;
    const rLinkBadPwd = await req('/google/link', {
      method: 'POST',
      token: freshWo1Tok,
      body: { credential: sameEmailGoogleTok, current_password: 'WrongPassword!' },
    });
    const rLinkOk = await req('/google/link', {
      method: 'POST',
      token: freshWo1Tok,
      body: { credential: sameEmailGoogleTok, current_password: 'PasswordKuat123!' },
    });
    record(
      'Google',
      'Hubungkan Google menolak password salah (401) & berhasil dengan password benar (auth_provider=hybrid)',
      rLinkBadPwd.status === 401 && rLinkOk.status === 200 && rLinkOk.data.user?.auth_provider === 'hybrid',
      `badPwd=${rLinkBadPwd.status}, ok=${rLinkOk.status}, provider=${rLinkOk.data.user?.auth_provider}`
    );

    // =========================================================================
    // 4. VERIFIKASI EMAIL OPSIONAL (TOKEN HASH, EXPIRED, SINGLE-USE, RATE LIMIT)
    // =========================================================================
    const email2 = `${PREFIX}wo2@wedspace.test`;
    const rReg2 = await req('/register', {
      method: 'POST',
      body: { nama: 'WO Verif', username_email: email2, password: 'PasswordKuat123!' },
    });
    const wo2Id = rReg2.data.user.id;
    const wo2Tok = rReg2.data.token;

    // Expired token ditolak
    const expVerif = generateVerificationTokenData(-1000);
    await EmailVerificationToken.create({ user_id: wo2Id, token_hash: expVerif.tokenHash, expires_at: expVerif.expiresAt });
    const rVerifExp = await req('/verify-email', { method: 'POST', body: { token: expVerif.rawToken } });

    // Valid token berhasil sekali, lalu ditolak pada penggunaan kedua
    const okVerif = generateVerificationTokenData(60000);
    await EmailVerificationToken.create({ user_id: wo2Id, token_hash: okVerif.tokenHash, expires_at: okVerif.expiresAt });
    const rVerifOk = await req('/verify-email', { method: 'POST', body: { token: okVerif.rawToken } });
    const rVerifReuse = await req('/verify-email', { method: 'POST', body: { token: okVerif.rawToken } });
    record(
      'EmailVerify',
      'Token kedaluwarsa ditolak, token valid sukses sekali, reuse ditolak',
      rVerifExp.status === 400 && rVerifOk.status === 200 && rVerifOk.data.user?.email_verified === true && rVerifReuse.status === 400,
      `exp=${rVerifExp.status}, ok=${rVerifOk.status}, reuse=${rVerifReuse.status}`
    );

    // Resend rate limit (max=2)
    const email3 = `${PREFIX}wo3@wedspace.test`;
    const rReg3 = await req('/register', {
      method: 'POST',
      body: { nama: 'WO Rate', username_email: email3, password: 'PasswordKuat123!' },
    });
    const rResend1 = await req('/resend-verification', { method: 'POST', token: rReg3.data.token });
    const rResend2 = await req('/resend-verification', { method: 'POST', token: rReg3.data.token });
    const rResend3 = await req('/resend-verification', { method: 'POST', token: rReg3.data.token });
    record(
      'EmailVerify',
      'Kirim ulang email verifikasi dibatasi rate limit (429 pada percobaan ke-3)',
      rResend1.status === 200 && rResend2.status === 200 && rResend3.status === 429,
      `statuses=${rResend1.status},${rResend2.status},${rResend3.status}`
    );

    // =========================================================================
    // 5. ADMIN MFA TOTP + RECOVERY CODES + ANTI-BYPASS
    // =========================================================================
    const rWoMfa = await req('/mfa/setup', { method: 'POST', token: wo2Tok });
    record('MFA', 'WO tidak dapat mengakses setup MFA Admin (403)', rWoMfa.status === 403, `status=${rWoMfa.status}`);

    const adminEmail = `${PREFIX}admin@wedspace.test`;
    const adminHash = await bcrypt.hash('AdminSuperKuat!2026', 10);
    await User.create({
      nama: 'Admin Uji MFA',
      username_email: adminEmail,
      password: adminHash,
      role: 'admin',
      auth_provider: 'local',
      is_active: true,
      email_verified_at: new Date(),
    });

    const rAdminLogin1 = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: 'AdminSuperKuat!2026' },
    });
    const adminTok1 = rAdminLogin1.data.token;

    const rSetup = await req('/mfa/setup', { method: 'POST', token: adminTok1 });
    const secret = rSetup.data.secret_manual;
    const hasQr = String(rSetup.data.qr_data_url || '').startsWith('data:image/png;base64,');

    const rBadConfirm = await req('/mfa/confirm', { method: 'POST', token: adminTok1, body: { code: '000000' } });
    const validTotp = generateTotpToken(secret, Date.now() - 30_000);
    const rOkConfirm = await req('/mfa/confirm', { method: 'POST', token: adminTok1, body: { code: validTotp } });
    const recoveryCodes = rOkConfirm.data.recovery_codes || [];
    record(
      'MFA',
      'Admin setup QR + secret terenkripsi, tolak TOTP salah, aktifkan MFA + 8 recovery codes',
      rSetup.status === 200 && hasQr && rBadConfirm.status === 401 && rOkConfirm.status === 200 && recoveryCodes.length === 8,
      `setup=${rSetup.status}, qr=${hasQr}, bad=${rBadConfirm.status}, ok=${rOkConfirm.status}, codes=${recoveryCodes.length}`
    );

    // Login Admin sekarang menghasilkan mfa_required: true dan token challenge TIDAK BISA akses /me!
    const rAdminMfaLogin = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: 'AdminSuperKuat!2026' },
    });
    const challengeTok = rAdminMfaLogin.data.mfa_token;
    const rBypassAttempt = await req('/me', { token: challengeTok });
    record(
      'MFA',
      'Login Admin meminta MFA & token challenge ditolak pada endpoint terlindungi (401)',
      rAdminMfaLogin.data.mfa_required === true && !rAdminMfaLogin.data.token && rBypassAttempt.status === 401,
      `mfaRequired=${rAdminMfaLogin.data.mfa_required}, bypass=${rBypassAttempt.status}`
    );

    // Verifikasi login MFA dengan TOTP valid -> dapat token Admin penuh
    const rMfaVerifyOk = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: challengeTok, code: generateTotpToken(secret) },
    });
    const rAdminMeFull = await req('/me', { token: rMfaVerifyOk.data.token });
    const serializedAuthResponses = JSON.stringify([rMfaVerifyOk.data, rAdminMeFull.data]);
    const noSecretLeak =
      !serializedAuthResponses.includes(secret) &&
      !serializedAuthResponses.includes('mfa_secret_encrypted') &&
      !serializedAuthResponses.includes('mfa_recovery_codes') &&
      !serializedAuthResponses.includes('"password"');
    record(
      'MFA',
      'Verifikasi TOTP valid menerbitkan sesi Admin penuh tanpa membocorkan secret MFA/password',
      rMfaVerifyOk.status === 200 && rAdminMeFull.status === 200 && rAdminMeFull.data.user?.role === 'admin' && noSecretLeak,
      `verify=${rMfaVerifyOk.status}, me=${rAdminMeFull.status}, noSecretLeak=${noSecretLeak}`
    );

    // Ubah password Admin dengan MFA aktif: wajib password lama + kode MFA, lalu cabut JWT lama
    const oldAdminFullTok = rMfaVerifyOk.data.token;
    const rChgPwdNoMfa = await req('/change-password', {
      method: 'POST',
      token: oldAdminFullTok,
      body: { current_password: 'AdminSuperKuat!2026', new_password: 'AdminBaruSuperKuat!2026' },
    });
    const rChgPwdOk = await req('/change-password', {
      method: 'POST',
      token: oldAdminFullTok,
      body: {
        current_password: 'AdminSuperKuat!2026',
        new_password: 'AdminBaruSuperKuat!2026',
        mfa_code: generateTotpToken(secret, Date.now() + 30_000),
      },
    });
    const rOldAdminTokRevoked = await req('/me', { token: oldAdminFullTok });
    const rNewAdminTokWorks = await req('/me', { token: rChgPwdOk.data.token });
    record(
      'MFA',
      'Ubah password Admin mewajibkan MFA, mencabut sesi lama (401), dan menerbitkan sesi baru',
      rChgPwdNoMfa.status === 401 && rChgPwdOk.status === 200 && rOldAdminTokRevoked.status === 401 && rNewAdminTokWorks.status === 200,
      `noMfa=${rChgPwdNoMfa.status}, ok=${rChgPwdOk.status}, oldRevoked=${rOldAdminTokRevoked.status}, newOk=${rNewAdminTokWorks.status}`
    );

    // Recovery code hanya bisa dipakai satu kali (login dengan password baru)
    const rChallenge2 = await req('/login', {
      method: 'POST',
      body: { username_email: adminEmail, password: 'AdminBaruSuperKuat!2026' },
    });
    const rc0 = recoveryCodes[0];
    const rRcUse1 = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: rChallenge2.data.mfa_token, code: rc0 },
    });
    const rRcUse2 = await req('/mfa/verify-login', {
      method: 'POST',
      body: { mfa_token: rChallenge2.data.mfa_token, code: rc0 },
    });
    record(
      'MFA',
      'Recovery code berhasil dipakai sekali dan ditolak pada penggunaan kedua (401)',
      rRcUse1.status === 200 && rRcUse1.data.used_recovery_code === true && rRcUse2.status === 401,
      `use1=${rRcUse1.status}, use2=${rRcUse2.status}`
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
    console.log(`\nReal Auth System Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
