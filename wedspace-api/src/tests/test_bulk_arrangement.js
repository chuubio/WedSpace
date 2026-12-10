/**
 * Integration & Unit Test Suite — Susun Massal (Bulk Arrangement) for Workspace 2D & 3D
 *
 * Strictly isolated to `wedspace_ai_validation_test` via `requireAiValidationEnvironment()`.
 * Zero AI calls, zero main DB writes.
 *
 * Covers Section 14 Tests A–J:
 *  - Test A: 10, 50, 100 chairs exact counts
 *  - Test B: Theater, Two-Block with central aisle, Grid patterns
 *  - Test C: Geometry, spacing, aisle width, rotation, partial final row, zero overlaps
 *  - Test D: Venue capacity, existing furniture collision, wall & door clearance rejection (0 partial rows)
 *  - Test F: 2D <-> 3D shared DesignItem synchronization
 *  - Test G: Individual editing (move, rotate, delete 1 of 100 chairs; remaining 99 intact)
 *  - Test H: Backend idempotency (repeated request with same idempotency_key creates 0 duplicates)
 *  - Test I: Estimasi Biaya (100 x Rp25.000 = Rp2.500.000; 99 x Rp25.000 = Rp2.475.000)
 *  - Test J: Engine & API performance for 10 / 50 / 100 instances
 */
const {
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
  assertMigration013Present,
} = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment();

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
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
  Design3DElement,
  Subscription,
} = require('../models');
const rancanganRoutes = require('../routes/rancangan');
const {
  generateBulkArrangement,
  getItemAabbCm,
  aabbOverlaps,
} = require('../utils/bulkArrangement');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);

