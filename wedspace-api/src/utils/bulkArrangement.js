/**
 * Deterministic Bulk Arrangement Engine (Susun Massal) — Backend Shared Module.
 *
 * Pure geometric placement & collision engine (ZERO AI calls, ZERO DB queries).
 * Coordinates use WedSpace 2D convention (centimeters, origin top-left 0..venueWidthCm x 0..venueHeightCm),
 * 100% synchronized with `venueBounds.js` and `wedspace-web/src/utils/bulkArrangement.js`.
 */

const {
  normalisasiRotasi,
  hitungDimensiRotasi,
  hitungBatasPosisi2D,
} = require('./venueBounds');

const BULK_MAX_QUANTITY = 200;
const SUPPORTED_PATTERNS = ['theater', 'two_block', 'grid'];
const DOOR_CLEARANCE_CM = 60;
const WINDOW_CLEARANCE_CM = 30;
const OVERLAP_EPS = 0.5; // 0.5cm rounding tolerance so touching integer-rounded neighbors don't false-positive

function getItemAabbCm(posisiX, posisiY, baseW, baseH, rotasiDeg = 0, scaleX = 1, scaleZ = 1) {
  const sX = Math.abs(Number(scaleX) || 1);
  const sZ = Math.abs(Number(scaleZ) || 1);
  const { rotatedWidth, rotatedHeight } = hitungDimensiRotasi(baseW * sX, baseH * sZ, rotasiDeg);
  const cx = Number(posisiX) + baseW / 2;
  const cy = Number(posisiY) + baseH / 2;
  return {
    minX: cx - rotatedWidth / 2,
    maxX: cx + rotatedWidth / 2,
    minY: cy - rotatedHeight / 2,
    maxY: cy + rotatedHeight / 2,
  };
}

function aabbOverlaps(a, b, eps = OVERLAP_EPS) {
  return !(
    a.maxX <= b.minX + eps ||
    b.maxX <= a.minX + eps ||
    a.maxY <= b.minY + eps ||
    b.maxY <= a.minY + eps
  );
}

function segmentIntersectsAabb(x1, y1, x2, y2, pad, box, eps = OVERLAP_EPS) {
  const expand = Math.max(0, Number(pad || 0) - eps);
  const minX = box.minX - expand;
  const maxX = box.maxX + expand;
  const minY = box.minY - expand;
  const maxY = box.maxY + expand;

  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;

  const clip = (p, q) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, x1 - minX) &&
    clip(dx, maxX - x1) &&
    clip(-dy, y1 - minY) &&
    clip(dy, maxY - y1) &&
    t0 <= t1
  );
}

function isFlatFloorCovering(dek = {}) {
  const kat = String(dek.kategori || '').trim().toLowerCase();
  const nama = String(dek.nama_dekorasi || '').trim().toLowerCase();
  const tinggi = Number(dek.tinggi || 0);
  if (kat === 'karpet' || kat === 'lantai' || kat === 'flooring') return true;
  if (/karpet|carpet|runner|permadani|alas\s+lantai|dance\s*floor/.test(nama)) return true;
  if (tinggi > 0 && tinggi <= 15) return true;
  return false;
}

/**
 * Converts existing Design3DElements (meters, centered origin) & DesignStructures (cm, top-left origin)
 * into 2D obstacles in centimeters (walls as exact segments so angled walls never block empty floor).
 */
