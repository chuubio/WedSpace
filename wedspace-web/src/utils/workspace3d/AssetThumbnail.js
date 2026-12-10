/**
 * Generator & Cache Thumbnail Aset Dekorasi (3D, Tampak Depan 2D, dan Tampak Atas 2D)
 * Fitur: Katalog Dekorasi, Workspace 2D (denah), dan Workspace 3D (panel aset).
 * Tanggung jawab utama:
 * - Merender pratinjau model GLB/GLTF atau geometri prosedural ke data URL secara offscreen.
 * - Menyimpan cache thumbnail agar rendering ulang cepat dan hemat memori WebGL.
 * Relasi modul: GltfCompatibility, ResourceManager, TopDownCameraSpec, proceduralAssets.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { createCompatibleGLTFLoader } from './GltfCompatibility.js'
import { disposeObject3D } from './ResourceManager.js'
import { generateProceduralAsset } from '../proceduralAssets.js'
import { API_BASE } from '../../config/api.js'
import { computeTopDownCameraSpec, isFlatFloorDecoration } from './TopDownCameraSpec.js'

export { computeTopDownCameraSpec, isFlatFloorDecoration }

const THUMB_3D_W = 320
const THUMB_3D_H = 240

const thumbCache = new Map()
const glb3DThumbCache = new Map()
const glb3DInFlight = new Map()
const front2DCache = new Map()
const front2DInFlight = new Map()
const topDown2DCache = new Map()
const topDown2DInFlight = new Map()

let shared3DCtx = null
let shared2DRenderer = null
let sharedTopDownRenderer = null
let gltfLoader = null
let glbRenderQueue = Promise.resolve()

function getShared3DContext() {
  if (shared3DCtx) return shared3DCtx
  if (typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = THUMB_3D_W
    canvas.height = THUMB_3D_H
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    })
    renderer.setSize(THUMB_3D_W, THUMB_3D_H, false)
    renderer.setClearColor(0x000000, 0)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08
    renderer.outputColorSpace = THREE.SRGBColorSpace

    let envTexture = null
    let envRenderTarget = null
    try {
      const pmrem = new THREE.PMREMGenerator(renderer)
      const roomEnv = new RoomEnvironment()
      envRenderTarget = pmrem.fromScene(roomEnv, 0.04)
      envTexture = envRenderTarget.texture
      roomEnv.dispose()
      pmrem.dispose()
    } catch {
      envTexture = null
    }

    canvas.addEventListener('webglcontextlost', () => {
      shared3DCtx = null
    })

    shared3DCtx = { renderer, envTexture, envRenderTarget }
    return shared3DCtx
  } catch {
    return null
  }
}

function getShared2DRenderer() {
  if (shared2DRenderer) return shared2DRenderer
  if (typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 256
    shared2DRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
    shared2DRenderer.setSize(256, 256, false)
    shared2DRenderer.setClearColor(0x000000, 0)
    shared2DRenderer.toneMapping = THREE.ACESFilmicToneMapping
    shared2DRenderer.toneMappingExposure = 1.12
    shared2DRenderer.outputColorSpace = THREE.SRGBColorSpace
    canvas.addEventListener('webglcontextlost', () => {
      shared2DRenderer = null
    })
    return shared2DRenderer
  } catch {
    return null
  }
}

function getSharedTopDownRenderer(width = 256, height = 256) {
  if (typeof document === 'undefined') return null
  try {
    if (!sharedTopDownRenderer) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      sharedTopDownRenderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      })
      sharedTopDownRenderer.setClearColor(0x000000, 0)
      sharedTopDownRenderer.toneMapping = THREE.ACESFilmicToneMapping
      sharedTopDownRenderer.toneMappingExposure = 1.14
      sharedTopDownRenderer.outputColorSpace = THREE.SRGBColorSpace
      canvas.addEventListener('webglcontextlost', () => {
        sharedTopDownRenderer = null
      })
    }
    sharedTopDownRenderer.setSize(width, height, false)
    return sharedTopDownRenderer
  } catch {
    return null
  }
}

function stripQueryParams(url) {
  return String(url || '').split('?')[0]
}

export function resolveGlbUrl(dekorasi) {
  if (!dekorasi) return ''
  let raw = ''
  if (dekorasi.model_3d_source === 'library' && (dekorasi.Model3DLibrary?.file_path || dekorasi.model_3d)) {
    raw = String(dekorasi.Model3DLibrary?.file_path || dekorasi.model_3d)
  } else if (dekorasi.model_3d_source === 'upload' && dekorasi.model_3d) {
    raw =
      dekorasi.visibility === 'private' && dekorasi.model_3d_signed_url
        ? String(dekorasi.model_3d_signed_url)
        : String(dekorasi.model_3d)
  } else {
    raw =
      dekorasi.Model3DLibrary?.file_path ||
      (dekorasi.visibility === 'private' && dekorasi.model_3d_signed_url
        ? String(dekorasi.model_3d_signed_url)
        : dekorasi.model_3d) ||
      ''
  }

  const clean = stripQueryParams(raw).trim()
  if (!clean || !/\.(glb|gltf)$/i.test(clean)) return ''
  return raw.startsWith('http') ? raw : `${API_BASE}${raw}`
}

export function buildAssetThumbnailCacheKey(prefix, dekorasi, glbUrl = '') {
  const cleanUrl = stripQueryParams(glbUrl || resolveGlbUrl(dekorasi))
  const ver = dekorasi?.updated_at || dekorasi?.updatedAt || ''
  return `${prefix}:${cleanUrl}|v=${ver}`
}

function hasVisibleRenderedPixels(renderer, width, height) {
  try {
    const gl = renderer.getContext()
    if (!gl) return true
    const buf = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    // Sample every 16th pixel for fast non-blank check
    for (let i = 3; i < buf.length; i += 64) {
      if (buf[i] > 10) return true
    }
    return false
  } catch {
    return true
  }
}

/**
 * Centers an Object3D in its native proportions (no stretching) and renders
 * a well-lit three-quarter perspective thumbnail with automatic bounding-box framing.
 */
