const {
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
  assertMigration013Present,
} = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment();
const fs = require('node:fs');
const path = require('node:path');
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
  Subscription,
  RecommendationUsage,
} = require('../models');
const geminiService = require('../services/gemini');
const { validateUploadedFileContent } = require('../utils/validation');
const { validasiItem2D, validasiItem3D } = require('../utils/venueBounds');
const { periksaAksesMedia } = require('../middleware/mediaAkses');
const rancanganRoutes = require('../routes/rancangan');
const dekorasiRoutes = require('../routes/dekorasi');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/rancangan', rancanganRoutes);
app.use('/api/dekorasi', dekorasiRoutes);
app.get('/uploads/:tipe/:file', periksaAksesMedia);

const TEST_PORT = 3098;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
let server;

const results = [];
function record(group, name, pass, detail) {
  results.push({ group, name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] [${group}] ${name} -> ${detail}`);
}

async function apiReq(urlPath, options = {}) {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, ok: res.ok };
}

async function runTests() {
  await assertAiValidationDbActive(sequelize);
  await assertMigration013Present(sequelize);

  const suffix = `ai_cat_${Date.now()}`;
  const hash = await bcrypt.hash('TestPass123!', 10);

  const createdUsers = [];
  const createdDecorations = [];
  const createdProjects = [];
  const generatedDiskFiles = [];

  const woFree = await User.create({
    nama: 'WO Free Uji AI',
    username_email: `wo_free_${suffix}@wedspace.test`,
    password: hash,
    role: 'wo',
  });
  const woPremium = await User.create({
    nama: 'WO Premium Uji AI',
    username_email: `wo_prem_${suffix}@wedspace.test`,
    password: hash,
    role: 'wo',
  });
  const woOther = await User.create({
    nama: 'WO Lain Uji AI',
    username_email: `wo_other_${suffix}@wedspace.test`,
    password: hash,
    role: 'wo',
  });
  createdUsers.push(woFree, woPremium, woOther);

  // Activate Premium for woPremium
  await Subscription.create({
    user_id: woPremium.id,
    plan: 'premium',
    status: 'active',
    billing_cycle: 'monthly',
    started_at: new Date(),
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  const sign = (u) => ({
    Authorization: `Bearer ${jwt.sign({ id: u.id, role: u.role, nama: u.nama, tv: 0 }, process.env.JWT_SECRET)}`,
  });
  const authFree = sign(woFree);
  const authPremium = sign(woPremium);
  const authOther = sign(woOther);

  // Seed isolated catalog records: Platform, Community, Own Private, Other WO Private
  const dekPlatform = await Decoration.create({
    nama_dekorasi: `Backdrop Rustic Kayu Platform ${suffix}`,
    kategori: 'Pelaminan',
    harga: 4500000,
    panjang: 400,
    lebar: 180,
    tinggi: 280,
    deskripsi: 'Backdrop pelaminan rustic kayu dengan bunga kering untuk venue indoor/outdoor.',
    created_by_user_id: null,
    visibility: 'public',
    is_active: true,
    model_3d_source: 'placeholder',
  });
  const dekCommunity = await Decoration.create({
    nama_dekorasi: `Meja Bundar Komunitas ${suffix}`,
    kategori: 'Meja',
    harga: 350000,
    panjang: 150,
    lebar: 150,
    tinggi: 78,
    deskripsi: 'Meja bundar perjamuan kontribusi komunitas WO.',
    created_by_user_id: woOther.id,
    visibility: 'public',
    is_active: true,
    model_3d_source: 'placeholder',
  });
  const dekPremOwnPrivate = await Decoration.create({
    nama_dekorasi: `Gapura Floral Privat Milikku ${suffix}`,
    kategori: 'Bunga',
    harga: 2200000,
    panjang: 240,
    lebar: 100,
    tinggi: 250,
    gambar: `/uploads/gambar/secret-own-${suffix}.png`,
    deskripsi: 'Gapura bunga privat milik WO Premium.',
    created_by_user_id: woPremium.id,
    visibility: 'private',
    is_active: true,
    model_3d_source: 'placeholder',
  });
  const dekOtherPrivate = await Decoration.create({
    nama_dekorasi: `Rahasia Eksklusif WO Lain ${suffix}`,
    kategori: 'Pelaminan',
    harga: 9900000,
    panjang: 350,
    lebar: 160,
    tinggi: 270,
    gambar: `/uploads/gambar/secret-other-${suffix}.png`,
    model_3d: `/uploads/model/secret-other-${suffix}.glb`,
    deskripsi: 'Aset privat rahasia milik WO lain.',
    created_by_user_id: woOther.id,
    visibility: 'private',
    is_active: true,
    model_3d_source: 'upload',
  });
  createdDecorations.push(dekPlatform, dekCommunity, dekPremOwnPrivate, dekOtherPrivate);

  // Create projects & designs
  const projPrem = await Project.create({
    user_id: woPremium.id,
    nama_proyek: `Proyek Premium ${suffix}`,
    nama_venue: 'Grand Ballroom Uji',
    panjang_venue: 16,
    lebar_venue: 12,
    jumlah_tamu: 250,
    tema: 'Rustic Elegan',
    anggaran: 20000000,
  });
  const designPrem = await Design.create({
    project_id: projPrem.id,
    nama_rancangan: 'Rancangan Utama Premium',
  });
  const projFree = await Project.create({
    user_id: woFree.id,
    nama_proyek: `Proyek Free ${suffix}`,
    nama_venue: 'Hall Free Uji',
    panjang_venue: 14,
    lebar_venue: 10,
    jumlah_tamu: 120,
    tema: 'Minimalis',
    anggaran: 10000000,
  });
  const designFree = await Design.create({
    project_id: projFree.id,
    nama_rancangan: 'Rancangan Utama Free',
  });
  createdProjects.push(projPrem, projFree);

  // Place 1 pre-existing item in designPrem to verify AI does NOT overwrite existing layout
  const preExistingItem = await DesignItem.create({
    design_id: designPrem.id,
    decoration_id: dekCommunity.id,
    posisi_x: 100,
    posisi_y: 100,
    rotasi: 0,
    jumlah: 2,
    harga_satuan_snapshot: Number(dekCommunity.harga),
  });

  const originalBuatAksi = geminiService.buatAksiAiWorkspace;

  await new Promise((resolve) => {
    server = app.listen(TEST_PORT, resolve);
  });

  try {
    // =========================================================================
    // GROUP A: CATALOG RETRIEVAL & PRIVACY
    // =========================================================================
    const katalogGeminiPrem = await geminiService.ambilKatalogUntukGemini(woPremium.id);
    const idsPrem = new Set(katalogGeminiPrem.map((d) => d.id));
    const hasPlatform = idsPrem.has(dekPlatform.id);
    const hasCommunity = idsPrem.has(dekCommunity.id);
    const hasOwnPrivate = idsPrem.has(dekPremOwnPrivate.id);
    const leaksOtherPrivate = idsPrem.has(dekOtherPrivate.id);
    const leaksRawUrls = katalogGeminiPrem.some((d) => 'gambar' in d || 'model_3d' in d);

    record(
      'Group A',
      'Catalog retrieval includes Platform, Community, Own Private and excludes Other Private',
      hasPlatform && hasCommunity && hasOwnPrivate && !leaksOtherPrivate,
      `platform=${hasPlatform}, community=${hasCommunity}, ownPrivate=${hasOwnPrivate}, otherPrivateLeaked=${leaksOtherPrivate}`
    );
    record(
      'Group A',
      'Gemini catalog payload does not expose raw private file URLs',
      !leaksRawUrls,
      `rawUrlFieldsPresent=${leaksRawUrls}`
    );

    // Invalid / unauthorized decoration_id rejected in preview
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Mencoba akses aset privat WO lain',
      aksi: [{ jenis: 'add_existing', decoration_id: dekOtherPrivate.id, posisi_x: 200, posisi_y: 200, jumlah: 1 }],
    });
    const resOtherPrivAttempt = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ prompt: 'Pakai aset privat WO lain', mode: '3d' }),
    });
    record(
      'Group A',
      'AI attempting to select another WO private decoration_id is rejected (400)',
      resOtherPrivAttempt.status === 400,
      `Status: ${resOtherPrivAttempt.status}, Pesan: ${resOtherPrivAttempt.data?.pesan}`
    );

    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Mencoba ID fiktif',
      aksi: [{ jenis: 'add_existing', decoration_id: 99999999, posisi_x: 200, posisi_y: 200, jumlah: 1 }],
    });
    const resFakeId = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ prompt: 'Pakai ID palsu', mode: '3d' }),
    });
    record(
      'Group A',
      'AI inventing nonexistent decoration_id is rejected (400)',
      resFakeId.status === 400,
      `Status: ${resFakeId.status}`
    );

    // =========================================================================
    // GROUP B & E: CATALOG SELECTION + PREVIEW + CONFIRMED APPLY + NO OVERWRITE
    // =========================================================================
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Memilih backdrop rustic dari platform dan gapura privat milik WO.',
      aksi: [
        {
          jenis: 'add_existing',
          decoration_id: dekPlatform.id,
          posisi_x: 600,
          posisi_y: 120,
          rotasi: 0,
          jumlah: 1,
          alasan: 'Cocok dengan tema rustic elegan.',
        },
        {
          jenis: 'add_existing',
          decoration_id: dekPremOwnPrivate.id,
          posisi_x: 300,
          posisi_y: 500,
          rotasi: 90,
          jumlah: 1,
          alasan: 'Menggunakan aset privat Katalog Saya milik WO.',
        },
      ],
    });

    const countItemsBeforePreview = await DesignItem.count({ where: { design_id: designPrem.id } });
    const resPreviewCat = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ prompt: 'Tambahkan backdrop rustic dan gapura floral saya', mode: '3d' }),
    });
    const countItemsAfterPreview = await DesignItem.count({ where: { design_id: designPrem.id } });
    const previewItems = resPreviewCat.data?.data?.items || [];
    const proposalIdCat = resPreviewCat.data?.data?.proposal_id;

    record(
      'Group B',
      'Catalog selection returns real asset_ids, catalog_source, and real prices',
      resPreviewCat.status === 200 &&
        previewItems.length === 2 &&
        previewItems[0].asset_id === dekPlatform.id &&
        previewItems[0].catalog_source === 'platform' &&
        previewItems[1].asset_id === dekPremOwnPrivate.id &&
        previewItems[1].catalog_source === 'katalog_saya',
      `Status=${resPreviewCat.status}, items=${previewItems.length}, sources=${previewItems.map((i) => i.catalog_source).join(',')}`
    );
    record(
      'Group E',
      'Preview does NOT mutate active design before user confirmation',
      countItemsBeforePreview === 1 && countItemsAfterPreview === 1,
      `Items before=${countItemsBeforePreview}, after preview=${countItemsAfterPreview}`
    );

    // User clicks "Terapkan ke Denah"
    const resApplyCat = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/apply`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ proposal_id: proposalIdCat }),
    });
    const countItemsAfterApply = await DesignItem.count({ where: { design_id: designPrem.id } });
    const preExistingStillThere = Boolean(await DesignItem.findByPk(preExistingItem.id));

    record(
      'Group E',
      'Confirmed apply inserts approved items and preserves existing layout',
      resApplyCat.status === 200 && countItemsAfterApply === 3 && preExistingStillThere,
      `Status=${resApplyCat.status}, itemsAfterApply=${countItemsAfterApply}, preExistingKept=${preExistingStillThere}`
    );

    // Duplicate apply prevention
    const usageCountBeforeRetry = await RecommendationUsage.count({ where: { project_id: projPrem.id } });
    const resRetryApply = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/apply`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ proposal_id: proposalIdCat }),
    });
    const countItemsAfterRetry = await DesignItem.count({ where: { design_id: designPrem.id } });
    const usageCountAfterRetry = await RecommendationUsage.count({ where: { project_id: projPrem.id } });

    record(
      'Group E',
      'Duplicate apply does not duplicate objects or consume extra quota',
      resRetryApply.status === 200 &&
        resRetryApply.data?.data?.already_applied === true &&
        countItemsAfterRetry === 3 &&
        usageCountBeforeRetry === usageCountAfterRetry,
      `already_applied=${resRetryApply.data?.data?.already_applied}, items=${countItemsAfterRetry}, usage=${usageCountBeforeRetry}->${usageCountAfterRetry}`
    );

    // =========================================================================
    // GROUP C, F, G, I: CUSTOM ASSET GENERATION + KATALOG SAYA + COST + PRIVACY
    // =========================================================================
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Belum ada gazebo kristal di katalog; mengusulkan pembuatan aset custom parametrik.',
      aksi: [
        {
          jenis: 'create_and_add',
          posisi_x: 700,
          posisi_y: 450,
          rotasi: 0,
          jumlah: 1,
          alasan: 'Tidak tersedia aset gazebo kristal di katalog terotorisasi.',
          custom_dekorasi: {
            nama_dekorasi: `Gazebo Kristal Custom ${suffix}`,
            kategori: 'Photobooth',
            panjang: 260,
            lebar: 180,
            tinggi: 260,
            warna_utama: '#D4AF37',
            gaya: 'Luxury',
            material: 'Akrilik & Logam Emas',
            deskripsi: 'Gazebo kristal khusus area foto VIP.',
          },
        },
      ],
    });

    const resPreviewCustom = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ prompt: 'Buatkan gazebo kristal emas untuk area VIP', allow_custom: true, mode: '3d' }),
    });
    const customProposalItem = resPreviewCustom.data?.data?.items?.[0];
    const proposalIdCustom = resPreviewCustom.data?.data?.proposal_id;

    record(
      'Group C',
      'Custom proposal has asset_id=null, harga_referensi=null, generation_status=requires_asset_generation',
      resPreviewCustom.status === 200 &&
        customProposalItem?.source === 'custom' &&
        customProposalItem?.asset_id === null &&
        customProposalItem?.harga_referensi === null &&
        customProposalItem?.generation_status === 'requires_asset_generation',
      `asset_id=${customProposalItem?.asset_id}, harga=${customProposalItem?.harga_referensi}, status=${customProposalItem?.generation_status}`
    );

    // Confirm apply -> creates real .glb & .png + private Decoration in Katalog Saya
    const resApplyCustom = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/apply`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ proposal_id: proposalIdCustom }),
    });
    const createdCustom = resApplyCustom.data?.data?.created_custom_assets?.[0];
    let dbCustomDek = null;
    let glbValid = false;
    let pngValid = false;
    let glbHasBinChunk = false;

    if (createdCustom?.id) {
      dbCustomDek = await Decoration.findByPk(createdCustom.id);
      createdDecorations.push(dbCustomDek);
      if (dbCustomDek?.model_3d) {
        const glbPath = path.join(__dirname, '..', '..', dbCustomDek.model_3d.replace(/^\/+/, ''));
        generatedDiskFiles.push(glbPath);
        glbValid = validateUploadedFileContent(glbPath, 'model_3d').ok;
        if (fs.existsSync(glbPath)) {
          const buf = fs.readFileSync(glbPath);
          glbHasBinChunk = buf.length > 100 && buf.toString('ascii', 0, 4) === 'glTF' && buf.includes(Buffer.from('BIN\0'));
        }
      }
      if (dbCustomDek?.gambar) {
        const pngPath = path.join(__dirname, '..', '..', dbCustomDek.gambar.replace(/^\/+/, ''));
        generatedDiskFiles.push(pngPath);
        pngValid = validateUploadedFileContent(pngPath, 'image').ok;
      }
    }

    record(
      'Group C',
      'Real GLB 3D mesh and PNG 2D preview generated, validated, saved privately to Katalog Saya',
      resApplyCustom.status === 200 &&
        Boolean(dbCustomDek) &&
        dbCustomDek.created_by_user_id === woPremium.id &&
        dbCustomDek.visibility === 'private' &&
        dbCustomDek.model_3d_source === 'upload' &&
        dbCustomDek.harga === 0 &&
        glbValid &&
        glbHasBinChunk &&
        pngValid,
      `dekId=${dbCustomDek?.id}, owner=${dbCustomDek?.created_by_user_id}, vis=${dbCustomDek?.visibility}, harga=${dbCustomDek?.harga}, glbValid=${glbValid}, glbBin=${glbHasBinChunk}, pngValid=${pngValid}`
    );

    // Appears in owner's Katalog Saya with signed media URLs
    const resMine = await apiReq('/api/dekorasi?scope=mine', { headers: authPremium });
    const foundInMine = (resMine.data?.data || []).find((d) => d.id === dbCustomDek?.id);
    record(
      'Group C',
      'New custom asset appears in owner Katalog Saya with signed private URLs',
      resMine.status === 200 && Boolean(foundInMine) && Boolean(foundInMine?.gambar_signed_url) && Boolean(foundInMine?.model_3d_signed_url),
      `found=${Boolean(foundInMine)}, signedImg=${Boolean(foundInMine?.gambar_signed_url)}, signedGlb=${Boolean(foundInMine?.model_3d_signed_url)}`
    );

    // Regression check: GET /scene3d must sign private custom asset URLs so Workspace 3D GLTFLoader gets 200
    const resScene3d = await apiReq(`/api/rancangan/${designPrem.id}/scene3d`, { headers: authPremium });
    const sceneCustomItem = (resScene3d.data?.data?.DesignItems || []).find(
      (di) => di.decoration_id === dbCustomDek?.id
    );
    const sceneSignedGlbUrl = sceneCustomItem?.Decoration?.model_3d_signed_url;
    const resSceneGlbFetch = sceneSignedGlbUrl ? await fetch(`${BASE_URL}${sceneSignedGlbUrl}`) : { status: 0 };
    record(
      'Group C',
      'Workspace 3D GET /scene3d returns signed private GLB/PNG URLs and loads with HTTP 200',
      resScene3d.status === 200 &&
        Boolean(sceneSignedGlbUrl && sceneSignedGlbUrl.includes('mt=')) &&
        Boolean(sceneCustomItem?.Decoration?.gambar_signed_url?.includes('mt=')) &&
        resSceneGlbFetch.status === 200,
      `sceneStatus=${resScene3d.status}, signedGlb=${Boolean(sceneSignedGlbUrl?.includes('mt='))}, glbFetch=${resSceneGlbFetch.status}`
    );

    // Cancellation path: previewing a custom asset without applying (user clicks Batal) persists zero items & zero custom assets
    const itemsBeforeCancel = await DesignItem.count({ where: { design_id: designPrem.id } });
    const decsBeforeCancel = await Decoration.count({ where: { created_by_user_id: woPremium.id } });
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Usulan aset custom yang akan dibatalkan.',
      aksi: [
        {
          jenis: 'create_and_add',
          posisi_x: 300,
          posisi_y: 300,
          rotasi: 0,
          jumlah: 1,
          alasan: 'Uji pembatalan preview.',
          custom_dekorasi: {
            nama_dekorasi: `Aset Dibatalkan ${suffix}`,
            kategori: 'Backdrop',
            panjang: 250,
            lebar: 100,
            tinggi: 240,
          },
        },
      ],
    });
    const resCancelPreview = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ prompt: 'Backdrop custom yang akan dibatalkan', mode: '3d' }),
    });
    const itemsAfterCancel = await DesignItem.count({ where: { design_id: designPrem.id } });
    const decsAfterCancel = await Decoration.count({ where: { created_by_user_id: woPremium.id } });
    record(
      'Group E',
      'Cancelling preview (no apply) inserts zero design items and persists zero custom assets',
      resCancelPreview.status === 200 &&
        itemsAfterCancel === itemsBeforeCancel &&
        decsAfterCancel === decsBeforeCancel,
      `previewStatus=${resCancelPreview.status}, items=${itemsBeforeCancel}->${itemsAfterCancel}, customDecs=${decsBeforeCancel}->${decsAfterCancel}`
    );

    // Privacy checks (Group I): WO Other cannot see in community, cannot GET /:id, cannot download private files
    const resCommOther = await apiReq('/api/dekorasi?scope=community', { headers: authOther });
    const leakedInCommunity = (resCommOther.data?.data || []).some((d) => d.id === dbCustomDek?.id);
    const resDetailOther = await apiReq(`/api/dekorasi/${dbCustomDek?.id}`, { headers: authOther });
    const resGlbOther = await fetch(`${BASE_URL}${dbCustomDek?.model_3d}`, { headers: authOther });
    const resGlbOwner = await fetch(`${BASE_URL}${foundInMine?.model_3d_signed_url}`);

    record(
      'Group I',
      'Private custom asset & GLB file blocked for other WO (403) and accessible to owner (200)',
      !leakedInCommunity && resDetailOther.status === 403 && resGlbOther.status === 403 && resGlbOwner.status === 200,
      `inComm=${leakedInCommunity}, detailOther=${resDetailOther.status}, glbOther=${resGlbOther.status}, glbOwner=${resGlbOwner.status}`
    );

    // Cross-user proposal apply blocked
    const resCrossApply = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/apply`, {
      method: 'POST',
      headers: authOther,
      body: JSON.stringify({ proposal_id: proposalIdCustom }),
    });
    record(
      'Group I',
      'Cross-user AI proposal apply blocked (403)',
      resCrossApply.status === 403,
      `Status=${resCrossApply.status}`
    );

    // Group F: 2D & 3D bounds consistency
    const appliedCustomDesignItem = await DesignItem.findOne({
      where: { design_id: designPrem.id, decoration_id: dbCustomDek?.id },
    });
    const cek2d = validasiItem2D(appliedCustomDesignItem, dbCustomDek, projPrem);
    const cek3d = validasiItem3D(appliedCustomDesignItem, dbCustomDek, projPrem);
    record(
      'Group F',
      'Placed custom asset passes both 2D and 3D venue bounds validation consistently',
      cek2d.ok && cek3d.ok,
      `2D=${cek2d.ok}, 3D=${cek3d.ok}`
    );

    // Group G: Cost estimation accuracy (real catalog prices used, custom asset price not fabricated)
    const resEstimasi = await apiReq(`/api/rancangan/${designPrem.id}/estimasi`, { headers: authPremium });
    const estData = resEstimasi.data?.data;
    // Expected total = (2 * 350,000 community) + (1 * 4,500,000 platform) + (1 * 2,200,000 own private) + (1 * 0 custom) = 7,400,000
    const expectedTotal = 2 * 350000 + 4500000 + 2200000;
    const customEstRow = (estData?.detail_biaya || []).find((r) => r.decoration_id === dbCustomDek?.id);
    record(
      'Group G',
      'Cost estimation uses real catalog prices and flags custom asset price as unspecified without corrupting budget',
      resEstimasi.status === 200 &&
        estData?.total_estimasi === expectedTotal &&
        customEstRow?.harga_satuan === 0 &&
        customEstRow?.harga_belum_ditentukan === true &&
        estData?.ringkasan?.jumlah_item_tanpa_harga === 1,
      `total=${estData?.total_estimasi} (expected ${expectedTotal}), customUnspecified=${customEstRow?.harga_belum_ditentukan}, countUnspecified=${estData?.ringkasan?.jumlah_item_tanpa_harga}`
    );

    // =========================================================================
    // GROUP D: WALL AND DOOR STRUCTURAL HANDLING
    // =========================================================================
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Menambahkan tembok partisi dan pintu masuk pada tembok induk.',
      aksi: [
        {
          jenis: 'add_structure',
          temp_id: 'wall_main_test',
          struktur: {
            tipe: 'wall',
            label: 'Tembok Partisi Uji',
            geometry_data: { startX: -3, startZ: -3, endX: 3, endZ: -3, height: 3.0, thickness: 0.15 },
          },
        },
        {
          jenis: 'add_structure',
          parent_id: 'wall_main_test',
          struktur: {
            tipe: 'door',
            label: 'Pintu Utama Uji',
            geometry_data: { width: 1.4, height: 2.2, offsetRatio: 0.5 },
          },
        },
      ],
    });

    const resPreviewStr = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ prompt: 'Tambahkan tembok partisi dan pintu utama', mode: '3d' }),
    });
    const resApplyStr = await apiReq(`/api/rancangan/${designPrem.id}/ai-asset/apply`, {
      method: 'POST',
      headers: authPremium,
      body: JSON.stringify({ proposal_id: resPreviewStr.data?.data?.proposal_id }),
    });
    const resScene = await apiReq(`/api/rancangan/${designPrem.id}/scene3d`, { headers: authPremium });
    const els = resScene.data?.data?.Design3DElements || [];
    const wallEl = els.find((e) => e.element_type === 'wall' && e.name === 'Tembok Partisi Uji');
    const doorEl = els.find((e) => e.element_type === 'door' && e.name === 'Pintu Utama Uji');

    record(
      'Group D',
      'Walls and doors use Design3DElement with valid parent_id wall-door relationship',
      resApplyStr.status === 200 && Boolean(wallEl) && Boolean(doorEl) && doorEl.parent_id === wallEl.id,
      `wallId=${wallEl?.id}, doorId=${doorEl?.id}, door.parent_id=${doorEl?.parent_id}`
    );

    // =========================================================================
    // GROUP H: SUBSCRIPTION ENTITLEMENTS & WEEKLY QUOTA PROTECTION
    // =========================================================================
    // Free user requesting custom asset: preview marks requires_premium, apply returns 403 ENTITLEMENT_REQUIRED
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Usulan custom untuk user Free',
      aksi: [
        {
          jenis: 'create_and_add',
          posisi_x: 300,
          posisi_y: 300,
          jumlah: 1,
          custom_dekorasi: {
            nama_dekorasi: 'Gazebo Free Ditolak',
            kategori: 'Photobooth',
            panjang: 200,
            lebar: 150,
            tinggi: 220,
          },
        },
      ],
    });

    const resFreePreview = await apiReq(`/api/rancangan/${designFree.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authFree,
      body: JSON.stringify({ prompt: 'Buat gazebo custom', allow_custom: true, mode: '3d' }),
    });
    const freeItem = resFreePreview.data?.data?.items?.[0];
    const resFreeApplyCustom = await apiReq(`/api/rancangan/${designFree.id}/ai-asset/apply`, {
      method: 'POST',
      headers: authFree,
      body: JSON.stringify({ proposal_id: resFreePreview.data?.data?.proposal_id }),
    });
    const resFreeLegacyCustom = await apiReq(`/api/rancangan/${designFree.id}/ai-asset`, {
      method: 'POST',
      headers: authFree,
      body: JSON.stringify({ prompt: 'Bypass custom via legacy endpoint', allow_custom: true, mode: '3d' }),
    });

    record(
      'Group H',
      'Free user blocked from custom asset generation on both preview/apply and legacy endpoints (403)',
      resFreePreview.status === 200 &&
        freeItem?.generation_status === 'requires_premium' &&
        resFreeApplyCustom.status === 403 &&
        resFreeApplyCustom.data?.code === 'ENTITLEMENT_REQUIRED' &&
        resFreeLegacyCustom.status === 403 &&
        resFreeLegacyCustom.data?.code === 'ENTITLEMENT_REQUIRED',
      `previewStatus=${freeItem?.generation_status}, apply=${resFreeApplyCustom.status}, legacy=${resFreeLegacyCustom.status}`
    );

    // Free user weekly quota = 3 per project per week (1 already used by resFreePreview above)
    geminiService.buatAksiAiWorkspace = async () => ({
      sumber: 'mock_ai',
      ringkasan: 'Pilih platform catalog',
      aksi: [{ jenis: 'add_existing', decoration_id: dekPlatform.id, posisi_x: 200, posisi_y: 200, jumlah: 1 }],
    });
    const rQ2 = await apiReq(`/api/rancangan/${designFree.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authFree,
      body: JSON.stringify({ prompt: 'Backdrop 2', mode: '2d' }),
    });
    const rQ3 = await apiReq(`/api/rancangan/${designFree.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authFree,
      body: JSON.stringify({ prompt: 'Backdrop 3', mode: '2d' }),
    });
    const rQ4 = await apiReq(`/api/rancangan/${designFree.id}/ai-asset/preview`, {
      method: 'POST',
      headers: authFree,
      body: JSON.stringify({ prompt: 'Backdrop 4 harus ditolak', mode: '2d' }),
    });
    record(
      'Group H',
      'Free weekly AI quota (3/week/project) enforced strictly on 4th request (403)',
      rQ2.status === 200 && rQ3.status === 200 && rQ4.status === 403,
      `req2=${rQ2.status}, req3=${rQ3.status}, req4=${rQ4.status}`
    );
  } finally {
    geminiService.buatAksiAiWorkspace = originalBuatAksi;
    if (server) server.close();

    // Clean up all test records & generated disk files (never leave artifacts in DB or uploads)
    for (const f of generatedDiskFiles) {
      if (f && fs.existsSync(f)) fs.unlinkSync(f);
    }
    for (const p of createdProjects) {
      await RecommendationUsage.destroy({ where: { project_id: p.id } }).catch(() => {});
      const designs = await Design.findAll({ where: { project_id: p.id } });
      for (const d of designs) {
        await DesignItem.destroy({ where: { design_id: d.id } }).catch(() => {});
        await Design3DElement.destroy({ where: { design_id: d.id } }).catch(() => {});
        await DesignStructure.destroy({ where: { design_id: d.id } }).catch(() => {});
      }
      await Design.destroy({ where: { project_id: p.id } }).catch(() => {});
      await Project.destroy({ where: { id: p.id } }).catch(() => {});
    }
    for (const dek of createdDecorations) {
      if (dek?.id) await Decoration.destroy({ where: { id: dek.id } }).catch(() => {});
    }
    for (const u of createdUsers) {
      await Subscription.destroy({ where: { user_id: u.id } }).catch(() => {});
      await User.destroy({ where: { id: u.id } }).catch(() => {});
    }
    await sequelize.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log('\n===============================================================');
  console.log(`AI CATALOG & CUSTOM ASSET SUITE: ${passed} PASS, ${failed} FAIL (${results.length} total)`);
  console.log('===============================================================');
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
