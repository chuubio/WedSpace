import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  resolveGlbUrl,
  hasGlbModel,
  hasProceduralGeometry,
  buildAssetThumbnailCacheKey,
  getCachedAsset3DThumbnail,
  clearAssetThumbnailCache,
} from '../src/utils/workspace3d/AssetThumbnail.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(__dirname, '../src')

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    console.log(`[PASS] ${name}`)
    passed += 1
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err)
    failed += 1
  }
}

test('1. resolveGlbUrl & hasGlbModel handle library GLB, Admin public upload, and WO private signed upload', () => {
  const libDek = {
    id: 1,
    model_3d_source: 'library',
    Model3DLibrary: { file_path: '/uploads/library/pelaminan_floral_elegan.glb' },
  }
  assert.equal(hasGlbModel(libDek), true)
  assert.ok(resolveGlbUrl(libDek).endsWith('/uploads/library/pelaminan_floral_elegan.glb'))

  const adminUpload = {
    id: 50,
    visibility: 'public',
    created_by_user_id: null,
    model_3d_source: 'upload',
    model_3d: '/uploads/model/1796838219807-301556646.glb',
  }
  assert.equal(hasGlbModel(adminUpload), true)
  assert.ok(resolveGlbUrl(adminUpload).endsWith('/uploads/model/1796838219807-301556646.glb'))

  const woPrivate = {
    id: 51,
    visibility: 'private',
    created_by_user_id: 7,
    model_3d_source: 'upload',
    model_3d: '/uploads/model/private_chair.glb',
    model_3d_signed_url: '/uploads/model/private_chair.glb?mt=short_lived_sig',
  }
  assert.equal(hasGlbModel(woPrivate), true)
  const privateUrl = resolveGlbUrl(woPrivate)
  assert.ok(privateUrl.includes('?mt=short_lived_sig'))
  assert.ok(!privateUrl.includes('?token='))
})

test('2. buildAssetThumbnailCacheKey strips volatile ?mt= query and invalidates on updated_at or path change', () => {
  const a1 = {
    id: 51,
    visibility: 'private',
    model_3d_source: 'upload',
    model_3d: '/uploads/model/private_chair.glb',
    model_3d_signed_url: '/uploads/model/private_chair.glb?mt=sig1',
    updated_at: '2026-12-09T10:00:00Z',
  }
  const a2 = {
    ...a1,
    model_3d_signed_url: '/uploads/model/private_chair.glb?mt=sig2',
  }
  const a3 = {
    ...a1,
    updated_at: '2026-12-09T11:00:00Z',
  }
  assert.equal(
    buildAssetThumbnailCacheKey('glb3d', a1),
    buildAssetThumbnailCacheKey('glb3d', a2),
    'Refreshing ?mt= must not bust thumbnail cache'
  )
  assert.notEqual(
    buildAssetThumbnailCacheKey('glb3d', a1),
    buildAssetThumbnailCacheKey('glb3d', a3),
    'Updating asset timestamp must invalidate cache key'
  )
})

test('3. hasProceduralGeometry accurately distinguishes procedural assets from preview-less records', () => {
  assert.equal(
    hasProceduralGeometry({ kategori: 'Pelaminan', panjang: 400, lebar: 200, tinggi: 250 }),
    true
  )
  assert.equal(
    hasProceduralGeometry({ kategori: '', panjang: 0, lebar: 0, tinggi: 0 }),
    false
  )
  assert.equal(hasProceduralGeometry(null), false)
})

test('4. Cache helpers start empty and clear cleanly', () => {
  clearAssetThumbnailCache()
  assert.equal(
    getCachedAsset3DThumbnail({ model_3d_source: 'upload', model_3d: '/uploads/model/1796838219807-301556646.glb' }),
    ''
  )
})

test('5. All catalog, modal, workspace 3D, and recommendation views reuse shared DecorationThumbnail component', () => {
  const files = [
    'components/DecorationCard.vue',
    'views/AdminDekorasiView.vue',
    'components/DecorationDetailModal.vue',
    'components/workspace3d/LeftPanel3D.vue',
    'components/RecommendationPanel.vue',
    'components/editor/SavedRecommendationPanel.vue',
  ]
  for (const rel of files) {
    const src = fs.readFileSync(path.join(srcDir, rel), 'utf8')
    assert.match(src, /DecorationThumbnail/, `${rel} must use shared DecorationThumbnail component`)
  }
  const thumbComp = fs.readFileSync(path.join(srcDir, 'components/DecorationThumbnail.vue'), 'utf8')
  assert.match(thumbComp, /loadAsset3DThumbnail/)
  assert.match(thumbComp, /renderAssetThumbnail/)
  assert.match(thumbComp, /IntersectionObserver/)
  assert.match(thumbComp, /Pratinjau belum tersedia/)
})

console.log(`\n========================================`)
console.log(`CATALOG THUMBNAIL TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
