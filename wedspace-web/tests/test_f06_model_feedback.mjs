import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  isSupportedModelFormat,
  sanitizeModelUrl,
  resolveItemModelSource,
  classifyModelLoadError,
  createModelLoadTracker,
} from '../src/utils/workspace3d/ModelLoadFeedback.js'
import {
  markAsCachedModel,
  disposeObject3D,
  isResourceDisposed,
} from '../src/utils/workspace3d/ResourceManager.js'

const results = []
async function test(name, fn) {
  try {
    await fn()
    results.push({ name, pass: true })
    console.log(`[PASS] ${name}`)
  } catch (err) {
    results.push({ name, pass: false, err })
    console.error(`[FAIL] ${name} -> ${err.message}`)
  }
}

function makeMockMeshGroup(name = 'mock') {
  const g = new THREE.Group()
  g.name = name
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff })
  )
  g.add(mesh)
  return g
}

// Harness simulasi alur rebuildDynamicObjects pada Visualisasi3DView.vue
async function simulateRebuild(items, mockLoaderFn) {
  const tracker = createModelLoadTracker()
  const nextGroup = new THREE.Group()
  const builtById = new Map()

  for (const item of items) {
    const dek = item.Decoration || {}
    const sourceInfo = resolveItemModelSource(dek, 'http://localhost:3000', 'secret-jwt-token')
    let assetGroup = null
    let itemModelStatus = 'procedural'

    if (sourceInfo.kind === 'library' || sourceInfo.kind === 'upload') {
      tracker.markLoading(item.id, sourceInfo)
      try {
        if (!isSupportedModelFormat(sourceInfo.url)) {
          const err = new Error('Format file model 3D tidak didukung')
          err.code = 'UNSUPPORTED_FORMAT'
          throw err
        }
        assetGroup = await mockLoaderFn(sourceInfo.url, item)
        tracker.markLoaded(item.id, sourceInfo)
        itemModelStatus = 'loaded'
      } catch (err) {
        const classified = classifyModelLoadError(err, {
          source: sourceInfo.kind,
          url: sourceInfo.url,
          assetName: sourceInfo.assetName,
        })
        tracker.markFailed(item.id, sourceInfo, classified)
        itemModelStatus = 'fallback_error'
      }
    } else {
      tracker.markProcedural(item.id, sourceInfo)
    }

    if (!assetGroup) {
      assetGroup = makeMockMeshGroup(`procedural_${item.id}`)
    }

    assetGroup.position.set(item.posisi_x / 100, 0, item.posisi_y / 100)
    assetGroup.rotation.set(0, -(item.rotasi || 0) * (Math.PI / 180), 0)
    assetGroup.scale.set(1, 1, 1)
    assetGroup.userData = { kind: 'item', itemId: item.id, modelStatus: itemModelStatus }
    nextGroup.add(assetGroup)
    builtById.set(item.id, assetGroup)
  }

  return { nextGroup, builtById, summary: tracker.finalize() }
}

await test('F06-01: Model GLB dan GLTF berhasil dimuat tanpa notifikasi error', async () => {
  const items = [
    {
      id: 1, posisi_x: 100, posisi_y: 100, rotasi: 0,
      Decoration: { id: 10, nama_dekorasi: 'Pelaminan GLB', model_3d_source: 'library', Model3DLibrary: { id: 1, file_path: '/models/pelaminan.glb' } },
    },
    {
      id: 2, posisi_x: 200, posisi_y: 100, rotasi: 90,
      Decoration: { id: 11, nama_dekorasi: 'Arch GLTF', model_3d_source: 'upload', model_3d: '/uploads/arch.gltf' },
    },
  ]

  const { builtById, summary } = await simulateRebuild(items, async (url) => makeMockMeshGroup(url))
  assert.equal(summary.hasFailures, false)
  assert.equal(summary.failedAssets.length, 0)
  assert.equal(summary.bannerMessage, '')
  assert.equal(summary.statuses[1].status, 'loaded')
  assert.equal(summary.statuses[2].status, 'loaded')
  assert.equal(builtById.get(1).userData.modelStatus, 'loaded')
})

