import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  computeTopDownCameraSpec,
  isFlatFloorDecoration,
} from '../src/utils/workspace3d/TopDownCameraSpec.js'
import { hitungFootprintItem } from '../src/utils/layoutBounds.js'

// Test A — Carpet Top-Down Representation
{
  const carpetSpec = computeTopDownCameraSpec({ x: 4.0, y: 0.03, z: 2.0 }, { x: 0, y: 0.015, z: 0 })
  assert.equal(carpetSpec.position.x, 0)
  assert.equal(carpetSpec.position.z, 0)
  assert.ok(carpetSpec.position.y > 2, 'Top-down camera must sit directly above (+Y)')
  assert.deepEqual(carpetSpec.up, { x: 0, y: 0, z: -1 }, 'Screen up must align with -Z (pelaminan/north)')
  assert.equal(carpetSpec.canvasW, 384, '4x2m carpet renders at full 384px width')
  assert.equal(carpetSpec.canvasH, 192, '4x2m carpet renders at 192px height (2:1 ratio, not a thin line)')
  assert.ok(Math.abs((carpetSpec.right - carpetSpec.left) - 4.0 * 1.02) < 1e-6)
  assert.ok(Math.abs((carpetSpec.top - carpetSpec.bottom) - 2.0 * 1.02) < 1e-6)

  assert.equal(isFlatFloorDecoration({ kategori: 'Karpet', nama_dekorasi: 'Karpet Merah VIP', panjang: 400, lebar: 200, tinggi: 3 }), true)
  assert.equal(isFlatFloorDecoration({ kategori: 'Aksesoris', nama_dekorasi: 'Aisle Runner Putih', panjang: 600, lebar: 150, tinggi: 2 }), true)
  assert.equal(isFlatFloorDecoration({ kategori: 'Aksesoris', nama_dekorasi: 'Alas Panggung', panjang: 300, lebar: 200, tinggi: 10 }), true)
  console.log('[PASS] Test A — Carpet top-down orthographic camera & rectangular aspect ratio verified')
}

// Test B — 2D and 3D Separation
{
  const layoutCanvasSrc = fs.readFileSync(path.resolve('src/components/editor/LayoutCanvas.vue'), 'utf8')
  const decorationPanelSrc = fs.readFileSync(path.resolve('src/components/editor/DecorationPanel.vue'), 'utf8')
  const leftPanel3DSrc = fs.readFileSync(path.resolve('src/components/workspace3d/LeftPanel3D.vue'), 'utf8')
  const decorationThumbSrc = fs.readFileSync(path.resolve('src/components/DecorationThumbnail.vue'), 'utf8')
  const assetThumbSrc = fs.readFileSync(path.resolve('src/utils/workspace3d/AssetThumbnail.js'), 'utf8')

  assert.ok(layoutCanvasSrc.includes('loadAsset2DTopDownThumbnail'), 'LayoutCanvas must load top-down 2D thumbnails')
  assert.ok(layoutCanvasSrc.includes('renderAsset2DTopDownThumbnail'), 'LayoutCanvas must use top-down 2D fallback')
  assert.ok(!layoutCanvasSrc.includes('renderAsset2DFrontThumbnail'), 'LayoutCanvas must not use side/front view')
  assert.ok(decorationPanelSrc.includes('isFlatFloorDecoration'), 'DecorationPanel uses top-down for flat floor items')
  assert.ok(
    leftPanel3DSrc.includes("import DecorationThumbnail from '../DecorationThumbnail.vue'") &&
      leftPanel3DSrc.includes('<DecorationThumbnail'),
    'LeftPanel3D delegates 3D preview rendering to shared DecorationThumbnail component'
  )
  assert.ok(
    !leftPanel3DSrc.includes('loadAsset2DTopDownThumbnail') && !leftPanel3DSrc.includes('renderAsset2DTopDownThumbnail'),
    'LeftPanel3D must not switch to 2D top-down thumbnails'
  )
  assert.ok(
    decorationThumbSrc.includes('loadAsset3DThumbnail') && decorationThumbSrc.includes('renderAssetThumbnail'),
    'DecorationThumbnail keeps 3/4 perspective 3D preview pipeline via AssetThumbnail'
  )
  assert.ok(assetThumbSrc.includes('topDown2DCache') && assetThumbSrc.includes('front2DCache') && assetThumbSrc.includes('thumbCache'), 'Separate caches prevent 2D/3D overwrite')
  console.log('[PASS] Test B — 2D top-down, 2D catalog picker, and 3D assets remain cleanly separated')
}

