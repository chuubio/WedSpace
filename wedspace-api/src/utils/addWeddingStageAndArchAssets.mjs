import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
require('dotenv').config({ path: path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '.env') })
const { sequelize, Model3DLibrary, Decoration } = require('../models')

const ROOT = 'D:/Cooolege/naga/IPPL/tuGED/WedSpace'
const THREE_ROOT = `${ROOT}/wedspace-web/node_modules/three`
const THREE = await import(`file:///${THREE_ROOT}/build/three.module.js`)
const { GLTFExporter } = await import(`file:///${THREE_ROOT}/examples/jsm/exporters/GLTFExporter.js`)

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf
        if (this.onloadend) this.onloadend()
        else if (this.onload) this.onload({ target: this })
      })
    }
  }
}

const LIB_DIR = `${ROOT}/wedspace-api/uploads/library`
const PH_DIR = path.join(LIB_DIR, 'polyhaven')
fs.mkdirSync(LIB_DIR, { recursive: true })
fs.mkdirSync(PH_DIR, { recursive: true })

// PBR Materials
const mat = (hex, roughness = 0.55, metalness = 0.05, emissive = 0x000000, emissiveIntensity = 0) =>
  new THREE.MeshStandardMaterial({ color: hex, roughness, metalness, emissive, emissiveIntensity })

const M_IVORY = mat(0xfaf6f0, 0.42, 0.04)
const M_MARBLE = mat(0xf5f2ec, 0.25, 0.08)
const M_CREAM = mat(0xf1e8da, 0.72, 0.02)
const M_CHAMPAGNE = mat(0xe6d2a2, 0.34, 0.72)
const M_GOLD = mat(0xd4af37, 0.22, 0.9)
const M_GOLD_BRIGHT = mat(0xe8c860, 0.18, 0.92)
const M_VELVET_CREAM = mat(0xf4ece1, 0.85, 0.0)
const M_VELVET_BURGUNDY = mat(0x7d192b, 0.78, 0.04)
const M_DRAPERY = mat(0xfbf8f3, 0.88, 0.0)
const M_BLUSH = mat(0xf9dce4, 0.75, 0.0)
const M_PINK = mat(0xf2b5c4, 0.72, 0.0)
const M_ROSE = mat(0xd65a76, 0.7, 0.0)
const M_WHITE_PETAL = mat(0xffffff, 0.65, 0.0)
const M_LEAF = mat(0x46733b, 0.74, 0.0)
const M_EUCALYPTUS = mat(0x6b8e6b, 0.78, 0.0)
const M_WARM_LED = mat(0xfff4d6, 0.1, 0.0, 0xffe29a, 1.8)
const M_CRYSTAL = mat(0xf2f8ff, 0.08, 0.2, 0xfff8e7, 0.4)

const box = (w, h, d, m, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
  o.position.set(x, y, z)
  return o
}

const cyl = (rt, rb, h, m, x = 0, y = 0, z = 0, seg = 20) => {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m)
  o.position.set(x, y, z)
  return o
}

const sph = (r, m, x = 0, y = 0, z = 0, seg = 12) => {
  const o = new THREE.Mesh(new THREE.SphereGeometry(r, seg, seg), m)
  o.position.set(x, y, z)
  return o
}

function floralCluster(scale = 1, richRose = false) {
  const g = new THREE.Group()
  g.add(sph(0.15 * scale, M_LEAF, -0.12 * scale, -0.02 * scale, 0.01 * scale, 10))
  g.add(sph(0.14 * scale, M_EUCALYPTUS, 0.12 * scale, -0.03 * scale, 0.02 * scale, 10))
  g.add(sph(0.12 * scale, M_LEAF, 0, -0.04 * scale, -0.08 * scale, 10))
  g.add(sph(0.12 * scale, richRose ? M_ROSE : M_PINK, 0, 0.05 * scale, 0.04 * scale, 10))
  g.add(sph(0.1 * scale, M_BLUSH, -0.09 * scale, 0.04 * scale, -0.01 * scale, 10))
  g.add(sph(0.1 * scale, M_WHITE_PETAL, 0.09 * scale, 0.05 * scale, 0.01 * scale, 10))
  g.add(sph(0.085 * scale, richRose ? M_PINK : M_ROSE, -0.02 * scale, 0.1 * scale, -0.02 * scale, 10))
  return g
}

