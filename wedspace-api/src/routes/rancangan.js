/**
 * Route Rancangan Venue (/api/rancangan)
 * Fitur: Workspace 2D, Workspace 3D, Susun Massal, Estimasi Biaya, dan Ekspor PDF Rancangan.
 * Tanggung jawab utama:
 * - Memuat dan menyimpan item dekorasi 2D/3D (posisi, rotasi, skala, transform_3d).
 * - Mengelola elemen 3D (dinding, pintu, jendela, plafon), struktur 2D, dan catatan WO.
 * - Menghitung estimasi biaya berdasarkan harga_satuan_snapshot (GET /:id/estimasi)
 *   serta mengekspor ringkasan rancangan ke PDF (GET /:id/ekspor).
 * Relasi modul: rancanganPdfService, dekorasiAuth, subscription, venueBounds, bulkArrangement.
 */
const express = require('express');
const { z } = require('zod');
const { Op } = require('sequelize');
const { sequelize, Design, DesignItem, Design3DElement, DesignStructure, DesignNote, Decoration, Project, User, Model3DLibrary } = require('../models');
const { authWajib } = require('../middleware/auth');
const { getUserPlan, hasEntitlement } = require('../services/subscription');
const { zStrictBoolean } = require('../utils/validation');
const { ENTITLEMENT_KEYS } = require('../config/subscription');
const { buatPdfRancangan } = require('../services/rancanganPdfService');
const { bisaMenggunakanDekorasi, namaKontributor, attachSignedMediaUrls } = require('../services/dekorasiAuth');
const {
  isFiniteNumber,
  ambilDimensiVenue,
  validasiItem2D,
  validasiItem3D,
  validasiWall3D,
  validasiOpening3D,
  validasiOverlapBukaan3D,
  validasiScene3DSettings,
  validasiElements3D,
} = require('../utils/venueBounds');
const {
  BULK_MAX_QUANTITY,
  generateBulkArrangement,
} = require('../utils/bulkArrangement');

const angkaFinite = (label = 'Nilai') =>
  z.preprocess(
    (val) => (isFiniteNumber(val) ? Number(val) : val),
    z.number({
      invalid_type_error: `${label} harus berupa angka valid`,
      required_error: `${label} wajib diisi`,
    }).finite(`${label} harus berupa angka finite`)
  );

const router = express.Router();

function includeRancanganLengkap() {
  return [
    {
      model: DesignItem,
      include: [{
        model: Decoration,
        include: [
          { model: User, attributes: ['id', 'nama'] },
          { model: Model3DLibrary },
        ],
      }],
    },
    { model: Design3DElement },
    { model: DesignStructure },
    { model: DesignNote },
    { model: Project },
  ];
}

async function muatRancangan(req, res, next) {
  const rancangan = await Design.findByPk(req.params.id, {
    include: includeRancanganLengkap(),
  });
  if (!rancangan) {
    return res.status(404).json({ pesan: 'Rancangan tidak ditemukan.' });
  }
  if (req.user.role !== 'admin' && rancangan.Project.user_id !== req.user.id) {
    return res.status(403).json({ pesan: 'Kamu tidak punya akses ke rancangan ini.' });
  }
  req.rancangan = rancangan;
  return next();
}

function signRancanganMedia(polos, user) {
  if (Array.isArray(polos?.DesignItems)) {
    for (const di of polos.DesignItems) {
      if (di?.Decoration) {
        attachSignedMediaUrls(di.Decoration, user);
      }
    }
  }
  return polos;
}

router.get('/:id', authWajib, muatRancangan, async (req, res) => {
  const polos = signRancanganMedia(req.rancangan.toJSON(), req.user);
  return res.json({
    data: {
      ...polos,
      proyek: polos.Project,
    },
  });
});

