import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const estimasiPath = path.resolve('src/views/EstimasiView.vue')
const routerPath = path.resolve('src/router/index.js')

const estimasiSrc = fs.readFileSync(estimasiPath, 'utf8')
const routerSrc = fs.readFileSync(routerPath, 'utf8')

// 1. Ensure /katalog/saya route exists and broken /katalog-saya is absent
assert.ok(routerSrc.includes("path: '/katalog/saya'"), 'Router must register /katalog/saya')
assert.ok(!estimasiSrc.includes('to="/katalog-saya"'), 'EstimasiView must not link to broken /katalog-saya route')
const katalogLinks = estimasiSrc.match(/to="\/katalog\/saya"/g) || []
assert.ok(katalogLinks.length >= 3, `Expected /katalog/saya link in summary, desktop table, and mobile cards (found ${katalogLinks.length})`)

// 2. Ensure jumlah_item_tanpa_harga from backend ringkasan is surfaced
assert.ok(estimasiSrc.includes('ringkasan.value.jumlah_item_tanpa_harga'), 'EstimasiView must read ringkasan.jumlah_item_tanpa_harga')
assert.ok(estimasiSrc.includes('jumlahItemTanpaHarga > 0'), 'EstimasiView must conditionally render unpriced item summary')

// 3. Ensure unpriced subtotal renders "Belum ditetapkan" instead of Rp0 in both desktop and mobile views
const belumMatches = estimasiSrc.match(/Belum ditetapkan/g) || []
assert.ok(belumMatches.length >= 4, `Expected "Belum ditetapkan" in desktop/mobile unit price and subtotal cells (found ${belumMatches.length})`)

// 4. Ensure totalEstimasi uses backend ringkasan.total_estimasi (no independent frontend recomputation)
assert.ok(estimasiSrc.includes('ringkasan.value.total_estimasi ?? dataEstimasi.value?.total_estimasi'), 'Frontend must treat backend total_estimasi as authoritative')

console.log('[PASS] EstimasiView.vue regression checks: 4/4 passed')
