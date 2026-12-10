/**
 * Validasi batas fisik venue sisi backend untuk Workspace 2D & Workspace 3D.
 *
 * Konvensi koordinat (sinkron dengan wedspace-web/src/utils/layoutBounds.js & WallGeometry.js):
 * - Venue 2D: origin (0, 0) di kiri-atas, X = [0 .. panjang_venue * 100] cm, Y = [0 .. lebar_venue * 100] cm.
 * - Posisi item 2D: sudut kiri-atas kotak tak terotasi, rotasi terhadap pusat kotak.
 * - Venue 3D: origin (0, 0, 0) di tengah lantai, X = [-panjang_venue/2 .. +panjang_venue/2] m,
 *   Z = [-lebar_venue/2 .. +lebar_venue/2] m, Y = elevasi ke atas (meter).
 */

const EPS = 1e-4;

function isFiniteNumber(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return false;
  if (typeof val === 'string' && val.trim() === '') return false;
  if (typeof val === 'object') return false;
  const n = Number(val);
  return Number.isFinite(n);
}

function normalisasiRotasi(deg) {
  const n = Number(deg);
  if (!Number.isFinite(n)) return 0;
  return ((Math.round(n) % 360) + 360) % 360;
}

function hitungDimensiRotasi(panjang, lebar, rotasiDeg = 0) {
  const w = Number(panjang);
  const h = Number(lebar);
  const theta = (normalisasiRotasi(rotasiDeg) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(theta));
  const sin = Math.abs(Math.sin(theta));
  return {
    rotatedWidth: w * cos + h * sin,
    rotatedHeight: w * sin + h * cos,
  };
}

function hitungBatasPosisi2D(panjangCm, lebarCm, rotasiDeg, venueWidthCm, venueHeightCm, scaleOpts = null) {
  const w = Number(panjangCm);
  const h = Number(lebarCm);
  const vW = Number(venueWidthCm);
  const vH = Number(venueHeightCm);
  const sX = scaleOpts?.scaleX !== undefined ? Math.abs(Number(scaleOpts.scaleX)) : 1;
  const sZ = scaleOpts?.scaleZ !== undefined ? Math.abs(Number(scaleOpts.scaleZ)) : 1;

  const { rotatedWidth, rotatedHeight } = hitungDimensiRotasi(w * sX, h * sZ, rotasiDeg);
  const offsetX = (rotatedWidth - w) / 2;
  const offsetY = (rotatedHeight - h) / 2;

  const rawMinX = Math.ceil(offsetX - 1e-9) + 0;
  const rawMaxX = Math.floor(vW - w - offsetX + 1e-9) + 0;
  const rawMinY = Math.ceil(offsetY - 1e-9) + 0;
  const rawMaxY = Math.floor(vH - h - offsetY + 1e-9) + 0;

  const melebihiX = rotatedWidth > vW + 1e-6 || rawMinX > rawMaxX;
  const melebihiY = rotatedHeight > vH + 1e-6 || rawMinY > rawMaxY;

  return {
    minX: rawMinX,
    maxX: rawMaxX,
    minY: rawMinY,
    maxY: rawMaxY,
    rotatedWidth,
    rotatedHeight,
    melebihiVenue: melebihiX || melebihiY,
  };
}

function ambilDimensiVenue(proyek) {
  const panjangM = Number(proyek?.panjang_venue);
  const lebarM = Number(proyek?.lebar_venue);
  if (!Number.isFinite(panjangM) || !Number.isFinite(lebarM) || panjangM <= 0 || lebarM <= 0) {
    return {
      ok: false,
      pesan: 'Dimensi venue pada proyek belum valid (panjang dan lebar venue harus lebih dari 0 meter).',
    };
  }
  return {
    ok: true,
    venueW: panjangM,
    venueD: lebarM,
    venueWidthCm: panjangM * 100,
    venueHeightCm: lebarM * 100,
  };
}

/**
 * Validasi 1 item dekorasi untuk Workspace 2D (PUT /api/rancangan/:id).
 */
