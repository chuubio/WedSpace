<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  formatIdr,
  resolveOrderDisplayStatus,
  isTerminalPaymentStatus,
  isOrderActivePending,
  getPaymentStatusBadge,
  resolvePaymentMethodDisplay,
} from '../utils/subscriptionFlow'

const props = defineProps({
  invoice: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  errorMessage: { type: String, default: '' },
  selectedPaymentMethod: { type: Object, default: null },
  officialInstruction: { type: Object, default: null },
  paymentLoading: { type: Boolean, default: false },
  paymentError: { type: String, default: '' },
  checkingStatus: { type: Boolean, default: false },
  methodSwitchBlockedNote: { type: String, default: '' },
  memproses: { type: Boolean, default: false },
  paymentFeedback: { type: Object, default: null },
})

const emit = defineEmits(['batalkan', 'periksa-status', 'muat-pembayaran', 'muat-ulang', 'tutup'])

const nowMs = ref(Date.now())
const copiedCode = ref(false)
let tickTimer = null
let autoPollTimer = null

const effectiveExpiryIso = computed(
  () => props.officialInstruction?.expires_at || props.invoice?.expires_at || null
)

const effectiveDisplayStatus = computed(() =>
  resolveOrderDisplayStatus(props.invoice, props.officialInstruction)
)

const isTerminalStatus = computed(() => isTerminalPaymentStatus(effectiveDisplayStatus.value))

const invoiceMasihBerlaku = computed(() =>
  isOrderActivePending(props.invoice, props.officialInstruction, nowMs.value)
)

const officialQrSrc = computed(
  () => props.officialInstruction?.qr_data_url || props.officialInstruction?.qr_code_url || ''
)
const officialVaNumber = computed(() => String(props.officialInstruction?.va_number || '').trim())
const officialPaymentCode = computed(() => String(props.officialInstruction?.payment_code || '').trim())
const officialDeeplinkUrl = computed(() => String(props.officialInstruction?.payment_url || '').trim())
const officialPayNumber = computed(() => officialVaNumber.value || officialPaymentCode.value || '')

// Hanya render instruksi pembayaran setelah transaksi Midtrans Core API benar-benar berhasil dibuat DAN masih aktif pending
const providerReady = computed(
  () =>
    invoiceMasihBerlaku.value &&
    !isTerminalStatus.value &&
    !props.paymentError &&
    Boolean(officialQrSrc.value || officialPayNumber.value || officialDeeplinkUrl.value)
)

const hasProviderOrderId = computed(() => Boolean(props.officialInstruction?.provider_order_id))

const remainingText = computed(() => {
  if (!effectiveExpiryIso.value) return '00:00'
  const diffSec = Math.max(0, Math.floor((new Date(effectiveExpiryIso.value).getTime() - nowMs.value) / 1000))
  const hours = Math.floor(diffSec / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  const secs = diffSec % 60
  const pad = (n) => String(n).padStart(2, '0')
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
})

const labelPaketSingkat = computed(() => {
  const c = props.invoice?.item?.billing_cycle
  return c === 'yearly' ? 'PREMIUM TAHUNAN' : 'PREMIUM BULANAN'
})

const labelPaketNatural = computed(() => {
  const c = props.invoice?.item?.billing_cycle
  return c === 'yearly' ? 'Premium Tahunan' : 'Premium Bulanan'
})

const resolvedMethod = computed(() =>
  resolvePaymentMethodDisplay({
    instruction: props.officialInstruction,
    selectedPaymentMethod: props.selectedPaymentMethod,
    order: props.invoice,
  })
)

const labelMetodeSingkat = computed(() => resolvedMethod.value.upperLabel)
const labelVaHeading = computed(() => resolvedMethod.value.vaHeading)

const isQris = computed(() => resolvedMethod.value.category === 'qris')
const isVa = computed(() => resolvedMethod.value.category === 'va')
const isEwallet = computed(() => resolvedMethod.value.category === 'ewallet')
const isRetail = computed(() => resolvedMethod.value.category === 'retail')

const timerHeading = computed(() => {
  if (isQris.value) return 'QRIS BERLAKU SELAMA:'
  if (isVa.value) return 'VIRTUAL ACCOUNT BERLAKU SELAMA:'
  if (isRetail.value) return 'KODE PEMBAYARAN BERLAKU SELAMA:'
  return 'BATAS WAKTU PEMBAYARAN:'
})

const instructionHeading = computed(() => {
  if (isQris.value) return 'PINDAI KODE QRIS DENGAN APLIKASI E-WALLET ATAU MOBILE BANKING ANDA.'
  if (isVa.value) return `TRANSFER KE ${labelVaHeading.value} SEBELUM BATAS WAKTU BERAKHIR.`
  if (isEwallet.value) return `SELESAIKAN PEMBAYARAN MELALUI APLIKASI ${labelMetodeSingkat.value} ANDA.`
  if (isRetail.value) return `TUNJUKKAN KODE PEMBAYARAN DI KASIR ${labelMetodeSingkat.value} SEBELUM BATAS WAKTU.`
  return 'SELESAIKAN OTENTIKASI PEMBAYARAN KARTU ANDA.'
})

const statusMeta = computed(() => {
  if (
    effectiveDisplayStatus.value === 'pending' &&
    !invoiceMasihBerlaku.value &&
    effectiveExpiryIso.value
  ) {
    return getPaymentStatusBadge('expired')
  }
  return getPaymentStatusBadge(effectiveDisplayStatus.value)
})

function formatExpiryCaps(iso) {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d
    .toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    .toUpperCase()
}

async function salinNomorResmi() {
  if (!officialPayNumber.value) return
  try {
    await navigator.clipboard.writeText(officialPayNumber.value)
    copiedCode.value = true
    setTimeout(() => {
      copiedCode.value = false
    }, 2000)
  } catch {
    copiedCode.value = false
  }
}

function startTimers() {
  stopTimers()
  tickTimer = setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
  autoPollTimer = setInterval(() => {
    if (invoiceMasihBerlaku.value && hasProviderOrderId.value && props.invoice?.order_number && !props.checkingStatus) {
      emit('periksa-status', props.invoice.order_number, { silent: true })
    }
  }, 10000)
}

function stopTimers() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
  if (autoPollTimer) {
    clearInterval(autoPollTimer)
    autoPollTimer = null
  }
}

