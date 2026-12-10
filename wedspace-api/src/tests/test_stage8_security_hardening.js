/**
 * Suite Pengujian Keamanan Stage 8 (Path Traversal, Fail-Closed Media, Revoked Session Media,
 * Stored XSS Upload Rejection, Catalog PII Isolation, Dashboard Count Isolation, Email HTML Escaping).
 *
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test`.
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.SMTP_HOST = 'smtp.mock.test';
process.env.SMTP_PORT = '587';
process.env.SMTP_USER = 'mock@wedspace.test';
process.env.SMTP_PASS = 'mockpass12345678';

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, Decoration } = require('../models');
const { periksaAksesMedia } = require('../middleware/mediaAkses');
const authRoutes = require('../routes/auth');
const dekorasiRoutes = require('../routes/dekorasi');
const dashboardRoutes = require('../routes/dashboard');
const { sendPasswordResetEmail } = require('../services/emailService');

const app = express();
app.use(express.json());
app.get('/uploads/:tipe/:file', periksaAksesMedia);
app.use('/api/auth', authRoutes);
app.use('/api/dekorasi', dekorasiRoutes);
app.use('/api/dashboard', dashboardRoutes);

const TEST_PORT = 3094;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const PREFIX = 'sec8_test_';
const results = [];
let server;

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`);
}

async function cleanup(filesToDelete = []) {
  const users = await User.findAll({
    where: { username_email: { [Op.like]: `${PREFIX}%` } },
    attributes: ['id'],
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    await Decoration.destroy({ where: { created_by_user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
  for (const fp of filesToDelete) {
    if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
  }
}

function issueTok(user, extra = {}) {
  return jwt.sign(
    { id: user.id, role: user.role, nama: user.nama, tv: Number(user.token_version || 0), ...extra },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

async function runTests() {
  await sequelize.authenticate();
  const createdFiles = [];
  await cleanup();

  const dirGambar = path.join(__dirname, '..', '..', 'uploads', 'gambar');
  fs.mkdirSync(dirGambar, { recursive: true });

  try {
    const pwdHash = await bcrypt.hash('PasswordAman123!', 10);
    const woA = await User.create({
      nama: 'WO Sec A',
      username_email: `${PREFIX}woa@wedspace.test`,
      password: pwdHash,
      role: 'wo',
      is_active: true,
      token_version: 2,
    });
    const woB = await User.create({
      nama: 'WO Sec B',
      username_email: `${PREFIX}wob@wedspace.test`,
      password: pwdHash,
      role: 'wo',
      is_active: true,
      token_version: 0,
    });

    const tokA = issueTok(woA);
    const tokB = issueTok(woB);

    // 1. C-1: Path traversal via encoded backslash (%5c) & .. ditolak 400
    const rTrav1 = await fetch(`${BASE}/uploads/gambar/..%5c..%5cpackage.json`);
    const rTrav2 = await fetch(`${BASE}/uploads/gambar/..%2f..%2fpackage.json`);
    record(
      'C-1: Path traversal (%5c dan %2f) ditolak (400/404, tidak pernah 200)',
      rTrav1.status === 400 && (rTrav2.status === 400 || rTrav2.status === 404),
      `backslash=${rTrav1.status}, slash=${rTrav2.status}`
    );

    // 2. C-1: Fail-closed untuk file yatim (ada di disk tetapi tidak tercatat di tabel Decoration)
    const orphanName = `${PREFIX}orphan.png`;
    const orphanPath = path.join(dirGambar, orphanName);
    fs.writeFileSync(orphanPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    createdFiles.push(orphanPath);
    const rOrphan = await fetch(`${BASE}/uploads/gambar/${orphanName}`);
    record(
      'C-1: File yatim/tidak terdaftar di Decoration ditolak fail-closed (404)',
      rOrphan.status === 404,
      `status=${rOrphan.status}`
    );

    // 3. H-2: Private media menolak mfa_challenge, token_version lama (revoked), dan akun nonaktif; izinkan pemilik aktif
    const privName = `${PREFIX}private.png`;
    const privPath = path.join(dirGambar, privName);
    fs.writeFileSync(privPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    createdFiles.push(privPath);

    await Decoration.create({
      nama_dekorasi: `${PREFIX}Dekorasi Privat A`,
      kategori: 'Meja',
      harga: 500000,
      panjang: 120,
      lebar: 80,
      tinggi: 75,
      gambar: `/uploads/gambar/${privName}`,
      created_by_user_id: woA.id,
      visibility: 'private',
      is_active: true,
    });

    const staleTvTok = issueTok(woA, { tv: 1 }); // token_version DB = 2
    const mfaChallengeTok = issueTok(woA, { type: 'mfa_challenge' });
    const rRevoked = await fetch(`${BASE}/uploads/gambar/${privName}`, {
      headers: { Authorization: `Bearer ${staleTvTok}` },
    });
    const rMfaCh = await fetch(`${BASE}/uploads/gambar/${privName}`, {
      headers: { Authorization: `Bearer ${mfaChallengeTok}` },
    });
    const rOwnerOk = await fetch(`${BASE}/uploads/gambar/${privName}`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const hasNosniff = rOwnerOk.headers.get('x-content-type-options') === 'nosniff';

    await woA.update({ is_active: false });
    const rInactive = await fetch(`${BASE}/uploads/gambar/${privName}`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    await woA.update({ is_active: true });

    record(
      'H-2: Media privat tolak revoked token (403), mfa_challenge (403), akun nonaktif (403), izinkan pemilik (200 + nosniff)',
      rRevoked.status === 403 && rMfaCh.status === 403 && rInactive.status === 403 && rOwnerOk.status === 200 && hasNosniff,
      `revoked=${rRevoked.status}, mfaCh=${rMfaCh.status}, inactive=${rInactive.status}, owner=${rOwnerOk.status}, nosniff=${hasNosniff}`
    );

    // 4. H-1: Upload .html / .svg dengan MIME spoofing image/png ditolak (400)
    const fdProfile = new FormData();
    fdProfile.append('nama', 'WO Sec A');
    fdProfile.append('foto_profil', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.html');
    const rUploadHtml = await fetch(`${BASE}/api/auth/profil`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokA}` },
      body: fdProfile,
    });

    const fdDekor = new FormData();
    fdDekor.append('nama_dekorasi', 'Tes XSS');
    fdDekor.append('kategori', 'Meja');
    fdDekor.append('harga', '100000');
    fdDekor.append('panjang', '100');
    fdDekor.append('lebar', '100');
    fdDekor.append('tinggi', '100');
    fdDekor.append('gambar', new Blob(['<svg onload=alert(1)></svg>'], { type: 'image/png' }), 'xss.svg');
    const rUploadSvg = await fetch(`${BASE}/api/dekorasi`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokA}` },
      body: fdDekor,
    });
    record(
      'H-1: Upload .html dan .svg dengan MIME palsu image/png ditolak (400)',
      rUploadHtml.status === 400 && rUploadSvg.status === 400,
      `html=${rUploadHtml.status}, svg=${rUploadSvg.status}`
    );

    // 5. M-1: Katalog dekorasi publik tidak membocorkan username_email pemilik WO lain
    const pubDec = await Decoration.create({
      nama_dekorasi: `${PREFIX}Dekorasi Publik A`,
      kategori: 'Meja',
      harga: 300000,
      panjang: 100,
      lebar: 100,
      tinggi: 80,
      created_by_user_id: woA.id,
      visibility: 'public',
      is_active: true,
    });
    const rCatB = await fetch(`${BASE}/api/dekorasi/${pubDec.id}`, {
      headers: { Authorization: `Bearer ${tokB}` },
    });
    const catBodyText = await rCatB.text();
    record(
      'M-1: Katalog dekorasi publik tidak membocorkan username_email pemilik WO lain',
      rCatB.status === 200 && !catBodyText.includes(woA.username_email),
      `status=${rCatB.status}, emailLeaked=${catBodyText.includes(woA.username_email)}`
    );

    // 6. M-2: Dashboard WO B tidak menghitung dekorasi privat milik WO A
    const rDashB1 = await fetch(`${BASE}/api/dashboard`, {
      headers: { Authorization: `Bearer ${tokB}` },
    }).then((r) => r.json());
    await Decoration.create({
      nama_dekorasi: `${PREFIX}Dekorasi Privat A Extra`,
      kategori: 'Kursi',
      harga: 200000,
      panjang: 50,
      lebar: 50,
      tinggi: 90,
      created_by_user_id: woA.id,
      visibility: 'private',
      is_active: true,
    });
    const rDashB2 = await fetch(`${BASE}/api/dashboard`, {
      headers: { Authorization: `Bearer ${tokB}` },
    }).then((r) => r.json());
    record(
      'M-2: Hitung dekorasi_tersedia pada Dashboard WO B tidak menghitung dekorasi privat WO A',
      rDashB1.data?.dekorasi_tersedia === rDashB2.data?.dekorasi_tersedia,
      `before=${rDashB1.data?.dekorasi_tersedia}, after=${rDashB2.data?.dekorasi_tersedia}`
    );

    // 7. L-1: Nama pengguna di-escape pada HTML email transaksional
    let capturedHtml = '';
    await sendPasswordResetEmail(
      { to: 'test@wedspace.test', nama: '<img src=x onerror=alert(1)>', rawToken: 'b'.repeat(64) },
      {
        transporterFactory: () => ({
          sendMail: async (mail) => {
            capturedHtml = mail.html;
          },
        }),
      }
    );
    record(
      'L-1: Nama pengguna di-escape pada template HTML email (anti HTML injection)',
      capturedHtml.includes('&lt;img src=x onerror=alert(1)&gt;') && !capturedHtml.includes('<img src=x'),
      `escaped=${capturedHtml.includes('&lt;img')}`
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
    console.log(`\nStage 8 Security Hardening Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
