import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import {
  DEFAULT_WALL_THICKNESS,
  getSafeWallBounds,
  clampWallPointToVenue,
  clampWallGeometryToVenue,
} from '../src/utils/workspace3d/WallGeometry.js'

const require = createRequire(import.meta.url)
const { validasiWall3D, validasiItem3D } = require('../../wedspace-api/src/utils/venueBounds.js')

const VENUE_W = 10 // meter -> X: [-5, 5]
const VENUE_D = 8  // meter -> Z: [-4, 4]
const PROYEK = { panjang_venue: VENUE_W, lebar_venue: VENUE_D }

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

function makeWallEl(name, startRaw, endRaw, thickness = DEFAULT_WALL_THICKNESS) {
  const s = clampWallPointToVenue(startRaw, VENUE_W, VENUE_D, thickness)
  const e = clampWallPointToVenue(endRaw, VENUE_W, VENUE_D, thickness)
  const geo = clampWallGeometryToVenue(
    { startX: s.x, startZ: s.z, endX: e.x, endZ: e.z, height: 3.0, thickness },
    VENUE_W,
    VENUE_D
  )
  return { element_type: 'wall', name, geometry_data: geo }
}

// 1. Tembok di tengah venue
test('1. Tembok di tengah venue diterima frontend & backend', () => {
  const wall = makeWallEl('Tembok Tengah', { x: -2, z: 0 }, { x: 2, z: 0 })
  assert.equal(wall.geometry_data.startX, -2)
  assert.equal(wall.geometry_data.endX, 2)
  const be = validasiWall3D(wall, VENUE_W, VENUE_D)
  assert.equal(be.ok, true, be.pesan)
})

// 2. Tembok mendekati / tepat di batas kiri (X = -5.0)
test('2. Tembok di batas kiri (X=-5.0) di-inset thickness/2 (-4.925) & diterima backend', () => {
  const wall = makeWallEl('Tembok Kiri', { x: -5.0, z: -2 }, { x: -5.0, z: 2 }, 0.15)
  assert.equal(wall.geometry_data.startX, -4.925)
  assert.equal(wall.geometry_data.endX, -4.925)
  const be = validasiWall3D(wall, VENUE_W, VENUE_D)
  assert.equal(be.ok, true, be.pesan)
})

// 3. Tembok mendekati / tepat di batas kanan (X = +5.0)
test('3. Tembok di batas kanan (X=+5.0) di-inset thickness/2 (+4.925) & diterima backend', () => {
  const wall = makeWallEl('Tembok Kanan', { x: 5.0, z: -2 }, { x: 5.0, z: 2 }, 0.15)
  assert.equal(wall.geometry_data.startX, 4.925)
  assert.equal(wall.geometry_data.endX, 4.925)
  const be = validasiWall3D(wall, VENUE_W, VENUE_D)
  assert.equal(be.ok, true, be.pesan)
})

// 4. Tembok mendekati / tepat di batas depan (Z = +4.0) dan belakang (Z = -4.0)
test('4. Tembok di batas depan (Z=+4.0) & belakang (Z=-4.0) di-inset & diterima backend', () => {
  const wallFront = makeWallEl('Tembok Depan', { x: -5.0, z: 4.0 }, { x: 5.0, z: 4.0 }, 0.15)
  const wallBack = makeWallEl('Tembok Belakang', { x: -5.0, z: -4.0 }, { x: 5.0, z: -4.0 }, 0.15)
  assert.equal(wallFront.geometry_data.startZ, 3.925)
  assert.equal(wallBack.geometry_data.startZ, -3.925)
  assert.equal(validasiWall3D(wallFront, VENUE_W, VENUE_D).ok, true)
  assert.equal(validasiWall3D(wallBack, VENUE_W, VENUE_D).ok, true)
})

