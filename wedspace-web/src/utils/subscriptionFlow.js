/**
 * Helper logika UI & state halaman Langganan WedSpace.
 *
 * Prinsip integritas:
 * - Harga, masa berlaku invoice, metode pembayaran aktif, dan entitlement seluruhnya bersumber dari backend.
 * - Hanya menampilkan metode pembayaran yang benar-benar aktif pada `GET /api/subscription/payment-config`.
 * - Tidak ada mode simulasi lokal palsu pada alur checkout pengguna.
 * - Tidak pernah menghitung harga sepihak atau mengaktifkan Premium dari browser.
 */

const PAYMENT_METHOD_META = Object.freeze({
  other_qris: {
    label: 'QRIS',
    shortCategory: 'QRIS',
    category: 'qris',
    icon: 'fa-solid fa-qrcode',
    bankName: null,
  },
  bca_va: {
    label: 'BCA Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'BCA',
  },
  bni_va: {
    label: 'BNI Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'BNI',
  },
  bri_va: {
    label: 'BRI Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'BRI',
  },
  permata_va: {
    label: 'Permata Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'Permata',
  },
  gopay: {
    label: 'GoPay',
    shortCategory: 'E-Wallet',
    category: 'ewallet',
    icon: 'fa-solid fa-wallet',
    bankName: null,
  },
  shopeepay: {
    label: 'ShopeePay',
    shortCategory: 'E-Wallet',
    category: 'ewallet',
    icon: 'fa-solid fa-bag-shopping',
    bankName: null,
  },
  credit_card: {
    label: 'Kartu Kredit / Debit',
    shortCategory: 'Visa · Mastercard · JCB',
    category: 'card',
    icon: 'fa-regular fa-credit-card',
    bankName: null,
  },
  alfamart: {
    label: 'Alfamart',
    shortCategory: 'Gerai Retail',
    category: 'retail',
    icon: 'fa-solid fa-store',
    bankName: null,
  },
  indomaret: {
    label: 'Indomaret',
    shortCategory: 'Gerai Retail',
    category: 'retail',
    icon: 'fa-solid fa-store',
    bankName: null,
  },
  cimb_va: {
    label: 'CIMB Niaga Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'CIMB Niaga',
  },
  danamon_va: {
    label: 'Danamon Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'Danamon',
  },
  bsi_va: {
    label: 'BSI Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'BSI',
  },
  seabank_va: {
    label: 'SeaBank Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'SeaBank',
  },
  saqu_va: {
    label: 'Bank Saqu Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'Bank Saqu',
  },
  other_va: {
    label: 'Bank Lain Virtual Account',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'Bank Lain',
  },
  echannel: {
    label: 'Mandiri Bill Payment',
    shortCategory: 'Virtual Account',
    category: 'va',
    icon: 'fa-solid fa-building-columns',
    bankName: 'Mandiri',
  },
})

const BANK_CODE_TO_METHOD_CODE = Object.freeze({
  BCA: 'bca_va',
  BNI: 'bni_va',
  BRI: 'bri_va',
  PERMATA: 'permata_va',
  CIMB: 'cimb_va',
  MANDIRI: 'echannel',
  DANAMON: 'danamon_va',
  BSI: 'bsi_va',
  SEABANK: 'seabank_va',
  SAQU: 'saqu_va',
})

const TERMINAL_PAYMENT_STATUSES = Object.freeze(new Set(['success', 'cancelled', 'expired', 'failed']))

/**
 * Menentukan status tampilan pembayaran secara konsisten dari data backend terbaru
 * (prioritas: provider_status terverifikasi -> status terminal order -> pending).
 */
export function resolveOrderDisplayStatus(order = null, instruction = null) {
  const provStatus = String(
    instruction?.provider_status ||
      order?.provider_status ||
      order?.latest_payment?.provider_status ||
      ''
  )
    .trim()
    .toLowerCase()
  const explicitDisplay = String(
    instruction?.display_payment_status || order?.display_payment_status || ''
  )
    .trim()
    .toLowerCase()
  const rawOrderStatus = String(
    order?.invoice_status || order?.status || instruction?.order_status || ''
  )
    .trim()
    .toLowerCase()
  const txStatus = String(order?.latest_payment?.status || '').trim().toLowerCase()

  if (provStatus === 'settlement' || provStatus === 'capture_accept') return 'success'
  if (provStatus === 'capture_challenge') return 'verifying'

  if (rawOrderStatus === 'paid') return 'success'
  if (rawOrderStatus === 'cancelled' || provStatus === 'cancel' || txStatus === 'cancelled') return 'cancelled'
  if (rawOrderStatus === 'expired' || provStatus === 'expire' || txStatus === 'expired') return 'expired'
  if (
    rawOrderStatus === 'failed' ||
    provStatus === 'deny' ||
    provStatus === 'failure' ||
    provStatus === 'refund' ||
    provStatus === 'chargeback' ||
    txStatus === 'failed'
  ) {
    return 'failed'
  }

  if (explicitDisplay) return explicitDisplay
  return 'pending'
}

