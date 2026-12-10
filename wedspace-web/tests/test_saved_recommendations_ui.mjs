/**
 * Frontend Regression Test — Workspace AI Retirement & Rekomendasi Tersimpan UI
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

const read = (rel) => fs.readFileSync(path.join(srcDir, rel), 'utf8')

test('1. Retired AiWorkspacePanel.vue component is removed', () => {
  assert.equal(fs.existsSync(path.join(srcDir, 'components/editor/AiWorkspacePanel.vue')), false)
})

test('2. Workspace 2D (EditorView & EditorHeader) has no AI Assistant controls and wires Rekomendasi Tersimpan', () => {
  const editor = read('views/EditorView.vue')
  const header = read('components/editor/EditorHeader.vue')
  assert.doesNotMatch(editor, /AiWorkspacePanel|onAiApplied|ai-asset/)
  assert.doesNotMatch(header, /Asisten AI|toggle-tool-panel',\s*'ai'/)
  assert.match(editor, /SavedRecommendationPanel/)
  assert.match(editor, /activeToolPanel === 'recommendations'/)
  assert.match(header, /Rekomendasi Tersimpan/)
  assert.match(header, /toggle-tool-panel',\s*'recommendations'/)
})

test('3. Workspace 3D (Visualisasi3DView & TopToolbar3D) has no AI Assistant controls and wires Rekomendasi Tersimpan', () => {
  const view3d = read('views/Visualisasi3DView.vue')
  const bar3d = read('components/workspace3d/TopToolbar3D.vue')
  assert.doesNotMatch(view3d, /AiWorkspacePanel|onAiApplied3D|ai-asset/)
  assert.doesNotMatch(bar3d, /Asisten AI|toggle-drawer',\s*'ai'/)
  assert.match(view3d, /SavedRecommendationPanel/)
  assert.match(view3d, /activeRightDrawer === 'recommendations'/)
  assert.match(bar3d, /Rekomendasi Tersimpan/)
  assert.match(bar3d, /toggle-drawer',\s*'recommendations'/)
})

test('4. SavedRecommendationPanel retrieves /riwayat & applies via /terapkan without calling Gemini generation', () => {
  const panel = read('components/editor/SavedRecommendationPanel.vue')
  assert.match(panel, /Rekomendasi Tersimpan/)
  assert.match(panel, /\/rekomendasi\/\$\{props\.projectId\}\/riwayat/)
  assert.match(panel, /\/terapkan/)
  assert.match(panel, /Tambahkan Item Terpilih/)
  assert.match(panel, /Tambahkan Semua Dekorasi/)
  assert.match(panel, /Belum ditetapkan/)
  // Must never trigger new AI generation directly from workspace
  assert.doesNotMatch(panel, /method:\s*'POST'[\s\S]{0,120}\/rekomendasi\/\$\{props\.projectId\}`/)
})

test('5. RecommendationPanel loads saved history on mount so results persist after refresh', () => {
  const recPanel = read('components/RecommendationPanel.vue')
  assert.match(recPanel, /\/rekomendasi\/\$\{props\.projectId\}\/riwayat/)
  assert.match(recPanel, /Rekomendasi Tersimpan/)
  assert.match(recPanel, /Belum ditetapkan/)
})

console.log(`\n========================================`)
console.log(`SAVED RECOMMENDATIONS FRONTEND TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
