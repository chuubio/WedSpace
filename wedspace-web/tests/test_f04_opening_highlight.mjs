import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildWallGroup } from '../src/utils/workspace3d/WallGeometry.js'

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

// Simulasi akurat sistem selection & highlight Visualisasi3DView.vue
function createSelectionHarness(wall, openings) {
  const scene = new THREE.Scene()
  let dynamicGroup = null
  let highlightHelper = null
  let selectedRef = null
  const objectGroupMap = new Map()
  const interactiveMeshes = []

  function rebuild(curWall, curOpenings) {
    if (dynamicGroup) scene.remove(dynamicGroup)
    if (highlightHelper) {
      scene.remove(highlightHelper)
      highlightHelper.dispose()
      highlightHelper = null
    }
    objectGroupMap.clear()
    interactiveMeshes.length = 0

    dynamicGroup = new THREE.Group()
    scene.add(dynamicGroup)

    const wallGroup = buildWallGroup(curWall, curOpenings)
    dynamicGroup.add(wallGroup)
    objectGroupMap.set(`element:${curWall.id}`, wallGroup)
    if (wallGroup.userData?.openingGroups instanceof Map) {
      for (const [opId, opGroup] of wallGroup.userData.openingGroups.entries()) {
        objectGroupMap.set(`element:${opId}`, opGroup)
      }
    }
    wallGroup.traverse((c) => {
      if (c.isMesh) {
        const isOp = c.userData?.elementType === 'door' || c.userData?.elementType === 'window'
        const opGroup = isOp ? objectGroupMap.get(`element:${c.userData.elementId}`) : null
        c.userData.rootGroup = opGroup || wallGroup
        c.userData.kind = 'element'
        interactiveMeshes.push(c)
      }
    })
    if (selectedRef) select(selectedRef)
  }

  function select(sel) {
    selectedRef = sel
    if (highlightHelper) {
      scene.remove(highlightHelper)
      highlightHelper.dispose()
      highlightHelper = null
    }
    if (!sel) return null
    const obj = objectGroupMap.get(`${sel.kind}:${sel.id}`)
    if (!obj) return null
    obj.updateWorldMatrix(true, true)
    highlightHelper = new THREE.BoxHelper(obj, 0xcf2c2f)
    scene.add(highlightHelper)
    const box = new THREE.Box3().setFromObject(obj)
    const size = new THREE.Vector3()
    box.getSize(size)
    return { obj, highlightHelper, size }
  }

  rebuild(wall, openings)
  return { scene, objectGroupMap, interactiveMeshes, rebuild, select, getHighlight: () => highlightHelper }
}

const wall = {
  id: 10,
  element_type: 'wall',
  name: 'Tembok Utara',
  geometry_data: { startX: -4, startZ: -3, endX: 4, endZ: -3, height: 3.0, thickness: 0.2 },
  material_data: { color: '#F3EFEA', texturePreset: 'none' },
  is_visible: true,
}
const door = {
  id: 21,
  parent_id: 10,
  element_type: 'door',
  name: 'Pintu Utama',
  geometry_data: { width: 1.2, height: 2.15, offsetRatio: 0.25 },
  material_data: { color: '#7F1125' },
  is_visible: true,
}
const win = {
  id: 22,
  parent_id: 10,
  element_type: 'window',
  name: 'Jendela Kanan',
  geometry_data: { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: 0.75 },
  material_data: { color: '#BFDBFE' },
  is_visible: true,
}

test('F04 1-5: Seleksi tembok, pintu, dan jendela dari canvas & panel struktur menghasilkan highlight mandiri yang akurat', () => {
  const h = createSelectionHarness(wall, [door, win])

  // 1. Pilih tembok dari canvas (mesh wall -> elementId 10)
  const wallMesh = h.interactiveMeshes.find((m) => m.userData.elementType === 'wall')
  assert.equal(wallMesh.userData.elementId, 10)
  const resWall = h.select({ kind: 'element', id: wallMesh.userData.elementId })
  assert.ok(resWall.size.x >= 7.9, `Highlight tembok harus ~8m, dapat ${resWall.size.x.toFixed(2)}m`)

  // 2 & 4. Pilih pintu dari canvas & panel struktur (element:21)
  const doorMesh = h.interactiveMeshes.find((m) => m.userData.elementType === 'door')
  assert.equal(doorMesh.userData.elementId, 21)
  const resDoor = h.select({ kind: 'element', id: 21 })
  assert.ok(resDoor.size.x >= 1.1 && resDoor.size.x <= 1.6, `Highlight pintu harus mandiri (~1.2m), bukan seluruh tembok 8m`)
  assert.ok(resDoor.size.y >= 2.0 && resDoor.size.y <= 2.3)

  // 3 & 5. Pilih jendela dari canvas & panel struktur (element:22)
  const winMesh = h.interactiveMeshes.find((m) => m.userData.elementType === 'window')
  assert.equal(winMesh.userData.elementId, 22)
  const resWin = h.select({ kind: 'element', id: 22 })
  assert.ok(resWin.size.x >= 1.3 && resWin.size.x <= 1.6, `Highlight jendela harus mandiri (~1.4m)`)
  assert.ok(resWin.size.y >= 1.1 && resWin.size.y <= 1.35)
})

test('F04 6-8: Berpindah seleksi pintu -> jendela -> tembok & deselect menghapus highlight tanpa merusak material', () => {
  const h = createSelectionHarness(wall, [door, win])
  const doorMesh = h.interactiveMeshes.find((m) => m.userData.elementType === 'door')
  const origDoorColor = doorMesh.material.color.getHex()

  h.select({ kind: 'element', id: 21 })
  assert.ok(h.getHighlight() !== null)
  h.select({ kind: 'element', id: 22 })
  assert.ok(h.getHighlight() !== null)
  h.select({ kind: 'element', id: 10 })
  assert.ok(h.getHighlight() !== null)
  h.select(null)
  assert.equal(h.getHighlight(), null, 'Highlight harus hilang saat seleksi dihapus')
  assert.equal(doorMesh.material.color.getHex(), origDoorColor, 'Material asli pintu tidak boleh berubah')
})

test('F04 9-11: Menghapus pintu, rebuild scene, dan reload menjaga objectGroupMap bersih & highlight akurat', () => {
  const h = createSelectionHarness(wall, [door, win])
  h.select({ kind: 'element', id: 22 })

  // Hapus pintu (id 21) lalu rebuild
  h.rebuild(wall, [win])
  assert.equal(h.objectGroupMap.has('element:21'), false, 'Referensi pintu yang dihapus tidak boleh tertinggal')
  assert.equal(h.objectGroupMap.has('element:22'), true, 'Jendela tetap terdaftar setelah rebuild')
  assert.ok(h.getHighlight() !== null, 'Highlight jendela terpilih tetap aktif setelah rebuild')

  // Simulasi reload scene dengan elemen yang sama
  const hReload = createSelectionHarness(wall, [door, win])
  const resReloadDoor = hReload.select({ kind: 'element', id: 21 })
  assert.ok(resReloadDoor && resReloadDoor.size.x <= 1.6, 'Highlight pintu bekerja setelah scene dimuat ulang')
})

const failed = results.filter((r) => !r.pass)
console.log(`\n========================================`)
console.log(`HASIL VERIFIKASI F-04 OPENING HIGHLIGHT: ${results.length - failed.length} PASS, ${failed.length} FAIL`)
console.log(`========================================`)
if (failed.length > 0) process.exit(1)
