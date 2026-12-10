<script setup>
import { ref, computed, onMounted, nextTick, watch } from 'vue'
import { useSubscriptionStore } from '../stores/subscription'
import { useNotificationStore } from '../stores/notifications'
import ConfirmModal from '../components/ConfirmModal.vue'
import SubscriptionOrderPanel from '../components/SubscriptionOrderPanel.vue'
import {
  formatIdr,
  buildAvailablePaymentMethods,
  buildPurchaseSummary,
  evaluateCheckoutReadiness,
  buildBenefitGroups,
  isTerminalPaymentStatus,
  isOrderActivePending,
  getPaymentStatusBadge,
} from '../utils/subscriptionFlow'

const sub = useSubscriptionStore()
const notifStore = useNotificationStore()

// Umpan balik halaman & modal konfirmasi ringan (hanya untuk pembatalan & simulasi dev, BUKAN modal invoice)
const pesan = ref('')
const galat = ref('')
const modalUpgrade = ref(false)
const modalBatal = ref(false)
const modalBatalkanPesanan = ref(false)
const orderUntukDibatalkan = ref(null)
const downloadingInvoiceOrders = ref({})

function sedangMengunduhInvoice(orderNumber) {
  return Boolean(orderNumber && downloadingInvoiceOrders.value[orderNumber])
}

async function unduhInvoicePdf(ord) {
  const orderNumber = ord?.order_number
  if (!orderNumber || sedangMengunduhInvoice(orderNumber)) return

  galat.value = ''
  downloadingInvoiceOrders.value = {
    ...downloadingInvoiceOrders.value,
    [orderNumber]: true,
  }

  try {
    const { blob, filename } = await sub.unduhInvoicePdf(orderNumber, ord?.invoice_number)
    const objectUrl = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = filename
      link.rel = 'noopener'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
    }
  } catch (err) {
    galat.value = err?.message || 'Gagal mengunduh dokumen PDF invoice.'
  } finally {
    const next = { ...downloadingInvoiceOrders.value }
    delete next[orderNumber]
    downloadingInvoiceOrders.value = next
  }
}

// State utama checkout & invoice inline
const selectedBillingCycle = ref('monthly') // 'monthly' | 'yearly'
const selectedPaymentMethod = ref(null)
const expandedBenefits = ref(false)
const orderCreationLoading = ref(false)
const activeOrder = ref(null)
const activeOrderPaymentSummary = ref(null)
const activeOfficialInstruction = ref(null)
const methodSwitchBlockedNote = ref('')
const invoiceLoading = ref(false)
const invoiceError = ref('')
const cancellationLoading = ref(false)
const paymentLoading = ref(false)
const paymentError = ref('')
const checkingStatus = ref(false)
const paymentFeedback = ref(null)
const activeOrderSectionRef = ref(null)
let statusCheckSeq = 0

const METHOD_STORAGE_KEY = 'ws_sub_selected_payment_method'

const maksProyek = computed(() => sub.maksProyek)
const kuotaAi = computed(() => sub.batas.kuota_rekomendasi_per_minggu)
const proyekAktif = computed(() => sub.proyekAktif)

const persenProyek = computed(() => {
  if (maksProyek.value === null) return 100
  if (!maksProyek.value) return 0
  return Math.min(100, Math.round((proyekAktif.value / maksProyek.value) * 100))
})

const labelMaksProyek = computed(() => (maksProyek.value === null ? 'tanpa batas' : `${maksProyek.value} proyek`))
const labelKuotaAi = computed(() => (kuotaAi.value === null ? 'tanpa batas' : `${kuotaAi.value} rekomendasi/minggu/proyek`))
const jendelaKuota = computed(() => sub.batas.jendela_kuota_hari || 7)

// Entitlement & harga bersumber ketat dari backend
const paketFree = computed(() => sub.ringkasan?.paket?.free?.entitlements || sub.ringkasan?.paket?.free || {})
const paketPremium = computed(() => sub.ringkasan?.paket?.premium?.entitlements || sub.ringkasan?.paket?.premium || {})
const benefitGroups = computed(() => buildBenefitGroups(paketFree.value, paketPremium.value))

const hargaBulanan = computed(() => sub.pricing?.monthly || { configured: false, amount_idr: null })
const hargaTahunan = computed(() => sub.pricing?.yearly || { configured: false, amount_idr: null })
const durasiInvoiceJam = computed(() => sub.pricing?.invoice_expiry_hours || 24)
const hematTahunan = computed(() => {
  if (!hargaBulanan.value.configured || !hargaTahunan.value.configured) return null
  const selisih = Number(hargaBulanan.value.amount_idr) * 12 - Number(hargaTahunan.value.amount_idr)
  return selisih > 0 ? selisih : null
})

// Hanya metode pembayaran yang benar-benar aktif pada konfigurasi backend
const availablePaymentMethods = computed(() => buildAvailablePaymentMethods(sub.paymentConfig))

const selectedMethodObj = computed(
  () => availablePaymentMethods.value.find((m) => m.code === selectedPaymentMethod.value) || null
)

const hasActiveProviderSession = computed(
  () =>
    isOrderActivePending(activeOrder.value, activeOfficialInstruction.value) &&
    Boolean(activeOfficialInstruction.value?.provider_order_id || activeOrderPaymentSummary.value?.has_active_token)
)

const pendingOrderSummary = computed(() =>
  sub.orders.find((o) => isOrderActivePending(o)) || null
)

const purchaseSummary = computed(() =>
  buildPurchaseSummary({
    selectedBillingCycle: selectedBillingCycle.value,
    pricing: sub.pricing,
    availableMethods: availablePaymentMethods.value,
    selectedPaymentMethod: selectedPaymentMethod.value,
  })
)

const checkoutReadiness = computed(() =>
  evaluateCheckoutReadiness({
    selectedBillingCycle: selectedBillingCycle.value,
    selectedPaymentMethod: selectedPaymentMethod.value,
    paymentConfig: sub.paymentConfig,
    pricing: sub.pricing,
    orderCreationLoading: orderCreationLoading.value || sub.orderActionBusy,
    pendingOrder: pendingOrderSummary.value,
  })
)

const labelSiklusAktif = computed(() => {
  if (sub.billingCycle === 'monthly') return 'Bulanan (1 bulan kalender)'
  if (sub.billingCycle === 'yearly') return 'Tahunan (1 tahun kalender)'
  return '-'
})

const berlakuSampai = computed(() => {
  if (!sub.ringkasan?.expires_at) return '-'
  return new Date(sub.ringkasan.expires_at).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
})

