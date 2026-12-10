import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useAuthStore } from './auth'

import { API_URL as API } from '../config/api'

export const useSubscriptionStore = defineStore('subscription', () => {
  const auth = useAuthStore()

  const ringkasan = ref(null)
  const sibuk = ref(false)
  const error = ref('')
  let tokenCache = null

  const orders = ref([])
  const ordersPagination = ref({ page: 1, limit: 10, total: 0, total_pages: 1 })
  const ordersLoading = ref(false)
  const ordersError = ref('')
  const orderActionBusy = ref(false)

  // Stage 13: Konfigurasi publik Midtrans Snap Sandbox (tanpa Server Key)
  const paymentConfig = ref({
    enabled: false,
    provider: 'midtrans',
    environment: 'sandbox',
    client_key: null,
    snap_js_url: null,
    payment_methods: [],
    disabled_code: null,
    disabled_reason: '',
  })
  const paymentBusy = ref(false)

  const plan = computed(() => ringkasan.value?.plan || 'free')
  const status = computed(() => ringkasan.value?.status || 'active')
  const billingCycle = computed(() => ringkasan.value?.billing_cycle || null)
  const namaPaket = computed(() => ({ free: 'Free', premium: 'Premium', admin: 'Admin' }[plan.value] || 'Free'))
  const adalahPremium = computed(() => plan.value === 'premium')
  const adalahAdmin = computed(() => plan.value === 'admin')
  const simulationEnabled = computed(() => Boolean(ringkasan.value?.simulation_enabled))
  const pricing = computed(() => ringkasan.value?.pricing || {
    currency: 'IDR',
    invoice_expiry_hours: 24,
    monthly: { configured: false, amount_idr: null },
    yearly: { configured: false, amount_idr: null },
  })

  const entitlements = computed(() => ringkasan.value?.entitlements || {
    active_project_limit: 2,
    ai_recommendation_limit: 3,
    pdf_export_enabled: false,
    premium_ai_enabled: false,
    decoration_asset_recommendations_enabled: false,
    additional_3d_model_sources_enabled: false,
  })

  const batas = computed(() => ringkasan.value?.batas || {
    maks_proyek_aktif: entitlements.value.active_project_limit,
    kuota_rekomendasi_per_minggu: entitlements.value.ai_recommendation_limit,
    ekspor_pdf: entitlements.value.pdf_export_enabled,
    jendela_kuota_hari: 7,
  })

  const maksProyek = computed(() => entitlements.value.active_project_limit ?? null)
  const proyekAktif = computed(() => ringkasan.value?.pemakaian?.proyek_aktif ?? 0)
  const proyekTersisa = computed(() => (maksProyek.value === null ? null : Math.max(maksProyek.value - proyekAktif.value, 0)))
  const proyekPenuh = computed(() => maksProyek.value !== null && proyekAktif.value >= maksProyek.value)
  const bisaEksporPdf = computed(() => Boolean(entitlements.value.pdf_export_enabled))
  const premiumAiAktif = computed(() => Boolean(entitlements.value.premium_ai_enabled))
  const rekomendasiAsetDekorasiAktif = computed(() => Boolean(entitlements.value.decoration_asset_recommendations_enabled))
  const sumberModel3DTambahanAktif = computed(() => Boolean(entitlements.value.additional_3d_model_sources_enabled))

  async function muat(paksa = false) {
    if (!auth.sudahLogin) {
      ringkasan.value = null
      return null
    }
    if (ringkasan.value && !paksa && tokenCache === auth.token) return ringkasan.value

    sibuk.value = true
    error.value = ''
    try {
      const res = await fetch(`${API}/subscription/me`, { headers: auth.authHeader() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal memuat paket langganan.')
      ringkasan.value = data
      tokenCache = auth.token
      return data
    } catch (err) {
      error.value = err.message
      throw err
    } finally {
      sibuk.value = false
    }
  }

  async function aktifkanPremium(billingCycleOrHari) {
    sibuk.value = true
    error.value = ''
    try {
      const body =
        typeof billingCycleOrHari === 'number'
          ? { hari: billingCycleOrHari }
          : billingCycleOrHari
            ? { billing_cycle: billingCycleOrHari }
            : {}
      const res = await fetch(`${API}/subscription/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal mengaktifkan Premium.')
      ringkasan.value = data
      return data
    } catch (err) {
      error.value = err.message
      throw err
    } finally {
      sibuk.value = false
    }
  }

  async function kembalikanKeFree() {
    sibuk.value = true
    error.value = ''
    try {
      const res = await fetch(`${API}/subscription/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify({}),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal membatalkan Premium.')
      ringkasan.value = data
      return data
    } catch (err) {
      error.value = err.message
      throw err
    } finally {
      sibuk.value = false
    }
  }

  async function muatPesanan(page = 1, limit = 10) {
    if (!auth.sudahLogin) {
      orders.value = []
      ordersPagination.value = { page: 1, limit: 10, total: 0, total_pages: 1 }
      return null
    }
    ordersLoading.value = true
    ordersError.value = ''
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) })
      const res = await fetch(`${API}/subscription/orders?${qs.toString()}`, {
        headers: auth.authHeader(),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal memuat riwayat pesanan langganan.')
      orders.value = Array.isArray(data.items) ? data.items : []
      ordersPagination.value = data.pagination || { page, limit, total: orders.value.length, total_pages: 1 }
      return data
    } catch (err) {
      ordersError.value = err.message
      throw err
    } finally {
      ordersLoading.value = false
    }
  }

  async function buatPesanan(billingCycle) {
    orderActionBusy.value = true
    error.value = ''
    try {
      const res = await fetch(`${API}/subscription/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify({ billing_cycle: billingCycle }),
      })
      const data = await res.json()
      if (!res.ok) {
        const err = new Error(data.pesan || 'Gagal membuat pesanan langganan.')
        err.code = data.code
        err.existingOrderNumber = data.existing_order_number || null
        throw err
      }
      return data
    } finally {
      orderActionBusy.value = false
    }
  }

  async function muatInvoice(orderNumber) {
    orderActionBusy.value = true
    try {
      const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/invoice`, {
        headers: auth.authHeader(),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal memuat detail invoice.')
      return data.invoice
    } finally {
      orderActionBusy.value = false
    }
  }

  async function unduhInvoicePdf(orderNumber, fallbackInvoiceNumber = null) {
    let res
    try {
      res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/invoice.pdf`, {
        headers: auth.authHeader(),
      })
    } catch {
      throw new Error('Gagal terhubung ke server untuk mengunduh invoice PDF. Periksa koneksi Anda.')
    }

    if (!res.ok) {
      let pesan = ''
      try {
        const data = await res.json()
        pesan = data?.pesan || ''
      } catch {
        pesan = ''
      }
      if (!pesan) {
        if (res.status === 401 || res.status === 403) {
          pesan = 'Anda tidak memiliki akses untuk mengunduh invoice ini.'
        } else if (res.status === 404) {
          pesan = 'Pesanan atau data invoice tidak ditemukan.'
        } else {
          pesan = 'Gagal mengunduh dokumen PDF invoice.'
        }
      }
      throw new Error(pesan)
    }

    const contentType = String(res.headers.get('content-type') || '').toLowerCase()
    if (!contentType.includes('application/pdf')) {
      throw new Error('Format dokumen invoice yang diterima tidak valid.')
    }

    const disposition = String(res.headers.get('content-disposition') || '')
    const match = disposition.match(/filename="?([^";\n]+)"?/i)
    const fallbackBase = String(fallbackInvoiceNumber || orderNumber || 'wedspace-invoice').replace(/[^A-Za-z0-9._-]/g, '_')
    const filename = (match && match[1] ? match[1].trim() : `${fallbackBase}.pdf`)
    const blob = await res.blob()
    return { blob, filename }
  }

  async function batalkanPesanan(orderNumber) {
    orderActionBusy.value = true
    try {
      const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify({}),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal membatalkan pesanan.')
      return data
    } finally {
      orderActionBusy.value = false
    }
  }

  async function muatKonfigurasiPembayaran() {
    if (!auth.sudahLogin) return paymentConfig.value
    try {
      const res = await fetch(`${API}/subscription/payment-config`, {
        headers: auth.authHeader(),
      })
      const data = await res.json()
      if (res.ok) {
        paymentConfig.value = data
      }
      return paymentConfig.value
    } catch {
      return paymentConfig.value
    }
  }

  async function buatSnapToken(orderNumber, paymentMethod = null) {
    paymentBusy.value = true
    try {
      const payload = paymentMethod ? { payment_method: paymentMethod } : {}
      const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/snap-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) {
        const err = new Error(data.pesan || 'Gagal membuat sesi pembayaran Midtrans Sandbox.')
        err.code = data.code || 'PAYMENT_TOKEN_ERROR'
        throw err
      }
      return data
    } finally {
      paymentBusy.value = false
    }
  }

  async function buatPembayaranCore(orderNumber, paymentMethod, cardTokenId = null) {
    paymentBusy.value = true
    try {
      const body = { payment_method: paymentMethod }
      if (cardTokenId) body.card_token_id = cardTokenId
      const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        const err = new Error(data.pesan || 'Gagal membuat transaksi pembayaran.')
        err.code = data.code || 'PAYMENT_CREATE_ERROR'
        throw err
      }
      return data
    } finally {
      paymentBusy.value = false
    }
  }

  async function muatInstruksiPembayaran(orderNumber) {
    const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/payment-instructions`, {
      headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal memuat instruksi pembayaran.')
    }
    return data
  }

  async function periksaStatusMidtrans(orderNumber) {
    const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/payment-status`, {
      headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) {
      const err = new Error(data.pesan || 'Gagal memeriksa status transaksi dari Midtrans.')
      err.code = data.code || 'PAYMENT_STATUS_ERROR'
      throw err
    }
    return data
  }

  async function muatStatusPembayaran(orderNumber) {
    const res = await fetch(`${API}/subscription/orders/${encodeURIComponent(orderNumber)}/payment`, {
      headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat status sesi pembayaran.')
    return data
  }

  function kosongkan() {
    ringkasan.value = null
    error.value = ''
    tokenCache = null
    orders.value = []
    ordersPagination.value = { page: 1, limit: 10, total: 0, total_pages: 1 }
    ordersError.value = ''
    paymentConfig.value = {
      enabled: false,
      provider: 'midtrans',
      environment: 'sandbox',
      client_key: null,
      snap_js_url: null,
      payment_methods: [],
      disabled_code: null,
      disabled_reason: '',
    }
  }

  return {
    ringkasan,
    sibuk,
    error,
    orders,
    ordersPagination,
    ordersLoading,
    ordersError,
    orderActionBusy,
    paymentConfig,
    paymentBusy,
    plan,
    status,
    billingCycle,
    namaPaket,
    adalahPremium,
    adalahAdmin,
    simulationEnabled,
    pricing,
    entitlements,
    batas,
    maksProyek,
    proyekAktif,
    proyekTersisa,
    proyekPenuh,
    bisaEksporPdf,
    premiumAiAktif,
    rekomendasiAsetDekorasiAktif,
    sumberModel3DTambahanAktif,
    muat,
    aktifkanPremium,
    kembalikanKeFree,
    muatPesanan,
    buatPesanan,
    muatInvoice,
    unduhInvoicePdf,
    batalkanPesanan,
    muatKonfigurasiPembayaran,
    buatSnapToken,
    buatPembayaranCore,
    muatInstruksiPembayaran,
    periksaStatusMidtrans,
    muatStatusPembayaran,
    kosongkan,
  }
})
