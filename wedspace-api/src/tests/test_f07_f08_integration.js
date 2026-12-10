require('dotenv').config();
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
} = require('../models');
const rancanganRoutes = require('../routes/rancangan');
const proyekRoutes = require('../routes/proyek');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);
app.use('/api/proyek', proyekRoutes);

const TEST_PORT = 3097;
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

async function runTests() {
  await sequelize.authenticate();

  // Dynamic import utilitas frontend agar pengujian menguji kode produksi asli
  const { reclampItemsUntukVenue } = await import('../../../wedspace-web/src/utils/layoutBounds.js');
  const { buildSavePayloadItems, remapEditorStateAfterSave } = await import('../../../wedspace-web/src/utils/editorStateSync.js');

  const hash = await bcrypt.hash('password123', 10);
  const [wo] = await User.findOrCreate({
    where: { username_email: 'wo_f07_f08@wedspace.test' },
    defaults: { nama: 'WO Uji F07 F08', username_email: 'wo_f07_f08@wedspace.test', password: hash, role: 'wo' },
  });
  const authHeader = { Authorization: `Bearer ${jwt.sign({ id: wo.id, role: wo.role, nama: wo.nama }, process.env.JWT_SECRET)}` };

  // Proyek uji terisolasi (10m x 8m)
  const proyek = await Project.create({
    user_id: wo.id,
    nama_proyek: 'Proyek Uji Terisolasi F07 F08',
    nama_venue: 'Hall Uji F07 F08',
    panjang_venue: 10,
    lebar_venue: 8,
  });
  const rancangan = await Design.create({
    project_id: proyek.id,
    nama_rancangan: 'Rancangan Uji F07 F08',
  });

  const [dekMeja] = await Decoration.findOrCreate({
    where: { nama_dekorasi: 'Meja Uji F07F08 200x100' },
    defaults: {
      nama_dekorasi: 'Meja Uji F07F08 200x100',
      kategori: 'Meja',
      harga: 450000,
      panjang: 200,
      lebar: 100,
      tinggi: 75,
      created_by_user_id: wo.id,
      visibility: 'public',
      is_active: true,
    },
  });

  const [dekPelaminan] = await Decoration.findOrCreate({
    where: { nama_dekorasi: 'Pelaminan Uji F07F08 400x200' },
    defaults: {
      nama_dekorasi: 'Pelaminan Uji F07F08 400x200',
      kategori: 'Pelaminan',
      harga: 3500000,
      panjang: 400,
      lebar: 200,
      tinggi: 250,
      created_by_user_id: wo.id,
      visibility: 'public',
      is_active: true,
    },
  });

  try {
    // =========================================================================
    // F-07: Simpan item dengan temp_id (termasuk 2 dekorasi sama) & remap state
    // =========================================================================
    const localItems = [
      { id: 'item_tmp_a', decoration_id: dekMeja.id, posisi_x: 100, posisi_y: 100, rotasi: 0, jumlah: 2, Decoration: dekMeja.toJSON() },
      { id: 'item_tmp_b', decoration_id: dekMeja.id, posisi_x: 750, posisi_y: 600, rotasi: 45, jumlah: 1, Decoration: dekMeja.toJSON() },
      { id: 'item_tmp_c', decoration_id: dekPelaminan.id, posisi_x: 550, posisi_y: 450, rotasi: 90, jumlah: 1, Decoration: dekPelaminan.toJSON() },
    ];
    let selectedIds = ['item_tmp_a', 'item_tmp_b'];
    let hiddenIds = ['item_tmp_a'];
    let lockedIds = ['item_tmp_b', 'item_tmp_c'];

    const resSave1 = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        nama_rancangan: rancangan.nama_rancangan,
        item: buildSavePayloadItems(localItems),
      }),
    });

    const idMap1 = resSave1.data?.item_id_map || {};
    const fresh1 = resSave1.data?.data?.DesignItems || [];
    const mappedKeysOk =
      typeof idMap1.item_tmp_a === 'number' &&
      typeof idMap1.item_tmp_b === 'number' &&
      typeof idMap1.item_tmp_c === 'number' &&
      new Set([idMap1.item_tmp_a, idMap1.item_tmp_b, idMap1.item_tmp_c]).size === 3;

    record(
      'F-07',
      'PUT /api/rancangan/:id mengembalikan item_id_map unik untuk setiap temp_id',
      resSave1.ok && mappedKeysOk,
      `HTTP ${resSave1.status}, map=${JSON.stringify(idMap1)}`
    );

    // Simulasikan urutan respons DB terbalik saat remapping
    const reversedFresh = [...fresh1].reverse();
    const remapped = remapEditorStateAfterSave({
      prevItems: localItems,
      freshItems: reversedFresh,
      serverIdMap: idMap1,
      selectedItemIds: selectedIds,
      hiddenItemIds: hiddenIds,
      lockedItemIds: lockedIds,
    });
    selectedIds = remapped.selectedItemIds;
    hiddenIds = remapped.hiddenItemIds;
    lockedIds = remapped.lockedItemIds;

    record(
      'F-07',
      'Remapping selected/hidden/locked akurat meski urutan respons DB berbeda',
      JSON.stringify(selectedIds) === JSON.stringify([idMap1.item_tmp_a, idMap1.item_tmp_b]) &&
        JSON.stringify(hiddenIds) === JSON.stringify([idMap1.item_tmp_a]) &&
        JSON.stringify(lockedIds) === JSON.stringify([idMap1.item_tmp_b, idMap1.item_tmp_c]),
      `selected=${JSON.stringify(selectedIds)}, hidden=${JSON.stringify(hiddenIds)}, locked=${JSON.stringify(lockedIds)}`
    );

    // Uji kegagalan validasi (item keluar batas) -> rollback atomik, DB tidak berubah
    const resFail = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        item: [
          { id: idMap1.item_tmp_a, decoration_id: dekMeja.id, posisi_x: 9999, posisi_y: 100, rotasi: 0, jumlah: 2 },
        ],
      }),
    });
    const resReloadAfterFail = await request(`/rancangan/${rancangan.id}`, { headers: authHeader });
    record(
      'F-07',
      'Kegagalan validasi PUT tidak merusak data tersimpan di DB',
      resFail.status === 400 && (resReloadAfterFail.data?.data?.DesignItems || []).length === 3,
      `HTTP fail=${resFail.status}, items in DB=${(resReloadAfterFail.data?.data?.DesignItems || []).length}`
    );

    // =========================================================================
    // F-08: Re-clamp ukuran venue + konsistensi validasi backend + reload
    // =========================================================================
    const currentItems = (resReloadAfterFail.data?.data?.DesignItems || []).map((di) => ({
      id: di.id,
      decoration_id: di.decoration_id,
      posisi_x: Number(di.posisi_x),
      posisi_y: Number(di.posisi_y),
      rotasi: Number(di.rotasi),
      jumlah: Number(di.jumlah),
      harga_satuan_snapshot: Number(di.harga_satuan_snapshot),
      Decoration: di.Decoration,
    }));

    // 1. Coba perkecil venue ke 3m x 3m -> Pelaminan 4m (rotasi 90° => tinggi 400cm) harus terdeteksi oversized
    const checkTooSmall = reclampItemsUntukVenue(currentItems, 300, 300);
    record(
      'F-08',
      'Venue 3m x 3m mendeteksi pelaminan 4m sebagai oversized tanpa menghapus item',
      checkTooSmall.oversizedItems.length === 1 && checkTooSmall.items.length === 3,
      `oversized=${checkTooSmall.oversizedItems.map((o) => o.nama).join(', ')}`
    );

    // 2. Perkecil venue ke 6m x 5m (600cm x 500cm) -> semua item muat, item luar batas di-clamp
    const checkShrink = reclampItemsUntukVenue(currentItems, 600, 500);
    record(
      'F-08',
      'Venue 6m x 5m men-clamp item keluar batas tanpa memindahkan item yang sudah valid',
      checkShrink.oversizedItems.length === 0 && checkShrink.hasChanges && checkShrink.clampedItems.length === 2,
      `clamped=${checkShrink.clampedItems.length}, valid_untouched=${3 - checkShrink.clampedItems.length}`
    );

    // Simpan ukuran venue baru ke backend lalu simpan item hasil re-clamp ke PUT /api/rancangan/:id
    const resResize = await request(`/proyek/${proyek.id}`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({ panjang_venue: 6, lebar_venue: 5 }),
    });
    const resSaveReclamped = await request(`/rancangan/${rancangan.id}`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        nama_rancangan: rancangan.nama_rancangan,
        item: buildSavePayloadItems(checkShrink.items),
      }),
    });

    const resReloadFinal = await request(`/rancangan/${rancangan.id}`, { headers: authHeader });
    const finalItems = resReloadFinal.data?.data?.DesignItems || [];
    const snapshotUtuh = finalItems.every((fi) => {
      const orig = currentItems.find((ci) => ci.id === fi.id);
      return orig && Number(fi.harga_satuan_snapshot) === orig.harga_satuan_snapshot && Number(fi.rotasi) === orig.rotasi && Number(fi.jumlah) === orig.jumlah;
    });

    record(
      'F-08',
      'Hasil re-clamp (0°, 45°, 90°) diterima validasi backend & utuh setelah reload',
      resResize.ok && resSaveReclamped.ok && finalItems.length === 3 && snapshotUtuh,
      `resize=${resResize.status}, save=${resSaveReclamped.status}, reloadItems=${finalItems.length}, snapshotUtuh=${snapshotUtuh}`
    );
  } finally {
    // Bersihkan proyek uji terisolasi
    await DesignItem.destroy({ where: { design_id: rancangan.id } });
    await rancangan.destroy();
    await proyek.destroy();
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
    const failed = results.filter((r) => !r.lulus);
    console.log(`\nF-07 & F-08 Integration Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
