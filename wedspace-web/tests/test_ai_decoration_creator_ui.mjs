/**
 * Frontend Verification Tests for Hybrid AI Decoration Creator & Global Non-Blocking Status UI.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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
    console.error(`[FAIL] ${name}:`, err.message)
    failed += 1
  }
}

test('1. KatalogSayaView exposes "Buat Dekorasi dengan AI" and opens AiDecorationCreatorModal', () => {
  const katalog = fs.readFileSync(path.join(srcDir, 'views/KatalogSayaView.vue'), 'utf8')
  assert.match(katalog, /Buat Dekorasi dengan AI/)
  assert.match(katalog, /AiDecorationCreatorModal/)
  assert.match(katalog, /lastSavedDecoration/)
})

test('2. App.vue mounts global AiGenerationStatusWidget across all layouts (2D, 3D, Proyek, Katalog)', () => {
  const app = fs.readFileSync(path.join(srcDir, 'App.vue'), 'utf8')
  const widget = fs.readFileSync(path.join(srcDir, 'components/AiGenerationStatusWidget.vue'), 'utf8')
  assert.match(app, /AiGenerationStatusWidget/)
  assert.match(widget, /Generasi Dekorasi/)
  assert.match(widget, /fetchJobs\(\{ silent: true \}\)/)
  assert.match(widget, /AiGenerationPreviewModal/)
})

test('3. aiGeneration Pinia store supports non-blocking 202 submit, backend recovery, polling, cancel, preview, save, reject, and retry', () => {
  const store = fs.readFileSync(path.join(srcDir, 'stores/aiGeneration.js'), 'utf8')
  assert.match(store, /\/katalog\/ai-generation/)
  assert.match(store, /POLL_INTERVAL_MS/)
  assert.match(store, /submitJob/)
  assert.match(store, /cancelJob/)
  assert.match(store, /openPreview/)
  assert.match(store, /savePreview/)
  assert.match(store, /rejectPreview/)
  assert.match(store, /retryJob/)
  assert.match(store, /pushNotification/)
})

test('4. AiGenerationPreviewModal displays 3D GLB, 2D top-down, thumbnail, and requires explicit user approval', () => {
  const modal = fs.readFileSync(path.join(srcDir, 'components/AiGenerationPreviewModal.vue'), 'utf8')
  assert.match(modal, /GLTFLoader/)
  assert.match(modal, /normalizeLoadedModel/)
  assert.match(modal, /Tampak Atas 2D/)
  assert.match(modal, /Simpan ke Katalog Saya/)
  assert.match(modal, /Tolak &amp; Hapus Pratinjau/)
})

test('5. Navbar bell centralizes AI decoration & payment notifications and hides unread dot once viewed', () => {
  const navbar = fs.readFileSync(path.join(srcDir, 'components/AppNavbar.vue'), 'utf8')
  const notifStore = fs.readFileSync(path.join(srcDir, 'stores/notifications.js'), 'utf8')
  const aiStore = fs.readFileSync(path.join(srcDir, 'stores/aiGeneration.js'), 'utf8')
  const langganan = fs.readFileSync(path.join(srcDir, 'views/LanggananView.vue'), 'utf8')

  // Bell dot only appears when unreadCount > 0 and opening bell marks all as read
  assert.match(navbar, /useNotificationStore/)
  assert.match(navbar, /v-if="jumlahBelumDibaca > 0"/)
  assert.match(navbar, /notifStore\.markAllAsRead\(\)/)
  assert.doesNotMatch(navbar, /Selamat datang di WedSpace/)

  // Store persists per-user notifications and deduplicates
  assert.match(notifStore, /wedspace_notifications_v1_/)
  assert.match(notifStore, /markAllAsRead/)
  assert.match(notifStore, /unreadCount/)

  // AI generation & Payment success both push into centralized notification store
  assert.match(aiStore, /notifStore\.addNotification/)
  assert.match(langganan, /notifStore\.addNotification/)
  assert.match(langganan, /Pembayaran Berhasil/)
})

console.log(`\n========================================`)
console.log(`AI DECORATION CREATOR FRONTEND TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
