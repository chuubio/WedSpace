/**
 * Integration Test Suite — Persistent Decoration Recommendations & Workspace AI Retirement
 *
 * Strictly isolated to `wedspace_ai_validation_test` via `requireAiValidationEnvironment()`.
 * Zero paid Gemini API calls (mocks `geminiService.buatRekomendasiDekorasi`).
 *
 * Covers Section 11 Tests A–I:
 *  - Test A: Retired Workspace AI endpoints return 404
 *  - Test B & C: Recommendation generation, persistence, history reload, project ownership
 *  - Test D & E: Partial & full application from Workspace 2D & 3D
 *  - Test F: Shared DesignItem bidirectional sync (2D GET /rancangan/:id <-> 3D GET /scene3d)
 *  - Test G: Backend duplicate protection + intentional allow_duplicate + unrelated items preserved
 *  - Test H: Catalog authorization (platform, community, own private, other WO private blocked)
 *  - Test I: Quota charged only once for generation, 0 for history/apply
 */
const {
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
  assertMigration013Present,
} = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment();

const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const express = require('express');
const cors = require('cors');
const {
  sequelize,
  User,
  Project,
  Design,
  Decoration,
  DesignItem,
  Subscription,
  RecommendationUsage,
} = require('../models');
const geminiService = require('../services/gemini');
const rancanganRoutes = require('../routes/rancangan');
const rekomendasiRoutes = require('../routes/rekomendasi');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);
app.use('/api/rekomendasi', rekomendasiRoutes);

const TEST_PORT = 3094;
const BASE = `http://127.0.0.1:${TEST_PORT}/api`;

let server;
let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    failed += 1;
  }
}

async function reqJson(urlPath, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json };
}