export function isTerminalPaymentStatus(displayStatus) {
  return TERMINAL_PAYMENT_STATUSES.has(String(displayStatus || '').trim().toLowerCase())
}

/**
 * Mengembalikan true HANYA jika pesanan benar-benar masih menunggu tindakan pembayaran aktif.
 */
export function isOrderActivePending(order = null, instruction = null, nowMs = Date.now()) {
  if (!order) return false
  const rawOrderStatus = String(order.invoice_status || order.status || '').trim().toLowerCase()
  if (rawOrderStatus !== 'pending') return false
  if (order.is_active_order === false && !instruction) return false
  if (instruction?.is_active_payment === false) return false

  const displayStatus = resolveOrderDisplayStatus(order, instruction)
  if (displayStatus !== 'pending') return false

  const expiryIso = instruction?.expires_at || order.expires_at || null
  if (!expiryIso) return true
  const expMs = new Date(expiryIso).getTime()
  return Number.isFinite(expMs) && expMs > nowMs
}

export function getPaymentStatusBadge(orderOrStatus, instruction = null) {
  const isObj = orderOrStatus && typeof orderOrStatus === 'object'
  const key = isObj
    ? resolveOrderDisplayStatus(orderOrStatus, instruction)
    : String(orderOrStatus || 'pending').trim().toLowerCase()

  const peta = {
    success: { label: 'BERHASIL', kelas: 'bg-emerald-900 text-ivory' },
    verifying: { label: 'MENUNGGU VERIFIKASI', kelas: 'bg-champagne text-burgundy border border-burgundy/35' },
    pending: { label: 'MENUNGGU PEMBAYARAN', kelas: 'bg-champagne text-burgundy border border-burgundy/25' },
    expired: { label: 'KEDALUWARSA', kelas: 'bg-burgundy/15 text-muted' },
    cancelled: { label: 'DIBATALKAN', kelas: 'bg-crimson/15 text-crimson' },
    failed: { label: 'GAGAL', kelas: 'bg-crimson text-ivory' },
  }
  return peta[key] || peta.pending
}

/**
 * Sumber kebenaran tunggal untuk label metode pembayaran & bank pada kartu Pesanan.
 * Prioritas ketat: data transaksi tersimpan (`instruction`) -> data order tersimpan (`order`) -> pilihan UI (`selectedPaymentMethod`).
 * Tidak pernah memakai BCA sebagai fallback bila bank tidak diketahui.
 */
export function resolvePaymentMethodDisplay({ instruction = null, selectedPaymentMethod = null, order = null } = {}) {
  const rawBank = String(instruction?.bank_name || order?.bank_name || '').trim().toUpperCase()
  const providerType = String(instruction?.provider_payment_type || order?.provider_payment_type || '')
    .trim()
    .toLowerCase()
  const persistedMethodCode = String(instruction?.payment_method || order?.payment_method || '')
    .trim()
    .toLowerCase()

  // 1. Jika ada bank aktual dari transaksi tersimpan, gunakan itu agar tidak pernah bertentangan dengan nomor VA
  let resolvedCode = ''
  if (rawBank && BANK_CODE_TO_METHOD_CODE[rawBank]) {
    resolvedCode = BANK_CODE_TO_METHOD_CODE[rawBank]
  } else if (providerType === 'permata') {
    resolvedCode = 'permata_va'
  } else if (providerType === 'echannel') {
    resolvedCode = 'echannel'
  } else if (persistedMethodCode) {
    resolvedCode = persistedMethodCode
  } else if (selectedPaymentMethod?.code) {
    resolvedCode = String(selectedPaymentMethod.code).trim().toLowerCase()
  }

  const meta = resolvedCode ? PAYMENT_METHOD_META[resolvedCode] || null : null
  const bankLabel = rawBank || (meta?.bankName ? meta.bankName.toUpperCase() : null)

  let label =
    meta?.label ||
    instruction?.payment_method_label ||
    (bankLabel ? `${bankLabel} Virtual Account` : null) ||
    selectedPaymentMethod?.label ||
    'Pembayaran Online'

  const category =
    instruction?.instruction_type ||
    meta?.category ||
    selectedPaymentMethod?.category ||
    (bankLabel ? 'va' : 'qris')

  const upperLabel = String(label).trim().toUpperCase()
  const vaHeading =
    category === 'va'
      ? meta?.label
        ? meta.label.toUpperCase()
        : bankLabel
          ? `${bankLabel} VIRTUAL ACCOUNT`
          : upperLabel
      : upperLabel

  return {
    code: resolvedCode || null,
    category,
    label,
    upperLabel,
    bankLabel,
    vaHeading,
  }
}