function validasiItem2D(item, dekorasi, proyek, index = 0) {
  const venue = ambilDimensiVenue(proyek);
  if (!venue.ok) return { ok: false, pesan: venue.pesan, field: 'venue' };

  if (!isFiniteNumber(item.posisi_x) || !isFiniteNumber(item.posisi_y) || !isFiniteNumber(item.rotasi ?? 0)) {
    return {
      ok: false,
      pesan: `Item #${index + 1} (${dekorasi?.nama_dekorasi || item.decoration_id}): posisi_x, posisi_y, dan rotasi harus berupa angka valid.`,
      field: 'posisi',
    };
  }

  const w = Number(dekorasi?.panjang);
  const h = Number(dekorasi?.lebar);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return {
      ok: false,
      pesan: `Dimensi dekorasi "${dekorasi?.nama_dekorasi || item.decoration_id}" tidak valid.`,
      field: 'dimensi_dekorasi',
    };
  }

  const px = Number(item.posisi_x);
  const py = Number(item.posisi_y);
  const rot = Number(item.rotasi ?? 0);

  const t3 = item.transform_3d || {};
  const rawScaleX = t3.scaleX !== undefined ? t3.scaleX : 1;
  const rawScaleZ = t3.scaleZ !== undefined ? t3.scaleZ : 1;
  if (!isFiniteNumber(rawScaleX) || !isFiniteNumber(rawScaleZ)) {
    return {
      ok: false,
      pesan: `Skala transform_3d pada "${dekorasi.nama_dekorasi}" harus berupa angka valid.`,
      field: 'transform_3d.scale',
    };
  }
  const sX = Math.abs(Number(rawScaleX));
  const sZ = Math.abs(Number(rawScaleZ));
  if (sX < 0.05 || sX > 20 || sZ < 0.05 || sZ > 20) {
    return {
      ok: false,
      pesan: `Skala dekorasi "${dekorasi.nama_dekorasi}" harus berada dalam rentang 0.05–20.`,
      field: 'transform_3d.scale',
    };
  }

  const bounds = hitungBatasPosisi2D(w, h, rot, venue.venueWidthCm, venue.venueHeightCm, { scaleX: sX, scaleZ: sZ });
  if (bounds.melebihiVenue) {
    return {
      ok: false,
      pesan: `Ukuran dekorasi "${dekorasi.nama_dekorasi}" setelah rotasi ${normalisasiRotasi(rot)}° melebihi ukuran venue (${venue.venueW}m × ${venue.venueD}m).`,
      field: 'dimensi_dekorasi',
    };
  }

  if (px < bounds.minX - EPS || px > bounds.maxX + EPS) {
    return {
      ok: false,
      pesan: `Posisi X dekorasi "${dekorasi.nama_dekorasi}" (${px} cm) berada di luar batas venue (rentang valid: ${bounds.minX}–${bounds.maxX} cm).`,
      field: 'posisi_x',
    };
  }

  if (py < bounds.minY - EPS || py > bounds.maxY + EPS) {
    return {
      ok: false,
      pesan: `Posisi Y dekorasi "${dekorasi.nama_dekorasi}" (${py} cm) berada di luar batas venue (rentang valid: ${bounds.minY}–${bounds.maxY} cm).`,
      field: 'posisi_y',
    };
  }

  return { ok: true };
}

/**
 * Validasi 1 item dekorasi pada Workspace 3D (memperhitungkan transform_3d scale & rotasi).
 */