function addArchedFrame(parent, radius, tube, material, x, y, z, seg = 32) {
  const arch = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 12, seg, Math.PI), material)
  arch.position.set(x, y, z)
  parent.add(arch)
  return arch
}

function addFloralPlinth(parent, x, y, z, height = 0.95) {
  parent.add(box(0.38, 0.04, 0.38, M_GOLD, x, y + 0.02, z))
  parent.add(box(0.32, height, 0.32, M_MARBLE, x, y + height / 2 + 0.04, z))
  parent.add(box(0.38, 0.04, 0.38, M_GOLD, x, y + height + 0.06, z))
  parent.add(cyl(0.12, 0.08, 0.22, M_GOLD_BRIGHT, x, y + height + 0.19, z, 16))
  const f = floralCluster(1.5, true)
  f.position.set(x, y + height + 0.36, z)
  parent.add(f)
}

// 1. Wedding Stage 3D Model (Grand Multi-Tier Wedding Stage)
function buildWeddingStageGrand() {
  const g = new THREE.Group()

  // Two-tier grand marble stage platform (6.0m x 3.0m)
  g.add(box(6.0, 0.22, 3.0, M_MARBLE, 0, 0.11, 0))
  g.add(box(6.04, 0.04, 3.04, M_GOLD, 0, 0.22, 0))
  g.add(box(5.92, 0.03, 2.94, M_WARM_LED, 0, 0.02, 0.04))

  // Upper dais deck
  g.add(box(4.6, 0.18, 2.2, M_IVORY, 0, 0.31, -0.25))
  g.add(box(4.64, 0.03, 2.24, M_GOLD, 0, 0.4, -0.25))

  // Wide front stairs
  g.add(box(2.4, 0.11, 0.42, M_MARBLE, 0, 0.055, 1.71))
  g.add(box(2.42, 0.02, 0.44, M_GOLD, 0, 0.115, 1.71))
  g.add(box(1.9, 0.16, 0.35, M_VELVET_CREAM, 0, 0.28, 1.02))

  // Triple-arch architectural backdrop
  g.add(box(2.2, 2.75, 0.14, M_IVORY, 0, 1.78, -1.2))
  addArchedFrame(g, 1.08, 0.045, M_GOLD, 0, 2.1, -1.12)
  // Left & right wing arches
  for (const sx of [-1.75, 1.75]) {
    g.add(box(1.2, 2.35, 0.12, M_CREAM, sx, 1.58, -1.12))
    g.add(box(1.24, 0.05, 0.15, M_GOLD, sx, 2.76, -1.12))
    addArchedFrame(g, 0.56, 0.035, M_GOLD, sx, 2.0, -1.04)
    // Vertical fluted strips
    for (let i = -2; i <= 2; i++) {
      g.add(box(0.03, 2.2, 0.03, M_CHAMPAGNE, sx + i * 0.2, 1.52, -1.04))
    }
  }

  // Grand floral crown & side garlands
  for (const [fx, fy, fz, sc] of [
    [-0.95, 2.95, -1.04, 1.5],
    [-0.45, 3.18, -1.04, 1.6],
    [0, 3.25, -1.04, 1.8],
    [0.45, 3.18, -1.04, 1.6],
    [0.95, 2.95, -1.04, 1.5],
    [-1.75, 2.58, -0.98, 1.3],
    [1.75, 2.58, -0.98, 1.3],
  ]) {
    const fl = floralCluster(sc, fx === 0)
    fl.position.set(fx, fy, fz)
    g.add(fl)
  }

  // Flanking floral plinths on stage
  addFloralPlinth(g, -2.45, 0.24, 0.55, 0.85)
  addFloralPlinth(g, 2.45, 0.24, 0.55, 0.85)

  // Center bride & groom loveseat on upper dais
  g.add(box(1.65, 0.42, 0.72, M_VELVET_CREAM, 0, 0.61, -0.35))
  g.add(box(1.72, 0.72, 0.14, M_GOLD, 0, 1.0, -0.68))
  g.add(box(1.56, 0.6, 0.12, M_VELVET_CREAM, 0, 0.98, -0.64))
  for (const ax of [-0.82, 0.82]) {
    g.add(box(0.12, 0.52, 0.72, M_GOLD, ax, 0.7, -0.35))
  }

  // Stage front warm uplights
  for (const lx of [-2.2, -1.1, 0, 1.1, 2.2]) {
    g.add(cyl(0.06, 0.07, 0.08, M_GOLD, lx, 0.44, -0.95, 12))
    g.add(cyl(0.045, 0.045, 0.02, M_WARM_LED, lx, 0.49, -0.95, 12))
  }

  return g
}