function buildStructureObstaclesCm(elements3d = [], structures2d = [], venueW, venueD) {
  const obstacles = [];
  const wallMap = new Map();

  for (const el of elements3d || []) {
    if (el.is_visible === false) continue;
    if (el.element_type === 'wall' && el.geometry_data) {
      const g = el.geometry_data;
      const thick = Math.max(0.08, Number(g.thickness || 0.15));
      const sx = (Number(g.startX || 0) + venueW / 2) * 100;
      const sy = (Number(g.startZ || 0) + venueD / 2) * 100;
      const ex = (Number(g.endX || 0) + venueW / 2) * 100;
      const ey = (Number(g.endZ || 0) + venueD / 2) * 100;
      const halfT = (thick * 100) / 2;
      const box = {
        type: 'wall',
        shape: 'segment',
        label: el.name || 'Tembok',
        sx,
        sy,
        ex,
        ey,
        halfT,
        minX: Math.min(sx, ex) - halfT,
        maxX: Math.max(sx, ex) + halfT,
        minY: Math.min(sy, ey) - halfT,
        maxY: Math.max(sy, ey) + halfT,
      };
      obstacles.push(box);
      wallMap.set(String(el.id), { sx, sy, ex, ey, halfT });
    }
  }

  for (const el of elements3d || []) {
    if (el.is_visible === false) continue;
    if ((el.element_type === 'door' || el.element_type === 'window') && el.geometry_data) {
      const host = wallMap.get(String(el.parent_id));
      if (!host) continue;
      const g = el.geometry_data;
      const ratio = Math.max(0, Math.min(1, Number(g.offsetRatio ?? 0.5)));
      const widthCm = Math.max(40, Number(g.width || 1.2) * 100);
      const cx = host.sx + (host.ex - host.sx) * ratio;
      const cy = host.sy + (host.ey - host.sy) * ratio;
      const clearance = el.element_type === 'door' ? DOOR_CLEARANCE_CM : WINDOW_CLEARANCE_CM;
      const halfSpan = widthCm / 2 + clearance * 0.5;
      obstacles.push({
        type: el.element_type,
        label: el.name || (el.element_type === 'door' ? 'Pintu' : 'Jendela'),
        minX: cx - halfSpan,
        maxX: cx + halfSpan,
        minY: cy - Math.max(host.halfT + clearance, halfSpan * 0.6),
        maxY: cy + Math.max(host.halfT + clearance, halfSpan * 0.6),
      });
    }
  }

  // Legacy 2D structures (only when no 3D walls duplicate them)
  if ((elements3d || []).length === 0) {
    for (const s of structures2d || []) {
      const w = Number(s.panjang || 120);
      const h = Number(s.tebal || 15);
      const clearance = s.tipe === 'door' ? DOOR_CLEARANCE_CM : s.tipe === 'window' ? WINDOW_CLEARANCE_CM : 0;
      const box = getItemAabbCm(Number(s.posisi_x || 0), Number(s.posisi_y || 0), w, h, Number(s.rotasi || 0));
      obstacles.push({
        type: s.tipe || 'wall',
        label: s.label || 'Struktur',
        minX: box.minX - clearance,
        maxX: box.maxX + clearance,
        minY: box.minY - clearance,
        maxY: box.maxY + clearance,
      });
    }
  }

  return obstacles;
}

function buildExistingItemObstaclesCm(existingItems = []) {
  const obstacles = [];
  for (const item of existingItems || []) {
    const dek = item.Decoration || item.decoration || item;
    const t3 = item.transform_3d || {};
    if (t3.isVisible === false) continue;
    if (Number(t3.elevationY || 0) >= 1.5) continue;
    if (isFlatFloorCovering(dek)) continue;
    const baseW = Math.max(1, Number(dek.panjang || 100));
    const baseH = Math.max(1, Number(dek.lebar || 100));
    const box = getItemAabbCm(
      Number(item.posisi_x || 0),
      Number(item.posisi_y || 0),
      baseW,
      baseH,
      Number(item.rotasi || 0),
      t3.scaleX ?? 1,
      t3.scaleZ ?? 1
    );
    obstacles.push({
      id: item.id,
      label: dek.nama_dekorasi || `Item #${item.id || ''}`,
      ...box,
    });
  }
  return obstacles;
}

/**
 * Computes raw local centers (relative to arrangement center 0,0) for each instance.
 */