function validasiItem3D(item, dekorasi, proyek, index = 0) {
  const venue = ambilDimensiVenue(proyek);
  if (!venue.ok) return { ok: false, pesan: venue.pesan, field: 'venue' };

  if (!isFiniteNumber(item.posisi_x) || !isFiniteNumber(item.posisi_y) || !isFiniteNumber(item.rotasi ?? 0)) {
    return {
      ok: false,
      pesan: `Item 3D #${index + 1} (${dekorasi?.nama_dekorasi || item.decoration_id}): koordinat atau rotasi tidak valid.`,
      field: 'posisi',
    };
  }

  const wCm = Number(dekorasi?.panjang);
  const dCm = Number(dekorasi?.lebar);
  if (!Number.isFinite(wCm) || !Number.isFinite(dCm) || wCm <= 0 || dCm <= 0) {
    return {
      ok: false,
      pesan: `Dimensi dekorasi "${dekorasi?.nama_dekorasi || item.decoration_id}" tidak valid.`,
      field: 'dimensi_dekorasi',
    };
  }

  const t3 = item.transform_3d || {};
  const scaleX = t3.scaleX !== undefined ? t3.scaleX : 1;
  const scaleY = t3.scaleY !== undefined ? t3.scaleY : 1;
  const scaleZ = t3.scaleZ !== undefined ? t3.scaleZ : 1;
  const elevationY = t3.elevationY !== undefined ? t3.elevationY : 0;
  const rotX = t3.rotX !== undefined ? t3.rotX : 0;
  const rotZ = t3.rotZ !== undefined ? t3.rotZ : 0;

  for (const [k, v] of Object.entries({ scaleX, scaleY, scaleZ, elevationY, rotX, rotZ })) {
    if (!isFiniteNumber(v)) {
      return { ok: false, pesan: `Properti transform_3d.${k} pada "${dekorasi.nama_dekorasi}" harus berupa angka valid.`, field: `transform_3d.${k}` };
    }
  }

  const sX = Math.abs(Number(scaleX));
  const sY = Math.abs(Number(scaleY));
  const sZ = Math.abs(Number(scaleZ));
  if (sX < 0.05 || sX > 20 || sY < 0.05 || sY > 20 || sZ < 0.05 || sZ > 20) {
    return { ok: false, pesan: `Skala dekorasi "${dekorasi.nama_dekorasi}" harus berada dalam rentang 0.05–20.`, field: 'transform_3d.scale' };
  }
  if (Number(elevationY) < -2 || Number(elevationY) > 50) {
    return { ok: false, pesan: `Elevasi dekorasi "${dekorasi.nama_dekorasi}" berada di luar rentang wajar (-2m s/d 50m).`, field: 'transform_3d.elevationY' };
  }

  // Konversi ke koordinat 3D meter (identik dengan Visualisasi3DView.vue)
  const dimW = wCm / 100;
  const dimD = dCm / 100;
  const centerX = -venue.venueW / 2 + Number(item.posisi_x) / 100 + dimW / 2;
  const centerZ = -venue.venueD / 2 + Number(item.posisi_y) / 100 + dimD / 2;

  const { rotatedWidth, rotatedHeight } = hitungDimensiRotasi(dimW * sX, dimD * sZ, Number(item.rotasi ?? 0));
  const halfW = venue.venueW / 2;
  const halfD = venue.venueD / 2;
  const tol = 0.02; // toleransi 2 cm akibat pembulatan integer cm <-> meter

  if (centerX - rotatedWidth / 2 < -halfW - tol || centerX + rotatedWidth / 2 > halfW + tol) {
    return {
      ok: false,
      pesan: `Dekorasi 3D "${dekorasi.nama_dekorasi}" keluar dari batas horizontal venue (${venue.venueW}m).`,
      field: 'posisi_x',
    };
  }
  if (centerZ - rotatedHeight / 2 < -halfD - tol || centerZ + rotatedHeight / 2 > halfD + tol) {
    return {
      ok: false,
      pesan: `Dekorasi 3D "${dekorasi.nama_dekorasi}" keluar dari batas vertikal/kedalaman venue (${venue.venueD}m).`,
      field: 'posisi_y',
    };
  }

  return { ok: true };
}

/**
 * Validasi elemen tembok 3D (memperhitungkan titik awal, titik akhir, panjang, tinggi, dan ketebalan).
 */
