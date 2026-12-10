/**
 * Shared Group Transformation Utilities (Move, Rotate around Group Pivot, Duplicate)
 * for Workspace 2D & Workspace 3D.
 *
 * Pure deterministic geometry (zero AI calls, zero DB writes).
 * Uses WedSpace's standard 2D centimeter coordinate & clockwise degree convention,
 * 100% synchronized with `layoutBounds.js` and `venueBounds.js`.
 */

import {
  normalisasiRotasi,
  hitungDimensiRotasi,
  hitungFootprintItem,
  hitungBatasPosisi,
} from './layoutBounds.js'

/**
 * Computes the geometric center (pivot) of the combined rotated bounding box of selected items.
 * Returns { x, y, minX, maxX, minY, maxY } in centimeters.
 */
export function computeGroupPivot(selectedItems = []) {
  if (!Array.isArray(selectedItems) || selectedItems.length === 0) {
    return null
  }
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  for (const item of selectedItems) {
    const fp = hitungFootprintItem(item)
    const { rotatedWidth, rotatedHeight } = hitungDimensiRotasi(fp.effectiveW, fp.effectiveH, item.rotasi || 0)
    const left = fp.centerX - rotatedWidth / 2
    const right = fp.centerX + rotatedWidth / 2
    const top = fp.centerY - rotatedHeight / 2
    const bottom = fp.centerY + rotatedHeight / 2
    if (left < minX) minX = left
    if (right > maxX) maxX = right
    if (top < minY) minY = top
    if (bottom > maxY) maxY = bottom
  }

  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    minX,
    maxX,
    minY,
    maxY,
  }
}

/**
 * Computes the maximum valid shared movement delta (dx, dy) for a group of items
 * so that EVERY item stays strictly inside venue bounds WITHOUT distorting relative positions.
 */
export function computeGroupMove(selectedItems = [], requestedDx = 0, requestedDy = 0, venueWidthCm = 1500, venueHeightCm = 1000) {
  if (!Array.isArray(selectedItems) || selectedItems.length === 0) {
    return { ok: false, dx: 0, dy: 0, updates: [], reason: 'Tidak ada objek terpilih.' }
  }

  let minAllowedDx = -Infinity
  let maxAllowedDx = Infinity
  let minAllowedDy = -Infinity
  let maxAllowedDy = Infinity

  for (const item of selectedItems) {
    const fp = hitungFootprintItem(item)
    const bounds = hitungBatasPosisi(
      fp.baseW,
      fp.baseH,
      item.rotasi || 0,
      venueWidthCm,
      venueHeightCm,
      { scaleX: fp.scaleX, scaleZ: fp.scaleZ }
    )
    if (bounds.melebihiVenue) {
      return { ok: false, dx: 0, dy: 0, updates: [], reason: 'Salah satu objek melebihi ukuran venue.' }
    }
    const px = Number(item.posisi_x || 0)
    const py = Number(item.posisi_y || 0)
    minAllowedDx = Math.max(minAllowedDx, bounds.minX - px)
    maxAllowedDx = Math.min(maxAllowedDx, bounds.maxX - px)
    minAllowedDy = Math.max(minAllowedDy, bounds.minY - py)
    maxAllowedDy = Math.min(maxAllowedDy, bounds.maxY - py)
  }

  if (minAllowedDx > maxAllowedDx || minAllowedDy > maxAllowedDy) {
    return { ok: false, dx: 0, dy: 0, updates: [], reason: 'Grup tidak dapat digeser dalam batas venue.' }
  }

  const clampedDx = Math.round(Math.max(minAllowedDx, Math.min(maxAllowedDx, Number(requestedDx || 0))))
  const clampedDy = Math.round(Math.max(minAllowedDy, Math.min(maxAllowedDy, Number(requestedDy || 0))))

  const updates = selectedItems.map((item) => ({
    id: item.id,
    posisi_x: Math.round(Number(item.posisi_x || 0) + clampedDx),
    posisi_y: Math.round(Number(item.posisi_y || 0) + clampedDy),
  }))

  return {
    ok: true,
    dx: clampedDx,
    dy: clampedDy,
    constrained: clampedDx !== Math.round(Number(requestedDx || 0)) || clampedDy !== Math.round(Number(requestedDy || 0)),
    updates,
  }
}