// 2. Luxury Wedding Dais 3D Model (Pelaminan Royal Mewah)
function buildLuxuryWeddingDais() {
  const g = new THREE.Group()

  // Elevated royal 2-tier dais (5.5m x 2.6m)
  g.add(box(5.5, 0.24, 2.6, M_MARBLE, 0, 0.12, 0))
  g.add(box(5.54, 0.04, 2.64, M_GOLD_BRIGHT, 0, 0.24, 0))
  g.add(box(4.2, 0.18, 2.0, M_IVORY, 0, 0.35, -0.18))
  g.add(box(4.24, 0.035, 2.04, M_GOLD, 0, 0.44, -0.18))

  // Royal velvet carpet runner on stairs
  g.add(box(1.8, 0.12, 0.42, M_MARBLE, 0, 0.06, 1.51))
  g.add(box(1.3, 0.02, 1.4, M_VELVET_BURGUNDY, 0, 0.26, 0.95))
  g.add(box(1.36, 0.015, 1.42, M_GOLD, 0, 0.255, 0.95))

  // Four Corinthian-style gold-capped pillars supporting royal canopy
  for (const [px, pz] of [
    [-2.2, -1.0],
    [2.2, -1.0],
    [-2.2, 0.65],
    [2.2, 0.65],
  ]) {
    g.add(box(0.32, 0.12, 0.32, M_GOLD, px, 0.3, pz))
    g.add(cyl(0.11, 0.13, 2.55, M_IVORY, px, 1.62, pz, 18))
    g.add(box(0.34, 0.12, 0.34, M_GOLD_BRIGHT, px, 2.92, pz))
  }

  // Ornate top cornice & central crown arch
  g.add(box(4.7, 0.16, 1.9, M_GOLD, 0, 3.04, -0.18))
  g.add(box(4.5, 0.12, 1.72, M_IVORY, 0, 3.12, -0.18))
  addArchedFrame(g, 1.35, 0.055, M_GOLD_BRIGHT, 0, 2.15, -1.02)

  // Pleated ivory backdrop & drapery curtains
  g.add(box(4.1, 2.5, 0.1, M_DRAPERY, 0, 1.69, -1.12))
  for (let i = -8; i <= 8; i++) {
    g.add(cyl(0.055, 0.06, 2.48, i % 2 === 0 ? M_DRAPERY : M_CREAM, i * 0.24, 1.69, -1.06, 10))
  }

  // Hanging crystal chandelier centerpiece under canopy
  g.add(cyl(0.015, 0.015, 0.35, M_GOLD, 0, 2.86, -0.18, 8))
  g.add(cyl(0.42, 0.32, 0.18, M_CRYSTAL, 0, 2.6, -0.18, 18))
  g.add(cyl(0.24, 0.12, 0.16, M_CRYSTAL, 0, 2.44, -0.18, 16))
  g.add(sph(0.08, M_WARM_LED, 0, 2.55, -0.18, 10))

  // Royal tufted loveseat + 2 flanking VIP parent chairs
  g.add(box(1.55, 0.4, 0.68, M_VELVET_CREAM, 0, 0.64, -0.32))
  g.add(box(1.62, 0.82, 0.14, M_GOLD_BRIGHT, 0, 1.05, -0.64))
  g.add(box(1.46, 0.68, 0.12, M_VELVET_CREAM, 0, 1.04, -0.59))
  for (const cx of [-1.42, 1.42]) {
    g.add(box(0.62, 0.38, 0.58, M_VELVET_CREAM, cx, 0.63, -0.22))
    g.add(box(0.66, 0.66, 0.1, M_GOLD, cx, 0.96, -0.49))
  }

  // Cascading floral garlands along canopy & base
  for (const fx of [-2.0, -1.3, -0.65, 0, 0.65, 1.3, 2.0]) {
    const fl = floralCluster(1.45, Math.abs(fx) < 0.7)
    fl.position.set(fx, 3.02, 0.76)
    g.add(fl)
  }
  for (const fx of [-2.35, 2.35]) {
    const fl = floralCluster(1.6, true)
    fl.position.set(fx, 0.52, 0.95)
    g.add(fl)
  }

  return g
}