function validasiWall3D(el, venueW, venueD) {
  const g = el.geometry_data || {};
  const startX = g.startX;
  const startZ = g.startZ;
  const endX = g.endX !== undefined ? g.endX : (isFiniteNumber(startX) && isFiniteNumber(g.length) ? Number(startX) + Number(g.length) : undefined);
  const endZ = g.endZ !== undefined ? g.endZ : startZ;
  const height = g.height !== undefined ? g.height : 3.0;
  const thickness = g.thickness !== undefined ? g.thickness : 0.15;

  for (const [k, v] of Object.entries({ startX, startZ, endX, endZ, height, thickness })) {
    if (!isFiniteNumber(v)) {
      return { ok: false, pesan: `Tembok "${el.name}": parameter geometry_data.${k} harus berupa angka valid.`, field: `geometry_data.${k}` };
    }
  }
  if (g.length !== undefined && (!isFiniteNumber(g.length) || Number(g.length) <= 0)) {
    return { ok: false, pesan: `Tembok "${el.name}": panjang tembok tidak valid.`, field: 'geometry_data.length' };
  }

  const sx = Number(startX);
  const sz = Number(startZ);
  const ex = Number(endX);
  const ez = Number(endZ);
  const h = Number(height);
  const t = Number(thickness);

  if (h <= 0 || h > 50) {
    return { ok: false, pesan: `Tembok "${el.name}": tinggi tembok harus lebih dari 0 dan maksimal 50 meter.`, field: 'geometry_data.height' };
  }
  if (t <= 0 || t > Math.min(5, venueW, venueD)) {
    return { ok: false, pesan: `Tembok "${el.name}": ketebalan tembok (${t}m) tidak valid atau melebihi batas ruang venue.`, field: 'geometry_data.thickness' };
  }

  const segLen = Math.hypot(ex - sx, ez - sz);
  if (segLen < 0.1) {
    return { ok: false, pesan: `Tembok "${el.name}": panjang segmen tembok minimal 0.1 meter.`, field: 'geometry_data.length' };
  }

  const halfW = venueW / 2;
  const halfD = venueD / 2;
  const halfT = t / 2;

  const minX = Math.min(sx, ex) - halfT;
  const maxX = Math.max(sx, ex) + halfT;
  const minZ = Math.min(sz, ez) - halfT;
  const maxZ = Math.max(sz, ez) + halfT;

  if (minX < -halfW - EPS || maxX > halfW + EPS || minZ < -halfD - EPS || maxZ > halfD + EPS) {
    return {
      ok: false,
      pesan: `Tembok "${el.name}" beserta ketebalannya (${t}m) melampaui batas fisik venue (${venueW}m × ${venueD}m).`,
      field: 'geometry_data',
    };
  }

  return { ok: true, wallMetrics: { length: segLen, height: h, thickness: t } };
}

/**
 * Validasi elemen pintu & jendela 3D terhadap tembok induknya.
 */
function validasiOpening3D(el, hostMetrics) {
  const g = el.geometry_data || {};
  const isDoor = el.element_type === 'door';
  const width = g.width !== undefined ? g.width : (isDoor ? 1.1 : 1.4);
  const height = g.height !== undefined ? g.height : (isDoor ? 2.15 : 1.2);
  const offsetRatio = g.offsetRatio !== undefined ? g.offsetRatio : 0.5;
  const sillHeight = isDoor ? 0 : (g.sillHeight !== undefined ? g.sillHeight : 0.9);

  for (const [k, v] of Object.entries({ width, height, offsetRatio, sillHeight })) {
    if (!isFiniteNumber(v)) {
      return { ok: false, pesan: `${el.name}: parameter geometry_data.${k} harus berupa angka valid.`, field: `geometry_data.${k}` };
    }
  }

  const ow = Number(width);
  const oh = Number(height);
  const ratio = Number(offsetRatio);
  const sill = Number(sillHeight);

  if (ow <= 0 || oh <= 0) {
    return { ok: false, pesan: `${el.name}: lebar dan tinggi bukaan harus lebih dari 0 meter.`, field: 'geometry_data' };
  }
  if (ratio <= 0 || ratio >= 1) {
    return { ok: false, pesan: `${el.name}: offsetRatio harus berada di antara 0 dan 1 pada tembok induk.`, field: 'geometry_data.offsetRatio' };
  }
  if (sill < 0) {
    return { ok: false, pesan: `${el.name}: sillHeight tidak boleh negatif.`, field: 'geometry_data.sillHeight' };
  }

  if (ow > hostMetrics.length + EPS) {
    return { ok: false, pesan: `${el.name}: lebar bukaan (${ow}m) melebihi panjang tembok induk (${hostMetrics.length.toFixed(2)}m).`, field: 'geometry_data.width' };
  }
  if (sill + oh > hostMetrics.height + EPS) {
    return { ok: false, pesan: `${el.name}: tinggi dan elevasi bukaan (${(sill + oh).toFixed(2)}m) melebihi tinggi tembok induk (${hostMetrics.height}m).`, field: 'geometry_data.height' };
  }

  const center = ratio * hostMetrics.length;
  const openingStart = center - ow / 2;
  const openingEnd = center + ow / 2;
  if (openingStart < -EPS || openingEnd > hostMetrics.length + EPS) {
    return { ok: false, pesan: `${el.name}: posisi bukaan keluar dari rentang panjang tembok induk.`, field: 'geometry_data.offsetRatio' };
  }

  return { ok: true, interval: { name: el.name || (isDoor ? 'Pintu' : 'Jendela'), openingStart, openingEnd } };
}

