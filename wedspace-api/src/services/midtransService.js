/**
 * Layanan Integrasi Backend Midtrans Snap Sandbox WedSpace (Stage 13).
 *
 * Prinsip keamanan:
 * - Hanya berkomunikasi dengan endpoint Midtrans Sandbox resmi (`https://app.sandbox.midtrans.com`).
 * - Menggunakan Basic Auth (`Base64(MIDTRANS_SERVER_KEY + ':')`) untuk endpoint Snap Token
 *   dan Snap Session Cancellation sesuai perilaku aktual server Midtrans Sandbox, hanya di sisi backend.
 * - Tidak pernah mencatat Server Key, header Authorization, maupun Snap Token ke log.
 * - Mendukung injeksi `httpClient` agar pengujian otomatis dapat mem-mock API Midtrans tanpa kredensial asli.
 */
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { BILLING_CYCLES } = require('../config/subscription');
const { resolveAllowedMidtransUrls } = require('../config/midtrans');

function resolveSafeCoreApiBaseUrl(config) {
  const env = String(config?.environment || 'sandbox').trim().toLowerCase();
  const expected = resolveAllowedMidtransUrls(env === 'production' ? 'production' : 'sandbox').coreApiBaseUrl;
  const candidate = String(config?.coreApiBaseUrl || expected).trim().replace(/\/+$/, '');
  if (candidate !== expected) {
    throw createMidtransError('URL Midtrans Core API tidak valid untuk environment aktif.', 503, 'MIDTRANS_INVALID_CORE_URL');
  }
  return candidate;
}

function createMidtransError(message, status = 502, code = 'MIDTRANS_API_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function formatUtcDateStamp(date = new Date()) {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/**
 * Menghasilkan `provider_order_id` unik untuk setiap percobaan pembayaran Midtrans.
 * Maksimal 50 karakter, hanya karakter aman Midtrans `[A-Z0-9-]`, tanpa PII.
 */
function generateProviderOrderId(internalOrderNumber, now = new Date()) {
  const cleanRef = String(internalOrderNumber || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(-10)
    .toUpperCase() || 'ORDER';
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  const id = `WS-PAY-${formatUtcDateStamp(now)}-${cleanRef}-${rand}`;
  return id.slice(0, 50);
}

/**
 * Format waktu resmi Midtrans Snap: `YYYY-MM-DD HH:mm:ss +0000` (UTC).
 */
function formatMidtransStartTime(date = new Date()) {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss} +0000`;
}

/**
 * Menyelaraskan masa berlaku sesi Snap dengan `expires_at` invoice WedSpace.
 * Sesi pembayaran Midtrans tidak pernah boleh melebihi batas waktu invoice.
 */
function computeMidtransExpiry(now, invoiceExpiresAt) {
  const startMs = new Date(now).getTime();
  const endMs = new Date(invoiceExpiresAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw createMidtransError('Invoice sudah melewati batas waktu pembayaran.', 409, 'ORDER_EXPIRED');
  }
  const remainingMinutes = Math.floor((endMs - startMs) / 60000);
  if (remainingMinutes < 1) {
    throw createMidtransError(
      'Sisa waktu berlaku invoice kurang dari 1 menit dan tidak dapat memulai sesi pembayaran baru.',
      409,
      'ORDER_EXPIRED'
    );
  }
  return {
    start_time: formatMidtransStartTime(new Date(startMs)),
    unit: 'minute',
    duration: remainingMinutes,
  };
}

/**
 * Membangun payload Snap Transaction sepenuhnya dari data order terpercaya di server.
 */
function buildSnapTransactionPayload({ order, providerOrderId, enabledPayments, now = new Date() }) {
  const amount = Number(order.amount);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw createMidtransError('Nominal pesanan tidak valid untuk diproses.', 409, 'ORDER_NOT_PAYABLE');
  }

  const isYearly = order.billing_cycle === BILLING_CYCLES.YEARLY;
  const itemName = isYearly ? 'WedSpace Premium Tahunan' : 'WedSpace Premium Bulanan';
  const itemId = isYearly ? 'WEDSPACE-PREMIUM-YEARLY' : 'WEDSPACE-PREMIUM-MONTHLY';
  const expiry = computeMidtransExpiry(now, order.expires_at);

  return {
    transaction_details: {
      order_id: providerOrderId,
      gross_amount: amount,
    },
    item_details: [
      {
        id: itemId,
        price: amount,
        quantity: 1,
        name: itemName.slice(0, 50),
      },
    ],
    customer_details: {
      first_name: String(order.billing_name || 'Wedding Organizer').trim().slice(0, 60),
      email: String(order.billing_email || '').trim(),
    },
    enabled_payments: Array.isArray(enabledPayments) ? [...enabledPayments] : [],
    expiry,
    custom_field1: String(order.order_number || '').slice(0, 64),
  };
}

function buildBasicAuthHeader(serverKey) {
  return `Basic ${Buffer.from(`${serverKey}:`, 'utf8').toString('base64')}`;
}

/**
 * Header autentikasi khusus endpoint `POST /snap/v1/transactions/{token}/cancel`.
 * Dokumentasi resmi Midtrans menetapkan `Authorization: {merchant_server_key}`
 * secara langsung (bukan format Basic Base64).
 */
function buildSnapCancelAuthHeader(serverKey) {
  return String(serverKey || '').trim();
}

function extractMidtransErrorText(data) {
  if (!data || typeof data !== 'object') return '';
  const parts = [];
  if (Array.isArray(data.error_messages)) {
    for (const msg of data.error_messages) {
      if (typeof msg === 'string') parts.push(msg);
    }
  }
  if (typeof data.status_message === 'string') parts.push(data.status_message);
  if (typeof data.message === 'string') parts.push(data.message);
  return parts.join(' ').trim();
}

async function fetchWithTimeout(url, options, timeoutMs, httpClient = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await httpClient(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Memanggil `POST https://app.sandbox.midtrans.com/snap/v1/transactions`.
 * Membedakan hasil sukses, error definitif (4xx/5xx), dan status tidak pasti (timeout/jaringan).
 */
async function createSnapTransaction(payload, config, httpClient = fetch) {
  const url = `${config.snapBaseUrl}/snap/v1/transactions`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: buildBasicAuthHeader(config.serverKey),
        },
        body: JSON.stringify(payload),
      },
      config.timeoutMs,
      httpClient
    );

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.ok && data && typeof data.token === 'string' && data.token.trim()) {
      return {
        ok: true,
        token: data.token.trim(),
        redirectUrl: typeof data.redirect_url === 'string' ? data.redirect_url.trim() : null,
      };
    }

    if (res.status >= 500) {
      return {
        ok: false,
        uncertain: false,
        errorCode: 'MIDTRANS_API_ERROR',
        httpStatus: res.status,
      };
    }

    return {
      ok: false,
      uncertain: false,
      errorCode: 'MIDTRANS_API_ERROR',
      httpStatus: res.status,
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    return {
      ok: false,
      uncertain: true,
      errorCode: isAbort ? 'MIDTRANS_API_TIMEOUT' : 'MIDTRANS_NETWORK_ERROR',
    };
  }
}

