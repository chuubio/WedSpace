/**
 * Konfigurasi Midtrans WedSpace (Sandbox & Production-Ready).
 *
 * Aturan keamanan ketat:
 * - Mendukung `MIDTRANS_ENVIRONMENT=sandbox` (development/testing) dan `MIDTRANS_ENVIRONMENT=production`.
 * - Pada `NODE_ENV=production`, konfigurasi `sandbox` DITOLAK KERAS (fail-closed) untuk mencegah
 *   aktivasi Premium gratis melalui transaksi simulasi Sandbox.
 * - Hanya mengizinkan origin resmi Midtrans sesuai environment yang dipilih (allowlist ketat).
 * - `MIDTRANS_SERVER_KEY` dan `MIDTRANS_SIGNATURE_SECRET_KEY` hanya diakses di backend.
 * - Daftar metode pembayaran harus eksplisit dikonfigurasi lewat `MIDTRANS_ENABLED_PAYMENTS`
 *   dan divalidasi terhadap whitelist yang disetujui.
 */

const ALLOWED_SANDBOX_BASE_URL = 'https://app.sandbox.midtrans.com';
const ALLOWED_SANDBOX_SNAP_JS_URL = 'https://app.sandbox.midtrans.com/snap/snap.js';
const ALLOWED_SANDBOX_CORE_API_BASE_URL = 'https://api.sandbox.midtrans.com';

const ALLOWED_PRODUCTION_BASE_URL = 'https://app.midtrans.com';
const ALLOWED_PRODUCTION_SNAP_JS_URL = 'https://app.midtrans.com/snap/snap.js';
const ALLOWED_PRODUCTION_CORE_API_BASE_URL = 'https://api.midtrans.com';

const DEFAULT_TIMEOUT_MS = 15000;

function resolveAllowedMidtransUrls(environment) {
  if (environment === 'production') {
    return {
      snapBaseUrl: ALLOWED_PRODUCTION_BASE_URL,
      snapJsUrl: ALLOWED_PRODUCTION_SNAP_JS_URL,
      coreApiBaseUrl: ALLOWED_PRODUCTION_CORE_API_BASE_URL,
    };
  }
  return {
    snapBaseUrl: ALLOWED_SANDBOX_BASE_URL,
    snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL,
    coreApiBaseUrl: ALLOWED_SANDBOX_CORE_API_BASE_URL,
  };
}

const SUPPORTED_PAYMENT_METHODS = Object.freeze({
  other_qris: { code: 'other_qris', label: 'QRIS', category: 'qris' },
  bca_va: { code: 'bca_va', label: 'BCA Virtual Account', category: 'va' },
  bni_va: { code: 'bni_va', label: 'BNI Virtual Account', category: 'va' },
  bri_va: { code: 'bri_va', label: 'BRI Virtual Account', category: 'va' },
  permata_va: { code: 'permata_va', label: 'Permata Virtual Account', category: 'va' },
  gopay: { code: 'gopay', label: 'GoPay', category: 'ewallet' },
  shopeepay: { code: 'shopeepay', label: 'ShopeePay', category: 'ewallet' },
  credit_card: { code: 'credit_card', label: 'Kartu Kredit / Debit', category: 'card' },
  alfamart: { code: 'alfamart', label: 'Alfamart', category: 'retail' },
  indomaret: { code: 'indomaret', label: 'Indomaret', category: 'retail' },
  cimb_va: { code: 'cimb_va', label: 'CIMB Niaga Virtual Account', category: 'va' },
  danamon_va: { code: 'danamon_va', label: 'Danamon Virtual Account', category: 'va' },
  bsi_va: { code: 'bsi_va', label: 'BSI Virtual Account', category: 'va' },
  seabank_va: { code: 'seabank_va', label: 'SeaBank Virtual Account', category: 'va' },
  saqu_va: { code: 'saqu_va', label: 'Bank Saqu Virtual Account', category: 'va' },
  other_va: { code: 'other_va', label: 'Bank Lain Virtual Account', category: 'va' },
  echannel: { code: 'echannel', label: 'Mandiri Bill Payment', category: 'va' },
});

function createConfigError(message, code = 'MIDTRANS_NOT_CONFIGURED', status = 503) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function normalizeUrl(raw, fallback) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  return trimmed || fallback;
}