/**
 * Validasi bahwa tidak ada dua bukaan (pintu/jendela) yang saling overlap pada tembok yang sama.
 * Dua bukaan dianggap overlap jika next.openingStart < current.openingEnd - EPS.
 * Bukaan yang tepat bersentuhan pada batas interval tetap diperbolehkan.
 */
function validasiOverlapBukaan3D(openingsWithIntervals = []) {
  if (!Array.isArray(openingsWithIntervals) || openingsWithIntervals.length < 2) {
    return { ok: true };
  }
  const sorted = [...openingsWithIntervals].sort((a, b) => a.openingStart - b.openingStart);
  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    if (next.openingStart < current.openingEnd - EPS) {
      return {
        ok: false,
        pesan: `Bukaan "${next.name}" bertabrakan (overlap) dengan "${current.name}" pada tembok induk yang sama.`,
        field: 'geometry_data.offsetRatio',
      };
    }
  }
  return { ok: true };
}

/**
 * Validasi elemen plafon (ceiling) 3D.
 */
function validasiCeiling3D(el, venueW, venueD) {
  const g = el.geometry_data || {};
  const width = g.width !== undefined ? g.width : venueW;
  const depth = g.depth !== undefined ? g.depth : venueD;
  const height = g.height !== undefined ? g.height : 3.2;
  const thickness = g.thickness !== undefined ? g.thickness : 0.12;
  const pos = el.position_data || { x: 0, y: 0, z: 0 };

  for (const [k, v] of Object.entries({ width, depth, height, thickness, x: pos.x ?? 0, y: pos.y ?? 0, z: pos.z ?? 0 })) {
    if (!isFiniteNumber(v)) {
      return { ok: false, pesan: `Plafon "${el.name}": parameter ${k} harus berupa angka valid.`, field: k };
    }
  }

  const w = Number(width);
  const d = Number(depth);
  const h = Number(height);
  const t = Number(thickness);
  const px = Number(pos.x ?? 0);
  const pz = Number(pos.z ?? 0);

  if (w <= 0 || d <= 0 || h <= 0 || h > 50 || t <= 0 || t > 5) {
    return { ok: false, pesan: `Plafon "${el.name}": dimensi atau tinggi plafon tidak valid.`, field: 'geometry_data' };
  }

  const halfW = venueW / 2;
  const halfD = venueD / 2;
  if (px - w / 2 < -halfW - EPS || px + w / 2 > halfW + EPS || pz - d / 2 < -halfD - EPS || pz + d / 2 > halfD + EPS) {
    return { ok: false, pesan: `Plafon "${el.name}" (${w}m × ${d}m) melebihi batas venue (${venueW}m × ${venueD}m).`, field: 'geometry_data' };
  }

  return { ok: true };
}

/**
 * Validasi elemen basic shape (primitive) 3D.
 */