router.put('/:id', authWajib, muatRancangan, async (req, res) => {
  const skema = z.object({
    nama_rancangan: z.string().min(1, 'Nama rancangan wajib diisi').optional(),
    item: z.array(z.object({
      id: z.coerce.number().int().positive().optional(),
      temp_id: z.string().min(1).max(120).optional(),
      decoration_id: z.coerce.number().int().positive('decoration_id tidak valid'),
      posisi_x: angkaFinite('posisi_x'),
      posisi_y: angkaFinite('posisi_y'),
      rotasi: angkaFinite('rotasi').optional().default(0),
      jumlah: z.coerce.number().int().positive('Jumlah minimal 1').optional().default(1),
      transform_3d: z.record(z.string(), z.any()).nullable().optional(),
    })).optional(),
  });
  const parsed = skema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  // Bedakan antara field `item` tidak dikirim (undefined) vs dikirim array kosong ([])
  const adaFieldItem = parsed.data.item !== undefined;
  let itemsToUpdate = [];
  let itemsToCreate = [];
  let keptExistingIds = [];

  if (adaFieldItem) {
    // Muat item lama untuk mempertahankan identitas DesignItem & harga_satuan_snapshot
    const existingDesignItems = await DesignItem.findAll({
      where: { design_id: req.rancangan.id },
    });
    const existingMap = new Map(existingDesignItems.map((di) => [di.id, di]));

    // Validasi kepemilikan & keunikan ID DesignItem yang dikirim client
    const seenIds = new Set();
    const seenTempIds = new Set();
    for (const i of parsed.data.item) {
      if (i.id !== undefined) {
        if (!existingMap.has(i.id)) {
          return res.status(400).json({
            pesan: `DesignItem dengan ID ${i.id} tidak ditemukan pada rancangan ini.`,
          });
        }
        if (seenIds.has(i.id)) {
          return res.status(400).json({
            pesan: `DesignItem dengan ID ${i.id} terduplikasi dalam payload.`,
          });
        }
        seenIds.add(i.id);
      } else if (i.temp_id !== undefined) {
        if (seenTempIds.has(i.temp_id)) {
          return res.status(400).json({
            pesan: `temp_id "${i.temp_id}" terduplikasi dalam payload.`,
          });
        }
        seenTempIds.add(i.temp_id);
      }
    }

    // Validasi dekorasi yang digunakan
    let dekorasiMap = new Map();
    if (parsed.data.item.length > 0) {
      const decorationIds = [...new Set(parsed.data.item.map((i) => i.decoration_id))];
      const dekorasiList = await Decoration.findAll({
        where: { id: { [Op.in]: decorationIds } },
      });
      dekorasiMap = new Map(dekorasiList.map((d) => [d.id, d]));

      for (let idx = 0; idx < parsed.data.item.length; idx++) {
        const i = parsed.data.item[idx];
        const d = dekorasiMap.get(i.decoration_id);
        if (!d) {
          return res.status(400).json({ pesan: `Dekorasi dengan ID ${i.decoration_id} tidak ditemukan.` });
        }

        // Jika item lama tetap menggunakan decoration_id yang sama, izinkan agar rancangan lama tetap dapat disimpan
        // meskipun pemilik dekorasi kemudian menonaktifkan atau menjadikannya privat.
        const oldItem = i.id ? existingMap.get(i.id) : null;
        const dekorasiSamaDenganLama = Boolean(oldItem && oldItem.decoration_id === i.decoration_id);

        if (!dekorasiSamaDenganLama && !bisaMenggunakanDekorasi(req.user, d)) {
          if (!d.is_active) {
            return res.status(400).json({
              pesan: `Dekorasi "${d.nama_dekorasi}" sudah tidak aktif dan tidak dapat digunakan dalam rancangan.`,
            });
          }
          return res.status(403).json({
            pesan: `Dekorasi "${d.nama_dekorasi}" bersifat privat dan tidak dapat digunakan dalam rancangan.`,
          });
        }

        // Validasi batas fisik venue sisi backend (memperhitungkan dimensi dekorasi dari DB, skala transform_3d & rotasi AABB)
        const effectiveTransform3d = i.transform_3d !== undefined ? i.transform_3d : (oldItem?.transform_3d ?? null);
        const cekBatas = validasiItem2D({ ...i, transform_3d: effectiveTransform3d }, d, req.rancangan.Project, idx);
        if (!cekBatas.ok) {
          return res.status(400).json({
            pesan: cekBatas.pesan,
            field: cekBatas.field,
            item_index: idx,
          });
        }
      }
    }

    // Pisahkan item lama (diperbarui in-place agar ID & snapshot stabil) vs item baru (buat snapshot harga terkini)
    for (const i of parsed.data.item) {
      if (i.id && existingMap.has(i.id)) {
        const oldItem = existingMap.get(i.id);
        let snapshot = oldItem.harga_satuan_snapshot;
        if (oldItem.decoration_id !== i.decoration_id || snapshot === null || snapshot === undefined) {
          snapshot = Number(dekorasiMap.get(i.decoration_id)?.harga || 0);
        }
        keptExistingIds.push(oldItem.id);
        itemsToUpdate.push({
          instance: oldItem,
          values: {
            decoration_id: i.decoration_id,
            posisi_x: i.posisi_x,
            posisi_y: i.posisi_y,
            rotasi: i.rotasi,
            jumlah: i.jumlah,
            harga_satuan_snapshot: snapshot,
            transform_3d: i.transform_3d !== undefined ? i.transform_3d : (oldItem.transform_3d ?? null),
          },
        });
      } else {
        itemsToCreate.push({
          temp_id: i.temp_id,
          values: {
            design_id: req.rancangan.id,
            decoration_id: i.decoration_id,
            posisi_x: i.posisi_x,
            posisi_y: i.posisi_y,
            rotasi: i.rotasi,
            jumlah: i.jumlah,
            harga_satuan_snapshot: Number(dekorasiMap.get(i.decoration_id)?.harga || 0),
            transform_3d: i.transform_3d ?? null,
          },
        });
      }
    }
  }

  const itemIdMap = {};
  try {
    await sequelize.transaction(async (t) => {
      if (parsed.data.nama_rancangan) {
        await req.rancangan.update({ nama_rancangan: parsed.data.nama_rancangan }, { transaction: t });
      }

      if (adaFieldItem) {
        // 1. Hapus hanya item yang tidak lagi ada di payload
        const whereDelete = keptExistingIds.length > 0
          ? { design_id: req.rancangan.id, id: { [Op.notIn]: keptExistingIds } }
          : { design_id: req.rancangan.id };
        await DesignItem.destroy({ where: whereDelete, transaction: t });

        // 2. Perbarui item lama secara in-place (mempertahankan ID & harga_satuan_snapshot)
        for (const itemUpd of itemsToUpdate) {
          await itemUpd.instance.update(itemUpd.values, { transaction: t });
        }

        // 3. Tambahkan item baru dengan snapshot harga katalog terkini & petakan temp_id -> db_id
        if (itemsToCreate.length > 0) {
          const createdItems = await DesignItem.bulkCreate(
            itemsToCreate.map((entry) => entry.values),
            { transaction: t }
          );
          for (let idx = 0; idx < itemsToCreate.length; idx++) {
            const tempId = itemsToCreate[idx].temp_id;
            const created = createdItems[idx];
            if (tempId && created?.id) {
              itemIdMap[tempId] = created.id;
            }
          }
        }
      }
    });
  } catch (err) {
    console.error('[rancangan:put] Gagal menyimpan rancangan:', err?.name || 'Error');
    return res.status(500).json({
      pesan: 'Gagal menyimpan rancangan. Seluruh perubahan dibatalkan.',
    });
  }

  const segar = await Design.findByPk(req.rancangan.id, {
    include: includeRancanganLengkap(),
  });
  const segarPolos = signRancanganMedia(segar.toJSON(), req.user);
  return res.json({
    data: {
      ...segarPolos,
      proyek: segarPolos.Project,
    },
    item_id_map: itemIdMap,
  });
});