// 5. Variasi ketebalan + proteksi venue sempit tidak menghasilkan rentang terbalik
test('5. Variasi ketebalan (0.10..0.60m) valid di backend & venue sempit tidak menghasilkan min > max', () => {
  for (const t of [0.1, 0.15, 0.25, 0.3333, 0.4, 0.6]) {
    const wall = makeWallEl(`Tembok t=${t}`, { x: -5.0, z: -4.0 }, { x: 5.0, z: -4.0 }, t)
    const be = validasiWall3D(wall, VENUE_W, VENUE_D)
    assert.equal(be.ok, true, `Thickness ${t}: ${be.pesan}`)
  }

  // Venue sangat kecil (0.2m x 0.2m) dengan ketebalan besar (1.0m) -> rentang tidak boleh terbalik
  const tinyBounds = getSafeWallBounds(0.2, 0.2, 1.0)
  assert.ok(tinyBounds.minX <= tinyBounds.maxX, 'minX tidak boleh > maxX')
  assert.ok(tinyBounds.minZ <= tinyBounds.maxZ, 'minZ tidak boleh > maxZ')
})

// 6. Tembok diagonal dari sudut ke sudut
test('6. Tembok diagonal sudut-ke-sudut di-clamp aman & diterima backend', () => {
  const wall = makeWallEl('Tembok Diagonal', { x: -5.0, z: -4.0 }, { x: 5.0, z: 4.0 }, 0.25)
  assert.equal(wall.geometry_data.startX, -4.875)
  assert.equal(wall.geometry_data.startZ, -3.875)
  assert.equal(wall.geometry_data.endX, 4.875)
  assert.equal(wall.geometry_data.endZ, 3.875)
  const be = validasiWall3D(wall, VENUE_W, VENUE_D)
  assert.equal(be.ok, true, be.pesan)
})

// 7. Mengubah ketebalan tembok setelah dibuat (0.15 -> 0.50 pada tembok pinggir)
test('7. Mengubah ketebalan tembok setelah dibuat (0.15 -> 0.50) otomatis re-clamp & diterima backend', () => {
  const wall = makeWallEl('Tembok Pinggir', { x: -5.0, z: -2.0 }, { x: -5.0, z: 2.0 }, 0.15)
  assert.equal(wall.geometry_data.startX, -4.925)

  // User mempertebal tembok ke 0.50m di PropertiesPanel
  wall.geometry_data = clampWallGeometryToVenue({ ...wall.geometry_data, thickness: 0.5 }, VENUE_W, VENUE_D)
  assert.equal(wall.geometry_data.startX, -4.75)
  assert.equal(wall.geometry_data.endX, -4.75)
  const be = validasiWall3D(wall, VENUE_W, VENUE_D)
  assert.equal(be.ok, true, be.pesan)
})

// 8. Tembok yang melanggar batas (bypass frontend) tetap ditolak backend
test('8. Tembok melanggar batas (X=-5.0, thickness=0.15 tanpa clamp) tetap ditolak backend', () => {
  const illegalWall = {
    element_type: 'wall',
    name: 'Tembok Ilegal',
    geometry_data: { startX: -5.0, startZ: -2, endX: -5.0, endZ: 2, height: 3, thickness: 0.15 },
  }
  const be = validasiWall3D(illegalWall, VENUE_W, VENUE_D)
  assert.equal(be.ok, false, 'Backend harus tetap menolak tembok yang melampaui batas venue')
})

// 9. Dekorasi tidak ikut terkena pembatasan inset ketebalan tembok
test('9. Penempatan dekorasi tepat menyentuh tepi venue (posisi_x=0, posisi_y=0) tetap diterima backend', () => {
  const dek = { nama_dekorasi: 'Meja Uji', panjang: 200, lebar: 100 } // 2m x 1m
  const item = { decoration_id: 1, posisi_x: 0, posisi_y: 0, rotasi: 0, transform_3d: { scaleX: 1, scaleY: 1, scaleZ: 1, elevationY: 0 } }
  const be = validasiItem3D(item, dek, PROYEK, 0)
  assert.equal(be.ok, true, be.pesan)
})

const failed = results.filter((r) => !r.pass)
console.log(`\n========================================`)
console.log(`HASIL PENGUJIAN SINKRONISASI BATAS TEMBOK: ${results.length - failed.length} PASS, ${failed.length} FAIL dari ${results.length} Skenario`)
console.log(`========================================`)
if (failed.length > 0) process.exit(1)