export function formatIdr(nilai) {
  const num = Number(nilai)
  if (!Number.isFinite(num)) return '-'
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num)
}

/**
 * Mengembalikan daftar metode pembayaran yang benar-benar aktif pada backend (`GET /api/subscription/payment-config`).
 */
export function buildAvailablePaymentMethods(paymentConfig) {
  if (!paymentConfig?.enabled || !Array.isArray(paymentConfig.payment_methods)) {
    return []
  }
  return paymentConfig.payment_methods
    .filter((m) => m && typeof m.code === 'string' && m.code.trim())
    .map((m) => {
      const code = m.code.trim().toLowerCase()
      const meta = PAYMENT_METHOD_META[code] || {
        label: m.label || code.toUpperCase(),
        shortCategory: m.category === 'qris' ? 'QRIS' : 'Pembayaran Online',
        category: m.category || 'va',
        icon: m.category === 'qris' ? 'fa-solid fa-qrcode' : 'fa-solid fa-building-columns',
        bankName: m.label || null,
      }
      return {
        code,
        label: m.label || meta.label,
        shortCategory: meta.shortCategory,
        category: m.category || meta.category,
        icon: meta.icon,
        bankName: meta.bankName,
      }
    })
}

/**
 * Menghitung ringkasan pembelian murni dari harga resmi backend (`pricing`).
 */
export function buildPurchaseSummary({ selectedBillingCycle, pricing, availableMethods, selectedPaymentMethod }) {
  const isYearly = selectedBillingCycle === 'yearly'
  const isMonthly = selectedBillingCycle === 'monthly'
  const selectedPricing = isYearly ? pricing?.yearly : isMonthly ? pricing?.monthly : null
  const amountIdr = selectedPricing?.configured ? Number(selectedPricing.amount_idr) : null

  let annualSavings = null
  if (isYearly && pricing?.monthly?.configured && pricing?.yearly?.configured) {
    const diff = Number(pricing.monthly.amount_idr) * 12 - Number(pricing.yearly.amount_idr)
    if (diff > 0) annualSavings = diff
  }

  const chosenMethod = Array.isArray(availableMethods)
    ? availableMethods.find((m) => m.code === selectedPaymentMethod) || null
    : null

  return {
    planName: isYearly ? 'WedSpace Premium Tahunan' : isMonthly ? 'WedSpace Premium Bulanan' : '-',
    cycleLabel: isYearly ? 'Tahunan (1 tahun kalender)' : isMonthly ? 'Bulanan (1 bulan kalender)' : '-',
    amountIdr,
    currency: pricing?.currency || 'IDR',
    annualSavings,
    totalIdr: amountIdr,
    selectedMethod: chosenMethod,
    configured: Boolean(selectedPricing?.configured && Number.isInteger(amountIdr) && amountIdr > 0),
  }
}

/**
 * Menentukan apakah tombol "Beli Premium" dapat diaktifkan sesuai aturan keamanan & UX.
 */
