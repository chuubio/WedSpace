import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import {
  createCompatibleGLTFLoader,
  convertSpecularGlossinessFactors,
  inspectAndRepairGltfMaterials,
  FALLBACK_NEUTRAL_COLOR_HEX,
} from '../src/utils/workspace3d/GltfCompatibility.js'
import { normalizeLoadedModel } from '../src/utils/workspace3d/ModelNormalize.js'
import { markAsCachedModel, disposeObject3D, isCachedResource } from '../src/utils/workspace3d/ResourceManager.js'
import { resolveItemModelSource, classifyModelLoadError } from '../src/utils/workspace3d/ModelLoadFeedback.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..')

let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    console.log(`[PASS] ${name}`)
    passed += 1
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err)
    failed += 1
  }
}

/**
 * Builds a minimal valid glTF 2.0 binary (.glb) buffer in memory with two
 * indexed triangle meshes and custom material definitions.
 */
function buildSyntheticGlb({ materials, extensionsUsed = [], extensionsRequired = [] }) {
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
  ])
  const normals = new Float32Array([
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
  ])
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    0, 1,
  ])
  const indices = new Uint16Array([0, 1, 2])

  const posBytes = Buffer.from(positions.buffer)
  const normBytes = Buffer.from(normals.buffer)
  const uvBytes = Buffer.from(uvs.buffer)
  const idxBytes = Buffer.from(indices.buffer)
  // Pad bin to 4-byte alignment
  const binRaw = Buffer.concat([posBytes, normBytes, uvBytes, idxBytes])
  const binPad = (4 - (binRaw.length % 4)) % 4
  const binChunk = Buffer.concat([binRaw, Buffer.alloc(binPad)])

  const gltf = {
    asset: { version: '2.0', generator: 'WedSpace-Test' },
    scene: 0,
    scenes: [{ nodes: materials.map((_, i) => i) }],
    nodes: materials.map((_, i) => ({ mesh: i, name: `Mesh_${i}` })),
    meshes: materials.map((_, i) => ({
      primitives: [
        {
          attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
          indices: 3,
          material: i,
        },
      ],
    })),
    buffers: [{ byteLength: binChunk.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
      { buffer: 0, byteOffset: posBytes.length, byteLength: normBytes.length, target: 34962 },
      { buffer: 0, byteOffset: posBytes.length + normBytes.length, byteLength: uvBytes.length, target: 34962 },
      { buffer: 0, byteOffset: posBytes.length + normBytes.length + uvBytes.length, byteLength: idxBytes.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    materials,
  }
  if (extensionsUsed.length > 0) gltf.extensionsUsed = extensionsUsed
  if (extensionsRequired.length > 0) gltf.extensionsRequired = extensionsRequired

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8')
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4
  const jsonChunk = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)])

  const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0) // 'glTF'
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(totalLen, 8)

  const jsonHdr = Buffer.alloc(8)
  jsonHdr.writeUInt32LE(jsonChunk.length, 0)
  jsonHdr.writeUInt32LE(0x4e4f534a, 4) // 'JSON'

  const binHdr = Buffer.alloc(8)
  binHdr.writeUInt32LE(binChunk.length, 0)
  binHdr.writeUInt32LE(0x004e4942, 4) // 'BIN\0'

  const glb = Buffer.concat([header, jsonHdr, jsonChunk, binHdr, binChunk])
  return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength)
}

function toArrayBuffer(nodeBuf) {
  return nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength)
}

await test('Test A1: convertSpecularGlossinessFactors handles matte wood/metal and shiny metallic specular accurately', () => {
  const metal = convertSpecularGlossinessFactors([0.522522, 0.522522, 0.522522, 1], [0, 0, 0], 0.096348)
  assert.equal(metal.metalness, 0)
  assert.equal(metal.specularIntensity, 0)
  assert.ok(Math.abs(metal.baseColor[0] - 0.522522) < 1e-4)
  assert.ok(Math.abs(metal.roughness - (1 - 0.096348)) < 1e-4)

  const gold = convertSpecularGlossinessFactors([0, 0, 0, 1], [0.95, 0.72, 0.3], 0.85)
  assert.ok(gold.metalness > 0.9, `expected high metalness for gold specular, got ${gold.metalness}`)
  assert.ok(gold.baseColor[0] > 0.85 && gold.baseColor[2] < 0.4)
  assert.ok(Math.abs(gold.roughness - 0.15) < 1e-4)
})