/**
 * Rotates all selected items atomically around their shared geometric group pivot.
 * Preserves relative distances, individual scales, and updates each item's rotation by `deltaDeg`.
 * Rejects atomically if any rotated item would fall outside venue boundaries.
 */
export function computeGroupRotation(selectedItems = [], deltaDeg = 0, venueWidthCm = 1500, venueHeightCm = 1000) {
  if (!Array.isArray(selectedItems) || selectedItems.length === 0) {
    return { ok: false, updates: [], pivot: null, reason: 'Tidak ada objek terpilih.' }
  }

  const pivot = computeGroupPivot(selectedItems)
  const delta = Number(deltaDeg || 0)
  const rad = (delta * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  const updates = []
  for (const item of selectedItems) {
    const fp = hitungFootprintItem(item)
    const relX = fp.centerX - pivot.x
    const relY = fp.centerY - pivot.y
    const newCenterX = pivot.x + relX * cos - relY * sin
    const newCenterY = pivot.y + relX * sin + relY * cos
    const newPosX = Math.round(newCenterX - fp.baseW / 2)
    const newPosY = Math.round(newCenterY - fp.baseH / 2)
    const newRot = normalisasiRotasi(Number(item.rotasi || 0) + delta)

    const bounds = hitungBatasPosisi(
      fp.baseW,
      fp.baseH,
      newRot,
      venueWidthCm,
      venueHeightCm,
      { scaleX: fp.scaleX, scaleZ: fp.scaleZ }
    )
    if (
      bounds.melebihiVenue ||
      newPosX < bounds.minX ||
      newPosX > bounds.maxX ||
      newPosY < bounds.minY ||
      newPosY > bounds.maxY
    ) {
      return {
        ok: false,
        updates: [],
        pivot,
        reason: 'Rotasi grup dibatalkan karena sebagian objek akan keluar dari batas venue.',
      }
    }

    updates.push({
      id: item.id,
      posisi_x: newPosX,
      posisi_y: newPosY,
      rotasi: newRot,
    })
  }

  return {
    ok: true,
    pivot,
    deltaDeg: delta,
    updates,
  }
}

/**
 * Duplicates a group of selected items while preserving exact relative positions & orientations.
 * Tries candidate offsets (default +60,+60; then -60,-60; +60,-60; -60,+60; +30,+30)
 * so the duplicated group is clearly separated and fits atomically inside venue bounds.
 */
export function computeGroupDuplicate(selectedItems = [], venueWidthCm = 1500, venueHeightCm = 1000, defaultOffset = 60) {
  if (!Array.isArray(selectedItems) || selectedItems.length === 0) {
    return { ok: false, clones: [], reason: 'Tidak ada objek terpilih untuk diduplikasi.' }
  }

  const candidateOffsets = [
    [defaultOffset, defaultOffset],
    [-defaultOffset, -defaultOffset],
    [defaultOffset, -defaultOffset],
    [-defaultOffset, defaultOffset],
    [Math.round(defaultOffset / 2), Math.round(defaultOffset / 2)],
    [0, 0],
  ]

  for (const [ox, oy] of candidateOffsets) {
    const moveRes = computeGroupMove(selectedItems, ox, oy, venueWidthCm, venueHeightCm)
    if (moveRes.ok && (!moveRes.constrained || (ox === 0 && oy === 0))) {
      const stamp = Date.now()
      const clones = selectedItems.map((item, idx) => {
        const u = moveRes.updates[idx]
        return {
          ...JSON.parse(JSON.stringify(item)),
          id: `temp_dup_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          posisi_x: u.posisi_x,
          posisi_y: u.posisi_y,
          rotasi: normalisasiRotasi(item.rotasi || 0),
          transform_3d: item.transform_3d ? { ...item.transform_3d, isLocked: false } : null,
        }
      })
      return { ok: true, offsetX: moveRes.dx, offsetY: moveRes.dy, clones }
    }
  }

  return {
    ok: false,
    clones: [],
    reason: 'Tidak cukup ruang di dalam venue untuk menduplikasi grup objek ini.',
  }
}