export function evaluateCheckoutReadiness({
  selectedBillingCycle,
  selectedPaymentMethod,
  paymentConfig,
  pricing,
  orderCreationLoading,
  pendingOrder,
}) {
  const availableMethods = buildAvailablePaymentMethods(paymentConfig)
  const methodValid = availableMethods.some((m) => m.code === selectedPaymentMethod)
  const cycleSelected = selectedBillingCycle === 'monthly' || selectedBillingCycle === 'yearly'
  const selectedPricing = selectedBillingCycle === 'yearly' ? pricing?.yearly : pricing?.monthly
  const priceReady = Boolean(selectedPricing?.configured && Number(selectedPricing.amount_idr) > 0)
  const hasConflict = Boolean(
    pendingOrder &&
      pendingOrder.status === 'pending' &&
      pendingOrder.billing_cycle &&
      cycleSelected &&
      pendingOrder.billing_cycle !== selectedBillingCycle
  )

  const canSubmit =
    cycleSelected &&
    methodValid &&
    Boolean(paymentConfig?.enabled) &&
    priceReady &&
    !orderCreationLoading &&
    !hasConflict

  return {
    canSubmit,
    hasConflict,
    methodValid,
    priceReady,
  }
}

/**
 * Mengelompokkan benefit WedSpace secara akurat berdasarkan konfigurasi entitlement backend.
 */
export function buildBenefitGroups(paketFree = {}, paketPremium = {}) {
  const freeProjLimit = paketFree.active_project_limit ?? paketFree.maks_proyek_aktif ?? 2
  const premProjLimit = paketPremium.active_project_limit ?? paketPremium.maks_proyek_aktif ?? null
  const freeAiLimit = paketFree.ai_recommendation_limit ?? paketFree.kuota_rekomendasi_per_minggu ?? 3
  const premAiLimit = paketPremium.ai_recommendation_limit ?? paketPremium.kuota_rekomendasi_per_minggu ?? 30

  const freePdf = Boolean(paketFree.pdf_export_enabled ?? paketFree.ekspor_pdf)
  const premPdf = Boolean(paketPremium.pdf_export_enabled ?? paketPremium.ekspor_pdf ?? true)
  const freePremAi = Boolean(paketFree.premium_ai_enabled)
  const premPremAi = Boolean(paketPremium.premium_ai_enabled ?? true)
  const freeDecoRec = Boolean(paketFree.decoration_asset_recommendations_enabled)
  const premDecoRec = Boolean(paketPremium.decoration_asset_recommendations_enabled ?? true)
  const free3dRec = Boolean(paketFree.additional_3d_model_sources_enabled)
  const prem3dRec = Boolean(paketPremium.additional_3d_model_sources_enabled ?? true)

  return [
    {
      kategori: 'Manajemen Proyek',
      ikon: 'fa-solid fa-folder-open',
      ringkas: premProjLimit ? `Hingga ${premProjLimit} proyek aktif` : 'Proyek aktif tanpa batas',
      free: `${freeProjLimit} proyek aktif`,
      premium: premProjLimit ? `${premProjLimit} proyek aktif` : 'Tanpa batas proyek aktif',
    },
    {
      kategori: 'AI Recommendation & AI Premium',
      ikon: 'fa-solid fa-wand-magic-sparkles',
      ringkas: `${premAiLimit} rekomendasi/minggu/proyek + kapabilitas AI Premium`,
      free: `${freeAiLimit}/minggu/proyek (AI Premium: ${freePremAi ? 'Tersedia' : 'Belum tersedia'})`,
      premium: `${premAiLimit}/minggu/proyek (AI Premium: ${premPremAi ? 'Tersedia' : 'Belum tersedia'})`,
    },
    {
      kategori: 'Ekspor Rancangan ke PDF',
      ikon: 'fa-solid fa-file-pdf',
      ringkas: premPdf ? 'Ekspor dokumen rancangan & estimasi ke PDF' : 'Belum tersedia',
      free: freePdf ? 'Tersedia' : 'Belum tersedia',
      premium: premPdf ? 'Tersedia' : 'Belum tersedia',
    },
    {
      kategori: 'Katalog Dekorasi & Workspace 2D/3D',
      ikon: 'fa-solid fa-cubes',
      ringkas: 'Layout 2D, visualisasi 3D, estimasi biaya, dan katalog dekorasi',
      free: 'Tersedia (fitur inti)',
      premium: 'Tersedia (fitur inti)',
    },
    {
      kategori: 'Rekomendasi Sumber Aset Dekorasi & Model 3D',
      ikon: 'fa-solid fa-compass-drafting',
      ringkas: 'Akses rekomendasi aset dekorasi tambahan & sumber model 3D tambahan',
      free: freeDecoRec || free3dRec ? 'Sebagian tersedia' : 'Belum tersedia',
      premium: premDecoRec && prem3dRec ? 'Tersedia penuh' : 'Sesuai entitlement aktif',
    },
  ]
}
