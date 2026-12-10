/**
 * Setup & Cleanup database TERISOLASI khusus E2E (`wedspace_e2e_test`).
 *
 * PENGAMAN KETAT:
 * - Menolak berjalan apabila DB_NAME bukan `wedspace_e2e_test`.
 * - Tidak pernah menyentuh database utama WedSpace.
 * - Tidak pernah menulis password secara hardcode (membaca dari .env.e2e / env vars).
 * - Seluruh data E2E ditandai prefix `E2E_TEST_` agar cleanup hanya menyentuh data uji.
 */
const fs = require('node:fs');
const path = require('node:path');

const webRoot = path.resolve(__dirname, '..', '..');
const apiRoot = path.resolve(webRoot, '..', 'wedspace-api');
const envE2EPath = path.join(webRoot, '.env.e2e');
const fixturesPath = path.join(webRoot, 'e2e', '.e2e-fixtures.json');

// Muat .env.e2e
if (fs.existsSync(envE2EPath)) {
  const lines = fs.readFileSync(envE2EPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (k && !(k in process.env)) process.env[k] = v;
  }
}

const E2E_DB_NAME = process.env.E2E_DB_NAME || 'wedspace_e2e_test';
if (E2E_DB_NAME !== 'wedspace_e2e_test') {
  throw new Error(`REFUSED: E2E DB must be "wedspace_e2e_test", got "${E2E_DB_NAME}"`);
}

// Paksa DB_NAME ke database testing terisolasi sebelum memuat wedspace-api/src/models
process.env.DB_NAME = E2E_DB_NAME;
require(path.join(apiRoot, 'node_modules', 'dotenv')).config({ path: path.join(apiRoot, '.env') });
process.env.DB_NAME = E2E_DB_NAME;

const bcrypt = require(path.join(apiRoot, 'node_modules', 'bcrypt'));
const { Op } = require(path.join(apiRoot, 'node_modules', 'sequelize'));
const {
  sequelize,
  User,
  Project,
  Design,
  Decoration,
  DesignItem,
  Design3DElement,
  DesignNote,
  Model3DLibrary,
  Subscription,
} = require(path.join(apiRoot, 'src', 'models'));

const TAG = 'E2E_TEST_';