function computeLocalOffsets({ quantity, pattern, columns, w, h, spacingX, spacingY, aisleWidth }) {
  const cols = Math.max(1, Math.min(quantity, Math.round(columns)));
  const rows = Math.ceil(quantity / cols);
  const stepX = w + spacingX;
  const stepY = h + spacingY;

  const isTwoBlock = pattern === 'two_block' && cols >= 2;
  const leftCols = isTwoBlock ? Math.ceil(cols / 2) : cols;
  const rightCols = isTwoBlock ? cols - leftCols : 0;
  const extraAisle = isTwoBlock ? Math.max(0, aisleWidth - spacingX) : 0;

  const totalWidth = cols * w + (cols - 1) * spacingX + extraAisle;
  const totalHeight = rows * h + (rows - 1) * spacingY;

  const colCenterX = (colIdx, rowCount) => {
    if (!isTwoBlock) {
      const rowWidth = rowCount * w + Math.max(0, rowCount - 1) * spacingX;
      return -rowWidth / 2 + colIdx * stepX + w / 2;
    }
    // Two-block: preserve exact central aisle width across all rows (including partial final row)
    const rowLeft = Math.min(leftCols, Math.ceil(rowCount / 2));
    const rowRight = rowCount - rowLeft;
    if (colIdx < rowLeft) {
      // Align left block flush to the left side of the central aisle (right-to-left from aisle)
      const distFromAisle = rowLeft - 1 - colIdx;
      return -(aisleWidth / 2) - w / 2 - distFromAisle * stepX;
    }
    const rightIdx = colIdx - rowLeft;
    return aisleWidth / 2 + w / 2 + rightIdx * stepX;
  };

  const offsets = [];
  let remaining = quantity;
  for (let r = 0; r < rows; r += 1) {
    const rowCount = Math.min(cols, remaining);
    const ly = -totalHeight / 2 + r * stepY + h / 2;
    for (let c = 0; c < rowCount; c += 1) {
      const lx = colCenterX(c, rowCount);
      offsets.push({ row: r, col: c, lx, ly });
    }
    remaining -= rowCount;
  }

  return { offsets, rows, cols, leftCols, rightCols, totalWidth, totalHeight };
}

/**
 * Estimates maximum valid object count that fits inside the venue for given pattern, dimensions, spacing, and rotation.
 */
function estimateMaxVenueCapacity({ w, h, pattern, spacingX, spacingY, aisleWidth, rotation, venueWidthCm, venueHeightCm }) {
  const rot = normalisasiRotasi(rotation);
  const rad = (rot * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));

  // Effective span along venue axes for axis-aligned rotations (0/90/180/270) or conservative projection
  const availLocalW = absCos >= absSin ? venueWidthCm : venueHeightCm;
  const availLocalH = absCos >= absSin ? venueHeightCm : venueWidthCm;

  const extraAisle = pattern === 'two_block' ? Math.max(0, aisleWidth - spacingX) : 0;
  const maxCols = Math.max(0, Math.floor((availLocalW - extraAisle + spacingX) / Math.max(1, w + spacingX)));
  const maxRows = Math.max(0, Math.floor((availLocalH + spacingY) / Math.max(1, h + spacingY)));
  return Math.min(BULK_MAX_QUANTITY, maxCols * maxRows);
}

/**
 * Generates deterministic bulk placement proposal & validates boundaries + collisions.
 */
