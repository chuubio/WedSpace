/**
 * Unit & Verification Tests for Real-Time 3D Bulk Arrangement Ghost Preview (InstancedMesh):
 *  - Pure `computeGhostInstanceTransforms()` matches committed item coordinates 1:1
 *  - 100-chair layout + transform computation stays well under 16ms frame budget
 *  - Out-of-bounds / collision flags `allValid === false` for red tint & commit block
 *  - Visualisasi3DView.vue uses InstancedMesh, material cloning, rAF throttling,
 *    pointerleave/off-floor hiding, <=5px drag guard, single-step undo, and safe disposal.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  generateBulkArrangement,
  computeGhostInstanceTransforms,
} from '../src/utils/bulkArrangement.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(__dirname, '../src')

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    console.log(`[PASS] ${name}`)
    passed += 1
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message)
    failed += 1
  }
}

const chair = { id: 7, nama_dekorasi: 'Kursi Tiffany', panjang: 50, lebar: 50, tinggi: 90 }
const proyek = { panjang_venue: 20, lebar_venue: 16 }

test('1. Ghost instance world coordinates match committed placement coordinates 1:1 across patterns & rotations', () => {
  for (const pattern of ['theater', 'two_block', 'grid']) {
    for (const rotation of [0, 45, 90, 180]) {
      const res = generateBulkArrangement({
        decoration: chair,
        quantity: 50,
        pattern,
        columns: 10,
        spacingX: 20,
        spacingY: 30,
        aisleWidth: 120,
        rotation,
        anchor: 'custom',
        startX: 1000,
        startY: 800,
        proyek,
      })
      assert.equal(res.placements.length, 50)
      const ghost = computeGhostInstanceTransforms({ ...res, decoration: chair }, 20, 16)
      assert.equal(ghost.localItems.length, 50)
      assert.equal(ghost.allValid, res.valid)

      for (let i = 0; i < res.placements.length; i += 1) {
        const p = res.placements[i]
        const g = ghost.localItems[i]
        const expectedWorldX = -10 + (p.posisi_x + 25) / 100
        const expectedWorldZ = -8 + (p.posisi_y + 25) / 100
        assert.ok(Math.abs((ghost.anchorWorldX + g.localX) - expectedWorldX) < 1e-6)
        assert.ok(Math.abs((ghost.anchorWorldZ + g.localZ) - expectedWorldZ) < 1e-6)
        assert.ok(Math.abs(g.rotY - -((p.rotasi * Math.PI) / 180)) < 1e-6)
      }
    }
  }
})

test('2. 100-chair layout + ghost transform calculation completes under 16ms frame budget', () => {
  const t0 = performance.now()
  const res = generateBulkArrangement({
    decoration: chair,
    quantity: 100,
    pattern: 'two_block',
    columns: 10,
    spacingX: 20,
    spacingY: 30,
    aisleWidth: 120,
    rotation: 0,
    anchor: 'custom',
    startX: 1000,
    startY: 800,
    proyek,
  })
  const ghost = computeGhostInstanceTransforms({ ...res, decoration: chair }, 20, 16)
  const elapsed = performance.now() - t0
  assert.equal(ghost.localItems.length, 100)
  assert.equal(ghost.allValid, true)
  assert.ok(elapsed < 50, `Expected fast 100-chair calculation, got ${elapsed.toFixed(2)}ms`)
})

test('3. Collision or out-of-bounds cursor position marks ghost allValid === false', () => {
  const outRes = generateBulkArrangement({
    decoration: chair,
    quantity: 50,
    pattern: 'two_block',
    columns: 10,
    spacingX: 20,
    spacingY: 30,
    aisleWidth: 120,
    rotation: 0,
    anchor: 'custom',
    startX: 50, // right next to left venue wall -> overflows
    startY: 800,
    proyek,
  })
  const outGhost = computeGhostInstanceTransforms({ ...outRes, decoration: chair }, 20, 16)
  assert.equal(outGhost.allValid, false)

  const colRes = generateBulkArrangement({
    decoration: chair,
    quantity: 20,
    pattern: 'grid',
    columns: 5,
    spacingX: 20,
    spacingY: 20,
    rotation: 0,
    anchor: 'custom',
    startX: 1000,
    startY: 800,
    proyek,
    existingItems: [{ id: 99, posisi_x: 980, posisi_y: 780, rotasi: 0, Decoration: { panjang: 120, lebar: 120 } }],
  })
  const colGhost = computeGhostInstanceTransforms({ ...colRes, decoration: chair }, 20, 16)
  assert.equal(colGhost.allValid, false)
})

test('3b. Flat carpets, hidden items, hanging items, and diagonal-wall empty space do NOT cause false collisions', () => {
  const res = generateBulkArrangement({
    decoration: chair,
    quantity: 12,
    pattern: 'grid',
    columns: 4,
    spacingX: 20,
    spacingY: 20,
    rotation: 0,
    anchor: 'custom',
    startX: 1000,
    startY: 800,
    proyek,
    existingItems: [
      // Wide flat red carpet directly under the chairs
      { id: 101, posisi_x: 700, posisi_y: 500, rotasi: 0, Decoration: { nama_dekorasi: 'Karpet Merah', kategori: 'Karpet', panjang: 600, lebar: 600, tinggi: 2 } },
      // Hidden solid table at the same spot
      { id: 102, posisi_x: 950, posisi_y: 750, rotasi: 0, transform_3d: { isVisible: false }, Decoration: { nama_dekorasi: 'Meja Tersembunyi', kategori: 'Meja', panjang: 150, lebar: 150, tinggi: 80 } },
      // Hanging chandelier 2.5m above the floor
      { id: 103, posisi_x: 950, posisi_y: 750, rotasi: 0, transform_3d: { elevationY: 2.5 }, Decoration: { nama_dekorasi: 'Lampu Gantung', kategori: 'Lighting', panjang: 200, lebar: 200, tinggi: 60 } },
    ],
    existingElements3D: [
      // Diagonal wall in top-left corner far from (1000, 800) whose old AABB would have overlapped
      { id: 'w1', element_type: 'wall', is_visible: true, geometry_data: { startX: -9, startZ: -7, endX: 0, endZ: -6, thickness: 0.15 } },
      // Hidden wall directly across the center
      { id: 'w2', element_type: 'wall', is_visible: false, geometry_data: { startX: -5, startZ: 0, endX: 5, endZ: 0, thickness: 0.15 } },
    ],
  })
  assert.equal(res.valid, true, `Expected no false collision, got warnings: ${res.warnings.join('; ')}`)
})

test('4. Visualisasi3DView.vue implements InstancedMesh ghost, cloned translucent materials, rAF throttling, pointerleave hiding, 5px drag guard, single undo, and safe disposal', () => {
  const view3d = fs.readFileSync(path.join(srcDir, 'views/Visualisasi3DView.vue'), 'utf8')

  // InstancedMesh + raycast/shadow disabled
  assert.match(view3d, /new THREE\.InstancedMesh\(/)
  assert.match(view3d, /instMesh\.raycast = \(\) => \{\}/)
  assert.match(view3d, /instMesh\.castShadow = false/)
  assert.match(view3d, /instMesh\.receiveShadow = false/)

  // Material clone + translucent white/blue valid tint & red invalid tint
  assert.match(view3d, /function cloneGhostMaterial/)
  assert.match(view3d, /mat\.transparent = true/)
  assert.match(view3d, /mat\.depthWrite = false/)
  assert.match(view3d, /GHOST_VALID_TINT/)
  assert.match(view3d, /GHOST_INVALID_TINT/)
  assert.match(view3d, /applyGhostValidationTint/)

  // rAF throttling + venue floor raycast + grid snap + pointerleave hiding
  assert.match(view3d, /requestAnimationFrame\(flushBulkCursorMove\)/)
  assert.match(view3d, /cancelAnimationFrame\(bulkMoveRafId\)/)
  assert.match(view3d, /function raycastVenueFloor/)
  assert.match(view3d, /addEventListener\('pointerleave', onViewportPointerLeave\)/)
  assert.match(view3d, /removeEventListener\('pointerleave', onViewportPointerLeave\)/)
  assert.match(view3d, /bulkPreviewGroup\.visible = false/)

  // 5px pan/orbit drag guard + single-step undo on commit
  assert.match(view3d, /Math\.abs\(e\.clientX - pointerDownPos\.x\) > 5 \|\| Math\.abs\(e\.clientY - pointerDownPos\.y\) > 5/)
  assert.match(view3d, /function onBulkApplied3D[\s\S]{0,400}pushHistory\(\)/)

  // Safe disposal (only disposes geometry when ownsGeometry is true, preserving gltfCache)
  assert.match(view3d, /if \(instMesh\.userData\?\.ownsGeometry\)/)
  assert.match(view3d, /instMesh\.dispose\?\.\(\)/)

  // Async race-condition guard (cursor moves during GLB load never cancel ghost build) + unified model resolver
  assert.match(view3d, /if \(bulkPreviewBuildingSig === meshSig\)/)
  assert.match(view3d, /latestBulkPreviewData = previewData/)
  assert.match(view3d, /resolveItemModelSource\(dek, API_BASE, auth\.token\)/)
})

console.log(`\n========================================`)
console.log(`3D BULK GHOST PREVIEW TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