async function seed() {
  const woEmail = process.env.E2E_WO_EMAIL;
  const woPass = process.env.E2E_WO_PASSWORD;
  const wo2Email = process.env.E2E_WO2_EMAIL;
  const wo2Pass = process.env.E2E_WO2_PASSWORD;
  const adminEmail = process.env.E2E_ADMIN_EMAIL;
  const adminPass = process.env.E2E_ADMIN_PASSWORD;

  if (!woEmail || !woPass || !wo2Email || !wo2Pass || !adminEmail || !adminPass) {
    throw new Error('E2E credentials missing. Set E2E_WO_*, E2E_WO2_*, E2E_ADMIN_* in wedspace-web/.env.e2e');
  }

  await sequelize.authenticate();
  await sequelize.sync();

  const [woPassHash, wo2PassHash, adminPassHash] = await Promise.all([
    bcrypt.hash(woPass, 10),
    bcrypt.hash(wo2Pass, 10),
    bcrypt.hash(adminPass, 10),
  ]);

  const [woA] = await User.findOrCreate({
    where: { username_email: woEmail },
    defaults: { nama: 'E2E WO Alpha', username_email: woEmail, password: woPassHash, role: 'wo' },
  });
  await woA.update({ password: woPassHash, role: 'wo' });

  const [woB] = await User.findOrCreate({
    where: { username_email: wo2Email },
    defaults: { nama: 'E2E WO Beta', username_email: wo2Email, password: wo2PassHash, role: 'wo' },
  });
  await woB.update({ password: wo2PassHash, role: 'wo' });

  const [admin] = await User.findOrCreate({
    where: { username_email: adminEmail },
    defaults: { nama: 'E2E Admin', username_email: adminEmail, password: adminPassHash, role: 'admin' },
  });
  await admin.update({ password: adminPassHash, role: 'admin' });

  // Beri paket Pro pada WO A agar pengujian tidak terhambat batas proyek paket gratis
  if (Subscription) {
    const aktif = await Subscription.findOne({ where: { user_id: woA.id, status: 'active' } });
    if (!aktif) {
      await Subscription.create({
        user_id: woA.id,
        plan: 'premium',
        status: 'active',
        started_at: new Date(),
        expires_at: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      });
    }
  }

  // Bersihkan proyek & dekorasi E2E lama terlebih dahulu agar state deterministik
  await cleanupEntitiesOnly();

  // Library Model 3D real (file ada di wedspace-api/uploads/library/floral_wedding_arch_luxe.glb)
  const [libArch] = await Model3DLibrary.findOrCreate({
    where: { nama_model: `${TAG}Arch_GLB` },
    defaults: {
      nama_model: `${TAG}Arch_GLB`,
      kategori: 'Backdrop',
      file_path: '/uploads/library/floral_wedding_arch_luxe.glb',
      is_active: true,
    },
  });

  // Dekorasi publik untuk pengujian 2D, Estimasi, dan 3D
  const dekMeja = await Decoration.create({
    nama_dekorasi: `${TAG}Meja_Tamu_200x100`,
    kategori: 'Meja',
    harga: 500000,
    panjang: 200,
    lebar: 100,
    tinggi: 75,
    model_3d_source: 'placeholder',
    created_by_user_id: woA.id,
    visibility: 'public',
    is_active: true,
  });

  const dekArchGlb = await Decoration.create({
    nama_dekorasi: `${TAG}Arch_Floral_GLB`,
    kategori: 'Backdrop',
    harga: 1200000,
    panjang: 250,
    lebar: 100,
    tinggi: 240,
    model_3d_source: 'library',
    library_model_id: libArch.id,
    created_by_user_id: woA.id,
    visibility: 'public',
    is_active: true,
  });

  const dekPelaminanBesar = await Decoration.create({
    nama_dekorasi: `${TAG}Pelaminan_Besar_400x200`,
    kategori: 'Pelaminan',
    harga: 3500000,
    panjang: 400,
    lebar: 200,
    tinggi: 260,
    model_3d_source: 'placeholder',
    created_by_user_id: woA.id,
    visibility: 'public',
    is_active: true,
  });

  const dekPrivatWoB = await Decoration.create({
    nama_dekorasi: `${TAG}Privat_WO_B`,
    kategori: 'Bunga',
    harga: 750000,
    panjang: 100,
    lebar: 100,
    tinggi: 120,
    gambar: '/uploads/dekorasi/e2e_private_secret.png',
    model_3d_source: 'placeholder',
    created_by_user_id: woB.id,
    visibility: 'private',
    is_active: true,
  });

  // Proyek utama E2E WO A (10m x 8m, anggaran 5.000.000)
  const proyekA = await Project.create({
    user_id: woA.id,
    nama_proyek: `${TAG}Proyek_Utama_WO_A`,
    nama_venue: 'Ballroom E2E Utama',
    panjang_venue: 10,
    lebar_venue: 8,
    jumlah_tamu: 200,
    tema: 'Elegan Modern',
    anggaran: 5000000,
  });
  const rancanganA = await Design.create({
    project_id: proyekA.id,
    nama_rancangan: `${TAG}Rancangan_Utama`,
  });

  // Proyek khusus Estimasi & Snapshot Harga WO A (dengan 1 item awal tersimpan)
  const proyekEstimasi = await Project.create({
    user_id: woA.id,
    nama_proyek: `${TAG}Proyek_Estimasi`,
    nama_venue: 'Hall Estimasi E2E',
    panjang_venue: 12,
    lebar_venue: 10,
    jumlah_tamu: 150,
    tema: 'Garden',
    anggaran: 2500000,
  });
  const rancanganEstimasi = await Design.create({
    project_id: proyekEstimasi.id,
    nama_rancangan: `${TAG}Rancangan_Estimasi`,
  });
  await DesignItem.create({
    design_id: rancanganEstimasi.id,
    decoration_id: dekMeja.id,
    posisi_x: 100,
    posisi_y: 100,
    rotasi: 0,
    jumlah: 3,
    harga_satuan_snapshot: 400000, // sengaja berbeda dari harga katalog 500.000 untuk bukti snapshot!
  });

  // Proyek kosong WO A (untuk uji empty state estimasi)
  const proyekKosong = await Project.create({
    user_id: woA.id,
    nama_proyek: `${TAG}Proyek_Kosong`,
    nama_venue: 'Hall Kosong E2E',
    panjang_venue: 8,
    lebar_venue: 6,
    jumlah_tamu: 50,
    anggaran: 0,
  });
  const rancanganKosong = await Design.create({
    project_id: proyekKosong.id,
    nama_rancangan: `${TAG}Rancangan_Kosong`,
  });

  // Proyek WO B (untuk uji isolasi role & authorization)
  const proyekB = await Project.create({
    user_id: woB.id,
    nama_proyek: `${TAG}Proyek_WO_B_Rahasia`,
    nama_venue: 'Venue WO B',
    panjang_venue: 10,
    lebar_venue: 8,
    jumlah_tamu: 100,
    anggaran: 3000000,
  });
  const rancanganB = await Design.create({
    project_id: proyekB.id,
    nama_rancangan: `${TAG}Rancangan_WO_B`,
  });

  const fixtures = {
    dbName: E2E_DB_NAME,
    tag: TAG,
    users: {
      woAId: woA.id,
      woBId: woB.id,
      adminId: admin.id,
    },
    decorations: {
      mejaId: dekMeja.id,
      mejaNama: dekMeja.nama_dekorasi,
      archGlbId: dekArchGlb.id,
      archGlbNama: dekArchGlb.nama_dekorasi,
      pelaminanId: dekPelaminanBesar.id,
      pelaminanNama: dekPelaminanBesar.nama_dekorasi,
      privatWoBId: dekPrivatWoB.id,
      privatWoBGambar: dekPrivatWoB.gambar,
    },
    projects: {
      proyekAId: proyekA.id,
      rancanganAId: rancanganA.id,
      proyekEstimasiId: proyekEstimasi.id,
      rancanganEstimasiId: rancanganEstimasi.id,
      proyekKosongId: proyekKosong.id,
      rancanganKosongId: rancanganKosong.id,
      proyekBId: proyekB.id,
      rancanganBId: rancanganB.id,
    },
  };

  fs.writeFileSync(fixturesPath, JSON.stringify(fixtures, null, 2), 'utf8');
  console.log(`[E2E DB] Seeded isolated database "${E2E_DB_NAME}" successfully.`);
}