// =========================================================================
// SCENE 3D PERSISTENCE (WORKSPACE 3D: ITEMS + WALLS/DOORS/SHAPES + SETTINGS)
// =========================================================================

router.get('/:id/scene3d', authWajib, muatRancangan, async (req, res) => {
  const polos = signRancanganMedia(req.rancangan.toJSON(), req.user);
  return res.json({
    data: {
      ...polos,
      proyek: polos.Project,
      scene_3d_settings: polos.scene_3d_settings || {
        floor: { color: '#EDE4D8', roughness: 0.65, texturePreset: 'none', textureScale: 1, textureRotation: 0 },
        lighting: { preset: 'day', ambientIntensity: 0.85, directionalIntensity: 1.2, shadowsEnabled: true },
        quality: 'high',
      },
    },
  });
});

router.put('/:id/scene3d', authWajib, muatRancangan, async (req, res) => {
  const skemaElement = z.object({
    id: z.union([z.coerce.number().int().positive(), z.string()]).optional(),
    temp_id: z.string().optional(),
    parent_id: z.union([z.coerce.number().int().positive(), z.string(), z.null()]).optional(),
    element_type: z.enum(['wall', 'door', 'window', 'ceiling', 'primitive']),
    name: z.string().min(1).max(120).default('Elemen 3D'),
    geometry_data: z.record(z.string(), z.any()).nullable().optional(),
    position_data: z.record(z.string(), z.any()).nullable().optional(),
    rotation_data: z.record(z.string(), z.any()).nullable().optional(),
    scale_data: z.record(z.string(), z.any()).nullable().optional(),
    material_data: z.record(z.string(), z.any()).nullable().optional(),
    is_visible: zStrictBoolean(true),
    is_locked: zStrictBoolean(false),
    sort_order: z.coerce.number().int().optional().default(0),
  });

  const skemaItem3d = z.object({
    id: z.coerce.number().int().positive().optional(),
    decoration_id: z.coerce.number().int().positive(),
    posisi_x: angkaFinite('posisi_x'),
    posisi_y: angkaFinite('posisi_y'),
    rotasi: angkaFinite('rotasi').optional().default(0),
    jumlah: z.coerce.number().int().positive().optional().default(1),
    transform_3d: z.record(z.string(), z.any()).nullable().optional(),
  });

  const skema = z.object({
    scene_3d_settings: z.record(z.string(), z.any()).nullable().optional(),
    elements: z.array(skemaElement).max(300, 'Maksimal 300 elemen 3D per rancangan.').optional(),
    items: z.array(skemaItem3d).max(300, 'Maksimal 300 item dekorasi per rancangan.').optional(),
  });

  const parsed = skema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  // Validasi scene_3d_settings (dimensi lantai & angka finite)
  if (parsed.data.scene_3d_settings) {
    const venue = ambilDimensiVenue(req.rancangan.Project);
    if (!venue.ok) {
      return res.status(400).json({ pesan: venue.pesan, field: 'venue' });
    }
    const cekSettings = validasiScene3DSettings(parsed.data.scene_3d_settings, venue.venueW, venue.venueD);
    if (!cekSettings.ok) {
      return res.status(400).json({ pesan: cekSettings.pesan, field: cekSettings.field });
    }
  }

  // Validasi geometri & batas venue elemen 3D (tembok, pintu, jendela, plafon, primitive) sebelum transaksi
  if (parsed.data.elements !== undefined && parsed.data.elements.length > 0) {
    const cekElemen = validasiElements3D(parsed.data.elements, req.rancangan.Project);
    if (!cekElemen.ok) {
      return res.status(400).json({ pesan: cekElemen.pesan, field: cekElemen.field });
    }
  }

  // Validasi items dekorasi jika dikirim
  let itemsToUpdate = [];
  let itemsToCreate = [];
  let keptItemIds = [];

  if (parsed.data.items !== undefined) {
    const existingItems = await DesignItem.findAll({ where: { design_id: req.rancangan.id } });
    const existingItemMap = new Map(existingItems.map((i) => [i.id, i]));

    const decIds = [...new Set(parsed.data.items.map((i) => i.decoration_id))];
    const decList = decIds.length > 0 ? await Decoration.findAll({ where: { id: { [Op.in]: decIds } } }) : [];
    const decMap = new Map(decList.map((d) => [d.id, d]));

    for (let idx = 0; idx < parsed.data.items.length; idx++) {
      const i = parsed.data.items[idx];
      if (i.id !== undefined && !existingItemMap.has(i.id)) {
        return res.status(400).json({ pesan: `DesignItem ID ${i.id} tidak ditemukan pada rancangan ini.` });
      }
      const d = decMap.get(i.decoration_id);
      if (!d) {
        return res.status(400).json({ pesan: `Dekorasi ID ${i.decoration_id} tidak ditemukan.` });
      }
      const oldItem = i.id ? existingItemMap.get(i.id) : null;
      const sama = Boolean(oldItem && oldItem.decoration_id === i.decoration_id);
      if (!sama && !bisaMenggunakanDekorasi(req.user, d)) {
        return res.status(d.is_active ? 403 : 400).json({
          pesan: `Dekorasi "${d.nama_dekorasi}" tidak dapat digunakan dalam rancangan.`,
        });
      }

      // Validasi batas fisik venue sisi backend untuk dekorasi 3D
      const cekBatas3D = validasiItem3D(i, d, req.rancangan.Project, idx);
      if (!cekBatas3D.ok) {
        return res.status(400).json({
          pesan: cekBatas3D.pesan,
          field: cekBatas3D.field,
          item_index: idx,
        });
      }

      if (oldItem) {
        keptItemIds.push(oldItem.id);
        let snap = oldItem.harga_satuan_snapshot;
        if (!sama || snap === null || snap === undefined) snap = Number(d.harga || 0);
        itemsToUpdate.push({
          instance: oldItem,
          values: {
            decoration_id: i.decoration_id,
            posisi_x: i.posisi_x,
            posisi_y: i.posisi_y,
            rotasi: i.rotasi,
            jumlah: i.jumlah,
            harga_satuan_snapshot: snap,
            transform_3d: i.transform_3d ?? oldItem.transform_3d ?? null,
          },
        });
      } else {
        itemsToCreate.push({
          design_id: req.rancangan.id,
          decoration_id: i.decoration_id,
          posisi_x: i.posisi_x,
          posisi_y: i.posisi_y,
          rotasi: i.rotasi,
          jumlah: i.jumlah,
          harga_satuan_snapshot: Number(d.harga || 0),
          transform_3d: i.transform_3d ?? null,
        });
      }
    }
  }

  try {
    await sequelize.transaction(async (t) => {
      if (parsed.data.scene_3d_settings !== undefined) {
        await req.rancangan.update({ scene_3d_settings: parsed.data.scene_3d_settings }, { transaction: t });
      }

      // Sinkronisasi DesignItems (shared 2D & 3D)
      if (parsed.data.items !== undefined) {
        const whereDel = keptItemIds.length > 0
          ? { design_id: req.rancangan.id, id: { [Op.notIn]: keptItemIds } }
          : { design_id: req.rancangan.id };
        await DesignItem.destroy({ where: whereDel, transaction: t });
        for (const u of itemsToUpdate) {
          await u.instance.update(u.values, { transaction: t });
        }
        if (itemsToCreate.length > 0) {
          await DesignItem.bulkCreate(itemsToCreate, { transaction: t });
        }
      }

      // Sinkronisasi Design3DElements (walls, ceiling, primitives terlebih dahulu, lalu doors/windows ber-parent_id)
      if (parsed.data.elements !== undefined) {
        const existingEls = await Design3DElement.findAll({
          where: { design_id: req.rancangan.id },
          transaction: t,
        });
        const existingElMap = new Map(existingEls.map((e) => [e.id, e]));

        const hostElements = parsed.data.elements.filter((e) => !['door', 'window'].includes(e.element_type));
        const childElements = parsed.data.elements.filter((e) => ['door', 'window'].includes(e.element_type));

        const idResolver = new Map(); // client key (numeric id or temp_id) -> real DB id
        const keptElIds = [];

        const upsertElement = async (el, resolvedParentId = null) => {
          const numId = typeof el.id === 'number' ? el.id : (typeof el.id === 'string' && /^\d+$/.test(el.id) ? Number(el.id) : null);
          const payloadEl = {
            design_id: req.rancangan.id,
            parent_id: resolvedParentId,
            element_type: el.element_type,
            name: el.name,
            geometry_data: el.geometry_data || null,
            position_data: el.position_data || null,
            rotation_data: el.rotation_data || null,
            scale_data: el.scale_data || null,
            material_data: el.material_data || null,
            is_visible: el.is_visible !== false,
            is_locked: Boolean(el.is_locked),
            sort_order: Number(el.sort_order || 0),
          };

          let saved;
          if (numId && existingElMap.has(numId)) {
            saved = await existingElMap.get(numId).update(payloadEl, { transaction: t });
          } else {
            saved = await Design3DElement.create(payloadEl, { transaction: t });
          }
          keptElIds.push(saved.id);
          if (el.id !== undefined) idResolver.set(String(el.id), saved.id);
          if (el.temp_id) idResolver.set(String(el.temp_id), saved.id);
          return saved;
        };

        for (const host of hostElements) {
          await upsertElement(host, null);
        }

        for (const child of childElements) {
          const rawParent = child.parent_id !== null && child.parent_id !== undefined ? String(child.parent_id) : null;
          // Hanya izinkan parent_id yang masih ada di daftar hostElements aktif (idResolver)
          const resolvedParent = rawParent ? (idResolver.get(rawParent) || null) : null;
          if (!resolvedParent) continue; // Cegah pintu/jendela yatim tanpa tembok induk
          await upsertElement(child, resolvedParent);
        }

        const whereDelEl = keptElIds.length > 0
          ? { design_id: req.rancangan.id, id: { [Op.notIn]: keptElIds } }
          : { design_id: req.rancangan.id };
        await Design3DElement.destroy({ where: whereDelEl, transaction: t });
      }
    });
  } catch (err) {
    console.error('[rancangan:scene3d] Gagal menyimpan scene 3D:', err?.name || 'Error');
    return res.status(500).json({
      pesan: 'Gagal menyimpan scene 3D. Seluruh perubahan dibatalkan.',
    });
  }

  const segar = await Design.findByPk(req.rancangan.id, {
    include: includeRancanganLengkap(),
  });
  const segarPolos = signRancanganMedia(segar.toJSON(), req.user);
  return res.json({
    data: {
      ...segarPolos,
      proyek: segarPolos.Project,
    },
  });
});