await test('Test A2: GLTFLoader with KHR_materials_pbrSpecularGlossiness plugin preserves multi-material colors without silent white', async () => {
  const glbBuf = buildSyntheticGlb({
    extensionsUsed: ['KHR_materials_pbrSpecularGlossiness'],
    extensionsRequired: ['KHR_materials_pbrSpecularGlossiness'],
    materials: [
      {
        name: 'Wood',
        doubleSided: true,
        extensions: {
          KHR_materials_pbrSpecularGlossiness: {
            diffuseFactor: [0.42, 0.24, 0.11, 1],
            specularFactor: [0, 0, 0],
            glossinessFactor: 0.18,
          },
        },
      },
      {
        name: 'Metal',
        doubleSided: true,
        extensions: {
          KHR_materials_pbrSpecularGlossiness: {
            diffuseFactor: [0.522522, 0.522522, 0.522522, 1],
            specularFactor: [0, 0, 0],
            glossinessFactor: 0.1,
          },
        },
      },
    ],
  })

  const loader = createCompatibleGLTFLoader()
  const gltf = await loader.parseAsync(glbBuf, '')
  const mats = []
  gltf.scene.traverse((n) => {
    if (n.isMesh) mats.push(n.material)
  })
  assert.equal(mats.length, 2)
  assert.equal(mats[0].name, 'Wood')
  assert.equal(mats[1].name, 'Metal')
  assert.ok(mats[0].color.r < 0.5 && mats[0].color.b < 0.2, 'Wood must retain brown diffuse color')
  assert.ok(mats[1].color.r > 0.45 && mats[1].color.r < 0.6, 'Metal must retain grey diffuse color (not white 1.0)')
  assert.equal(mats[0].side, THREE.DoubleSide)
})

await test('Test B: Standard Metallic-Roughness GLB (and library kurs_tiffany.glb) loads without regression', async () => {
  const libraryPath = path.join(repoRoot, 'wedspace-api/uploads/library/kursi_tiffany.glb')
  assert.ok(fs.existsSync(libraryPath), 'library kursi_tiffany.glb must exist')
  const buf = toArrayBuffer(fs.readFileSync(libraryPath))

  const loader = createCompatibleGLTFLoader()
  const gltf = await loader.parseAsync(buf, '')
  const mats = []
  gltf.scene.traverse((n) => {
    if (n.isMesh) mats.push(n.material)
  })
  assert.ok(mats.length > 0)
  assert.equal(gltf.userData?.materialWarnings || undefined, undefined)

  // Also test explicit white PBR material stays white (must not be darkened as a false-positive fallback)
  const whitePbrGlb = buildSyntheticGlb({
    materials: [
      {
        name: 'WhiteChair',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.02,
          roughnessFactor: 0.5,
        },
      },
    ],
  })
  const whiteGltf = await loader.parseAsync(whitePbrGlb, '')
  let whiteMat = null
  whiteGltf.scene.traverse((n) => {
    if (n.isMesh) whiteMat = n.material
  })
  assert.ok(whiteMat.color.r > 0.99 && whiteMat.color.g > 0.99 && whiteMat.color.b > 0.99)
  assert.equal(whiteGltf.userData?.materialWarnings || undefined, undefined)
})

await test('Test C & D: Admin public upload & WO private signed upload use the same model resolution & compatible pipeline', () => {
  const adminSrc = resolveItemModelSource(
    {
      id: 901,
      nama_dekorasi: 'Meja Piknik Komunitas',
      created_by_user_id: null,
      visibility: 'public',
      model_3d_source: 'upload',
      model_3d: '/uploads/model/1796838219807-301556646.glb',
    },
    'http://localhost:3000'
  )
  assert.equal(adminSrc.kind, 'upload')
  assert.equal(adminSrc.url, 'http://localhost:3000/uploads/model/1796838219807-301556646.glb')

  const woPrivateSrc = resolveItemModelSource(
    {
      id: 902,
      nama_dekorasi: 'Meja Piknik Privat WO',
      created_by_user_id: 7,
      visibility: 'private',
      model_3d_source: 'upload',
      model_3d: '/uploads/model/1796838219807-301556646.glb',
      model_3d_signed_url: '/uploads/model/1796838219807-301556646.glb?mt=signed_token',
    },
    'http://localhost:3000'
  )
  assert.equal(woPrivateSrc.kind, 'upload')
  assert.equal(woPrivateSrc.url, 'http://localhost:3000/uploads/model/1796838219807-301556646.glb?mt=signed_token')
  assert.equal(woPrivateSrc.cleanUrl, 'http://localhost:3000/uploads/model/1796838219807-301556646.glb')
})

