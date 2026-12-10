import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export const KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS = 'KHR_materials_pbrSpecularGlossiness'
export const FALLBACK_NEUTRAL_COLOR_HEX = 0xd4cbc2

const DIELECTRIC_SPECULAR = 0.04
const MAX_BAKE_TEX_SIZE = 2048

function clamp01(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(1, Math.max(0, n))
}

function perceivedBrightness(r, g, b) {
  return Math.sqrt(0.299 * r * r + 0.587 * g * g + 0.114 * b * b)
}

function srgbByteToLinear(byteVal) {
  const c = clamp01(byteVal / 255)
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function linearToSrgbByte(linVal) {
  const c = clamp01(linVal)
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.round(clamp01(srgb) * 255)
}

function isPureWhiteColor(color) {
  if (!color || typeof color.r !== 'number') return false
  return color.r > 0.99 && color.g > 0.99 && color.b > 0.99
}

/**
 * Converts glTF KHR_materials_pbrSpecularGlossiness scalar factors into
 * Three.js MeshPhysicalMaterial (metallic-roughness + specular) parameters
 * using the Khronos Specular-Glossiness to Metallic-Roughness conversion.
 */
export function convertSpecularGlossinessFactors(
  diffuseFactor = [1, 1, 1, 1],
  specularFactor = [1, 1, 1],
  glossinessFactor = 1.0
) {
  const dr = clamp01(diffuseFactor?.[0] ?? 1)
  const dg = clamp01(diffuseFactor?.[1] ?? 1)
  const db = clamp01(diffuseFactor?.[2] ?? 1)
  const da = clamp01(diffuseFactor?.[3] ?? 1)

  const sr = clamp01(specularFactor?.[0] ?? 1)
  const sg = clamp01(specularFactor?.[1] ?? 1)
  const sb = clamp01(specularFactor?.[2] ?? 1)

  const glossiness = clamp01(glossinessFactor ?? 1)
  const roughness = clamp01(1 - glossiness)
  const maxSpec = Math.max(sr, sg, sb)

  // Matte or low-reflectance dielectrics (e.g. specularFactor=[0,0,0]) keep exact
  // diffuse colors without 1/0.96 brightening or artificial 4% Fresnel glare.
  if (maxSpec < DIELECTRIC_SPECULAR) {
    const specularColor =
      maxSpec > 1e-6 ? [sr / maxSpec, sg / maxSpec, sb / maxSpec] : [1, 1, 1]
    return {
      baseColor: [dr, dg, db],
      opacity: da,
      metalness: 0,
      roughness,
      specularIntensity: maxSpec / DIELECTRIC_SPECULAR,
      specularColor,
    }
  }

  const oneMinusSpecularStrength = 1 - maxSpec
  const perceivedDiffuse = perceivedBrightness(dr, dg, db)
  const perceivedSpecular = perceivedBrightness(sr, sg, sb)

  const a = DIELECTRIC_SPECULAR
  const b =
    (perceivedDiffuse * oneMinusSpecularStrength) / (1 - DIELECTRIC_SPECULAR) +
    perceivedSpecular -
    2 * DIELECTRIC_SPECULAR
  const c = DIELECTRIC_SPECULAR - perceivedSpecular
  const discriminant = Math.max(0, b * b - 4 * a * c)
  const metallic = clamp01((-b + Math.sqrt(discriminant)) / (2 * a))

  const eps = 1e-6
  const baseFromDiffuse = [dr, dg, db].map(
    (v) => (v * oneMinusSpecularStrength) / ((1 - DIELECTRIC_SPECULAR) * Math.max(1 - metallic, eps))
  )
  const baseFromSpecular = [sr, sg, sb].map(
    (v) => (v - DIELECTRIC_SPECULAR * (1 - metallic)) / Math.max(metallic, eps)
  )
  const m2 = metallic * metallic
  const baseColor = [0, 1, 2].map((i) =>
    clamp01(baseFromDiffuse[i] * (1 - m2) + baseFromSpecular[i] * m2)
  )

  return {
    baseColor,
    opacity: da,
    metalness: metallic,
    roughness,
    specularIntensity: 1.0,
    specularColor: [1, 1, 1],
  }
}

function copyTextureMetadata(src, dst) {
  if (!src || !dst) return
  dst.wrapS = src.wrapS
  dst.wrapT = src.wrapT
  dst.magFilter = src.magFilter
  dst.minFilter = src.minFilter
  dst.repeat.copy(src.repeat)
  dst.offset.copy(src.offset)
  dst.center.copy(src.center)
  dst.rotation = src.rotation
  dst.channel = src.channel
  dst.flipY = src.flipY
  dst.needsUpdate = true
}

function drawTextureToPixels(tex, width, height) {
  if (!tex?.image || typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(tex.image, 0, 0, width, height)
    return ctx.getImageData(0, 0, width, height).data
  } catch {
    return null
  }
}

function bakeSpecularGlossinessTextures({
  diffuseTex,
  sgTex,
  diffuseFactor,
  specularFactor,
  glossinessFactor,
}) {
  if (!sgTex?.image || typeof document === 'undefined') return null

  const sgW = sgTex.image.width || sgTex.image.videoWidth || 0
  const sgH = sgTex.image.height || sgTex.image.videoHeight || 0
  const diffW = diffuseTex?.image?.width || diffuseTex?.image?.videoWidth || 0
  const diffH = diffuseTex?.image?.height || diffuseTex?.image?.videoHeight || 0

  const rawW = Math.max(sgW, diffW)
  const rawH = Math.max(sgH, diffH)
  if (rawW <= 0 || rawH <= 0) return null

  const scale = Math.min(1, MAX_BAKE_TEX_SIZE / Math.max(rawW, rawH))
  const width = Math.max(1, Math.round(rawW * scale))
  const height = Math.max(1, Math.round(rawH * scale))

  const sgPixels = drawTextureToPixels(sgTex, width, height)
  if (!sgPixels) return null

  const diffPixels = diffuseTex ? drawTextureToPixels(diffuseTex, width, height) : null

  const baseCanvas = document.createElement('canvas')
  const roughCanvas = document.createElement('canvas')
  const metalCanvas = document.createElement('canvas')
  for (const c of [baseCanvas, roughCanvas, metalCanvas]) {
    c.width = width
    c.height = height
  }
  const baseCtx = baseCanvas.getContext('2d')
  const roughCtx = roughCanvas.getContext('2d')
  const metalCtx = metalCanvas.getContext('2d')
  if (!baseCtx || !roughCtx || !metalCtx) return null

  const baseImg = baseCtx.createImageData(width, height)
  const roughImg = roughCtx.createImageData(width, height)
  const metalImg = metalCtx.createImageData(width, height)

  const drF = clamp01(diffuseFactor?.[0] ?? 1)
  const dgF = clamp01(diffuseFactor?.[1] ?? 1)
  const dbF = clamp01(diffuseFactor?.[2] ?? 1)
  const daF = clamp01(diffuseFactor?.[3] ?? 1)
  const srF = clamp01(specularFactor?.[0] ?? 1)
  const sgF = clamp01(specularFactor?.[1] ?? 1)
  const sbF = clamp01(specularFactor?.[2] ?? 1)
  const gF = clamp01(glossinessFactor ?? 1)

  const total = width * height * 4
  for (let i = 0; i < total; i += 4) {
    const dLin = diffPixels
      ? [
          srgbByteToLinear(diffPixels[i]) * drF,
          srgbByteToLinear(diffPixels[i + 1]) * dgF,
          srgbByteToLinear(diffPixels[i + 2]) * dbF,
          clamp01(diffPixels[i + 3] / 255) * daF,
        ]
      : [drF, dgF, dbF, daF]

    const sLin = [
      srgbByteToLinear(sgPixels[i]) * srF,
      srgbByteToLinear(sgPixels[i + 1]) * sgF,
      srgbByteToLinear(sgPixels[i + 2]) * sbF,
    ]
    const pixelGloss = clamp01(sgPixels[i + 3] / 255) * gF

    const converted = convertSpecularGlossinessFactors(dLin, sLin, pixelGloss)

    baseImg.data[i] = linearToSrgbByte(converted.baseColor[0])
    baseImg.data[i + 1] = linearToSrgbByte(converted.baseColor[1])
    baseImg.data[i + 2] = linearToSrgbByte(converted.baseColor[2])
    baseImg.data[i + 3] = Math.round(converted.opacity * 255)

    const roughByte = Math.round(converted.roughness * 255)
    roughImg.data[i] = roughByte
    roughImg.data[i + 1] = roughByte
    roughImg.data[i + 2] = roughByte
    roughImg.data[i + 3] = 255

    const metalByte = Math.round(converted.metalness * 255)
    metalImg.data[i] = metalByte
    metalImg.data[i + 1] = metalByte
    metalImg.data[i + 2] = metalByte
    metalImg.data[i + 3] = 255
  }

  baseCtx.putImageData(baseImg, 0, 0)
  roughCtx.putImageData(roughImg, 0, 0)
  metalCtx.putImageData(metalImg, 0, 0)

  const baseTex = new THREE.CanvasTexture(baseCanvas)
  baseTex.colorSpace = THREE.SRGBColorSpace
  copyTextureMetadata(diffuseTex || sgTex, baseTex)

  const roughnessTex = new THREE.CanvasTexture(roughCanvas)
  roughnessTex.colorSpace = THREE.NoColorSpace
  copyTextureMetadata(sgTex, roughnessTex)

  const metalnessTex = new THREE.CanvasTexture(metalCanvas)
  metalnessTex.colorSpace = THREE.NoColorSpace
  copyTextureMetadata(sgTex, metalnessTex)

  return { baseTex, roughnessTex, metalnessTex }
}

/**
 * GLTFLoader plugin adding support for legacy `KHR_materials_pbrSpecularGlossiness`
 * materials on modern Three.js (r153+), converting diffuse/specular/glossiness inputs
 * into MeshPhysicalMaterial while preserving embedded textures and sRGB color spaces.
 */
export class GLTFMaterialsPbrSpecularGlossinessExtension {
  constructor(parser) {
    this.parser = parser
    this.name = KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS
  }

  getMaterialType(materialIndex) {
    const materialDef = this.parser.json?.materials?.[materialIndex]
    const ext = materialDef?.extensions?.[this.name]
    return ext ? THREE.MeshPhysicalMaterial : null
  }

  extendMaterialParams(materialIndex, materialParams) {
    const materialDef = this.parser.json?.materials?.[materialIndex]
    const ext = materialDef?.extensions?.[this.name]
    if (!ext) return Promise.resolve()

    const diffuseFactor = Array.isArray(ext.diffuseFactor) ? ext.diffuseFactor : [1, 1, 1, 1]
    const specularFactor = Array.isArray(ext.specularFactor) ? ext.specularFactor : [1, 1, 1]
    const glossinessFactor = ext.glossinessFactor !== undefined ? Number(ext.glossinessFactor) : 1.0

    const converted = convertSpecularGlossinessFactors(diffuseFactor, specularFactor, glossinessFactor)

    // Clear pbrMetallicRoughness defaults so Specular-Glossiness takes full precedence.
    delete materialParams.metalnessMap
    delete materialParams.roughnessMap

    materialParams.color = new THREE.Color().setRGB(
      converted.baseColor[0],
      converted.baseColor[1],
      converted.baseColor[2],
      THREE.LinearSRGBColorSpace
    )
    materialParams.opacity = converted.opacity
    materialParams.metalness = converted.metalness
    materialParams.roughness = converted.roughness
    materialParams.specularIntensity = converted.specularIntensity
    materialParams.specularColor = new THREE.Color().setRGB(
      converted.specularColor[0],
      converted.specularColor[1],
      converted.specularColor[2],
      THREE.LinearSRGBColorSpace
    )

    const sgHolder = {}
    const pending = []

    if (ext.diffuseTexture !== undefined) {
      pending.push(
        this.parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace)
      )
    }

    if (ext.specularGlossinessTexture !== undefined) {
      pending.push(
        this.parser.assignTexture(
          sgHolder,
          'sgMap',
          ext.specularGlossinessTexture,
          THREE.SRGBColorSpace
        )
      )
    }

    return Promise.all(pending).then(() => {
      if (sgHolder.sgMap) {
        const baked = bakeSpecularGlossinessTextures({
          diffuseTex: materialParams.map || null,
          sgTex: sgHolder.sgMap,
          diffuseFactor,
          specularFactor,
          glossinessFactor,
        })
        if (baked) {
          if (materialParams.map) materialParams.map.dispose?.()
          sgHolder.sgMap.dispose?.()
          materialParams.map = baked.baseTex
          materialParams.roughnessMap = baked.roughnessTex
          materialParams.metalnessMap = baked.metalnessTex
          materialParams.color.setRGB(1, 1, 1, THREE.LinearSRGBColorSpace)
          materialParams.roughness = 1.0
          materialParams.metalness = 1.0
          materialParams.specularIntensity = 1.0
          materialParams.specularColor.setRGB(1, 1, 1, THREE.LinearSRGBColorSpace)
        } else {
          // Headless / canvas-less fallback keeps scalar conversion + diffuse map intact.
          materialParams.specularColorMap = sgHolder.sgMap
        }
      }
    })
  }
}

