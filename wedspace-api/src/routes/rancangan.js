const express = require('express');
const { z } = require('zod');
const { Op } = require('sequelize');
const { sequelize, Design, DesignItem, Design3DElement, DesignStructure, DesignNote, Decoration, Project, User, Model3DLibrary } = require('../models');
const { authWajib } = require('../middleware/auth');
const { getUserPlan } = require('../services/subscription');
const { batasPaket } = require('../config/subscription');
const { buatPdfRancangan } = require('../services/pdf');
const { bisaMenggunakanDekorasi, namaKontributor } = require('../services/dekorasiAuth');
const geminiService = require('../services/gemini');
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

router.get('/:id', authWajib, muatRancangan, async (req, res) => {
  const polos = req.rancangan.toJSON();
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
      decoration_id: z.coerce.number().int().positive('decoration_id tidak valid'),
      posisi_x: angkaFinite('posisi_x'),
      posisi_y: angkaFinite('posisi_y'),
      rotasi: angkaFinite('rotasi').optional().default(0),
      jumlah: z.coerce.number().int().positive('Jumlah minimal 1').optional().default(1),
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

        // Validasi batas fisik venue sisi backend (memperhitungkan dimensi dekorasi dari DB & rotasi AABB)
        const cekBatas = validasiItem2D(i, d, req.rancangan.Project, idx);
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
          harga_satuan_snapshot: Number(dekorasiMap.get(i.decoration_id)?.harga || 0),
        });
      }
    }
  }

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

        // 3. Tambahkan item baru dengan snapshot harga katalog terkini
        if (itemsToCreate.length > 0) {
          await DesignItem.bulkCreate(itemsToCreate, { transaction: t });
        }
      }
    });
  } catch (err) {
    return res.status(500).json({
      pesan: 'Gagal menyimpan rancangan. Seluruh perubahan dibatalkan.',
      detail: err.message,
    });
  }

  const segar = await Design.findByPk(req.rancangan.id, {
    include: includeRancanganLengkap(),
  });
  const segarPolos = segar.toJSON();
  return res.json({
    data: {
      ...segarPolos,
      proyek: segarPolos.Project,
    },
  });
});

// =========================================================================
// SCENE 3D PERSISTENCE (WORKSPACE 3D: ITEMS + WALLS/DOORS/SHAPES + SETTINGS)
// =========================================================================

router.get('/:id/scene3d', authWajib, muatRancangan, async (req, res) => {
  const polos = req.rancangan.toJSON();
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
    is_visible: z.coerce.boolean().optional().default(true),
    is_locked: z.coerce.boolean().optional().default(false),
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
    elements: z.array(skemaElement).optional(),
    items: z.array(skemaItem3d).optional(),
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
    return res.status(500).json({
      pesan: 'Gagal menyimpan scene 3D. Seluruh perubahan dibatalkan.',
      detail: err.message,
    });
  }

  const segar = await Design.findByPk(req.rancangan.id, {
    include: includeRancanganLengkap(),
  });
  const segarPolos = segar.toJSON();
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
  selesai: z.coerce.boolean().optional().default(false),
});