async function run() {
  await assertAiValidationDbActive(sequelize);
  await assertMigration013Present(sequelize);

  const hash = await bcrypt.hash('TestPass123!', 10);
  const stamp = Date.now();
  const woA = await User.create({ nama: 'WO Rec A', username_email: `wo_rec_a_${stamp}@test.local`, password: hash, role: 'wo', email_verified: true });
  const woB = await User.create({ nama: 'WO Rec B', username_email: `wo_rec_b_${stamp}@test.local`, password: hash, role: 'wo', email_verified: true });
  await Subscription.create({ user_id: woA.id, plan: 'free', status: 'active' });
  await Subscription.create({ user_id: woB.id, plan: 'free', status: 'active' });

  const tokenA = jwt.sign({ id: woA.id, role: 'wo', username_email: woA.username_email }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const tokenB = jwt.sign({ id: woB.id, role: 'wo', username_email: woB.username_email }, process.env.JWT_SECRET, { expiresIn: '1h' });

  const projectA = await Project.create({
    user_id: woA.id,
    nama_proyek: 'Proyek Persistent Rec Test',
    nama_venue: 'Ballroom Harmoni',
    panjang_venue: 16,
    lebar_venue: 12,
    jumlah_tamu: 200,
    tema: 'Modern Ivory',
    anggaran: 50000000,
  });
  const designA = await Design.create({
    project_id: projectA.id,
    nama_rancangan: 'Rancangan Utama',
  });

  // Authorized decorations: Platform public, WO A own private (custom), WO B public (community), WO B private (unauthorized)
  const dekPlatform = await Decoration.create({
    nama_dekorasi: 'Pelaminan Ivory Platform',
    kategori: 'Pelaminan',
    panjang: 400,
    lebar: 180,
    tinggi: 280,
    harga: 8000000,
    visibility: 'public',
    is_active: true,
    created_by_user_id: null,
  });
  const dekOwnPrivate = await Decoration.create({
    nama_dekorasi: 'Karpet Merah Custom WO A',
    kategori: 'Karpet',
    panjang: 500,
    lebar: 150,
    tinggi: 3,
    harga: 0, // Price unspecified ("Belum ditetapkan")
    visibility: 'private',
    is_active: true,
    created_by_user_id: woA.id,
  });
  const dekCommunity = await Decoration.create({
    nama_dekorasi: 'Meja Tamu Komunitas',
    kategori: 'Meja',
    panjang: 150,
    lebar: 150,
    tinggi: 78,
    harga: 450000,
    visibility: 'public',
    is_active: true,
    created_by_user_id: woB.id,
  });
  const dekOtherPrivate = await Decoration.create({
    nama_dekorasi: 'Rahasia Privat WO B',
    kategori: 'Photobooth',
    panjang: 240,
    lebar: 100,
    tinggi: 230,
    harga: 3000000,
    visibility: 'private',
    is_active: true,
    created_by_user_id: woB.id,
  });

  // Pre-existing unrelated DesignItem (must remain untouched!)
  const existingItem = await DesignItem.create({
    design_id: designA.id,
    decoration_id: dekCommunity.id,
    posisi_x: 100,
    posisi_y: 100,
    rotasi: 45,
    jumlah: 2,
    harga_satuan_snapshot: 450000,
  });

  server = await new Promise((resolve) => {
    const s = app.listen(TEST_PORT, '127.0.0.1', () => resolve(s));
  });

  const origBuatRek = geminiService.buatRekomendasiDekorasi;
  let geminiCallCount = 0;
  let savedRecId = null;

  try {
    // Test A — Retired Workspace AI endpoints return 404
    await check('Test A: Retired Workspace AI endpoints (/ai-asset/preview, /apply, /ai-asset) are disabled (404)', async () => {
      const r1 = await reqJson(`/rancangan/${designA.id}/ai-asset/preview`, { method: 'POST', token: tokenA, body: { prompt: 'Tambah meja' } });
      const r2 = await reqJson(`/rancangan/${designA.id}/ai-asset/apply`, { method: 'POST', token: tokenA, body: { proposal_id: 1 } });
      const r3 = await reqJson(`/rancangan/${designA.id}/ai-asset`, { method: 'POST', token: tokenA, body: { prompt: 'Tambah meja' } });
      assert.equal(r1.status, 404);
      assert.equal(r2.status, 404);
      assert.equal(r3.status, 404);
    });

    // Test B — Generate recommendation persists to DB & consumes exactly 1 quota
    await check('Test B: POST /api/rekomendasi/:projectId generates & persists recommendation and consumes 1 quota', async () => {
      geminiService.buatRekomendasiDekorasi = async () => {
        geminiCallCount += 1;
        return {
          rekomendasi: [
            {
              decoration_id: dekPlatform.id,
              nama_dekorasi: dekPlatform.nama_dekorasi,
              kategori: dekPlatform.kategori,
              sumber_katalog: 'platform',
              harga: 8000000,
              panjang: 400,
              lebar: 180,
              tinggi: 280,
              has_2d_image: false,
              has_3d_model: false,
              alasan: 'Cocok sebagai focal point tema Modern Ivory.',
              jumlah_disarankan: 1,
            },
            {
              decoration_id: dekOwnPrivate.id,
              nama_dekorasi: dekOwnPrivate.nama_dekorasi,
              kategori: dekOwnPrivate.kategori,
              sumber_katalog: 'katalog_saya',
              harga: 0,
              panjang: 500,
              lebar: 150,
              tinggi: 3,
              has_2d_image: false,
              has_3d_model: false,
              alasan: 'Aset privat milik WO yang sesuai lorong venue.',
              jumlah_disarankan: 1,
            },
            {
              decoration_id: dekCommunity.id,
              nama_dekorasi: dekCommunity.nama_dekorasi,
              kategori: dekCommunity.kategori,
              sumber_katalog: 'komunitas',
              harga: 450000,
              panjang: 150,
              lebar: 150,
              tinggi: 78,
              has_2d_image: false,
              has_3d_model: false,
              alasan: 'Meja tamu komunitas sesuai kapasitas.',
              jumlah_disarankan: 4,
            },
          ],
          ringkasan: 'Rekomendasi paket Modern Ivory lengkap dengan pelaminan, karpet, dan meja tamu.',
        };
      };

      const res = await reqJson(`/rekomendasi/${projectA.id}`, { method: 'POST', token: tokenA, body: {} });
      assert.equal(res.status, 200);
      assert.ok(res.json.data.recommendation_id > 0);
      assert.equal(res.json.data.rekomendasi.length, 3);
      assert.equal(res.json.data.kuota.terpakai, 1);
      assert.equal(res.json.data.kuota.sisa, 2);
      assert.equal(geminiCallCount, 1);
      savedRecId = res.json.data.recommendation_id;
    });

    // Test C — Reopening saved history retrieves persisted result without Gemini or quota
    await check('Test C: GET /riwayat returns persisted recommendation without Gemini call or quota charge; other WO blocked (403)', async () => {
      const resA = await reqJson(`/rekomendasi/${projectA.id}/riwayat?design_id=${designA.id}`, { token: tokenA });
      assert.equal(resA.status, 200);
      assert.equal(resA.json.data.length, 1);
      const session = resA.json.data[0];
      assert.equal(session.id, savedRecId);
      assert.equal(session.application_status, 'belum_ditambahkan');
      assert.equal(session.applied_count, 0);
      assert.equal(session.total_items, 3);
      // Verify unspecified price flag on own private asset
      const privRec = session.rekomendasi.find((r) => r.decoration_id === dekOwnPrivate.id);
      assert.equal(privRec.harga_belum_ditentukan, true);
      assert.equal(privRec.can_add, true);

      // Other WO cannot access Project A's history
      const resB = await reqJson(`/rekomendasi/${projectA.id}/riwayat`, { token: tokenB });
      assert.equal(resB.status, 403);
      assert.equal(geminiCallCount, 1, 'History retrieval must never invoke Gemini');
    });

    // Test D — Partial apply from Workspace 2D creates shared DesignItems & updates status
    let added2DIds = [];
    await check('Test D: Partial apply (2 of 3 items) creates shared DesignItems with safe non-overlapping placement & partial status', async () => {
      const res = await reqJson(`/rekomendasi/${projectA.id}/riwayat/${savedRecId}/terapkan`, {
        method: 'POST',
        token: tokenA,
        body: {
          design_id: designA.id,
          decoration_ids: [dekPlatform.id, dekOwnPrivate.id],
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.data.already_applied, false);
      assert.equal(res.json.data.added_items.length, 2);
      assert.equal(res.json.data.session.application_status, 'ditambahkan_sebagian');
      assert.equal(res.json.data.session.applied_count, 2);

      // Verify items are not stacked at identical coordinates
      const [a1, a2] = res.json.data.added_items;
      assert.ok(a1.posisi_x !== a2.posisi_x || a1.posisi_y !== a2.posisi_y, 'Items must not stack at identical coordinates');
      added2DIds = [a1.design_item_id, a2.design_item_id];

      // Verify pre-existing unrelated item was NOT modified or deleted
      const stillThere = await DesignItem.findByPk(existingItem.id);
      assert.ok(stillThere, 'Pre-existing unrelated DesignItem must remain intact');
      assert.equal(stillThere.rotasi, 45);
      assert.equal(stillThere.jumlah, 2);
    });

    // Test G — Duplicate protection on backend
    await check('Test G: Repeated apply is idempotent (0 duplicates); explicit allow_duplicate=true adds intentionally', async () => {
      const dupRes = await reqJson(`/rekomendasi/${projectA.id}/riwayat/${savedRecId}/terapkan`, {
        method: 'POST',
        token: tokenA,
        body: {
          design_id: designA.id,
          decoration_ids: [dekPlatform.id, dekOwnPrivate.id],
        },
      });
      assert.equal(dupRes.status, 200);
      assert.equal(dupRes.json.data.already_applied, true);
      assert.equal(dupRes.json.data.added_items.length, 0);
      assert.equal(dupRes.json.data.skipped_duplicates.length, 2);

      // Intentional duplicate
      const intentional = await reqJson(`/rekomendasi/${projectA.id}/riwayat/${savedRecId}/terapkan`, {
        method: 'POST',
        token: tokenA,
        body: {
          design_id: designA.id,
          decoration_ids: [dekPlatform.id],
          allow_duplicate: true,
        },
      });
      assert.equal(intentional.status, 200);
      assert.equal(intentional.json.data.added_items.length, 1);
    });

    // Test E & F — Apply remaining item from 3D & verify bidirectional 2D <-> 3D sync
    await check('Test E & F: Apply remaining item completes session (sudah_ditambahkan) & 2D/3D GET endpoints return identical DesignItems', async () => {
      const res3dApply = await reqJson(`/rekomendasi/${projectA.id}/riwayat/${savedRecId}/terapkan`, {
        method: 'POST',
        token: tokenA,
        body: {
          design_id: designA.id,
          decoration_ids: [dekCommunity.id],
        },
      });
      assert.equal(res3dApply.status, 200);
      assert.equal(res3dApply.json.data.added_items.length, 1);
      assert.equal(res3dApply.json.data.session.application_status, 'sudah_ditambahkan');
      assert.equal(res3dApply.json.data.session.applied_count, 3);

      const get2D = await reqJson(`/rancangan/${designA.id}`, { token: tokenA });
      const get3D = await reqJson(`/rancangan/${designA.id}/scene3d`, { token: tokenA });
      assert.equal(get2D.status, 200);
      assert.equal(get3D.status, 200);

      const ids2D = get2D.json.data.DesignItems.map((i) => `${i.id}:${i.decoration_id}:${i.posisi_x}:${i.posisi_y}:${i.rotasi}:${i.jumlah}`).sort();
      const ids3D = get3D.json.data.DesignItems.map((i) => `${i.id}:${i.decoration_id}:${i.posisi_x}:${i.posisi_y}:${i.rotasi}:${i.jumlah}`).sort();
      assert.deepEqual(ids2D, ids3D, 'Workspace 2D and 3D must share identical DesignItem records');
      assert.ok(added2DIds.every((id) => get3D.json.data.DesignItems.some((i) => i.id === id)));
    });

    // Test H — Unauthorized other WO private decoration cannot be applied even if tampered in stored JSON
    await check('Test H: Other WO private decoration is blocked from application & existing custom asset preserved', async () => {
      const tamperedUsage = await RecommendationUsage.create({
        user_id: woA.id,
        project_id: projectA.id,
        plan: 'free',
        request_data: { tema: 'Test' },
        result_data: {
          rekomendasi: [{ decoration_id: dekOtherPrivate.id, nama_dekorasi: 'Private B', kategori: 'Photobooth', jumlah_disarankan: 1, alasan: 'Test' }],
          ringkasan: 'Tampered',
        },
      });
      const res = await reqJson(`/rekomendasi/${projectA.id}/riwayat/${tamperedUsage.id}/terapkan`, {
        method: 'POST',
        token: tokenA,
        body: { design_id: designA.id, decoration_ids: [dekOtherPrivate.id] },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.data.added_items.length, 0);
      assert.equal(res.json.data.skipped_unavailable.length, 1);

      // Clean up synthetic tampered row so quota test stays exact
      await tamperedUsage.destroy();

      // Own private decoration still exists intact
      const stillOwn = await Decoration.findByPk(dekOwnPrivate.id);
      assert.ok(stillOwn && stillOwn.visibility === 'private');
    });

    // Test I — Quota was only charged once for generation, 0 for history & apply
    await check('Test I: Quota charged exactly once for generation; viewing history & applying consumed 0 additional quota', async () => {
      const kuotaRes = await reqJson(`/rekomendasi/${projectA.id}/kuota`, { token: tokenA });
      assert.equal(kuotaRes.status, 200);
      assert.equal(kuotaRes.json.data.terpakai, 1);
      assert.equal(kuotaRes.json.data.sisa, 2);
      assert.equal(geminiCallCount, 1);
    });
  } finally {
    geminiService.buatRekomendasiDekorasi = origBuatRek;
    if (server) await new Promise((r) => server.close(r));
    await DesignItem.destroy({ where: { design_id: designA.id } });
    await RecommendationUsage.destroy({ where: { project_id: projectA.id } });
    await Design.destroy({ where: { id: designA.id } });
    await Project.destroy({ where: { id: projectA.id } });
    await Decoration.destroy({ where: { id: [dekPlatform.id, dekOwnPrivate.id, dekCommunity.id, dekOtherPrivate.id] } });
    await Subscription.destroy({ where: { user_id: [woA.id, woB.id] } });
    await User.destroy({ where: { id: [woA.id, woB.id] } });
    await sequelize.close();
  }

  console.log(`\n========================================`);
  console.log(`PERSISTENT RECOMMENDATIONS SUITE: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
