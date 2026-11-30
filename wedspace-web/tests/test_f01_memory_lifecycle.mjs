import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  buildWallGroup,
  buildCeilingGroup,
  buildPrimitiveGroup,
  buildStandardMaterial,
  makePbrCacheKey,
  setPbrCacheLimit,
  evictUnusedPbrTextures,
  clearPbrCache,
  getPbrCacheStats,
  resetPbrCacheStats,
} from '../src/utils/workspace3d/WallGeometry.js'
import {
  markAsCachedModel,
  isResourceDisposed,
  isCachedResource,
  disposeObject3D,
  disposeGltfCache,
  safeDisposeMaterial,
} from '../src/utils/workspace3d/ResourceManager.js'

const results = []
function test(group, name, fn) {
  try {
    fn()
    results.push({ group, name, pass: true })
    console.log(`[PASS] [${group}] ${name}`)
  } catch (err) {
    results.push({ group, name, pass: false, err })
    console.error(`[FAIL] [${group}] ${name} -> ${err.message}`)
  }
}

function countUniqueResources(root) {
  const geos = new Set()
  const mats = new Set()
  root.traverse((n) => {
    if (n.geometry) geos.add(n.geometry)
    if (n.material) {
      if (Array.isArray(n.material)) n.material.forEach((m) => m && mats.add(m))
      else mats.add(n.material)
    }
  })
  return { geometries: geos.size, materials: mats.size, geos, mats }
}

function resetState() {
  clearPbrCache(true)
  resetPbrCacheStats()
  setPbrCacheLimit(24)
}

// =========================================================================
// A. REPEATED REBUILD
// =========================================================================
test('A. Repeated Rebuild', 'Rebuild 12x membebaskan seluruh geometry/material lama & tidak menumpuk PBR texture', () => {
  resetState()
  const scene = new THREE.Scene()
  let dynamicGroup = null

  const walls = [
    {
      id: 1,
      element_type: 'wall',
      geometry_data: { startX: -4, startZ: -3, endX: 4, endZ: -3, height: 3, thickness: 0.15 },
      material_data: { color: '#F3EFEA', texturePreset: 'plaster', textureScale: 1, textureRotation: 0 },
      is_visible: true,
    },
    {
      id: 2,
      element_type: 'wall',
      geometry_data: { startX: 4, startZ: -3, endX: 4, endZ: 3, height: 3, thickness: 0.15 },
      material_data: { color: '#EDE4D8', texturePreset: 'marble', textureScale: 1.5, textureRotation: 0 },
      is_visible: true,
    },
  ]
  const doors = [
    {
      id: 10,
      parent_id: 1,
      element_type: 'door',
      geometry_data: { width: 1.1, height: 2.15, offsetRatio: 0.5 },
      material_data: { color: '#7F1125' },
      is_visible: true,
    },
  ]
  const prim = {
    id: 20,
    element_type: 'primitive',
    geometry_data: { shape: 'box', width: 2, height: 0.5, depth: 1.5 },
    material_data: { color: '#E9D8C8', texturePreset: 'wood', textureScale: 1, textureRotation: 0 },
    position_data: { x: 0, y: 0, z: 0 },
    is_visible: true,
  }

  let totalGeosDisposed = 0
  let totalMatsDisposed = 0
  let firstRebuildCreatedTextures = 0

  for (let i = 0; i < 12; i++) {
    const nextGroup = new THREE.Group()
    nextGroup.add(buildWallGroup(walls[0], doors))
    nextGroup.add(buildWallGroup(walls[1], []))
    nextGroup.add(buildPrimitiveGroup(prim))

    const prevGroup = dynamicGroup
    scene.add(nextGroup)
    dynamicGroup = nextGroup

    if (prevGroup) {
      const prevCounts = countUniqueResources(prevGroup)
      scene.remove(prevGroup)
      const disp = disposeObject3D(prevGroup)
      assert.equal(disp.geometriesDisposed, prevCounts.geometries, `Iterasi ${i}: semua geometry lama harus di-dispose`)
      assert.equal(disp.materialsDisposed, prevCounts.materials, `Iterasi ${i}: semua material lama harus di-dispose`)
      totalGeosDisposed += disp.geometriesDisposed
      totalMatsDisposed += disp.materialsDisposed
    } else {
      firstRebuildCreatedTextures = getPbrCacheStats().totalTexturesCreated
    }

    evictUnusedPbrTextures()
  }

  const stats = getPbrCacheStats()
  assert.equal(stats.totalTexturesCreated, firstRebuildCreatedTextures, 'PBR CanvasTexture tidak boleh dibuat ulang saat parameter sama')
  assert.equal(stats.size, 3, 'Hanya 3 entry PBR cache aktif (plaster, marble, wood)')
  assert.equal(stats.activeCount, 3, 'Ketiga entry PBR cache harus tetap active (refCount > 0)')
  assert.ok(totalGeosDisposed > 0 && totalMatsDisposed > 0, 'Disposal harus benar-benar terjadi pada 11 rebuild')

  // Cleanup akhir
  disposeObject3D(dynamicGroup)
  evictUnusedPbrTextures(0)
  assert.equal(getPbrCacheStats().size, 0, 'Setelah cleanup akhir, PBR cache harus kosong')
})

