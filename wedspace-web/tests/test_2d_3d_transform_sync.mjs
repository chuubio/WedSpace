import assert from 'node:assert/strict'
import {
  hitungFootprintItem,
  hitungBatasPosisi,
  clampPosisiItem,
  normalisasiRotasi,
  reclampItemsUntukVenue,
} from '../src/utils/layoutBounds.js'
import { buildSavePayloadItems } from '../src/utils/editorStateSync.js'

const VENUE_W_M = 16
const VENUE_D_M = 12
const VENUE_W_CM = VENUE_W_M * 100
const VENUE_D_CM = VENUE_D_M * 100

// Helper replicating Visualisasi3DView.vue world transform math
function to3DWorld(item) {
  const dimW = Number(item.Decoration.panjang) / 100
  const dimD = Number(item.Decoration.lebar) / 100
  const t3 = item.transform_3d || {}
  const sX = Number(t3.scaleX ?? 1)
  const sZ = Number(t3.scaleZ ?? 1)
  return {
    posX: -VENUE_W_M / 2 + Number(item.posisi_x) / 100 + dimW / 2,
    posZ: -VENUE_D_M / 2 + Number(item.posisi_y) / 100 + dimD / 2,
    rotYDeg: -normalisasiRotasi(item.rotasi),
    worldW: dimW * sX,
    worldD: dimD * sZ,
  }
}

// Scenario 1A (3D -> 2D): Carpet scaled non-uniformly into a vertical aisle runner (no rotation)
{
  const carpet3D = {
    id: 101,
    decoration_id: 7,
    posisi_x: 600,
    posisi_y: 500,
    rotasi: 0,
    jumlah: 1,
    transform_3d: { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 0.5, scaleY: 1, scaleZ: 3.0, isVisible: true, isLocked: false },
    Decoration: { panjang: 400, lebar: 200, tinggi: 3, nama_dekorasi: 'Karpet Aisle' },
  }
  const fp = hitungFootprintItem(carpet3D)
  const w3 = to3DWorld(carpet3D)

  assert.equal(fp.effectiveW, 200, 'Effective 2D width must equal 400 * 0.5 = 200 cm')
  assert.equal(fp.effectiveH, 600, 'Effective 2D height must equal 200 * 3.0 = 600 cm')
  assert.equal(fp.effectiveW / 100, w3.worldW, '2D width must match 3D world width')
  assert.equal(fp.effectiveH / 100, w3.worldD, '2D height must match 3D world depth')
  assert.equal(fp.centerX, 800, 'Center X must stay anchored at posisi_x + baseW/2')
  assert.equal(fp.centerY, 600, 'Center Y must stay anchored at posisi_y + baseH/2')
  assert.equal(fp.visualLeft, 700, 'Visual left must shift to keep center aligned with 3D')
  assert.equal(fp.visualTop, 300, 'Visual top must shift to keep center aligned with 3D')
  assert.equal(-VENUE_W_M / 2 + fp.centerX / 100, w3.posX, '2D center X matches 3D posX')
  assert.equal(-VENUE_D_M / 2 + fp.centerY / 100, w3.posZ, '2D center Y matches 3D posZ')
  console.log('[PASS] Scenario 1A (3D -> 2D): Non-uniform vertical aisle carpet matches 3D footprint & center')
}

// Scenario 1B (3D -> 2D): Carpet rotated 90° vertically + scaled, near edge bounds
{
  const carpetRot = {
    id: 102,
    decoration_id: 7,
    posisi_x: 600,
    posisi_y: 500,
    rotasi: 90,
    jumlah: 1,
    transform_3d: { scaleX: 2.0, scaleY: 1, scaleZ: 0.75 },
    Decoration: { panjang: 400, lebar: 200, tinggi: 3, nama_dekorasi: 'Karpet Merah' },
  }
  const fp = hitungFootprintItem(carpetRot)
  // Effective unrotated = 800 x 150 cm; rotated 90° => AABB = 150 x 800 cm
  const bounds = hitungBatasPosisi(fp.baseW, fp.baseH, carpetRot.rotasi, VENUE_W_CM, VENUE_D_CM, {
    scaleX: fp.scaleX,
    scaleZ: fp.scaleZ,
  })
  assert.equal(Math.round(bounds.rotatedWidth), 150)
  assert.equal(Math.round(bounds.rotatedHeight), 800)
  assert.equal(bounds.melebihiVenue, false)
  // Valid vertical position: centerY = posisi_y + 100 in [400..800] => posisi_y in [300..700]
  assert.equal(bounds.minY, 300)
  assert.equal(bounds.maxY, 700)
  console.log('[PASS] Scenario 1B (3D -> 2D): Rotated & scaled carpet bounds match 3D AABB exactly')
}

// Scenario 2 (2D -> 3D): Payload builder preserves transform_3d without double-converting
{
  const carpet2D = {
    id: 'temp_carpet_1',
    decoration_id: 7,
    posisi_x: 600,
    posisi_y: 500,
    rotasi: 90,
    jumlah: 1,
    transform_3d: { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1.5, scaleY: 1, scaleZ: 0.6 },
    Decoration: { panjang: 400, lebar: 200, tinggi: 3 },
  }
  const payload = buildSavePayloadItems([carpet2D])
  assert.equal(payload.length, 1)
  assert.equal(payload[0].rotasi, 90)
  assert.equal(payload[0].posisi_x, 600)
  assert.equal(payload[0].posisi_y, 500)
  assert.deepEqual(payload[0].transform_3d, carpet2D.transform_3d)

  const w3 = to3DWorld(carpet2D)
  assert.equal(w3.rotYDeg, -90)
  assert.equal(w3.worldW, 6.0)
  assert.equal(w3.worldD, 1.2)
  console.log('[PASS] Scenario 2 (2D -> 3D): 2D save payload preserves rotation & transform_3d scale for 3D')
}

// Scenario 3: Backward compatibility for legacy unscaled items (transform_3d = null)
{
  const legacyItem = {
    id: 200,
    decoration_id: 3,
    posisi_x: 120,
    posisi_y: 240,
    rotasi: 0,
    jumlah: 2,
    transform_3d: null,
    Decoration: { panjang: 300, lebar: 150 },
  }
  const fp = hitungFootprintItem(legacyItem)
  assert.equal(fp.scaleX, 1)
  assert.equal(fp.scaleZ, 1)
  assert.equal(fp.effectiveW, 300)
  assert.equal(fp.effectiveH, 150)
  assert.equal(fp.visualLeft, 120)
  assert.equal(fp.visualTop, 240)

  const clamped = clampPosisiItem(120, 240, 300, 150, 0, VENUE_W_CM, VENUE_D_CM)
  assert.equal(clamped.posisi_x, 120)
  assert.equal(clamped.posisi_y, 240)

  const reclamped = reclampItemsUntukVenue([legacyItem], VENUE_W_CM, VENUE_D_CM)
  assert.equal(reclamped.hasChanges, false)
  console.log('[PASS] Scenario 3 (Backward Compat): Legacy unscaled items keep identical coordinates & bounds')
}

console.log('\n========================================')
console.log('2D <-> 3D TRANSFORM SYNC UNIT TESTS: 4/4 PASSED')
console.log('========================================')
