import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { validateWallOpenings, buildWallGroup } from '../src/utils/workspace3d/WallGeometry.js'

const require = createRequire(import.meta.url)
const { validasiElements3D } = require('../../wedspace-api/src/utils/venueBounds.js')

const PROYEK = { panjang_venue: 12, lebar_venue: 10 } // X: [-6, 6], Z: [-5, 5]
const WALL_A = {
  id: 1,
  temp_id: 'w1',
  element_type: 'wall',
  name: 'Tembok Utara 8m',
  geometry_data: { startX: -4, startZ: -3, endX: 4, endZ: -3, height: 3.0, thickness: 0.15 },
}
const WALL_B = {
  id: 2,
  temp_id: 'w2',
  element_type: 'wall',
  name: 'Tembok Selatan 8m',
  geometry_data: { startX: -4, startZ: 3, endX: 4, endZ: 3, height: 3.0, thickness: 0.15 },
}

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

function checkBoth(wall, openings, allElements = [wall, ...openings]) {
  const fe = validateWallOpenings(wall, openings)
  const be = validasiElements3D(allElements, PROYEK)
  return { fe, be }
}

// 1. Satu pintu pada satu tembok
test('1. Satu pintu pada satu tembok diterima FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu 1', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.5 } }
  const { fe, be } = checkBoth(WALL_A, [d1])
  assert.equal(fe.ok, true, fe.pesan)
  assert.equal(be.ok, true, be.pesan)
})

// 2. Dua pintu tidak overlap
test('2. Dua pintu yang tidak overlap diterima FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu Kiri', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.25 } }
  const d2 = { id: 11, parent_id: 1, element_type: 'door', name: 'Pintu Kanan', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.75 } }
  const { fe, be } = checkBoth(WALL_A, [d1, d2])
  assert.equal(fe.ok, true, fe.pesan)
  assert.equal(be.ok, true, be.pesan)
})

// 3. Dua pintu overlap
test('3. Dua pintu yang overlap ditolak FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu 1', geometry_data: { width: 1.6, height: 2.15, offsetRatio: 0.45 } }
  const d2 = { id: 11, parent_id: 1, element_type: 'door', name: 'Pintu 2', geometry_data: { width: 1.6, height: 2.15, offsetRatio: 0.55 } }
  const { fe, be } = checkBoth(WALL_A, [d1, d2])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 4. Pintu dan jendela tidak overlap
test('4. Pintu dan jendela yang tidak overlap diterima FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.25 } }
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela', geometry_data: { width: 1.6, height: 1.2, sillHeight: 0.9, offsetRatio: 0.7 } }
  const { fe, be } = checkBoth(WALL_A, [d1, w1])
  assert.equal(fe.ok, true, fe.pesan)
  assert.equal(be.ok, true, be.pesan)
})

// 5. Pintu dan jendela overlap
test('5. Pintu dan jendela yang overlap ditolak FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu', geometry_data: { width: 1.4, height: 2.15, offsetRatio: 0.5 } }
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela', geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.58 } }
  const { fe, be } = checkBoth(WALL_A, [d1, w1])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 6. Dua jendela tidak overlap
test('6. Dua jendela yang tidak overlap diterima FE & BE', () => {
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela 1', geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.25 } }
  const w2 = { id: 13, parent_id: 1, element_type: 'window', name: 'Jendela 2', geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.75 } }
  const { fe, be } = checkBoth(WALL_A, [w1, w2])
  assert.equal(fe.ok, true, fe.pesan)
  assert.equal(be.ok, true, be.pesan)
})

// 7. Dua jendela overlap
test('7. Dua jendela yang overlap ditolak FE & BE', () => {
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela 1', geometry_data: { width: 2.0, height: 1.2, sillHeight: 0.9, offsetRatio: 0.45 } }
  const w2 = { id: 13, parent_id: 1, element_type: 'window', name: 'Jendela 2', geometry_data: { width: 2.0, height: 1.2, sillHeight: 0.9, offsetRatio: 0.55 } }
  const { fe, be } = checkBoth(WALL_A, [w1, w2])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 8. Dua bukaan tepat bersentuhan pada batas interval (tembok 8m: [2..4] dan [4..6]) -> DITERIMA
test('8. Dua bukaan tepat bersentuhan pada batas interval diterima FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu A', geometry_data: { width: 2.0, height: 2.15, offsetRatio: 0.375 } } // center 3.0 -> [2.0, 4.0]
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela B', geometry_data: { width: 2.0, height: 1.2, sillHeight: 0.9, offsetRatio: 0.625 } } // center 5.0 -> [4.0, 6.0]
  const { fe, be } = checkBoth(WALL_A, [d1, w1])
  assert.equal(fe.ok, true, fe.pesan)
  assert.equal(be.ok, true, be.pesan)
})