await test('F06-02: Procedural placeholder yang disengaja tidak dianggap error', async () => {
  const items = [
    {
      id: 3, posisi_x: 50, posisi_y: 50, rotasi: 0,
      Decoration: { id: 12, nama_dekorasi: 'Meja Prosedural', model_3d_source: 'procedural', model_3d: null },
    },
  ]

  const { builtById, summary } = await simulateRebuild(items, async () => {
    throw new Error('Tidak boleh memanggil loader untuk procedural')
  })
  assert.equal(summary.hasFailures, false)
  assert.equal(summary.statuses[3].status, 'procedural')
  assert.equal(builtById.get(3).userData.modelStatus, 'procedural')
})

await test('F06-03: Klasifikasi error 404 (library & upload), rusak, format tidak didukung, dan jaringan', async () => {
  const items = [
    {
      id: 10, posisi_x: 100, posisi_y: 100, rotasi: 15,
      Decoration: { id: 20, nama_dekorasi: 'Lampu Library', model_3d_source: 'library', Model3DLibrary: { id: 2, file_path: '/models/missing.glb' } },
    },
    {
      id: 11, posisi_x: 200, posisi_y: 100, rotasi: 30,
      Decoration: { id: 21, nama_dekorasi: 'Sofa Upload', model_3d_source: 'upload', model_3d: '/uploads/missing-sofa.glb' },
    },
    {
      id: 12, posisi_x: 300, posisi_y: 100, rotasi: 45,
      Decoration: { id: 22, nama_dekorasi: 'Vas Rusak', model_3d_source: 'upload', model_3d: '/uploads/corrupt.glb' },
    },
    {
      id: 13, posisi_x: 400, posisi_y: 100, rotasi: 60,
      Decoration: { id: 23, nama_dekorasi: 'Patung FBX', model_3d_source: 'upload', model_3d: '/uploads/statue.fbx' },
    },
    {
      id: 14, posisi_x: 500, posisi_y: 100, rotasi: 90,
      Decoration: { id: 24, nama_dekorasi: 'Meja Offline', model_3d_source: 'library', Model3DLibrary: { id: 3, file_path: '/models/netfail.glb' } },
    },
  ]

  const { builtById, summary } = await simulateRebuild(items, async (url) => {
    if (url.includes('missing')) {
      const err = new Error('404 Not Found')
      err.status = 404
      throw err
    }
    if (url.includes('corrupt')) throw new Error('Unexpected token in JSON / Invalid GLTF magic')
    if (url.includes('netfail')) throw new TypeError('Failed to fetch')
    return makeMockMeshGroup('ok')
  })

  assert.equal(summary.hasFailures, true)
  assert.equal(summary.failedAssets.length, 5)
  assert.equal(summary.statuses[10].reasonCode, 'not_found')
  assert.equal(summary.statuses[11].reasonCode, 'not_found')
  assert.equal(summary.statuses[12].reasonCode, 'parse_error')
  assert.equal(summary.statuses[13].reasonCode, 'unsupported_format')
  assert.equal(summary.statuses[14].reasonCode, 'network_error')

  // Token rahasia tidak boleh bocor ke userMessage maupun cleanUrl
  for (const f of summary.failedAssets) {
    assert.ok(!f.userMessage.includes('secret-jwt-token'))
  }
  assert.equal(sanitizeModelUrl('http://localhost:3000/uploads/a.glb?token=secret'), 'http://localhost:3000/uploads/a.glb')

  // Seluruh item gagal tetap mendapatkan fallback & transformasi utuh
  for (const item of items) {
    const grp = builtById.get(item.id)
    assert.ok(grp, `Fallback harus dibuat untuk item ${item.id}`)
    assert.equal(grp.userData.modelStatus, 'fallback_error')
    assert.equal(grp.position.x, item.posisi_x / 100)
    assert.equal(grp.userData.itemId, item.id)
  }
})

