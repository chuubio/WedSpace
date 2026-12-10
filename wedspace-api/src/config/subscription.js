const { BILLING_CYCLES } = require('../utils/subscriptionCalendar');

const PAKET = {
  FREE: 'free',
  PREMIUM: 'premium',
  ADMIN: 'admin',
};

const STATUS_LANGGANAN = {
  ACTIVE: 'active',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
};

const ENTITLEMENT_KEYS = {
  ACTIVE_PROJECT_LIMIT: 'active_project_limit',
  AI_RECOMMENDATION_LIMIT: 'ai_recommendation_limit',
  PDF_EXPORT_ENABLED: 'pdf_export_enabled',
  PREMIUM_AI_ENABLED: 'premium_ai_enabled',
  DECORATION_ASSET_RECOMMENDATIONS_ENABLED: 'decoration_asset_recommendations_enabled',
  ADDITIONAL_3D_MODEL_SOURCES_ENABLED: 'additional_3d_model_sources_enabled',
};

function angkaPositifAtauDefault(nilai, cadangan) {
  if (nilai === undefined || nilai === null || String(nilai).trim() === '') return cadangan;
  const n = Number(nilai);
  return Number.isInteger(n) && n > 0 ? n : cadangan;
}

function buildPlansConfig(envSource = process.env) {
  const freeMaxProjects = angkaPositifAtauDefault(envSource.FREE_MAX_ACTIVE_PROJECTS, 2);
  const freeAiQuota = angkaPositifAtauDefault(envSource.FREE_AI_RECOMMENDATIONS_PER_WEEK, 3);
  const premiumMaxProjects = angkaPositifAtauDefault(envSource.PREMIUM_MAX_ACTIVE_PROJECTS, null);
  const premiumAiQuota = angkaPositifAtauDefault(envSource.PREMIUM_AI_RECOMMENDATIONS_PER_WEEK, 30);

  return {
    [PAKET.FREE]: {
      code: PAKET.FREE,
      name: 'Free',
      entitlements: {
        [ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT]: freeMaxProjects,
        [ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT]: freeAiQuota,
        [ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED]: false,
        [ENTITLEMENT_KEYS.PREMIUM_AI_ENABLED]: false,
        [ENTITLEMENT_KEYS.DECORATION_ASSET_RECOMMENDATIONS_ENABLED]: false,
        [ENTITLEMENT_KEYS.ADDITIONAL_3D_MODEL_SOURCES_ENABLED]: false,
      },
      // Alias kompatibilitas dengan struktur lama
      maks_proyek_aktif: freeMaxProjects,
      kuota_rekomendasi_per_minggu: freeAiQuota,
      ekspor_pdf: false,
    },
    [PAKET.PREMIUM]: {
      code: PAKET.PREMIUM,
      name: 'Premium',
      entitlements: {
        [ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT]: premiumMaxProjects, // null = tanpa batas
        [ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT]: premiumAiQuota,
        [ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED]: true,
        [ENTITLEMENT_KEYS.PREMIUM_AI_ENABLED]: true,
        [ENTITLEMENT_KEYS.DECORATION_ASSET_RECOMMENDATIONS_ENABLED]: true,
        [ENTITLEMENT_KEYS.ADDITIONAL_3D_MODEL_SOURCES_ENABLED]: true,
      },
      maks_proyek_aktif: premiumMaxProjects,
      kuota_rekomendasi_per_minggu: premiumAiQuota,
      ekspor_pdf: true,
    },
    [PAKET.ADMIN]: {
      code: PAKET.ADMIN,
      name: 'Admin',
      entitlements: {
        [ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT]: null,
        [ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT]: null,
        [ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED]: true,
        [ENTITLEMENT_KEYS.PREMIUM_AI_ENABLED]: true,
        [ENTITLEMENT_KEYS.DECORATION_ASSET_RECOMMENDATIONS_ENABLED]: true,
        [ENTITLEMENT_KEYS.ADDITIONAL_3D_MODEL_SOURCES_ENABLED]: true,
      },
      maks_proyek_aktif: null,
      kuota_rekomendasi_per_minggu: null,
      ekspor_pdf: true,
    },
  };
}

const PLANS = buildPlansConfig();

const BATAS_PAKET = {
  [PAKET.FREE]: PLANS[PAKET.FREE],
  [PAKET.PREMIUM]: PLANS[PAKET.PREMIUM],
  [PAKET.ADMIN]: PLANS[PAKET.ADMIN],
};

const DURASI_PREMIUM_HARI = angkaPositifAtauDefault(process.env.PREMIUM_DURATION_DAYS, 30);
const JENDELA_KUOTA_REKOMENDASI_HARI = 7;
const DEFAULT_INVOICE_EXPIRY_HOURS = 24;

function getInvoiceExpiryHours(envSource = process.env) {
  return angkaPositifAtauDefault(envSource.SUBSCRIPTION_INVOICE_EXPIRY_HOURS, DEFAULT_INVOICE_EXPIRY_HOURS);
}