/**
 * Memanggil `POST https://app.sandbox.midtrans.com/snap/v1/transactions/{token}/cancel`.
 * Digunakan sebelum pembatalan lokal invoice yang sudah memiliki Snap Token aktif.
 * Menggunakan Basic Auth (`Base64(serverKey + ':')`) sesuai verifikasi live Midtrans Sandbox
 * (header raw Server Key ditolak 401 Unauthorized oleh Midtrans Sandbox).
 */
async function cancelSnapSession(snapToken, config, httpClient = fetch) {
  const url = `${config.snapBaseUrl}/snap/v1/transactions/${encodeURIComponent(snapToken)}/cancel`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: buildBasicAuthHeader(config.serverKey),
        },
      },
      config.timeoutMs,
      httpClient
    );

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.ok) {
      return {
        ok: true,
        alreadyCancelled: false,
        inProgress: false,
        notFound: false,
        uncertain: false,
        errorCode: null,
        httpStatus: res.status,
      };
    }

    const errorText = extractMidtransErrorText(data);

    // Token sudah dibatalkan sebelumnya pada Midtrans -> aman untuk melanjutkan pembatalan lokal (idempoten)
    if (/already\s+cancell?ed/i.test(errorText)) {
      return {
        ok: true,
        alreadyCancelled: true,
        inProgress: false,
        notFound: false,
        uncertain: false,
        errorCode: null,
        httpStatus: res.status,
      };
    }

    // Token tidak ditemukan pada Midtrans (404 / "token not found") -> perlakukan sebagai tidak pasti agar aman
    if (res.status === 404 || /token\s+not\s+found/i.test(errorText)) {
      return {
        ok: false,
        alreadyCancelled: false,
        inProgress: false,
        notFound: true,
        uncertain: true,
        errorCode: 'REMOTE_CANCEL_TOKEN_NOT_FOUND',
        httpStatus: res.status,
      };
    }

    // Transaksi sedang diproses / sudah dibayar (409/412/406/400) -> blokir pembatalan lokal
    if (
      res.status === 409 ||
      res.status === 412 ||
      res.status === 406 ||
      res.status === 400 ||
      /(in|on)\s+progress/i.test(errorText)
    ) {
      return {
        ok: false,
        alreadyCancelled: false,
        inProgress: true,
        notFound: false,
        uncertain: false,
        errorCode: 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL',
        httpStatus: res.status,
      };
    }

    // 5xx atau respons tidak terduga -> perlakukan sebagai tidak pasti agar tidak membatalkan lokal secara keliru
    return {
      ok: false,
      alreadyCancelled: false,
      inProgress: false,
      notFound: false,
      uncertain: true,
      errorCode: 'REMOTE_CANCEL_UNCERTAIN',
      httpStatus: res.status,
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    return {
      ok: false,
      alreadyCancelled: false,
      inProgress: false,
      notFound: false,
      uncertain: true,
      errorCode: isAbort ? 'REMOTE_CANCEL_TIMEOUT' : 'REMOTE_CANCEL_NETWORK_ERROR',
    };
  }
}