function parseEnabledPayments(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) {
    return { codes: [], invalidCodes: [] };
  }
  const tokens = Array.from(
    new Set(
      raw
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  const codes = [];
  const invalidCodes = [];
  for (const code of tokens) {
    if (Object.prototype.hasOwnProperty.call(SUPPORTED_PAYMENT_METHODS, code)) {
      codes.push(code);
    } else {
      invalidCodes.push(code);
    }
  }
  return { codes, invalidCodes };
}

function parseTimeoutMs(rawValue) {
  const n = Number(rawValue);
  if (!Number.isFinite(n) || n < 1000 || n > 60000) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.floor(n);
}

/**
 * Mengevaluasi status konfigurasi Midtrans tanpa pernah membocorkan Server Key / Signature Secret.
 */
function isSandboxAllowedInProduction(envSource = process.env) {
  return String(envSource.MIDTRANS_ALLOW_SANDBOX_IN_PRODUCTION || '').trim().toLowerCase() === 'true';
}

function parseSandboxAllowedEmails(envSource = process.env) {
  const raw = String(envSource.MIDTRANS_SANDBOX_ALLOWED_EMAILS || '').trim();
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

/**
 * Fail-closed allowlist untuk transaksi Midtrans Sandbox pada NODE_ENV=production.
 * Di non-production, semua akun WO uji lokal tetap diizinkan.
 * Di NODE_ENV=production + Sandbox mode, hanya email yang terdaftar eksplisit di
 * MIDTRANS_SANDBOX_ALLOWED_EMAILS yang diizinkan (kosong = tolak semua).
 */
function isSandboxPaymentAllowedForEmail(email, envSource = process.env) {
  const nodeEnv = String(envSource.NODE_ENV || '').trim().toLowerCase();
  const cfg = inspectMidtransConfig(envSource);
  if (cfg.environment !== 'sandbox') {
    return { allowed: true, restricted: false, reason: null };
  }
  if (nodeEnv !== 'production') {
    return { allowed: true, restricted: false, reason: null };
  }
  const allowlist = parseSandboxAllowedEmails(envSource);
  if (allowlist.length === 0) {
    return {
      allowed: false,
      restricted: true,
      reason: 'MIDTRANS_SANDBOX_ALLOWED_EMAILS belum dikonfigurasi (fail-closed).',
    };
  }
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !allowlist.includes(normalized)) {
    return {
      allowed: false,
      restricted: true,
      reason: 'Pembayaran Mode Simulasi Sandbox hanya tersedia untuk akun uji yang ditunjuk.',
    };
  }
  return { allowed: true, restricted: true, reason: null };
}

function inspectMidtransConfig(envSource = process.env) {
  const nodeEnv = String(envSource.NODE_ENV || '').trim().toLowerCase();
  const isNodeProduction = nodeEnv === 'production';
  const allowSandboxInProd = isSandboxAllowedInProduction(envSource);
  const rawEnvironment = String(envSource.MIDTRANS_ENVIRONMENT || '').trim().toLowerCase();
  const environment = rawEnvironment || (isNodeProduction ? 'production' : 'sandbox');

  const serverKey = String(envSource.MIDTRANS_SERVER_KEY || '').trim();
  const clientKey = String(envSource.MIDTRANS_CLIENT_KEY || '').trim();
  const merchantId = String(envSource.MIDTRANS_MERCHANT_ID || '').trim() || null;
  const timeoutMs = parseTimeoutMs(envSource.MIDTRANS_CONNECTION_TIMEOUT_MS);
  const { codes: enabledPayments, invalidCodes } = parseEnabledPayments(envSource.MIDTRANS_ENABLED_PAYMENTS);

  if (environment !== 'sandbox' && environment !== 'production') {
    const fallbackUrls = resolveAllowedMidtransUrls(isNodeProduction ? 'production' : 'sandbox');
    return {
      ready: false,
      environment,
      errorCode: 'MIDTRANS_NOT_CONFIGURED',
      reason: 'MIDTRANS_ENVIRONMENT tidak valid (harus "sandbox" atau "production").',
      snapBaseUrl: fallbackUrls.snapBaseUrl,
      snapJsUrl: fallbackUrls.snapJsUrl,
      coreApiBaseUrl: fallbackUrls.coreApiBaseUrl,
      timeoutMs,
      enabledPayments: [],
      paymentMethods: [],
      clientKey: null,
      serverKey: null,
      merchantId: null,
    };
  }

  // Fail-closed: Production dilarang memakai Midtrans Sandbox KECUALI opt-in eksplisit MIDTRANS_ALLOW_SANDBOX_IN_PRODUCTION=true
  if (isNodeProduction && environment !== 'production' && !allowSandboxInProd) {
    const prodUrls = resolveAllowedMidtransUrls('production');
    return {
      ready: false,
      environment,
      errorCode: 'MIDTRANS_SANDBOX_FORBIDDEN_IN_PRODUCTION',
      reason: 'MIDTRANS_ENVIRONMENT=sandbox dilarang pada NODE_ENV=production.',
      snapBaseUrl: prodUrls.snapBaseUrl,
      snapJsUrl: prodUrls.snapJsUrl,
      coreApiBaseUrl: prodUrls.coreApiBaseUrl,
      timeoutMs,
      enabledPayments: [],
      paymentMethods: [],
      clientKey: null,
      serverKey: null,
      merchantId: null,
    };
  }

  // Pada mode Sandbox di Production, tolak keras kredensial Production non-SB- dan wajibkan MIDTRANS_MERCHANT_ID
  if (isNodeProduction && environment === 'sandbox' && allowSandboxInProd) {
    const serverKeyInvalid = serverKey && !serverKey.startsWith('SB-');
    const clientKeyInvalid = clientKey && !clientKey.startsWith('SB-');
    if (serverKeyInvalid || clientKeyInvalid) {
      const sbUrls = resolveAllowedMidtransUrls('sandbox');
      return {
        ready: false,
        environment,
        errorCode: 'MIDTRANS_PRODUCTION_KEY_FORBIDDEN_IN_SANDBOX',
        reason: 'Kredensial Midtrans non-Sandbox (tanpa prefix SB-) ditolak saat mode Sandbox aktif.',
        snapBaseUrl: sbUrls.snapBaseUrl,
        snapJsUrl: sbUrls.snapJsUrl,
        coreApiBaseUrl: sbUrls.coreApiBaseUrl,
        timeoutMs,
        enabledPayments: [],
        paymentMethods: [],
        clientKey: null,
        serverKey: null,
        merchantId: null,
      };
    }
    if (!merchantId) {
      const sbUrls = resolveAllowedMidtransUrls('sandbox');
      return {
        ready: false,
        environment,
        errorCode: 'MIDTRANS_MERCHANT_ID_REQUIRED',
        reason: 'MIDTRANS_MERCHANT_ID wajib diisi saat mode Sandbox aktif pada NODE_ENV=production.',
        snapBaseUrl: sbUrls.snapBaseUrl,
        snapJsUrl: sbUrls.snapJsUrl,
        coreApiBaseUrl: sbUrls.coreApiBaseUrl,
        timeoutMs,
        enabledPayments: [],
        paymentMethods: [],
        clientKey: null,
        serverKey: null,
        merchantId: null,
      };
    }
  }

  const allowedUrls = resolveAllowedMidtransUrls(environment);
  const snapBaseUrl = normalizeUrl(envSource.MIDTRANS_SNAP_BASE_URL, allowedUrls.snapBaseUrl);
  const snapJsUrl = normalizeUrl(envSource.MIDTRANS_SNAP_JS_URL, allowedUrls.snapJsUrl);
  const coreApiBaseUrl = normalizeUrl(envSource.MIDTRANS_CORE_API_BASE_URL, allowedUrls.coreApiBaseUrl);

  if (
    snapBaseUrl !== allowedUrls.snapBaseUrl ||
    snapJsUrl !== allowedUrls.snapJsUrl ||
    coreApiBaseUrl !== allowedUrls.coreApiBaseUrl
  ) {
    return {
      ready: false,
      environment,
      errorCode: 'MIDTRANS_NOT_CONFIGURED',
      reason: `URL Midtrans harus menggunakan endpoint ${environment === 'production' ? 'Production' : 'Sandbox'} resmi (${allowedUrls.snapBaseUrl} & ${allowedUrls.coreApiBaseUrl}).`,
      snapBaseUrl: allowedUrls.snapBaseUrl,
      snapJsUrl: allowedUrls.snapJsUrl,
      coreApiBaseUrl: allowedUrls.coreApiBaseUrl,
      timeoutMs,
      enabledPayments: [],
      paymentMethods: [],
      clientKey: null,
      serverKey: null,
      merchantId: null,
    };
  }

  if (!serverKey || !clientKey) {
    return {
      ready: false,
      environment,
      errorCode: 'MIDTRANS_NOT_CONFIGURED',
      reason: `Kredensial Midtrans ${environment === 'production' ? 'Production' : 'Sandbox'} (Server Key / Client Key) belum dikonfigurasi pada server.`,
      snapBaseUrl,
      snapJsUrl,
      coreApiBaseUrl,
      timeoutMs,
      enabledPayments,
      paymentMethods: enabledPayments.map((c) => SUPPORTED_PAYMENT_METHODS[c]),
      clientKey: null,
      serverKey: null,
      merchantId: null,
    };
  }

  if (invalidCodes.length > 0) {
    return {
      ready: false,
      environment,
      errorCode: 'MIDTRANS_PAYMENT_METHODS_NOT_CONFIGURED',
      reason: `Metode pembayaran Midtrans tidak didukung atau belum disetujui: ${invalidCodes.join(', ')}.`,
      snapBaseUrl,
      snapJsUrl,
      coreApiBaseUrl,
      timeoutMs,
      enabledPayments: [],
      paymentMethods: [],
      clientKey: null,
      serverKey: null,
      merchantId: null,
    };
  }

  if (enabledPayments.length === 0) {
    return {
      ready: false,
      environment,
      errorCode: 'MIDTRANS_PAYMENT_METHODS_NOT_CONFIGURED',
      reason: 'Daftar metode pembayaran Midtrans (MIDTRANS_ENABLED_PAYMENTS) belum dikonfigurasi.',
      snapBaseUrl,
      snapJsUrl,
      coreApiBaseUrl,
      timeoutMs,
      enabledPayments: [],
      paymentMethods: [],
      clientKey: null,
      serverKey: null,
      merchantId: null,
    };
  }

  return {
    ready: true,
    environment,
    errorCode: null,
    reason: null,
    snapBaseUrl,
    snapJsUrl,
    coreApiBaseUrl,
    timeoutMs,
    enabledPayments,
    paymentMethods: enabledPayments.map((c) => SUPPORTED_PAYMENT_METHODS[c]),
    clientKey,
    serverKey,
    merchantId,
  };
}

/**
 * Mengembalikan origin CSP Midtrans yang selaras dengan environment aktif (tanpa wildcard).
 * Pada NODE_ENV=production, origin Sandbox tidak pernah dimasukkan.
 */
function buildMidtransCspOrigins(envSource = process.env) {
  const nodeEnv = String(envSource.NODE_ENV || '').trim().toLowerCase();
  const midtransEnv = String(envSource.MIDTRANS_ENVIRONMENT || '').trim().toLowerCase();
  const sandboxOptIn = nodeEnv === 'production' && midtransEnv === 'sandbox' && isSandboxAllowedInProduction(envSource);
  const useProduction = !sandboxOptIn && (nodeEnv === 'production' || midtransEnv === 'production');
  const urls = resolveAllowedMidtransUrls(useProduction ? 'production' : 'sandbox');
  return {
    environment: useProduction ? 'production' : 'sandbox',
    scriptSrc: urls.snapBaseUrl,
    frameSrc: urls.snapBaseUrl,
    connectSrc: [urls.snapBaseUrl, urls.coreApiBaseUrl],
  };
}

/**
 * Guard startup: pada NODE_ENV=production, tolak keras MIDTRANS_ENVIRONMENT=sandbox
 * kecuali MIDTRANS_ALLOW_SANDBOX_IN_PRODUCTION=true dengan kredensial Sandbox resmi.
 */
function assertMidtransStartupSafety(envSource = process.env) {
  const nodeEnv = String(envSource.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv !== 'production') {
    return { ok: true, mode: 'non-production' };
  }
  const rawEnvironment = String(envSource.MIDTRANS_ENVIRONMENT || '').trim().toLowerCase();
  const allowSandboxInProd = isSandboxAllowedInProduction(envSource);
  if (rawEnvironment === 'sandbox' && !allowSandboxInProd) {
    throw createConfigError(
      'MIDTRANS_ENVIRONMENT=sandbox dilarang pada NODE_ENV=production.',
      'MIDTRANS_SANDBOX_FORBIDDEN_IN_PRODUCTION',
      500
    );
  }
  const hasAnyMidtransKey = Boolean(
    String(envSource.MIDTRANS_SERVER_KEY || '').trim() ||
    String(envSource.MIDTRANS_CLIENT_KEY || '').trim() ||
    String(envSource.MIDTRANS_SIGNATURE_SECRET_KEY || '').trim() ||
    rawEnvironment === 'production' ||
    (rawEnvironment === 'sandbox' && allowSandboxInProd)
  );
  if (hasAnyMidtransKey) {
    const cfg = inspectMidtransConfig(envSource);
    if (!cfg.ready) {
      throw createConfigError(cfg.reason, cfg.errorCode, 500);
    }
    const sigKey = String(envSource.MIDTRANS_SIGNATURE_SECRET_KEY || '').trim();
    if (!sigKey) {
      throw createConfigError(
        'MIDTRANS_SIGNATURE_SECRET_KEY wajib diisi pada mode produksi ketika Midtrans aktif.',
        'MIDTRANS_SIGNATURE_SECRET_NOT_CONFIGURED',
        500
      );
    }
  }
  return { ok: true, mode: rawEnvironment === 'sandbox' && allowSandboxInProd ? 'production-sandbox-opt-in' : 'production' };
}

/**
 * Mengembalikan konfigurasi lengkap untuk backend atau melempar error terstruktur (503).
 */
function requireMidtransConfig(envSource = process.env) {
  const cfg = inspectMidtransConfig(envSource);
  if (!cfg.ready) {
    throw createConfigError(cfg.reason, cfg.errorCode, 503);
  }
  return cfg;
}

/**
 * Mengembalikan konfigurasi webhook Midtrans Sandbox yang aman:
 * - Mewajibkan konfigurasi Midtrans Sandbox aktif (`requireMidtransConfig`).
 * - Mewajibkan `MIDTRANS_SIGNATURE_SECRET_KEY` (struktur Access Keys Midtrans pasca 28 Okt 2026).
 * - TIDAK PERNAH fallback diam-diam ke `MIDTRANS_SERVER_KEY`.
 */
function requireMidtransWebhookConfig(envSource = process.env) {
  const cfg = requireMidtransConfig(envSource);
  const signatureSecretKey = String(envSource.MIDTRANS_SIGNATURE_SECRET_KEY || '').trim();
  if (!signatureSecretKey) {
    throw createConfigError(
      'MIDTRANS_SIGNATURE_SECRET_KEY belum dikonfigurasi pada server untuk verifikasi signature notifikasi Midtrans.',
      'MIDTRANS_SIGNATURE_SECRET_NOT_CONFIGURED',
      503
    );
  }
  const merchantId = String(envSource.MIDTRANS_MERCHANT_ID || '').trim() || null;
  return {
    ...cfg,
    signatureSecretKey,
    merchantId,
  };
}

/**
 * Mengembalikan konfigurasi publik yang aman dikirim ke frontend (TIDAK PERNAH menyertakan Server Key / Signature Secret Key).
 */
function getPublicPaymentConfig(envSource = process.env, userEmail = null) {
  const cfg = inspectMidtransConfig(envSource);
  const isSandbox = cfg.environment !== 'production';
  const allowCheck = userEmail !== null
    ? isSandboxPaymentAllowedForEmail(userEmail, envSource)
    : null;
  return {
    enabled: cfg.ready,
    provider: 'midtrans',
    environment: isSandbox ? 'sandbox' : 'production',
    is_sandbox: isSandbox,
    sandbox_mode_label: isSandbox ? 'MODE SIMULASI SANDBOX' : null,
    sandbox_allowed_for_user: allowCheck ? allowCheck.allowed : null,
    sandbox_restriction_reason: allowCheck && !allowCheck.allowed ? allowCheck.reason : null,
    client_key: cfg.ready ? cfg.clientKey : null,
    snap_js_url: cfg.ready ? cfg.snapJsUrl : null,
    payment_methods: cfg.ready
      ? cfg.paymentMethods.map((m) => ({ code: m.code, label: m.label, category: m.category }))
      : [],
    disabled_code: cfg.ready ? null : cfg.errorCode,
    disabled_reason: cfg.ready ? null : cfg.reason,
  };
}

module.exports = {
  ALLOWED_SANDBOX_BASE_URL,
  ALLOWED_SANDBOX_SNAP_JS_URL,
  ALLOWED_SANDBOX_CORE_API_BASE_URL,
  ALLOWED_PRODUCTION_BASE_URL,
  ALLOWED_PRODUCTION_SNAP_JS_URL,
  ALLOWED_PRODUCTION_CORE_API_BASE_URL,
  SUPPORTED_PAYMENT_METHODS,
  isSandboxAllowedInProduction,
  parseSandboxAllowedEmails,
  isSandboxPaymentAllowedForEmail,
  resolveAllowedMidtransUrls,
  buildMidtransCspOrigins,
  assertMidtransStartupSafety,
  inspectMidtransConfig,
  requireMidtransConfig,
  requireMidtransWebhookConfig,
  getPublicPaymentConfig,
};