function renderObject3DThumb(object3D) {
  const ctx = getShared3DContext()
  if (!ctx || !object3D) return ''

  object3D.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(object3D)
  if (box.isEmpty()) return ''

  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  if (size.x < 1e-6 && size.y < 1e-6 && size.z < 1e-6) return ''

  // Center object at origin preserving original proportions
  const holder = new THREE.Group()
  object3D.position.x -= center.x
  object3D.position.y -= center.y
  object3D.position.z -= center.z
  holder.add(object3D)
  holder.updateMatrixWorld(true)

  const centeredBox = new THREE.Box3().setFromObject(holder)
  const sphere = new THREE.Sphere()
  centeredBox.getBoundingSphere(sphere)
  const radius = Math.max(sphere.radius, 0.05)

  const scene = new THREE.Scene()
  scene.background = null
  if (ctx.envTexture) scene.environment = ctx.envTexture

  scene.add(new THREE.AmbientLight(0xfffaf3, 0.78))
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cfc6, 0.45))

  const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.25)
  keyLight.position.set(radius * 2.5, radius * 3.8, radius * 3.0)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight(0xeef2f7, 0.5)
  fillLight.position.set(-radius * 2.5, radius * 1.8, -radius * 2.2)
  scene.add(fillLight)

  scene.add(holder)

  const fovDeg = 34
  const aspect = THUMB_3D_W / THUMB_3D_H
  const fovRad = (fovDeg * Math.PI) / 180
  const halfFovV = fovRad / 2
  const halfFovH = Math.atan(Math.tan(halfFovV) * aspect)
  const limitingHalfFov = Math.min(halfFovV, halfFovH)

  const dist = (radius / Math.sin(limitingHalfFov)) * 1.06
  const viewDir = new THREE.Vector3(0.62, 0.42, 0.78).normalize()
  const near = Math.max(0.01, dist - radius * 3)
  const far = dist + radius * 4 + 10

  const camera = new THREE.PerspectiveCamera(fovDeg, aspect, near, far)
  camera.position.copy(viewDir.multiplyScalar(dist))
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()

  ctx.renderer.setClearColor(0x000000, 0)
  ctx.renderer.clear()
  ctx.renderer.render(scene, camera)

  if (!hasVisibleRenderedPixels(ctx.renderer, THUMB_3D_W, THUMB_3D_H)) {
    return ''
  }
  return ctx.renderer.domElement.toDataURL('image/png')
}

function normalizeModelForTopDown(root, dekorasi) {
  const targetW = Math.max(0.1, Number(dekorasi?.panjang || 100) / 100)
  const targetH = Math.max(0.02, Number(dekorasi?.tinggi || 100) / 100)
  const targetD = Math.max(0.1, Number(dekorasi?.lebar || 100) / 100)

  const box = new THREE.Box3().setFromObject(root)
  if (box.isEmpty()) return root

  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  const wrapper = new THREE.Group()
  root.position.set(-center.x, -box.min.y, -center.z)
  wrapper.add(root)
  wrapper.scale.set(
    size.x > 0.0001 ? targetW / size.x : 1,
    size.y > 0.0001 ? targetH / size.y : 1,
    size.z > 0.0001 ? targetD / size.z : 1
  )
  return wrapper
}

