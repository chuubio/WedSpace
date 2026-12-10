/**
 * Targeted Estimasi Biaya Audit & Regression Test Suite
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
const {
  sequelize,
  User,
  Project,
  Design,
  Decoration,
  DesignItem,
  Design3DElement,
  DesignStructure,
} = require('../models');

const rancanganRoutes = require('../routes/rancangan');
const dekorasiRoutes = require('../routes/dekorasi');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);
app.use('/api/dekorasi', dekorasiRoutes);

const RUN_TAG = `est_audit_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
const TEST_PORT = 3097;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}/api`;

const results = [];
function record(group, name, pass, detail) {
  results.push({ group, name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] [${group}] ${name} -> ${detail}`);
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

    const woA = await User.create({
      nama: `WO A ${RUN_TAG}`,
      username_email: `woa_${RUN_TAG}@wedspace.test`,
      password: hash,
      role: 'wo',
    });
    createdUserIds.push(woA.id);

    const woB = await User.create({
      nama: `WO B ${RUN_TAG}`,
      username_email: `wob_${RUN_TAG}@wedspace.test`,
      password: hash,
      role: 'wo',
    });
    createdUserIds.push(woB.id);

    const adminUser = await User.create({
      nama: `Admin ${RUN_TAG}`,
      username_email: `adm_${RUN_TAG}@wedspace.test`,
      password: hash,
      role: 'admin',
    });
    createdUserIds.push(adminUser.id);

    const authA = { Authorization: `Bearer ${jwt.sign({ id: woA.id, role: woA.role, nama: woA.nama }, process.env.JWT_SECRET)}` };
    const authB = { Authorization: `Bearer ${jwt.sign({ id: woB.id, role: woB.role, nama: woB.nama }, process.env.JWT_SECRET)}` };
    const authAdmin = { Authorization: `Bearer ${jwt.sign({ id: adminUser.id, role: adminUser.role, nama: adminUser.nama }, process.env.JWT_SECRET)}` };

    const project = await Project.create({
      user_id: woA.id,
      nama_proyek: `Proyek Audit ${RUN_TAG}`,
      nama_venue: 'Grand Ballroom',
      panjang_venue: 25,
      lebar_venue: 20,
      anggaran: 600000000,
    });
    createdProjectIds.push(project.id);

    const design = await Design.create({
      project_id: project.id,
      nama_rancangan: `Rancangan Audit ${RUN_TAG}`,
    });
    createdDesignIds.push(design.id);

    const dekPremiumStage = await Decoration.create({
      nama_dekorasi: `Pelaminan Besar ${RUN_TAG}`,
      kategori: 'Pelaminan',
      harga: 150000000,
      panjang: 600,
      lebar: 200,
      tinggi: 350,
      created_by_user_id: woA.id,
      visibility: 'public',
      is_active: true,
    });
    createdDecorationIds.push(dekPremiumStage.id);

    const dekLighting = await Decoration.create({
      nama_dekorasi: `Lighting Rig ${RUN_TAG}`,
      kategori: 'Lighting',
      harga: 42500000,
      panjang: 100,
      lebar: 100,
      tinggi: 300,
      created_by_user_id: woA.id,
      visibility: 'public',
      is_active: true,
    });
    createdDecorationIds.push(dekLighting.id);

    const dekCustom1 = await Decoration.create({
      nama_dekorasi: `RAHASIA Custom Arch ${RUN_TAG}`,
      kategori: 'Photobooth',
      harga: 0,
      panjang: 220,
      lebar: 80,
      tinggi: 240,
      created_by_user_id: woA.id,
      visibility: 'private',
      is_active: true,
    });
    createdDecorationIds.push(dekCustom1.id);

    const dekCustom2 = await Decoration.create({
      nama_dekorasi: `RAHASIA Welcome Sign ${RUN_TAG}`,
      kategori: 'Aksesoris',
      harga: 0,
      panjang: 80,
      lebar: 40,
      tinggi: 160,
      created_by_user_id: woA.id,
      visibility: 'private',
      is_active: true,
    });
    createdDecorationIds.push(dekCustom2.id);

    server = await new Promise((resolve) => {
      const s = app.listen(TEST_PORT, () => resolve(s));
    });

    // Group A: Large integer Rupiah calculations
    await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        item: [
          { decoration_id: dekPremiumStage.id, posisi_x: 500, posisi_y: 400, jumlah: 3 },
          { decoration_id: dekLighting.id, posisi_x: 1200, posisi_y: 400, jumlah: 2 },
        ],
      }),
    });
    const rA = await api(`/rancangan/${design.id}/estimasi`, { headers: authA });
    const dA = rA.data?.data;
    const expectedA = 150000000 * 3 + 42500000 * 2; // 535.000.000
    record(
      'Group A - Large Values',
      'Large integer calculation & sisa_anggaran exact without float drift',
      rA.status === 200 &&
        dA?.total_estimasi === expectedA &&
        dA?.ringkasan?.total_estimasi === expectedA &&
        dA?.ringkasan?.total_unit_dekorasi === 5 &&
        dA?.sisa_anggaran === 600000000 - expectedA &&
        dA?.ringkasan?.jumlah_item_tanpa_harga === 0,
      `total=${dA?.total_estimasi} (expected ${expectedA}), sisa=${dA?.sisa_anggaran}`
    );

    // Group B: Multiple custom assets without price excluded from numeric total
    const saveB = await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        item: [
          { decoration_id: dekLighting.id, posisi_x: 300, posisi_y: 300, jumlah: 2 },
          { decoration_id: dekCustom1.id, posisi_x: 700, posisi_y: 300, jumlah: 1 },
          { decoration_id: dekCustom2.id, posisi_x: 1100, posisi_y: 300, jumlah: 3 },
        ],
      }),
    });
    const savedItemsB = saveB.data?.data?.DesignItems || [];
    const custom1Item = savedItemsB.find((x) => x.decoration_id === dekCustom1.id);
    const lightingItem = savedItemsB.find((x) => x.decoration_id === dekLighting.id);

    const rB = await api(`/rancangan/${design.id}/estimasi`, { headers: authA });
    const dB = rB.data?.data;
    const customRows = (dB?.detail_biaya || []).filter((x) => x.harga_belum_ditentukan);
    record(
      'Group B - Missing Prices',
      'Two unpriced custom assets flagged & excluded from numeric total',
      rB.status === 200 &&
        dB?.total_estimasi === 85000000 &&
        dB?.ringkasan?.jumlah_item_tanpa_harga === 2 &&
        customRows.length === 2 &&
        customRows.every((x) => x.harga_satuan === 0 && x.subtotal === 0),
      `total=${dB?.total_estimasi}, jumlah_item_tanpa_harga=${dB?.ringkasan?.jumlah_item_tanpa_harga}`
    );

    // Group C & E: User sets reference price on custom1 -> existing snapshot stays 0, new item captures new price
    await dekCustom1.update({ harga: 1750000 });
    const rE1 = await api(`/rancangan/${design.id}/estimasi`, { headers: authA });
    const rowCustomOld = rE1.data?.data?.detail_biaya?.find((x) => x.design_item_id === custom1Item.id);
    record(
      'Group E - Custom Price Snapshot',
      'Updating custom asset price in Katalog Saya preserves existing DesignItem snapshot (0)',
      rowCustomOld?.harga_satuan === 0 && rowCustomOld?.harga_belum_ditentukan === true,
      `existingSnapshot=${rowCustomOld?.harga_satuan}, belum_ditentukan=${rowCustomOld?.harga_belum_ditentukan}`
    );

    // Group D & F: Save via Workspace 3D (/scene3d) with walls/doors + new custom1 item + replaced item
    const save3d = await api(`/rancangan/${design.id}/scene3d`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        items: [
          // Keep existing lightingItem (snapshot 42.5M)
          { id: lightingItem.id, decoration_id: dekLighting.id, posisi_x: 350, posisi_y: 350, rotasi: 15, jumlah: 1 },
          // Keep existing custom1Item (snapshot stays 0)
          { id: custom1Item.id, decoration_id: dekCustom1.id, posisi_x: 700, posisi_y: 300, rotasi: 0, jumlah: 1 },
          // Add NEW custom1 instance (should capture updated price 1.750.000)
          { decoration_id: dekCustom1.id, posisi_x: 1100, posisi_y: 500, rotasi: 0, jumlah: 2 },
        ],
        elements: [
          {
            element_type: 'wall',
            name: 'Tembok Utama',
            geometry_data: { startX: -5, startZ: -4, endX: 5, endZ: -4, thickness: 0.15, height: 3.2 },
            position_data: { x: 0, y: 0, z: 0 },
            rotation_data: { x: 0, y: 0, z: 0 },
            scale_data: { x: 1, y: 1, z: 1 },
            material_data: { color: '#EFE7DD', roughness: 0.8 },
          },
        ],
      }),
    });

    // Also add a 2D DesignStructure wall to confirm it does not affect estimasi
    await api(`/rancangan/${design.id}/struktur`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        tipe: 'wall',
        label: 'Partisi 2D',
        posisi_x: 500,
        posisi_y: 500,
        panjang: 300,
        tebal: 15,
        tinggi: 300,
        rotasi: 0,
      }),
    });

    const rF = await api(`/rancangan/${design.id}/estimasi`, { headers: authA });
    const dF = rF.data?.data;
    const expectedF = 42500000 * 1 + 0 * 1 + 1750000 * 2; // 46.000.000
    record(
      'Group F - 3D Sync & Structures',
      'Workspace 3D save syncs snapshots + new priced custom asset; 2D/3D walls excluded from cost',
      save3d.status === 200 &&
        rF.status === 200 &&
        dF?.detail_biaya?.length === 3 &&
        dF?.total_estimasi === expectedF &&
        dF?.ringkasan?.jumlah_item_tanpa_harga === 1,
      `save3d=${save3d.status}, items=${dF?.detail_biaya?.length}, total=${dF?.total_estimasi} (expected ${expectedF}), unpriced=${dF?.ringkasan?.jumlah_item_tanpa_harga}`
    );

    // Group D: Replacing decoration_id on an existing DesignItem updates its snapshot to replacement price
    await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        item: [
          { id: lightingItem.id, decoration_id: dekPremiumStage.id, posisi_x: 500, posisi_y: 500, rotasi: 0, jumlah: 1 },
        ],
      }),
    });
    const rReplace = await api(`/rancangan/${design.id}/estimasi`, { headers: authA });
    const dReplace = rReplace.data?.data;
    record(
      'Group D - Replace Item',
      'Replacing decoration_id on existing DesignItem refreshes snapshot to new decoration price',
      rReplace.status === 200 &&
        dReplace?.detail_biaya?.length === 1 &&
        dReplace?.detail_biaya?.[0]?.harga_satuan === 150000000 &&
        dReplace?.total_estimasi === 150000000,
      `harga_satuan=${dReplace?.detail_biaya?.[0]?.harga_satuan}, total=${dReplace?.total_estimasi}`
    );

    // Put private custom asset back for Group G isolation check
    await api(`/rancangan/${design.id}`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        item: [
          { decoration_id: dekCustom2.id, posisi_x: 400, posisi_y: 400, jumlah: 1 },
        ],
      }),
    });

    // Group G: Cross-user rejection & zero private asset leak + Admin access preserved
    const rCross = await api(`/rancangan/${design.id}/estimasi`, { headers: authB });
    const rawCross = JSON.stringify(rCross.data || {});
    record(
      'Group G - Authorization',
      'Cross-user WO B blocked (403) with zero leak of private custom asset name',
      rCross.status === 403 && !rawCross.includes('RAHASIA'),
      `status=${rCross.status}, leaked=${rawCross.includes('RAHASIA')}`
    );

    const rAdmin = await api(`/rancangan/${design.id}/estimasi`, { headers: authAdmin });
    record(
      'Group G - Admin Policy',
      'Admin retains authorized read access to estimation endpoint (200)',
      rAdmin.status === 200 && rAdmin.data?.data?.rancangan?.id === design.id,
      `status=${rAdmin.status}`
    );
  } finally {
    if (server) server.close();
    // Exact fixture cleanup ONLY
    if (createdDesignIds.length) {
      await DesignItem.destroy({ where: { design_id: createdDesignIds } });
      await Design3DElement.destroy({ where: { design_id: createdDesignIds } });
      await DesignStructure.destroy({ where: { design_id: createdDesignIds } });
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
  console.log(`HASIL AUDIT ESTIMASI: ${passed} PASS, ${failed} FAIL dari ${results.length} Skenario`);
  console.log(`========================================`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