// Test C — Transformation Preservation
{
  const carpetItem = {
    id: 55,
    decoration_id: 12,
    posisi_x: 600,
    posisi_y: 500,
    rotasi: 90,
    jumlah: 1,
    transform_3d: { scaleX: 2.0, scaleY: 1, scaleZ: 0.75, mirrorX: false, mirrorZ: false },
    Decoration: { panjang: 400, lebar: 200, tinggi: 3, kategori: 'Karpet', nama_dekorasi: 'Karpet Merah VIP' },
  }
  const fp = hitungFootprintItem(carpetItem)
  assert.equal(fp.effectiveW, 800)
  assert.equal(fp.effectiveH, 150)
  assert.equal(carpetItem.posisi_x, 600)
  assert.equal(carpetItem.posisi_y, 500)
  assert.equal(carpetItem.rotasi, 90)
  console.log('[PASS] Test C — Underlying 2D/3D transformation contract preserved without mutation')
}

// Test D — Other Decoration Types
{
  const tableSpec = computeTopDownCameraSpec({ x: 1.8, y: 0.75, z: 1.8 }, { x: 0, y: 0.375, z: 0 })
  assert.equal(tableSpec.canvasW, 384)
  assert.equal(tableSpec.canvasH, 384)

  const stageSpec = computeTopDownCameraSpec({ x: 6.0, y: 3.5, z: 2.0 }, { x: 0, y: 1.75, z: 0 })
  assert.equal(stageSpec.canvasW, 384)
  assert.equal(stageSpec.canvasH, 128)

  const chairSpec = computeTopDownCameraSpec({ x: 0.5, y: 0.9, z: 0.5 }, { x: 0, y: 0.45, z: 0 })
  assert.equal(chairSpec.canvasW, 384)
  assert.equal(chairSpec.canvasH, 384)

  const narrowBackdropSpec = computeTopDownCameraSpec({ x: 4.0, y: 2.5, z: 0.2 }, { x: 0, y: 1.25, z: 0 })
  assert.equal(narrowBackdropSpec.canvasW, 384)
  assert.equal(narrowBackdropSpec.canvasH, 48, 'Thin vertical backdrop clamps to readable 48px minimum thickness')

  assert.equal(isFlatFloorDecoration({ kategori: 'Meja', panjang: 180, lebar: 180, tinggi: 75 }), false)
  assert.equal(isFlatFloorDecoration({ kategori: 'Kursi', panjang: 50, lebar: 50, tinggi: 90 }), false)
  assert.equal(isFlatFloorDecoration({ kategori: 'Pelaminan', panjang: 600, lebar: 200, tinggi: 350 }), false)
  console.log('[PASS] Test D — Tables, stages, chairs, and narrow backdrops produce accurate top-down specs')
}

// Test E — Existing Catalog Compatibility (2D-only uploaded & private signed GLB)
{
  const layoutCanvasSrc = fs.readFileSync(path.resolve('src/components/editor/LayoutCanvas.vue'), 'utf8')
  const assetThumbSrc = fs.readFileSync(path.resolve('src/utils/workspace3d/AssetThumbnail.js'), 'utf8')
  assert.ok(layoutCanvasSrc.includes('d.gambar && !hasGlbModel(d)'), '2D-only uploaded images must remain preserved')
  assert.ok(
    assetThumbSrc.includes("dekorasi.visibility === 'private' && dekorasi.model_3d_signed_url") ||
      assetThumbSrc.includes("dekorasi?.visibility === 'private' && dekorasi?.model_3d_signed_url"),
    'Private GLB models must use signed URLs'
  )
  console.log('[PASS] Test E — 2D-only uploaded images and private signed GLB assets preserved')
}

console.log('\n========================================')
console.log('2D TOP-DOWN ASSET TESTS: 5/5 PASSED')
console.log('========================================')
