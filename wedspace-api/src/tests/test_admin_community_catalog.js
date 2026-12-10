/**
 * Isolated Integration Tests for Admin Adding Decorations to Community Catalog.
 * Covers all 9 requirements in Section 7 using isolated `wedspace_ai_validation_test` DB.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { requireAiValidationEnvironment } = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment('test_admin_community_catalog');

const { sequelize, User, Decoration, Project, Design, DesignItem } = require('../models');
const dekorasiRoutes = require('../routes/dekorasi');
const rancanganRoutes = require('../routes/rancangan');
const { bisaMenggunakanDekorasi, filterKatalogAkses } = require('../services/dekorasiAuth');
const { ambilKatalogUntukGemini } = require('../services/gemini');
const { filterCatalogCandidates } = require('../services/aiCatalogFilter');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    failed += 1;
  }
}

function makeToken(user) {
  return jwt.sign(
    { id: user.id, email: user.username_email, role: user.role, nama: user.nama, tv: user.token_version || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

async function reqJson(baseUrl, method, urlPath, { token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

async function run() {
  await sequelize.authenticate();

  const app = express();
  app.use(express.json());
  app.use('/api/dekorasi', dekorasiRoutes);
  app.use('/api/rancangan', rancanganRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const admin = await User.create({
    nama: 'Admin Test',
    username_email: `admin_cc_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'admin',
    email_verified: true,
    is_active: true,
  });
  const woA = await User.create({
    nama: 'WO Test A',
    username_email: `wo_a_cc_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'wo',
    email_verified: true,
    is_active: true,
  });
  const woB = await User.create({
    nama: 'WO Test B',
    username_email: `wo_b_cc_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'wo',
    email_verified: true,
    is_active: true,
  });

  const tokenAdmin = makeToken(admin);
  const tokenWoA = makeToken(woA);
  const tokenWoB = makeToken(woB);
  const createdIds = [];
  const uploadedFiles = [];
  let testProject = null;
  let testDesign = null;

  try {
    let adminDekId = null;
    let adminUploadDekId = null;

    await test('1 & 6. Admin creates a community decoration (created_by_user_id=null, visibility=public, ignores private spoof)', async () => {
      const res = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenAdmin,
        body: {
          nama_dekorasi: `Pelaminan Platform ${suffix}`,
          kategori: 'Pelaminan',
          harga: 3500000,
          panjang: 600,
          lebar: 250,
          tinggi: 320,
          deskripsi: 'Pelaminan resmi WedSpace untuk seluruh WO.',
          visibility: 'private', // Must be ignored for Admin
          created_by_user_id: admin.id, // Must be ignored -> null
          is_active: false, // Must be ignored -> true
        },
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.data.created_by_user_id, null);
      assert.equal(res.body.data.visibility, 'public');
      assert.equal(res.body.data.is_active, true);
      assert.equal(res.body.data.kontributor, 'WedSpace');
      adminDekId = res.body.data.id;
      createdIds.push(adminDekId);

      // Duplicate immediate submission is rejected (409)
      const dup = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenAdmin,
        body: {
          nama_dekorasi: `Pelaminan Platform ${suffix}`,
          kategori: 'Pelaminan',
          harga: 3500000,
          panjang: 600,
          lebar: 250,
          tinggi: 320,
        },
      });
      assert.equal(dup.status, 409);
    });

    await test('1b. Admin uploads valid PNG image and GLB 3D model to Community Catalog', async () => {
      const validPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
      const validGlbHeader = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00]);

      const fd = new FormData();
      fd.append('nama_dekorasi', `Arch Bunga 3D ${suffix}`);
      fd.append('kategori', 'Bunga');
      fd.append('harga', '1250000');
      fd.append('panjang', '250');
      fd.append('lebar', '120');
      fd.append('tinggi', '260');
      fd.append('deskripsi', 'Gapura bunga resmi dengan model 3D.');
      fd.append('gambar', new Blob([validPngHeader], { type: 'image/png' }), 'arch.png');
      fd.append('model_3d', new Blob([validGlbHeader], { type: 'model/gltf-binary' }), 'arch.glb');

      const uploadRes = await fetch(`${baseUrl}/api/dekorasi`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAdmin}` },
        body: fd,
      });
      const uploadJson = await uploadRes.json();
      assert.equal(uploadRes.status, 201);
      assert.equal(uploadJson.data.created_by_user_id, null);
      assert.equal(uploadJson.data.visibility, 'public');
      assert.equal(uploadJson.data.model_3d_source, 'upload');
      assert.ok(String(uploadJson.data.gambar || '').startsWith('/uploads/gambar/'));
      assert.ok(String(uploadJson.data.model_3d || '').startsWith('/uploads/model/'));
      adminUploadDekId = uploadJson.data.id;
      createdIds.push(adminUploadDekId);
      uploadedFiles.push(uploadJson.data.gambar, uploadJson.data.model_3d);
    });

    await test('2, 3 & 9. Admin decoration appears in Community Catalog, is usable by all WOs in designs, and eligible for AI recommendations', async () => {
      const commWoA = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=community', { token: tokenWoA });
      assert.equal(commWoA.status, 200);
      assert.ok(commWoA.body.data.some((d) => Number(d.id) === Number(adminDekId)));
      assert.ok(commWoA.body.data.some((d) => Number(d.id) === Number(adminUploadDekId)));

      const commWoB = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=community', { token: tokenWoB });
      assert.ok(commWoB.body.data.some((d) => Number(d.id) === Number(adminDekId)));

      // Does not leak into WO A's My Catalog
      const mineWoA = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=mine', { token: tokenWoA });
      assert.ok(!mineWoA.body.data.some((d) => Number(d.id) === Number(adminDekId)));

      // WO can retrieve & use it in a design (Workspace 2D/3D persistence)
      const detail = await reqJson(baseUrl, 'GET', `/api/dekorasi/${adminDekId}`, { token: tokenWoA });
      assert.equal(detail.status, 200);
      const record = await Decoration.findByPk(adminDekId);
      assert.equal(bisaMenggunakanDekorasi(woA, record), true);
      assert.equal(bisaMenggunakanDekorasi(woB, record), true);

      testProject = await Project.create({
        user_id: woA.id,
        nama_proyek: `Proyek Admin Dek ${suffix}`,
        nama_venue: 'Ballroom Uji',
        panjang_venue: 20,
        lebar_venue: 15,
        tema: 'Floral Modern',
      });
      testDesign = await Design.create({
        project_id: testProject.id,
        nama_rancangan: 'Rancangan Uji',
      });
      const saveDesignRes = await reqJson(baseUrl, 'PUT', `/api/rancangan/${testDesign.id}`, {
        token: tokenWoA,
        body: {
          item: [
            { decoration_id: adminDekId, posisi_x: 200, posisi_y: 200, rotasi: 0, jumlah: 1 },
            { decoration_id: adminUploadDekId, posisi_x: 900, posisi_y: 300, rotasi: 0, jumlah: 1 },
          ],
        },
      });
      assert.equal(saveDesignRes.status, 200);
      assert.equal((saveDesignRes.body.data?.DesignItems || []).length, 2);

      // Eligible under AI recommendation catalog access filter & Gemini catalog builder
      const aiEligible = await Decoration.findAll({
        where: { [require('sequelize').Op.and]: [...filterKatalogAkses(woA), { is_active: true }] },
      });
      assert.ok(aiEligible.some((d) => Number(d.id) === Number(adminDekId)));

      const geminiKatalog = await ambilKatalogUntukGemini(woA.id);
      const itemGemini = geminiKatalog.find((d) => Number(d.id) === Number(adminDekId));
      assert.ok(itemGemini);
      assert.equal(itemGemini.sumber_katalog, 'platform');
      const filtered = filterCatalogCandidates({ katalog: geminiKatalog, prompt: 'pelaminan floral', proyek: testProject });
      assert.ok(filtered.candidates.some((d) => Number(d.id) === Number(adminDekId)));
    });

    await test('4, 5 & 8. WO cannot forge platform-owned/public decoration; WO private decorations stay strictly isolated', async () => {
      const res = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenWoA,
        body: {
          nama_dekorasi: `Kursi Privat Forgery ${suffix}`,
          kategori: 'Kursi',
          harga: 25000,
          panjang: 50,
          lebar: 50,
          tinggi: 90,
          created_by_user_id: null, // Attempt to forge platform ownership
          visibility: 'public',     // Attempt to force public
        },
      });
      assert.equal(res.status, 201);
      assert.equal(Number(res.body.data.created_by_user_id), Number(woA.id));
      assert.equal(res.body.data.visibility, 'private');
      const woDekId = res.body.data.id;
      createdIds.push(woDekId);

      // Must NOT appear in Community Catalog for Admin or WO B, even if ?visibility=private is queried by Admin
      const commB = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=community', { token: tokenWoB });
      assert.ok(!commB.body.data.some((d) => Number(d.id) === Number(woDekId)));
      const adminList = await reqJson(baseUrl, 'GET', '/api/dekorasi', { token: tokenAdmin });
      assert.ok(!adminList.body.data.some((d) => Number(d.id) === Number(woDekId)));
      const adminPrivateQuery = await reqJson(baseUrl, 'GET', '/api/dekorasi?visibility=private', { token: tokenAdmin });
      assert.equal(adminPrivateQuery.status, 200);
      assert.equal(adminPrivateQuery.body.data.length, 0);

      // Private WO A decoration must NOT appear in WO B's Gemini AI catalog
      const geminiWoB = await ambilKatalogUntukGemini(woB.id);
      assert.ok(!geminiWoB.some((d) => Number(d.id) === Number(woDekId)));

      // Admin still cannot edit/delete WO's decoration (403)
      const adminEdit = await reqJson(baseUrl, 'PUT', `/api/dekorasi/${woDekId}`, {
        token: tokenAdmin,
        body: { nama_dekorasi: 'Hacked' },
      });
      assert.equal(adminEdit.status, 403);
      const adminDel = await reqJson(baseUrl, 'DELETE', `/api/dekorasi/${woDekId}`, { token: tokenAdmin });
      assert.equal(adminDel.status, 403);
    });

    await test('7. Invalid decoration data, spoofed magic bytes, and unsupported file uploads are rejected (400)', async () => {
      const badData = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenAdmin,
        body: { nama_dekorasi: '', kategori: 'Kursi', harga: -100, panjang: 0, lebar: 50, tinggi: 50 },
      });
      assert.equal(badData.status, 400);

      const whitespaceData = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenAdmin,
        body: { nama_dekorasi: '   ', kategori: 'Kursi', harga: 10000, panjang: 50, lebar: 50, tinggi: 50 },
      });
      assert.equal(whitespaceData.status, 400);

      const invalidLibraryRef = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenAdmin,
        body: { nama_dekorasi: `Lib Invalid ${suffix}`, kategori: 'Kursi', harga: 10000, panjang: 50, lebar: 50, tinggi: 50, library_model_id: 9999999 },
      });
      assert.equal(invalidLibraryRef.status, 400);

      // Unsupported file extension upload via multipart FormData
      const fd = new FormData();
      fd.append('nama_dekorasi', 'Bad Upload');
      fd.append('kategori', 'Kursi');
      fd.append('harga', '10000');
      fd.append('panjang', '50');
      fd.append('lebar', '50');
      fd.append('tinggi', '90');
      fd.append('gambar', new Blob(['not an image'], { type: 'application/octet-stream' }), 'malware.exe');

      const badUploadRes = await fetch(`${baseUrl}/api/dekorasi`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAdmin}` },
        body: fd,
      });
      assert.equal(badUploadRes.status, 400);

      // Spoofed PNG magic bytes
      const fdSpoof = new FormData();
      fdSpoof.append('nama_dekorasi', 'Spoof PNG');
      fdSpoof.append('kategori', 'Kursi');
      fdSpoof.append('harga', '10000');
      fdSpoof.append('panjang', '50');
      fdSpoof.append('lebar', '50');
      fdSpoof.append('tinggi', '90');
      fdSpoof.append('gambar', new Blob(['<html>not png</html>'], { type: 'image/png' }), 'fake.png');
      const spoofRes = await fetch(`${baseUrl}/api/dekorasi`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAdmin}` },
        body: fdSpoof,
      });
      assert.equal(spoofRes.status, 400);
    });
  } finally {
    if (testDesign) {
      await DesignItem.destroy({ where: { design_id: testDesign.id } });
      await Design.destroy({ where: { id: testDesign.id } });
    }
    if (testProject) {
      await Project.destroy({ where: { id: testProject.id } });
    }
    if (createdIds.length > 0) {
      await Decoration.destroy({ where: { id: createdIds } });
    }
    for (const rel of uploadedFiles) {
      const target = path.resolve(__dirname, '..', '..', String(rel).replace(/^\/+/, ''));
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
    await User.destroy({ where: { id: [admin.id, woA.id, woB.id] } });
    server.close();
    await sequelize.close();
  }

  console.log(`\n========================================`);
  console.log(`ADMIN COMMUNITY CATALOG TESTS: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