function renderObjectTopDown2D(object3D) {
  const box = new THREE.Box3().setFromObject(object3D)
  if (box.isEmpty()) return ''

  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  const spec = computeTopDownCameraSpec(size, center)
  const renderer = getSharedTopDownRenderer(spec.canvasW, spec.canvasH)
  if (!renderer) return ''

  const scene = new THREE.Scene()
  scene.background = null

  scene.add(new THREE.AmbientLight(0xffffff, 1.35))
  const topKeyLight = new THREE.DirectionalLight(0xfffaf2, 1.15)
  topKeyLight.position.set(2, 10, 3)
  scene.add(topKeyLight)
  const topFillLight = new THREE.DirectionalLight(0xeef2f7, 0.5)
  topFillLight.position.set(-2, 8, -3)
  scene.add(topFillLight)

  scene.add(object3D)

  const camera = new THREE.OrthographicCamera(
    spec.left,
    spec.right,
    spec.top,
    spec.bottom,
    spec.near,
    spec.far
  )
  camera.up.set(spec.up.x, spec.up.y, spec.up.z)
  camera.position.set(spec.position.x, spec.position.y, spec.position.z)
  camera.lookAt(spec.lookAt.x, spec.lookAt.y, spec.lookAt.z)
  camera.updateProjectionMatrix()

  renderer.setClearColor(0x000000, 0)
  renderer.clear()
  renderer.render(scene, camera)
  return renderer.domElement.toDataURL('image/png')
}

function renderObjectFront2D(object3D) {
  const renderer = getShared2DRenderer()
  if (!renderer) return ''

  const scene = new THREE.Scene()
  scene.background = null

  scene.add(new THREE.AmbientLight(0xffffff, 1.2))
  const frontLight = new THREE.DirectionalLight(0xfffaf2, 1.15)
  frontLight.position.set(1.5, 3, 6)
  scene.add(frontLight)
  const fillLight = new THREE.DirectionalLight(0xeef2f7, 0.5)
  fillLight.position.set(-2, 2, -4)
  scene.add(fillLight)

  scene.add(object3D)

  const box = new THREE.Box3().setFromObject(object3D)
  if (box.isEmpty()) return ''

  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  const pad = 1.14
  const span = Math.max(size.x, size.y, 0.25) * pad
  const half = span / 2
  const near = 0.05
  const far = Math.max(size.z * 6 + 20, 50)
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, near, far)
  camera.position.set(center.x, center.y, center.z + Math.max(size.z, 1) * 2 + 2)
  camera.lookAt(center.x, center.y, center.z)
  camera.updateProjectionMatrix()

  renderer.setClearColor(0x000000, 0)
  renderer.clear()
  renderer.render(scene, camera)
  return renderer.domElement.toDataURL('image/png')
}

/**
 * Apakah dekorasi memiliki file model 3D (.glb/.gltf) yang bisa dirender.
 */
export function hasGlbModel(dekorasi) {
  return Boolean(resolveGlbUrl(dekorasi))
}

/**
 * Apakah dekorasi memiliki metadata valid untuk membentuk geometri prosedural 3D.
 */
export function hasProceduralGeometry(dekorasi) {
  if (!dekorasi) return false
  const kat = String(dekorasi.kategori || '').trim()
  const p = Number(dekorasi.panjang || 0)
  const l = Number(dekorasi.lebar || 0)
  const t = Number(dekorasi.tinggi || 0)
  return Boolean(kat && p > 0 && l > 0 && t > 0)
}

/**
 * Ambil thumbnail 3D GLB dari cache secara sinkron bila sudah pernah dirender.
 */
export function getCachedAsset3DThumbnail(dekorasi) {
  const glbUrl = resolveGlbUrl(dekorasi)
  if (!glbUrl) return ''
  const cacheKey = buildAssetThumbnailCacheKey('glb3d', dekorasi, glbUrl)
  return glb3DThumbCache.get(cacheKey) || ''
}