await test('Test E: Normalization, cloning, and ResourceManager cache/disposal track specular maps safely', () => {
  const group = new THREE.Group()
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x8b5a2b,
    roughness: 0.7,
    specularColorMap: new THREE.Texture(),
    specularIntensityMap: new THREE.Texture(),
  })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1), mat)
  group.add(mesh)

  const cached = markAsCachedModel(normalizeLoadedModel(group, 2.0, 1.0, 1.0))
  assert.equal(isCachedResource(mat.specularColorMap), true)
  assert.equal(isCachedResource(mat.specularIntensityMap), true)

  const instance = cached.clone(true)
  // Disposing non-cached wrapper instance must skip cached material & specular maps
  const summary = disposeObject3D(instance)
  assert.ok(summary.skippedCached >= 2)

  // Full unmount disposal cleans up cached prototype & specular maps
  const fullSummary = disposeObject3D(cached, { allowCached: true })
  assert.equal(fullSummary.materialsDisposed, 1)
  assert.equal(fullSummary.texturesDisposed, 2)
})

await test('Test F: Error handling prevents silent white materials on missing textures & unsupported extensions, and rejects invalid GLBs', async () => {
  const loader = createCompatibleGLTFLoader()

  // 1. Corrupt GLB buffer rejects cleanly & classifies as parse_error
  const corruptBuf = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer
  let caughtErr = null
  try {
    await loader.parseAsync(corruptBuf, '')
  } catch (err) {
    caughtErr = err
  }
  assert.ok(caughtErr, 'Corrupt GLB must reject')
  const classified = classifyModelLoadError(caughtErr, { source: 'upload', url: 'http://localhost/bad.glb', assetName: 'Bad' })
  assert.equal(classified.reasonCode, 'parse_error')

  // 2. Missing expected color texture triggers controlled fallback instead of silent pure white
  const sceneMissingTex = new THREE.Group()
  const whiteMatNoTex = new THREE.MeshStandardMaterial({ name: 'WoodBrokenTex', color: 0xffffff })
  const mesh1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), whiteMatNoTex)
  sceneMissingTex.add(mesh1)
  const mockAssoc = new Map([[whiteMatNoTex, { materials: 0 }]])
  const mockParser = {
    json: {
      materials: [
        {
          name: 'WoodBrokenTex',
          extensions: {
            KHR_materials_pbrSpecularGlossiness: {
              diffuseFactor: [1, 1, 1, 1],
              diffuseTexture: { index: 0 },
            },
          },
        },
      ],
    },
    associations: mockAssoc,
  }
  const warn1 = inspectAndRepairGltfMaterials({ scene: sceneMissingTex, scenes: [sceneMissingTex] }, mockParser)
  assert.equal(warn1.length, 1)
  assert.equal(warn1[0].code, 'MISSING_COLOR_TEXTURE')
  assert.equal(whiteMatNoTex.color.getHex(), FALLBACK_NEUTRAL_COLOR_HEX)

  // 3. Unsupported extension without pbrMetallicRoughness triggers controlled fallback + warning
  const unsupportedGlb = buildSyntheticGlb({
    extensionsUsed: ['VENDOR_custom_mat'],
    materials: [
      {
        name: 'VendorMat',
        extensions: { VENDOR_custom_mat: { foo: 1 } },
      },
    ],
  })
  const parsedUnsupported = await loader.parseAsync(unsupportedGlb, '')
  let vendorMat = null
  parsedUnsupported.scene.traverse((n) => {
    if (n.isMesh) vendorMat = n.material
  })
  assert.ok(vendorMat)
  assert.equal(vendorMat.color.getHex(), FALLBACK_NEUTRAL_COLOR_HEX)
  assert.ok(
    (parsedUnsupported.userData?.materialWarnings || []).some((w) => w.code === 'UNSUPPORTED_MATERIAL_EXTENSION')
  )
})

console.log(`\n========================================`)
console.log(`GLB MATERIAL COMPATIBILITY TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
