/**
 * Layanan Midtrans Core API Sandbox WedSpace (Custom Payment UI).
 *
 * Prinsip keamanan & kepatuhan kontrak resmi Midtrans Core API:
 * - Hanya menghubungi `https://api.sandbox.midtrans.com` (Sandbox Only).
 * - Seluruh request menggunakan `Authorization: Basic Base64(ServerKey + ':')` di backend.
 * - Setiap kategori metode pembayaran (QRIS, Virtual Account, E-Wallet, Retail, Card)
 *   memiliki builder request dan parser response tersendiri sesuai dokumentasi Midtrans.
 * - Tidak pernah menerima atau menyimpan nomor kartu mentah, CVV, maupun Server Key.
 * - Expiry transaksi selalu dibatasi agar tidak pernah melebihi `order.expires_at`.
 */
const QRCode = require('qrcode');
const { BILLING_CYCLES } = require('../config/subscription');
const {
  generateProviderOrderId,
  computeMidtransExpiry,
  buildBasicAuthHeader,
} = require('./midtransService');

const {
  ALLOWED_SANDBOX_CORE_API_BASE_URL,
  ALLOWED_PRODUCTION_CORE_API_BASE_URL,
  resolveAllowedMidtransUrls,
} = require('../config/midtrans');

function resolveCoreApiBaseUrl(config) {
  const env = String(config?.environment || 'sandbox').trim().toLowerCase();
  const expected = resolveAllowedMidtransUrls(env === 'production' ? 'production' : 'sandbox').coreApiBaseUrl;
  const candidate = String(config?.coreApiBaseUrl || expected).trim().replace(/\/+$/, '');
  if (candidate !== expected) {
    throw createCoreError(
      'URL Midtrans Core API tidak sesuai dengan environment yang diizinkan.',
      503,
      'MIDTRANS_INVALID_CORE_URL'
    );
  }
  return candidate;
}

const INSTRUCTION_TYPES = Object.freeze({
  QRIS: 'qris',
  VA: 'va',
  EWALLET: 'ewallet',
  RETAIL: 'retail',
  CARD: 'card',
});

function createCoreError(message, status = 502, code = 'MIDTRANS_CORE_API_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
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

function resolveInstructionType(paymentMethod) {
  const m = String(paymentMethod || '').trim().toLowerCase();
  if (m === 'other_qris') return INSTRUCTION_TYPES.QRIS;
  if (m === 'bca_va' || m === 'bni_va' || m === 'bri_va' || m === 'permata_va' || m === 'cimb_va' || m === 'echannel') {
    return INSTRUCTION_TYPES.VA;
  }
  if (m === 'gopay' || m === 'shopeepay') return INSTRUCTION_TYPES.EWALLET;
  if (m === 'alfamart' || m === 'indomaret') return INSTRUCTION_TYPES.RETAIL;
  if (m === 'credit_card') return INSTRUCTION_TYPES.CARD;
  return null;
}

/**
 * Mengonversi string QRIS resmi dari Midtrans (`qr_string`) menjadi PNG Data URL murni
 * (tanpa pinggiran/dekorasi QRIS). Tidak pernah dipanggil untuk data buatan.
 */
async function renderOfficialQrDataUrl(qrString) {
  const clean = String(qrString || '').trim();
  if (!clean) return null;
  return QRCode.toDataURL(clean, {
    margin: 1,
    width: 240,
    color: { dark: '#000000', light: '#FFFFFF' },
  });
}

/**
 * Membangun payload Charge Request Midtrans Core API sesuai metode pembayaran masing-masing.
 */
function buildCoreChargePayload({
  order,
  providerOrderId,
  paymentMethod,
  cardTokenId = null,
  now = new Date(),
}) {
  const amount = Number(order.amount);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw createCoreError('Nominal pesanan tidak valid untuk diproses.', 409, 'ORDER_NOT_PAYABLE');
  }

  const isYearly = order.billing_cycle === BILLING_CYCLES.YEARLY;
  const itemName = isYearly ? 'WedSpace Premium Tahunan' : 'WedSpace Premium Bulanan';
  const itemId = isYearly ? 'WEDSPACE-PREMIUM-YEARLY' : 'WEDSPACE-PREMIUM-MONTHLY';
  const expiry = computeMidtransExpiry(now, order.expires_at);

  const common = {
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
    custom_expiry: {
      order_time: expiry.start_time,
      expiry_duration: expiry.duration,
      unit: expiry.unit,
    },
    custom_field1: String(order.order_number || '').slice(0, 64),
  };

  const method = String(paymentMethod || '').trim().toLowerCase();

  // 1. QRIS (Core API QRIS Charge)
  if (method === 'other_qris') {
    return {
      ...common,
      payment_type: 'qris',
      qris: { acquirer: 'gopay' },
    };
  }

  // 2. Virtual Account (BCA / BNI / BRI / CIMB)
  if (method === 'bca_va' || method === 'bni_va' || method === 'bri_va' || method === 'cimb_va') {
    return {
      ...common,
      payment_type: 'bank_transfer',
      bank_transfer: {
        bank: method.replace('_va', ''),
      },
    };
  }

  // 3. Permata Virtual Account
  if (method === 'permata_va') {
    return {
      ...common,
      payment_type: 'permata',
      permata: {
        recipient_name: String(order.billing_name || 'WedSpace').trim().slice(0, 20),
      },
    };
  }

  // 4. Mandiri Bill Payment (echannel)
  if (method === 'echannel') {
    return {
      ...common,
      payment_type: 'echannel',
      echannel: {
        bill_info1: 'Langganan:',
        bill_info2: itemName.slice(0, 30),
      },
    };
  }

  // 5. GoPay (Core API e-Wallet)
  if (method === 'gopay') {
    return {
      ...common,
      payment_type: 'gopay',
      gopay: {
        enable_callback: false,
      },
    };
  }

  // 6. ShopeePay (Core API e-Wallet)
  if (method === 'shopeepay') {
    return {
      ...common,
      payment_type: 'shopeepay',
    };
  }

  // 7. Convenience Store (Alfamart / Indomaret)
  if (method === 'alfamart' || method === 'indomaret') {
    return {
      ...common,
      payment_type: 'cstore',
      cstore: {
        store: method,
        message: itemName.slice(0, 50),
      },
    };
  }

  // 8. Kartu Kredit / Debit (WAJIB token_id hasil tokenisasi Midtrans.js, bukan kartu mentah)
  if (method === 'credit_card') {
    const cleanToken = String(cardTokenId || '').trim();
    if (!cleanToken) {
      throw createCoreError(
        'Tokenisasi kartu Midtrans.js diperlukan sebelum memproses pembayaran kartu.',
        400,
        'CARD_TOKEN_REQUIRED'
      );
    }
    return {
      ...common,
      payment_type: 'credit_card',
      credit_card: {
        token_id: cleanToken,
        authentication: true,
      },
    };
  }

  throw createCoreError(
    `Metode pembayaran "${method}" belum didukung oleh Core API.`,
    400,
    'UNSUPPORTED_CORE_PAYMENT_METHOD'
  );
}