/**
 * Memuat model .glb/.gltf asli melalui createCompatibleGLTFLoader(),
 * merender pratinjau perspektif 3/4 dengan pencahayaan studio & framing otomatis,
 * lalu membersihkan seluruh resource Three.js sementara.
 * Kegagalan TIDAK di-cache sehingga dapat dicoba ulang otomatis.
 */
export function loadAsset3DThumbnail(dekorasi) {
  const glbUrl = resolveGlbUrl(dekorasi)
  if (!glbUrl) return Promise.resolve('')

  const cacheKey = buildAssetThumbnailCacheKey('glb3d', dekorasi, glbUrl)
  if (glb3DThumbCache.has(cacheKey)) {
    return Promise.resolve(glb3DThumbCache.get(cacheKey))
  }
  if (glb3DInFlight.has(cacheKey)) {
    return glb3DInFlight.get(cacheKey)
  }

  if (!gltfLoader) gltfLoader = createCompatibleGLTFLoader()

  const promise = new Promise((resolve) => {
    glbRenderQueue = glbRenderQueue.then(async () => {
      let root = null
      try {
        const gltf = await gltfLoader.loadAsync(glbUrl)
        root = gltf.scene || gltf.scenes?.[0] || null
        if (!root) {
          resolve('')
          return
        }
        const dataUrl = renderObject3DThumb(root)
        if (dataUrl) {
          glb3DThumbCache.set(cacheKey, dataUrl)
        }
        resolve(dataUrl || '')
      } catch (err) {
        console.warn(`[WedSpace Thumbnail] Gagal merender pratinjau 3D "${dekorasi?.nama_dekorasi || stripQueryParams(glbUrl)}":`, err?.message || err)
        resolve('')
      } finally {
        if (root) disposeObject3D(root)
        glb3DInFlight.delete(cacheKey)
      }
    })
  })

  glb3DInFlight.set(cacheKey, promise)
  return promise
}

/**
 * Menghasilkan preview 2D menghadap lurus ke depan (ortografis, latar transparan)
 * khusus untuk Katalog 2D & Kanvas 2D.
 */
export function renderAsset2DFrontThumbnail(dekorasi) {
  if (!dekorasi) return ''
  const glbUrl = resolveGlbUrl(dekorasi)
  if (glbUrl) {
    const glbKey = buildAssetThumbnailCacheKey('front2d', dekorasi, glbUrl)
    if (front2DCache.has(glbKey)) return front2DCache.get(glbKey)
  }

  const kat = String(dekorasi.kategori || 'Aksesoris')
  const p = Number(dekorasi.panjang || 100)
  const l = Number(dekorasi.lebar || 100)
  const t = Number(dekorasi.tinggi || 100)
  const procKey = `proc:${kat.toLowerCase()}_${p}_${l}_${t}`

  if (front2DCache.has(procKey)) return front2DCache.get(procKey)

  try {
    const meshGroup = generateProceduralAsset(kat, p, l, t)
    const dataUrl = renderObjectFront2D(meshGroup)
    disposeObject3D(meshGroup)
    if (dataUrl) front2DCache.set(procKey, dataUrl)
    return dataUrl
  } catch {
    return ''
  }
}

/**
 * Memuat model .glb asli dan merendernya menghadap lurus ke depan (ortografis, transparan)
 * khusus untuk Workspace 2D.
 */
export function loadAsset2DFrontThumbnail(dekorasi) {
  const glbUrl = resolveGlbUrl(dekorasi)
  if (!glbUrl) return Promise.resolve('')

  const cacheKey = buildAssetThumbnailCacheKey('front2d', dekorasi, glbUrl)
  if (front2DCache.has(cacheKey)) {
    return Promise.resolve(front2DCache.get(cacheKey))
  }
  if (front2DInFlight.has(cacheKey)) {
    return front2DInFlight.get(cacheKey)
  }

  if (!gltfLoader) gltfLoader = createCompatibleGLTFLoader()

  const promise = new Promise((resolve) => {
    glbRenderQueue = glbRenderQueue.then(async () => {
      let root = null
      try {
        const gltf = await gltfLoader.loadAsync(glbUrl)
        root = gltf.scene || gltf.scenes?.[0] || null
        if (!root) {
          resolve('')
          return
        }
        const dataUrl = renderObjectFront2D(root)
        if (dataUrl) front2DCache.set(cacheKey, dataUrl)
        resolve(dataUrl || '')
      } catch {
        resolve('')
      } finally {
        if (root) disposeObject3D(root)
        front2DInFlight.delete(cacheKey)
      }
    })
  })

  front2DInFlight.set(cacheKey, promise)
  return promise
}