// 3. Wedding Backdrop GLB (Luxury Fluted 5-Panel Arch Backdrop)
function buildWeddingBackdropLuxury() {
  const g = new THREE.Group()

  // Base plinth strip
  g.add(box(4.2, 0.08, 0.75, M_MARBLE, 0, 0.04, 0))
  g.add(box(4.24, 0.025, 0.78, M_GOLD, 0, 0.085, 0))

  // Center tall arched panel
  g.add(box(1.6, 2.3, 0.12, M_IVORY, 0, 1.23, -0.18))
  const topDisc = cyl(0.8, 0.8, 0.12, M_IVORY, 0, 2.38, -0.18, 28)
  topDisc.rotation.x = Math.PI / 2
  g.add(topDisc)
  addArchedFrame(g, 0.82, 0.038, M_GOLD_BRIGHT, 0, 2.38, -0.11)

  // Center circular gold monogram ring
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.025, 10, 32), M_GOLD_BRIGHT)
  ring.position.set(0, 1.75, -0.09)
  g.add(ring)

  // Inner left & right fluted panels
  for (const sx of [-1.25, 1.25]) {
    g.add(box(0.82, 2.35, 0.1, M_CREAM, sx, 1.25, -0.12))
    g.add(box(0.86, 0.04, 0.12, M_GOLD, sx, 2.43, -0.12))
    for (let i = -3; i <= 3; i++) {
      g.add(cyl(0.025, 0.025, 2.28, M_IVORY, sx + i * 0.1, 1.24, -0.06, 8))
    }
  }

  // Outer wing panels with blush tint
  for (const sx of [-1.85, 1.85]) {
    g.add(box(0.56, 1.95, 0.09, M_BLUSH, sx, 1.05, -0.04))
    g.add(box(0.6, 0.035, 0.11, M_GOLD, sx, 2.04, -0.04))
  }

  // Lush asymmetric floral garland sweeping over top-left to center-right
  for (const [fx, fy, fz, sc] of [
    [-0.95, 2.48, -0.02, 1.55],
    [-0.55, 2.82, -0.05, 1.65],
    [0, 3.08, -0.08, 1.7],
    [0.52, 2.86, -0.05, 1.5],
    [0.95, 2.48, -0.02, 1.35],
    [-1.45, 0.36, 0.18, 1.5],
    [1.45, 0.36, 0.18, 1.4],
  ]) {
    const fl = floralCluster(sc, fy > 2.8)
    fl.position.set(fx, fy, fz)
    g.add(fl)
  }

  // Warm floor uplight bar
  g.add(box(3.2, 0.035, 0.06, M_WARM_LED, 0, 0.1, 0.22))

  return g
}

// 4. Wedding Stage Platform 3D Model (Modular Marble & Gold LED Stage Platform)
function buildWeddingStagePlatform() {
  const g = new THREE.Group()

  // Main glossy marble deck (5.0m x 2.6m x 0.42m)
  g.add(box(5.0, 0.38, 2.6, M_MARBLE, 0, 0.19, 0))
  // Recessed dark plinth kickplate + warm perimeter LED strip
  g.add(box(4.86, 0.05, 2.46, M_WARM_LED, 0, 0.035, 0))
  // Brushed gold fascia border around top edge
  g.add(box(5.06, 0.045, 2.66, M_GOLD_BRIGHT, 0, 0.39, 0))
  // Top ivory inlay dance/pelaminan surface
  g.add(box(4.78, 0.015, 2.38, M_IVORY, 0, 0.42, 0))

  // Two-step grand front staircase
  g.add(box(2.2, 0.14, 0.42, M_MARBLE, 0, 0.07, 1.72))
  g.add(box(2.24, 0.025, 0.44, M_GOLD, 0, 0.145, 1.72))
  g.add(box(2.2, 0.28, 0.36, M_MARBLE, 0, 0.14, 1.48))
  g.add(box(2.24, 0.025, 0.38, M_GOLD, 0, 0.285, 1.48))

  // Subtle decorative gold corner trim caps
  for (const [cx, cz] of [
    [-2.42, -1.22],
    [2.42, -1.22],
    [-2.42, 1.22],
    [2.42, 1.22],
  ]) {
    g.add(box(0.18, 0.04, 0.18, M_GOLD, cx, 0.43, cz))
  }

  return g
}

