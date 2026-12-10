/**
 * Suite Pengujian UI & State — Subscription Checkout, Snap Embedded, Contrast, & Order History.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formatIdr,
  buildAvailablePaymentMethods,
  buildPurchaseSummary,
  evaluateCheckoutReadiness,
  buildBenefitGroups,
  resolveOrderDisplayStatus,
  isTerminalPaymentStatus,
  isOrderActivePending,
  getPaymentStatusBadge,
  resolvePaymentMethodDisplay,
} from '../src/utils/subscriptionFlow.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(__dirname, '../src')
const langgananSrc = fs.readFileSync(path.join(srcDir, 'views/LanggananView.vue'), 'utf8')
const orderPanelSrc = fs.readFileSync(path.join(srcDir, 'components/SubscriptionOrderPanel.vue'), 'utf8')
const flowSrc = fs.readFileSync(path.join(srcDir, 'utils/subscriptionFlow.js'), 'utf8')

let passed = 0
let failed = 0

function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`[PASS] ${name}`)
  } catch (err) {
    failed += 1
    console.log(`[FAIL] ${name} -> ${err.message}`)
  }
}

const samplePricing = {
  currency: 'IDR',
  invoice_expiry_hours: 24,
  monthly: { configured: true, amount_idr: 79000 },
  yearly: { configured: true, amount_idr: 790000 },
}

const all10Config = {
  enabled: true,
  provider: 'midtrans',
  environment: 'sandbox',
  client_key: 'Mid-client-TEST',
  snap_js_url: 'https://app.sandbox.midtrans.com/snap/snap.js',
  payment_methods: [
    { code: 'other_qris', label: 'QRIS', category: 'qris' },
    { code: 'bca_va', label: 'BCA Virtual Account', category: 'va' },
    { code: 'bni_va', label: 'BNI Virtual Account', category: 'va' },
    { code: 'bri_va', label: 'BRI Virtual Account', category: 'va' },
    { code: 'permata_va', label: 'Permata Virtual Account', category: 'va' },
    { code: 'gopay', label: 'GoPay', category: 'ewallet' },
    { code: 'shopeepay', label: 'ShopeePay', category: 'ewallet' },
    { code: 'credit_card', label: 'Kartu Kredit / Debit', category: 'card' },
    { code: 'alfamart', label: 'Alfamart', category: 'retail' },
    { code: 'indomaret', label: 'Indomaret', category: 'retail' },
  ],
}

check('1. Invoice TIDAK dirender saat activeOrder null & instruksi hanya muncul saat providerReady', () => {
  assert.ok(langgananSrc.includes('v-if="!sub.adalahAdmin && (activeOrder || invoiceLoading || invoiceError)"'))
  assert.ok(orderPanelSrc.includes('v-else-if="invoice"'))
  assert.ok(orderPanelSrc.includes('v-else-if="providerReady"'))
})

check('2. Hanya section 01 dan 02 yang bernomor; nomor 03 dan 04 dihapus (Pesanan & Riwayat Pembayaran)', () => {
  assert.ok(langgananSrc.includes('01 / PILIH PAKET'))
  assert.ok(langgananSrc.includes('02 / METODE PEMBAYARAN'))
  assert.equal(langgananSrc.includes('03 /'), false)
  assert.equal(langgananSrc.includes('04 /'), false)
  assert.equal(langgananSrc.includes('Pesanan Berlangsung'), false)
  assert.ok(orderPanelSrc.includes('PESANAN {{ invoice.order_number }}'))
  assert.ok(langgananSrc.includes('Riwayat Pembayaran'))
})

check('3. Kartu Premium Bulanan dan Tahunan konsisten (bg-paper cream) tanpa card merah penuh', () => {
  const step01Start = langgananSrc.indexOf('01 / PILIH PAKET')
  const step02Start = langgananSrc.indexOf('02 / METODE PEMBAYARAN')
  const step01Block = langgananSrc.slice(step01Start, step02Start)
  const bgPaperMatches = step01Block.match(/bg-paper p-5 text-left/g) || []
  assert.equal(bgPaperMatches.length, 2, 'Both Monthly and Yearly cards must use identical bg-paper surface')
  assert.equal(step01Block.includes('bg-champagne/20'), false)
})

check('4. Semua heading section pada background dark burgundy menggunakan text-ivory (#FFF5E1) berkontras tinggi', () => {
  assert.ok(langgananSrc.includes('id="step-01-heading" class="font-heading mt-1 text-xl font-bold text-ivory'))
  assert.ok(langgananSrc.includes('id="step-02-heading" class="font-heading mt-1 text-xl font-bold text-ivory'))
  assert.ok(langgananSrc.includes('id="history-heading" class="font-heading text-2xl font-black tracking-tight text-ivory'))
})

check('5. Seluruh 10 metode aktif dari backend tampil & dapat dipilih, dan metode tidak aktif tidak tampil palsu', () => {
  const methods = buildAvailablePaymentMethods(all10Config)
  assert.equal(methods.length, 10)
  const disabled = buildAvailablePaymentMethods({ ...all10Config, enabled: false })
  assert.deepEqual(disabled, [])
  for (const m of methods) {
    const summary = buildPurchaseSummary({
      selectedBillingCycle: 'yearly',
      pricing: samplePricing,
      availableMethods: methods,
      selectedPaymentMethod: m.code,
    })
    assert.equal(summary.selectedMethod?.code, m.code)
    assert.equal(summary.annualSavings, 158000)
    const ready = evaluateCheckoutReadiness({
      selectedBillingCycle: 'yearly',
      selectedPaymentMethod: m.code,
      paymentConfig: all10Config,
      pricing: samplePricing,
      orderCreationLoading: false,
      pendingOrder: null,
    })
    assert.equal(ready.canSubmit, true)
  }
})

check('6. Konsep local_demo, SIMULASI DEMO, QR/VA palsu, & placeholder legal dihapus sepenuhnya dari UI', () => {
  const combined = langgananSrc + '\n' + orderPanelSrc + '\n' + flowSrc
  assert.equal(combined.includes('local_demo'), false)
  assert.equal(combined.includes('SIMULASI DEMO'), false)
  assert.equal(combined.includes('NOMOR VA SIMULASI'), false)
  assert.equal(combined.includes('TIDAK DAPAT DIPINDAI'), false)
  assert.equal(combined.includes('PERLU KONFIRMASI PEMILIK'), false)
  assert.equal(combined.includes('Stage 14'), false)
})

check('7. Card Pesanan menampilkan layout RUNUT (QR 220x220 murni, countdown, PERIKSA STATUS, BATALKAN PESANAN, guard providerReady)', () => {
  assert.ok(orderPanelSrc.includes('h-[220px] w-[220px]'))
  assert.ok(orderPanelSrc.includes('SCAN QRIS UNTUK MEMBAYAR'))
  assert.ok(orderPanelSrc.includes('QRIS BERLAKU SELAMA:'))
  assert.ok(orderPanelSrc.includes('PERIKSA STATUS'))
  assert.ok(orderPanelSrc.includes('BATALKAN PESANAN'))
  assert.ok(orderPanelSrc.includes('STATUS DIPERIKSA OTOMATIS SETIAP 10 DETIK'))
  assert.ok(orderPanelSrc.includes('v-else-if="providerReady"'))
})

check('8. Section Pesanan TIDAK otomatis muncul sebelum pengguna menekan BELI (atau klik Detail di Riwayat)', () => {
  const muatStart = langgananSrc.indexOf('async function muat()')
  const muatEnd = langgananSrc.indexOf('async function muatRiwayat', muatStart)
  const muatBlock = langgananSrc.slice(muatStart, muatEnd)
  assert.equal(muatBlock.includes('muatDetailPesananInline'), false)
})

check('9. Riwayat Pembayaran memiliki tipografi terbaca, responsif mobile, tanpa tombol hapus, & buka detail inline', () => {
  assert.ok(langgananSrc.includes('text-lg font-bold text-burgundy'))
  assert.ok(langgananSrc.includes('text-sm text-muted'))
  assert.ok(langgananSrc.includes('md:hidden'))
  assert.equal(langgananSrc.includes('Hapus Riwayat'), false)
  assert.ok(langgananSrc.includes('muatDetailPesananInline(ord.order_number, { scroll: true'))
})

check('10. ZERO Snap popup / Snap Embedded / Snap redirect pada halaman Langganan; memakai Core API murni & benefit tertutup default', () => {
  assert.equal(langgananSrc.includes('openMidtransSnapPay'), false, 'No Snap popup allowed')
  assert.equal(langgananSrc.includes('embedMidtransSnap'), false, 'No Snap Embedded allowed')
  assert.equal(langgananSrc.includes('midtransSnap'), false, 'No Snap.js loader import in LanggananView')
  assert.equal(orderPanelSrc.includes('ws-snap-embed-container'), false, 'No Snap container in SubscriptionOrderPanel')
  assert.ok(langgananSrc.includes('sub.buatPembayaranCore('))
  assert.ok(langgananSrc.includes('sub.muatInstruksiPembayaran('))
  assert.ok(langgananSrc.includes('sub.periksaStatusMidtrans('))
  assert.ok(langgananSrc.includes('const expandedBenefits = ref(false)'))
  assert.equal(buildBenefitGroups().length, 5)
  assert.equal(formatIdr(79000).replace(/\u00a0/g, ' '), 'Rp 79.000')
})

check('11. Bug B Regression: Permata & BCA VA labels sinkron dari transaksi tersimpan tanpa fallback BCA palsu', () => {
  const permata = resolvePaymentMethodDisplay({
    instruction: {
      payment_method: 'permata_va',
      provider_payment_type: 'permata',
      bank_name: 'PERMATA',
      instruction_type: 'va',
    },
    selectedPaymentMethod: { code: 'bca_va', label: 'BCA Virtual Account', category: 'va' },
  })
  assert.equal(permata.upperLabel, 'PERMATA VIRTUAL ACCOUNT')
  assert.equal(permata.vaHeading, 'PERMATA VIRTUAL ACCOUNT')
  assert.equal(permata.bankLabel, 'PERMATA')
  assert.equal(permata.vaHeading.includes('BCA'), false)

  const bca = resolvePaymentMethodDisplay({
    instruction: {
      payment_method: 'bca_va',
      provider_payment_type: 'bank_transfer',
      bank_name: 'BCA',
      instruction_type: 'va',
    },
    selectedPaymentMethod: { code: 'permata_va', label: 'Permata Virtual Account', category: 'va' },
  })
  assert.equal(bca.upperLabel, 'BCA VIRTUAL ACCOUNT')
  assert.equal(bca.vaHeading, 'BCA VIRTUAL ACCOUNT')
  assert.equal(bca.bankLabel, 'BCA')

  const unknownBank = resolvePaymentMethodDisplay({
    instruction: { instruction_type: 'va' },
    selectedPaymentMethod: null,
  })
  assert.equal(unknownBank.vaHeading.includes('BCA'), false)
})

check('12. Bug A/C/D Regression: Status display, terminal state, & active-order filtering konsisten', () => {
  const futureIso = new Date(Date.now() + 3600 * 1000).toISOString()
  const settledOrder = {
    status: 'pending',
    invoice_status: 'pending',
    provider_status: 'settlement',
    display_payment_status: 'success',
    expires_at: futureIso,
  }
  assert.equal(resolveOrderDisplayStatus(settledOrder), 'success')
  assert.equal(isTerminalPaymentStatus('success'), true)
  assert.equal(isOrderActivePending(settledOrder), false)
  assert.equal(getPaymentStatusBadge(settledOrder).label, 'BERHASIL')

  const cancelledStaleTxOrder = {
    status: 'cancelled',
    provider_status: 'pending',
    expires_at: futureIso,
  }
  assert.equal(resolveOrderDisplayStatus(cancelledStaleTxOrder), 'cancelled')
  assert.equal(isOrderActivePending(cancelledStaleTxOrder), false)
  assert.equal(getPaymentStatusBadge(cancelledStaleTxOrder).label, 'DIBATALKAN')

  const challengeOrder = {
    status: 'pending',
    provider_status: 'capture_challenge',
    expires_at: futureIso,
  }
  assert.equal(resolveOrderDisplayStatus(challengeOrder), 'verifying')
  assert.notEqual(resolveOrderDisplayStatus(challengeOrder), 'success')

  const pendingOrder = {
    status: 'pending',
    provider_status: 'pending',
    display_payment_status: 'pending',
    expires_at: futureIso,
  }
  assert.equal(isOrderActivePending(pendingOrder), true)
  assert.equal(getPaymentStatusBadge(pendingOrder).label, 'MENUNGGU PEMBAYARAN')
})

check('13. Stage 14 Frontend Sync: pembayaran terverifikasi memicu refresh langganan backend (sub.muat(true)) & status refund/chargeback ditangani', () => {
  assert.ok(langgananSrc.includes('await Promise.all([sub.muatPesanan(1), sub.muat(true)])'))
  assert.equal(resolveOrderDisplayStatus({ status: 'failed', provider_status: 'refund' }), 'failed')
  assert.equal(resolveOrderDisplayStatus({ status: 'failed', provider_status: 'chargeback' }), 'failed')
  assert.equal(isOrderActivePending({ status: 'failed', provider_status: 'refund' }), false)
})

console.log(`\nSubscription Checkout & UX Fix Summary: ${passed}/${passed + failed} passed`)
if (failed > 0) process.exit(1)
