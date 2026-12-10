const { Op } = require('sequelize');
const {
  Decoration,
  DesignItem,
  Design3DElement,
  DesignStructure,
} = require('../models');
const {
  bisaMenggunakanDekorasi,
  attachSignedMediaUrls,
} = require('./dekorasiAuth');
const { klasifikasiSumberKatalog } = require('./gemini');
const { createCustomDecorationAsset, safeUnlink } = require('./customAssetGenerator');
const {
  isFiniteNumber,
  normalisasiRotasi,
  hitungBatasPosisi2D,
  ambilDimensiVenue,
  validasiItem2D,
  validasiWall3D,
  validasiOpening3D,
  validasiOverlapBukaan3D,
} = require('../utils/venueBounds');

class AiActionValidationError extends Error {
  constructor(message, statusCode = 400, code = 'AI_ACTION_INVALID') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function clampWallCoord(val, halfSpan, thickness) {
  const safeHalf = Math.max(0, Math.floor(Math.max(0, halfSpan - thickness / 2) * 10000) / 10000);
  return Number(Math.max(-safeHalf, Math.min(safeHalf, val)).toFixed(4));
}

function clampPlacement2D(rawX, rawY, panjangCm, lebarCm, rotasiDeg, venueWidthCm, venueHeightCm) {
  const rot = normalisasiRotasi(rotasiDeg || 0);
  const bounds = hitungBatasPosisi2D(panjangCm, lebarCm, rot, venueWidthCm, venueHeightCm);
  if (bounds.melebihiVenue) {
    return {
      ok: false,
      pesan: `Dimensi objek (${panjangCm}×${lebarCm} cm) pada rotasi ${rot}° melebihi ukuran venue (${venueWidthCm / 100}m × ${venueHeightCm / 100}m).`,
    };
  }
  const fallbackX = Math.round((bounds.minX + bounds.maxX) / 2);
  const fallbackY = Math.round((bounds.minY + bounds.maxY) / 2);
  const px = isFiniteNumber(rawX)
    ? Math.round(Math.max(bounds.minX, Math.min(Number(rawX), bounds.maxX)))
    : fallbackX;
  const py = isFiniteNumber(rawY)
    ? Math.round(Math.max(bounds.minY, Math.min(Number(rawY), bounds.maxY)))
    : fallbackY;

  return { ok: true, posisi_x: px, posisi_y: py, rotasi: rot };
}

function buildWallGeometryFromAction(act, s, venueW, venueD, venueWCm, venueDCm) {
  if (
    s.geometry_data &&
    isFiniteNumber(s.geometry_data.startX) &&
    isFiniteNumber(s.geometry_data.startZ) &&
    isFiniteNumber(s.geometry_data.endX) &&
    isFiniteNumber(s.geometry_data.endZ)
  ) {
    const g = s.geometry_data;
    const thickness = isFiniteNumber(g.thickness) ? Number(g.thickness) : 0.15;
    const height = isFiniteNumber(g.height) ? Number(g.height) : 3.0;
    return {
      startX: Number(g.startX),
      startZ: Number(g.startZ),
      endX: Number(g.endX),
      endZ: Number(g.endZ),
      height,
      thickness,
      length: Number(Math.hypot(Number(g.endX) - Number(g.startX), Number(g.endZ) - Number(g.startZ)).toFixed(2)),
    };
  }

  const panjangM = Math.max(0.5, Math.min(venueW - 0.3, (isFiniteNumber(s.panjang) ? Number(s.panjang) : 300) / 100));
  const tebalM = Math.max(0.08, Math.min(0.6, (isFiniteNumber(s.tebal) ? Number(s.tebal) : 15) / 100));
  const tinggiM = Math.max(0.5, Math.min(6, (isFiniteNumber(s.tinggi) ? Number(s.tinggi) : 300) / 100));
  const rotRad = (((isFiniteNumber(act.rotasi) ? Number(act.rotasi) : 0) % 360) * Math.PI) / 180;
  const rawStartX = -venueW / 2 + (isFiniteNumber(act.posisi_x) ? Number(act.posisi_x) : venueWCm / 2 - panjangM * 50) / 100;
  const rawStartZ = -venueD / 2 + (isFiniteNumber(act.posisi_y) ? Number(act.posisi_y) : venueDCm / 2) / 100;
  const startX = clampWallCoord(rawStartX, venueW / 2, tebalM);
  const startZ = clampWallCoord(rawStartZ, venueD / 2, tebalM);
  const endX = clampWallCoord(startX + panjangM * Math.cos(rotRad), venueW / 2, tebalM);
  const endZ = clampWallCoord(startZ + panjangM * Math.sin(rotRad), venueD / 2, tebalM);

  return {
    startX,
    startZ,
    endX,
    endZ,
    height: Number(tinggiM.toFixed(2)),
    thickness: Number(tebalM.toFixed(2)),
    length: Number(Math.hypot(endX - startX, endZ - startZ).toFixed(2)),
  };
}

/**
 * Validates raw AI actions against authorized catalog records, venue bounds,
 * wall/door structural rules, and subscription entitlements, returning a structured
 * preview proposal WITHOUT mutating the database.
 */
function buildValidatedProposal({
  daftarAksi = [],
  katalogMap,
  existingWalls = [],
  proyek,
  mode = '3d',
  allowCustomRequested = true,
  canGenerateCustom = false,
  user = null,
}) {
  const venue = ambilDimensiVenue(proyek);
  if (!venue.ok) {
    throw new AiActionValidationError(venue.pesan, 400);
  }
  const { venueW, venueD, venueWidthCm: venueWCm, venueHeightCm: venueDCm } = venue;

  // Track known walls (existing + proposed in this batch) for door/window validation
  const wallTracker = new Map();
  let lastWallMeta = null;
  for (const ew of existingWalls) {
    const check = validasiWall3D(ew, venueW, venueD);
    const g = ew.geometry_data || {};
    const fallbackLen = Math.max(0.2, Math.hypot((g.endX ?? 3) - (g.startX ?? 0), (g.endZ ?? 0) - (g.startZ ?? 0)));
    const metrics = check.ok
      ? check.wallMetrics
      : { length: fallbackLen, height: Number(g.height || 3), thickness: Number(g.thickness || 0.15) };
    const meta = { key: String(ew.id), name: ew.name, metrics, isExisting: true };
    wallTracker.set(String(ew.id), meta);
    lastWallMeta = meta;
  }

  const items = [];
  let proposalIndex = 0;

  for (const act of daftarAksi) {
    if (!act || !['add_existing', 'create_and_add', 'add_structure'].includes(act.jenis)) {
      throw new AiActionValidationError(`Jenis aksi AI tidak valid: "${act?.jenis || 'kosong'}".`, 400);
    }

    if (act.jenis === 'add_existing') {
      const dekId = Number(act.decoration_id);
      const dek = Number.isInteger(dekId) ? katalogMap.get(dekId) : null;
      if (!dek) {
        throw new AiActionValidationError(
          `Dekorasi dengan ID ${act.decoration_id} tidak ditemukan atau tidak dapat diakses.`,
          400
        );
      }

      const clamped = clampPlacement2D(
        act.posisi_x,
        act.posisi_y,
        Number(dek.panjang || 100),
        Number(dek.lebar || 100),
        act.rotasi,
        venueWCm,
        venueDCm
      );
      if (!clamped.ok) {
        throw new AiActionValidationError(clamped.pesan, 400);
      }

      const jml = Math.max(1, Math.min(200, Math.round(Number(act.jumlah || 1))));
      const dekJson = typeof dek.toJSON === 'function' ? dek.toJSON() : { ...dek };
      if (user) attachSignedMediaUrls(dekJson, user);

      const dimW = Number(dek.panjang || 100);
      const dimD = Number(dek.lebar || 100);
      const dimH = Number(dek.tinggi || 100);
      const pos3dX = Number((-venueW / 2 + clamped.posisi_x / 100 + dimW / 200).toFixed(3));
      const pos3dZ = Number((-venueD / 2 + clamped.posisi_y / 100 + dimD / 200).toFixed(3));

      items.push({
        index: proposalIndex++,
        jenis: 'add_existing',
        item_type: 'decoration',
        source: 'catalog',
        asset_id: dek.id,
        name: dek.nama_dekorasi,
        kategori: dek.kategori,
        catalog_source: klasifikasiSumberKatalog(dek, user?.id),
        generation_status: 'ready',
        harga_referensi: Number(dek.harga || 0),
        harga_belum_ditentukan: Number(dek.harga || 0) === 0,
        dimensions: { panjang: dimW, lebar: dimD, tinggi: dimH },
        has_2d_image: Boolean(dek.gambar),
        has_3d_model: Boolean(dek.model_3d || dek.library_model_id),
        model_3d_source: dek.model_3d_source || 'placeholder',
        gambar: dekJson.gambar || null,
        gambar_signed_url: dekJson.gambar_signed_url || null,
        quantity: jml,
        placement: {
          workspace: mode,
          posisi_x: clamped.posisi_x,
          posisi_y: clamped.posisi_y,
          rotasi: clamped.rotasi,
          position_3d: { x: pos3dX, y: 0, z: pos3dZ },
          scale: 1,
        },
        reason: act.alasan || 'Dipilih dari katalog resmi WedSpace.',
      });
    } else if (act.jenis === 'create_and_add') {
      if (!allowCustomRequested || !act.custom_dekorasi) {
        throw new AiActionValidationError(
          'Aksi pembuatan dekorasi custom tidak diizinkan atau data custom_dekorasi kosong.',
          400
        );
      }

      const c = act.custom_dekorasi;
      const panjang = Math.max(20, Math.min(2000, Number(c.panjang || 150)));
      const lebar = Math.max(20, Math.min(2000, Number(c.lebar || 100)));
      const tinggi = Math.max(5, Math.min(600, Number(c.tinggi || 150)));

      const clamped = clampPlacement2D(
        act.posisi_x,
        act.posisi_y,
        panjang,
        lebar,
        act.rotasi,
        venueWCm,
        venueDCm
      );
      if (!clamped.ok) {
        throw new AiActionValidationError(clamped.pesan, 400);
      }

      const jml = Math.max(1, Math.min(200, Math.round(Number(act.jumlah || 1))));
      const pos3dX = Number((-venueW / 2 + clamped.posisi_x / 100 + panjang / 200).toFixed(3));
      const pos3dZ = Number((-venueD / 2 + clamped.posisi_y / 100 + lebar / 200).toFixed(3));

      items.push({
        index: proposalIndex++,
        jenis: 'create_and_add',
        item_type: 'decoration',
        source: 'custom',
        asset_id: null, // Never assign an asset ID before actual generation & persistence succeed
        name: String(c.nama_dekorasi || 'Dekorasi Custom AI').trim().slice(0, 120),
        kategori: String(c.kategori || 'Aksesoris').trim().slice(0, 60),
        catalog_source: 'katalog_saya_baru',
        generation_status: canGenerateCustom ? 'requires_asset_generation' : 'requires_premium',
        generation_method: 'parametric_glb_and_png',
        harga_referensi: null, // Never fabricate a market price for custom assets
        harga_belum_ditentukan: true,
        dimensions: { panjang, lebar, tinggi },
        has_2d_image: true,
        has_3d_model: true,
        model_3d_source: 'upload',
        quantity: jml,
        custom_spec: {
          nama_dekorasi: String(c.nama_dekorasi || 'Dekorasi Custom AI').trim().slice(0, 120),
          kategori: String(c.kategori || 'Aksesoris').trim().slice(0, 60),
          panjang,
          lebar,
          tinggi,
          warna_utama: c.warna_utama || null,
          gaya: c.gaya || '',
          material: c.material || '',
          deskripsi: c.deskripsi || '',
        },
        placement: {
          workspace: mode,
          posisi_x: clamped.posisi_x,
          posisi_y: clamped.posisi_y,
          rotasi: clamped.rotasi,
          position_3d: { x: pos3dX, y: 0, z: pos3dZ },
          scale: 1,
        },
        reason:
          act.alasan ||
          'Belum tersedia aset katalog yang cocok; diusulkan pembuatan aset 3D parametrik privat ke Katalog Saya.',
      });
    } else if (act.jenis === 'add_structure') {
      const s = act.struktur;
      if (!s || typeof s !== 'object') {
        throw new AiActionValidationError('Data struktur AI kosong atau tidak valid.', 400);
      }
      if (!['wall', 'door', 'window'].includes(s.tipe)) {
        throw new AiActionValidationError(
          `Tipe struktur AI tidak didukung: "${s.tipe}". Gunakan wall, door, atau window.`,
          400
        );
      }

      const tipe = s.tipe;
      const label = String(
        s.label || (tipe === 'door' ? 'Pintu AI' : tipe === 'window' ? 'Jendela AI' : 'Tembok AI')
      ).slice(0, 120);
      const tempId = act.temp_id || s.temp_id || (tipe === 'wall' ? `ai_wall_${proposalIndex}` : null);

      if (tipe === 'wall') {
        const geo = buildWallGeometryFromAction(act, s, venueW, venueD, venueWCm, venueDCm);
        const cekWall = validasiWall3D({ element_type: 'wall', name: label, geometry_data: geo }, venueW, venueD);
        if (!cekWall.ok) {
          throw new AiActionValidationError(cekWall.pesan, 400);
        }

        const meta = { key: tempId, name: label, metrics: cekWall.wallMetrics, isExisting: false };
        wallTracker.set(String(tempId), meta);
        lastWallMeta = meta;

        items.push({
          index: proposalIndex++,
          jenis: 'add_structure',
          item_type: 'wall',
          source: 'structure',
          asset_id: null,
          name: label,
          kategori: 'Struktur',
          generation_status: 'ready',
          dimensions: {
            panjang: Math.round(cekWall.wallMetrics.length * 100),
            tebal: Math.round(geo.thickness * 100),
            tinggi: Math.round(geo.height * 100),
          },
          quantity: 1,
          placement: {
            workspace: mode,
            temp_id: tempId,
            geometry_data: geo,
            material_data: s.material_data || { color: s.warna || '#F3EFEA', roughness: 0.72, texturePreset: 'plaster' },
            warna: s.warna || '#EFE7DD',
          },
          reason: act.alasan || 'Menambahkan elemen struktural tembok ke denah venue.',
        });
      } else {
        const requestedParent = act.parent_id ?? s.parent_id ?? null;
        let hostMeta = null;
        let autoWallNeeded = false;

        if (requestedParent !== null && requestedParent !== undefined && String(requestedParent).trim() !== '') {
          hostMeta = wallTracker.get(String(requestedParent)) || null;
          if (!hostMeta) {
            throw new AiActionValidationError(
              `${label}: tembok induk (parent_id: "${requestedParent}") tidak ditemukan.`,
              400
            );
          }
        } else if (lastWallMeta) {
          hostMeta = lastWallMeta;
        } else {
          autoWallNeeded = true;
          const rawLenM = Math.max(2.6, Math.min(venueW - 0.4, ((isFiniteNumber(s.panjang) ? Number(s.panjang) : 140) / 100) + 1.6));
          hostMeta = {
            key: `auto_wall_${proposalIndex}`,
            name: 'Tembok Induk AI',
            metrics: { length: rawLenM, height: 3.0, thickness: 0.15 },
            isExisting: false,
          };
        }

        const gOp = s.geometry_data || {};
        const toMeters = (v, defM) => {
          if (!isFiniteNumber(v)) return defM;
          const n = Number(v);
          return n > 10 ? Number((n / 100).toFixed(2)) : n;
        };
        const width = isFiniteNumber(gOp.width) ? Number(gOp.width) : toMeters(s.panjang, tipe === 'door' ? 1.2 : 1.4);
        const height = isFiniteNumber(gOp.height) ? Number(gOp.height) : toMeters(s.tinggi, tipe === 'door' ? 2.15 : 1.2);
        const offsetRatio = isFiniteNumber(gOp.offsetRatio) ? Number(gOp.offsetRatio) : 0.5;
        const sillHeight = tipe === 'window' ? (isFiniteNumber(gOp.sillHeight) ? Number(gOp.sillHeight) : 0.9) : 0;

        const opGeo = tipe === 'door'
          ? { width, height, offsetRatio, openDirection: gOp.openDirection || 'in' }
          : { width, height, sillHeight, offsetRatio };

        const cekOp = validasiOpening3D({ element_type: tipe, name: label, geometry_data: opGeo }, hostMeta.metrics);
        if (!cekOp.ok) {
          throw new AiActionValidationError(cekOp.pesan, 400);
        }

        items.push({
          index: proposalIndex++,
          jenis: 'add_structure',
          item_type: tipe,
          source: 'structure',
          asset_id: null,
          name: label,
          kategori: 'Struktur',
          generation_status: 'ready',
          dimensions: {
            panjang: Math.round(width * 100),
            tebal: Math.round(hostMeta.metrics.thickness * 100),
            tinggi: Math.round(height * 100),
          },
          quantity: 1,
          placement: {
            workspace: mode,
            parent_id: autoWallNeeded ? null : hostMeta.key,
            parent_name: hostMeta.name,
            auto_wall_needed: autoWallNeeded,
            posisi_x: isFiniteNumber(act.posisi_x) ? Number(act.posisi_x) : Math.round(venueWCm / 2),
            posisi_y: isFiniteNumber(act.posisi_y) ? Number(act.posisi_y) : 0,
            geometry_data: opGeo,
            material_data: s.material_data || { color: s.warna || (tipe === 'door' ? '#7F1125' : '#BFDBFE') },
            warna: s.warna || (tipe === 'door' ? '#7F1125' : '#D4E4F7'),
          },
          reason:
            act.alasan ||
            `${tipe === 'door' ? 'Pintu' : 'Jendela'} struktural dipasang pada tembok induk (${hostMeta.name}).`,
        });
      }
    }
  }

  return items;
}

/**
 * Applies validated proposal items inside an active Sequelize transaction.
 * Does NOT overwrite existing design items or structures.
 * Tracks created files so they can be cleaned up if the transaction rolls back.
 */
async function applyValidatedProposalItems({
  design,
  proyek,
  user,
  itemsToApply = [],
  mode = '3d',
  prompt = '',
  canGenerateCustom = false,
  transaction,
}) {
  const venue = ambilDimensiVenue(proyek);
  if (!venue.ok) {
    throw new AiActionValidationError(venue.pesan, 400);
  }
  const { venueW, venueD, venueWidthCm: venueWCm, venueHeightCm: venueDCm } = venue;

  const existingWalls = await Design3DElement.findAll({
    where: { design_id: design.id, element_type: 'wall' },
    order: [['id', 'ASC']],
    transaction,
  });

  const wallResolver = new Map();
  let lastWallEntry = null;
  for (const ew of existingWalls) {
    const check = validasiWall3D(ew, venueW, venueD);
    const g = ew.geometry_data || {};
    const fallbackLen = Math.max(0.2, Math.hypot((g.endX ?? 3) - (g.startX ?? 0), (g.endZ ?? 0) - (g.startZ ?? 0)));
    const metrics = check.ok
      ? check.wallMetrics
      : { length: fallbackLen, height: Number(g.height || 3), thickness: Number(g.thickness || 0.15) };
    const entry = { element: ew, metrics };
    wallResolver.set(String(ew.id), entry);
    lastWallEntry = entry;
  }

  const aksiDiterapkan = [];
  const createdCustomAssets = [];
  const writtenFiles = [];

  try {
    for (const item of itemsToApply) {
      if (item.source === 'catalog' || item.jenis === 'add_existing') {
        const dekId = Number(item.asset_id ?? item.decoration_id);
        const dek = Number.isInteger(dekId) ? await Decoration.findByPk(dekId, { transaction }) : null;
        if (!dek || !bisaMenggunakanDekorasi(user, dek)) {
          throw new AiActionValidationError(
            `Dekorasi dengan ID ${dekId} tidak ditemukan atau tidak dapat diakses.`,
            403,
            'CATALOG_ACCESS_DENIED'
          );
        }

        const p = item.placement || {};
        const clamped = clampPlacement2D(
          p.posisi_x,
          p.posisi_y,
          Number(dek.panjang || 100),
          Number(dek.lebar || 100),
          p.rotasi,
          venueWCm,
          venueDCm
        );
        if (!clamped.ok) {
          throw new AiActionValidationError(clamped.pesan, 400);
        }

        const cek2D = validasiItem2D(
          { decoration_id: dek.id, posisi_x: clamped.posisi_x, posisi_y: clamped.posisi_y, rotasi: clamped.rotasi },
          dek,
          proyek
        );
        if (!cek2D.ok) {
          throw new AiActionValidationError(cek2D.pesan, 400);
        }

        const jml = Math.max(1, Math.min(200, Math.round(Number(item.quantity || 1))));
        const itemBaru = await DesignItem.create(
          {
            design_id: design.id,
            decoration_id: dek.id,
            posisi_x: clamped.posisi_x,
            posisi_y: clamped.posisi_y,
            rotasi: clamped.rotasi,
            jumlah: jml,
            harga_satuan_snapshot: Number(dek.harga || 0),
          },
          { transaction }
        );

        aksiDiterapkan.push({
          jenis: 'add_existing',
          source: 'catalog',
          nama: dek.nama_dekorasi,
          kategori: dek.kategori,
          catalog_source: klasifikasiSumberKatalog(dek, user.id),
          jumlah: jml,
          decoration_id: dek.id,
          asset_id: dek.id,
          design_item_id: itemBaru.id,
          harga_satuan: Number(dek.harga || 0),
          alasan: item.reason || 'Ditambahkan dari katalog resmi WedSpace.',
        });
      } else if (item.source === 'custom' || item.jenis === 'create_and_add') {
        if (!canGenerateCustom) {
          throw new AiActionValidationError(
            'Pembuatan aset custom oleh AI hanya tersedia pada paket Premium. Pilih aset dari katalog atau upgrade ke Premium.',
            403,
            'ENTITLEMENT_REQUIRED'
          );
        }

        const spec = item.custom_spec || {};
        const generated = await createCustomDecorationAsset({
          userId: user.id,
          spec,
          prompt,
          transaction,
        });
        writtenFiles.push(generated.files.glbFullPath, generated.files.pngFullPath);

        const dekBaru = generated.decoration;
        const p = item.placement || {};
        const clamped = clampPlacement2D(
          p.posisi_x,
          p.posisi_y,
          Number(dekBaru.panjang),
          Number(dekBaru.lebar),
          p.rotasi,
          venueWCm,
          venueDCm
        );
        if (!clamped.ok) {
          throw new AiActionValidationError(clamped.pesan, 400);
        }

        const jml = Math.max(1, Math.min(200, Math.round(Number(item.quantity || 1))));
        const itemBaru = await DesignItem.create(
          {
            design_id: design.id,
            decoration_id: dekBaru.id,
            posisi_x: clamped.posisi_x,
            posisi_y: clamped.posisi_y,
            rotasi: clamped.rotasi,
            jumlah: jml,
            harga_satuan_snapshot: 0, // Price intentionally unspecified until WO sets it
          },
          { transaction }
        );

        const dekJson = typeof dekBaru.toJSON === 'function' ? dekBaru.toJSON() : { ...dekBaru };
        attachSignedMediaUrls(dekJson, user);
        createdCustomAssets.push(dekJson);

        aksiDiterapkan.push({
          jenis: 'create_and_add',
          source: 'custom',
          nama: dekBaru.nama_dekorasi,
          kategori: dekBaru.kategori,
          jumlah: jml,
          decoration_id: dekBaru.id,
          asset_id: dekBaru.id,
          design_item_id: itemBaru.id,
          visibility: dekBaru.visibility,
          model_3d_source: dekBaru.model_3d_source,
          harga_satuan: 0,
          harga_belum_ditentukan: true,
          alasan: item.reason || 'Aset custom 3D parametrik dibuat privat di Katalog Saya dan ditempatkan ke venue.',
        });
      } else if (item.source === 'structure' || item.jenis === 'add_structure') {
        const tipe = item.item_type;
        const label = String(item.name || 'Struktur AI').slice(0, 120);
        const p = item.placement || {};

        if (tipe === 'wall') {
          const geo = p.geometry_data;
          const cekWall = validasiWall3D({ element_type: 'wall', name: label, geometry_data: geo }, venueW, venueD);
          if (!cekWall.ok) {
            throw new AiActionValidationError(cekWall.pesan, 400);
          }

          const elWall = await Design3DElement.create(
            {
              design_id: design.id,
              parent_id: null,
              element_type: 'wall',
              name: label,
              geometry_data: geo,
              material_data: p.material_data || { color: p.warna || '#F3EFEA', roughness: 0.72, texturePreset: 'plaster' },
              is_visible: true,
              is_locked: false,
            },
            { transaction }
          );

          const entry = { element: elWall, metrics: cekWall.wallMetrics };
          wallResolver.set(String(elWall.id), entry);
          if (p.temp_id) wallResolver.set(String(p.temp_id), entry);
          lastWallEntry = entry;

          if (mode === '2d') {
            await DesignStructure.create(
              {
                design_id: design.id,
                tipe: 'wall',
                label,
                posisi_x: Math.round((geo.startX + venueW / 2) * 100),
                posisi_y: Math.round((geo.startZ + venueD / 2) * 100),
                panjang: Math.round(cekWall.wallMetrics.length * 100),
                tebal: Math.round(geo.thickness * 100),
                tinggi: Math.round(geo.height * 100),
                rotasi: ((Math.round((Math.atan2(geo.endZ - geo.startZ, geo.endX - geo.startX) * 180) / Math.PI) % 360) + 360) % 360,
                warna: p.warna || '#EFE7DD',
              },
              { transaction }
            );
          }

          aksiDiterapkan.push({
            jenis: 'add_structure',
            source: 'structure',
            nama: elWall.name,
            tipe: 'wall',
            element_3d_id: elWall.id,
            structure_id: elWall.id,
            alasan: item.reason || 'Tembok 3D ditambahkan ke venue.',
          });
        } else if (tipe === 'door' || tipe === 'window') {
          let hostEntry = null;
          if (p.parent_id !== null && p.parent_id !== undefined && String(p.parent_id).trim() !== '') {
            hostEntry = wallResolver.get(String(p.parent_id)) || null;
            if (!hostEntry) {
              throw new AiActionValidationError(
                `${label}: tembok induk (parent_id: "${p.parent_id}") tidak ditemukan.`,
                400
              );
            }
          } else if (lastWallEntry) {
            hostEntry = lastWallEntry;
          } else {
            const opW = Number(p.geometry_data?.width || 1.2);
            const rawLenM = Math.max(2.6, Math.min(venueW - 0.4, opW + 1.6));
            const thicknessM = 0.15;
            const startX = clampWallCoord(-rawLenM / 2, venueW / 2, thicknessM);
            const endX = clampWallCoord(rawLenM / 2, venueW / 2, thicknessM);
            const wallZ = clampWallCoord(-venueD / 2 + 0.25, venueD / 2, thicknessM);
            const autoGeo = {
              startX,
              startZ: wallZ,
              endX,
              endZ: wallZ,
              height: 3.0,
              thickness: thicknessM,
              length: Number(Math.hypot(endX - startX, 0).toFixed(2)),
            };
            const cekAutoWall = validasiWall3D({ element_type: 'wall', name: 'Tembok Induk AI', geometry_data: autoGeo }, venueW, venueD);
            if (!cekAutoWall.ok) {
              throw new AiActionValidationError(cekAutoWall.pesan, 400);
            }
            const autoWall = await Design3DElement.create(
              {
                design_id: design.id,
                parent_id: null,
                element_type: 'wall',
                name: 'Tembok Induk AI',
                geometry_data: autoGeo,
                material_data: { color: '#F3EFEA', roughness: 0.72, texturePreset: 'plaster' },
                is_visible: true,
                is_locked: false,
              },
              { transaction }
            );
            hostEntry = { element: autoWall, metrics: cekAutoWall.wallMetrics };
            wallResolver.set(String(autoWall.id), hostEntry);
            lastWallEntry = hostEntry;
          }

          const opGeo = p.geometry_data;
          const cekOp = validasiOpening3D({ element_type: tipe, name: label, geometry_data: opGeo }, hostEntry.metrics);
          if (!cekOp.ok) {
            throw new AiActionValidationError(cekOp.pesan, 400);
          }

          const existingHostOpenings = await Design3DElement.findAll({
            where: {
              design_id: design.id,
              parent_id: hostEntry.element.id,
              element_type: { [Op.in]: ['door', 'window'] },
            },
            transaction,
          });
          const intervalsOnHost = [cekOp.interval];
          for (const eo of existingHostOpenings) {
            const rEo = validasiOpening3D(eo, hostEntry.metrics);
            if (rEo.ok && rEo.interval) intervalsOnHost.push(rEo.interval);
          }
          const cekOverlap = validasiOverlapBukaan3D(intervalsOnHost);
          if (!cekOverlap.ok) {
            throw new AiActionValidationError(cekOverlap.pesan, 400);
          }

          const elOp = await Design3DElement.create(
            {
              design_id: design.id,
              parent_id: hostEntry.element.id,
              element_type: tipe,
              name: label,
              geometry_data: opGeo,
              material_data: p.material_data || { color: p.warna || (tipe === 'door' ? '#7F1125' : '#BFDBFE') },
              is_visible: true,
              is_locked: false,
            },
            { transaction }
          );

          if (mode === '2d') {
            await DesignStructure.create(
              {
                design_id: design.id,
                tipe,
                label,
                posisi_x: Math.round(Math.max(0, Math.min(Number(p.posisi_x || venueWCm / 2), venueWCm))),
                posisi_y: Math.round(Math.max(0, Math.min(Number(p.posisi_y || 0), venueDCm))),
                panjang: Math.round(Number(opGeo.width || 1.2) * 100),
                tebal: Math.round(hostEntry.metrics.thickness * 100),
                tinggi: Math.round(Number(opGeo.height || 2.15) * 100),
                rotasi: 0,
                warna: p.warna || (tipe === 'door' ? '#7F1125' : '#D4E4F7'),
              },
              { transaction }
            );
          }

          aksiDiterapkan.push({
            jenis: 'add_structure',
            source: 'structure',
            nama: elOp.name,
            tipe,
            element_3d_id: elOp.id,
            parent_id: hostEntry.element.id,
            structure_id: elOp.id,
            alasan: item.reason || `${tipe === 'door' ? 'Pintu' : 'Jendela'} 3D ditambahkan pada tembok induk.`,
          });
        }
      }
    }

    if (aksiDiterapkan.length === 0) {
      throw new AiActionValidationError('Tidak ada aksi AI valid yang dapat diterapkan.', 400);
    }

    return { aksiDiterapkan, createdCustomAssets, writtenFiles };
  } catch (err) {
    for (const f of writtenFiles) {
      safeUnlink(f);
    }
    throw err;
  }
}

module.exports = {
  AiActionValidationError,
  buildValidatedProposal,
  applyValidatedProposalItems,
};