// 5. Floral Wedding Arch 3D Asset (Double-Hoop Gold & Lush Rose Arch)
function buildFloralWeddingArchLuxe() {
  const g = new THREE.Group()

  // Heavy marble & gold plinth bases
  for (const sx of [-1.22, 1.22]) {
    g.add(box(0.46, 0.12, 0.56, M_MARBLE, sx, 0.06, 0))
    g.add(box(0.48, 0.03, 0.58, M_GOLD, sx, 0.125, 0))
    // Dual vertical brushed gold columns
    g.add(cyl(0.03, 0.03, 1.65, M_GOLD_BRIGHT, sx, 0.96, -0.09, 14))
    g.add(cyl(0.03, 0.03, 1.65, M_GOLD_BRIGHT, sx, 0.96, 0.09, 14))
    // Cross rungs
    for (const ry of [0.55, 1.05, 1.55]) {
      g.add(box(0.04, 0.03, 0.2, M_GOLD, sx, ry, 0))
    }
  }

  // Double-hoop architectural gold arches
  addArchedFrame(g, 1.22, 0.032, M_GOLD_BRIGHT, 0, 1.76, -0.09, 36)
  addArchedFrame(g, 1.22, 0.032, M_GOLD_BRIGHT, 0, 1.76, 0.09, 36)
  // Subtle inner halo ring
  addArchedFrame(g, 1.06, 0.018, M_CHAMPAGNE, 0, 1.76, 0, 32)

  // Lush asymmetric floral garland along the arch curve
  const angles = [0.15, 0.42, 0.72, 1.02, 1.32, 1.62, 1.92, 2.25, 2.6, 2.92]
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i]
    const x = Math.cos(a) * 1.22
    const y = 1.76 + Math.sin(a) * 1.22
    const sc = i >= 2 && i <= 7 ? 1.55 : 1.25
    const fl = floralCluster(sc, i % 2 === 0)
    fl.position.set(x, y, i % 2 === 0 ? 0.05 : -0.05)
    g.add(fl)
  }

  // Base floral arrangements flanking both marble plinths
  for (const sx of [-1.22, 1.22]) {
    const flBase = floralCluster(1.6, true)
    flBase.position.set(sx, 0.28, 0.16)
    g.add(flBase)
  }

  // Delicate hanging warm fairy lights inside the arch crown
  for (const [fx, drop] of [
    [-0.6, 0.35],
    [-0.3, 0.48],
    [0, 0.55],
    [0.3, 0.48],
    [0.6, 0.35],
  ]) {
    const topY = 1.76 + Math.sqrt(Math.max(0.01, 1.06 * 1.06 - fx * fx))
    g.add(cyl(0.004, 0.004, drop, M_GOLD, fx, topY - drop / 2, 0, 6))
    g.add(sph(0.025, M_WARM_LED, fx, topY - drop, 0, 8))
  }

  return g
}

async function exportGlb(object3D, filename) {
  const exporter = new GLTFExporter()
  const arrayBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      object3D,
      (res) => resolve(res),
      (err) => reject(err),
      { binary: true },
    )
  })
  const fullPath = path.join(LIB_DIR, filename)
  fs.writeFileSync(fullPath, Buffer.from(arrayBuffer))
  return { fullPath, size: Buffer.byteLength(arrayBuffer) }
}

async function downloadFile(url, destPath) {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) return
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Gagal download ${url}: HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  fs.writeFileSync(destPath, buf)
}