// =========================================================================
// B. MATERIAL DAN TEXTURE (CACHE KEY, EVICTION, SHARED TEXTURE, NO DOUBLE-DISPOSE)
// =========================================================================
test('B. Material & Texture', 'Cache key konsisten, eviction membebaskan unused tanpa merusak texture aktif, dan bebas double-dispose', () => {
  resetState()
  setPbrCacheLimit(4)

  // Key konsisten meskipun casing warna / sudut rotasi berbeda bentuk
  assert.equal(
    makePbrCacheKey('Marble', '#ede4d8', 2, 2, 360),
    makePbrCacheKey('marble', '#EDE4D8', 2.0, 2.0, 0),
    'Cache key harus konsisten untuk parameter ekuivalen'
  )

  // Dua objek berbagi preset & parameter yang sama
  const sharedMat1 = buildStandardMaterial({ color: '#EDE4D8', texturePreset: 'marble', textureScale: 1, textureRotation: 0 }, 2, 2)
  const sharedMat2 = buildStandardMaterial({ color: '#EDE4D8', texturePreset: 'marble', textureScale: 1, textureRotation: 0 }, 2, 2)
  assert.strictEqual(sharedMat1.map, sharedMat2.map, 'Texture identik harus di-share dari cache')

  // Ganti warna, preset, repeat, dan rotasi berkali-kali (> maxPbrCacheSize = 4)
  const presets = ['wood', 'brick', 'plaster', 'carpet', 'grass', 'marble']
  for (let i = 0; i < 10; i++) {
    const tmpMat = buildStandardMaterial(
      {
        color: `#A${i}B${i}C${i}`,
        texturePreset: presets[i % presets.length],
        textureScale: 1 + (i % 3) * 0.5,
        textureRotation: i * 45,
      },
      2,
      2
    )
    safeDisposeMaterial(tmpMat)
    // Panggil kedua kali untuk membuktikan tidak double-dispose
    const secondCall = safeDisposeMaterial(tmpMat)
    assert.equal(secondCall.disposed, false, 'Material tidak boleh di-dispose dua kali')
  }

  const statsAfterChurn = getPbrCacheStats()
  assert.ok(statsAfterChurn.size <= 4, `Ukuran cache (${statsAfterChurn.size}) tidak boleh melebihi batas maxPbrCacheSize (4)`)
  assert.ok(statsAfterChurn.totalTexturesDisposed > 0, 'Texture yang tidak terpakai harus ter-evict & di-dispose')

  // Pastikan texture yang masih dipakai sharedMat1 & sharedMat2 tetap ada dan TIDAK rusak
  assert.equal(statsAfterChurn.activeCount, 1, 'Entry texture milik sharedMat1 & sharedMat2 harus tetap aktif')
  assert.ok(!isResourceDisposed(sharedMat1.map), 'Shared texture aktif tidak boleh di-dispose')

  // Dispose sharedMat1: sharedMat2 masih aktif sehingga texture tetap dipertahankan
  safeDisposeMaterial(sharedMat1)
  evictUnusedPbrTextures(0)
  assert.equal(getPbrCacheStats().activeCount, 1, 'Texture harus tetap aktif selama masih ada 1 pemegang referensi')

  // Dispose sharedMat2: sekarang refCount === 0, aman dibebaskan
  safeDisposeMaterial(sharedMat2)
  evictUnusedPbrTextures(0)
  assert.equal(getPbrCacheStats().size, 0, 'Setelah semua pemegang dilepas, texture harus terbebas')
})