await test('F06-04: Deduplikasi notifikasi untuk kegagalan aset yang sama + isolasi model yang sukses', async () => {
  const brokenDek = {
    id: 30,
    nama_dekorasi: 'Kursi Tiffany',
    model_3d_source: 'library',
    Model3DLibrary: { id: 9, file_path: '/models/kursi-broken.glb' },
  }
  const okDek = {
    id: 31,
    nama_dekorasi: 'Panggung Utama',
    model_3d_source: 'library',
    Model3DLibrary: { id: 10, file_path: '/models/panggung-ok.glb' },
  }

  const items = [
    { id: 101, posisi_x: 100, posisi_y: 100, rotasi: 0, Decoration: brokenDek },
    { id: 102, posisi_x: 200, posisi_y: 100, rotasi: 0, Decoration: brokenDek },
    { id: 103, posisi_x: 300, posisi_y: 100, rotasi: 0, Decoration: brokenDek },
    { id: 104, posisi_x: 400, posisi_y: 200, rotasi: 0, Decoration: okDek },
  ]

  const { summary } = await simulateRebuild(items, async (url) => {
    if (url.includes('broken')) throw new Error('404 Not Found')
    return makeMockMeshGroup('panggung')
  })

  // 3 kursi gagal dengan aset sama -> cukup 1 entri terdeduplikasi
  assert.equal(summary.failedAssets.length, 1)
  assert.equal(summary.failedAssets[0].count, 3)
  assert.deepEqual(summary.failedAssets[0].itemIds, [101, 102, 103])
  assert.ok(summary.bannerMessage.includes('3 objek terdampak'))
  // Panggung tetap sukses dimuat!
  assert.equal(summary.statuses[104].status, 'loaded')
})

await test('F06-05: Status error terhapus ketika model berhasil dimuat pada rebuild berikutnya', async () => {
  const items = [
    {
      id: 201, posisi_x: 100, posisi_y: 100, rotasi: 0,
      Decoration: { id: 40, nama_dekorasi: 'Gazebo', model_3d_source: 'upload', model_3d: '/uploads/gazebo.glb' },
    },
  ]

  const first = await simulateRebuild(items, async () => {
    throw new Error('Failed to fetch')
  })
  assert.equal(first.summary.hasFailures, true)
  assert.equal(first.summary.statuses[201].status, 'fallback_error')

  const second = await simulateRebuild(items, async () => makeMockMeshGroup('gazebo'))
  assert.equal(second.summary.hasFailures, false)
  assert.equal(second.summary.failedAssets.length, 0)
  assert.equal(second.summary.bannerMessage, '')
  assert.equal(second.summary.statuses[201].status, 'loaded')
})

await test('F06-06: Integrasi ResourceManager Perbaikan 1 — fallback prosedural dibersihkan tanpa menyentuh cached model', async () => {
  const cachedProto = markAsCachedModel(makeMockMeshGroup('cached-ok'))
  const cachedGeo = cachedProto.children[0].geometry
  const cachedMat = cachedProto.children[0].material

  const items = [
    {
      id: 301, posisi_x: 100, posisi_y: 100, rotasi: 0,
      Decoration: { id: 50, nama_dekorasi: 'OK Cached', model_3d_source: 'library', Model3DLibrary: { id: 50, file_path: '/models/ok.glb' } },
    },
    {
      id: 302, posisi_x: 200, posisi_y: 100, rotasi: 0,
      Decoration: { id: 51, nama_dekorasi: 'Broken Fallback', model_3d_source: 'library', Model3DLibrary: { id: 51, file_path: '/models/broken.glb' } },
    },
  ]

  const { nextGroup, builtById } = await simulateRebuild(items, async (url) => {
    if (url.includes('broken')) throw new Error('404 Not Found')
    return cachedProto.clone(true)
  })

  const fallbackMesh = builtById.get(302).children[0]
  const disposeRes = disposeObject3D(nextGroup)

  assert.equal(isResourceDisposed(fallbackMesh.geometry), true, 'Geometri fallback harus di-dispose saat rebuild')
  assert.equal(isResourceDisposed(fallbackMesh.material), true, 'Material fallback harus di-dispose saat rebuild')
  assert.equal(isResourceDisposed(cachedGeo), false, 'Geometri cached model tidak boleh di-dispose saat rebuild')
  assert.equal(isResourceDisposed(cachedMat), false, 'Material cached model tidak boleh di-dispose saat rebuild')
  assert.ok(disposeRes.geometriesDisposed >= 1)
  assert.ok(disposeRes.skippedCached >= 2)
})

const failed = results.filter((r) => !r.pass)
console.log(`\nF-06 Summary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length > 0) process.exit(1)