async function importPolyHavenLoveseat() {
  const assetId = 'chinese_sofa'
  const filesRes = await fetch(`https://api.polyhaven.com/files/${assetId}`)
  if (!filesRes.ok) throw new Error(`Gagal ambil metadata Poly Haven ${assetId}`)
  const filesJson = await filesRes.json()

  const gltfEntry = filesJson.gltf?.['1k']?.gltf || filesJson.gltf?.['2k']?.gltf
  if (!gltfEntry?.url) throw new Error(`Format glTF tidak tersedia untuk ${assetId}`)

  const assetDir = path.join(PH_DIR, assetId)
  fs.mkdirSync(assetDir, { recursive: true })

  const gltfFilename = path.basename(new URL(gltfEntry.url).pathname)
  await downloadFile(gltfEntry.url, path.join(assetDir, gltfFilename))

  for (const [relPath, info] of Object.entries(gltfEntry.include || {})) {
    if (!info?.url) continue
    await downloadFile(info.url, path.join(assetDir, relPath))
  }

  const thumbPath = path.join(assetDir, 'thumb.png')
  try {
    await downloadFile(`https://cdn.polyhaven.com/asset_img/thumbs/${assetId}.png?height=300`, thumbPath)
  } catch (e) {
    console.warn(`[WARN] Thumbnail ${assetId} gagal:`, e.message)
  }

  return {
    webModelPath: `/uploads/library/polyhaven/${assetId}/${gltfFilename}`,
    webThumbPath: fs.existsSync(thumbPath) ? `/uploads/library/polyhaven/${assetId}/thumb.png` : null,
  }
}

async function upsertAsset(item) {
  const [lib, libCreated] = await Model3DLibrary.findOrCreate({
    where: { file_path: item.file_path },
    defaults: {
      nama_model: item.nama_model,
      kategori: item.kategori,
      file_path: item.file_path,
      thumbnail_path: item.thumbnail_path || null,
      panjang: item.panjang,
      lebar: item.lebar,
      tinggi: item.tinggi,
      sumber: item.sumber,
      license_name: item.license_name,
      license_url: item.license_url,
      attribution_text: item.attribution_text,
      is_active: true,
    },
  })

  if (!libCreated) {
    await lib.update({
      nama_model: item.nama_model,
      kategori: item.kategori,
      thumbnail_path: item.thumbnail_path || lib.thumbnail_path,
      panjang: item.panjang,
      lebar: item.lebar,
      tinggi: item.tinggi,
      is_active: true,
    })
  }

  const [dek, dekCreated] = await Decoration.findOrCreate({
    where: {
      nama_dekorasi: item.nama_dekorasi,
      created_by_user_id: null,
    },
    defaults: {
      nama_dekorasi: item.nama_dekorasi,
      kategori: item.kategori,
      harga: item.harga,
      panjang: item.panjang,
      lebar: item.lebar,
      tinggi: item.tinggi,
      deskripsi: item.deskripsi,
      gambar: item.thumbnail_path || null,
      visibility: 'public',
      is_active: true,
      model_3d_source: 'library',
      library_model_id: lib.id,
      model_3d: item.file_path,
      created_by_user_id: null,
    },
  })

  if (!dekCreated) {
    await dek.update({
      kategori: item.kategori,
      harga: item.harga,
      panjang: item.panjang,
      lebar: item.lebar,
      tinggi: item.tinggi,
      deskripsi: item.deskripsi,
      gambar: item.thumbnail_path || dek.gambar,
      model_3d_source: 'library',
      library_model_id: lib.id,
      model_3d: item.file_path,
      is_active: true,
    })
  }

  console.log(`[OK] ${item.nama_dekorasi} -> lib#${lib.id}, dek#${dek.id} (${item.file_path})`)
}