const skemaUpdateCatatan = z.object({
  judul: z.string().min(1).max(150).optional(),
  isi: z.string().min(1, 'Isi catatan wajib diisi').optional(),
  warna: z.string().max(32).optional(),
  posisi_x: z.coerce.number().nullable().optional(),
  posisi_y: z.coerce.number().nullable().optional(),
  selesai: z.coerce.boolean().optional(),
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
// AI WORKSPACE ASSISTANT (2D & 3D: PILIH KATALOG, BUAT CUSTOM ASSET, STRUKTUR)
// =========================================================================

router.post('/:id/ai-asset', authWajib, muatRancangan, async (req, res) => {
  if (req.user.role !== 'wo') {
    return res.status(403).json({ pesan: 'AI Workspace hanya tersedia untuk Wedding Organizer.' });
  }

  const skema = z.object({
    prompt: z.string().min(2, 'Tuliskan permintaan aset atau penataan untuk AI.'),
    allow_custom: z.coerce.boolean().optional().default(true),
    mode: z.enum(['2d', '3d']).optional().default('3d'),
  });
  const parsed = skema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ pesan: parsed.error.issues[0].message });
  }

  const venue = ambilDimensiVenue(req.rancangan.Project);
  if (!venue.ok) {
    return res.status(400).json({ pesan: venue.pesan });
  }

  const katalog = await geminiService.ambilKatalogUntukGemini(req.user.id);
  const katalogMap = new Map(katalog.map((d) => [d.id, d]));

  const hasilAi = await geminiService.buatAksiAiWorkspace({
    prompt: parsed.data.prompt,
    proyek: req.rancangan.Project,
    katalog,
    existingItems: req.rancangan.DesignItems || [],
    allowCustom: parsed.data.allow_custom,
  });

  const daftarAksi = Array.isArray(hasilAi?.aksi) ? hasilAi.aksi : [];
  if (daftarAksi.length === 0) {
    return res.status(400).json({
      pesan: 'AI tidak menghasilkan aksi valid yang dapat diterapkan pada rancangan.',
    });
  }

  const venueW = venue.venueW; // meter
  const venueD = venue.venueD; // meter
  const venueWCm = venue.venueWidthCm;
  const venueDCm = venue.venueHeightCm;
  const aksiDiterapkan = [];

  class AiActionValidationError extends Error {
    constructor(message) {
      super(message);
      this.statusCode = 400;
    }
  }

  const clampWallCoord = (val, halfSpan, thickness) => {
    const safeHalf = Math.max(0, Math.floor(Math.max(0, halfSpan - thickness / 2) * 10000) / 10000);
    return Number(Math.max(-safeHalf, Math.min(safeHalf, val)).toFixed(4));
  };

  try {
    await sequelize.transaction(async (t) => {
      // Muat tembok 3D eksisting untuk resolusi parent_id pintu/jendela
      const existingWalls = await Design3DElement.findAll({
        where: { design_id: req.rancangan.id, element_type: 'wall' },
        order: [['id', 'ASC']],
        transaction: t,
      });

      const wallResolver = new Map(); // string(id or temp_id) -> { element, metrics }
      let lastWallEntry = null;

      for (const ew of existingWalls) {
        const check = validasiWall3D(ew, venueW, venueD);
        const g = ew.geometry_data || {};
        const fallbackLen = Math.max(0.2, Math.hypot((g.endX ?? 3) - (g.startX ?? 0), (g.endZ ?? 0) - (g.startZ ?? 0)));
        const metrics = check.ok ? check.wallMetrics : { length: fallbackLen, height: Number(g.height || 3), thickness: Number(g.thickness || 0.15) };
        const entry = { element: ew, metrics };
        wallResolver.set(String(ew.id), entry);
        lastWallEntry = entry;
      }

      for (const act of daftarAksi) {
        if (!act || !['add_existing', 'create_and_add', 'add_structure'].includes(act.jenis)) {
          throw new AiActionValidationError(`Jenis aksi AI tidak valid: "${act?.jenis || 'kosong'}".`);
        }

        if (act.jenis === 'add_existing') {
          const dekId = Number(act.decoration_id);
          const dek = katalogMap.get(dekId);
          if (!dek) {
            throw new AiActionValidationError(`Dekorasi dengan ID ${act.decoration_id} tidak ditemukan atau tidak dapat diakses.`);
          }
          const maxX = Math.max(0, venueWCm - Number(dek.panjang || 100));
          const maxY = Math.max(0, venueDCm - Number(dek.lebar || 100));
          const px = Math.round(Math.max(0, Math.min(Number(act.posisi_x || 0), maxX)));
          const py = Math.round(Math.max(0, Math.min(Number(act.posisi_y || 0), maxY)));
          const rot = ((Math.round(Number(act.rotasi || 0)) % 360) + 360) % 360;
          const jml = Math.max(1, Math.min(200, Math.round(Number(act.jumlah || 1))));

          const itemBaru = await DesignItem.create({
            design_id: req.rancangan.id,
            decoration_id: dek.id,
            posisi_x: px,
            posisi_y: py,
            rotasi: rot,
            jumlah: jml,
            harga_satuan_snapshot: Number(dek.harga || 0),
          }, { transaction: t });

          aksiDiterapkan.push({
            jenis: 'add_existing',
            nama: dek.nama_dekorasi,
            kategori: dek.kategori,
            jumlah: jml,
            design_item_id: itemBaru.id,
            alasan: act.alasan || 'Ditambahkan dari katalog WedSpace.',
          });
        } else if (act.jenis === 'create_and_add') {
          if (!parsed.data.allow_custom || !act.custom_dekorasi) {
            throw new AiActionValidationError('Aksi pembuatan dekorasi custom tidak diizinkan atau data custom_dekorasi kosong.');
          }
          const c = act.custom_dekorasi;
          const panjang = Math.max(20, Math.min(2000, Number(c.panjang || 150)));
          const lebar = Math.max(20, Math.min(2000, Number(c.lebar || 100)));
          const tinggi = Math.max(5, Math.min(600, Number(c.tinggi || 150)));
          const harga = Math.max(0, Math.round(Number(c.harga || 1000000)));

          const dekBaru = await Decoration.create({
            nama_dekorasi: String(c.nama_dekorasi || 'Dekorasi Custom AI').slice(0, 120),
            kategori: String(c.kategori || 'Aksesoris').slice(0, 60),
            harga,
            panjang,
            lebar,
            tinggi,
            deskripsi: c.deskripsi || `Dibuat via AI Workspace: ${parsed.data.prompt}`,
            created_by_user_id: req.user.id,
            visibility: 'private',
            is_active: true,
            model_3d_source: 'placeholder',
          }, { transaction: t });

          const maxX = Math.max(0, venueWCm - panjang);
          const maxY = Math.max(0, venueDCm - lebar);
          const px = Math.round(Math.max(0, Math.min(Number(act.posisi_x || maxX / 2), maxX)));
          const py = Math.round(Math.max(0, Math.min(Number(act.posisi_y || maxY / 2), maxY)));
          const rot = ((Math.round(Number(act.rotasi || 0)) % 360) + 360) % 360;
          const jml = Math.max(1, Math.min(200, Math.round(Number(act.jumlah || 1))));

          const itemBaru = await DesignItem.create({
            design_id: req.rancangan.id,
            decoration_id: dekBaru.id,
            posisi_x: px,
            posisi_y: py,
            rotasi: rot,
            jumlah: jml,
            harga_satuan_snapshot: harga,
          }, { transaction: t });

          aksiDiterapkan.push({
            jenis: 'create_and_add',
            nama: dekBaru.nama_dekorasi,
            kategori: dekBaru.kategori,
            jumlah: jml,
            decoration_id: dekBaru.id,
            design_item_id: itemBaru.id,
            alasan: act.alasan || 'Aset custom baru dibuat di Katalog Saya dan ditempatkan ke venue.',
          });
        } else if (act.jenis === 'add_structure') {
          const s = act.struktur;
          if (!s || typeof s !== 'object') {
            throw new AiActionValidationError('Data struktur AI kosong atau tidak valid.');
          }
          if (!['wall', 'door', 'window'].includes(s.tipe)) {
            throw new AiActionValidationError(`Tipe struktur AI tidak didukung: "${s.tipe}". Gunakan wall, door, atau window.`);
          }

          const tipe = s.tipe;
          const label = String(s.label || (tipe === 'door' ? 'Pintu AI' : tipe === 'window' ? 'Jendela AI' : 'Tembok AI')).slice(0, 120);
          const tempId = act.temp_id || s.temp_id || null;

          if (tipe === 'wall') {
            let geo;
            if (s.geometry_data && isFiniteNumber(s.geometry_data.startX) && isFiniteNumber(s.geometry_data.startZ) && isFiniteNumber(s.geometry_data.endX) && isFiniteNumber(s.geometry_data.endZ)) {
              const g = s.geometry_data;
              const thickness = isFiniteNumber(g.thickness) ? Number(g.thickness) : 0.15;
              const height = isFiniteNumber(g.height) ? Number(g.height) : 3.0;
              geo = {
                startX: Number(g.startX),
                startZ: Number(g.startZ),
                endX: Number(g.endX),
                endZ: Number(g.endZ),
                height,
                thickness,
                length: Number(Math.hypot(Number(g.endX) - Number(g.startX), Number(g.endZ) - Number(g.startZ)).toFixed(2)),
              };
            } else {
              // Konversi format cm (posisi_x, posisi_y, panjang, tebal, tinggi, rotasi) -> meter 3D
              const panjangM = Math.max(0.5, Math.min(venueW - 0.3, (isFiniteNumber(s.panjang) ? Number(s.panjang) : 300) / 100));
              const tebalM = Math.max(0.08, Math.min(0.6, (isFiniteNumber(s.tebal) ? Number(s.tebal) : 15) / 100));
              const tinggiM = Math.max(0.5, Math.min(6, (isFiniteNumber(s.tinggi) ? Number(s.tinggi) : 300) / 100));
              const rotRad = (((isFiniteNumber(act.rotasi) ? Number(act.rotasi) : 0) % 360) * Math.PI) / 180;
              const rawStartX = -venueW / 2 + (isFiniteNumber(act.posisi_x) ? Number(act.posisi_x) : venueWCm / 2 - (panjangM * 50)) / 100;
              const rawStartZ = -venueD / 2 + (isFiniteNumber(act.posisi_y) ? Number(act.posisi_y) : venueDCm / 2) / 100;
              const startX = clampWallCoord(rawStartX, venueW / 2, tebalM);
              const startZ = clampWallCoord(rawStartZ, venueD / 2, tebalM);
              const endX = clampWallCoord(startX + panjangM * Math.cos(rotRad), venueW / 2, tebalM);
              const endZ = clampWallCoord(startZ + panjangM * Math.sin(rotRad), venueD / 2, tebalM);
              geo = {
                startX,
                startZ,
                endX,
                endZ,
                height: Number(tinggiM.toFixed(2)),
                thickness: Number(tebalM.toFixed(2)),
                length: Number(Math.hypot(endX - startX, endZ - startZ).toFixed(2)),
              };
            }

            const candidateWall = { element_type: 'wall', name: label, geometry_data: geo };
            const cekWall = validasiWall3D(candidateWall, venueW, venueD);
            if (!cekWall.ok) {
              throw new AiActionValidationError(cekWall.pesan);
            }

            const elWall = await Design3DElement.create({
              design_id: req.rancangan.id,
              parent_id: null,
              element_type: 'wall',
              name: label,
              geometry_data: geo,
              material_data: s.material_data || { color: s.warna || '#F3EFEA', roughness: 0.72, texturePreset: 'plaster' },
              is_visible: true,
              is_locked: false,
            }, { transaction: t });

            const entry = { element: elWall, metrics: cekWall.wallMetrics };
            wallResolver.set(String(elWall.id), entry);
            if (tempId) wallResolver.set(String(tempId), entry);
            lastWallEntry = entry;

            // Sinkronisasi opsional ke tabel legacy DesignStructure bila diminta dari mode 2D
            if (parsed.data.mode === '2d') {
              await DesignStructure.create({
                design_id: req.rancangan.id,
                tipe: 'wall',
                label,
                posisi_x: Math.round((geo.startX + venueW / 2) * 100),
                posisi_y: Math.round((geo.startZ + venueD / 2) * 100),
                panjang: Math.round(cekWall.wallMetrics.length * 100),
                tebal: Math.round(geo.thickness * 100),
                tinggi: Math.round(geo.height * 100),
                rotasi: ((Math.round((Math.atan2(geo.endZ - geo.startZ, geo.endX - geo.startX) * 180) / Math.PI) % 360) + 360) % 360,
                warna: s.warna || '#EFE7DD',
              }, { transaction: t });
            }

            aksiDiterapkan.push({
              jenis: 'add_structure',
              nama: elWall.name,
              tipe: 'wall',
              element_3d_id: elWall.id,
              structure_id: elWall.id,
              alasan: act.alasan || 'Tembok 3D ditambahkan ke venue.',
            });
          } else {
            // Door atau Window: wajib memiliki tembok induk (parent_id) yang valid
            const requestedParent = act.parent_id ?? s.parent_id ?? null;
            let hostEntry = null;

            if (requestedParent !== null && requestedParent !== undefined && String(requestedParent).trim() !== '') {
              hostEntry = wallResolver.get(String(requestedParent)) || null;
              if (!hostEntry) {
                throw new AiActionValidationError(`${label}: tembok induk (parent_id: "${requestedParent}") tidak ditemukan.`);
              }
            } else if (lastWallEntry) {
              hostEntry = lastWallEntry;
            } else {
              // Jika venue belum memiliki tembok sama sekali, buatkan segmen tembok induk secara atomik
              const rawLenM = Math.max(2.6, Math.min(venueW - 0.4, ((isFiniteNumber(s.panjang) ? Number(s.panjang) : 140) / 100) + 1.6));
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
                throw new AiActionValidationError(cekAutoWall.pesan);
              }
              const autoWall = await Design3DElement.create({
                design_id: req.rancangan.id,
                parent_id: null,
                element_type: 'wall',
                name: 'Tembok Induk AI',
                geometry_data: autoGeo,
                material_data: { color: '#F3EFEA', roughness: 0.72, texturePreset: 'plaster' },
                is_visible: true,
                is_locked: false,
              }, { transaction: t });
              hostEntry = { element: autoWall, metrics: cekAutoWall.wallMetrics };
              wallResolver.set(String(autoWall.id), hostEntry);
              lastWallEntry = hostEntry;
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
            const sillHeight = tipe === 'window'
              ? (isFiniteNumber(gOp.sillHeight) ? Number(gOp.sillHeight) : 0.9)
              : 0;

            const opGeo = tipe === 'door'
              ? { width, height, offsetRatio, openDirection: gOp.openDirection || 'in' }
              : { width, height, sillHeight, offsetRatio };

            const cekOp = validasiOpening3D({ element_type: tipe, name: label, geometry_data: opGeo }, hostEntry.metrics);
            if (!cekOp.ok) {
              throw new AiActionValidationError(cekOp.pesan);
            }

            // Validasi overlap terhadap bukaan lain pada tembok induk yang sama
            const existingHostOpenings = await Design3DElement.findAll({
              where: {
                design_id: req.rancangan.id,
                parent_id: hostEntry.element.id,
                element_type: { [Op.in]: ['door', 'window'] },
              },
              transaction: t,
            });
            const intervalsOnHost = [cekOp.interval];
            for (const eo of existingHostOpenings) {
              const rEo = validasiOpening3D(eo, hostEntry.metrics);
              if (rEo.ok && rEo.interval) intervalsOnHost.push(rEo.interval);
            }
            const cekOverlapAi = validasiOverlapBukaan3D(intervalsOnHost);
            if (!cekOverlapAi.ok) {
              throw new AiActionValidationError(cekOverlapAi.pesan);
            }

            const elOp = await Design3DElement.create({
              design_id: req.rancangan.id,
              parent_id: hostEntry.element.id,
              element_type: tipe,
              name: label,
              geometry_data: opGeo,
              material_data: s.material_data || { color: s.warna || (tipe === 'door' ? '#7F1125' : '#BFDBFE') },
              is_visible: true,
              is_locked: false,
            }, { transaction: t });

            if (parsed.data.mode === '2d') {
              await DesignStructure.create({
                design_id: req.rancangan.id,
                tipe,
                label,
                posisi_x: Math.round(Math.max(0, Math.min(Number(act.posisi_x || venueWCm / 2), venueWCm))),
                posisi_y: Math.round(Math.max(0, Math.min(Number(act.posisi_y || 0), venueDCm))),
                panjang: Math.round(width * 100),
                tebal: Math.round(hostEntry.metrics.thickness * 100),
                tinggi: Math.round(height * 100),
                rotasi: 0,
                warna: s.warna || (tipe === 'door' ? '#7F1125' : '#D4E4F7'),
              }, { transaction: t });
            }

            aksiDiterapkan.push({
              jenis: 'add_structure',
              nama: elOp.name,
              tipe,
              element_3d_id: elOp.id,
              parent_id: hostEntry.element.id,
              structure_id: elOp.id,
              alasan: act.alasan || `${tipe === 'door' ? 'Pintu' : 'Jendela'} 3D ditambahkan pada tembok induk.`,
            });
          }
        }
      }

      if (aksiDiterapkan.length === 0) {
        throw new AiActionValidationError('Tidak ada aksi AI valid yang dapat diterapkan.');
      }
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({
      pesan: status === 400 ? err.message : 'Gagal menerapkan aksi AI ke rancangan.',
      detail: err.message,
    });
  }

  const segar = await Design.findByPk(req.rancangan.id, {
    include: includeRancanganLengkap(),
  });
  const segarPolos = segar.toJSON();

  return res.json({
    data: {
      sumber_ai: hasilAi.sumber,
      ringkasan: hasilAi.ringkasan,
      aksi_diterapkan: aksiDiterapkan,
      rancangan: {
        ...segarPolos,
        proyek: segarPolos.Project,
      },
    },
  });
});

router.get('/:id/estimasi', authWajib, muatRancangan, async (req, res) => {
  const detail_biaya = (req.rancangan.DesignItems || []).map((i) => {
    const harga_satuan = i.harga_satuan_snapshot !== null && i.harga_satuan_snapshot !== undefined
      ? Number(i.harga_satuan_snapshot)
      : Number(i.Decoration?.harga || 0);
    const jumlah = Number(i.jumlah || 1);
    const subtotal = harga_satuan * jumlah;

    return {
      design_item_id: i.id,
      decoration_id: i.decoration_id,
      nama_dekorasi: i.Decoration?.nama_dekorasi || 'Dekorasi dihapus',
      kategori: i.Decoration?.kategori || '-',
      gambar: i.Decoration?.gambar || null,
      visibility: i.Decoration?.visibility || 'public',
      kontributor: namaKontributor(i.Decoration),
      is_active: i.Decoration?.is_active !== false,
      harga_satuan,
      jumlah,
      subtotal,
    };
  });

  const jumlah_jenis_dekorasi = detail_biaya.length;
  const total_unit_dekorasi = detail_biaya.reduce((s, r) => s + r.jumlah, 0);
  const total_estimasi = detail_biaya.reduce((s, r) => s + r.subtotal, 0);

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
  const plan = await getUserPlan(req.user.id);
  if (!batasPaket(plan).ekspor_pdf) {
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