function validasiPrimitive3D(el, venueW, venueD) {
  const g = el.geometry_data || {};
  const width = g.width !== undefined ? g.width : 1;
  const height = g.height !== undefined ? g.height : 1;
  const depth = g.depth !== undefined ? g.depth : 1;
  const pos = el.position_data || { x: 0, y: 0, z: 0 };
  const rot = el.rotation_data || { x: 0, y: 0, z: 0 };
  const sc = el.scale_data || { x: 1, y: 1, z: 1 };

  const numericChecks = {
    width, height, depth,
    posX: pos.x ?? 0, posY: pos.y ?? 0, posZ: pos.z ?? 0,
    rotX: rot.x ?? 0, rotY: rot.y ?? 0, rotZ: rot.z ?? 0,
    scaleX: sc.x ?? 1, scaleY: sc.y ?? 1, scaleZ: sc.z ?? 1,
  };
  for (const [k, v] of Object.entries(numericChecks)) {
    if (!isFiniteNumber(v)) {
      return { ok: false, pesan: `Objek "${el.name}": nilai ${k} harus berupa angka valid.`, field: k };
    }
  }

  const w = Number(width);
  const h = Number(height);
  const d = Number(depth);
  const sX = Math.abs(Number(sc.x ?? 1));
  const sY = Math.abs(Number(sc.y ?? 1));
  const sZ = Math.abs(Number(sc.z ?? 1));
  if (w <= 0 || h <= 0 || d <= 0 || sX < 0.05 || sX > 20 || sY < 0.05 || sY > 20 || sZ < 0.05 || sZ > 20) {
    return { ok: false, pesan: `Objek "${el.name}": dimensi atau skala tidak valid.`, field: 'geometry_data' };
  }

  const px = Number(pos.x ?? 0);
  const py = Number(pos.y ?? 0);
  const pz = Number(pos.z ?? 0);
  if (py < -2 || py > 50) {
    return { ok: false, pesan: `Objek "${el.name}": posisi Y (${py}m) di luar rentang wajar.`, field: 'position_data.y' };
  }

  const shape = g.shape || 'box';
  const baseW = shape === 'sphere' ? Math.max(w, h, d) : w;
  const baseD = shape === 'sphere' ? Math.max(w, h, d) : d;
  const { rotatedWidth, rotatedHeight } = hitungDimensiRotasi(baseW * sX, baseD * sZ, Number(rot.y ?? 0));

  const halfW = venueW / 2;
  const halfD = venueD / 2;
  if (px - rotatedWidth / 2 < -halfW - EPS || px + rotatedWidth / 2 > halfW + EPS || pz - rotatedHeight / 2 < -halfD - EPS || pz + rotatedHeight / 2 > halfD + EPS) {
    return { ok: false, pesan: `Objek "${el.name}" keluar dari batas fisik venue (${venueW}m × ${venueD}m).`, field: 'position_data' };
  }

  return { ok: true };
}

/**
 * Validasi scene_3d_settings (khusus dimensi lantai & nilai numerik, tanpa mengubah material/warna).
 */
function validasiScene3DSettings(settings, venueW, venueD) {
  if (!settings || typeof settings !== 'object') return { ok: true };

  if (settings.floor && typeof settings.floor === 'object') {
    const f = settings.floor;
    if (f.width !== undefined) {
      if (!isFiniteNumber(f.width) || Number(f.width) <= 0 || Number(f.width) > venueW + EPS) {
        return { ok: false, pesan: `Ukuran panjang lantai (${f.width}m) tidak valid atau melebihi panjang venue (${venueW}m).`, field: 'scene_3d_settings.floor.width' };
      }
    }
    if (f.depth !== undefined) {
      if (!isFiniteNumber(f.depth) || Number(f.depth) <= 0 || Number(f.depth) > venueD + EPS) {
        return { ok: false, pesan: `Ukuran lebar lantai (${f.depth}m) tidak valid atau melebihi lebar venue (${venueD}m).`, field: 'scene_3d_settings.floor.depth' };
      }
    }
    for (const k of ['roughness', 'textureScale', 'textureRotation']) {
      if (f[k] !== undefined && !isFiniteNumber(f[k])) {
        return { ok: false, pesan: `Parameter scene_3d_settings.floor.${k} harus berupa angka valid.`, field: `scene_3d_settings.floor.${k}` };
      }
    }
  }

  if (settings.lighting && typeof settings.lighting === 'object') {
    for (const k of ['ambientIntensity', 'directionalIntensity']) {
      if (settings.lighting[k] !== undefined && !isFiniteNumber(settings.lighting[k])) {
        return { ok: false, pesan: `Parameter scene_3d_settings.lighting.${k} harus berupa angka valid.`, field: `scene_3d_settings.lighting.${k}` };
      }
    }
  }

  return { ok: true };
}

