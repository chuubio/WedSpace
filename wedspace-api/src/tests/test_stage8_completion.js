/**
 * Suite Pengujian Stage 8 Completion (H-8 Signed Media, H-9 TOTP Replay & Concurrency,
 * M-3 AI Quota & Rate Limit, L-5 Atomic Project Limit, M-11 Validation & Upload Magic Bytes, M-12 Gemini Minimization).
 *
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test`.
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-for-stage8-completion';
process.env.RATE_LIMIT_MFA_MAX = '100';
process.env.RATE_LIMIT_LOGIN_MAX = '100';

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, Project, Design, Decoration, RecommendationUsage } = require('../models');
const { periksaAksesMedia } = require('../middleware/mediaAkses');
const { createAuthRouter } = require('../routes/auth');
const proyekRoutes = require('../routes/proyek');
const rancanganRoutes = require('../routes/rancangan');
const { generateTotpToken } = require('../services/totpService');
const { buildSignedMediaUrl } = require('../services/mediaTokenService');
const { zStrictBoolean, escapeSqlLike, validateUploadedFileContent } = require('../utils/validation');
const { sanitizeProyekForGemini } = require('../services/gemini');

const app = express();
app.use(express.json());
app.get('/uploads/:tipe/:file', periksaAksesMedia);
app.use('/api/auth', createAuthRouter());
app.use('/api/proyek', proyekRoutes);
app.use('/api/rancangan', rancanganRoutes);

const TEST_PORT = 3093;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const PREFIX = 's8comp_test_';
const results = [];
let server;

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`);
}

function issueTok(user, extra = {}) {
  return jwt.sign(
    { id: user.id, role: user.role, nama: user.nama, tv: Number(user.token_version || 0), ...extra },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

async function cleanup(files = []) {
  await Decoration.destroy({ where: { nama_dekorasi: { [Op.like]: `${PREFIX}%` } } });
  const users = await User.findAll({
    where: { username_email: { [Op.like]: `${PREFIX}%` } },
    attributes: ['id'],
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    await RecommendationUsage.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Project.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Decoration.destroy({ where: { created_by_user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
  for (const fp of files) {
    if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
  }
}

async function runTests() {
  await sequelize.authenticate();
  const createdFiles = [];
  await cleanup();

  const dirGambar = path.join(__dirname, '..', '..', 'uploads', 'gambar');
  const dirModel = path.join(__dirname, '..', '..', 'uploads', 'model');
  fs.mkdirSync(dirGambar, { recursive: true });
  fs.mkdirSync(dirModel, { recursive: true });

  try {
    const pwdHash = await bcrypt.hash('PasswordAman123!', 10);
    const wo = await User.create({
      nama: 'WO Stage8 Comp',
      username_email: `${PREFIX}wo@wedspace.test`,
      password: pwdHash,
      role: 'wo',
      is_active: true,
      token_version: 1,
    });
    const tokWo = issueTok(wo);

    // =========================================================================
    // H-8: SIGNED PRIVATE MEDIA (?mt=), REJECT ?token=, RESOURCE SCOPE & REVOCATION
    // =========================================================================
    const img1 = `${PREFIX}priv1.png`;
    const img2 = `${PREFIX}priv2.png`;
    const pubImg = `${PREFIX}pub1.png`;
    const glb1 = `${PREFIX}priv1.glb`;
    const gltf1 = `${PREFIX}priv1.gltf`;
    const img1Path = path.join(dirGambar, img1);
    const img2Path = path.join(dirGambar, img2);
    const pubImgPath = path.join(dirGambar, pubImg);
    const glb1Path = path.join(dirModel, glb1);
    const gltf1Path = path.join(dirModel, gltf1);
    fs.writeFileSync(img1Path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(img2Path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(pubImgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(glb1Path, Buffer.from('glTF\x02\x00\x00\x00\x0c\x00\x00\x00'));
    fs.writeFileSync(gltf1Path, JSON.stringify({ asset: { version: '2.0' } }));
    createdFiles.push(img1Path, img2Path, pubImgPath, glb1Path, gltf1Path);

    await Decoration.create({
      nama_dekorasi: `${PREFIX}DecPub`,
      kategori: 'Meja',
      harga: 100000,
      panjang: 100,
      lebar: 100,
      tinggi: 80,
      gambar: `/uploads/gambar/${pubImg}`,
      created_by_user_id: null,
      visibility: 'public',
    });
    await Decoration.create({
      nama_dekorasi: `${PREFIX}Dec1`,
      kategori: 'Meja',
      harga: 100000,
      panjang: 100,
      lebar: 100,
      tinggi: 80,
      gambar: `/uploads/gambar/${img1}`,
      model_3d: `/uploads/model/${glb1}`,
      created_by_user_id: wo.id,
      visibility: 'private',
    });
    await Decoration.create({
      nama_dekorasi: `${PREFIX}Dec2`,
      kategori: 'Meja',
      harga: 100000,
      panjang: 100,
      lebar: 100,
      tinggi: 80,
      gambar: `/uploads/gambar/${img2}`,
      model_3d: `/uploads/model/${gltf1}`,
      created_by_user_id: wo.id,
      visibility: 'private',
    });

    const woOther = await User.create({
      nama: 'WO Other Media',
      username_email: `${PREFIX}wo_other@wedspace.test`,
      password: pwdHash,
      role: 'wo',
      is_active: true,
      token_version: 0,
    });
    const tokWoOther = issueTok(woOther);

    const signedImg1 = buildSignedMediaUrl(`/uploads/gambar/${img1}`, wo);
    const signedGlb1 = buildSignedMediaUrl(`/uploads/model/${glb1}`, wo);
    const signedGltf1 = buildSignedMediaUrl(`/uploads/model/${gltf1}`, wo);
    const mtOnly = new URL(`http://x${signedImg1}`).searchParams.get('mt');
    const expiredMt = jwt.sign(
      { type: 'media_access', id: wo.id, res: `/uploads/gambar/${img1}`, tv: 1 },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    );
    const tamperedMt = `${mtOnly.slice(0, -4)}AAAA`;

    const rPubOk = await fetch(`${BASE}/uploads/gambar/${pubImg}`);
    const rQuerySessionJwt = await fetch(`${BASE}/uploads/gambar/${img1}?token=${encodeURIComponent(tokWo)}`);
    const rSignedImgOk = await fetch(`${BASE}${signedImg1}`);
    const rSignedGlbOk = await fetch(`${BASE}${signedGlb1}`);
    const rSignedGltfOk = await fetch(`${BASE}${signedGltf1}`);
    const rOtherWoDenied = await fetch(`${BASE}/uploads/gambar/${img1}`, {
      headers: { Authorization: `Bearer ${tokWoOther}` },
    });
    const rExpiredMt = await fetch(`${BASE}/uploads/gambar/${img1}?mt=${encodeURIComponent(expiredMt)}`);
    const rTamperedMt = await fetch(`${BASE}/uploads/gambar/${img1}?mt=${encodeURIComponent(tamperedMt)}`);
    const rCrossFile = await fetch(`${BASE}/uploads/gambar/${img2}?mt=${encodeURIComponent(mtOnly)}`);
    const rMediaTokOnApi = await fetch(`${BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${mtOnly}` },
    });
    const hasPrivateNoStore = String(rSignedImgOk.headers.get('cache-control') || '').includes('no-store');

    // Revoke session & deactivated account -> signed media token langsung ditolak 403!
    await wo.update({ token_version: 2 });
    const rRevokedMt = await fetch(`${BASE}${signedImg1}`);
    await wo.update({ token_version: 1, is_active: false });
    const rDeactivatedMt = await fetch(`${BASE}${signedImg1}`);
    await wo.update({ is_active: true });

    record(
      'H-8: Media publik (200), privat gambar/GLB/glTF via ?mt= (200 + no-store), tolak ?token=/expired/tampered/cross-file/other-WO/revoked/deactivated (403) & tolak ?mt= di API (401)',
      rPubOk.status === 200 &&
        rQuerySessionJwt.status === 403 &&
        rSignedImgOk.status === 200 &&
        hasPrivateNoStore &&
        rSignedGlbOk.status === 200 &&
        rSignedGltfOk.status === 200 &&
        rOtherWoDenied.status === 403 &&
        rExpiredMt.status === 403 &&
        rTamperedMt.status === 403 &&
        rCrossFile.status === 403 &&
        rMediaTokOnApi.status === 401 &&
        rRevokedMt.status === 403 &&
        rDeactivatedMt.status === 403,
      `pub=${rPubOk.status}, qJwt=${rQuerySessionJwt.status}, img=${rSignedImgOk.status}, glb=${rSignedGlbOk.status}, gltf=${rSignedGltfOk.status}, other=${rOtherWoDenied.status}, exp=${rExpiredMt.status}, tamp=${rTamperedMt.status}, cross=${rCrossFile.status}, api=${rMediaTokOnApi.status}, rev=${rRevokedMt.status}, deact=${rDeactivatedMt.status}`
    );

    // =========================================================================
    // H-9: TOTP REPLAY PROTECTION & CONCURRENT ATOMIC CONSUMPTION
    // =========================================================================
    const adminEmail = `${PREFIX}admin@wedspace.test`;
    const adminPass = 'AdminSuperKuat!2026';
    const admin = await User.create({
      nama: 'Admin TOTP Replay',
      username_email: adminEmail,
      password: await bcrypt.hash(adminPass, 12),
      role: 'admin',
      auth_provider: 'local',
      is_active: true,
      email_verified_at: new Date(),
    });
    const rAdmLogin = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username_email: adminEmail, password: adminPass }),
    }).then((r) => r.json());

    const rSetup = await fetch(`${BASE}/api/auth/mfa/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${rAdmLogin.token}` },
    }).then((r) => r.json());
    const secret = rSetup.secret_manual;

    const now = Date.now();
    const codePrev = generateTotpToken(secret, now - 30_000);
    const codeCurr = generateTotpToken(secret, now);
    const codeNext = generateTotpToken(secret, now + 30_000);

    // Confirm menggunakan step - 1
    const rConfirm = await fetch(`${BASE}/api/auth/mfa/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rAdmLogin.token}` },
      body: JSON.stringify({ code: codePrev }),
    });
    const confirmData = await rConfirm.json();
    const recoveryCode0 = confirmData.recovery_codes?.[0];

    // Minta challenge login
    const rChal = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username_email: adminEmail, password: adminPass }),
    }).then((r) => r.json());

    // Replay codePrev -> DITOLAK 401 TOTP_REPLAYED
    const rReplayPrev = await fetch(`${BASE}/api/auth/mfa/verify-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mfa_token: rChal.mfa_token, code: codePrev }),
    });
    const replayPrevBody = await rReplayPrev.json();

    // 5 request paralel dengan codeCurr yang sama -> TEPAT 1 berhasil (200), 4 ditolak (401)!
    const concurrentRes = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${BASE}/api/auth/mfa/verify-login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mfa_token: rChal.mfa_token, code: codeCurr }),
        }).then((r) => r.status)
      )
    );
    const okCount = concurrentRes.filter((s) => s === 200).length;
    const failCount = concurrentRes.filter((s) => s === 401).length;

    // Step berikutnya (codeNext) berhasil (200)
    const rNextStep = await fetch(`${BASE}/api/auth/mfa/verify-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mfa_token: rChal.mfa_token, code: codeNext }),
    });

    // Recovery code tetap bekerja sekali dan tidak terpengaruh mfa_last_used_step
    const rRc1 = await fetch(`${BASE}/api/auth/mfa/verify-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mfa_token: rChal.mfa_token, code: recoveryCode0 }),
    });
    const rRc2 = await fetch(`${BASE}/api/auth/mfa/verify-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mfa_token: rChal.mfa_token, code: recoveryCode0 }),
    });

    record(
      'H-9: TOTP replay ditolak (401), 5 request paralel hanya 1 yg lulus, step baru lulus (200), recovery code tetap sekali pakai',
      rConfirm.status === 200 &&
        rReplayPrev.status === 401 &&
        replayPrevBody.code === 'TOTP_REPLAYED' &&
        okCount === 1 &&
        failCount === 4 &&
        rNextStep.status === 200 &&
        rRc1.status === 200 &&
        rRc2.status === 401,
      `replay=${rReplayPrev.status}/${replayPrevBody.code}, concurrent=${okCount}ok/${failCount}fail, next=${rNextStep.status}, rc=${rRc1.status}/${rRc2.status}`
    );

    // =========================================================================
    // M-3 & L-5: ATOMIC PROJECT LIMIT & AI ASSET QUOTA + PROMPT LENGTH CAP
    // =========================================================================
    const concurrentProj = await Promise.all(
      Array.from({ length: 4 }, (_, idx) =>
        fetch(`${BASE}/api/proyek`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
          body: JSON.stringify({
            nama_proyek: `${PREFIX}Proyek ${idx}`,
            nama_venue: 'Ballroom',
            panjang_venue: 15,
            lebar_venue: 12,
          }),
        }).then((r) => r.status)
      )
    );
    const projCreated = concurrentProj.filter((s) => s === 201).length;
    const projRejected = concurrentProj.filter((s) => s === 403).length;
    record(
      'L-5: 4 request paralel POST /api/proyek untuk WO Free dibatasi atomik (tepat 2 sukses, 2 ditolak 403)',
      projCreated === 2 && projRejected === 2,
      `created=${projCreated}, rejected=${projRejected}`
    );

    const woProj = await Project.findOne({ where: { user_id: wo.id } });
    const woDesign = await Design.findOne({ where: { project_id: woProj.id } });

    // Prompt > 500 karakter ditolak 400
    const rLongPrompt = await fetch(`${BASE}/api/rancangan/${woDesign.id}/ai-asset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
      body: JSON.stringify({ prompt: 'A'.repeat(505) }),
    });

    // Isi 3 pemakaian AI mingguan (batas Free = 3) -> request langsung ke ai-asset wajib ditolak 403!
    for (let i = 0; i < 3; i++) {
      await RecommendationUsage.create({
        user_id: wo.id,
        project_id: woProj.id,
        plan: 'free',
        dipakai_pada: new Date(),
      });
    }
    const rQuotaExceeded = await fetch(`${BASE}/api/rancangan/${woDesign.id}/ai-asset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
      body: JSON.stringify({ prompt: 'Tambahkan kursi tamu 10 buah' }),
    });
    record(
      'M-3: POST /api/rancangan/:id/ai-asset menolak prompt > 500 char (400) & menegakkan kuota Free (403)',
      rLongPrompt.status === 400 && rQuotaExceeded.status === 403,
      `longPrompt=${rLongPrompt.status}, quotaExceeded=${rQuotaExceeded.status}`
    );

    // =========================================================================
    // M-11 & UPLOAD MAGIC BYTES & M-12 GEMINI DATA MINIMIZATION
    // =========================================================================
    const bFalse = zStrictBoolean().safeParse('false');
    const bTrue = zStrictBoolean().safeParse('true');
    const bBad = zStrictBoolean().safeParse('bukan-boolean');
    const escaped = escapeSqlLike('100%_test\\x');

    const fakePng = path.join(dirGambar, `${PREFIX}fake.png`);
    const badGltf = path.join(dirModel, `${PREFIX}bad.gltf`);
    fs.writeFileSync(fakePng, 'NOT A PNG FILE');
    fs.writeFileSync(badGltf, JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://evil.example/x.bin' }] }));
    createdFiles.push(fakePng, badGltf);

    const chkFakePng = validateUploadedFileContent(fakePng, 'image');
    const chkGoodPng = validateUploadedFileContent(img1Path, 'image');
    const chkGoodGlb = validateUploadedFileContent(glb1Path, 'model_3d');
    const chkBadGltf = validateUploadedFileContent(badGltf, 'model_3d');

    record(
      'M-11 & Upload: zStrictBoolean("false")===false, escapeSqlLike, magic bytes PNG/GLB & blokir URI eksternal glTF',
      bFalse.success &&
        bFalse.data === false &&
        bTrue.success &&
        bTrue.data === true &&
        !bBad.success &&
        escaped === '100\\%\\_test\\\\x' &&
        !chkFakePng.ok &&
        chkGoodPng.ok &&
        chkGoodGlb.ok &&
        !chkBadGltf.ok,
      `false=${bFalse.data}, badBool=${!bBad.success}, fakePng=${!chkFakePng.ok}, goodPng=${chkGoodPng.ok}, goodGlb=${chkGoodGlb.ok}, badGltf=${!chkBadGltf.ok}`
    );

    const minProyek = sanitizeProyekForGemini({
      id: 99,
      user_id: 7,
      nama_proyek: 'Pernikahan Rina & Dimas',
      nama_venue: 'Hotel Grand',
      panjang_venue: 20,
      lebar_venue: 15,
      jumlah_tamu: 250,
      tema: 'Rustic',
      anggaran: 40000000,
    });
    record(
      'M-12: sanitizeProyekForGemini menghapus nama_proyek/user_id/id & hanya kirim parameter teknis venue',
      !('nama_proyek' in minProyek) &&
        !('user_id' in minProyek) &&
        !('id' in minProyek) &&
        minProyek.panjang_venue === 20 &&
        minProyek.lebar_venue === 15,
      `keys=${Object.keys(minProyek).join(',')}`
    );
  } finally {
    await cleanup(createdFiles);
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
    console.log(`\nStage 8 Completion Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