function parseProviderExpiry(expiryTimeStr, invoiceExpiresAt) {
  const invoiceMs = new Date(invoiceExpiresAt).getTime();
  if (expiryTimeStr) {
    // Midtrans format: "YYYY-MM-DD HH:mm:ss" (WIB +07:00) atau ISO
    const normalized = String(expiryTimeStr).trim();
    const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(normalized)
      ? normalized.replace(' ', 'T') + '+07:00'
      : normalized;
    const providerMs = new Date(isoCandidate).getTime();
    if (Number.isFinite(providerMs)) {
      return new Date(Math.min(providerMs, invoiceMs));
    }
  }
  return new Date(invoiceMs);
}

function resolveExpectedVaBank(paymentMethod) {
  const m = String(paymentMethod || '').trim().toLowerCase();
  if (m === 'bca_va') return 'BCA';
  if (m === 'bni_va') return 'BNI';
  if (m === 'bri_va') return 'BRI';
  if (m === 'permata_va') return 'PERMATA';
  if (m === 'cimb_va') return 'CIMB';
  if (m === 'echannel') return 'MANDIRI';
  return null;
}

function normalizeVaBankName(rawBank) {
  const clean = String(rawBank || '').trim().toUpperCase();
  return clean || null;
}

/**
 * Mem-parse respons Core API secara spesifik per metode pembayaran (tanpa menyimpan raw data sensitif).
 */