// =========================================================================
// STRUKTUR RUANGAN (TEMBOK, PINTU, JENDELA) UNTUK WORKSPACE 2D & 3D
// =========================================================================

const skemaStruktur = z.object({
  tipe: z.enum(['wall', 'door', 'window']).default('wall'),
  label: z.string().min(1).max(120).optional(),
  posisi_x: z.coerce.number().default(0),
  posisi_y: z.coerce.number().default(0),
  panjang: z.coerce.number().positive('Panjang struktur harus lebih dari 0').default(300),
  tebal: z.coerce.number().positive('Tebal struktur harus lebih dari 0').default(15),
  tinggi: z.coerce.number().positive('Tinggi struktur harus lebih dari 0').default(300),
  rotasi: z.coerce.number().default(0),
  warna: z.string().max(32).optional(),
});

router.post('/:id/struktur', authWajib, muatRancangan, async (req, res) => {
  const parsed = skemaStruktur.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }
  const d = parsed.data;
  const defaultLabel = d.tipe === 'door' ? 'Pintu' : d.tipe === 'window' ? 'Jendela' : 'Tembok';
  const defaultWarna = d.tipe === 'door' ? '#7F1125' : d.tipe === 'window' ? '#D4E4F7' : '#EFE7DD';

  const dibuat = await DesignStructure.create({
    design_id: req.rancangan.id,
    tipe: d.tipe,
    label: d.label || defaultLabel,
    posisi_x: d.posisi_x,
    posisi_y: d.posisi_y,
    panjang: d.panjang,
    tebal: d.tebal,
    tinggi: d.tinggi,
    rotasi: ((Math.round(d.rotasi) % 360) + 360) % 360,
    warna: d.warna || defaultWarna,
  });

  return res.status(201).json({ data: dibuat });
});

