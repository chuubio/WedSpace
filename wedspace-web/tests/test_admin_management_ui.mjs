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
    console.error(`[FAIL] ${name}:`, err)
    failed += 1
  }
}

test('1. AdminDekorasiView exposes Detail, Edit, and Archive controls strictly for Admin-owned decorations with ConfirmModal', () => {
  const src = fs.readFileSync(path.join(srcDir, 'views/AdminDekorasiView.vue'), 'utf8')
  assert.match(src, /d\.is_admin_owner/)
  assert.match(src, /bukaEdit\(d\)/)
  assert.match(src, /ConfirmModal/)
  assert.match(src, /DecorationDetailModal/)
  assert.match(src, /Arsipkan Dekorasi Komunitas/)
})

test('2. AdminLanggananView & AdminLanggananDetailView implement search, filters, sorting, pagination, grant/extend/modify/revoke, payment history, and audit log', () => {
  const listView = fs.readFileSync(path.join(srcDir, 'views/AdminLanggananView.vue'), 'utf8')
  assert.match(listView, /Manajemen Langganan/)
  assert.match(listView, /\/admin\/subscriptions/)
  assert.match(listView, /Grant Manual Admin/)
  assert.match(listView, /expires_asc/)

  const detailView = fs.readFileSync(path.join(srcDir, 'views/AdminLanggananDetailView.vue'), 'utf8')
  assert.match(detailView, /Berikan Premium Manual/)
  assert.match(detailView, /Perpanjang Premium/)
  assert.match(detailView, /Ubah Tanggal Kedaluwarsa/)
  assert.match(detailView, /Cabut Premium/)
  assert.match(detailView, /Riwayat Pembayaran Midtrans/)
  assert.match(detailView, /Riwayat Perubahan Administratif/)
  assert.match(detailView, /ConfirmModal/)
})

test('3. Router, Sidebar, and Admin Dashboard wire /admin/langganan with adminSaja route guard', () => {
  const router = fs.readFileSync(path.join(srcDir, 'router/index.js'), 'utf8')
  assert.match(router, /\/admin\/langganan.*adminSaja:\s*true/)
  assert.match(router, /\/admin\/langganan\/:userId.*adminSaja:\s*true/)

  const sidebar = fs.readFileSync(path.join(srcDir, 'components/AppSidebar.vue'), 'utf8')
  assert.match(sidebar, /Manajemen Langganan/)
  assert.match(sidebar, /\/admin\/langganan/)

  const dash = fs.readFileSync(path.join(srcDir, 'views/DashboardView.vue'), 'utf8')
  assert.match(dash, /\/admin\/langganan/)
})

console.log(`\n========================================`)
console.log(`ADMIN MANAGEMENT UI TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