/**
 * Menghasilkan preview 2D tampak atas langsung (ortografis +Y -> center, latar transparan)
 * khusus untuk kanvas denah Workspace 2D.
 */
export function renderAsset2DTopDownThumbnail(dekorasi) {
  if (!dekorasi) return ''
  const p = Number(dekorasi.panjang || 100)
  const l = Number(dekorasi.lebar || 100)
  const t = Number(dekorasi.tinggi || 100)
  const glbUrl = resolveGlbUrl(dekorasi)
  if (glbUrl) {
    const glbKey = `${buildAssetThumbnailCacheKey('topdown', dekorasi, glbUrl)}|${p}_${l}_${t}`
    if (topDown2DCache.has(glbKey)) return topDown2DCache.get(glbKey)
  }

  const kat = String(dekorasi.kategori || 'Aksesoris')
  const procKey = `topdown:proc:${kat.toLowerCase()}_${p}_${l}_${t}`
  if (topDown2DCache.has(procKey)) return topDown2DCache.get(procKey)

  try {
    const meshGroup = generateProceduralAsset(kat, p, l, t)
    const dataUrl = renderObjectTopDown2D(meshGroup)
    disposeObject3D(meshGroup)
    if (dataUrl) topDown2DCache.set(procKey, dataUrl)
    return dataUrl
  } catch {
    return ''
  }
}

/**
 * Memuat model .glb/.gltf asli, menormalisasi dimensinya agar identik dengan Workspace 3D,
 * lalu merender tampak atas langsung (ortografis +Y -> center, transparan) untuk Workspace 2D.
 */
export function loadAsset2DTopDownThumbnail(dekorasi) {
  const glbUrl = resolveGlbUrl(dekorasi)
  if (!glbUrl) return Promise.resolve('')

  const p = Number(dekorasi?.panjang || 100)
  const l = Number(dekorasi?.lebar || 100)
  const t = Number(dekorasi?.tinggi || 100)
  const cacheKey = `${buildAssetThumbnailCacheKey('topdown', dekorasi, glbUrl)}|${p}_${l}_${t}`

  if (topDown2DCache.has(cacheKey)) {
    return Promise.resolve(topDown2DCache.get(cacheKey))
  }
  if (topDown2DInFlight.has(cacheKey)) {
    return topDown2DInFlight.get(cacheKey)
  }

  if (!gltfLoader) gltfLoader = createCompatibleGLTFLoader()

  const promise = new Promise((resolve) => {
    glbRenderQueue = glbRenderQueue.then(async () => {
      let normalized = null
      try {
        const gltf = await gltfLoader.loadAsync(glbUrl)
        const root = gltf.scene || gltf.scenes?.[0] || null
        if (!root) {
          resolve('')
          return
        }
        normalized = normalizeModelForTopDown(root, dekorasi)
        const dataUrl = renderObjectTopDown2D(normalized)
        if (dataUrl) topDown2DCache.set(cacheKey, dataUrl)
        resolve(dataUrl || '')
      } catch {
        resolve('')
      } finally {
        if (normalized) disposeObject3D(normalized)
        topDown2DInFlight.delete(cacheKey)
      }
    })
  })

  topDown2DInFlight.set(cacheKey, promise)
  return promise
}

/**
 * Menghasilkan thumbnail preview 3D perspektif 3/4 dari model prosedural yang sama persis
 * dengan objek yang akan dimasukkan ke dalam Workspace 3D.
 */
export function renderAssetThumbnail(dekorasi) {
  if (!hasProceduralGeometry(dekorasi)) return ''
  const kat = String(dekorasi.kategori || 'Aksesoris')
  const p = Number(dekorasi.panjang || 100)
  const l = Number(dekorasi.lebar || 100)
  const t = Number(dekorasi.tinggi || 100)
  const key = `${kat.toLowerCase()}_${p}_${l}_${t}`

  if (thumbCache.has(key)) return thumbCache.get(key)

  let meshGroup = null
  try {
    meshGroup = generateProceduralAsset(kat, p, l, t)
    const dataUrl = renderObject3DThumb(meshGroup)
    if (dataUrl) thumbCache.set(key, dataUrl)
    return dataUrl
  } catch {
    return ''
  } finally {
    if (meshGroup) disposeObject3D(meshGroup)
  }
}

export function clearAssetThumbnailCache() {
  thumbCache.clear()
  glb3DThumbCache.clear()
  front2DCache.clear()
  topDown2DCache.clear()
}