router.put('/:id/struktur/:structureId', authWajib, muatRancangan, async (req, res) => {
  const struktur = await DesignStructure.findOne({
    where: { id: req.params.structureId, design_id: req.rancangan.id },
  });
  if (!struktur) {
    return res.status(404).json({ pesan: 'Struktur ruangan tidak ditemukan.' });
  }
  const parsed = skemaStruktur.partial().safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }
  const updateData = { ...parsed.data };
  if (updateData.rotasi !== undefined) {
    updateData.rotasi = ((Math.round(updateData.rotasi) % 360) + 360) % 360;
  }
  await struktur.update(updateData);
  return res.json({ data: struktur });
});

router.delete('/:id/struktur/:structureId', authWajib, muatRancangan, async (req, res) => {
  const struktur = await DesignStructure.findOne({
    where: { id: req.params.structureId, design_id: req.rancangan.id },
  });
  if (!struktur) {
    return res.status(404).json({ pesan: 'Struktur ruangan tidak ditemukan.' });
  }
  await struktur.destroy();
  return res.json({ pesan: 'Struktur ruangan dihapus.' });
});

// =========================================================================
// CATATAN WO (NOTES + PIN OPSIONAL DI CANVAS 2D & 3D)
// =========================================================================

const skemaCatatan = z.object({
  judul: z.string().min(1).max(150).optional().default('Catatan WO'),
  isi: z.string().min(1, 'Isi catatan wajib diisi'),
  warna: z.string().max(32).optional().default('#F7E3A8'),
  posisi_x: z.coerce.number().nullable().optional(),
  posisi_y: z.coerce.number().nullable().optional(),
  selesai: zStrictBoolean(false),
});