// =========================================================================
// C. PENGHAPUSAN OBJEK
// =========================================================================
test('C. Penghapusan Objek', 'Menghapus 1 objek membersihkan resource-nya sambil mempertahankan resource objek lain', () => {
  resetState()
  const wallA = {
    id: 101,
    element_type: 'wall',
    geometry_data: { startX: 0, startZ: 0, endX: 4, endZ: 0, height: 3, thickness: 0.15 },
    material_data: { color: '#FFFFFF', texturePreset: 'brick', textureScale: 1, textureRotation: 0 },
    is_visible: true,
  }
  const ceilingB = {
    id: 102,
    element_type: 'ceiling',
    geometry_data: { width: 8, depth: 6, height: 3.2, thickness: 0.12 },
    material_data: { color: '#FAF8F5', texturePreset: 'plaster', textureScale: 1, textureRotation: 0 },
    is_visible: true,
  }

  // Scene awal: wallA + ceilingB
  const group1 = new THREE.Group()
  const wallGroup1 = buildWallGroup(wallA, [])
  const ceilGroup1 = buildCeilingGroup(ceilingB)
  group1.add(wallGroup1, ceilGroup1)
  assert.equal(getPbrCacheStats().activeCount, 2)

  // Rebuild setelah wallA dihapus (hanya ceilingB tersisa)
  const group2 = new THREE.Group()
  const ceilGroup2 = buildCeilingGroup(ceilingB)
  group2.add(ceilGroup2)

  const wallRes = countUniqueResources(wallGroup1)
  disposeObject3D(group1)
  evictUnusedPbrTextures(0)

  // Semua geometry & material milik wallA yang dihapus harus ter-dispose
  for (const g of wallRes.geos) assert.equal(isResourceDisposed(g), true, 'Geometry wallA harus ter-dispose')
  for (const m of wallRes.mats) assert.equal(isResourceDisposed(m), true, 'Material wallA harus ter-dispose')

  // Resource ceilingB di group2 harus tetap utuh & texture plaster masih aktif
  const ceilRes2 = countUniqueResources(ceilGroup2)
  for (const g of ceilRes2.geos) assert.equal(isResourceDisposed(g), false, 'Geometry ceilingB harus tetap hidup')
  for (const m of ceilRes2.mats) assert.equal(isResourceDisposed(m), false, 'Material ceilingB harus tetap hidup')
  assert.equal(getPbrCacheStats().activeCount, 1, 'Hanya PBR texture plaster milik ceilingB yang tetap aktif')
  assert.equal(getPbrCacheStats().size, 1, 'PBR texture brick milik wallA yang dihapus harus sudah di-evict')

  disposeObject3D(group2)
  evictUnusedPbrTextures(0)
})