function parseCoreChargeResponse(data, paymentMethod, invoiceExpiresAt) {
  const instructionType = resolveInstructionType(paymentMethod);
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  const qrAction = actions.find((a) => a.name === 'generate-qr-code' || a.name === 'generate-qr-code-v2');
  const deeplinkAction = actions.find((a) => a.name === 'deeplink-redirect');

  const base = {
    provider_transaction_id: typeof data?.transaction_id === 'string' ? data.transaction_id.trim() : null,
    provider_payment_type: typeof data?.payment_type === 'string' ? data.payment_type.trim() : null,
    provider_status: typeof data?.transaction_status === 'string' ? data.transaction_status.trim() : 'pending',
    payment_instruction_type: instructionType,
    qr_code_url: null,
    qr_code_data: null,
    virtual_account_number: null,
    virtual_account_bank: null,
    payment_code: null,
    payment_url: null,
    payment_expired_at: parseProviderExpiry(data?.expiry_time, invoiceExpiresAt),
  };

  if (instructionType === INSTRUCTION_TYPES.QRIS) {
    base.qr_code_data = typeof data?.qr_string === 'string' && data.qr_string.trim() ? data.qr_string.trim() : null;
    base.qr_code_url = typeof qrAction?.url === 'string' ? qrAction.url.trim() : null;
    return base;
  }

  if (instructionType === INSTRUCTION_TYPES.VA) {
    const providerType = String(data?.payment_type || '').trim().toLowerCase();
    if (providerType === 'permata' || data?.permata_va_number) {
      if (data?.permata_va_number) {
        base.virtual_account_number = String(data.permata_va_number).trim();
        base.virtual_account_bank = 'PERMATA';
      } else if (Array.isArray(data?.va_numbers) && data.va_numbers[0]?.va_number) {
        base.virtual_account_number = String(data.va_numbers[0].va_number).trim();
        base.virtual_account_bank = normalizeVaBankName(data.va_numbers[0].bank) || 'PERMATA';
      }
    } else if (Array.isArray(data?.va_numbers) && data.va_numbers[0]?.va_number) {
      base.virtual_account_number = String(data.va_numbers[0].va_number).trim();
      base.virtual_account_bank = normalizeVaBankName(data.va_numbers[0].bank);
    } else if (data?.bill_key && data?.biller_code) {
      base.virtual_account_number = `${String(data.biller_code).trim()}-${String(data.bill_key).trim()}`;
      base.virtual_account_bank = 'MANDIRI';
    }

    const expectedBank = resolveExpectedVaBank(paymentMethod);
    if (expectedBank && base.virtual_account_bank && base.virtual_account_bank !== expectedBank) {
      throw createCoreError(
        `Respons bank dari penyedia (${base.virtual_account_bank}) tidak sesuai dengan metode yang dipilih (${expectedBank}).`,
        502,
        'MIDTRANS_PAYMENT_METHOD_MISMATCH'
      );
    }
    return base;
  }

  if (instructionType === INSTRUCTION_TYPES.EWALLET) {
    base.qr_code_url = typeof qrAction?.url === 'string' ? qrAction.url.trim() : null;
    base.payment_url = typeof deeplinkAction?.url === 'string' ? deeplinkAction.url.trim() : null;
    return base;
  }

  if (instructionType === INSTRUCTION_TYPES.RETAIL) {
    base.payment_code = typeof data?.payment_code === 'string' ? data.payment_code.trim() : null;
    return base;
  }

  if (instructionType === INSTRUCTION_TYPES.CARD) {
    // Hanya menyimpan URL 3DS redirect bila tersedia; tidak pernah menyimpan nomor kartu / CVV
    base.payment_url = typeof data?.redirect_url === 'string' ? data.redirect_url.trim() : null;
    return base;
  }

  return base;
}

/**
 * Mengirim Charge Request ke `POST https://api.sandbox.midtrans.com/v2/charge`.
 */
async function chargeCoreTransaction(payload, paymentMethod, invoiceExpiresAt, config, httpClient = fetch) {
  const url = `${resolveCoreApiBaseUrl(config)}/v2/charge`;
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

    const statusCode = String(data?.status_code || '');
    const statusMsg = String(data?.status_message || data?.error || '').trim();
    if (res.ok && (statusCode === '201' || statusCode === '200')) {
      return {
        ok: true,
        uncertain: false,
        parsed: parseCoreChargeResponse(data, paymentMethod, invoiceExpiresAt),
      };
    }

    if (res.status === 401 || res.status === 403 || statusCode === '401') {
      return {
        ok: false,
        uncertain: false,
        httpStatus: res.status,
        errorCode: 'MIDTRANS_PERMISSION_DENIED',
      };
    }

    if (statusCode === '402' || /not\s+activated|channel/i.test(statusMsg)) {
      return {
        ok: false,
        uncertain: false,
        httpStatus: res.status,
        errorCode: 'MIDTRANS_CHANNEL_NOT_ACTIVE',
      };
    }

    if (res.status === 406 || statusCode === '406') {
      return {
        ok: false,
        uncertain: false,
        httpStatus: 406,
        errorCode: 'ORDER_ID_CONFLICT',
      };
    }

    if (res.status === 400 || statusCode === '400') {
      return {
        ok: false,
        uncertain: false,
        httpStatus: 400,
        errorCode: 'INVALID_REQUEST_PAYLOAD',
      };
    }

    if (res.status >= 500) {
      return {
        ok: false,
        uncertain: false,
        httpStatus: res.status,
        errorCode: 'MIDTRANS_PROVIDER_UNAVAILABLE',
      };
    }

    return {
      ok: false,
      uncertain: false,
      httpStatus: res.status,
      errorCode: 'MIDTRANS_CORE_API_ERROR',
    };
  } catch (err) {
    if (err?.code === 'MIDTRANS_PAYMENT_METHOD_MISMATCH') {
      return {
        ok: false,
        uncertain: false,
        httpStatus: 502,
        errorCode: 'MIDTRANS_PAYMENT_METHOD_MISMATCH',
      };
    }
    const isAbort = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    return {
      ok: false,
      uncertain: true,
      errorCode: isAbort ? 'MIDTRANS_API_TIMEOUT' : 'MIDTRANS_NETWORK_ERROR',
    };
  }
}