// 9. Opening lebar melebihi panjang tembok
test('9. Opening dengan lebar melebihi panjang tembok ditolak FE & BE', () => {
  const dBig = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu Raksasa', geometry_data: { width: 9.0, height: 2.15, offsetRatio: 0.5 } }
  const { fe, be } = checkBoth(WALL_A, [dBig])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 10. Opening dengan posisi invalid (offsetRatio 0.05 dengan width 1.6 pada tembok 8m -> start = -0.4 < 0)
test('10. Opening dengan posisi keluar rentang tembok ditolak FE & BE', () => {
  const dOut = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu Keluar', geometry_data: { width: 1.6, height: 2.15, offsetRatio: 0.05 } }
  const { fe, be } = checkBoth(WALL_A, [dOut])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 11. Opening baru dengan parent wall tidak valid
test('11. Opening baru dengan parent_id tidak valid ditolak BE', () => {
  const dOrphan = { temp_id: 'd_bad', parent_id: 'wall_missing', element_type: 'door', name: 'Pintu Yatim', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.5 } }
  const be = validasiElements3D([WALL_A, dOrphan], PROYEK)
  assert.equal(be.ok, false)
})

// 12. Beberapa opening dengan offsetRatio SAMA pada tembok BERBEDA -> DITERIMA
test('12. Bukaan pada tembok berbeda tidak saling membatasi (diterima BE)', () => {
  const dA = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu Utara', geometry_data: { width: 1.4, height: 2.15, offsetRatio: 0.5 } }
  const dB = { id: 11, parent_id: 2, element_type: 'door', name: 'Pintu Selatan', geometry_data: { width: 1.4, height: 2.15, offsetRatio: 0.5 } }
  const be = validasiElements3D([WALL_A, WALL_B, dA, dB], PROYEK)
  assert.equal(be.ok, true, be.pesan)
})

// 13. Perubahan posisi opening yang menyebabkan overlap -> ditolak
test('13. Mengubah posisi (offsetRatio) opening hingga overlap ditolak FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.25 } }
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela', geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.75 } }
  assert.equal(checkBoth(WALL_A, [d1, w1]).fe.ok, true)

  const w1Moved = { ...w1, geometry_data: { ...w1.geometry_data, offsetRatio: 0.35 } }
  const { fe, be } = checkBoth(WALL_A, [d1, w1Moved])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 14. Perubahan lebar opening yang menyebabkan overlap -> ditolak
test('14. Mengubah lebar opening hingga overlap ditolak FE & BE', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.35 } }
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela', geometry_data: { width: 1.2, height: 1.2, sillHeight: 0.9, offsetRatio: 0.65 } }
  assert.equal(checkBoth(WALL_A, [d1, w1]).fe.ok, true)

  const w1Wider = { ...w1, geometry_data: { ...w1.geometry_data, width: 3.8 } }
  const { fe, be } = checkBoth(WALL_A, [d1, w1Wider])
  assert.equal(fe.ok, false)
  assert.equal(be.ok, false)
})

// 15. Bukaan valid tetap membangun geometri tembok 3D berlubang dengan benar
test('15. Bukaan valid tetap menghasilkan geometri tembok 3D & openingGroups yang utuh', () => {
  const d1 = { id: 10, parent_id: 1, element_type: 'door', name: 'Pintu', geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.25 }, is_visible: true }
  const w1 = { id: 12, parent_id: 1, element_type: 'window', name: 'Jendela', geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.75 }, is_visible: true }
  const wallGroup = buildWallGroup(WALL_A, [d1, w1])
  assert.equal(wallGroup.userData.openingGroups.size, 2)
})

const failed = results.filter((r) => !r.pass)
console.log(`\n========================================`)
console.log(`HASIL VERIFIKASI F-05 OPENING OVERLAP: ${results.length - failed.length} PASS, ${failed.length} FAIL dari ${results.length} Skenario`)
console.log(`========================================`)
if (failed.length > 0) process.exit(1)
