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
  Design3DElement,
  DesignStructure,
  Subscription,
  RecommendationUsage,
} = require('../models');
const geminiService = require('../services/gemini');
const rancanganRoutes = require('../routes/rancangan');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);

const TEST_PORT = 3090;
let server;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}/api`;

const results = [];
function record(skenario, lulus, detail) {
  results.push({ skenario, lulus, detail });
  console.log(`[${lulus ? 'PASS' : 'FAIL'}] ${skenario} -> ${detail}`);
}

async function request(url, options = {}) {
  const res = await fetch(`${BASE_URL}${url}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, ok: res.ok };
}

async function runF03Tests() {
  await assertAiValidationDbActive(sequelize);
  await assertMigration013Present(sequelize);

  const suffix = `f03_${Date.now()}`;
  const hash = await bcrypt.hash('password123', 10);
  const woA = await User.create({
    nama: 'WO A Uji F03',
    username_email: `wo_a_${suffix}@wedspace.test`,
    password: hash,
    role: 'wo',
  });
  const woB = await User.create({
    nama: 'WO B Uji F03',
    username_email: `wo_b_${suffix}@wedspace.test`,
    password: hash,
    role: 'wo',
  });

  // Berikan langganan Premium khusus akun uji F03 agar seluruh 6 skenario AI struktur
  // (3 sukses + 3 validasi negatif) tidak terpotong kuota Free 3/minggu/proyek.
  await Subscription.create({
    user_id: woA.id,
    plan: 'premium',
    status: 'active',
    billing_cycle: 'monthly',
    started_at: new Date(),
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  const authWoA = { Authorization: `Bearer ${jwt.sign({ id: woA.id, role: woA.role, nama: woA.nama, tv: 0 }, process.env.JWT_SECRET)}` };
  const authWoB = { Authorization: `Bearer ${jwt.sign({ id: woB.id, role: woB.role, nama: woB.nama, tv: 0 }, process.env.JWT_SECRET)}` };

  const proyek = await Project.create({
    user_id: woA.id,
    nama_proyek: `Proyek Uji F03 AI Structure ${suffix}`,
    nama_venue: 'Hall Uji F03',
    panjang_venue: 16,
    lebar_venue: 12,
  });
  const rancangan = await Design.create({
    project_id: proyek.id,
    nama_rancangan: 'Rancangan Uji F03',
  });

  const originalBuatAksi = geminiService.buatAksiAiWorkspace;
  let mockResponse = null;
  geminiService.buatAksiAiWorkspace = async () => mockResponse;

  await new Promise((resolve) => { server = app.listen(TEST_PORT, resolve); });

  try {
    // 1, 2, 3: AI membuat satu tembok -> tersimpan sebagai Design3DElement -> terbaca di GET /scene3d
    mockResponse = {
      sumber: 'mock_ai',
      ringkasan: 'Menambahkan tembok partisi kiri',
      aksi: [
        {
          jenis: 'add_structure',
          posisi_x: 200,
          posisi_y: 200,
          rotasi: 0,
          struktur: { tipe: 'wall', label: 'Tembok Partisi AI', panjang: 400, tebal: 15, tinggi: 300, warna: '#EFE7DD' },
          alasan: 'Tembok partisi kiri',
        },
      ],
    };
    const res1 = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ prompt: 'Tambahkan tembok partisi kiri', mode: '3d' }),
    });
    const wallAct = res1.data?.data?.aksi_diterapkan?.[0];
    const dbWall = wallAct?.element_3d_id ? await Design3DElement.findByPk(wallAct.element_3d_id) : null;
    record('1-2. AI membuat satu tembok & tersimpan sebagai Design3DElement', res1.status === 200 && dbWall?.element_type === 'wall', `Status: ${res1.status}, Element ID: ${dbWall?.id}`);

    const resScene1 = await request(`/rancangan/${rancangan.id}/scene3d`, { headers: authWoA });
    const wallInScene = (resScene1.data?.data?.Design3DElements || []).find((e) => e.id === dbWall?.id);
    record('3. Workspace 3D (GET /scene3d) dapat membaca tembok buatan AI', resScene1.status === 200 && Boolean(wallInScene), `Found: ${wallInScene?.name}`);

    // 4 & 5: AI membuat tembok + pintu dalam satu rangkaian aksi (temp_id -> parent_id)
    mockResponse = {
      sumber: 'mock_ai',
      ringkasan: 'Menambahkan tembok utama dan pintu masuk',
      aksi: [
        {
          jenis: 'add_structure',
          temp_id: 'ai_wall_main',
          struktur: {
            tipe: 'wall',
            label: 'Tembok Depan AI',
            geometry_data: { startX: -4, startZ: -4, endX: 4, endZ: -4, height: 3.2, thickness: 0.18 },
          },
        },
        {
          jenis: 'add_structure',
          parent_id: 'ai_wall_main',
          struktur: {
            tipe: 'door',
            label: 'Pintu Utama AI',
            geometry_data: { width: 1.4, height: 2.2, offsetRatio: 0.5 },
          },
        },
      ],
    };
    const res2 = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ prompt: 'Buatkan tembok depan dengan pintu utama', mode: '3d' }),
    });
    const acts2 = res2.data?.data?.aksi_diterapkan || [];
    const wallAct2 = acts2.find((a) => a.tipe === 'wall');
    const doorAct2 = acts2.find((a) => a.tipe === 'door');
    const dbDoor = doorAct2?.element_3d_id ? await Design3DElement.findByPk(doorAct2.element_3d_id) : null;
    record(
      '4-5. AI membuat tembok + pintu dalam 1 batch dengan parent_id benar',
      res2.status === 200 && Boolean(dbDoor) && dbDoor.parent_id === wallAct2?.element_3d_id,
      `Wall ID: ${wallAct2?.element_3d_id}, Door ID: ${dbDoor?.id}, parent_id: ${dbDoor?.parent_id}`
    );

    // 6 & 7: AI membuat tembok + jendela dalam satu rangkaian aksi
    mockResponse = {
      sumber: 'mock_ai',
      ringkasan: 'Menambahkan tembok timur dan jendela kaca',
      aksi: [
        {
          jenis: 'add_structure',
          temp_id: 'ai_wall_east',
          struktur: {
            tipe: 'wall',
            label: 'Tembok Timur AI',
            geometry_data: { startX: 5, startZ: -3, endX: 5, endZ: 3, height: 3.0, thickness: 0.15 },
          },
        },
        {
          jenis: 'add_structure',
          parent_id: 'ai_wall_east',
          struktur: {
            tipe: 'window',
            label: 'Jendela Kaca AI',
            geometry_data: { width: 1.6, height: 1.2, sillHeight: 0.9, offsetRatio: 0.5 },
          },
        },
      ],
    };
    const res3 = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ prompt: 'Buatkan tembok timur dengan jendela kaca', mode: '3d' }),
    });
    const acts3 = res3.data?.data?.aksi_diterapkan || [];
    const wallAct3 = acts3.find((a) => a.tipe === 'wall');
    const winAct3 = acts3.find((a) => a.tipe === 'window');
    const dbWin = winAct3?.element_3d_id ? await Design3DElement.findByPk(winAct3.element_3d_id) : null;
    record(
      '6-7. AI membuat tembok + jendela dalam 1 batch dengan parent_id benar',
      res3.status === 200 && Boolean(dbWin) && dbWin.parent_id === wallAct3?.element_3d_id,
      `Wall ID: ${wallAct3?.element_3d_id}, Window ID: ${dbWin?.id}, parent_id: ${dbWin?.parent_id}`
    );

    // 8. Reload GET /scene3d memastikan seluruh 5 elemen persisten
    const resReload = await request(`/rancangan/${rancangan.id}/scene3d`, { headers: authWoA });
    const elsReload = resReload.data?.data?.Design3DElements || [];
    record(
      '8. Seluruh struktur buatan AI tetap tersedia saat Workspace 3D dimuat ulang',
      resReload.status === 200 && elsReload.length === 5,
      `Total Design3DElements setelah reload: ${elsReload.length}`
    );

    // 9. Respons AI dengan tipe struktur tidak valid / parent_id tidak valid ditolak (400)
    mockResponse = {
      sumber: 'mock_ai',
      ringkasan: 'Tipe salah',
      aksi: [{ jenis: 'add_structure', struktur: { tipe: 'balcony', label: 'Balkon Ilegal' } }],
    };
    const resBadType = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ prompt: 'Buatkan balkon', mode: '3d' }),
    });
    mockResponse = {
      sumber: 'mock_ai',
      ringkasan: 'Parent ID salah',
      aksi: [{ jenis: 'add_structure', parent_id: 'wall_tidak_ada_999', struktur: { tipe: 'door', label: 'Pintu Yatim' } }],
    };
    const resBadParent = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ prompt: 'Buatkan pintu yatim', mode: '3d' }),
    });
    record(
      '9. Respons AI dengan tipe struktur atau parent_id tidak valid ditolak (400)',
      resBadType.status === 400 && resBadParent.status === 400,
      `BadType: ${resBadType.status}, BadParent: ${resBadParent.status}`
    );

    // 10. Kegagalan aksi kedua me-rollback aksi pertama (tidak ada data parsial)
    const countBeforeFail = await Design3DElement.count({ where: { design_id: rancangan.id } });
    mockResponse = {
      sumber: 'mock_ai',
      ringkasan: 'Batch parsial gagal',
      aksi: [
        {
          jenis: 'add_structure',
          temp_id: 'wall_should_rollback',
          struktur: {
            tipe: 'wall',
            label: 'Tembok Seharusnya Rollback',
            geometry_data: { startX: -2, startZ: 2, endX: 2, endZ: 2, height: 3, thickness: 0.15 },
          },
        },
        {
          jenis: 'add_structure',
          parent_id: 'wall_should_rollback',
          struktur: {
            tipe: 'door',
            label: 'Pintu Terlalu Lebar',
            geometry_data: { width: 8, height: 2.2, offsetRatio: 0.5 }, // > wall length 4m!
          },
        },
      ],
    };
    const resRollback = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ prompt: 'Batch dengan pintu invalid', mode: '3d' }),
    });
    const countAfterFail = await Design3DElement.count({ where: { design_id: rancangan.id } });
    record(
      '10. Kegagalan salah satu aksi me-rollback seluruh batch tanpa data parsial',
      resRollback.status === 400 && countBeforeFail === countAfterFail,
      `Status: ${resRollback.status}, Elements sebelum/sesudah: ${countBeforeFail}/${countAfterFail}`
    );

    // 11. WO B (tanpa hak akses) ditolak 403
    const res403 = await request(`/rancangan/${rancangan.id}/ai-asset`, {
      method: 'POST',
      headers: authWoB,
      body: JSON.stringify({ prompt: 'Tambahkan tembok', mode: '3d' }),
    });
    record('11. Pengguna tanpa hak akses (WO B) ditolak mengubah struktur WO A (403)', res403.status === 403, `Status: ${res403.status}`);

    // 12. Fitur lama DesignStructure (POST/PUT/DELETE /:id/struktur) tetap berjalan
    const resLegacyPost = await request(`/rancangan/${rancangan.id}/struktur`, {
      method: 'POST',
      headers: authWoA,
      body: JSON.stringify({ tipe: 'wall', label: 'Tembok Legacy', posisi_x: 100, posisi_y: 100, panjang: 300, tinggi: 300 }),
    });
    const legacyId = resLegacyPost.data?.data?.id;
    const resLegacyDel = await request(`/rancangan/${rancangan.id}/struktur/${legacyId}`, {
      method: 'DELETE',
      headers: authWoA,
    });
    record(
      '12. Endpoint legacy DesignStructure (POST/DELETE /:id/struktur) tetap berjalan',
      resLegacyPost.status === 201 && resLegacyDel.status === 200,
      `POST: ${resLegacyPost.status}, DELETE: ${resLegacyDel.status}`
    );

  } finally {
    geminiService.buatAksiAiWorkspace = originalBuatAksi;
    if (server) server.close();
    // Cleanup hanya data yang dibuat oleh run uji F03 ini (termasuk RecommendationUsage)
    await RecommendationUsage.destroy({ where: { project_id: proyek.id } }).catch(() => {});
    await Design3DElement.destroy({ where: { design_id: rancangan.id } }).catch(() => {});
    await DesignStructure.destroy({ where: { design_id: rancangan.id } }).catch(() => {});
    await Design.destroy({ where: { id: rancangan.id } }).catch(() => {});
    await Project.destroy({ where: { id: proyek.id } }).catch(() => {});
    await Subscription.destroy({ where: { user_id: woA.id } }).catch(() => {});
    await User.destroy({ where: { id: [woA.id, woB.id] } }).catch(() => {});
    await sequelize.close();
  }

  const passed = results.filter((r) => r.lulus).length;
  const failed = results.filter((r) => !r.lulus).length;
  console.log(`\n========================================`);
  console.log(`HASIL VERIFIKASI F-03 AI STRUCTURE: ${passed} PASS, ${failed} FAIL dari ${results.length} Skenario`);
  console.log(`========================================`);
  process.exit(failed > 0 ? 1 : 0);
}

runF03Tests();
