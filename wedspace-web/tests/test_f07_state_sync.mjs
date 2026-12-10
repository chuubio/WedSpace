import assert from 'node:assert/strict'
import {
  buildSavePayloadItems,
  buildItemIdMap,
  remapIdList,
  remapEditorStateAfterSave,
} from '../src/utils/editorStateSync.js'
import { reclampItemsUntukVenue } from '../src/utils/layoutBounds.js'

const results = []
function test(name, fn) {
  try {
    fn()
    results.push({ name, pass: true })
    console.log(`[PASS] ${name}`)
  } catch (err) {
    results.push({ name, pass: false, err })
    console.error(`[FAIL] ${name} -> ${err.message}`)
  }
}

const makeItem = (id, decoration_id, x, y, rot = 0, jumlah = 1) => ({
  id,
  decoration_id,
  posisi_x: x,
  posisi_y: y,
  rotasi: rot,
  jumlah,
  Decoration: { id: decoration_id, nama_dekorasi: `Dekor ${decoration_id}`, panjang: 100, lebar: 100 },
})

test('F07-01: buildSavePayloadItems memisahkan persisted numeric id dan temp_id string', () => {
  const items = [
    makeItem(10, 1, 100, 100),
    makeItem('item_temp_1', 2, 200, 200),
    makeItem('item_temp_2', 2, 300, 200),
  ]
  const payload = buildSavePayloadItems(items)
  assert.equal(payload[0].id, 10)
  assert.equal(payload[0].temp_id, undefined)
  assert.equal(payload[1].id, undefined)
  assert.equal(payload[1].temp_id, 'item_temp_1')
  assert.equal(payload[2].id, undefined)
  assert.equal(payload[2].temp_id, 'item_temp_2')
})

test('F07-02: Remapping selected, hidden, dan locked dari temporary ID ke DB ID', () => {
  const prevItems = [
    makeItem('item_new_hidden', 1, 50, 50),
    makeItem('item_new_locked', 2, 200, 50),
    makeItem('item_new_both', 3, 350, 50),
  ]
  const freshItems = [
    makeItem(101, 1, 50, 50),
    makeItem(102, 2, 200, 50),
    makeItem(103, 3, 350, 50),
  ]
  const serverIdMap = {
    item_new_hidden: 101,
    item_new_locked: 102,
    item_new_both: 103,
  }

  const out = remapEditorStateAfterSave({
    prevItems,
    freshItems,
    serverIdMap,
    selectedItemIds: ['item_new_hidden', 'item_new_both'],
    hiddenItemIds: ['item_new_hidden', 'item_new_both'],
    lockedItemIds: ['item_new_locked', 'item_new_both'],
    historyPast: [[makeItem('item_new_hidden', 1, 10, 10)]],
    historyFuture: [],
  })

  assert.deepEqual(out.selectedItemIds, [101, 103])
  assert.deepEqual(out.hiddenItemIds, [101, 103])
  assert.deepEqual(out.lockedItemIds, [102, 103])
  assert.equal(out.historyPast[0][0].id, 101)
  // Pastikan tidak ada temp ID tertinggal
  for (const list of [out.selectedItemIds, out.hiddenItemIds, out.lockedItemIds]) {
    assert.ok(list.every((id) => typeof id === 'number'))
  }
})

test('F07-03: Urutan respons backend berbeda/terbalik tetap memetakan ID secara akurat (tidak bergantung indeks)', () => {
  const prevItems = [
    makeItem(50, 1, 100, 100),
    makeItem('tmp_a', 2, 250, 100),
    makeItem('tmp_b', 3, 400, 100),
  ]
  // Backend mengembalikan urutan terbalik
  const freshItems = [
    makeItem(302, 3, 400, 100),
    makeItem(301, 2, 250, 100),
    makeItem(50, 1, 100, 100),
  ]
  const serverIdMap = { tmp_a: 301, tmp_b: 302 }

  const out = remapEditorStateAfterSave({
    prevItems,
    freshItems,
    serverIdMap,
    selectedItemIds: ['tmp_a'],
    hiddenItemIds: ['tmp_b', 50],
    lockedItemIds: ['tmp_a', 'tmp_b'],
  })

  assert.deepEqual(out.selectedItemIds, [301])
  assert.deepEqual(out.hiddenItemIds, [302, 50])
  assert.deepEqual(out.lockedItemIds, [301, 302])
})

test('F07-04: Beberapa item dengan decoration_id dan koordinat sama tidak tertukar', () => {
  const prevItems = [
    makeItem('tmp_kursi_1', 7, 200, 200, 0, 1),
    makeItem('tmp_kursi_2', 7, 200, 200, 0, 1),
    makeItem('tmp_kursi_3', 7, 200, 200, 0, 1),
  ]
  // Urutan dari DB diacak, namun serverIdMap eksplisit
  const freshItems = [
    makeItem(703, 7, 200, 200, 0, 1),
    makeItem(701, 7, 200, 200, 0, 1),
    makeItem(702, 7, 200, 200, 0, 1),
  ]
  const serverIdMap = {
    tmp_kursi_1: 701,
    tmp_kursi_2: 702,
    tmp_kursi_3: 703,
  }

  const out = remapEditorStateAfterSave({
    prevItems,
    freshItems,
    serverIdMap,
    selectedItemIds: ['tmp_kursi_2'],
    hiddenItemIds: ['tmp_kursi_1'],
    lockedItemIds: ['tmp_kursi_3'],
  })

  assert.deepEqual(out.selectedItemIds, [702])
  assert.deepEqual(out.hiddenItemIds, [701])
  assert.deepEqual(out.lockedItemIds, [703])
})

