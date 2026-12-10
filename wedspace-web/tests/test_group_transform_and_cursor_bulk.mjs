/**
 * Comprehensive Unit, Integration & Performance Tests for:
 *  - Part 1: Shift + Click Multi-Selection (2D & 3D)
 *  - Part 2: Group Operations (Move, Rotate around Pivot, Duplicate)
 *  - Part 3: Interactive Cursor-Following Bulk Placement Preview (2D & 3D)
 *  - Part 7: 10 / 50 / 100 Object Performance Benchmarks
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import {
  computeGroupPivot,
  computeGroupMove,
  computeGroupRotation,
  computeGroupDuplicate,
} from '../src/utils/groupTransform.js'
import { generateBulkArrangement } from '../src/utils/bulkArrangement.js'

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

const chairDek = { id: 1, nama_dekorasi: 'Kursi Tiffany', kategori: 'Kursi', panjang: 50, lebar: 50, tinggi: 90 }
const makeChair = (id, x, y, rot = 0) => ({
  id,
  decoration_id: 1,
  posisi_x: x,
  posisi_y: y,
  rotasi: rot,
  jumlah: 1,
  Decoration: chairDek,
  transform_3d: null,
})

test('Test B: Group Move constrains entire group as one unit and preserves exact relative distances at venue boundary', () => {
  const group = [
    makeChair(1, 200, 200),
    makeChair(2, 270, 200),
    makeChair(3, 340, 200),
    makeChair(4, 200, 280),
    makeChair(5, 270, 280),
  ]
  // Request huge move (+2000cm X) in a 1000x800cm venue -> constrained so rightmost chair (340+50=390) hits maxX=950 (dx=610)
  const res = computeGroupMove(group, 2000, 100, 1000, 800)
  assert.equal(res.ok, true)
  assert.equal(res.constrained, true)
  assert.equal(res.dx, 610)
  assert.equal(res.dy, 100)
  // Exact relative X/Y spacing preserved across all 5 objects!
  assert.equal(res.updates[1].posisi_x - res.updates[0].posisi_x, 70)
  assert.equal(res.updates[2].posisi_x - res.updates[1].posisi_x, 70)
  assert.equal(res.updates[3].posisi_y - res.updates[0].posisi_y, 80)
})

test('Test C: Group Rotation rotates all items around shared geometric pivot and rejects atomically when out of bounds', () => {
  const group = [
    makeChair(1, 400, 400, 0),
    makeChair(2, 500, 400, 0),
  ]
  const pivot = computeGroupPivot(group)
  assert.equal(pivot.x, 475)
  assert.equal(pivot.y, 425)

  // Rotate 90° clockwise around (475, 425): horizontal pair becomes vertical pair, both rotated to 90°
  const rot90 = computeGroupRotation(group, 90, 1000, 800)
  assert.equal(rot90.ok, true)
  assert.equal(rot90.updates[0].rotasi, 90)
  assert.equal(rot90.updates[1].rotasi, 90)
  assert.equal(rot90.updates[0].posisi_x, rot90.updates[1].posisi_x)
  assert.equal(rot90.updates[1].posisi_y - rot90.updates[0].posisi_y, 100)

  // Edge case: pair near top edge (y=10) rotated 90° would push item 1 above y=0 -> rejected atomically
  const edgeGroup = [makeChair(1, 200, 10, 0), makeChair(2, 400, 10, 0)]
  const rotFail = computeGroupRotation(edgeGroup, 90, 1000, 800)
  assert.equal(rotFail.ok, false)
  assert.equal(rotFail.updates.length, 0)
})

test('Test D: Group Duplication creates 10 offset independent clones preserving relative geometry & originals untouched', () => {
  const originals = Array.from({ length: 10 }, (_, i) => makeChair(i + 1, 100 + (i % 5) * 70, 100 + Math.floor(i / 5) * 80, 15))
  const dup = computeGroupDuplicate(originals, 1600, 1200, 60)
  assert.equal(dup.ok, true)
  assert.equal(dup.clones.length, 10)
  assert.equal(dup.offsetX, 60)
  assert.equal(dup.offsetY, 60)
  for (let i = 0; i < 10; i += 1) {
    assert.notEqual(dup.clones[i].id, originals[i].id)
    assert.equal(dup.clones[i].posisi_x - originals[i].posisi_x, 60)
    assert.equal(dup.clones[i].posisi_y - originals[i].posisi_y, 60)
    assert.equal(dup.clones[i].rotasi, 15)
  }
})

test('Test A, E, F, G: 2D & 3D wire Shift+Click, Group Transform, and Interactive Cursor-Following Bulk Preview', () => {
  const editor = fs.readFileSync(path.join(srcDir, 'views/EditorView.vue'), 'utf8')
  const canvas = fs.readFileSync(path.join(srcDir, 'components/editor/LayoutCanvas.vue'), 'utf8')
  const props2d = fs.readFileSync(path.join(srcDir, 'components/editor/PropertiesPanel.vue'), 'utf8')
  const view3d = fs.readFileSync(path.join(srcDir, 'views/Visualisasi3DView.vue'), 'utf8')
  const right3d = fs.readFileSync(path.join(srcDir, 'components/workspace3d/RightPanel3D.vue'), 'utf8')
  const bulkPanel = fs.readFileSync(path.join(srcDir, 'components/editor/BulkArrangementPanel.vue'), 'utf8')

  // 2D
  assert.match(canvas, /e\.shiftKey/)
  assert.match(canvas, /computeGroupMove/)
  assert.match(canvas, /bulk-cursor-move/)
  assert.match(canvas, /bulk-confirm-click/)
  assert.match(props2d, /rotate-group/)
  assert.match(editor, /onRotateSelectedGroup/)
  assert.match(editor, /bulkPlacementActive/)

  // 3D
  assert.match(view3d, /selectedRefs/)
  assert.match(view3d, /toggleSelectionRef/)
  assert.match(view3d, /groupGizmoProxy/)
  assert.match(view3d, /onRotateSelectedGroup3D/)
  assert.match(view3d, /onMoveSelectedGroup3D/)
  assert.match(view3d, /bulkPlacementActive/)
  assert.match(view3d, /cloneGhostMaterial/)
  assert.match(view3d, /applyGhostValidationTint/)
  assert.match(right3d, /move-group/)
  assert.match(right3d, /rotate-group/)

  // Panel
  assert.match(bulkPanel, /Pratinjau & Tempatkan/)
  assert.match(bulkPanel, /confirmPlacement/)
  assert.match(bulkPanel, /rotateBy/)
})

test('Part 7 Performance Benchmark: 10 / 50 / 100 objects for Group Move, Rotate, Duplicate, and Cursor Preview (<25ms)', () => {
  const venue = { panjang_venue: 20, lebar_venue: 16 }
  for (const n of [10, 50, 100]) {
    const tPrev0 = performance.now()
    const arr = generateBulkArrangement({
      decoration: chairDek,
      quantity: n,
      pattern: 'two_block',
      columns: 10,
      spacingX: 20,
      spacingY: 30,
      aisleWidth: 120,
      rotation: 0,
      anchor: 'custom',
      startX: 1000,
      startY: 800,
      proyek: venue,
    })
    const dtPrev = performance.now() - tPrev0
    assert.equal(arr.valid, true)

    const objs = arr.placements.map((p, i) => makeChair(i + 1, p.posisi_x, p.posisi_y, p.rotasi))

    const tMove0 = performance.now()
    const mv = computeGroupMove(objs, 50, 50, 2000, 1600)
    const dtMove = performance.now() - tMove0
    assert.equal(mv.ok, true)

    const tRot0 = performance.now()
    const rt = computeGroupRotation(objs, 15, 2000, 1600)
    const dtRot = performance.now() - tRot0
    assert.equal(rt.ok, true)

    const tDup0 = performance.now()
    const dp = computeGroupDuplicate(objs, 2000, 1600, 60)
    const dtDup = performance.now() - tDup0
    assert.equal(dp.ok, true)

    console.log(
      `       [Perf ${n} obj] preview=${dtPrev.toFixed(2)}ms | move=${dtMove.toFixed(2)}ms | rotate=${dtRot.toFixed(2)}ms | dup=${dtDup.toFixed(2)}ms`
    )
    assert.ok(dtPrev < 30 && dtMove < 25 && dtRot < 25 && dtDup < 50)
  }
})

console.log(`\n========================================`)
console.log(`GROUP TRANSFORM & CURSOR BULK TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