watch(
  [() => props.invoice?.order_number, invoiceMasihBerlaku],
  ([, aktif]) => {
    nowMs.value = Date.now()
    if (aktif) {
      startTimers()
    } else {
      stopTimers()
    }
  },
  { immediate: true }
)

onMounted(() => {
  if (invoiceMasihBerlaku.value) {
    startTimers()
  }
})

onBeforeUnmount(stopTimers)
</script>

<template>
  <div class="ws-paper-card ws-inline-invoice-shell overflow-hidden border border-burgundy/25">
    <!-- Loading Invoice -->
    <div v-if="loading" class="p-8 text-center text-sm text-muted">
      <i class="fa-solid fa-spinner fa-spin mr-2 text-burgundy"></i>Memuat pesanan…
    </div>

    <!-- Error Invoice -->
    <div v-else-if="errorMessage && !invoice" class="p-6 text-center">
      <p class="text-sm font-medium text-crimson">{{ errorMessage }}</p>
      <button type="button" class="ws-btn-paper mt-3 px-4 py-2 text-xs font-bold uppercase tracking-wider" @click="emit('muat-ulang')">
        Coba Lagi
      </button>
    </div>

    <!-- Card Pesanan (Pure Midtrans Core API — ZERO Snap popup / embed) -->
    <div v-else-if="invoice" class="ws-inline-invoice-printable px-6 py-6 text-burgundy sm:px-8 sm:py-7">
      <!-- 1. Header Order & 2. Divider -->
      <div class="flex flex-wrap items-start justify-between gap-4 border-b border-burgundy/15 pb-5">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <p class="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-crimson">
              PESANAN {{ invoice.order_number }}
            </p>
            <span
              v-if="officialInstruction?.environment === 'sandbox' || invoice?.environment === 'sandbox'"
              class="rounded-[2px] border border-amber-700/35 bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-900"
            >
              MODE SIMULASI SANDBOX
            </span>
          </div>
          <h2 class="font-heading mt-1.5 text-[20px] font-black uppercase leading-snug tracking-tight text-burgundy sm:text-[23px]">
            {{ labelPaketSingkat }} · {{ labelMetodeSingkat }} · {{ formatIdr(invoice.amount).toUpperCase() }}
          </h2>
        </div>

        <div class="flex items-center gap-2">
          <span
            :class="['rounded-[2px] px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em]', statusMeta.kelas]"
          >
            {{ statusMeta.label }}
          </span>
          <button
            v-if="!invoiceMasihBerlaku"
            type="button"
            class="ws-no-print rounded-[2px] border border-burgundy/25 px-2.5 py-1.5 text-xs font-bold text-burgundy hover:bg-champagne"
            aria-label="Tutup detail pesanan"
            @click="emit('tutup')"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>

      <!-- Catatan Penggantian Metode -->
      <p
        v-if="methodSwitchBlockedNote"
        class="ws-no-print mt-4 rounded-[2px] border border-burgundy/25 bg-champagne/70 px-4 py-2.5 text-xs font-medium text-burgundy"
      >
        {{ methodSwitchBlockedNote }}
      </p>

      <!-- Umpan Balik Ringkas -->
      <p
        v-if="paymentFeedback && paymentFeedback.pesan"
        :class="[
          'ws-no-print mt-4 rounded-[2px] border px-4 py-2.5 text-xs font-medium',
          paymentFeedback.tipe === 'error'
            ? 'border-crimson/35 bg-crimson/10 text-crimson'
            : paymentFeedback.tipe === 'warning'
              ? 'border-burgundy/25 bg-champagne text-burgundy'
              : 'border-burgundy/20 bg-burgundy-deep text-ivory',
        ]"
      >
        {{ paymentFeedback.pesan }}
      </p>

      <!-- Error Provider: pesan singkat, tanpa placeholder QR/VA, tidak menyatakan pembayaran siap -->
      <div
        v-if="invoiceMasihBerlaku && paymentError"
        class="ws-no-print mt-6 rounded-[3px] border border-crimson/35 bg-crimson/10 p-4 text-sm text-crimson"
      >
        <p class="font-semibold">{{ paymentError }}</p>
        <button
          type="button"
          class="ws-btn-cherry mt-3 px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider"
          :disabled="paymentLoading || memproses"
          @click="emit('muat-pembayaran', invoice.order_number)"
        >
          Coba Lagi
        </button>
      </div>

      <!-- Loading Provider -->
      <div
        v-else-if="invoiceMasihBerlaku && paymentLoading && !providerReady"
        class="ws-no-print mt-6 flex min-h-[140px] items-center justify-center border border-burgundy/15 bg-champagne/30 p-6 text-sm text-burgundy"
      >
        <i class="fa-solid fa-spinner fa-spin mr-2 text-crimson"></i>Menyiapkan instruksi pembayaran…
      </div>

      <!-- 3. Payment Instruction Area & 4. Countdown, Amount, Status, Expiry -->
      <div v-else-if="providerReady" class="mt-6 flex flex-col items-start gap-7 md:flex-row md:items-start">
        <!-- QR Resmi (QRIS atau E-Wallet QR) — murni 220x220 tanpa pinggiran QRIS -->
        <div v-if="officialQrSrc" class="w-full shrink-0 md:w-[220px]">
          <p class="mb-2.5 text-center font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
            {{ isQris ? 'SCAN QRIS UNTUK MEMBAYAR' : `SCAN QR ${labelMetodeSingkat}` }}
          </p>
          <div class="mx-auto flex h-[220px] w-[220px] items-center justify-center bg-[#FFFFFF] p-3 shadow-xs">
            <img :src="officialQrSrc" :alt="labelMetodeSingkat" class="h-full w-full object-contain" />
          </div>
        </div>

        <!-- Kolom Kanan: Countdown, VA/Kode/Deeplink Resmi, Amount, Status, Expiry -->
        <div class="min-w-0 flex-1 space-y-4">
          <div class="inline-block border border-burgundy/25 bg-champagne/40 px-5 py-3">
            <p class="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
              {{ timerHeading }}
            </p>
            <p class="mt-1 font-mono text-[32px] font-black leading-none tracking-wider text-burgundy tabular-nums">
              {{ remainingText }}
            </p>
          </div>

          <!-- Virtual Account Resmi: Nama Bank + Nomor VA Besar + Tombol Salin -->
          <div v-if="officialVaNumber" class="space-y-2">
            <p class="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
              {{ labelVaHeading }}
            </p>
            <div class="flex flex-wrap items-center gap-3">
              <span class="border border-burgundy/25 bg-champagne/40 px-4 py-2.5 font-mono text-2xl font-black tracking-widest text-burgundy sm:text-[26px]">
                {{ officialVaNumber }}
              </span>
              <button
                type="button"
                class="border border-burgundy/35 bg-paper px-4 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-burgundy hover:bg-champagne"
                @click="salinNomorResmi"
              >
                <i :class="['mr-1.5 fa-solid', copiedCode ? 'fa-check' : 'fa-copy']"></i>
                {{ copiedCode ? 'TERSALIN' : 'SALIN NOMOR' }}
              </button>
            </div>
          </div>

          <!-- Retail Resmi (Alfamart / Indomaret): Nama Gerai + Kode Pembayaran Besar + Tombol Salin -->
          <div v-else-if="officialPaymentCode" class="space-y-2">
            <p class="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
              KODE PEMBAYARAN {{ labelMetodeSingkat }}
            </p>
            <div class="flex flex-wrap items-center gap-3">
              <span class="border border-burgundy/25 bg-champagne/40 px-4 py-2.5 font-mono text-2xl font-black tracking-widest text-burgundy sm:text-[26px]">
                {{ officialPaymentCode }}
              </span>
              <button
                type="button"
                class="border border-burgundy/35 bg-paper px-4 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-burgundy hover:bg-champagne"
                @click="salinNomorResmi"
              >
                <i :class="['mr-1.5 fa-solid', copiedCode ? 'fa-check' : 'fa-copy']"></i>
                {{ copiedCode ? 'TERSALIN' : 'SALIN KODE' }}
              </button>
            </div>
          </div>

          <!-- E-Wallet Deeplink / 3DS URL Resmi (hanya bila diberikan Midtrans) -->
          <div v-if="officialDeeplinkUrl" class="pt-1">
            <a
              :href="officialDeeplinkUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="ws-btn-cherry inline-flex items-center px-5 py-2.5 font-mono text-xs font-bold uppercase tracking-wider"
            >
              <i class="fa-solid fa-arrow-up-right-from-square mr-2"></i>
              {{ isEwallet ? `BUKA APLIKASI ${labelMetodeSingkat}` : 'LANJUTKAN VERIFIKASI 3DS' }}
            </a>
          </div>

          <p class="text-[13px] font-extrabold uppercase leading-relaxed tracking-[0.04em] text-burgundy sm:text-[14px]">
            {{ instructionHeading }}
          </p>

          <p class="text-[14px] text-burgundy/90">
            Nominal pembayaran:
            <strong class="font-bold text-burgundy">{{ formatIdr(invoice.amount) }}</strong>
            untuk
            <strong class="font-bold text-burgundy">{{ labelPaketNatural }}</strong>.
          </p>

          <div class="space-y-1 font-mono text-[12px] uppercase tracking-[0.08em]">
            <p class="text-muted">
              STATUS: <strong class="font-bold text-burgundy">{{ statusMeta.label }}</strong>
            </p>
            <p class="text-muted">
              BERLAKU SAMPAI {{ formatExpiryCaps(effectiveExpiryIso) }}
            </p>
          </div>
        </div>
      </div>

      <!-- Pesanan Non-Pending (Berhasil / Dibatalkan / Gagal / Kedaluwarsa) -->
      <div v-else-if="!invoiceMasihBerlaku" class="mt-5 space-y-2 text-sm text-burgundy/90">
        <p>
          Nominal pembayaran:
          <strong class="font-bold text-burgundy">{{ formatIdr(invoice.amount) }}</strong>
          untuk
          <strong class="font-bold text-burgundy">{{ labelPaketNatural }}</strong>.
        </p>
        <p class="font-mono text-xs uppercase tracking-[0.08em] text-muted">
          <template v-if="effectiveDisplayStatus === 'success'">
            PEMBAYARAN BERHASIL PADA {{ formatExpiryCaps(invoice.paid_at || invoice.payment_verified_at || officialInstruction?.payment_verified_at) }}
          </template>
          <template v-else-if="effectiveDisplayStatus === 'cancelled'">
            DIBATALKAN PADA {{ formatExpiryCaps(invoice.cancelled_at || invoice.payment_verified_at) }}
          </template>
          <template v-else-if="effectiveDisplayStatus === 'failed'">
            PEMBAYARAN GAGAL / DITOLAK
          </template>
          <template v-else-if="effectiveDisplayStatus === 'verifying'">
            PEMBAYARAN SEDANG MENUNGGU VERIFIKASI PENYEDIA
          </template>
          <template v-else>
            KEDALUWARSA PADA {{ formatExpiryCaps(invoice.expired_at || effectiveExpiryIso) }}
          </template>
        </p>
      </div>

      <!-- 5. Divider -> 6. Periksa Status & Batalkan Pesanan -> 7. Auto Refresh 10 Detik -->
      <div
        v-if="invoiceMasihBerlaku"
        class="ws-no-print mt-7 flex flex-col gap-3 border-t border-burgundy/15 pt-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex flex-wrap items-center gap-3">
          <button
            v-if="hasProviderOrderId"
            type="button"
            class="border border-burgundy/35 bg-paper px-4 py-2.5 font-mono text-[12px] font-bold uppercase tracking-[0.1em] text-burgundy transition-colors hover:bg-champagne disabled:opacity-50"
            :disabled="checkingStatus || memproses"
            @click="emit('periksa-status', invoice.order_number, { silent: false })"
          >
            <i :class="['mr-2 fa-solid fa-rotate', checkingStatus ? 'fa-spin' : '']"></i>PERIKSA STATUS
          </button>

          <button
            type="button"
            class="border border-crimson/45 bg-paper px-4 py-2.5 font-mono text-[12px] font-bold uppercase tracking-[0.1em] text-crimson transition-colors hover:bg-crimson hover:text-ivory disabled:opacity-50"
            :disabled="memproses || paymentLoading"
            @click="emit('batalkan', invoice.order_number)"
          >
            <i class="fa-solid fa-xmark mr-2"></i>BATALKAN PESANAN
          </button>
        </div>

        <p v-if="hasProviderOrderId" class="font-mono text-[11px] uppercase tracking-[0.1em] text-muted">
          STATUS DIPERIKSA OTOMATIS SETIAP 10 DETIK
        </p>
      </div>
    </div>
  </div>
</template>