function generateBulkArrangement({
  decoration,
  quantity,
  pattern = 'theater',
  columns = null,
  spacingX = 20,
  spacingY = 30,
  aisleWidth = 120,
  rotation = 0,
  anchor = 'center',
  startX = null,
  startY = null,
  proyek = {},
  existingItems = [],
  existingElements3D = [],
  existingStructures2D = [],
} = {}) {
  const w = Math.max(1, Number(decoration?.panjang || 50));
  const h = Math.max(1, Number(decoration?.lebar || 50));
  const venueW = Number(proyek?.panjang_venue || 0);
  const venueD = Number(proyek?.lebar_venue || 0);
  const venueWidthCm = venueW * 100;
  const venueHeightCm = venueD * 100;

  if (!Number.isFinite(venueWidthCm) || !Number.isFinite(venueHeightCm) || venueWidthCm <= 0 || venueHeightCm <= 0) {
    return {
      valid: false,
      placements: [],
      conflicts: [{ type: 'venue', message: 'Dimensi venue tidak valid.' }],
      warnings: ['Dimensi venue pada proyek belum valid.'],
      summary: { requested: 0, validCount: 0, maxCapacity: 0 },
    };
  }

  const reqQty = Math.round(Number(quantity || 0));
  if (!Number.isInteger(reqQty) || reqQty < 1) {
    return {
      valid: false,
      placements: [],
      conflicts: [{ type: 'quantity', message: 'Jumlah objek minimal 1.' }],
      warnings: ['Jumlah objek minimal 1.'],
      summary: { requested: reqQty, validCount: 0, maxCapacity: 0 },
    };
  }

  const safePattern = SUPPORTED_PATTERNS.includes(pattern) ? pattern : 'theater';
  const spX = Math.max(0, Number.isFinite(Number(spacingX)) ? Number(spacingX) : 20);
  const spY = Math.max(0, Number.isFinite(Number(spacingY)) ? Number(spacingY) : 30);
  const aisle = safePattern === 'two_block'
    ? Math.max(40, Number.isFinite(Number(aisleWidth)) ? Number(aisleWidth) : 120)
    : 0;
  const rot = normalisasiRotasi(rotation);

  const maxCapacity = estimateMaxVenueCapacity({
    w,
    h,
    pattern: safePattern,
    spacingX: spX,
    spacingY: spY,
    aisleWidth: aisle,
    rotation: rot,
    venueWidthCm,
    venueHeightCm,
  });

  if (reqQty > BULK_MAX_QUANTITY) {
    return {
      valid: false,
      placements: [],
      conflicts: [{ type: 'limit', message: `Jumlah maksimal per Susun Massal adalah ${BULK_MAX_QUANTITY} objek.` }],
      warnings: [`Jumlah yang diminta (${reqQty}) melebihi batas aman ${BULK_MAX_QUANTITY} objek per operasi.`],
      suggestions: [`Kurangi jumlah objek menjadi maksimal ${Math.min(BULK_MAX_QUANTITY, maxCapacity || BULK_MAX_QUANTITY)} objek.`],
      summary: { requested: reqQty, validCount: 0, maxCapacity },
    };
  }

  const defaultCols = safePattern === 'two_block'
    ? Math.max(2, Math.min(reqQty, Math.ceil(Math.sqrt(reqQty)) + (Math.ceil(Math.sqrt(reqQty)) % 2)))
    : Math.max(1, Math.min(reqQty, Math.ceil(Math.sqrt(reqQty))));
  const chosenCols = columns !== null && columns !== undefined && Number(columns) >= 1
    ? Math.min(reqQty, Math.round(Number(columns)))
    : defaultCols;

  const { offsets, rows, cols, leftCols, rightCols, totalWidth, totalHeight } = computeLocalOffsets({
    quantity: reqQty,
    pattern: safePattern,
    columns: chosenCols,
    w,
    h,
    spacingX: spX,
    spacingY: spY,
    aisleWidth: aisle,
  });

  // Rotated bounding dimensions of the entire block (for anchor alignment)
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const blockRotW = totalWidth * Math.abs(cos) + totalHeight * Math.abs(sin);
  const blockRotH = totalWidth * Math.abs(sin) + totalHeight * Math.abs(cos);

  let anchorCenterX = venueWidthCm / 2;
  let anchorCenterY = venueHeightCm / 2;
  const margin = 40;
  if (anchor === 'top_center') {
    anchorCenterX = venueWidthCm / 2;
    anchorCenterY = Math.min(venueHeightCm / 2, margin + blockRotH / 2);
  } else if (anchor === 'bottom_center') {
    anchorCenterX = venueWidthCm / 2;
    anchorCenterY = Math.max(venueHeightCm / 2, venueHeightCm - margin - blockRotH / 2);
  } else if (anchor === 'custom' && Number.isFinite(Number(startX)) && Number.isFinite(Number(startY))) {
    anchorCenterX = Number(startX);
    anchorCenterY = Number(startY);
  }

  const itemBounds = hitungBatasPosisi2D(w, h, rot, venueWidthCm, venueHeightCm);
  const existingItemObs = buildExistingItemObstaclesCm(existingItems);
  const structureObs = buildStructureObstaclesCm(existingElements3D, existingStructures2D, venueW, venueD);

  const placements = [];
  const conflicts = [];
  const placedBoxes = [];
  let validCount = 0;
  let outOfBoundsCount = 0;
  let existingOverlapCount = 0;
  let structureOverlapCount = 0;
  let selfOverlapCount = 0;

  for (let idx = 0; idx < offsets.length; idx += 1) {
    const { row, col, lx, ly } = offsets[idx];
    const rx = lx * cos - ly * sin;
    const ry = lx * sin + ly * cos;
    const cx = anchorCenterX + rx;
    const cy = anchorCenterY + ry;
    const posisi_x = Math.round(cx - w / 2);
    const posisi_y = Math.round(cy - h / 2);
    const box = getItemAabbCm(posisi_x, posisi_y, w, h, rot);

    const itemConflicts = [];

    // 1. Venue boundary check
    if (
      itemBounds.melebihiVenue ||
      posisi_x < itemBounds.minX ||
      posisi_x > itemBounds.maxX ||
      posisi_y < itemBounds.minY ||
      posisi_y > itemBounds.maxY
    ) {
      outOfBoundsCount += 1;
      itemConflicts.push('out_of_bounds');
    }

    // 2. Existing decorations overlap check
    for (const obs of existingItemObs) {
      if (aabbOverlaps(box, obs)) {
        existingOverlapCount += 1;
        itemConflicts.push('existing_item_overlap');
        break;
      }
    }

    // 3. Walls / doors / windows clearance check
    for (const sObs of structureObs) {
      const hitsStructure = sObs.shape === 'segment'
        ? segmentIntersectsAabb(sObs.sx, sObs.sy, sObs.ex, sObs.ey, sObs.halfT, box)
        : aabbOverlaps(box, sObs);
      if (hitsStructure) {
        structureOverlapCount += 1;
        itemConflicts.push(`structure_overlap:${sObs.type}`);
        break;
      }
    }

    // 4. Self-overlap check against previously placed generated items
    for (const prev of placedBoxes) {
      if (aabbOverlaps(box, prev)) {
        selfOverlapCount += 1;
        itemConflicts.push('self_overlap');
        break;
      }
    }

    const isItemValid = itemConflicts.length === 0;
    if (isItemValid) validCount += 1;
    else conflicts.push({ index: idx, row, col, posisi_x, posisi_y, reasons: itemConflicts });

    placedBoxes.push(box);
    placements.push({
      index: idx,
      row,
      col,
      decoration_id: Number(decoration.id),
      posisi_x,
      posisi_y,
      rotasi: rot,
      jumlah: 1,
      valid: isItemValid,
      conflicts: itemConflicts,
    });
  }

  const warnings = [];
  const suggestions = [];

  if (outOfBoundsCount > 0) {
    warnings.push(
      `${outOfBoundsCount} dari ${reqQty} objek keluar dari batas venue (${venueW}m × ${venueD}m).`
    );
    if (maxCapacity < reqQty) {
      suggestions.push(`Kurangi jumlah objek menjadi maksimal ${maxCapacity} unit untuk konfigurasi jarak ini.`);
    }
    suggestions.push('Sesuaikan jumlah kolom/baris, perkecil jarak antar objek, atau geser titik jangkar ke tengah venue.');
  }
  if (existingOverlapCount > 0) {
    warnings.push(`${existingOverlapCount} objek bertabrakan dengan dekorasi yang sudah ada di denah.`);
    suggestions.push('Geser posisi titik jangkar atau pindahkan dekorasi eksisting terlebih dahulu.');
  }
  if (structureOverlapCount > 0) {
    warnings.push(`${structureOverlapCount} objek menabrak tembok atau menghalangi area bukaan pintu/jendela.`);
    suggestions.push('Kurangi jumlah baris/kolom atau geser susunan menjauhi tembok dan pintu.');
  }
  if (selfOverlapCount > 0) {
    warnings.push(`${selfOverlapCount} objek saling bertumpukan karena jarak terlalu sempit.`);
  }

  return {
    valid: conflicts.length === 0 && placements.length === reqQty,
    placements,
    conflicts,
    warnings,
    suggestions: [...new Set(suggestions)],
    summary: {
      requested: reqQty,
      validCount,
      invalidCount: reqQty - validCount,
      maxCapacity,
      rows,
      columns: cols,
      leftCols,
      rightCols,
      pattern: safePattern,
      spacingX: spX,
      spacingY: spY,
      aisleWidth: aisle,
      rotation: rot,
      footprintCm: {
        width: Math.round(blockRotW),
        height: Math.round(blockRotH),
      },
      anchorCenter: {
        x: Math.round(anchorCenterX),
        y: Math.round(anchorCenterY),
      },
    },
  };
}

module.exports = {
  BULK_MAX_QUANTITY,
  SUPPORTED_PATTERNS,
  DOOR_CLEARANCE_CM,
  WINDOW_CLEARANCE_CM,
  generateBulkArrangement,
  estimateMaxVenueCapacity,
  getItemAabbCm,
  aabbOverlaps,
};