/**
 * Membaca status transaksi resmi melalui `GET https://api.sandbox.midtrans.com/v2/{order_id}/status`.
 */
async function getCoreTransactionStatus(providerOrderId, config, httpClient = fetch) {
  const url = `${resolveCoreApiBaseUrl(config)}/v2/${encodeURIComponent(providerOrderId)}/status`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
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

    if (res.ok && data && typeof data.transaction_status === 'string') {
      return {
        ok: true,
        httpStatus: res.status,
        statusCode: typeof data.status_code === 'string' ? data.status_code.trim() : String(data.status_code || ''),
        orderId: typeof data.order_id === 'string' ? data.order_id.trim() : null,
        transactionId: typeof data.transaction_id === 'string' ? data.transaction_id.trim() : null,
        transactionStatus: data.transaction_status.trim(),
        fraudStatus: typeof data.fraud_status === 'string' ? data.fraud_status.trim() : null,
        grossAmount: data.gross_amount !== undefined && data.gross_amount !== null ? String(data.gross_amount).trim() : null,
        currency: typeof data.currency === 'string' ? data.currency.trim().toUpperCase() : null,
        paymentType: typeof data.payment_type === 'string' ? data.payment_type.trim().toLowerCase() : null,
        merchantId: typeof data.merchant_id === 'string' ? data.merchant_id.trim() : null,
        settlementTime: typeof data.settlement_time === 'string' ? data.settlement_time.trim() : null,
        expiryTime: typeof data.expiry_time === 'string' ? data.expiry_time.trim() : null,
      };
    }

    return {
      ok: false,
      httpStatus: res.status,
      errorCode: res.status === 403 ? 'MIDTRANS_CORE_API_ACCESS_DENIED' : res.status === 404 ? 'MIDTRANS_TX_NOT_FOUND' : 'MIDTRANS_STATUS_ERROR',
    };
  } catch (err) {
    if (err?.code === 'MIDTRANS_PAYMENT_METHOD_MISMATCH') {
      return {
        ok: false,
        uncertain: false,
        httpStatus: 502,
        errorCode: 'MIDTRANS_PAYMENT_METHOD_MISMATCH',
      };
    }
    const isAbort = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    return {
      ok: false,
      uncertain: true,
      errorCode: isAbort ? 'MIDTRANS_API_TIMEOUT' : 'MIDTRANS_NETWORK_ERROR',
    };
  }
}

/**
 * Membatalkan transaksi Core API melalui `POST https://api.sandbox.midtrans.com/v2/{order_id}/cancel`.
 */
async function cancelCoreTransaction(providerOrderId, config, httpClient = fetch) {
  const url = `${resolveCoreApiBaseUrl(config)}/v2/${encodeURIComponent(providerOrderId)}/cancel`;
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

    const sc = String(data?.status_code || '');
    // 412: transaksi sudah settlement / tidak bisa dibatalkan (Midtrans dapat mengembalikan HTTP 200 dengan body status_code "412")
    if (res.status === 412 || sc === '412') {
      return { ok: false, inProgress: true, uncertain: false, errorCode: 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL', httpStatus: res.status };
    }

    if (res.ok && (sc === '200' || data?.transaction_status === 'cancel')) {
      return { ok: true, inProgress: false, uncertain: false, errorCode: null };
    }

    return {
      ok: false,
      inProgress: false,
      uncertain: true,
      errorCode: res.status === 403 ? 'MIDTRANS_CORE_API_ACCESS_DENIED' : 'REMOTE_CANCEL_UNCERTAIN',
      httpStatus: res.status,
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    return {
      ok: false,
      inProgress: false,
      uncertain: true,
      errorCode: isAbort ? 'REMOTE_CANCEL_TIMEOUT' : 'REMOTE_CANCEL_NETWORK_ERROR',
    };
  }
}

module.exports = {
  ALLOWED_SANDBOX_CORE_API_BASE_URL,
  ALLOWED_PRODUCTION_CORE_API_BASE_URL,
  resolveCoreApiBaseUrl,
  INSTRUCTION_TYPES,
  generateProviderOrderId,
  resolveInstructionType,
  renderOfficialQrDataUrl,
  buildCoreChargePayload,
  parseCoreChargeResponse,
  chargeCoreTransaction,
  getCoreTransactionStatus,
  cancelCoreTransaction,
};
