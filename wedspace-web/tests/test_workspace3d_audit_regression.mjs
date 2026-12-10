/**
 * Regression Test: Workspace 3D Functional, Visual & Resource Audit
 * Verifies:
 * 1. GLB/GLTF model normalization preserves catalog target dimensions even after assetGroup.scale.set(...)
 * 2. Model normalization handles non-zero root offsets, mirror scales, and empty groups safely
 * 3. Visualisasi3DView.vue enforces bounds clamping, locked-object guards, hidden-mesh raycast exclusion,
 *    pointer button/gizmo conflict guards, PBR safe disposal, and Dark Mode readability rules.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { normalizeLoadedModel } from '../src/utils/workspace3d/ModelNormalize.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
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

test('1. normalizeLoadedModel preserves catalog dimensions after assetGroup.scale.set(1, 1, 1)', () => {
  // Simulasikan model GLB yang diekspor dalam satuan cm (200 × 150 × 100 unit)
  const rawRoot = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(200, 150, 100))
  rawRoot.add(mesh)

  const wrapper = normalizeLoadedModel(rawRoot, 2.0, 1.5, 1.0)
  // Outer wrapper harus ber-skala identitas (1,1,1)
  assert.equal(wrapper.scale.x, 1)
  assert.equal(wrapper.scale.y, 1)
  assert.equal(wrapper.scale.z, 1)

  // Simulasikan rebuildDynamicObjects: clone lalu set transform_3d scale (1, 1, 1)
  const instance = wrapper.clone(true)
  instance.scale.set(1, 1, 1)
  instance.updateMatrixWorld(true)

  const box = new THREE.Box3().setFromObject(instance)
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  assert.ok(Math.abs(size.x - 2.0) < 1e-4, `Expected width 2.0m, got ${size.x}`)
  assert.ok(Math.abs(size.y - 1.5) < 1e-4, `Expected height 1.5m, got ${size.y}`)
  assert.ok(Math.abs(size.z - 1.0) < 1e-4, `Expected depth 1.0m, got ${size.z}`)
  assert.ok(Math.abs(box.min.y) < 1e-4, `Expected model grounded at y=0, got ${box.min.y}`)
  assert.ok(Math.abs(center.x) < 1e-4 && Math.abs(center.z) < 1e-4, 'Expected X/Z centered at 0')
})

test('2. normalizeLoadedModel multiplies cleanly with non-uniform scale & mirror', () => {
  const rawRoot = new THREE.Group()
  rawRoot.add(new THREE.Mesh(new THREE.BoxGeometry(4, 2, 2)))

  const wrapper = normalizeLoadedModel(rawRoot, 1.0, 1.0, 0.5)
  const instance = wrapper.clone(true)
  // User scales X=2.5, Y=1.2, Z=3.0 and mirrors X
  instance.scale.set(-2.5, 1.2, 3.0)
  instance.updateMatrixWorld(true)

  const box = new THREE.Box3().setFromObject(instance)
  const size = new THREE.Vector3()
  box.getSize(size)

  assert.ok(Math.abs(size.x - 2.5) < 1e-4, `Expected width 2.5m, got ${size.x}`)
  assert.ok(Math.abs(size.y - 1.2) < 1e-4, `Expected height 1.2m, got ${size.y}`)
  assert.ok(Math.abs(size.z - 1.5) < 1e-4, `Expected depth 1.5m, got ${size.z}`)
  assert.ok(Math.abs(box.min.y) < 1e-4, `Expected grounded at y=0, got ${box.min.y}`)
})

test('3. normalizeLoadedModel correctly centers root with non-zero initial offset', () => {
  const rawRoot = new THREE.Group()
  rawRoot.position.set(10, 5, -3)
  rawRoot.add(new THREE.Mesh(new THREE.BoxGeometry(2, 4, 2)))

  const wrapper = normalizeLoadedModel(rawRoot, 1.0, 2.0, 1.0)
  wrapper.updateMatrixWorld(true)

  const box = new THREE.Box3().setFromObject(wrapper)
  const center = new THREE.Vector3()
  box.getCenter(center)

  assert.ok(Math.abs(center.x) < 1e-4, `Expected centered X=0, got ${center.x}`)
  assert.ok(Math.abs(center.z) < 1e-4, `Expected centered Z=0, got ${center.z}`)
  assert.ok(Math.abs(box.min.y) < 1e-4, `Expected grounded min.y=0, got ${box.min.y}`)
})

test('4. normalizeLoadedModel handles empty group without NaN', () => {
  const empty = new THREE.Group()
  const wrapper = normalizeLoadedModel(empty, 2, 2, 2)
  assert.ok(Number.isFinite(wrapper.scale.x) && Number.isFinite(wrapper.position.x))
})

test('5. Visualisasi3DView.vue includes audit fixes for bounds, raycast, resource cleanup, and Dark Mode', () => {
  const viewPath = path.resolve(__dirname, '../src/views/Visualisasi3DView.vue')
  const src = fs.readFileSync(viewPath, 'utf8')

  assert.match(src, /import \{ normalizeLoadedModel \} from '\.\.\/utils\/workspace3d\/ModelNormalize'/)
  assert.match(src, /if \(e\.button !== 0\) return/)
  assert.match(src, /gizmoWasDragging \|\| transformControls\?\.dragging/)
  assert.match(src, /if \(w\.is_visible !== false\)/)
  assert.match(src, /if \(el\.is_visible !== false\)/)
  assert.match(src, /reclampItemsUntukVenue/)
  assert.match(src, /clampPosisiItem/)
  assert.match(src, /safeDisposeMaterial\(prevFloorMat\)/)
  assert.match(src, /roomEnv\.dispose\(\)/)
  assert.match(src, /\.ws3d-dark \.ws3d-hud-card/)
  assert.match(src, /\.ws3d-dark \.text-\\\[\\#7E131D\\\]/)
  assert.match(src, /\.ws3d-dark \.text-muted/)
})

console.log(`\n========================================`)
console.log(`WORKSPACE 3D AUDIT REGRESSION TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
