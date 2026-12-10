/**
 * Frontend Verification Tests for Admin Community Catalog Decoration Creation.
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

test('1. AdminDekorasiView exposes "Tambah ke Katalog Komunitas" and reuses DecorationFormModal with isCommunityAdmin', () => {
  const adminView = fs.readFileSync(path.join(srcDir, 'views/AdminDekorasiView.vue'), 'utf8')
  assert.match(adminView, /Tambah ke Katalog Komunitas/)
  assert.match(adminView, /DecorationFormModal/)
  assert.match(adminView, /:is-community-admin="true"/)
  assert.match(adminView, /resolveDecorationImageUrl/)
})

test('2. DecorationFormModal supports isCommunityAdmin while keeping WO Private Catalog default unchanged', () => {
  const modal = fs.readFileSync(path.join(srcDir, 'components/DecorationFormModal.vue'), 'utf8')
  assert.match(modal, /isCommunityAdmin/)
  assert.match(modal, /Tambah Dekorasi Komunitas/)
  assert.match(modal, /Otomatis berstatus Private di Katalog Saya/)
})

test('3. KatalogKomunitasView & KatalogSayaView remain intact and use shared scope=community / scope=mine APIs', () => {
  const comm = fs.readFileSync(path.join(srcDir, 'views/KatalogKomunitasView.vue'), 'utf8')
  const saya = fs.readFileSync(path.join(srcDir, 'views/KatalogSayaView.vue'), 'utf8')
  assert.match(comm, /scope', 'community'/)
  assert.match(saya, /scope=mine/)
})

console.log(`\n========================================`)
console.log(`ADMIN COMMUNITY CATALOG FRONTEND TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