// =========================================================================
// D. MODEL 3D (GLB/GLTF CACHED PROTOTYPE)
// =========================================================================
test('D. Model 3D', 'Model dari gltfCache tetap utuh setelah rebuild berulang dan hanya di-dispose saat cleanup scene', () => {
  resetState()
  const gltfCache = new Map()

  // Simulasikan model GLB yang dimuat ke gltfCache
  const cachedGeo = new THREE.BoxGeometry(1.5, 2.0, 0.8)
  const cachedTex = new THREE.DataTexture(new Uint8Array([255, 200, 180, 255]), 1, 1)
  const cachedMat = new THREE.MeshStandardMaterial({ map: cachedTex, roughness: 0.5 })
  const proto = new THREE.Group()
  proto.add(new THREE.Mesh(cachedGeo, cachedMat))

  markAsCachedModel(proto)
  gltfCache.set('library/wedding_arch.glb|1.5|2|0.8', proto)

  assert.equal(isCachedResource(cachedGeo), true)
  assert.equal(isCachedResource(cachedMat), true)
  assert.equal(isCachedResource(cachedTex), true)

  // Rebuild 5x menggunakan clone dari gltfCache + 1 tembok prosedural
  let dynamicGroup = null
  for (let i = 0; i < 5; i++) {
    const nextGroup = new THREE.Group()
    nextGroup.add(proto.clone(true))
    nextGroup.add(
      buildWallGroup(
        {
          id: 99,
          element_type: 'wall',
          geometry_data: { startX: 0, startZ: 0, endX: 3, endZ: 0, height: 3, thickness: 0.15 },
          material_data: { color: '#F3EFEA', texturePreset: 'none' },
          is_visible: true,
        },
        []
      )
    )
    const prev = dynamicGroup
    dynamicGroup = nextGroup
    if (prev) {
      const disp = disposeObject3D(prev)
      assert.ok(disp.skippedCached >= 2, 'Geometry & material model cache wajib di-skip saat rebuild')
      assert.ok(disp.geometriesDisposed > 0, 'Geometry prosedural tembok tetap harus di-dispose')
    }
  }

  // Pastikan prototipe & resource shared model 3D BELUM di-dispose dan masih bisa dipakai
  assert.equal(isResourceDisposed(cachedGeo), false, 'Cached GLB geometry tidak boleh rusak saat rebuild')
  assert.equal(isResourceDisposed(cachedMat), false, 'Cached GLB material tidak boleh rusak saat rebuild')
  assert.equal(isResourceDisposed(cachedTex), false, 'Cached GLB texture tidak boleh rusak saat rebuild')

  // Cleanup total (unmount scene)
  disposeObject3D(dynamicGroup)
  const cacheDisp = disposeGltfCache(gltfCache)
  assert.equal(gltfCache.size, 0, 'gltfCache harus kosong setelah unmount')
  assert.equal(cacheDisp.geometriesDisposed, 1, 'Cached GLB geometry harus di-dispose saat unmount')
  assert.equal(cacheDisp.materialsDisposed, 1, 'Cached GLB material harus di-dispose saat unmount')
  assert.equal(cacheDisp.texturesDisposed, 1, 'Cached GLB texture harus di-dispose saat unmount')
  assert.equal(isResourceDisposed(cachedGeo), true)
  assert.equal(isResourceDisposed(cachedMat), true)
  assert.equal(isResourceDisposed(cachedTex), true)
})

