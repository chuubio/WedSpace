import { normalisasiRotasi } from './layoutBounds.js'

/**
 * Susun payload item untuk PUT /api/rancangan/:id.
 * - Item yang sudah tersimpan di DB (id numerik positif) mengirim `id`.
 * - Item baru dengan temporary ID (string) mengirim `temp_id` agar backend dapat
 *   mengembalikan pemetaan deterministik `temp_id -> db_id`.
 */
export function buildSavePayloadItems(items = []) {
  return items.map((i) => {
    const isPersistedId = typeof i.id === 'number' && Number.isInteger(i.id) && i.id > 0
    return {
      id: isPersistedId ? i.id : undefined,
      temp_id: !isPersistedId && i.id !== undefined && i.id !== null ? String(i.id) : undefined,
      decoration_id: i.decoration_id,
      posisi_x: Math.round(Number(i.posisi_x || 0)),
      posisi_y: Math.round(Number(i.posisi_y || 0)),
      rotasi: normalisasiRotasi(i.rotasi || 0),
      jumlah: Math.max(1, parseInt(i.jumlah || 1, 10)),
      ...(i.transform_3d ? { transform_3d: i.transform_3d } : {}),
    }
  })
}

function itemSignature(item) {
  return [
    Number(item.decoration_id),
    Math.round(Number(item.posisi_x || 0)),
    Math.round(Number(item.posisi_y || 0)),
    normalisasiRotasi(item.rotasi || 0),
    Math.max(1, parseInt(item.jumlah || 1, 10)),
  ].join('|')
}

/**
 * Bangun peta pemetaan ID lama (numerik maupun temporary string) -> ID database baru.
 *
 * Prioritas pencocokan (tidak bergantung pada indeks array):
 * 1. Item lama dengan ID numerik yang masih ada di `freshItems` -> tetap ID tersebut.
 * 2. Item lama dengan `temp_id` yang ada di `serverIdMap` (dari respons backend) -> DB ID.
 * 3. Fallback deterministik berdasarkan signature properti (hanya jika server tidak mengirim map).
 */
export function buildItemIdMap(prevItems = [], freshItems = [], serverIdMap = {}) {
  const idMap = new Map()
  const freshIdSet = new Set(freshItems.map((fi) => fi.id))
  const claimedFreshIds = new Set()

  // 1. Existing persisted numeric IDs
  for (const prev of prevItems) {
    if (typeof prev.id === 'number' && freshIdSet.has(prev.id)) {
      idMap.set(prev.id, prev.id)
      idMap.set(String(prev.id), prev.id)
      claimedFreshIds.add(prev.id)
    }
  }

  // 2. Explicit temp_id -> db_id mapping from backend response
  if (serverIdMap && typeof serverIdMap === 'object') {
    for (const prev of prevItems) {
      if (idMap.has(prev.id)) continue
      const key = String(prev.id)
      const mapped = serverIdMap[key]
      if (mapped !== undefined && freshIdSet.has(mapped) && !claimedFreshIds.has(mapped)) {
        idMap.set(prev.id, mapped)
        idMap.set(key, mapped)
        claimedFreshIds.add(mapped)
      }
    }
  }

  // 3. Fallback signature matching for any remaining unmapped items (no array-index assumption)
  const remainingFreshBySig = new Map()
  for (const fresh of freshItems) {
    if (claimedFreshIds.has(fresh.id)) continue
    const sig = itemSignature(fresh)
    if (!remainingFreshBySig.has(sig)) remainingFreshBySig.set(sig, [])
    remainingFreshBySig.get(sig).push(fresh.id)
  }

  for (const prev of prevItems) {
    if (idMap.has(prev.id)) continue
    const sig = itemSignature(prev)
    const bucket = remainingFreshBySig.get(sig)
    if (bucket && bucket.length > 0) {
      const matchedId = bucket.shift()
      idMap.set(prev.id, matchedId)
      idMap.set(String(prev.id), matchedId)
      claimedFreshIds.add(matchedId)
    }
  }

  return idMap
}

/**
 * Remap daftar ID (selectedItemIds / hiddenItemIds / lockedItemIds) menggunakan idMap,
 * lalu saring agar hanya ID valid di `validIdSet` yang tersisa (tanpa duplikasi atau temp ID usang).
 */
export function remapIdList(idList = [], idMap = new Map(), validIdSet = new Set()) {
  const result = []
  const seen = new Set()
  for (const rawId of idList) {
    const mapped = idMap.has(rawId)
      ? idMap.get(rawId)
      : idMap.has(String(rawId))
      ? idMap.get(String(rawId))
      : rawId

    if (validIdSet.has(mapped) && !seen.has(mapped)) {
      seen.add(mapped)
      result.push(mapped)
    }
  }
  return result
}

/**
 * Remap ID item di dalam stack undo/redo agar snapshot sebelumnya tetap selaras
 * dengan ID database baru setelah penyimpanan.
 */
function remapHistoryStack(stack = [], idMap = new Map()) {
  if (!Array.isArray(stack) || idMap.size === 0) return stack
  return stack.map((snapshot) =>
    Array.isArray(snapshot)
      ? snapshot.map((item) => {
          const mapped = idMap.has(item.id)
            ? idMap.get(item.id)
            : idMap.has(String(item.id))
            ? idMap.get(String(item.id))
            : item.id
          return mapped === item.id ? item : { ...item, id: mapped }
        })
      : snapshot
  )
}

/**
 * Sinkronkan seluruh state objek 2D (selected, hidden, locked, dan history stack)
 * setelah penyimpanan rancangan berhasil.
 */
export function remapEditorStateAfterSave({
  prevItems = [],
  freshItems = [],
  serverIdMap = {},
  selectedItemIds = [],
  hiddenItemIds = [],
  lockedItemIds = [],
  historyPast = [],
  historyFuture = [],
}) {
  const idMap = buildItemIdMap(prevItems, freshItems, serverIdMap)
  const validIdSet = new Set(freshItems.map((fi) => fi.id))

  return {
    idMap,
    selectedItemIds: remapIdList(selectedItemIds, idMap, validIdSet),
    hiddenItemIds: remapIdList(hiddenItemIds, idMap, validIdSet),
    lockedItemIds: remapIdList(lockedItemIds, idMap, validIdSet),
    historyPast: remapHistoryStack(historyPast, idMap),
    historyFuture: remapHistoryStack(historyFuture, idMap),
  }
}