function getPlanConfig(plan) {
  return PLANS[plan] || PLANS[PAKET.FREE];
}

function getPlanEntitlements(plan) {
  return { ...getPlanConfig(plan).entitlements };
}

function batasPaket(plan) {
  return getPlanConfig(plan);
}

/**
 * Parser ketat harga IDR: hanya menerima bilangan bulat positif (> 0), tanpa desimal atau simbol.
 * Mengembalikan null bila kosong, atau angka positif bila valid, atau { invalid: true } bila rusak.
 */
function parseConfiguredPositiveIdr(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (trimmed === '') return null;
  if (!/^[1-9]\d*$/.test(trimmed)) return { invalid: true };
  const amount = Number(trimmed);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { invalid: true };
  return amount;
}

/**
 * Mengambil harga Premium terkonfigurasi untuk billingCycle ('monthly' | 'yearly').
 * Menolak secara tegas (PLAN_PRICE_NOT_CONFIGURED) jika belum diisi, 0, negatif, desimal, atau tidak valid.
 * Tidak pernah menyubstitusi angka acak atau harga placeholder.
 */
function getConfiguredPremiumPrice(billingCycle, envSource = process.env) {
  const cycle = String(billingCycle || '').trim().toLowerCase();
  if (cycle !== BILLING_CYCLES.MONTHLY && cycle !== BILLING_CYCLES.YEARLY) {
    const err = new Error('Billing cycle tidak valid (gunakan monthly atau yearly).');
    err.code = 'INVALID_BILLING_CYCLE';
    err.status = 400;
    throw err;
  }

  const envKey = cycle === BILLING_CYCLES.YEARLY ? 'PREMIUM_YEARLY_PRICE_IDR' : 'PREMIUM_MONTHLY_PRICE_IDR';
  const parsed = parseConfiguredPositiveIdr(envSource[envKey]);
  if (parsed === null || typeof parsed !== 'number') {
    const err = new Error(`Harga paket Premium (${cycle}) belum dikonfigurasi dengan benar pada ${envKey}.`);
    err.code = 'PLAN_PRICE_NOT_CONFIGURED';
    err.status = 503;
    err.envKey = envKey;
    throw err;
  }

  return {
    billingCycle: cycle,
    amountIdr: parsed,
    currency: 'IDR',
    configured: true,
  };
}

/**
 * Ringkasan status konfigurasi harga (tanpa throw) untuk respons API & UI.
 */
function getPremiumPricingStatus(envSource = process.env) {
  const monthly = parseConfiguredPositiveIdr(envSource.PREMIUM_MONTHLY_PRICE_IDR);
  const yearly = parseConfiguredPositiveIdr(envSource.PREMIUM_YEARLY_PRICE_IDR);
  return {
    currency: 'IDR',
    invoice_expiry_hours: getInvoiceExpiryHours(envSource),
    monthly: {
      configured: typeof monthly === 'number',
      amount_idr: typeof monthly === 'number' ? monthly : null,
    },
    yearly: {
      configured: typeof yearly === 'number',
      amount_idr: typeof yearly === 'number' ? yearly : null,
    },
  };
}

/**
 * Endpoint simulasi langganan HANYA boleh aktif apabila:
 * NODE_ENV !== 'production' DAN ENABLE_SUBSCRIPTION_SIMULATION === 'true'.
 * Default: nonaktif.
 */
function isSubscriptionSimulationEnabled(envSource = process.env) {
  const nodeEnv = String(envSource.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production') return false;
  return String(envSource.ENABLE_SUBSCRIPTION_SIMULATION || '').trim().toLowerCase() === 'true';
}

function pesanBatasProyek(maks) {
  return `Anda telah mencapai batas ${maks} proyek aktif pada paket Free. Upgrade ke Premium untuk membuat lebih banyak proyek.`;
}

function pesanKuotaRekomendasi(kuota, plan) {
  const label = plan === PAKET.FREE ? 'Free' : 'Premium';
  return `Kuota rekomendasi AI paket ${label} sudah habis (${kuota} rekomendasi per minggu untuk setiap proyek). Upgrade ke Premium untuk kuota lebih besar.`;
}

module.exports = {
  PAKET,
  STATUS_LANGGANAN,
  BILLING_CYCLES,
  ENTITLEMENT_KEYS,
  PLANS,
  BATAS_PAKET,
  DURASI_PREMIUM_HARI,
  JENDELA_KUOTA_REKOMENDASI_HARI,
  buildPlansConfig,
  getPlanConfig,
  getPlanEntitlements,
  batasPaket,
  getConfiguredPremiumPrice,
  getPremiumPricingStatus,
  getInvoiceExpiryHours,
  isSubscriptionSimulationEnabled,
  pesanBatasProyek,
  pesanKuotaRekomendasi,
};
