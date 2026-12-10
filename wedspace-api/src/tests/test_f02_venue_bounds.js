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
} = require('../models');
const rancanganRoutes = require('../routes/rancangan');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);

const TEST_PORT = 3092;
let server;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}/api`;

const results = [];
function record(kategori, skenario, lulus, detail) {
  results.push({ kategori, skenario, lulus, detail });
  console.log(`[${lulus ? 'PASS' : 'FAIL'}] [${kategori}] ${skenario} -> ${detail}`);
}

async function request(url, options = {}) {
  const res = await fetch(`${BASE_URL}${url}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, ok: res.ok };
}

async function runF02Tests() {
  await assertAiValidationDbActive(sequelize);
  await assertMigration013Present(sequelize);

  const hash = await bcrypt.hash('password123', 10);
  const [woA] = await User.findOrCreate({
    where: { username_email: 'wo@wedspace.test' },
    defaults: { nama: 'Ella (WO A)', username_email: 'wo@wedspace.test', password: hash, role: 'wo' },
  });
  const authWoA = { Authorization: `Bearer ${jwt.sign({ id: woA.id, role: woA.role, nama: woA.nama }, process.env.JWT_SECRET)}` };

  // Venue uji 10m x 8m (1000cm x 800cm; 3D X: [-5, 5], Z: [-4, 4])
  const [proyek] = await Project.findOrCreate({
    where: { user_id: woA.id, nama_proyek: 'Proyek Uji F02 Batas Venue' },
    defaults: {
      user_id: woA.id,
      nama_proyek: 'Proyek Uji F02 Batas Venue',
      nama_venue: 'Hall Uji F02',
      panjang_venue: 10,
      lebar_venue: 8,
    },
  });
  await proyek.update({ panjang_venue: 10, lebar_venue: 8 });

  const [rancangan] = await Design.findOrCreate({
    where: { project_id: proyek.id, nama_rancangan: 'Rancangan Uji F02' },
    defaults: { project_id: proyek.id, nama_rancangan: 'Rancangan Uji F02' },
  });

  // Dekorasi persegi panjang 200cm x 100cm
  const [dekRect] = await Decoration.findOrCreate({
    where: { nama_dekorasi: 'Meja Uji F02 200x100' },
    defaults: {
      nama_dekorasi: 'Meja Uji F02 200x100',
      kategori: 'Meja',
      harga: 400000,
      panjang: 200,
      lebar: 100,
      tinggi: 75,
      created_by_user_id: woA.id,
      visibility: 'public',
      is_active: true,
    },
  });
  await dekRect.update({ panjang: 200, lebar: 100, tinggi: 75, is_active: true });

  // Dekorasi raksasa (lebih besar dari venue 10m x 8m)
  const [dekOversize] = await Decoration.findOrCreate({
    where: { nama_dekorasi: 'Tenda Raksasa Uji F02' },
    defaults: {
      nama_dekorasi: 'Tenda Raksasa Uji F02',
      kategori: 'Pelaminan',
      harga: 5000000,
      panjang: 1500,
      lebar: 1000,
      tinggi: 400,
      created_by_user_id: woA.id,
      visibility: 'public',
      is_active: true,
    },
  });
  await dekOversize.update({ panjang: 1500, lebar: 1000, is_active: true });

  await new Promise((resolve) => { server = app.listen(TEST_PORT, resolve); });

  try {
    // =========================================================================
    // BAGIAN 1: VALIDASI WORKSPACE 2D (PUT /api/rancangan/:id)
    // =========================================================================

    // 1. Objek berada seluruhnya dalam venue -> Diterima
    const r2d1 = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        item: [{ decoration_id: dekRect.id, posisi_x: 300, posisi_y: 250, rotasi: 0, jumlah: 1 }],
      }),
    });
    const baselineItemId = r2d1.data?.data?.DesignItems?.[0]?.id;
    record('F-02 2D', 'Objek seluruhnya dalam venue diterima (200)', r2d1.status === 200 && Boolean(baselineItemId), `Status: ${r2d1.status}, ID: ${baselineItemId}`);

    // 2. Objek tepat menyentuh batas venue (200x100 di venue 1000x800 -> maxX=800, maxY=700) -> Diterima
    const r2d2 = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        item: [
          { decoration_id: dekRect.id, posisi_x: 0, posisi_y: 0, rotasi: 0, jumlah: 1 },
          { decoration_id: dekRect.id, posisi_x: 800, posisi_y: 700, rotasi: 0, jumlah: 1 },
        ],
      }),
    });
    record('F-02 2D', 'Objek tepat menyentuh batas venue diterima (200)', r2d2.status === 200 && r2d2.data?.data?.DesignItems?.length === 2, `Status: ${r2d2.status}`);

    // 3. Objek keluar sedikit dari sisi kiri (x = -1) -> Ditolak
    const r2dLeft = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: -1, posisi_y: 100, rotasi: 0, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Objek keluar dari sisi kiri ditolak (400)', r2dLeft.status === 400, `Status: ${r2dLeft.status}, Pesan: ${r2dLeft.data?.pesan}`);

    // 4. Objek keluar dari sisi kanan (x = 801 untuk 200cm di venue 1000cm) -> Ditolak
    const r2dRight = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: 801, posisi_y: 100, rotasi: 0, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Objek keluar dari sisi kanan ditolak (400)', r2dRight.status === 400, `Status: ${r2dRight.status}`);

    // 5. Objek keluar dari sisi atas (y = -5) -> Ditolak
    const r2dTop = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: 100, posisi_y: -5, rotasi: 0, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Objek keluar dari sisi atas ditolak (400)', r2dTop.status === 400, `Status: ${r2dTop.status}`);

    // 6. Objek keluar dari sisi bawah (y = 701 untuk 100cm di venue 800cm) -> Ditolak
    const r2dBottom = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: 100, posisi_y: 701, rotasi: 0, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Objek keluar dari sisi bawah ditolak (400)', r2dBottom.status === 400, `Status: ${r2dBottom.status}`);

    // 7. Objek berotasi 90° (200x100 -> rotW=100, rotH=200, minY=50) di y=0 keluar atas -> Ditolak
    const r2dRotOut = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: 300, posisi_y: 0, rotasi: 90, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Objek berotasi 90° keluar batas venue ditolak (400)', r2dRotOut.status === 400, `Status: ${r2dRotOut.status}, Pesan: ${r2dRotOut.data?.pesan}`);

    // 7b. Objek berotasi 45° di tengah venue -> Diterima
    const r2dRotOk = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: 350, posisi_y: 300, rotasi: 45, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Objek berotasi 45° di dalam venue diterima (200)', r2dRotOk.status === 200, `Status: ${r2dRotOk.status}`);

    // 8. Posisi NaN / Infinity / null -> Ditolak
    const r2dNaN = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekRect.id, posisi_x: 'NaN', posisi_y: 'Infinity', rotasi: 0, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Posisi NaN/Infinity ditolak (400)', r2dNaN.status === 400, `Status: ${r2dNaN.status}`);

    // 9. Dimensi dekorasi melebihi venue -> Ditolak
    const r2dOversize = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ item: [{ decoration_id: dekOversize.id, posisi_x: 0, posisi_y: 0, rotasi: 0, jumlah: 1 }] }),
    });
    record('F-02 2D', 'Dekorasi lebih besar dari venue ditolak (400)', r2dOversize.status === 400, `Status: ${r2dOversize.status}`);

    // 10. Satu item invalid dalam banyak item -> Seluruh request ditolak & DB tidak berubah
    const beforeItems = await DesignItem.findAll({ where: { design_id: rancangan.id } });
    const r2dMixed = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        item: [
          { decoration_id: dekRect.id, posisi_x: 100, posisi_y: 100, rotasi: 0, jumlah: 1 },
          { decoration_id: dekRect.id, posisi_x: 950, posisi_y: 100, rotasi: 0, jumlah: 1 }, // invalid!
        ],
      }),
    });
    const afterItems = await DesignItem.findAll({ where: { design_id: rancangan.id } });
    record(
      'F-02 2D Atomic',
      'Satu item invalid menolak seluruh request & database tetap utuh',
      r2dMixed.status === 400 && afterItems.length === beforeItems.length && afterItems[0]?.posisi_x === beforeItems[0]?.posisi_x,
      `Status: ${r2dMixed.status}, Items sebelum/sesudah: ${beforeItems.length}/${afterItems.length}`
    );

    // =========================================================================
    // BAGIAN 2: VALIDASI WORKSPACE 3D (PUT /api/rancangan/:id/scene3d)
    // Venue: 10m x 8m -> X: [-5, 5], Z: [-4, 4]
    // =========================================================================

    // 11. Scene 3D valid lengkap (tembok, pintu, jendela, plafon, primitive, dekorasi, floor settings) -> Diterima
    const r3dOk = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        scene_3d_settings: {
          floor: { color: '#EDE4D8', width: 10, depth: 8, roughness: 0.5, texturePreset: 'marble' },
          lighting: { preset: 'day', ambientIntensity: 0.8, directionalIntensity: 1.2 },
        },
        items: [{ decoration_id: dekRect.id, posisi_x: 300, posisi_y: 250, rotasi: 0, jumlah: 1, transform_3d: { elevationY: 0, scaleX: 1, scaleY: 1, scaleZ: 1 } }],
        elements: [
          { temp_id: 'w1', element_type: 'wall', name: 'Tembok Valid', geometry_data: { startX: -4, startZ: -3, endX: 4, endZ: -3, height: 3, thickness: 0.2 } },
          { temp_id: 'd1', parent_id: 'w1', element_type: 'door', name: 'Pintu Valid', geometry_data: { width: 1.2, height: 2.1, offsetRatio: 0.3 } },
          { temp_id: 'win1', parent_id: 'w1', element_type: 'window', name: 'Jendela Valid', geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.7 } },
          { temp_id: 'c1', element_type: 'ceiling', name: 'Plafon Valid', geometry_data: { width: 10, depth: 8, height: 3.2, thickness: 0.12 }, position_data: { x: 0, y: 0, z: 0 } },
          { temp_id: 'p1', element_type: 'primitive', name: 'Panggung Valid', geometry_data: { shape: 'box', width: 3, height: 0.4, depth: 2 }, position_data: { x: 0, y: 0, z: -1.5 } },
        ],
      }),
    });
    record('F-02 3D', 'Scene 3D valid lengkap diterima (200)', r3dOk.status === 200 && r3dOk.data?.data?.Design3DElements?.length === 5, `Status: ${r3dOk.status}, Elements: ${r3dOk.data?.data?.Design3DElements?.length}`);

    // 12. Titik awal tembok di luar venue (startX = -5.5 < -5) -> Ditolak
    const r3dWallStart = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [{ temp_id: 'w1', element_type: 'wall', name: 'Tembok Start Luar', geometry_data: { startX: -5.5, startZ: 0, endX: 2, endZ: 0, height: 3, thickness: 0.2 } }],
      }),
    });
    record('F-02 3D', 'Titik awal tembok di luar venue ditolak (400)', r3dWallStart.status === 400, `Status: ${r3dWallStart.status}`);

    // 13. Titik akhir tembok di luar venue (endZ = 4.5 > 4) -> Ditolak
    const r3dWallEnd = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [{ temp_id: 'w1', element_type: 'wall', name: 'Tembok End Luar', geometry_data: { startX: 0, startZ: 0, endX: 0, endZ: 4.5, height: 3, thickness: 0.2 } }],
      }),
    });
    record('F-02 3D', 'Titik akhir tembok di luar venue ditolak (400)', r3dWallEnd.status === 400, `Status: ${r3dWallEnd.status}`);

    // 14. Tembok ketebalan melebihi batas ruang (startX=-4.95 dengan thickness=0.4 -> minX=-5.15 < -5) -> Ditolak
    const r3dWallThick = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [{ temp_id: 'w1', element_type: 'wall', name: 'Tembok Tebal Keluar', geometry_data: { startX: -4.95, startZ: -2, endX: -4.95, endZ: 2, height: 3, thickness: 0.4 } }],
      }),
    });
    record('F-02 3D', 'Ketebalan tembok menembus batas venue ditolak (400)', r3dWallThick.status === 400, `Status: ${r3dWallThick.status}`);

    // 15. Tinggi / ketebalan tembok tidak valid (0 atau negatif) -> Ditolak
    const r3dWallBadDim = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [{ temp_id: 'w1', element_type: 'wall', name: 'Tembok Tinggi 0', geometry_data: { startX: -2, startZ: 0, endX: 2, endZ: 0, height: 0, thickness: -0.2 } }],
      }),
    });
    record('F-02 3D', 'Tinggi atau ketebalan tembok tidak valid ditolak (400)', r3dWallBadDim.status === 400, `Status: ${r3dWallBadDim.status}`);

    // 16. Posisi objek 3D NaN / Infinity -> Ditolak
    const r3dNaN = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [{ temp_id: 'p1', element_type: 'primitive', name: 'Box NaN', geometry_data: { shape: 'box', width: 1, height: 1, depth: 1 }, position_data: { x: 'NaN', y: 0, z: 'Infinity' } }],
      }),
    });
    record('F-02 3D', 'Posisi objek 3D NaN/Infinity ditolak (400)', r3dNaN.status === 400, `Status: ${r3dNaN.status}`);

    // 17. Pintu melebihi ukuran tembok (width 5m pada tembok 4m) -> Ditolak
    const r3dDoorBig = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [
          { temp_id: 'w1', element_type: 'wall', name: 'Tembok 4m', geometry_data: { startX: -2, startZ: 0, endX: 2, endZ: 0, height: 3, thickness: 0.15 } },
          { temp_id: 'd1', parent_id: 'w1', element_type: 'door', name: 'Pintu Raksasa', geometry_data: { width: 5, height: 2.1, offsetRatio: 0.5 } },
        ],
      }),
    });
    record('F-02 3D', 'Pintu melebihi panjang tembok ditolak (400)', r3dDoorBig.status === 400, `Status: ${r3dDoorBig.status}`);

    // 18. Jendela berada di luar area tembok (sillHeight 2.5 + height 1.2 = 3.7 > height 3m) -> Ditolak
    const r3dWinOut = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [
          { temp_id: 'w1', element_type: 'wall', name: 'Tembok 3m', geometry_data: { startX: -2, startZ: 0, endX: 2, endZ: 0, height: 3, thickness: 0.15 } },
          { temp_id: 'win1', parent_id: 'w1', element_type: 'window', name: 'Jendela Tembus Atap', geometry_data: { width: 1.2, height: 1.2, sillHeight: 2.5, offsetRatio: 0.5 } },
        ],
      }),
    });
    record('F-02 3D', 'Jendela melebihi tinggi tembok ditolak (400)', r3dWinOut.status === 400, `Status: ${r3dWinOut.status}`);

    // 19. Ukuran lantai melebihi venue (width 15m > venue 10m) -> Ditolak
    const r3dFloorBig = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        scene_3d_settings: { floor: { width: 15, depth: 8, color: '#EDE4D8' } },
      }),
    });
    record('F-02 3D', 'Ukuran lantai melebihi venue ditolak (400)', r3dFloorBig.status === 400, `Status: ${r3dFloorBig.status}`);

    // 20. Satu elemen invalid dalam scene menolak seluruh request & scene sebelumnya tetap utuh (5 elemen)
    const beforeEls = await Design3DElement.findAll({ where: { design_id: rancangan.id } });
    const r3dMixed = await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({
        elements: [
          { temp_id: 'w1', element_type: 'wall', name: 'Tembok OK', geometry_data: { startX: -2, startZ: 0, endX: 2, endZ: 0, height: 3, thickness: 0.15 } },
          { temp_id: 'p_bad', element_type: 'primitive', name: 'Box Luar', geometry_data: { shape: 'box', width: 2, height: 1, depth: 2 }, position_data: { x: 4.5, y: 0, z: 0 } },
        ],
      }),
    });
    const afterEls = await Design3DElement.findAll({ where: { design_id: rancangan.id } });
    record(
      'F-02 3D Atomic',
      'Satu elemen invalid menolak seluruh request & scene sebelumnya tetap utuh',
      r3dMixed.status === 400 && beforeEls.length === 5 && afterEls.length === 5,
      `Status: ${r3dMixed.status}, Elements sebelum/sesudah: ${beforeEls.length}/${afterEls.length}`
    );

    // Cleanup data uji F-02
    await request(`/rancangan/${rancangan.id}/scene3d`, {
      method: 'PUT',
      headers: authWoA,
      body: JSON.stringify({ items: [], elements: [] }),
    });
  } finally {
    server.close();
    await sequelize.close();
  }

  const passed = results.filter((r) => r.lulus).length;
  const failed = results.filter((r) => !r.lulus).length;
  console.log(`\n========================================`);
  console.log(`HASIL VERIFIKASI F-02 BATAS VENUE: ${passed} PASS, ${failed} FAIL dari ${results.length} Skenario`);
  console.log(`========================================`);
  process.exit(failed > 0 ? 1 : 0);
}

runF02Tests();