/**
 * Validasi menyeluruh seluruh array elements pada PUT /api/rancangan/:id/scene3d.
 */
function validasiElements3D(elements, proyek) {
  const venue = ambilDimensiVenue(proyek);
  if (!venue.ok) return { ok: false, pesan: venue.pesan, field: 'venue' };

  const wallMetricsMap = new Map();
  const wallCanonicalKeyMap = new Map(); // string(id or temp_id) -> canonical wall key
  const openingsByWall = new Map(); // canonical wall key -> Array<{ name, openingStart, openingEnd }>
  const hostElements = elements.filter((e) => !['door', 'window'].includes(e.element_type));
  const childElements = elements.filter((e) => ['door', 'window'].includes(e.element_type));

  for (let idx = 0; idx < hostElements.length; idx++) {
    const el = hostElements[idx];
    if (el.element_type === 'wall') {
      const r = validasiWall3D(el, venue.venueW, venue.venueD);
      if (!r.ok) return r;
      const canonicalKey = el.id !== undefined ? `id:${el.id}` : (el.temp_id ? `tmp:${el.temp_id}` : `idx:${idx}`);
      if (el.id !== undefined) {
        wallMetricsMap.set(String(el.id), r.wallMetrics);
        wallCanonicalKeyMap.set(String(el.id), canonicalKey);
      }
      if (el.temp_id) {
        wallMetricsMap.set(String(el.temp_id), r.wallMetrics);
        wallCanonicalKeyMap.set(String(el.temp_id), canonicalKey);
      }
    } else if (el.element_type === 'ceiling') {
      const r = validasiCeiling3D(el, venue.venueW, venue.venueD);
      if (!r.ok) return r;
    } else if (el.element_type === 'primitive') {
      const r = validasiPrimitive3D(el, venue.venueW, venue.venueD);
      if (!r.ok) return r;
    }
  }

  for (const child of childElements) {
    const rawParent = child.parent_id !== null && child.parent_id !== undefined ? String(child.parent_id) : null;
    const hostMetrics = rawParent ? wallMetricsMap.get(rawParent) : null;

    if (!hostMetrics) {
      // Jika child adalah elemen lama yang tembok induknya baru saja dihapus dari payload,
      // biarkan mekanisme orphan cleanup di transaksi menghapusnya (konsisten dengan perilaku eksisting).
      const isExistingChild = typeof child.id === 'number' || (typeof child.id === 'string' && /^\d+$/.test(child.id));
      if (isExistingChild) continue;
      return {
        ok: false,
        pesan: `${child.name}: harus terpasang pada tembok induk (parent_id) yang valid.`,
        field: 'parent_id',
      };
    }

    const r = validasiOpening3D(child, hostMetrics);
    if (!r.ok) return r;

    const canonicalWallKey = wallCanonicalKeyMap.get(rawParent);
    if (canonicalWallKey && r.interval) {
      if (!openingsByWall.has(canonicalWallKey)) openingsByWall.set(canonicalWallKey, []);
      openingsByWall.get(canonicalWallKey).push(r.interval);
    }
  }

  // Validasi overlap antar bukaan pada setiap tembok induk yang sama
  for (const intervals of openingsByWall.values()) {
    const cekOverlap = validasiOverlapBukaan3D(intervals);
    if (!cekOverlap.ok) return cekOverlap;
  }

  return { ok: true };
}

module.exports = {
  isFiniteNumber,
  normalisasiRotasi,
  hitungDimensiRotasi,
  hitungBatasPosisi2D,
  ambilDimensiVenue,
  validasiItem2D,
  validasiItem3D,
  validasiWall3D,
  validasiOpening3D,
  validasiOverlapBukaan3D,
  validasiCeiling3D,
  validasiPrimitive3D,
  validasiScene3DSettings,
  validasiElements3D,
};