const skemaUpdateCatatan = z.object({
  judul: z.string().min(1).max(150).optional(),
  isi: z.string().min(1, 'Isi catatan wajib diisi').optional(),
  warna: z.string().max(32).optional(),
  posisi_x: z.coerce.number().nullable().optional(),
  posisi_y: z.coerce.number().nullable().optional(),
  selesai: zStrictBoolean(),
});

router.get('/:id/catatan', authWajib, muatRancangan, async (req, res) => {
  const daftar = await DesignNote.findAll({
    where: { design_id: req.rancangan.id },
    order: [['id', 'DESC']],
  });
  return res.json({ data: daftar });
});

router.post('/:id/catatan', authWajib, muatRancangan, async (req, res) => {
  const parsed = skemaCatatan.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }
  const dibuat = await DesignNote.create({
    design_id: req.rancangan.id,
    judul: parsed.data.judul,
    isi: parsed.data.isi,
    warna: parsed.data.warna,
    posisi_x: parsed.data.posisi_x ?? null,
    posisi_y: parsed.data.posisi_y ?? null,
    selesai: Boolean(parsed.data.selesai),
  });
  return res.status(201).json({ data: dibuat });
});

router.put('/:id/catatan/:noteId', authWajib, muatRancangan, async (req, res) => {
  const catatan = await DesignNote.findOne({
    where: { id: req.params.noteId, design_id: req.rancangan.id },
  });
  if (!catatan) {
    return res.status(404).json({ pesan: 'Catatan tidak ditemukan.' });
  }
  const parsed = skemaUpdateCatatan.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }
  await catatan.update(parsed.data);
  return res.json({ data: catatan });
});

router.delete('/:id/catatan/:noteId', authWajib, muatRancangan, async (req, res) => {
  const catatan = await DesignNote.findOne({
    where: { id: req.params.noteId, design_id: req.rancangan.id },
  });
  if (!catatan) {
    return res.status(404).json({ pesan: 'Catatan tidak ditemukan.' });
  }
  await catatan.destroy();
  return res.json({ pesan: 'Catatan dihapus.' });
});

// =========================================================================
// SUSUN MASSAL (BULK ARRANGEMENT — DETERMINISTIK, TRANSAKSIONAL, IDEMPOTEN)
// =========================================================================

const MAX_DESIGN_ITEMS_TOTAL = 300;

