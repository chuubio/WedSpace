import { releasePbrTexture } from './WallGeometry.js'

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'bumpMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'lightMap',
  'envMap',
  'specularColorMap',
  'specularIntensityMap',
]

// Melacak kepemilikan resource cache & status disposal untuk mencegah double-dispose
const cachedGeometries = new WeakSet()
const cachedMaterials = new WeakSet()
const cachedTextures = new WeakSet()
const disposedResources = new WeakSet()

function collectMaterialTextures(mat) {
  const textures = []
  if (!mat) return textures
  for (const slot of TEXTURE_SLOTS) {
    if (mat[slot] && typeof mat[slot].dispose === 'function') {
      textures.push(mat[slot])
    }
  }
  return textures
}

/**
 * Tandai seluruh geometry, material, dan texture milik model 3D dari cache (gltfCache)
 * agar tidak ikut di-dispose saat rebuildDynamicObjects(), melainkan hanya saat unmount scene.
 */
export function markAsCachedModel(root) {
  if (!root || typeof root.traverse !== 'function') return root
  root.traverse((node) => {
    if (node.geometry) cachedGeometries.add(node.geometry)
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material]
      for (const m of mats) {
        if (!m) continue
        cachedMaterials.add(m)
        for (const tex of collectMaterialTextures(m)) {
          cachedTextures.add(tex)
        }
      }
    }
  })
  return root
}

export function isResourceDisposed(resource) {
  return Boolean(resource && disposedResources.has(resource))
}

export function isCachedResource(resource) {
  if (!resource) return false
  return cachedGeometries.has(resource) || cachedMaterials.has(resource) || cachedTextures.has(resource)
}

export function safeDisposeGeometry(geo, { allowCached = false } = {}) {
  if (!geo || typeof geo.dispose !== 'function') return false
  if (disposedResources.has(geo)) return false
  if (!allowCached && cachedGeometries.has(geo)) return false
  disposedResources.add(geo)
  geo.dispose()
  return true
}

export function safeDisposeTexture(tex, { allowCached = false } = {}) {
  if (!tex || typeof tex.dispose !== 'function') return false
  if (disposedResources.has(tex)) return false
  // Texture milik pbrCache dikelola lewat reference counting di WallGeometry.js
  if (tex.userData?.managedByPbrCache) return false
  if (!allowCached && cachedTextures.has(tex)) return false
  disposedResources.add(tex)
  tex.dispose()
  return true
}

export function safeDisposeMaterial(mat, { allowCached = false } = {}) {
  if (!mat || typeof mat.dispose !== 'function') return { disposed: false, texturesDisposed: 0 }
  if (disposedResources.has(mat)) return { disposed: false, texturesDisposed: 0 }
  if (!allowCached && cachedMaterials.has(mat)) return { disposed: false, texturesDisposed: 0 }

  // Lepas reference count PBR cache jika material ini menggunakan tekstur PBR bersama
  if (mat.userData?.pbrCacheKey && !mat.userData.pbrRefReleased) {
    mat.userData.pbrRefReleased = true
    releasePbrTexture(mat.userData.pbrCacheKey)
  }

  let texturesDisposed = 0
  for (const tex of collectMaterialTextures(mat)) {
    if (safeDisposeTexture(tex, { allowCached })) {
      texturesDisposed += 1
    }
  }

  disposedResources.add(mat)
  mat.dispose()
  return { disposed: true, texturesDisposed }
}

/**
 * Membersihkan seluruh geometry, material, dan texture milik Object3D secara aman
 * dengan menghormati kepemilikan cache (gltfCache & pbrCache) dan mencegah double-dispose.
 */
export function disposeObject3D(root, { allowCached = false } = {}) {
  const summary = {
    geometriesDisposed: 0,
    materialsDisposed: 0,
    texturesDisposed: 0,
    skippedCached: 0,
  }
  if (!root || typeof root.traverse !== 'function') return summary

  const uniqueGeos = new Set()
  const uniqueMats = new Set()

  root.traverse((node) => {
    if (node.geometry) uniqueGeos.add(node.geometry)
    if (node.material) {
      if (Array.isArray(node.material)) {
        for (const m of node.material) if (m) uniqueMats.add(m)
      } else {
        uniqueMats.add(node.material)
      }
    }
  })

  for (const geo of uniqueGeos) {
    if (!allowCached && cachedGeometries.has(geo)) {
      summary.skippedCached += 1
      continue
    }
    if (safeDisposeGeometry(geo, { allowCached })) {
      summary.geometriesDisposed += 1
    }
  }

  for (const mat of uniqueMats) {
    if (!allowCached && cachedMaterials.has(mat)) {
      summary.skippedCached += 1
      continue
    }
    const res = safeDisposeMaterial(mat, { allowCached })
    if (res.disposed) summary.materialsDisposed += 1
    summary.texturesDisposed += res.texturesDisposed
  }

  return summary
}

/**
 * Membersihkan seluruh prototipe model 3D di gltfCache saat scene di-unmount.
 */
export function disposeGltfCache(cacheMap) {
  const total = { geometriesDisposed: 0, materialsDisposed: 0, texturesDisposed: 0 }
  if (!cacheMap || typeof cacheMap.values !== 'function') return total

  for (const proto of cacheMap.values()) {
    const res = disposeObject3D(proto, { allowCached: true })
    total.geometriesDisposed += res.geometriesDisposed
    total.materialsDisposed += res.materialsDisposed
    total.texturesDisposed += res.texturesDisposed
  }
  cacheMap.clear()
  return total
}