/**
 * Membangun payload Midtrans Core API (`POST /v2/charge`) untuk menerbitkan instruksi
 * pembayaran langsung (QRIS `qr_string`, Virtual Account `va_number`, atau CStore `payment_code`)
 * agar dapat dirender langsung di halaman WedSpace tanpa popup.
 */
function buildCoreApiChargePayload({ order, providerOrderId, paymentMethod, now = new Date() }) {
  const amount = Number(order.amount);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw createMidtransError('Nominal pesanan tidak valid untuk diproses.', 409, 'ORDER_NOT_PAYABLE');
  }

  const expiry = computeMidtransExpiry(now, order.expires_at);
  const base = {
    transaction_details: {
      order_id: providerOrderId,
      gross_amount: amount,
    },
    customer_details: {
      first_name: String(order.billing_name || 'Wedding Organizer').trim().slice(0, 60),
      email: String(order.billing_email || '').trim(),
    },
    custom_expiry: {
      order_time: expiry.start_time,
      expiry_duration: expiry.duration,
      unit: expiry.unit,
    },
  };

  const method = String(paymentMethod || '').trim().toLowerCase();
  if (method === 'other_qris') {
    return { ...base, payment_type: 'qris', qris: { acquirer: 'gopay' } };
  }
  if (method === 'bca_va' || method === 'bni_va' || method === 'bri_va' || method === 'cimb_va') {
    return {
      ...base,
      payment_type: 'bank_transfer',
      bank_transfer: { bank: method.replace('_va', '') },
    };
  }
  if (method === 'permata_va') {
    return { ...base, payment_type: 'permata' };
  }
  if (method === 'gopay') {
    return { ...base, payment_type: 'gopay' };
  }
  if (method === 'shopeepay') {
    return { ...base, payment_type: 'shopeepay' };
  }
  if (method === 'alfamart' || method === 'indomaret') {
    return {
      ...base,
      payment_type: 'cstore',
      cstore: { store: method, message: 'WedSpace Premium' },
    };
  }
  return null;
}

/**
 * Memanggil `POST https://api.sandbox.midtrans.com/v2/charge` untuk mendapatkan
 * instruksi pembayaran resmi (qr_string -> PNG murni, va_number, payment_code).
 */
async function chargeCoreApiTransaction(payload, config, httpClient = fetch) {
  const url = `${resolveSafeCoreApiBaseUrl(config)}/v2/charge`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: buildBasicAuthHeader(config.serverKey),
        },
        body: JSON.stringify(payload),
      },
      config.timeoutMs,
      httpClient
    );

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.ok && data && (data.status_code === '201' || data.status_code === '200')) {
      let qrDataUrl = null;
      if (typeof data.qr_string === 'string' && data.qr_string.trim()) {
        qrDataUrl = await QRCode.toDataURL(data.qr_string.trim(), {
          margin: 1,
          width: 220,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
      }
      const actions = Array.isArray(data.actions) ? data.actions : [];
      const qrAction = actions.find((a) => a.name === 'generate-qr-code' || a.name === 'generate-qr-code-v2');
      const deeplinkAction = actions.find((a) => a.name === 'deeplink-redirect');
      const vaObj = Array.isArray(data.va_numbers) && data.va_numbers[0] ? data.va_numbers[0] : null;

      return {
        ok: true,
        transactionId: data.transaction_id || null,
        instruction: {
          qr_data_url: qrDataUrl,
          qr_url: qrAction?.url || null,
          va_number: vaObj?.va_number || data.permata_va_number || null,
          bank: vaObj?.bank || (data.permata_va_number ? 'permata' : null),
          payment_code: data.payment_code || null,
          deeplink_url: deeplinkAction?.url || null,
          expiry_time: data.expiry_time || null,
        },
      };
    }

    return {
      ok: false,
      accessDenied: res.status === 403,
      httpStatus: res.status,
      errorCode: res.status === 403 ? 'MIDTRANS_CORE_API_NOT_ENABLED' : 'MIDTRANS_CORE_API_ERROR',
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    return {
      ok: false,
      accessDenied: false,
      uncertain: true,
      errorCode: isAbort ? 'MIDTRANS_API_TIMEOUT' : 'MIDTRANS_NETWORK_ERROR',
    };
  }
}

module.exports = {
  generateProviderOrderId,
  formatMidtransStartTime,
  computeMidtransExpiry,
  buildSnapTransactionPayload,
  buildCoreApiChargePayload,
  buildBasicAuthHeader,
  buildSnapCancelAuthHeader,
  createSnapTransaction,
  chargeCoreApiTransaction,
  cancelSnapSession,
};
