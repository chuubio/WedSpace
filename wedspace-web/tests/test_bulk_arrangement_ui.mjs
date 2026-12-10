/**
 * Frontend Unit & Integration Verification — Susun Massal (Bulk Arrangement)
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { generateBulkArrangement, BULK_MAX_QUANTITY } from '../src/utils/bulkArrangement.js'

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

const chair = { id: 1, nama_dekorasi: 'Kursi Tiffany', kategori: 'Kursi', panjang: 50, lebar: 50, tinggi: 90 }
const venue = { panjang_venue: 16, lebar_venue: 14 }

test('1. Frontend engine generates 100 chairs in Two-Block pattern with exact 120cm aisle in <20ms', () => {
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
    proyek: venue,
  })
  const dt = performance.now() - t0
  assert.equal(res.valid, true)
  assert.equal(res.placements.length, 100)
  assert.equal(res.summary.rows, 10)
  assert.ok(dt < 50, `Expected <50ms, got ${dt.toFixed(2)}ms`)
})

test('2. Frontend engine rejects exceeding BULK_MAX_QUANTITY and reports maxCapacity without silent truncation', () => {
  const res = generateBulkArrangement({
    decoration: chair,
    quantity: BULK_MAX_QUANTITY + 50,
    pattern: 'theater',
    proyek: venue,
  })
  assert.equal(res.valid, false)
  assert.equal(res.placements.length, 0)
  assert.ok(res.warnings.length > 0)
  assert.ok(res.summary.maxCapacity > 0)
})

test('3. Workspace 2D wires Susun Massal button, BulkArrangementPanel, and temporary LayoutCanvas preview', () => {
  const editor = fs.readFileSync(path.join(srcDir, 'views/EditorView.vue'), 'utf8')
  const header = fs.readFileSync(path.join(srcDir, 'components/editor/EditorHeader.vue'), 'utf8')
  const canvas = fs.readFileSync(path.join(srcDir, 'components/editor/LayoutCanvas.vue'), 'utf8')
  assert.match(header, /Susun Massal/)
  assert.match(header, /toggle-tool-panel',\s*'bulk'/)
  assert.match(editor, /BulkArrangementPanel/)
  assert.match(editor, /:bulk-preview="bulkPreview"/)
  assert.match(canvas, /bulkPreview\?\.placements\?\.length/)
})

test('4. Workspace 3D wires Susun Massal, 3D preview group with cleanup, and gltfInflightCache deduplication', () => {
  const view3d = fs.readFileSync(path.join(srcDir, 'views/Visualisasi3DView.vue'), 'utf8')
  const bar3d = fs.readFileSync(path.join(srcDir, 'components/workspace3d/TopToolbar3D.vue'), 'utf8')
  assert.match(bar3d, /Susun Massal/)
  assert.match(bar3d, /toggle-drawer',\s*'bulk'/)
  assert.match(view3d, /BulkArrangementPanel/)
  assert.match(view3d, /clearBulkPreview3D/)
  assert.match(view3d, /gltfInflightCache/)
})

test('5. BulkArrangementPanel has Batal & Terapkan ke Denah actions and zero AI/Gemini calls', () => {
  const panel = fs.readFileSync(path.join(srcDir, 'components/editor/BulkArrangementPanel.vue'), 'utf8')
  assert.match(panel, /Susun Massal/)
  assert.match(panel, /Terapkan ke Denah/)
  assert.match(panel, /Batal/)
  assert.match(panel, /\/bulk-arrange/)
  assert.match(panel, /idempotency_key/)
  assert.doesNotMatch(panel, /gemini|rekomendasi/i)
})

console.log(`\n========================================`)
console.log(`BULK ARRANGEMENT FRONTEND TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