function formatTanggalSingkat(iso) {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function badgeStatusOrder(orderOrStatus) {
  return getPaymentStatusBadge(orderOrStatus)
}

function pilihMetodePembayaran(method) {
  if (!method) return
  if (method.code === selectedPaymentMethod.value) {
    methodSwitchBlockedNote.value = ''
    return
  }
  if (hasActiveProviderSession.value) {
    methodSwitchBlockedNote.value =
      'Sesi pembayaran untuk pesanan ini sedang aktif. Selesaikan pembayaran saat ini atau batalkan pesanan terlebih dahulu sebelum mengganti metode pembayaran.'
    gulirKePesananAktif()
    return
  }
  methodSwitchBlockedNote.value = ''
  selectedPaymentMethod.value = method.code
  try {
    sessionStorage.setItem(METHOD_STORAGE_KEY, method.code)
  } catch {
    // Abaikan jika storage tidak tersedia
  }
}

function sinkronkanMetodePembayaran() {
  const daftar = availablePaymentMethods.value
  if (!daftar.length) {
    selectedPaymentMethod.value = null
    return
  }
  if (selectedPaymentMethod.value && daftar.some((m) => m.code === selectedPaymentMethod.value)) {
    return
  }
  try {
    const tersimpan = sessionStorage.getItem(METHOD_STORAGE_KEY)
    if (tersimpan && daftar.some((m) => m.code === tersimpan)) {
      selectedPaymentMethod.value = tersimpan
      return
    }
  } catch {
    // Abaikan
  }
  selectedPaymentMethod.value = daftar[0].code
}

watch(availablePaymentMethods, () => {
  sinkronkanMetodePembayaran()
})

async function gulirKePesananAktif() {
  await nextTick()
  if (activeOrderSectionRef.value && typeof activeOrderSectionRef.value.scrollIntoView === 'function') {
    activeOrderSectionRef.value.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

async function muatStatusSesiOrder(orderNumber) {
  try {
    const res = await sub.muatStatusPembayaran(orderNumber)
    activeOrderPaymentSummary.value = res?.payment || null
  } catch {
    activeOrderPaymentSummary.value = null
  }
}

const PAYMENT_ERROR_LABELS = Object.freeze({
  MIDTRANS_PERMISSION_DENIED: 'Konfigurasi akses pembayaran belum memiliki izin yang diperlukan.',
  MIDTRANS_CHANNEL_NOT_ACTIVE: 'Metode pembayaran belum aktif pada akun merchant.',
  MIDTRANS_PAYMENT_METHOD_MISMATCH: 'Respons bank/metode dari penyedia pembayaran tidak sesuai dengan metode yang dipilih.',
  INVALID_PAYMENT_METHOD: 'Metode pembayaran tidak tersedia.',
  PAYMENT_METHOD_NOT_SUPPORTED: 'Metode pembayaran tidak tersedia.',
  PAYMENT_STATUS_UNCERTAIN: 'Status transaksi belum dapat dipastikan. Jangan membuat transaksi baru sebelum diperiksa.',
  ORDER_EXPIRED: 'Invoice telah kedaluwarsa.',
  ORDER_ALREADY_PAID: 'Pembayaran untuk pesanan ini sudah berhasil.',
  PAYMENT_SESSION_IN_PROGRESS: 'Transaksi sebelumnya masih diproses.',
  DATABASE_SCHEMA_NOT_READY: 'Struktur database belum diperbarui.',
  CARD_TOKEN_REQUIRED: 'Tokenisasi kartu diperlukan sebelum memproses pembayaran kartu.',
})

function sinkronkanMetodeDariTransaksi(methodCode) {
  const clean = String(methodCode || '').trim().toLowerCase()
  if (!clean) return
  if (availablePaymentMethods.value.some((m) => m.code === clean)) {
    selectedPaymentMethod.value = clean
    try {
      sessionStorage.setItem(METHOD_STORAGE_KEY, clean)
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }
}

function bersihkanPesananAktif() {
  activeOrder.value = null
  activeOfficialInstruction.value = null
  activeOrderPaymentSummary.value = null
  methodSwitchBlockedNote.value = ''
  paymentError.value = ''
  paymentFeedback.value = null
}

async function muatPembayaranCore(orderNumber) {
  if (!orderNumber || paymentLoading.value || cancellationLoading.value) return
  if (!sub.paymentConfig?.enabled) {
    paymentError.value = sub.paymentConfig?.disabled_reason || 'Layanan pembayaran belum tersedia.'
    return
  }

  paymentLoading.value = true
  paymentError.value = ''
  activeOfficialInstruction.value = null
  paymentFeedback.value = null
  try {
    const res = await sub.buatPembayaranCore(orderNumber, selectedPaymentMethod.value)
    const inst = res?.instruction || null
    activeOfficialInstruction.value = inst
    if (inst?.payment_method) {
      sinkronkanMetodeDariTransaksi(inst.payment_method)
    }
    if (inst && inst.is_active_payment === false && isTerminalPaymentStatus(inst.display_payment_status)) {
      bersihkanPesananAktif()
      await Promise.all([sub.muatPesanan(1), sub.muat(true)])
    }
  } catch (err) {
    activeOfficialInstruction.value = null
    if (err?.code === 'ORDER_ALREADY_PAID') {
      bersihkanPesananAktif()
      await Promise.all([sub.muatPesanan(1), sub.muat(true)])
      pesan.value = sub.adalahPremium
        ? 'Pembayaran untuk pesanan ini sudah berhasil dan paket Premium Anda telah aktif.'
        : 'Pembayaran untuk pesanan ini sudah berhasil dan tercatat pada Riwayat Pembayaran.'
      return
    }
    paymentError.value =
      PAYMENT_ERROR_LABELS[err?.code] ||
      err?.message ||
      'Gagal membuat instruksi pembayaran. Silakan coba lagi.'
  } finally {
    paymentLoading.value = false
  }
}

async function periksaStatusPesanan(orderNumber, { silent = false } = {}) {
  if (!orderNumber || checkingStatus.value || cancellationLoading.value) return
  const mySeq = ++statusCheckSeq
  checkingStatus.value = true
  try {
    const statusRes = await sub.periksaStatusMidtrans(orderNumber)
    if (mySeq !== statusCheckSeq) return

    const disp = String(statusRes?.display_payment_status || '').toLowerCase()

    if (isTerminalPaymentStatus(disp)) {
      if (activeOrder.value?.order_number === orderNumber) {
        bersihkanPesananAktif()
      }
      if (disp === 'success') {
        await Promise.all([sub.muatPesanan(1), sub.muat(true)])
      } else {
        await sub.muatPesanan(1)
      }
      if (mySeq !== statusCheckSeq) return

      if (disp === 'success') {
        pesan.value = sub.adalahPremium
          ? `Pembayaran pesanan ${orderNumber} berhasil diverifikasi dan paket Premium Anda telah aktif.`
          : `Pembayaran pesanan ${orderNumber} berhasil diverifikasi dan telah tercatat di Riwayat Pembayaran.`
        galat.value = ''
        notifStore.addNotification({
          dedupeKey: `payment_success_${orderNumber}`,
          category: 'payment',
          type: 'success',
          title: 'Pembayaran Berhasil',
          message: pesan.value,
          actionType: 'route',
          actionLabel: 'Lihat Langganan',
          routePath: '/langganan',
        })
      } else if (disp === 'cancelled') {
        pesan.value = `Pesanan ${orderNumber} telah dibatalkan.`
      } else if (disp === 'expired') {
        galat.value = `Pesanan ${orderNumber} telah kedaluwarsa.`
      } else if (disp === 'failed') {
        galat.value = `Pembayaran pesanan ${orderNumber} gagal atau ditolak.`
        notifStore.addNotification({
          dedupeKey: `payment_failed_${orderNumber}`,
          category: 'payment',
          type: 'error',
          title: 'Pembayaran Gagal',
          message: galat.value,
          actionType: 'route',
          actionLabel: 'Periksa Langganan',
          routePath: '/langganan',
        })
      }
      return
    }

    const [inv] = await Promise.all([
      sub.muatInvoice(orderNumber),
      sub.muatPesanan(sub.ordersPagination.page || 1),
    ])
    if (mySeq !== statusCheckSeq) return

    if (activeOrder.value?.order_number === orderNumber) {
      activeOrder.value = inv
      if (activeOfficialInstruction.value && statusRes?.provider_status) {
        activeOfficialInstruction.value = {
          ...activeOfficialInstruction.value,
          provider_status: statusRes.provider_status,
          display_payment_status: disp || activeOfficialInstruction.value.display_payment_status,
        }
      }
    }
    if (!silent) {
      paymentFeedback.value = {
        tipe: disp === 'failed' ? 'error' : 'info',
        pesan:
          disp === 'verifying'
            ? 'Pembayaran sedang menunggu verifikasi keamanan dari penyedia pembayaran.'
            : `Status terbaru: ${badgeStatusOrder({ display_payment_status: disp, status: inv?.invoice_status }).label}.`,
      }
    }
  } catch (err) {
    if (mySeq !== statusCheckSeq) return
    if (!silent) {
      paymentFeedback.value = {
        tipe: 'error',
        pesan: err.message || 'Gagal memeriksa status transaksi dari Midtrans.',
      }
    }
  } finally {
    checkingStatus.value = false
  }
}

async function muatDetailPesananInline(orderNumber, { scroll = false } = {}) {
  paymentError.value = ''
  activeOfficialInstruction.value = null
  invoiceLoading.value = true
  invoiceError.value = ''
  paymentFeedback.value = null
  methodSwitchBlockedNote.value = ''
  try {
    const inv = await sub.muatInvoice(orderNumber)
    activeOrder.value = inv
    const masihPending = isOrderActivePending(inv)
    if (masihPending) {
      const saved = await sub.muatInstruksiPembayaran(orderNumber).catch(() => null)
      if (saved?.instruction) {
        activeOfficialInstruction.value = saved.instruction
        if (saved.instruction.payment_method) {
          sinkronkanMetodeDariTransaksi(saved.instruction.payment_method)
        }
      }
    } else {
      activeOrderPaymentSummary.value = null
    }
    if (scroll) {
      await gulirKePesananAktif()
    }
    invoiceLoading.value = false
    const tetapAktifPending = isOrderActivePending(inv, activeOfficialInstruction.value)
    if (tetapAktifPending && !activeOfficialInstruction.value && sub.paymentConfig?.enabled) {
      await nextTick()
      await muatPembayaranCore(orderNumber)
    }
  } catch (err) {
    invoiceError.value = err.message || 'Gagal memuat detail pesanan.'
  } finally {
    invoiceLoading.value = false
  }
}

async function muat() {
  try {
    await sub.muat(true)
    if (!sub.adalahAdmin) {
      await Promise.all([sub.muatPesanan(1), sub.muatKonfigurasiPembayaran()])
      sinkronkanMetodePembayaran()
      // PENTING: Jangan tampilkan section Pesanan sebelum pengguna menekan BELI (atau klik Detail di Riwayat).
    }
  } catch (err) {
    galat.value = err.message
  }
}

async function muatRiwayat(page = 1) {
  try {
    await sub.muatPesanan(page)
  } catch (err) {
    galat.value = err.message
  }
}

async function buatPesananLangsung() {
  if (!checkoutReadiness.value.canSubmit || orderCreationLoading.value) return
  orderCreationLoading.value = true
  pesan.value = ''
  galat.value = ''
  invoiceError.value = ''
  paymentError.value = ''
  paymentFeedback.value = null
  methodSwitchBlockedNote.value = ''
  try {
    const data = await sub.buatPesanan(selectedBillingCycle.value)
    activeOrder.value = data.invoice || null
    await sub.muatPesanan(1)
    if (activeOrder.value?.order_number) {
      await gulirKePesananAktif()
      await nextTick()
      await muatPembayaranCore(activeOrder.value.order_number)
    }
  } catch (err) {
    galat.value = err.message
    if (err.existingOrderNumber) {
      await muatDetailPesananInline(err.existingOrderNumber, { scroll: true })
    }
  } finally {
    orderCreationLoading.value = false
  }
}

function mintaBatalkanOrder(orderNumber) {
  orderUntukDibatalkan.value = orderNumber
  modalBatalkanPesanan.value = true
}

async function konfirmasiBatalkanOrder() {
  const nomor = orderUntukDibatalkan.value
  modalBatalkanPesanan.value = false
  if (!nomor || cancellationLoading.value) return
  cancellationLoading.value = true
  ++statusCheckSeq
  pesan.value = ''
  galat.value = ''
  try {
    const data = await sub.batalkanPesanan(nomor)
    ++statusCheckSeq
    pesan.value = data.pesan || 'Pesanan berhasil dibatalkan.'
    paymentError.value = ''
    if (activeOrder.value?.order_number === nomor) {
      bersihkanPesananAktif()
    }
    await sub.muatPesanan(sub.ordersPagination.page || 1)
  } catch (err) {
    galat.value = err.message
  } finally {
    cancellationLoading.value = false
    orderUntukDibatalkan.value = null
  }
}

async function upgrade() {
  modalUpgrade.value = false
  orderCreationLoading.value = true
  pesan.value = ''
  galat.value = ''
  try {
    const data = await sub.aktifkanPremium()
    pesan.value = data.pesan || 'Paket Premium berhasil diaktifkan.'
  } catch (err) {
    galat.value = err.message
  } finally {
    orderCreationLoading.value = false
  }
}

async function kembaliKeFree() {
  modalBatal.value = false
  orderCreationLoading.value = true
  pesan.value = ''
  galat.value = ''
  try {
    const data = await sub.kembalikanKeFree()
    pesan.value = data.pesan || 'Langganan dikembalikan ke Free.'
  } catch (err) {
    galat.value = err.message
  } finally {
    orderCreationLoading.value = false
  }
}

onMounted(muat)
</script>

<template>
  <section class="mx-auto max-w-5xl space-y-8 overflow-x-hidden pb-10">
    <!-- Header Halaman (di atas background dark burgundy -> pakai cream #FFF5E1) -->
    <div class="border-b border-ivory/20 pb-5">
      <p class="text-xs font-semibold uppercase tracking-[0.18em] text-[#E8C89E]">Akun &amp; Langganan</p>
      <div class="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 class="font-heading text-[28px] font-black leading-tight tracking-tight text-ivory sm:text-[34px]">
            Langganan WedSpace
          </h1>
          <p class="mt-1.5 text-sm text-ivory/80 sm:text-[15px]">
            Kelola paket aktif, pilih siklus Premium, dan selesaikan pembayaran langsung di halaman ini.
          </p>
        </div>
        <RouterLink
          v-if="!sub.adalahAdmin"
          to="/proyek"
          class="rounded-[3px] border border-ivory/35 bg-transparent px-4 py-2 text-sm font-semibold text-ivory transition-colors hover:bg-ivory/10"
        >
          <i class="fa-solid fa-arrow-left mr-1.5"></i>Ke Proyek Saya
        </RouterLink>
      </div>
    </div>

    <!-- Indikator Mode Simulasi Sandbox & Pembatasan Akun Uji -->
    <div
      v-if="sub.paymentConfig?.is_sandbox"
      class="rounded-[4px] border border-amber-300/45 bg-amber-950/40 px-4 py-3 text-sm text-amber-100"
      data-testid="sandbox-mode-banner"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="rounded-[2px] bg-amber-400 px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-950">
          {{ sub.paymentConfig.sandbox_mode_label || 'MODE SIMULASI SANDBOX' }}
        </span>
        <span class="text-xs sm:text-sm">
          Pembayaran pada lingkungan ini menggunakan <strong>Midtrans Sandbox</strong> (bukan transaksi uang asli).
        </span>
      </div>
      <p
        v-if="sub.paymentConfig.sandbox_allowed_for_user === false"
        class="mt-1.5 text-xs text-amber-200/95"
      >
        {{ sub.paymentConfig.sandbox_restriction_reason || 'Pembayaran Mode Simulasi Sandbox hanya tersedia untuk akun uji yang ditunjuk.' }}
      </p>
    </div>

    <!-- Alert Umpan Balik Global -->
    <div v-if="pesan" class="flex items-start justify-between gap-3 rounded-[4px] border border-ivory/30 bg-paper px-4 py-3 text-sm font-medium text-burgundy">
      <span><i class="fa-solid fa-circle-check mr-2 text-emerald-800"></i>{{ pesan }}</span>
      <button type="button" class="text-burgundy/70 hover:text-burgundy" aria-label="Tutup pesan" @click="pesan = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div v-if="galat" class="flex items-start justify-between gap-3 rounded-[4px] border border-crimson bg-paper px-4 py-3 text-sm font-medium text-crimson">
      <span><i class="fa-solid fa-circle-exclamation mr-2"></i>{{ galat }}</span>
      <button type="button" class="text-crimson/70 hover:text-crimson" aria-label="Tutup pesan galat" @click="galat = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <!-- Loading Awal -->
    <div v-if="sub.sibuk && !sub.ringkasan" class="ws-paper-card p-10 text-center text-sm text-muted">
      <i class="fa-solid fa-spinner fa-spin mr-2 text-burgundy"></i>Memuat informasi langganan…
    </div>

    <template v-else-if="sub.ringkasan">
      <!-- Status Langganan Aktif & Pemakaian Ringkas -->
      <div class="ws-paper-card overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div class="min-w-0">
            <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Status Langganan Saat Ini</p>
            <div class="mt-1.5 flex flex-wrap items-center gap-2.5">
              <span class="font-heading text-3xl font-black tracking-tight text-burgundy">
                {{ sub.namaPaket }}
              </span>
              <span
                v-if="sub.adalahPremium"
                class="rounded-[3px] bg-crimson px-2.5 py-0.5 text-xs font-semibold text-ivory"
              >
                <i class="fa-solid fa-crown mr-1"></i>Premium Aktif
              </span>
              <span
                v-else-if="sub.adalahAdmin"
                class="rounded-[3px] bg-champagne px-2.5 py-0.5 text-xs font-semibold text-burgundy"
              >
                Tanpa Batasan
              </span>
              <span
                v-else
                class="rounded-[3px] border border-burgundy/25 bg-champagne px-2.5 py-0.5 text-xs font-semibold text-burgundy"
              >
                Paket Dasar
              </span>
            </div>
            <p class="mt-2 text-sm text-muted">
              <template v-if="sub.adalahAdmin">
                Akun Admin memiliki akses penuh tanpa batasan paket langganan.
              </template>
              <template v-else-if="sub.adalahPremium">
                Siklus <strong class="text-burgundy">{{ labelSiklusAktif }}</strong> · Berlaku sampai <strong class="text-crimson">{{ berlakuSampai }}</strong>.
              </template>
              <template v-else>
                Batas saat ini: {{ labelMaksProyek }} &amp; {{ labelKuotaAi }}.
              </template>
            </p>
          </div>

          <div v-if="sub.simulationEnabled && !sub.adalahAdmin" class="flex flex-wrap items-center gap-2">
            <button
              v-if="!sub.adalahPremium"
              type="button"
              class="ws-btn-cherry px-4 py-2 text-sm font-semibold disabled:opacity-60"
              :disabled="orderCreationLoading"
              @click="modalUpgrade = true"
            >
              Aktifkan Premium
            </button>
            <button
              v-else
              type="button"
              class="ws-btn-paper px-4 py-2 text-sm font-semibold disabled:opacity-60"
              :disabled="orderCreationLoading"
              @click="modalBatal = true"
            >
              Kembalikan ke Free
            </button>
          </div>
        </div>

        <!-- Ringkasan Pemakaian -->
        <div class="grid divide-y divide-burgundy/12 border-t border-burgundy/15 bg-champagne/40 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div class="px-5 py-4 sm:px-6">
            <div class="flex items-center justify-between text-sm">
              <span class="font-medium text-muted">Proyek Aktif</span>
              <span class="font-bold text-burgundy">{{ proyekAktif }} / {{ labelMaksProyek }}</span>
            </div>
            <div class="mt-2 h-2 overflow-hidden rounded-[2px] bg-champagne">
              <div
                :class="['h-full transition-all duration-300', sub.proyekPenuh ? 'bg-crimson' : 'bg-burgundy']"
                :style="{ width: `${persenProyek}%` }"
              ></div>
            </div>
            <p v-if="sub.proyekPenuh" class="mt-1.5 text-xs font-semibold text-crimson">
              Batas proyek paket Free tercapai.
            </p>
          </div>
          <div class="px-5 py-4 sm:px-6">
            <div class="flex items-center justify-between text-sm">
              <span class="font-medium text-muted">AI Rekomendasi ({{ jendelaKuota }} hari)</span>
              <span class="font-bold text-burgundy">{{ sub.ringkasan.pemakaian?.rekomendasi_minggu_ini ?? 0 }} pemakaian</span>
            </div>
            <p class="mt-2 text-xs text-muted">Kuota: {{ labelKuotaAi }} per proyek.</p>
          </div>
        </div>
      </div>

      <!-- ===================================================================== -->
      <!-- 01 / PILIH PAKET & BENEFIT ACCORDION                                  -->
      <!-- ===================================================================== -->
      <section class="space-y-4" aria-labelledby="step-01-heading">
        <div>
          <p class="text-xs font-semibold uppercase tracking-[0.16em] text-[#E8C89E]">01 / PILIH PAKET</p>
          <h2 id="step-01-heading" class="font-heading mt-1 text-xl font-bold text-ivory sm:text-2xl">
            {{ sub.adalahAdmin ? 'Ringkasan Entitlement WedSpace' : 'Pilih Siklus Langganan Premium' }}
          </h2>
          <p v-if="!sub.adalahAdmin" class="mt-1 text-sm text-ivory/75">
            Pilih siklus bulanan atau tahunan sesuai kebutuhan proyek Anda.
          </p>
        </div>

        <!-- Dua Kartu Paket Identik (Cream #FFF5E1 + Dark Burgundy text) -->
        <div v-if="!sub.adalahAdmin" class="grid gap-4 p-1 md:grid-cols-2">
          <!-- Paket Bulanan -->
          <button
            type="button"
            :aria-pressed="selectedBillingCycle === 'monthly'"
            :class="[
              'flex flex-col justify-between rounded-[4px] bg-paper p-5 text-left transition-all sm:p-6',
              selectedBillingCycle === 'monthly'
                ? 'border-2 border-burgundy shadow-lg ring-2 ring-[#E8C89E]'
                : 'border border-burgundy/20 opacity-95 hover:opacity-100',
            ]"
            @click="selectedBillingCycle = 'monthly'"
          >
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold text-muted">Siklus Bulanan</span>
                <span
                  :class="[
                    'flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs transition-colors',
                    selectedBillingCycle === 'monthly'
                      ? 'border-burgundy bg-burgundy text-ivory'
                      : 'border-burgundy/30 bg-paper text-transparent',
                  ]"
                >
                  <i class="fa-solid fa-check"></i>
                </span>
              </div>
              <h3 class="font-heading mt-2 text-xl font-bold text-burgundy">Premium Bulanan</h3>
              <p v-if="hargaBulanan.configured" class="mt-3 font-heading text-3xl font-black text-burgundy sm:text-[34px]">
                {{ formatIdr(hargaBulanan.amount_idr) }}
                <span class="font-sans text-sm font-medium text-muted">/ bulan</span>
              </p>
              <p v-else class="mt-3 text-sm font-medium text-muted">Harga belum dikonfigurasi</p>
              <p class="mt-2.5 text-sm leading-relaxed text-muted">
                Fleksibel per bulan kalender dengan seluruh fitur Premium WedSpace.
              </p>
            </div>
            <div class="mt-5 flex items-center justify-between border-t border-burgundy/12 pt-3 text-xs font-semibold">
              <span :class="selectedBillingCycle === 'monthly' ? 'text-crimson' : 'text-muted'">
                {{ selectedBillingCycle === 'monthly' ? 'Paket Dipilih' : 'Pilih Bulanan' }}
              </span>
              <span class="font-normal text-muted">Berlaku {{ durasiInvoiceJam }} jam</span>
            </div>
          </button>

          <!-- Paket Tahunan (permukaan cream identik, bukan merah penuh) -->
          <button
            type="button"
            :aria-pressed="selectedBillingCycle === 'yearly'"
            :class="[
              'flex flex-col justify-between rounded-[4px] bg-paper p-5 text-left transition-all sm:p-6',
              selectedBillingCycle === 'yearly'
                ? 'border-2 border-burgundy shadow-lg ring-2 ring-[#E8C89E]'
                : 'border border-burgundy/20 opacity-95 hover:opacity-100',
            ]"
            @click="selectedBillingCycle = 'yearly'"
          >
            <div>
              <div class="flex items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-xs font-semibold text-muted">Siklus Tahunan</span>
                  <span
                    v-if="hematTahunan"
                    class="rounded-[3px] bg-crimson px-2.5 py-0.5 text-xs font-semibold text-ivory"
                  >
                    Hemat {{ formatIdr(hematTahunan) }}
                  </span>
                </div>
                <span
                  :class="[
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs transition-colors',
                    selectedBillingCycle === 'yearly'
                      ? 'border-burgundy bg-burgundy text-ivory'
                      : 'border-burgundy/30 bg-paper text-transparent',
                  ]"
                >
                  <i class="fa-solid fa-check"></i>
                </span>
              </div>
              <h3 class="font-heading mt-2 text-xl font-bold text-burgundy">Premium Tahunan</h3>
              <p v-if="hargaTahunan.configured" class="mt-3 font-heading text-3xl font-black text-burgundy sm:text-[34px]">
                {{ formatIdr(hargaTahunan.amount_idr) }}
                <span class="font-sans text-sm font-medium text-muted">/ tahun</span>
              </p>
              <p v-else class="mt-3 text-sm font-medium text-muted">Harga belum dikonfigurasi</p>
              <p class="mt-2.5 text-sm leading-relaxed text-muted">
                Lebih hemat dibandingkan 12 kali pembayaran bulanan untuk operasional sepanjang tahun.
              </p>
            </div>
            <div class="mt-5 flex items-center justify-between border-t border-burgundy/12 pt-3 text-xs font-semibold">
              <span :class="selectedBillingCycle === 'yearly' ? 'text-crimson' : 'text-muted'">
                {{ selectedBillingCycle === 'yearly' ? 'Paket Dipilih' : 'Pilih Tahunan' }}
              </span>
              <span class="font-normal text-muted">Berlaku {{ durasiInvoiceJam }} jam</span>
            </div>
          </button>
        </div>

        <!-- Collapsible Benefit Details (tertutup default) -->
        <div class="ws-paper-card overflow-hidden">
          <button
            type="button"
            class="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-champagne/40"
            :aria-expanded="expandedBenefits"
            aria-controls="ws-premium-benefits-drawer"
            @click="expandedBenefits = !expandedBenefits"
          >
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="flex h-7 w-7 items-center justify-center rounded-[3px] bg-burgundy text-ivory">
                <i class="fa-solid fa-crown text-xs"></i>
              </span>
              <span class="text-sm font-bold text-burgundy">
                {{ expandedBenefits ? 'Sembunyikan Detail Benefit' : 'Lihat Benefit Premium' }}
              </span>
              <span class="hidden text-xs text-muted sm:inline">
                Proyek tanpa batas · AI lebih besar · Ekspor PDF · Rekomendasi aset &amp; model 3D
              </span>
            </div>
            <i
              :class="[
                'fa-solid fa-chevron-down text-xs text-burgundy transition-transform duration-200',
                expandedBenefits ? 'rotate-180' : '',
              ]"
            ></i>
          </button>

          <Transition name="ws-accordion">
            <div v-if="expandedBenefits" id="ws-premium-benefits-drawer" class="border-t border-burgundy/15">
              <div class="grid gap-3 bg-champagne/30 p-5 sm:grid-cols-2 lg:grid-cols-3">
                <div
                  v-for="grp in benefitGroups"
                  :key="grp.kategori"
                  class="rounded-[3px] border border-burgundy/15 bg-paper p-4"
                >
                  <p class="flex items-center gap-2 text-sm font-bold text-burgundy">
                    <i :class="[grp.ikon, 'text-crimson']"></i>
                    <span>{{ grp.kategori }}</span>
                  </p>
                  <p class="mt-1.5 text-xs leading-relaxed text-muted">{{ grp.ringkas }}</p>
                </div>
              </div>

              <div class="overflow-x-auto border-t border-burgundy/15">
                <table class="w-full min-w-[420px] text-sm">
                  <thead>
                    <tr class="border-b border-burgundy/15 bg-burgundy-deep text-left text-xs uppercase tracking-wider text-ivory">
                      <th class="px-5 py-3 font-semibold">Kategori Fitur</th>
                      <th class="px-4 py-3 font-semibold text-ivory/80">Free</th>
                      <th class="bg-crimson px-4 py-3 font-semibold text-ivory">Premium</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-burgundy/10">
                    <tr v-for="grp in benefitGroups" :key="`${grp.kategori}-row`" class="hover:bg-champagne/30">
                      <td class="px-5 py-3 font-semibold text-burgundy">{{ grp.kategori }}</td>
                      <td class="px-4 py-3 text-muted">{{ grp.free }}</td>
                      <td class="bg-champagne/45 px-4 py-3 font-semibold text-burgundy">{{ grp.premium }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </Transition>
        </div>
      </section>

      <!-- ===================================================================== -->
      <!-- 02 / METODE PEMBAYARAN & RINGKASAN PEMBELIAN                          -->
      <!-- ===================================================================== -->
      <section v-if="!sub.adalahAdmin" class="space-y-4" aria-labelledby="step-02-heading">
        <div>
          <p class="text-xs font-semibold uppercase tracking-[0.16em] text-[#E8C89E]">02 / METODE PEMBAYARAN</p>
          <h2 id="step-02-heading" class="font-heading mt-1 text-xl font-bold text-ivory sm:text-2xl">
            Metode Pembayaran &amp; Ringkasan Pembelian
          </h2>
        </div>

        <div class="grid gap-6 lg:grid-cols-12">
          <!-- Kolom Kiri (7/12): Metode Pembayaran Aktif -->
          <div class="ws-paper-card p-5 sm:p-6 lg:col-span-7">
            <h3 class="font-heading border-b border-burgundy/15 pb-3 text-lg font-bold text-burgundy">
              Metode Pembayaran
            </h3>

            <div
              v-if="availablePaymentMethods.length"
              class="mt-4 grid gap-3 sm:grid-cols-2"
              role="radiogroup"
              aria-label="Pilih metode pembayaran"
            >
              <button
                v-for="method in availablePaymentMethods"
                :key="method.code"
                type="button"
                role="radio"
                :aria-checked="selectedPaymentMethod === method.code"
                :class="[
                  'flex items-center gap-3 rounded-[4px] border px-3.5 py-3 text-left transition-all',
                  selectedPaymentMethod === method.code
                    ? 'border-2 border-burgundy bg-champagne/65 shadow-xs'
                    : 'border-burgundy/20 bg-paper hover:border-burgundy/50',
                ]"
                @click="pilihMetodePembayaran(method)"
              >
                <span
                  :class="[
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] text-sm',
                    selectedPaymentMethod === method.code
                      ? 'bg-burgundy text-ivory'
                      : 'bg-champagne text-burgundy',
                  ]"
                >
                  <i :class="method.icon"></i>
                </span>
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-bold text-burgundy">{{ method.label }}</p>
                  <p class="mt-0.5 truncate text-xs text-muted">{{ method.shortCategory }}</p>
                </div>
                <i
                  v-if="selectedPaymentMethod === method.code"
                  class="fa-solid fa-circle-check shrink-0 text-sm text-crimson"
                ></i>
              </button>
            </div>

            <div
              v-else
              class="mt-4 rounded-[3px] border border-crimson/30 bg-crimson/5 p-4 text-sm text-crimson"
            >
              <i class="fa-solid fa-circle-info mr-1.5"></i>
              {{ sub.paymentConfig.disabled_reason || 'Metode pembayaran sedang tidak tersedia.' }}
            </div>
          </div>

          <!-- Kolom Kanan (5/12): Ringkasan Pembelian -->
          <div class="ws-paper-card flex flex-col justify-between p-5 sm:p-6 lg:col-span-5">
            <div>
              <h3 class="font-heading border-b border-burgundy/15 pb-3 text-lg font-bold text-burgundy">
                Ringkasan Pembelian
              </h3>

              <dl class="mt-4 space-y-3 text-sm">
                <div class="flex items-start justify-between gap-3">
                  <dt class="text-muted">Paket</dt>
                  <dd class="text-right font-semibold text-burgundy">{{ purchaseSummary.planName }}</dd>
                </div>
                <div class="flex items-start justify-between gap-3">
                  <dt class="text-muted">Siklus</dt>
                  <dd class="text-right font-semibold text-burgundy">{{ purchaseSummary.cycleLabel }}</dd>
                </div>
                <div class="flex items-start justify-between gap-3">
                  <dt class="text-muted">Metode Pembayaran</dt>
                  <dd class="text-right font-semibold text-burgundy">
                    {{ purchaseSummary.selectedMethod ? purchaseSummary.selectedMethod.label : 'Belum dipilih' }}
                  </dd>
                </div>
                <div class="flex items-start justify-between gap-3">
                  <dt class="text-muted">Harga</dt>
                  <dd class="text-right font-semibold text-burgundy">
                    {{ purchaseSummary.configured ? formatIdr(purchaseSummary.amountIdr) : '-' }}
                  </dd>
                </div>
                <div
                  v-if="purchaseSummary.annualSavings"
                  class="flex items-start justify-between gap-3 rounded-[3px] bg-champagne/70 px-3 py-2"
                >
                  <dt class="font-medium text-crimson">Penghematan Tahunan</dt>
                  <dd class="text-right font-bold text-crimson">{{ formatIdr(purchaseSummary.annualSavings) }}</dd>
                </div>
              </dl>

              <div class="mt-4 flex items-baseline justify-between border-t border-burgundy/15 pt-4">
                <span class="text-sm font-semibold text-muted">Total Tagihan</span>
                <span class="font-heading text-2xl font-black text-crimson">
                  {{ purchaseSummary.configured ? formatIdr(purchaseSummary.totalIdr) : '-' }}
                </span>
              </div>

              <!-- Peringatan Konflik Pending Order -->
              <div
                v-if="checkoutReadiness.hasConflict && pendingOrderSummary"
                class="mt-4 rounded-[3px] border border-crimson/35 bg-crimson/10 p-3.5 text-xs leading-relaxed text-crimson"
              >
                <p class="font-semibold">
                  Anda masih memiliki pesanan tertunda ({{ pendingOrderSummary.invoice_number }}) untuk siklus
                  {{ pendingOrderSummary.billing_cycle === 'yearly' ? 'Tahunan' : 'Bulanan' }}.
                </p>
                <button
                  type="button"
                  class="mt-2 font-semibold underline hover:no-underline"
                  @click="muatDetailPesananInline(pendingOrderSummary.order_number, { scroll: true })"
                >
                  Lihat Pesanan &rarr;
                </button>
              </div>
            </div>

            <div class="mt-5">
              <button
                type="button"
                class="ws-btn-cherry w-full py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="!checkoutReadiness.canSubmit || isOrderActivePending(activeOrder, activeOfficialInstruction)"
                @click="buatPesananLangsung"
              >
                <i :class="['mr-2 fa-solid', orderCreationLoading ? 'fa-spinner fa-spin' : 'fa-bag-shopping']"></i>
                {{ orderCreationLoading ? 'Membuat Pesanan…' : `Beli Premium · ${purchaseSummary.configured ? formatIdr(purchaseSummary.totalIdr) : ''}` }}
              </button>
              <p v-if="isOrderActivePending(activeOrder, activeOfficialInstruction)" class="mt-2.5 text-xs text-muted">
                Transaksi aktif sedang menunggu pembayaran di bawah.
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- ===================================================================== -->
      <!-- PESANAN (HANYA MUNCUL SETELAH USER MENEKAN BELI ATAU DETAIL RIWAYAT)  -->
      <!-- ===================================================================== -->
      <section
        v-if="!sub.adalahAdmin && (activeOrder || invoiceLoading || invoiceError)"
        ref="activeOrderSectionRef"
        class="scroll-mt-6"
        aria-label="Pesanan"
      >
        <SubscriptionOrderPanel
          :invoice="activeOrder"
          :loading="invoiceLoading"
          :error-message="invoiceError"
          :selected-payment-method="selectedMethodObj"
          :official-instruction="activeOfficialInstruction"
          :payment-loading="paymentLoading"
          :payment-error="paymentError"
          :checking-status="checkingStatus"
          :method-switch-blocked-note="methodSwitchBlockedNote"
          :memproses="cancellationLoading || orderCreationLoading || sub.orderActionBusy"
          :payment-feedback="paymentFeedback"
          @muat-pembayaran="muatPembayaranCore"
          @periksa-status="periksaStatusPesanan"
          @batalkan="mintaBatalkanOrder"
          @muat-ulang="activeOrder && muatDetailPesananInline(activeOrder.order_number)"
          @tutup="activeOrder = null; activeOfficialInstruction = null; invoiceError = ''"
        />
      </section>

      <!-- ===================================================================== -->
      <!-- RIWAYAT PEMBAYARAN (LANGSUNG DI BAWAH 02 BILA TIDAK ADA PESANAN AKTIF)-->
      <!-- ===================================================================== -->
      <section v-if="!sub.adalahAdmin" class="space-y-4 pt-2" aria-labelledby="history-heading">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="history-heading" class="font-heading text-2xl font-black tracking-tight text-ivory sm:text-[26px]">
              Riwayat Pembayaran
            </h2>
            <p class="mt-1 text-sm text-ivory/80">
              Catatan seluruh transaksi dan status pembayaran langganan Anda.
            </p>
          </div>
          <button
            type="button"
            class="rounded-[3px] border border-ivory/40 bg-transparent px-4 py-2 text-sm font-semibold text-ivory transition-colors hover:bg-ivory/10 disabled:opacity-50"
            :disabled="sub.ordersLoading"
            @click="muatRiwayat(sub.ordersPagination.page || 1)"
          >
            <i :class="['mr-1.5 fa-solid fa-rotate', sub.ordersLoading ? 'fa-spin' : '']"></i>Muat Ulang
          </button>
        </div>

        <div class="ws-paper-card overflow-hidden">
          <!-- Loading -->
          <div v-if="sub.ordersLoading" class="p-10 text-center text-base text-muted">
            <i class="fa-solid fa-spinner fa-spin mr-2 text-burgundy"></i>Memuat riwayat pembayaran…
          </div>

          <!-- Error -->
          <div v-else-if="sub.ordersError" class="p-8 text-center">
            <p class="text-base font-medium text-crimson">{{ sub.ordersError }}</p>
            <button type="button" class="ws-btn-paper mt-4 px-5 py-2 text-sm font-semibold" @click="muatRiwayat(1)">
              Coba Lagi
            </button>
          </div>

          <!-- Empty State Ringkas & Jelas -->
          <div v-else-if="!sub.orders.length" class="px-6 py-12 text-center">
            <i class="fa-solid fa-receipt text-2xl text-burgundy/35"></i>
            <p class="mt-3 text-base font-semibold text-burgundy/80">Belum ada riwayat pembayaran.</p>
            <p class="mt-1 text-sm text-muted">Transaksi langganan yang Anda buat akan tercatat otomatis di sini.</p>
          </div>

          <!-- Daftar Transaksi (Desktop List Rows + Mobile Cards) -->
          <template v-else>
            <!-- Desktop Rows -->
            <div class="hidden divide-y divide-burgundy/15 md:block">
              <div
                v-for="ord in sub.orders"
                :key="ord.order_number"
                :class="[
                  'flex items-center justify-between gap-5 px-6 py-5 transition-colors hover:bg-champagne/40',
                  activeOrder?.order_number === ord.order_number ? 'bg-champagne/55' : '',
                ]"
              >
                <div class="min-w-0">
                  <p class="text-lg font-bold text-burgundy">
                    Premium {{ ord.billing_cycle === 'yearly' ? 'Tahunan' : 'Bulanan' }}
                  </p>
                  <p class="mt-1.5 text-sm text-muted">
                    <span class="font-mono font-semibold text-burgundy/90">{{ ord.invoice_number }}</span>
                    · <strong class="text-base font-extrabold text-crimson">{{ formatIdr(ord.amount) }}</strong>
                    · {{ formatTanggalSingkat(ord.issued_at) }}
                  </p>
                </div>

                <div class="flex shrink-0 items-center gap-2.5">
                  <span
                    :class="['rounded-[2px] px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em]', badgeStatusOrder(ord).kelas]"
                  >
                    {{ badgeStatusOrder(ord).label }}
                  </span>
                  <button
                    type="button"
                    class="rounded-[2px] border border-burgundy/25 bg-paper px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-burgundy transition-colors hover:bg-champagne disabled:opacity-50"
                    :disabled="invoiceLoading || cancellationLoading"
                    @click="muatDetailPesananInline(ord.order_number, { scroll: true, autoEmbed: isOrderActivePending(ord) })"
                  >
                    Detail
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-[2px] border border-crimson bg-crimson px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-ivory transition-colors hover:border-burgundy hover:bg-burgundy disabled:opacity-60"
                    :disabled="sedangMengunduhInvoice(ord.order_number)"
                    :aria-busy="sedangMengunduhInvoice(ord.order_number) ? 'true' : 'false'"
                    @click="unduhInvoicePdf(ord)"
                  >
                    <i
                      :class="[
                        'fa-solid text-[10px]',
                        sedangMengunduhInvoice(ord.order_number) ? 'fa-circle-notch fa-spin' : 'fa-download',
                      ]"
                      aria-hidden="true"
                    ></i>
                    <span>{{ sedangMengunduhInvoice(ord.order_number) ? 'Mengunduh...' : 'Invoice' }}</span>
                  </button>
                  <button
                    v-if="isOrderActivePending(ord)"
                    type="button"
                    class="rounded-[2px] border border-crimson/45 px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-crimson transition-colors hover:bg-crimson hover:text-ivory disabled:opacity-50"
                    :disabled="cancellationLoading || paymentLoading"
                    @click="mintaBatalkanOrder(ord.order_number)"
                  >
                    Batalkan
                  </button>
                </div>
              </div>
            </div>

            <!-- Mobile Cards -->
            <div class="divide-y divide-burgundy/15 md:hidden">
              <div
                v-for="ord in sub.orders"
                :key="`${ord.order_number}-mobile`"
                :class="[
                  'space-y-3.5 p-5',
                  activeOrder?.order_number === ord.order_number ? 'bg-champagne/50' : '',
                ]"
              >
                <div class="min-w-0">
                  <p class="text-lg font-bold text-burgundy">
                    Premium {{ ord.billing_cycle === 'yearly' ? 'Tahunan' : 'Bulanan' }}
                  </p>
                  <p class="mt-1 break-all font-mono text-xs font-medium text-muted">{{ ord.invoice_number }}</p>
                </div>

                <div class="flex items-center justify-between text-sm">
                  <span class="text-muted">{{ formatTanggalSingkat(ord.issued_at) }}</span>
                  <span class="font-heading text-lg font-black text-crimson">{{ formatIdr(ord.amount) }}</span>
                </div>

                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <span
                    :class="['shrink-0 rounded-[2px] px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em]', badgeStatusOrder(ord).kelas]"
                  >
                    {{ badgeStatusOrder(ord).label }}
                  </span>
                  <button
                    type="button"
                    class="rounded-[2px] border border-burgundy/25 bg-paper px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-burgundy transition-colors hover:bg-champagne disabled:opacity-50"
                    :disabled="invoiceLoading || cancellationLoading"
                    @click="muatDetailPesananInline(ord.order_number, { scroll: true, autoEmbed: isOrderActivePending(ord) })"
                  >
                    Detail
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-[2px] border border-crimson bg-crimson px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-ivory transition-colors hover:border-burgundy hover:bg-burgundy disabled:opacity-60"
                    :disabled="sedangMengunduhInvoice(ord.order_number)"
                    :aria-busy="sedangMengunduhInvoice(ord.order_number) ? 'true' : 'false'"
                    @click="unduhInvoicePdf(ord)"
                  >
                    <i
                      :class="[
                        'fa-solid text-[10px]',
                        sedangMengunduhInvoice(ord.order_number) ? 'fa-circle-notch fa-spin' : 'fa-download',
                      ]"
                      aria-hidden="true"
                    ></i>
                    <span>{{ sedangMengunduhInvoice(ord.order_number) ? 'Mengunduh...' : 'Invoice' }}</span>
                  </button>
                  <button
                    v-if="isOrderActivePending(ord)"
                    type="button"
                    class="rounded-[2px] border border-crimson/45 px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-crimson transition-colors hover:bg-crimson hover:text-ivory disabled:opacity-50"
                    :disabled="cancellationLoading || paymentLoading"
                    @click="mintaBatalkanOrder(ord.order_number)"
                  >
                    Batalkan
                  </button>
                </div>
              </div>
            </div>

            <!-- Paginasi -->
            <div
              v-if="sub.ordersPagination.total_pages > 1"
              class="flex flex-wrap items-center justify-between gap-2 border-t border-burgundy/15 bg-champagne/40 px-6 py-4 text-sm text-muted"
            >
              <span>
                Halaman {{ sub.ordersPagination.page }} dari {{ sub.ordersPagination.total_pages }}
                ({{ sub.ordersPagination.total }} transaksi)
              </span>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="ws-btn-paper px-4 py-1.5 text-sm font-semibold disabled:opacity-40"
                  :disabled="sub.ordersPagination.page <= 1 || sub.ordersLoading"
                  @click="muatRiwayat(sub.ordersPagination.page - 1)"
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  class="ws-btn-paper px-4 py-1.5 text-sm font-semibold disabled:opacity-40"
                  :disabled="sub.ordersPagination.page >= sub.ordersPagination.total_pages || sub.ordersLoading"
                  @click="muatRiwayat(sub.ordersPagination.page + 1)"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          </template>
        </div>
      </section>
    </template>

    <!-- Modal Konfirmasi Sederhana (hanya untuk pembatalan & simulasi dev, BUKAN modal invoice) -->
    <ConfirmModal
      :tampil="modalBatalkanPesanan"
      judul="Batalkan Pesanan?"
      pesan="Pesanan yang sedang menunggu pembayaran akan dibatalkan dan tidak dapat dibayar lagi."
      label-konfirmasi="Ya, Batalkan Pesanan"
      @batal="modalBatalkanPesanan = false"
      @konfirmasi="konfirmasiBatalkanOrder"
    />
    <ConfirmModal
      :tampil="modalUpgrade"
      judul="Aktifkan Premium?"
      pesan="Paket Premium akan langsung diaktifkan pada akun ini."
      label-konfirmasi="Ya, Aktifkan"
      @batal="modalUpgrade = false"
      @konfirmasi="upgrade"
    />
    <ConfirmModal
      :tampil="modalBatal"
      judul="Kembalikan ke Free?"
      pesan="Paket Premium akan dibatalkan dan akun kembali memakai batas paket Free."
      label-konfirmasi="Ya, Batalkan"
      @batal="modalBatal = false"
      @konfirmasi="kembaliKeFree"
    />
  </section>
</template>

<style scoped>
.ws-accordion-enter-active,
.ws-accordion-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.ws-accordion-enter-from,
.ws-accordion-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