async function cleanupEntitiesOnly() {
  const e2eProjects = await Project.findAll({
    where: { nama_proyek: { [Op.like]: `${TAG}%` } },
  });
  const projectIds = e2eProjects.map((p) => p.id);
  if (projectIds.length > 0) {
    const designs = await Design.findAll({ where: { project_id: { [Op.in]: projectIds } } });
    const designIds = designs.map((d) => d.id);
    if (designIds.length > 0) {
      await DesignItem.destroy({ where: { design_id: { [Op.in]: designIds } } });
      await Design3DElement.destroy({ where: { design_id: { [Op.in]: designIds } } });
      await DesignNote.destroy({ where: { design_id: { [Op.in]: designIds } } });
      await Design.destroy({ where: { id: { [Op.in]: designIds } } });
    }
    await Project.destroy({ where: { id: { [Op.in]: projectIds } } });
  }
  await Decoration.destroy({ where: { nama_dekorasi: { [Op.like]: `${TAG}%` } } });
  const regUsers = await User.findAll({
    where: { username_email: { [Op.like]: 'e2e_test_reg_%' } },
    attributes: ['id'],
  });
  const regIds = regUsers.map((u) => u.id);
  if (regIds.length > 0) {
    if (Subscription) await Subscription.destroy({ where: { user_id: { [Op.in]: regIds } } });
    await User.destroy({ where: { id: { [Op.in]: regIds } } });
  }
}

async function teardown() {
  await sequelize.authenticate();
  await cleanupEntitiesOnly();
  console.log(`[E2E DB] Cleaned up "${TAG}*" records in "${E2E_DB_NAME}".`);
}

const cmd = process.argv[2];
(async () => {
  try {
    if (cmd === 'seed') await seed();
    else if (cmd === 'teardown') await teardown();
    else throw new Error('Usage: node e2e-db.cjs <seed|teardown>');
  } finally {
    await sequelize.close();
  }
})().catch((err) => {
  console.error('[E2E DB ERROR]', err.message);
  process.exit(1);
});