/**
 * Post-parse diagnostic and safety guard: ensures sRGB color spaces are preserved,
 * logs diagnostic warnings for missing textures or unsupported extensions, and applies
 * a controlled neutral fallback when an error would otherwise render pure white.
 */
export function inspectAndRepairGltfMaterials(result, parser) {
  const warnings = []
  const seenWarningKeys = new Set()
  const jsonMaterials = parser?.json?.materials || []
  const associations = parser?.associations
  const scenes = result?.scenes || (result?.scene ? [result.scene] : [])

  const pushWarning = (entry) => {
    const key = `${entry.code}:${entry.materialName}:${entry.detail || ''}`
    if (seenWarningKeys.has(key)) return
    seenWarningKeys.add(key)
    warnings.push(entry)
    console.warn(`[WedSpace 3D] ${entry.message}`)
  }

  for (const scene of scenes) {
    if (!scene || typeof scene.traverse !== 'function') continue
    scene.traverse((node) => {
      if (!node.isMesh || !node.material) return
      const mats = Array.isArray(node.material) ? node.material : [node.material]

      for (const mat of mats) {
        if (!mat) continue

        if (mat.map && mat.map.colorSpace !== THREE.SRGBColorSpace) {
          mat.map.colorSpace = THREE.SRGBColorSpace
          mat.map.needsUpdate = true
        }
        if (mat.emissiveMap && mat.emissiveMap.colorSpace !== THREE.SRGBColorSpace) {
          mat.emissiveMap.colorSpace = THREE.SRGBColorSpace
          mat.emissiveMap.needsUpdate = true
        }

        const assoc = associations?.get?.(mat)
        const matIndex = assoc?.materials
        const matDef = matIndex !== undefined ? jsonMaterials[matIndex] : null
        const materialName = mat.name || matDef?.name || node.name || 'UnnamedMaterial'
        const hasVertexColors = Boolean(node.geometry?.attributes?.color)

        const expectsColorTexture = Boolean(
          matDef?.pbrMetallicRoughness?.baseColorTexture ||
            matDef?.extensions?.[KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS]?.diffuseTexture
        )

        if (expectsColorTexture && !mat.map) {
          pushWarning({
            code: 'MISSING_COLOR_TEXTURE',
            materialName,
            message: `Tekstur warna untuk material "${materialName}" gagal dimuat atau tidak ditemukan; menggunakan warna fallback terkontrol.`,
          })
          if (!hasVertexColors && isPureWhiteColor(mat.color)) {
            mat.color.setHex(FALLBACK_NEUTRAL_COLOR_HEX)
            mat.roughness = Math.max(mat.roughness ?? 0.65, 0.55)
            mat.metalness = Math.min(mat.metalness ?? 0, 0.2)
            mat.needsUpdate = true
          }
        }

        const unknownExts = mat.userData?.gltfExtensions
          ? Object.keys(mat.userData.gltfExtensions)
          : []
        if (unknownExts.length > 0) {
          pushWarning({
            code: 'UNSUPPORTED_MATERIAL_EXTENSION',
            materialName,
            detail: unknownExts.join(','),
            message: `Material "${materialName}" memakai ekstensi glTF yang tidak didukung penuh (${unknownExts.join(', ')}).`,
          })
          if (
            !mat.map &&
            !hasVertexColors &&
            !matDef?.pbrMetallicRoughness &&
            isPureWhiteColor(mat.color)
          ) {
            mat.color.setHex(FALLBACK_NEUTRAL_COLOR_HEX)
            mat.roughness = 0.72
            mat.metalness = 0.08
            mat.needsUpdate = true
          }
        }
      }
    })
  }

  if (warnings.length > 0) {
    result.userData = { ...(result.userData || {}), materialWarnings: warnings }
    for (const scene of scenes) {
      if (scene) {
        scene.userData = { ...(scene.userData || {}), materialWarnings: warnings }
      }
    }
  }

  return warnings
}

export class GLTFMaterialCompatibilityPlugin {
  constructor(parser) {
    this.parser = parser
    this.name = 'WEDSPACE_MATERIAL_COMPATIBILITY'
  }

  afterRoot(result) {
    inspectAndRepairGltfMaterials(result, this.parser)
  }
}

/**
 * Shared GLTFLoader factory used across Workspace 3D, 2D thumbnails, and AI 3D preview
 * so Admin and WO uploads use the exact same material & texture compatibility pipeline.
 */
export function createCompatibleGLTFLoader(manager) {
  const loader = new GLTFLoader(manager)
  loader.register((parser) => new GLTFMaterialsPbrSpecularGlossinessExtension(parser))
  loader.register((parser) => new GLTFMaterialCompatibilityPlugin(parser))
  return loader
}