const PROCEDURAL_ASSETS = [
  {
    filename: 'wedding_stage_grand.glb',
    builder: buildWeddingStageGrand,
    nama_model: 'Wedding Stage Grand 3D',
    nama_dekorasi: 'Wedding Stage Grand 3D',
    kategori: 'Pelaminan',
    panjang: 600,
    lebar: 300,
    tinggi: 340,
    harga: 12500000,
    deskripsi: 'Panggung pelaminan grand 2 tingkat berlapis marmer & list emas, lengkap dengan backdrop triple-arch, sofa pengantin, standing flower plinth, dan warm uplight.',
  },
  {
    filename: 'luxury_wedding_dais.glb',
    builder: buildLuxuryWeddingDais,
    nama_model: 'Luxury Wedding Dais Royal 3D',
    nama_dekorasi: 'Luxury Wedding Dais Royal',
    kategori: 'Pelaminan',
    panjang: 550,
    lebar: 260,
    tinggi: 320,
    harga: 14000000,
    deskripsi: 'Pelaminan royal mewah (luxury wedding dais) 4 pilar berkanopi emas, tirai drapery pleated, chandelier kristal, karpet burgundy, sofa pengantin, dan 2 kursi orang tua.',
  },
  {
    filename: 'wedding_backdrop_luxury.glb',
    builder: buildWeddingBackdropLuxury,
    nama_model: 'Wedding Backdrop Luxury Fluted GLB',
    nama_dekorasi: 'Wedding Backdrop Luxury Fluted',
    kategori: 'Backdrop',
    panjang: 420,
    lebar: 75,
    tinggi: 290,
    harga: 4200000,
    deskripsi: 'Backdrop pernikahan 5 panel lengkung fluted ivory & champagne gold dengan cincin monogram emas, rangkaian bunga asimetris, dan warm floor uplight.',
  },
  {
    filename: 'wedding_stage_platform.glb',
    builder: buildWeddingStagePlatform,
    nama_model: 'Wedding Stage Platform Marble 3D',
    nama_dekorasi: 'Wedding Stage Platform Marble',
    kategori: 'Pelaminan',
    panjang: 500,
    lebar: 260,
    tinggi: 45,
    harga: 3500000,
    deskripsi: 'Platform panggung pelaminan modular berlapis marmer putih dengan list emas brushed, ambient LED warm underglow, dan tangga 2 tingkat di bagian tengah.',
  },
  {
    filename: 'floral_wedding_arch_luxe.glb',
    builder: buildFloralWeddingArchLuxe,
    nama_model: 'Floral Wedding Arch Luxe 3D',
    nama_dekorasi: 'Floral Wedding Arch Luxe',
    kategori: 'Pelaminan',
    panjang: 280,
    lebar: 90,
    tinggi: 285,
    harga: 3200000,
    deskripsi: 'Gerbang lengkung floral double-hoop rangka emas di atas plinth marmer dengan rangkaian mawar & eucalyptus rimbun serta aksen fairy lights.',
  },
]

async function run() {
  try {
    await sequelize.authenticate()

    // 1. Export & seed 5 bespoke GLB models
    for (const a of PROCEDURAL_ASSETS) {
      const { size } = await exportGlb(a.builder(), a.filename)
      console.log(`[GLB] ${a.filename} (${(size / 1024).toFixed(1)} KB)`)
      await upsertAsset({
        ...a,
        file_path: `/uploads/library/${a.filename}`,
        thumbnail_path: null,
        sumber: 'WedSpace Master 3D Studio',
        license_name: 'CC-BY-4.0',
        license_url: 'https://creativecommons.org/licenses/by/4.0/',
        attribution_text: 'Aset 3D dekorasi pernikahan WedSpace Studio',
      })
    }

    // 2. Download & seed Bride and Groom Loveseat from Poly Haven (CC0)
    const ph = await importPolyHavenLoveseat()
    await upsertAsset({
      nama_model: 'Bride & Groom Loveseat Ornate (Poly Haven)',
      nama_dekorasi: 'Bride & Groom Loveseat Ornate',
      kategori: 'Kursi',
      file_path: ph.webModelPath,
      thumbnail_path: ph.webThumbPath,
      panjang: 175,
      lebar: 82,
      tinggi: 105,
      harga: 1950000,
      deskripsi: 'Sofa loveseat pengantin berukir klasik untuk pelaminan utama atau sudut foto pengantin (Aset 3D CC0 Poly Haven: chinese_sofa).',
      sumber: 'Poly Haven',
      license_name: 'CC0',
      license_url: 'https://polyhaven.com/license',
      attribution_text: 'Model 3D CC0 dari Poly Haven (chinese_sofa)',
    })

    console.log('\nSelesai! 6 aset 3D dekorasi pernikahan berhasil ditambahkan ke WedSpace.')
  } catch (err) {
    console.error('Gagal menambahkan aset 3D:', err)
    process.exitCode = 1
  } finally {
    await sequelize.close()
  }
}

run()