// =========================================================================
// E. SESI EDITING PANJANG (TAMBAH/UBAH TEMBOK, MATERIAL, DEKORASI, HAPUS, UNDO/REDO)
// =========================================================================
test('E. Sesi Editing Panjang', 'Operasi berulang (tembok, dimensi, warna/tekstur, dekorasi, hapus, undo/redo) menjaga resource tetap stabil', () => {
  resetState()
  setPbrCacheLimit(8)
  const scene = new THREE.Scene()
  let dynamicGroup = null
  const history = []
  let state = {
    walls: [],
    primitives: [],
  }

  const rebuild = () => {
    const nextGroup = new THREE.Group()
    for (const w of state.walls) nextGroup.add(buildWallGroup(w, []))
    for (const p of state.primitives) nextGroup.add(buildPrimitiveGroup(p))
    const prev = dynamicGroup
    scene.add(nextGroup)
    dynamicGroup = nextGroup
    if (prev) {
      scene.remove(prev)
      disposeObject3D(prev)
    }
    evictUnusedPbrTextures()
  }

  const presets = ['plaster', 'marble', 'wood', 'brick', 'carpet']
  const colors = ['#F3EFEA', '#EDE4D8', '#D8CFC4', '#FAF8F5', '#E9D8C8', '#CFC3B4']

  // 25 langkah editing: tambah tembok, ubah tinggi/ketebalan, ganti warna/preset, tambah dekorasi, hapus, undo/redo
  for (let step = 0; step < 25; step++) {
    history.push(JSON.parse(JSON.stringify(state)))
    if (step % 5 === 0) {
      state.walls.push({
        id: 200 + step,
        element_type: 'wall',
        geometry_data: { startX: -5 + (step % 4), startZ: -3, endX: 3, endZ: -3 + (step % 3), height: 3, thickness: 0.15 },
        material_data: { color: colors[step % colors.length], texturePreset: presets[step % presets.length], textureScale: 1, textureRotation: 0 },
        is_visible: true,
      })
    } else if (step % 5 === 1 && state.walls.length > 0) {
      state.walls[0].geometry_data.height = 2.5 + (step % 3) * 0.5
      state.walls[0].geometry_data.thickness = 0.15 + (step % 2) * 0.05
    } else if (step % 5 === 2 && state.walls.length > 0) {
      state.walls[0].material_data.color = colors[step % colors.length]
      state.walls[0].material_data.texturePreset = presets[step % presets.length]
      state.walls[0].material_data.textureRotation = (step * 45) % 360
    } else if (step % 5 === 3) {
      state.primitives.push({
        id: 300 + step,
        element_type: 'primitive',
        geometry_data: { shape: 'box', width: 1.5, height: 0.8, depth: 1.2 },
        position_data: { x: (step % 4) - 1.5, y: 0, z: 0 },
        material_data: { color: colors[step % colors.length], texturePreset: presets[step % presets.length] },
        is_visible: true,
      })
    } else if (step % 5 === 4) {
      // Hapus objek lalu simulasi Undo -> Redo
      if (state.primitives.length > 1) state.primitives.pop()
      rebuild()
      const redoSnapshot = JSON.parse(JSON.stringify(state))
      state = history.pop() // Undo
      rebuild()
      state = redoSnapshot // Redo
    }
    rebuild()

    const s = getPbrCacheStats()
    assert.ok(s.size <= 8 + s.activeCount, `Step ${step}: PBR cache (${s.size}) harus tetap terkendali`)
  }

  const finalStats = getPbrCacheStats()
  assert.ok(finalStats.totalTexturesDisposed > 0, 'Harus ada texture tak terpakai yang di-dispose selama sesi panjang')
  assert.ok(finalStats.size <= Math.max(8, finalStats.activeCount), 'Ukuran PBR cache akhir harus stabil dalam batas')

  // Cleanup akhir
  if (dynamicGroup) {
    scene.remove(dynamicGroup)
    disposeObject3D(dynamicGroup)
  }
  evictUnusedPbrTextures(0)
  assert.equal(getPbrCacheStats().size, 0, 'Setelah sesi panjang ditutup, seluruh PBR cache harus kosong')
})

const failed = results.filter((r) => !r.pass)
console.log(`\n========================================`)
console.log(`HASIL PENGUJIAN F-01: ${results.length - failed.length} PASS, ${failed.length} FAIL dari ${results.length} Skenario`)
console.log(`========================================`)
if (failed.length > 0) process.exit(1)
