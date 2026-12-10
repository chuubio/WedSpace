/**
 * Bidirectional 2D <-> 3D Transformation & Synchronization Integration Test
 * Runs strictly against isolated `wedspace_ai_validation_test` database.
 * Cleans up ONLY the exact fixture IDs created during this run.
 */
const {
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
  assertMigration013Present,
} = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment();

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const express = require('express');
const cors = require('cors');
const { sequelize, User, Project, Design, Decoration, DesignItem } = require('../models');
const rancanganRoutes = require('../routes/rancangan');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);

const RUN_TAG = `sync2d3d_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
const TEST_PORT = 3098;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}/api`;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`);
}

async function api(url, options = {}) {
  const res = await fetch(`${BASE_URL}${url}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data, ok: res.ok };
}

async function run() {
  const activeDb = await assertAiValidationDbActive(sequelize);
  await assertMigration013Present(sequelize);
  console.log(`Connected to isolated test DB: ${activeDb} (run tag: ${RUN_TAG})`);

  const createdUserIds = [];
  const createdProjectIds = [];
  const createdDesignIds = [];
  const createdDecorationIds = [];
  let server;

  try {
    const hash = await bcrypt.hash('TestPass123!', 10);
    const wo = await User.create({
      nama: `WO Sync ${RUN_TAG}`,
      username_email: `wosync_${RUN_TAG}@wedspace.test`,
      password: hash,
      role: 'wo',
    });
    createdUserIds.push(wo.id);

    const auth = {
      Authorization: `Bearer ${jwt.sign({ id: wo.id, role: wo.role, nama: wo.nama }, process.env.JWT_SECRET)}`,
    };

    const project = await Project.create({
      user_id: wo.id,
      nama_proyek: `Proyek Sync 2D3D ${RUN_TAG}`,
      nama_venue: 'Hall Utama',
      panjang_venue: 16,
      lebar_venue: 12,
      anggaran: 50000000,
    });
    createdProjectIds.push(project.id);

    const design = await Design.create({
      project_id: project.id,
      nama_rancangan: `Rancangan Sync ${RUN_TAG}`,
    });
    createdDesignIds.push(design.id);

    const carpet = await Decoration.create({
      nama_dekorasi: `Karpet Aisle ${RUN_TAG}`,
      kategori: 'Karpet',
      harga: 1200000,
      panjang: 400,
      lebar: 200,
      tinggi: 3,
      created_by_user_id: wo.id,
      visibility: 'private',
      is_active: true,
    });
    createdDecorationIds.push(carpet.id);

    server = await new Promise((resolve) => {
      const s = app.listen(TEST_PORT, () => resolve(s));
    });

    // Scenario 1: 3D -> Save -> Load in 2D -> Re-save in 2D
    const save3d = await api(`/rancangan/${design.id}/scene3d`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        items: [
          {
            decoration_id: carpet.id,
            posisi_x: 600,
            posisi_y: 500,
            rotasi: 90,
            jumlah: 1,
            transform_3d: {
              elevationY: 0,
              rotX: 0,
              rotZ: 0,
              scaleX: 2.0,
              scaleY: 1,
              scaleZ: 0.75,
              isVisible: true,
              isLocked: false,
            },
          },
        ],
      }),
    });

    const load2d = await api(`/rancangan/${design.id}`, { headers: auth });
    const item2d = load2d.data?.data?.DesignItems?.[0];
    record(
      'Scenario 1A (3D -> 2D Load)',
      save3d.status === 200 &&
        load2d.status === 200 &&
        item2d?.posisi_x === 600 &&
        item2d?.posisi_y === 500 &&
        item2d?.rotasi === 90 &&
        item2d?.transform_3d?.scaleX === 2.0 &&
        item2d?.transform_3d?.scaleZ === 0.75,
      `pos=(${item2d?.posisi_x},${item2d?.posisi_y}), rot=${item2d?.rotasi}, scale=(${item2d?.transform_3d?.scaleX},${item2d?.transform_3d?.scaleZ})`
    );

    // Re-save in 2D (moving slightly while keeping scale) -> backend 2D validation must accept scaled bounds & keep transform_3d
    const resave2d = await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        item: [
          {
            id: item2d.id,
            decoration_id: carpet.id,
            posisi_x: 620,
            posisi_y: 500,
            rotasi: 90,
            jumlah: 1,
            transform_3d: item2d.transform_3d,
          },
        ],
      }),
    });
    const savedItem2d = resave2d.data?.data?.DesignItems?.[0];
    record(
      'Scenario 1B (3D -> 2D Save preserves transform_3d)',
      resave2d.status === 200 &&
        savedItem2d?.posisi_x === 620 &&
        savedItem2d?.rotasi === 90 &&
        savedItem2d?.transform_3d?.scaleX === 2.0 &&
        savedItem2d?.transform_3d?.scaleZ === 0.75,
      `status=${resave2d.status}, posX=${savedItem2d?.posisi_x}, scale=(${savedItem2d?.transform_3d?.scaleX},${savedItem2d?.transform_3d?.scaleZ})`
    );

    // Scenario 2: 2D -> Save (with scale & orientation) -> Load in 3D
    const save2dNew = await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        item: [
          {
            decoration_id: carpet.id,
            posisi_x: 600,
            posisi_y: 500,
            rotasi: 0,
            jumlah: 1,
            transform_3d: {
              elevationY: 0,
              rotX: 0,
              rotZ: 0,
              scaleX: 0.5,
              scaleY: 1,
              scaleZ: 3.0,
            },
          },
        ],
      }),
    });
    const load3d = await api(`/rancangan/${design.id}/scene3d`, { headers: auth });
    const item3d = load3d.data?.data?.DesignItems?.[0];
    record(
      'Scenario 2 (2D -> 3D Load)',
      save2dNew.status === 200 &&
        load3d.status === 200 &&
        item3d?.posisi_x === 600 &&
        item3d?.posisi_y === 500 &&
        item3d?.rotasi === 0 &&
        item3d?.transform_3d?.scaleX === 0.5 &&
        item3d?.transform_3d?.scaleZ === 3.0,
      `status2d=${save2dNew.status}, pos=(${item3d?.posisi_x},${item3d?.posisi_y}), scale=(${item3d?.transform_3d?.scaleX},${item3d?.transform_3d?.scaleZ})`
    );

    // Scenario 3: Save, Reload, and Repeated Workspace Switching (3 round-trips: 3D -> 2D -> 3D -> 2D) -> ZERO drift
    const initialSnap = {
      posisi_x: 600,
      posisi_y: 500,
      rotasi: 90,
      transform_3d: { elevationY: 0.1, rotX: 0, rotZ: 0, scaleX: 2.0, scaleY: 1, scaleZ: 0.75, isVisible: true, isLocked: false },
    };
    await api(`/rancangan/${design.id}/scene3d`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ items: [{ decoration_id: carpet.id, ...initialSnap, jumlah: 1 }] }),
    });
    let driftFree = true;
    let lastItem = null;
    for (let cycle = 0; cycle < 3; cycle++) {
      const g2d = await api(`/rancangan/${design.id}`, { headers: auth });
      const it2d = g2d.data?.data?.DesignItems?.[0];
      await api(`/rancangan/${design.id}`, {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          item: [{ id: it2d.id, decoration_id: carpet.id, posisi_x: it2d.posisi_x, posisi_y: it2d.posisi_y, rotasi: it2d.rotasi, jumlah: it2d.jumlah, transform_3d: it2d.transform_3d }],
        }),
      });
      const g3d = await api(`/rancangan/${design.id}/scene3d`, { headers: auth });
      const it3d = g3d.data?.data?.DesignItems?.[0];
      await api(`/rancangan/${design.id}/scene3d`, {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          items: [{ id: it3d.id, decoration_id: carpet.id, posisi_x: it3d.posisi_x, posisi_y: it3d.posisi_y, rotasi: it3d.rotasi, jumlah: it3d.jumlah, transform_3d: it3d.transform_3d }],
        }),
      });
      lastItem = it3d;
      if (
        it3d?.posisi_x !== initialSnap.posisi_x ||
        it3d?.posisi_y !== initialSnap.posisi_y ||
        it3d?.rotasi !== initialSnap.rotasi ||
        it3d?.transform_3d?.scaleX !== initialSnap.transform_3d.scaleX ||
        it3d?.transform_3d?.scaleZ !== initialSnap.transform_3d.scaleZ ||
        it3d?.transform_3d?.elevationY !== initialSnap.transform_3d.elevationY
      ) {
        driftFree = false;
      }
    }
    record(
      'Scenario 3 (Save, Reload & Repeated 2D<->3D Switching)',
      driftFree,
      `3 cycles final pos=(${lastItem?.posisi_x},${lastItem?.posisi_y}), rot=${lastItem?.rotasi}, scale=(${lastItem?.transform_3d?.scaleX},${lastItem?.transform_3d?.scaleZ}), elev=${lastItem?.transform_3d?.elevationY}`
    );

    // Scenario 4: Multiple Object Types (square round table, tall/narrow welcome sign, wide pelaminan)
    const mejaBulat = await Decoration.create({
      nama_dekorasi: `Meja Bulat ${RUN_TAG}`,
      kategori: 'Meja',
      harga: 300000,
      panjang: 180,
      lebar: 180,
      tinggi: 75,
      created_by_user_id: wo.id,
      visibility: 'private',
      is_active: true,
    });
    createdDecorationIds.push(mejaBulat.id);

    const welcomeSign = await Decoration.create({
      nama_dekorasi: `Welcome Sign ${RUN_TAG}`,
      kategori: 'Aksesoris',
      harga: 150000,
      panjang: 60,
      lebar: 40,
      tinggi: 180,
      created_by_user_id: wo.id,
      visibility: 'private',
      is_active: true,
    });
    createdDecorationIds.push(welcomeSign.id);

    const multiSave = await api(`/rancangan/${design.id}/scene3d`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        items: [
          { decoration_id: carpet.id, posisi_x: 600, posisi_y: 500, rotasi: 90, jumlah: 1, transform_3d: { scaleX: 2.0, scaleY: 1, scaleZ: 0.75 } },
          { decoration_id: mejaBulat.id, posisi_x: 200, posisi_y: 200, rotasi: 45, jumlah: 2, transform_3d: { scaleX: 1.2, scaleY: 1, scaleZ: 1.2 } },
          { decoration_id: welcomeSign.id, posisi_x: 1100, posisi_y: 900, rotasi: 180, jumlah: 1, transform_3d: { scaleX: 1.0, scaleY: 1.2, scaleZ: 1.5 } },
        ],
      }),
    });
    const multiLoad2d = await api(`/rancangan/${design.id}`, { headers: auth });
    const multiItems = multiLoad2d.data?.data?.DesignItems || [];
    const mMeja = multiItems.find((x) => x.decoration_id === mejaBulat.id);
    const mSign = multiItems.find((x) => x.decoration_id === welcomeSign.id);
    record(
      'Scenario 4 (Multiple Object Types)',
      multiSave.status === 200 &&
        multiItems.length === 3 &&
        mMeja?.rotasi === 45 &&
        mMeja?.transform_3d?.scaleX === 1.2 &&
        mSign?.rotasi === 180 &&
        mSign?.transform_3d?.scaleZ === 1.5,
      `items=${multiItems.length}, meja=(rot:${mMeja?.rotasi},sX:${mMeja?.transform_3d?.scaleX}), sign=(rot:${mSign?.rotasi},sZ:${mSign?.transform_3d?.scaleZ})`
    );

    // Scenario 5: Existing Saved Projects (Legacy item with transform_3d = null + partial transform_3d)
    const legacySave = await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        item: [
          { decoration_id: mejaBulat.id, posisi_x: 300, posisi_y: 300, rotasi: 0, jumlah: 1 },
          { decoration_id: welcomeSign.id, posisi_x: 500, posisi_y: 400, rotasi: 90, jumlah: 1, transform_3d: { elevationY: 0.25 } },
        ],
      }),
    });
    const legacyLoad3d = await api(`/rancangan/${design.id}/scene3d`, { headers: auth });
    const lItems = legacyLoad3d.data?.data?.DesignItems || [];
    const lLegacy = lItems.find((x) => x.decoration_id === mejaBulat.id);
    const lPartial = lItems.find((x) => x.decoration_id === welcomeSign.id);
    record(
      'Scenario 5 (Legacy Saved Projects Backward Compat)',
      legacySave.status === 200 &&
        legacyLoad3d.status === 200 &&
        lLegacy?.transform_3d === null &&
        lLegacy?.posisi_x === 300 &&
        lPartial?.transform_3d?.elevationY === 0.25 &&
        lPartial?.rotasi === 90,
      `legacyNull=${lLegacy?.transform_3d === null}, partialElev=${lPartial?.transform_3d?.elevationY}`
    );

    // Scenario 6: Out-of-bounds scaled carpet rejected by 2D validation (400)
    const outOfBounds = await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        item: [
          {
            decoration_id: carpet.id,
            posisi_x: 600,
            posisi_y: 50, // effectiveH=600 -> top edge = 50 + 100 - 300 = -150 < 0 (invalid!)
            rotasi: 0,
            jumlah: 1,
            transform_3d: { scaleX: 0.5, scaleY: 1, scaleZ: 3.0 },
          },
        ],
      }),
    });
    record(
      'Scenario 6 (2D Bounds Validation respects scale)',
      outOfBounds.status === 400,
      `status=${outOfBounds.status}, pesan=${outOfBounds.data?.pesan}`
    );
  } finally {
    if (server) server.close();
    if (createdDesignIds.length) {
      await DesignItem.destroy({ where: { design_id: createdDesignIds } });
      await Design.destroy({ where: { id: createdDesignIds } });
    }
    if (createdProjectIds.length) {
      await Project.destroy({ where: { id: createdProjectIds } });
    }
    if (createdDecorationIds.length) {
      await Decoration.destroy({ where: { id: createdDecorationIds } });
    }
    if (createdUserIds.length) {
      await User.destroy({ where: { id: createdUserIds } });
    }
    await sequelize.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n========================================`);
  console.log(`HASIL SYNC 2D <-> 3D: ${passed} PASS, ${failed} FAIL dari ${results.length} Skenario`);
  console.log(`========================================`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