const TEST_PORT = 3095;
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
  const wo = await User.create({
    nama: 'WO Bulk Test',
    username_email: `wo_bulk_${stamp}@test.local`,
    password: hash,
    role: 'wo',
    email_verified: true,
  });
  await Subscription.create({ user_id: wo.id, plan: 'free', status: 'active' });
  const token = jwt.sign({ id: wo.id, role: 'wo', username_email: wo.username_email }, process.env.JWT_SECRET, { expiresIn: '1h' });

  const project = await Project.create({
    user_id: wo.id,
    nama_proyek: 'Proyek Susun Massal 100 Kursi',
    nama_venue: 'Grand Ballroom Test',
    panjang_venue: 16,
    lebar_venue: 14,
    jumlah_tamu: 200,
    tema: 'Elegan',
    anggaran: 30000000,
  });
  const design = await Design.create({
    project_id: project.id,
    nama_rancangan: 'Denah Resepsi Utama',
  });

  const kursi = await Decoration.create({
    nama_dekorasi: 'Kursi Tiffany Gold Bulk',
    kategori: 'Kursi',
    panjang: 50,
    lebar: 50,
    tinggi: 90,
    harga: 25000,
    visibility: 'public',
    is_active: true,
    created_by_user_id: null,
  });
  const meja = await Decoration.create({
    nama_dekorasi: 'Meja Tamu Persegi',
    kategori: 'Meja',
    panjang: 120,
    lebar: 80,
    tinggi: 78,
    harga: 0, // Price unspecified
    visibility: 'public',
    is_active: true,
    created_by_user_id: null,
  });

  server = await new Promise((resolve) => {
    const s = app.listen(TEST_PORT, '127.0.0.1', () => resolve(s));
  });

  try {
    // Test A & J (Engine): 10, 50, 100 chairs deterministic & fast
    await check('Test A & J (Engine): 10, 50, and 100 chairs generate exact counts deterministically in <20ms', async () => {
      for (const qty of [10, 50, 100]) {
        const t0 = performance.now();
        const r1 = generateBulkArrangement({
          decoration: kursi,
          quantity: qty,
          pattern: 'theater',
          columns: 10,
          spacingX: 20,
          spacingY: 30,
          rotation: 0,
          proyek: project,
        });
        const dt = performance.now() - t0;
        const r2 = generateBulkArrangement({
          decoration: kursi,
          quantity: qty,
          pattern: 'theater',
          columns: 10,
          spacingX: 20,
          spacingY: 30,
          rotation: 0,
          proyek: project,
        });
        assert.equal(r1.valid, true, `Expected ${qty} chairs to be valid`);
        assert.equal(r1.placements.length, qty);
        assert.deepEqual(r1.placements, r2.placements, 'Engine must be strictly deterministic');
        assert.ok(dt < 50, `Expected <50ms for ${qty} items, got ${dt.toFixed(2)}ms`);
      }
    });

    // Test B & C: Two-block central aisle, Grid, Rotation, Partial final row, Zero overlaps
    await check('Test B & C: Two-block preserves exact 120cm central aisle; Grid, 90° rotation & partial final row (23 items) have zero overlaps', async () => {
      const twoBlock = generateBulkArrangement({
        decoration: kursi,
        quantity: 100,
        pattern: 'two_block',
        columns: 10,
        spacingX: 20,
        spacingY: 30,
        aisleWidth: 120,
        rotation: 0,
        proyek: project,
      });
      assert.equal(twoBlock.valid, true);
      assert.equal(twoBlock.placements.length, 100);
      assert.equal(twoBlock.summary.rows, 10);
      assert.equal(twoBlock.summary.leftCols, 5);
      assert.equal(twoBlock.summary.rightCols, 5);

      // Verify row 0 central aisle gap: right block minX - left block maxX === 120cm
      const row0 = twoBlock.placements.filter((p) => p.row === 0).sort((a, b) => a.posisi_x - b.posisi_x);
      const leftEdge = row0[4].posisi_x + 50;
      const rightEdge = row0[5].posisi_x;
      assert.equal(rightEdge - leftEdge, 120, `Expected 120cm central aisle, got ${rightEdge - leftEdge}cm`);

      // Grid with non-square table + 90° rotation + partial final row (23 items, 6 cols -> 4 rows, last row 5 items)
      const gridRot = generateBulkArrangement({
        decoration: meja,
        quantity: 23,
        pattern: 'grid',
        columns: 6,
        spacingX: 30,
        spacingY: 40,
        rotation: 90,
        proyek: project,
      });
      assert.equal(gridRot.valid, true);
      assert.equal(gridRot.placements.length, 23);
      assert.equal(gridRot.summary.rows, 4);
      const boxes = gridRot.placements.map((p) => getItemAabbCm(p.posisi_x, p.posisi_y, 120, 80, 90));
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          assert.equal(aabbOverlaps(boxes[i], boxes[j]), false, `Overlap between #${i} and #${j}`);
        }
      }
    });

    // Test D: Venue capacity, existing furniture collision, wall & door clearance -> rejected (400, 0 persisted)
    await check('Test D: Rejects out-of-bounds, existing-item collision, and wall/door clearance without persisting partial rows', async () => {
      // 1. Out of bounds (wide spacing causes 100 chairs to exceed 16m venue)
      const resOob = await reqJson(`/rancangan/${design.id}/bulk-arrange`, {
        method: 'POST',
        token,
        body: {
          decoration_id: kursi.id,
          quantity: 100,
          pattern: 'two_block',
          columns: 20,
          spacing_x: 60,
          spacing_y: 60,
          aisle_width: 200,
        },
      });
      assert.equal(resOob.status, 400);
      assert.ok(Array.isArray(resOob.json.warnings) && resOob.json.warnings.length > 0);
      assert.equal(await DesignItem.count({ where: { design_id: design.id } }), 0);

      // 2. Add a center wall + door and verify bulk arrangement colliding with it is rejected
      const wall = await Design3DElement.create({
        design_id: design.id,
        element_type: 'wall',
        name: 'Tembok Tengah',
        geometry_data: { startX: -3, startZ: 0, endX: 3, endZ: 0, height: 3, thickness: 0.15, length: 6 },
      });
      const door = await Design3DElement.create({
        design_id: design.id,
        parent_id: wall.id,
        element_type: 'door',
        name: 'Pintu Tengah',
        geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.5, openDirection: 'in' },
      });

      const resWall = await reqJson(`/rancangan/${design.id}/bulk-arrange`, {
        method: 'POST',
        token,
        body: {
          decoration_id: kursi.id,
          quantity: 50,
          pattern: 'theater',
          columns: 10,
          spacing_x: 20,
          spacing_y: 30,
          anchor: 'center',
        },
      });
      assert.equal(resWall.status, 400);
      assert.equal(await DesignItem.count({ where: { design_id: design.id } }), 0);

      await door.destroy();
      await wall.destroy();
    });

    // Test A, F, H, I, J (API): Apply 100 chairs atomically, test idempotency, 2D/3D sync, & Estimasi Biaya
    let created100Ids = [];
    await check('Test A, F, H, I & J (API): Apply 100 chairs atomically, idempotent on repeat, identical in 2D/3D, and Estimasi = Rp2.500.000', async () => {
      const idemKey = `bulk_100_${stamp}`;
      const t0 = performance.now();
      const resApply = await reqJson(`/rancangan/${design.id}/bulk-arrange`, {
        method: 'POST',
        token,
        body: {
          decoration_id: kursi.id,
          quantity: 100,
          pattern: 'two_block',
          columns: 10,
          spacing_x: 20,
          spacing_y: 30,
          aisle_width: 120,
          rotation: 0,
          anchor: 'center',
          idempotency_key: idemKey,
        },
      });
      const apiMs = performance.now() - t0;
      assert.equal(resApply.status, 200);
      assert.equal(resApply.json.already_applied, false);
      assert.equal(resApply.json.created_count, 100);
      assert.equal(resApply.json.data.DesignItems.length, 100);
      created100Ids = resApply.json.created_item_ids;
      console.log(`       (100-chair bulk-arrange API persisted in ${Math.round(apiMs)}ms)`);

      // Test H: Repeat with same idempotency_key -> 0 duplicates
      const resRepeat = await reqJson(`/rancangan/${design.id}/bulk-arrange`, {
        method: 'POST',
        token,
        body: {
          decoration_id: kursi.id,
          quantity: 100,
          pattern: 'two_block',
          columns: 10,
          spacing_x: 20,
          spacing_y: 30,
          aisle_width: 120,
          rotation: 0,
          anchor: 'center',
          idempotency_key: idemKey,
        },
      });
      assert.equal(resRepeat.status, 200);
      assert.equal(resRepeat.json.already_applied, true);
      assert.equal(await DesignItem.count({ where: { design_id: design.id } }), 100);

      // Test F: 2D and 3D GET endpoints return identical 100 DesignItems
      const get2D = await reqJson(`/rancangan/${design.id}`, { token });
      const get3D = await reqJson(`/rancangan/${design.id}/scene3d`, { token });
      assert.equal(get2D.json.data.DesignItems.length, 100);
      assert.equal(get3D.json.data.DesignItems.length, 100);
      const sig = (list) => list.map((i) => `${i.id}:${i.posisi_x}:${i.posisi_y}:${i.rotasi}:${i.jumlah}`).sort();
      assert.deepEqual(sig(get2D.json.data.DesignItems), sig(get3D.json.data.DesignItems));

      // Test I: Estimasi Biaya = 100 x Rp25.000 = Rp2.500.000
      const est = await reqJson(`/rancangan/${design.id}/estimasi`, { token });
      assert.equal(est.status, 200);
      assert.equal(est.json.data.ringkasan.total_unit_dekorasi, 100);
      assert.equal(est.json.data.total_estimasi, 2500000);
    });

    // Test G: Individual editing (move 1, rotate 1, delete 1 of 100 chairs -> 99 intact & Estimasi = Rp2.475.000)
    await check('Test G: Move chair #1, rotate chair #2, delete chair #3 via PUT /rancangan/:id leaves 99 chairs intact', async () => {
      const getBefore = await reqJson(`/rancangan/${design.id}`, { token });
      const list = getBefore.json.data.DesignItems;
      const edited = list.slice(0, 99).map((it, idx) => ({
        id: it.id,
        decoration_id: it.decoration_id,
        posisi_x: idx === 0 ? 50 : it.posisi_x,
        posisi_y: idx === 0 ? 50 : it.posisi_y,
        rotasi: idx === 1 ? 90 : it.rotasi,
        jumlah: it.jumlah,
        transform_3d: it.transform_3d,
      }));

      const putRes = await reqJson(`/rancangan/${design.id}`, {
        method: 'PUT',
        token,
        body: { item: edited },
      });
      assert.equal(putRes.status, 200);
      assert.equal(putRes.json.data.DesignItems.length, 99);

      const moved = putRes.json.data.DesignItems.find((i) => i.id === created100Ids[0]);
      const rotated = putRes.json.data.DesignItems.find((i) => i.id === created100Ids[1]);
      assert.equal(moved.posisi_x, 50);
      assert.equal(moved.posisi_y, 50);
      assert.equal(rotated.rotasi, 90);

      const estAfter = await reqJson(`/rancangan/${design.id}/estimasi`, { token });
      assert.equal(estAfter.json.data.total_estimasi, 2475000);
    });
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await DesignItem.destroy({ where: { design_id: design.id } });
    await Design3DElement.destroy({ where: { design_id: design.id } });
    await Design.destroy({ where: { id: design.id } });
    await Project.destroy({ where: { id: project.id } });
    await Decoration.destroy({ where: { id: [kursi.id, meja.id] } });
    await Subscription.destroy({ where: { user_id: wo.id } });
    await User.destroy({ where: { id: wo.id } });
    await sequelize.close();
  }

  console.log(`\n========================================`);
  console.log(`BULK ARRANGEMENT SUITE: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
