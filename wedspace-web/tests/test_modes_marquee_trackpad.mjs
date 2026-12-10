/**
 * Verification Tests for Restored Mouse Camera Controls & Preserved Interactions:
 *  - V/B keyboard Select/Camera mode system removed from Workspace 2D & 3D
 *  - Workspace 3D OrbitControls restored: LEFT=PAN, MIDDLE=DOLLY, RIGHT=ROTATE, enabled by default
 *  - Workspace 2D empty-canvas left-drag panning restored, direct object selection & drag enabled
 *  - Preserved: Shift + Click multi-selection, group operations, cursor-following bulk placement,
 *    input focus protection (`isEditableTarget`), and two-finger trackpad pan / pinch-to-zoom.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEditableTarget } from '../src/utils/marqueeSelection.js'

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

test('Input focus protection (isEditableTarget) still guards keyboard shortcuts', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true)
  assert.equal(isEditableTarget({ tagName: 'TEXTAREA' }), true)
  assert.equal(isEditableTarget({ tagName: 'SELECT' }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isEditableTarget({ tagName: 'CANVAS', isContentEditable: false }), false)
})

test('Workspace 2D: V/B mode system removed, empty-canvas left-drag pan & direct object select restored', () => {
  const editor = fs.readFileSync(path.join(srcDir, 'views/EditorView.vue'), 'utf8')
  const header = fs.readFileSync(path.join(srcDir, 'components/editor/EditorHeader.vue'), 'utf8')
  const canvas = fs.readFileSync(path.join(srcDir, 'components/editor/LayoutCanvas.vue'), 'utf8')

  // V/B exclusive mode removed
  assert.doesNotMatch(editor, /interactionMode/)
  assert.doesNotMatch(editor, /k === 'v'/)
  assert.doesNotMatch(editor, /k === 'b'/)
  assert.doesNotMatch(header, /Pilih objek \(V\)/)
  assert.doesNotMatch(header, /Geser kamera \(B\)/)
  assert.doesNotMatch(header, /set-interaction-mode/)
  assert.doesNotMatch(canvas, /props\.interactionMode/)
  assert.doesNotMatch(canvas, /isMarqueePending/)

  // Empty-canvas left-drag pan + direct object selection + Shift+Click + trackpad pan/pinch preserved
  assert.match(canvas, /isPanning\.value = true/)
  assert.match(canvas, /if \(e\.shiftKey\)/)
  assert.match(canvas, /if \(e\.ctrlKey\)/)
  assert.match(canvas, /panX\.value -= e\.deltaX/)
  assert.match(canvas, /emit\('wheel-zoom', delta\)/)
  assert.match(canvas, /props\.bulkPlacementActive/)
})

test('Workspace 3D: V/B mode system removed, OrbitControls LEFT=PAN / MIDDLE=DOLLY / RIGHT=ROTATE enabled by default', () => {
  const view3d = fs.readFileSync(path.join(srcDir, 'views/Visualisasi3DView.vue'), 'utf8')
  const bar3d = fs.readFileSync(path.join(srcDir, 'components/workspace3d/TopToolbar3D.vue'), 'utf8')

  // V/B shortcuts, badges, and OrbitControls lock removed
  assert.doesNotMatch(bar3d, /Pilih objek \(V\)/)
  assert.doesNotMatch(bar3d, /Geser kamera \(B\)/)
  assert.match(bar3d, /title="Pilih Objek \(Esc\)"/)
  assert.match(bar3d, /title="Geser Kamera"/)

  assert.doesNotMatch(view3d, /syncOrbitControlsForTool/)
  assert.doesNotMatch(view3d, /if \(k === 'v'\)/)
  assert.doesNotMatch(view3d, /if \(k === 'b'\)/)
  assert.doesNotMatch(view3d, /finishMarqueeSelection3D/)
  assert.doesNotMatch(view3d, /marquee3DOverlay/)

  // Restored OrbitControls configuration
  assert.match(view3d, /LEFT: THREE\.MOUSE\.PAN/)
  assert.match(view3d, /MIDDLE: THREE\.MOUSE\.DOLLY/)
  assert.match(view3d, /RIGHT: THREE\.MOUSE\.ROTATE/)
  assert.match(view3d, /controls\.enabled = true/)
  assert.match(view3d, /if \(controls\) controls\.enabled = !event\.value\r?\n/)

  // Preserved Shift+Click, bulk placement drag-guard, and zero-orbit trackpad wheel handling
  assert.match(view3d, /toggleSelectionRef/)
  assert.match(view3d, /if \(Math\.abs\(e\.clientX - pointerDownPos\.x\) > 5 \|\| Math\.abs\(e\.clientY - pointerDownPos\.y\) > 5\) return/)
  assert.match(view3d, /onViewportWheel/)
  assert.match(view3d, /\{ passive: false, capture: true \}/)
  assert.match(view3d, /removeEventListener\('wheel', onViewportWheel, \{ capture: true \}\)/)
})

console.log(`\n========================================`)
console.log(`RESTORED CAMERA CONTROLS TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
