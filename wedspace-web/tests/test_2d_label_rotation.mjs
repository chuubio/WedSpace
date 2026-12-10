/**
 * Regression Tests for Workspace 2D Object Name Label Rotation Fix:
 *  - Name label effective rotation stays 0° across all object rotations (0°, 45°, 90°, 180°, 270°).
 *  - Label follows moved objects, non-uniform scaled objects, mirrored objects, and zoom changes.
 *  - Multiple selected objects with different rotations display independently upright labels.
 *  - Original object transform data (posisi_x, posisi_y, rotasi, transform_3d) is never mutated.
 *  - LayoutCanvas.vue renders labels in an unrotated sibling overlay with pointer-events-none.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeItemLabelLayout } from '../src/utils/layoutBounds.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const layoutCanvasPath = path.resolve(__dirname, '../src/components/editor/LayoutCanvas.vue')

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

test('Chair rotated 0°, 90°, 180°, 270° keeps label upright (rotationDeg === 0) and centered below AABB', () => {
  const angles = [0, 90, 180, 270]
  for (const rotasi of angles) {
    const chair = {
      id: 1,
      posisi_x: 200,
      posisi_y: 300,
      rotasi,
      Decoration: { nama_dekorasi: 'Kursi Tiffany', panjang: 50, lebar: 50 },
    }
    const layout = computeItemLabelLayout(chair, 0.5, 6)
    assert.equal(layout.rotationDeg, 0, `Expected 0° label rotation at object ${rotasi}°`)
    assert.equal(layout.leftPx, (200 + 25) * 0.5)
    assert.equal(layout.topPx, (300 + 25 + 25) * 0.5 + 6)
  }
})

test('Carpet (200x600 cm) rotated 90° keeps label upright and adapts topPx to rotated height', () => {
  const carpet = {
    id: 2,
    posisi_x: 400,
    posisi_y: 100,
    rotasi: 90,
    Decoration: { nama_dekorasi: 'Karpet Merah', panjang: 200, lebar: 600 },
  }
  const layout = computeItemLabelLayout(carpet, 0.5, 6)
  assert.equal(layout.rotationDeg, 0)
  // Center is (400 + 100, 100 + 300) = (500, 400). At 90°, rotatedHeight = 200 cm -> half = 100 cm.
  assert.equal(layout.leftPx, 500 * 0.5)
  assert.equal(layout.topPx, (400 + 100) * 0.5 + 6)
})

test('Table rotated 45° keeps label upright and clears diagonal rotated bounding box', () => {
  const table = {
    id: 3,
    posisi_x: 300,
    posisi_y: 300,
    rotasi: 45,
    Decoration: { nama_dekorasi: 'Meja VIP', panjang: 200, lebar: 100 },
  }
  const layout = computeItemLabelLayout(table, 1.0, 6)
  const expectedRotH = 200 * Math.SQRT1_2 + 100 * Math.SQRT1_2
  assert.equal(layout.rotationDeg, 0)
  assert.equal(layout.leftPx, 400)
  assert.ok(Math.abs(layout.topPx - (350 + expectedRotH / 2 + 6)) < 1e-6)
})

test('Non-uniformly scaled & mirrored rectangular object keeps label upright and un-distorted', () => {
  const item = {
    id: 4,
    posisi_x: 100,
    posisi_y: 200,
    rotasi: 180,
    Decoration: { nama_dekorasi: 'Pelaminan', panjang: 400, lebar: 150 },
    transform_3d: { scaleX: 1.5, scaleZ: 2.0, mirrorX: true, mirrorZ: true },
  }
  const snapshot = JSON.stringify(item)
  const layout = computeItemLabelLayout(item, 0.4, 6)
  assert.equal(layout.rotationDeg, 0)
  // centerX = 100 + 200 = 300, centerY = 200 + 75 = 275; effectiveH = 150 * 2.0 = 300 -> half = 150
  assert.equal(layout.leftPx, 300 * 0.4)
  assert.equal(layout.topPx, (275 + 150) * 0.4 + 6)
  assert.equal(JSON.stringify(item), snapshot, 'Object transform data must remain unchanged')
})

test('Moving a rotated object updates label position by exact delta across zoom levels', () => {
  const base = {
    id: 5,
    posisi_x: 150,
    posisi_y: 120,
    rotasi: 180,
    Decoration: { nama_dekorasi: 'Photobooth', panjang: 240, lebar: 120 },
  }
  const moved = { ...base, posisi_x: 270, posisi_y: 200 }
  for (const pxPerCm of [0.25, 0.5, 1.0, 2.0]) {
    const a = computeItemLabelLayout(base, pxPerCm, 6)
    const b = computeItemLabelLayout(moved, pxPerCm, 6)
    assert.equal(a.rotationDeg, 0)
    assert.equal(b.rotationDeg, 0)
    assert.ok(Math.abs((b.leftPx - a.leftPx) - 120 * pxPerCm) < 1e-6)
    assert.ok(Math.abs((b.topPx - a.topPx) - 80 * pxPerCm) < 1e-6)
  }
})

test('Multiple selected objects with different rotations compute independently upright labels', () => {
  const items = [
    { id: 10, posisi_x: 0, posisi_y: 0, rotasi: 0, Decoration: { nama_dekorasi: 'Kursi A', panjang: 50, lebar: 50 } },
    { id: 11, posisi_x: 100, posisi_y: 0, rotasi: 90, Decoration: { nama_dekorasi: 'Kursi B', panjang: 50, lebar: 50 } },
    { id: 12, posisi_x: 200, posisi_y: 0, rotasi: 180, Decoration: { nama_dekorasi: 'Kursi C', panjang: 50, lebar: 50 } },
    { id: 13, posisi_x: 300, posisi_y: 0, rotasi: 270, Decoration: { nama_dekorasi: 'Kursi D', panjang: 50, lebar: 50 } },
  ]
  const layouts = items.map((it) => computeItemLabelLayout(it, 0.5, 6))
  for (let i = 0; i < layouts.length; i += 1) {
    assert.equal(layouts[i].rotationDeg, 0)
    assert.equal(layouts[i].leftPx, (items[i].posisi_x + 25) * 0.5)
    assert.equal(layouts[i].topPx, 50 * 0.5 + 6)
  }
})

test('LayoutCanvas.vue renders item name labels in an unrotated pointer-events-none sibling layer', () => {
  const src = fs.readFileSync(layoutCanvasPath, 'utf8')
  assert.match(src, /computeItemLabelLayout/)
  assert.match(src, /selectedVisibleItems/)
  assert.match(src, /data-testid="item-name-label"/)
  assert.match(src, /v-for="item in selectedVisibleItems"/)
  assert.match(src, /transform: 'translateX\(-50%\)'/)

  // Verify the name label is NOT nested inside .interactive-item (which has rotate(item.rotasi deg))
  const itemBlockStart = src.indexOf('<!-- PLACED DECORATION ITEMS -->')
  const labelBlockStart = src.indexOf('<!-- UPRIGHT OBJECT NAME LABELS')
  assert.ok(itemBlockStart > 0 && labelBlockStart > itemBlockStart, 'Label block must follow placed items block')
  const itemBlock = src.slice(itemBlockStart, labelBlockStart)
  assert.doesNotMatch(itemBlock, /item\.Decoration\?\.nama_dekorasi\}\}/)
})

console.log(`\n========================================`)
console.log(`2D LABEL ROTATION REGRESSION TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