test('F07-05: Fallback signature matching bekerja bila serverIdMap kosong', () => {
  const prevItems = [
    makeItem('tmp_x', 5, 120, 340, 90, 2),
    makeItem('tmp_y', 5, 500, 100, 0, 1),
  ]
  const freshItems = [
    makeItem(802, 5, 500, 100, 0, 1),
    makeItem(801, 5, 120, 340, 90, 2),
  ]
  const idMap = buildItemIdMap(prevItems, freshItems, {})
  assert.equal(idMap.get('tmp_x'), 801)
  assert.equal(idMap.get('tmp_y'), 802)
  assert.deepEqual(remapIdList(['tmp_x'], idMap, new Set([801, 802])), [801])
})

test('F07-06: Simulasi kegagalan penyimpanan tidak mengubah state lokal maupun temp ID', () => {
  const state = {
    items: [makeItem('tmp_fail_1', 4, 100, 100)],
    selectedItemIds: ['tmp_fail_1'],
    hiddenItemIds: ['tmp_fail_1'],
    lockedItemIds: ['tmp_fail_1'],
    isDirty: true,
  }

  const simulateSave = (shouldFail) => {
    const prevItems = state.items
    buildSavePayloadItems(prevItems)
    if (shouldFail) {
      throw new Error('HTTP 500 Transaksi gagal')
    }
    const freshItems = [makeItem(901, 4, 100, 100)]
    const remapped = remapEditorStateAfterSave({
      prevItems,
      freshItems,
      serverIdMap: { tmp_fail_1: 901 },
      selectedItemIds: state.selectedItemIds,
      hiddenItemIds: state.hiddenItemIds,
      lockedItemIds: state.lockedItemIds,
    })
    state.items = freshItems
    state.selectedItemIds = remapped.selectedItemIds
    state.hiddenItemIds = remapped.hiddenItemIds
    state.lockedItemIds = remapped.lockedItemIds
    state.isDirty = false
  }

  assert.throws(() => simulateSave(true), /Transaksi gagal/)
  assert.equal(state.items[0].id, 'tmp_fail_1')
  assert.deepEqual(state.selectedItemIds, ['tmp_fail_1'])
  assert.deepEqual(state.hiddenItemIds, ['tmp_fail_1'])
  assert.deepEqual(state.lockedItemIds, ['tmp_fail_1'])
  assert.equal(state.isDirty, true)

  // Coba simpan ulang -> berhasil & tersinkron
  simulateSave(false)
  assert.equal(state.items[0].id, 901)
  assert.deepEqual(state.selectedItemIds, [901])
  assert.deepEqual(state.hiddenItemIds, [901])
  assert.deepEqual(state.lockedItemIds, [901])
  assert.equal(state.isDirty, false)
})

test('F07-07: Integrasi F-07 + F-08: Re-clamp mempertahankan ID, hidden, locked, dan selected sebelum & sesudah simpan', () => {
  const items = [makeItem('tmp_reclamp', 9, 850, 750)]
  let hidden = ['tmp_reclamp']
  let locked = ['tmp_reclamp']
  let selected = ['tmp_reclamp']

  // Venue diperkecil ke 6m x 6m (600cm x 600cm)
  const reclamped = reclampItemsUntukVenue(items, 600, 600)
  assert.equal(reclamped.oversizedItems.length, 0)
  assert.equal(reclamped.hasChanges, true)
  assert.equal(reclamped.items[0].id, 'tmp_reclamp')
  assert.equal(reclamped.items[0].posisi_x, 500)
  assert.equal(reclamped.items[0].posisi_y, 500)
  assert.deepEqual(hidden, ['tmp_reclamp'])
  assert.deepEqual(locked, ['tmp_reclamp'])

  // Lalu disimpan -> remap ke DB ID 950
  const freshItems = [{ ...reclamped.items[0], id: 950 }]
  const remapped = remapEditorStateAfterSave({
    prevItems: reclamped.items,
    freshItems,
    serverIdMap: { tmp_reclamp: 950 },
    selectedItemIds: selected,
    hiddenItemIds: hidden,
    lockedItemIds: locked,
  })
  assert.deepEqual(remapped.selectedItemIds, [950])
  assert.deepEqual(remapped.hiddenItemIds, [950])
  assert.deepEqual(remapped.lockedItemIds, [950])
})

const failed = results.filter((r) => !r.pass)
console.log(`\nF-07 Summary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length > 0) process.exit(1)