router.post('/:id/bulk-arrange', authWajib, muatRancangan, async (req, res) => {
  if (req.user.role !== 'wo') {
    return res.status(403).json({ pesan: 'Fitur Susun Massal hanya tersedia untuk Wedding Organizer.' });
  }

  const skemaBulk = z.object({
    decoration_id: z.coerce.number().int().positive('decoration_id wajib valid.'),
    quantity: z.coerce.number().int().min(1, 'Jumlah objek minimal 1.').max(BULK_MAX_QUANTITY, `Jumlah objek maksimal ${BULK_MAX_QUANTITY} per operasi.`),
    pattern: z.enum(['theater', 'two_block', 'grid']).optional().default('theater'),
    columns: z.coerce.number().int().min(1).max(BULK_MAX_QUANTITY).nullable().optional(),
    spacing_x: angkaFinite('spacing_x').optional().default(20),
    spacing_y: angkaFinite('spacing_y').optional().default(30),
    aisle_width: angkaFinite('aisle_width').optional().default(120),
    rotation: angkaFinite('rotation').optional().default(0),
    anchor: z.enum(['center', 'top_center', 'bottom_center', 'custom']).optional().default('center'),
    start_x: angkaFinite('start_x').nullable().optional(),
    start_y: angkaFinite('start_y').nullable().optional(),
    idempotency_key: z.string().trim().min(4).max(120).optional(),
  });

  const parsed = skemaBulk.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }
  const d = parsed.data;

  const venue = ambilDimensiVenue(req.rancangan.Project);
  if (!venue.ok) {
    return res.status(400).json({ pesan: venue.pesan });
  }

  const dek = await Decoration.findByPk(d.decoration_id);
  if (!dek) {
    return res.status(400).json({ pesan: `Dekorasi dengan ID ${d.decoration_id} tidak ditemukan.` });
  }
  if (!bisaMenggunakanDekorasi(req.user, dek)) {
    return res.status(dek.is_active ? 403 : 400).json({
      pesan: dek.is_active
        ? `Dekorasi "${dek.nama_dekorasi}" bersifat privat dan tidak dapat digunakan.`
        : `Dekorasi "${dek.nama_dekorasi}" sudah tidak aktif.`,
    });
  }

  let txResult;
  try {
    txResult = await sequelize.transaction(async (t) => {
      const lockedDesign = await Design.findByPk(req.rancangan.id, {
        lock: t.LOCK.UPDATE,
        transaction: t,
      });

      const currentSettings = lockedDesign.scene_3d_settings && typeof lockedDesign.scene_3d_settings === 'object'
        ? { ...lockedDesign.scene_3d_settings }
        : {};
      const idemMap = currentSettings.bulk_idempotency_keys && typeof currentSettings.bulk_idempotency_keys === 'object'
        ? { ...currentSettings.bulk_idempotency_keys }
        : {};

      if (d.idempotency_key && idemMap[d.idempotency_key]) {
        const prev = idemMap[d.idempotency_key];
        return {
          alreadyApplied: true,
          createdCount: prev.created_count || 0,
          createdItemIds: prev.item_ids || [],
          summary: prev.summary || null,
        };
      }

      const [existingItems, existingElements3D, existingStructures2D] = await Promise.all([
        DesignItem.findAll({
          where: { design_id: req.rancangan.id },
          include: [{ model: Decoration, attributes: ['id', 'nama_dekorasi', 'kategori', 'panjang', 'lebar', 'tinggi'] }],
          transaction: t,
        }),
        Design3DElement.findAll({
          where: { design_id: req.rancangan.id },
          transaction: t,
        }),
        DesignStructure.findAll({
          where: { design_id: req.rancangan.id },
          transaction: t,
        }),
      ]);

      if (existingItems.length + d.quantity > MAX_DESIGN_ITEMS_TOTAL) {
        const sisaSlot = Math.max(0, MAX_DESIGN_ITEMS_TOTAL - existingItems.length);
        const err = new Error(
          `Total objek pada rancangan akan melebihi batas ${MAX_DESIGN_ITEMS_TOTAL} item (saat ini ${existingItems.length} item, sisa slot ${sisaSlot}).`
        );
        err.statusCode = 400;
        throw err;
      }

      const arrangement = generateBulkArrangement({
        decoration: dek,
        quantity: d.quantity,
        pattern: d.pattern,
        columns: d.columns ?? null,
        spacingX: d.spacing_x,
        spacingY: d.spacing_y,
        aisleWidth: d.aisle_width,
        rotation: d.rotation,
        anchor: d.anchor,
        startX: d.start_x ?? null,
        startY: d.start_y ?? null,
        proyek: req.rancangan.Project,
        existingItems,
        existingElements3D,
        existingStructures2D,
      });

      if (!arrangement.valid) {
        const err = new Error(arrangement.warnings[0] || 'Susunan massal tidak muat atau bertabrakan pada venue.');
        err.statusCode = 400;
        err.payload = {
          warnings: arrangement.warnings,
          suggestions: arrangement.suggestions,
          summary: arrangement.summary,
          conflicts: arrangement.conflicts.slice(0, 20),
        };
        throw err;
      }

      for (let i = 0; i < arrangement.placements.length; i += 1) {
        const p = arrangement.placements[i];
        const cek = validasiItem2D(p, dek, req.rancangan.Project, i);
        if (!cek.ok) {
          const err = new Error(cek.pesan);
          err.statusCode = 400;
          throw err;
        }
      }

      const hargaSnapshot = Number(dek.harga || 0);
      const rowsToCreate = arrangement.placements.map((p) => ({
        design_id: req.rancangan.id,
        decoration_id: dek.id,
        posisi_x: p.posisi_x,
        posisi_y: p.posisi_y,
        rotasi: p.rotasi,
        jumlah: 1,
        harga_satuan_snapshot: hargaSnapshot,
        transform_3d: null,
      }));

      const created = await DesignItem.bulkCreate(rowsToCreate, { transaction: t });
      const createdIds = created.map((c) => c.id);

      if (d.idempotency_key) {
        idemMap[d.idempotency_key] = {
          created_count: created.length,
          item_ids: createdIds,
          summary: arrangement.summary,
          created_at: new Date().toISOString(),
        };
        // Keep only the most recent 20 idempotency keys to avoid unbounded JSON growth
        const keys = Object.keys(idemMap);
        if (keys.length > 20) {
          for (const oldKey of keys.slice(0, keys.length - 20)) {
            delete idemMap[oldKey];
          }
        }
        await lockedDesign.update(
          { scene_3d_settings: { ...currentSettings, bulk_idempotency_keys: idemMap } },
          { transaction: t }
        );
      }

      return {
        alreadyApplied: false,
        createdCount: created.length,
        createdItemIds: createdIds,
        summary: arrangement.summary,
      };
    });
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      console.error('[rancangan:bulk-arrange] Gagal menerapkan susun massal:', err?.name || 'Error');
    }
    return res.status(status).json({
      pesan: status < 500 ? err.message : 'Gagal menerapkan Susun Massal. Seluruh perubahan dibatalkan.',
      ...(err.payload || {}),
    });
  }

  const segar = await Design.findByPk(req.rancangan.id, { include: includeRancanganLengkap() });
  const segarPolos = signRancanganMedia(segar.toJSON(), req.user);

  return res.json({
    data: {
      ...segarPolos,
      proyek: segarPolos.Project,
    },
    already_applied: Boolean(txResult.alreadyApplied),
    created_count: txResult.createdCount,
    created_item_ids: txResult.createdItemIds,
    summary: txResult.summary,
  });
});

router.get('/:id/estimasi', authWajib, muatRancangan, async (req, res) => {
  const detail_biaya = (req.rancangan.DesignItems || []).map((i) => {
    const harga_satuan = i.harga_satuan_snapshot !== null && i.harga_satuan_snapshot !== undefined
      ? Number(i.harga_satuan_snapshot)
      : Number(i.Decoration?.harga || 0);
    const jumlah = Number(i.jumlah || 1);
    const subtotal = harga_satuan * jumlah;

    const signedDek = i.Decoration
      ? attachSignedMediaUrls(
          typeof i.Decoration.toJSON === 'function' ? i.Decoration.toJSON() : { ...i.Decoration },
          req.user
        )
      : null;

    return {
      design_item_id: i.id,
      decoration_id: i.decoration_id,
      nama_dekorasi: i.Decoration?.nama_dekorasi || 'Dekorasi dihapus',
      kategori: i.Decoration?.kategori || '-',
      gambar: i.Decoration?.gambar || null,
      gambar_signed_url: signedDek?.gambar_signed_url || null,
      visibility: i.Decoration?.visibility || 'public',
      kontributor: namaKontributor(i.Decoration),
      is_active: i.Decoration?.is_active !== false,
      harga_satuan,
      harga_belum_ditentukan: harga_satuan === 0,
      jumlah,
      subtotal,
    };
  });

  const jumlah_jenis_dekorasi = detail_biaya.length;
  const total_unit_dekorasi = detail_biaya.reduce((s, r) => s + r.jumlah, 0);
  const total_estimasi = detail_biaya.reduce((s, r) => s + r.subtotal, 0);
  const jumlah_item_tanpa_harga = detail_biaya.filter((r) => r.harga_belum_ditentukan).length;

  // Anggaran proyek
  const rawAnggaran = req.rancangan.Project?.anggaran;
  const memilikiAnggaran = rawAnggaran !== null && rawAnggaran !== undefined && Number(rawAnggaran) > 0;
  const anggaran = memilikiAnggaran ? Number(rawAnggaran) : null;
  const sisa_anggaran = memilikiAnggaran ? anggaran - total_estimasi : null;

  let status_anggaran = 'belum_ditentukan';
  if (memilikiAnggaran) {
    if (total_estimasi < anggaran) {
      status_anggaran = 'dalam_anggaran';
    } else if (total_estimasi === anggaran) {
      status_anggaran = 'anggaran_tepat';
    } else {
      status_anggaran = 'melebihi_anggaran';
    }
  }

  const ringkasan = {
    jumlah_jenis_dekorasi,
    total_unit_dekorasi,
    total_estimasi,
    jumlah_item_tanpa_harga,
    anggaran,
    sisa_anggaran,
    status_anggaran,
  };

  return res.json({
    data: {
      rancangan: {
        id: req.rancangan.id,
        nama_rancangan: req.rancangan.nama_rancangan,
      },
      proyek: {
        id: req.rancangan.Project?.id,
        nama_proyek: req.rancangan.Project?.nama_proyek,
        nama_venue: req.rancangan.Project?.nama_venue,
        panjang_venue: req.rancangan.Project?.panjang_venue,
        lebar_venue: req.rancangan.Project?.lebar_venue,
        anggaran,
      },
      detail_biaya,
      ringkasan,
      total_estimasi,
      anggaran,
      sisa_anggaran,
      status_anggaran,
      // Backward compatibility fields
      rancangan_id: req.rancangan.id,
      rincian: detail_biaya,
      total: total_estimasi,
    },
  });
});

router.get('/:id/ekspor', authWajib, muatRancangan, async (req, res) => {
  const bolehEkspor = await hasEntitlement(req.user.id, ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED);
  if (!bolehEkspor) {
    const plan = await getUserPlan(req.user.id);
    return res.status(403).json({
      pesan: 'Ekspor rancangan ke PDF hanya tersedia pada paket Premium. Upgrade ke Premium untuk membuka fitur ini.',
      paket: plan,
    });
  }

  const pdf = buatPdfRancangan(req.rancangan);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="rancangan-${req.rancangan.id}.pdf"`);
  res.setHeader('Content-Length', pdf.length);
  return res.send(pdf);
});

module.exports = router;
