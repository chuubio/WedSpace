/**
 * Suite Pengujian Midtrans Core API — Direct Payment Instructions (Custom Payment UI).
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test` (TIDAK menyentuh `wedspace`).
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.PREMIUM_MONTHLY_PRICE_IDR = '79000';
process.env.PREMIUM_YEARLY_PRICE_IDR = '790000';
process.env.SUBSCRIPTION_INVOICE_EXPIRY_HOURS = '24';
delete process.env.ENABLE_SUBSCRIPTION_SIMULATION;

const MOCK_SERVER_KEY = 'SB-Mid-server-CORE-TEST-ONLY';
const MOCK_CLIENT_KEY = 'Mid-client-CORE-TEST-ONLY';
process.env.MIDTRANS_ENVIRONMENT = 'sandbox';
process.env.MIDTRANS_SERVER_KEY = MOCK_SERVER_KEY;
process.env.MIDTRANS_CLIENT_KEY = MOCK_CLIENT_KEY;
process.env.MIDTRANS_ENABLED_PAYMENTS =
  'other_qris,bca_va,bni_va,bri_va,permata_va,gopay,shopeepay,credit_card,alfamart,indomaret';
process.env.MIDTRANS_SNAP_BASE_URL = 'https://app.sandbox.midtrans.com';
process.env.MIDTRANS_SNAP_JS_URL = 'https://app.sandbox.midtrans.com/snap/snap.js';
process.env.MIDTRANS_CONNECTION_TIMEOUT_MS = '5000';

const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, SubscriptionOrder, PaymentTransaction } = require('../models');
const { createSubscriptionOrder, listUserOrders, cancelUserOrder } = require('../services/subscriptionOrderService');
const {
  createOrReuseCorePayment,
  getOrderPaymentInstructions,
  checkOrderPaymentStatus,
} = require('../services/paymentService');
const { buildBasicAuthHeader } = require('../services/midtransService');

const PREFIX = 'core_api_test_';
const results = [];

function record(group, name, pass, detail) {
  results.push({ group, name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] [${group}] ${name} -> ${detail}`);
}

function makeJsonRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

async function cleanup() {
  const users = await User.findAll({ where: { username_email: { [Op.like]: `${PREFIX}%` } } });
  const ids = users.map((u) => u.id);
  if (ids.length) {
    const orders = await SubscriptionOrder.findAll({ where: { user_id: ids } });
    const oids = orders.map((o) => o.id);
    if (oids.length) {
      await PaymentTransaction.destroy({ where: { subscription_order_id: oids } });
      await SubscriptionOrder.destroy({ where: { id: oids } });
    }
    await Subscription.destroy({ where: { user_id: ids } });
    await User.destroy({ where: { id: ids } });
  }
}

async function createFreshPendingOrder(userId, tag) {
  return SubscriptionOrder.create({
    order_number: `WS-ORD-20261204-${tag}`,
    invoice_number: `INV-WS-20261204-${tag}`,
    user_id: userId,
    plan: 'premium',
    billing_cycle: 'monthly',
    amount: 79000,
    currency: 'IDR',
    status: 'pending',
    billing_name: 'WO Core Test',
    billing_email: `${PREFIX}wo_a@wedspace.test`,
    issued_at: new Date(),
    expires_at: new Date(Date.now() + 24 * 3600 * 1000),
  });
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const pwHash = await bcrypt.hash('TestPass123!', 10);
  const woA = await User.create({
    nama: 'WO Core Alpha',
    username_email: `${PREFIX}wo_a@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woA.id, plan: 'free', status: 'active' });

  const woB = await User.create({
    nama: 'WO Core Beta',
    username_email: `${PREFIX}wo_b@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woB.id, plan: 'free', status: 'active' });

  const expectedAuth = buildBasicAuthHeader(MOCK_SERVER_KEY);

  try {
    // 1. QRIS Core API charge + reload recovery + idempotency
    const createdOrd = await createSubscriptionOrder(woA.id, 'monthly');
    const qrisOrderNum = createdOrd.order.order_number;
    let qrisCalls = 0;
    let qrisCaptured = null;
    const mockQrisCharge = async (url, opts) => {
      qrisCalls += 1;
      qrisCaptured = { url, headers: opts.headers, body: JSON.parse(opts.body) };
      return makeJsonRes(200, {
        status_code: '201',
        transaction_id: 'tx-qris-001',
        payment_type: 'qris',
        transaction_status: 'pending',
        qr_string: '00020101021226580016ID.CO.MIDTRANS.TEST.QRIS5204549953033605802ID5908WEDSPACE6007JAKARTA6304ABCD',
        actions: [{ name: 'generate-qr-code', url: 'https://api.sandbox.midtrans.com/v2/qris/tx-qris-001/qr-code' }],
        expiry_time: '2026-12-05 02:30:00',
      });
    };

    const qrisRes1 = await createOrReuseCorePayment(woA.id, qrisOrderNum, {
      paymentMethod: 'other_qris',
      httpClient: mockQrisCharge,
    });
    const qrisRes2 = await createOrReuseCorePayment(woA.id, qrisOrderNum, {
      paymentMethod: 'other_qris',
      httpClient: mockQrisCharge,
    });
    const qrisRecovered = await getOrderPaymentInstructions(woA.id, qrisOrderNum);

    record(
      'QRIS',
      'Core API QRIS charge mengirim payment_type=qris, Basic Auth, merender QR murni, idempoten, & pulih setelah reload',
      qrisCaptured.url === 'https://api.sandbox.midtrans.com/v2/charge' &&
        qrisCaptured.headers.Authorization === expectedAuth &&
        qrisCaptured.body.payment_type === 'qris' &&
        qrisCaptured.body.transaction_details.gross_amount === 79000 &&
        qrisRes1.reused === false &&
        qrisRes2.reused === true &&
        qrisCalls === 1 &&
        qrisRes1.instruction.qr_data_url?.startsWith('data:image/png;base64,') &&
        qrisRecovered.instruction?.qr_data_url?.startsWith('data:image/png;base64,') &&
        !JSON.stringify(qrisRecovered).includes(MOCK_SERVER_KEY),
      `calls=${qrisCalls}, reused=${qrisRes2.reused}, hasQrDataUrl=${Boolean(qrisRecovered.instruction?.qr_data_url)}`
    );

    // 2. Virtual Account (BCA, BNI, BRI, Permata)
    const vaCases = [
      { method: 'bca_va', tag: 'VABCA00001', expectedType: 'bank_transfer', expectedBank: 'bca', mockResp: { status_code: '201', transaction_id: 'tx-bca', payment_type: 'bank_transfer', transaction_status: 'pending', va_numbers: [{ bank: 'bca', va_number: '111222333444' }] }, expectedVa: '111222333444' },
      { method: 'bni_va', tag: 'VABNI00001', expectedType: 'bank_transfer', expectedBank: 'bni', mockResp: { status_code: '201', transaction_id: 'tx-bni', payment_type: 'bank_transfer', transaction_status: 'pending', va_numbers: [{ bank: 'bni', va_number: '988123456789' }] }, expectedVa: '988123456789' },
      { method: 'bri_va', tag: 'VABRI00001', expectedType: 'bank_transfer', expectedBank: 'bri', mockResp: { status_code: '201', transaction_id: 'tx-bri', payment_type: 'bank_transfer', transaction_status: 'pending', va_numbers: [{ bank: 'bri', va_number: '262150000011' }] }, expectedVa: '262150000011' },
      { method: 'permata_va', tag: 'VAPERM0001', expectedType: 'permata', expectedBank: null, mockResp: { status_code: '201', transaction_id: 'tx-permata', payment_type: 'permata', transaction_status: 'pending', permata_va_number: '856200009999' }, expectedVa: '856200009999' },
    ];
    let allVaPassed = true;
    for (const vc of vaCases) {
      const ord = await createFreshPendingOrder(woA.id, vc.tag);
      let reqBody = null;
      const res = await createOrReuseCorePayment(woA.id, ord.order_number, {
        paymentMethod: vc.method,
        httpClient: async (url, opts) => {
          reqBody = JSON.parse(opts.body);
          return makeJsonRes(200, vc.mockResp);
        },
      });
      const rec = await getOrderPaymentInstructions(woA.id, ord.order_number);
      if (
        reqBody.payment_type !== vc.expectedType ||
        (vc.expectedBank && reqBody.bank_transfer?.bank !== vc.expectedBank) ||
        res.instruction.va_number !== vc.expectedVa ||
        rec.instruction.va_number !== vc.expectedVa
      ) {
        allVaPassed = false;
      }
    }
    record('VirtualAccount', 'BCA, BNI, BRI, dan Permata VA memakai payload Core API masing-masing & menyimpan nomor VA resmi', allVaPassed, `tested=${vaCases.length}`);

    // 3. E-Wallet (GoPay & ShopeePay) + Retail (Alfamart & Indomaret)
    const gopayOrd = await createFreshPendingOrder(woA.id, 'GOPAY00001');
    const gopayRes = await createOrReuseCorePayment(woA.id, gopayOrd.order_number, {
      paymentMethod: 'gopay',
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '201',
          transaction_id: 'tx-gopay',
          payment_type: 'gopay',
          transaction_status: 'pending',
          actions: [
            { name: 'generate-qr-code', url: 'https://api.sandbox.midtrans.com/v2/gopay/tx-gopay/qr-code' },
            { name: 'deeplink-redirect', url: 'https://simulator.sandbox.midtrans.com/gopay/ui/checkout?id=tx-gopay' },
          ],
        }),
    });
    const alfaOrd = await createFreshPendingOrder(woA.id, 'ALFA000001');
    const alfaRes = await createOrReuseCorePayment(woA.id, alfaOrd.order_number, {
      paymentMethod: 'alfamart',
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '201',
          transaction_id: 'tx-alfa',
          payment_type: 'cstore',
          transaction_status: 'pending',
          payment_code: '8881234567890',
        }),
    });
    record(
      'EWalletRetail',
      'GoPay menyimpan QR/deeplink resmi & Alfamart menyimpan payment_code resmi Midtrans',
      Boolean(gopayRes.instruction.qr_code_url) &&
        Boolean(gopayRes.instruction.payment_url) &&
        alfaRes.instruction.payment_code === '8881234567890',
      `gopayQr=${Boolean(gopayRes.instruction.qr_code_url)}, alfaCode=${alfaRes.instruction.payment_code}`
    );

    // 4. Credit Card requires Midtrans.js card_token_id (no raw card/CVV)
    const cardOrd = await createFreshPendingOrder(woA.id, 'CARD000001');
    let errNoCardTok = null;
    try {
      await createOrReuseCorePayment(woA.id, cardOrd.order_number, {
        paymentMethod: 'credit_card',
        httpClient: async () => makeJsonRes(200, {}),
      });
    } catch (e) {
      errNoCardTok = e;
    }
    const cardRes = await createOrReuseCorePayment(woA.id, cardOrd.order_number, {
      paymentMethod: 'credit_card',
      cardTokenId: 'midtrans-card-tok-3ds-001',
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '201',
          transaction_id: 'tx-card',
          payment_type: 'credit_card',
          transaction_status: 'pending',
          redirect_url: 'https://api.sandbox.midtrans.com/v2/token/rba/redirect/tx-card',
        }),
    });
    record(
      'Card',
      'Pembayaran kartu mewajibkan card_token_id (400 CARD_TOKEN_REQUIRED) & menyimpan 3DS redirect_url tanpa kartu mentah',
      errNoCardTok?.status === 400 &&
        errNoCardTok?.code === 'CARD_TOKEN_REQUIRED' &&
        cardRes.instruction.payment_url.includes('/rba/redirect/'),
      `missingTok=${errNoCardTok?.code}, has3ds=${Boolean(cardRes.instruction.payment_url)}`
    );

    // 5. Status check: settlement does NOT activate Premium & CANNOT be overwritten by stale pending response
    let statusUrlCalled = '';
    const statusRes = await checkOrderPaymentStatus(woA.id, qrisOrderNum, {
      httpClient: async (url) => {
        statusUrlCalled = url;
        return makeJsonRes(200, {
          status_code: '200',
          transaction_status: 'settlement',
          settlement_time: '2026-12-04 02:35:00',
        });
      },
    });
    const stalePendingRes = await checkOrderPaymentStatus(woA.id, qrisOrderNum, {
      httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'pending' }),
    });
    const subAfterStatus = await Subscription.findOne({ where: { user_id: woA.id } });
    record(
      'StatusCheck',
      'settlement tidak mengaktifkan Premium (plan & expires_at tetap), & tidak dapat ditimpa response pending yang lebih lama',
      statusUrlCalled.includes('/v2/') &&
        statusUrlCalled.endsWith('/status') &&
        statusRes.provider_status === 'settlement' &&
        stalePendingRes.provider_status === 'settlement' &&
        subAfterStatus.plan === 'free' &&
        subAfterStatus.expires_at === null,
      `settled=${statusRes.provider_status}, afterStalePending=${stalePendingRes.provider_status}, plan=${subAfterStatus.plan}, expiresAt=${subAfterStatus.expires_at}`
    );

    // 5b. deny -> failed, history API returns latest payment status & handles old orders without PaymentTransaction safely
    const denyOrd = await createFreshPendingOrder(woA.id, 'DENY000002');
    await createOrReuseCorePayment(woA.id, denyOrd.order_number, {
      paymentMethod: 'bca_va',
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '201',
          transaction_id: 'tx-deny-001',
          payment_type: 'bank_transfer',
          transaction_status: 'pending',
          va_numbers: [{ bank: 'bca', va_number: '123000123000' }],
        }),
    });
    const denyStatusRes = await checkOrderPaymentStatus(woA.id, denyOrd.order_number, {
      httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'deny' }),
    });
    const oldOrderNoTx = await createFreshPendingOrder(woA.id, 'OLDNOTX001');
    const hist = await listUserOrders(woA.id, { page: 1, limit: 20 });
    const histQris = hist.items.find((i) => i.order_number === qrisOrderNum);
    const histDeny = hist.items.find((i) => i.order_number === denyOrd.order_number);
    const histOld = hist.items.find((i) => i.order_number === oldOrderNoTx.order_number);
    record(
      'StatusHistory',
      'deny menjadi failed, API riwayat memuat display_payment_status (success/failed) & order lama tanpa tx tetap pending',
      denyStatusRes.provider_status === 'deny' &&
        denyStatusRes.display_payment_status === 'failed' &&
        denyStatusRes.order_status === 'failed' &&
        histQris?.display_payment_status === 'success' &&
        histQris?.subscription_activation_status === 'awaiting_verification' &&
        Boolean(histQris?.payment_verified_at) &&
        histDeny?.display_payment_status === 'failed' &&
        histOld?.display_payment_status === 'pending' &&
        histOld?.latest_payment === null,
      `deny=${denyStatusRes.display_payment_status}, histQris=${histQris?.display_payment_status}/${histQris?.subscription_activation_status}, histOld=${histOld?.display_payment_status}`
    );

    // 5c. capture + accept -> success, capture + challenge -> verifying (NOT success), expire -> expired, cancel -> cancelled
    const capAccOrd = await createFreshPendingOrder(woA.id, 'CAPACC0001');
    await createOrReuseCorePayment(woA.id, capAccOrd.order_number, {
      paymentMethod: 'credit_card',
      cardTokenId: 'tok-cap-acc',
      httpClient: async () => makeJsonRes(200, { status_code: '201', transaction_id: 'tx-ca', payment_type: 'credit_card', transaction_status: 'pending' }),
    });
    const resCapAcc = await checkOrderPaymentStatus(woA.id, capAccOrd.order_number, {
      httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'capture', fraud_status: 'accept' }),
    });

    const capChalOrd = await createFreshPendingOrder(woA.id, 'CAPCHL0001');
    await createOrReuseCorePayment(woA.id, capChalOrd.order_number, {
      paymentMethod: 'credit_card',
      cardTokenId: 'tok-cap-chl',
      httpClient: async () => makeJsonRes(200, { status_code: '201', transaction_id: 'tx-cc', payment_type: 'credit_card', transaction_status: 'pending' }),
    });
    const resCapChal = await checkOrderPaymentStatus(woA.id, capChalOrd.order_number, {
      httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'capture', fraud_status: 'challenge' }),
    });

    const expStOrd = await createFreshPendingOrder(woA.id, 'EXPST00001');
    await createOrReuseCorePayment(woA.id, expStOrd.order_number, {
      paymentMethod: 'other_qris',
      httpClient: mockQrisCharge,
    });
    const resExpSt = await checkOrderPaymentStatus(woA.id, expStOrd.order_number, {
      httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'expire' }),
    });

    const cancStOrd = await createFreshPendingOrder(woA.id, 'CANCST0001');
    await createOrReuseCorePayment(woA.id, cancStOrd.order_number, {
      paymentMethod: 'other_qris',
      httpClient: mockQrisCharge,
    });
    const resCancSt = await checkOrderPaymentStatus(woA.id, cancStOrd.order_number, {
      httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'cancel' }),
    });

    record(
      'StatusMapping',
      'capture+accept=success, capture+challenge=verifying (bukan success), expire=expired, cancel=cancelled',
      resCapAcc.display_payment_status === 'success' &&
        resCapChal.display_payment_status === 'verifying' &&
        resCapChal.display_payment_status !== 'success' &&
        resExpSt.display_payment_status === 'expired' &&
        resCancSt.display_payment_status === 'cancelled',
      `capAcc=${resCapAcc.display_payment_status}, capChal=${resCapChal.display_payment_status}, exp=${resExpSt.display_payment_status}, canc=${resCancSt.display_payment_status}`
    );

    // 6. Core API Cancellation uses POST /v2/{order_id}/cancel
    let cancelUrl = '';
    let cancelAuth = '';
    const cancelledOrd = await cancelUserOrder(woA.id, alfaOrd.order_number, {
      httpClient: async (url, opts) => {
        cancelUrl = url;
        cancelAuth = opts.headers.Authorization;
        return makeJsonRes(200, { status_code: '200', transaction_status: 'cancel' });
      },
    });
    record(
      'Cancellation',
      'Pembatalan transaksi Core API memanggil POST /v2/{order_id}/cancel dengan Basic Auth & menandai order cancelled',
      cancelUrl.includes('/v2/') &&
        cancelUrl.endsWith('/cancel') &&
        cancelAuth === expectedAuth &&
        cancelledOrd.status === 'cancelled',
      `urlOk=${cancelUrl.endsWith('/cancel')}, status=${cancelledOrd.status}`
    );

    // 7. Security: Cross-WO rejected (404) & Core API 403 handled cleanly without fake QR
    let errCrossWo = null;
    try {
      await getOrderPaymentInstructions(woB.id, qrisOrderNum);
    } catch (e) {
      errCrossWo = e;
    }
    const deniedOrd = await createFreshPendingOrder(woB.id, 'DENY000001');
    let errDenied = null;
    try {
      await createOrReuseCorePayment(woB.id, deniedOrd.order_number, {
        paymentMethod: 'other_qris',
        httpClient: async () => makeJsonRes(403, { error: 'Access denied' }),
      });
    } catch (e) {
      errDenied = e;
    }
    record(
      'Security',
      'Cross-WO ditolak (404) & HTTP 403 Core API ditangani bersih (MIDTRANS_PERMISSION_DENIED) tanpa QR/VA palsu',
      errCrossWo?.status === 404 &&
        errDenied?.status === 502 &&
        errDenied?.code === 'MIDTRANS_PERMISSION_DENIED',
      `crossWo=${errCrossWo?.status}, denied=${errDenied?.code}`
    );

    // 8. Order stays pending when Core API fails (402 channel not active), retry creates NEW provider_order_id without duplicate invoice
    const retryOrd = await createFreshPendingOrder(woB.id, 'RETRY00001');
    let errChan = null;
    try {
      await createOrReuseCorePayment(woB.id, retryOrd.order_number, {
        paymentMethod: 'bca_va',
        httpClient: async () => makeJsonRes(402, { status_code: '402', status_message: 'Payment channel is not activated' }),
      });
    } catch (e) {
      errChan = e;
    }
    const orderStillPending = await SubscriptionOrder.findOne({ where: { id: retryOrd.id } });
    const retrySuccess = await createOrReuseCorePayment(woB.id, retryOrd.order_number, {
      paymentMethod: 'bca_va',
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '201',
          transaction_id: 'tx-retry-ok',
          payment_type: 'bank_transfer',
          transaction_status: 'pending',
          va_numbers: [{ bank: 'bca', va_number: '777888999000' }],
        }),
    });
    const retryTxs = await PaymentTransaction.findAll({
      where: { subscription_order_id: retryOrd.id },
      order: [['id', 'ASC']],
    });
    record(
      'RetrySafety',
      'Order tetap pending saat Core API gagal (MIDTRANS_CHANNEL_NOT_ACTIVE) & retry memakai provider_order_id baru',
      errChan?.code === 'MIDTRANS_CHANNEL_NOT_ACTIVE' &&
        orderStillPending.status === 'pending' &&
        retryTxs.length === 2 &&
        retryTxs[0].status === 'failed' &&
        retryTxs[1].status === 'pending' &&
        retryTxs[0].provider_order_id !== retryTxs[1].provider_order_id &&
        retrySuccess.instruction.va_number === '777888999000',
      `errCode=${errChan?.code}, attempts=${retryTxs.length}, uniqueIds=${retryTxs[0].provider_order_id !== retryTxs[1].provider_order_id}`
    );

    // 9. Timeout marks tx unknown & blocks blind retry (503 PAYMENT_STATUS_UNCERTAIN)
    const timeoutOrd = await createFreshPendingOrder(woB.id, 'TIMEO00001');
    let errTo = null;
    try {
      await createOrReuseCorePayment(woB.id, timeoutOrd.order_number, {
        paymentMethod: 'other_qris',
        httpClient: async () => {
          const e = new Error('Timed out');
          e.name = 'AbortError';
          throw e;
        },
      });
    } catch (e) {
      errTo = e;
    }
    let errBlind = null;
    try {
      await createOrReuseCorePayment(woB.id, timeoutOrd.order_number, {
        paymentMethod: 'other_qris',
        httpClient: mockQrisCharge,
      });
    } catch (e) {
      errBlind = e;
    }
    record(
      'RetrySafety',
      'Timeout Core API mencatat status unknown (504) & memblokir retry ganda (503 PAYMENT_STATUS_UNCERTAIN)',
      errTo?.status === 504 && errTo?.code === 'PAYMENT_STATUS_UNCERTAIN' && errBlind?.status === 503 && errBlind?.code === 'PAYMENT_STATUS_UNCERTAIN',
      `timeout=${errTo?.status}, blindRetry=${errBlind?.status}/${errBlind?.code}`
    );

    // 10. Cancellation edge cases: settled (412), duplicate cancel (409), cross-WO cancel (404), legacy Snap w/ provider_transaction_id
    let errSettled = null;
    try {
      await cancelUserOrder(woB.id, retryOrd.order_number, {
        httpClient: async () => makeJsonRes(412, { status_code: '412', status_message: 'Transaction cannot be cancelled' }),
      });
    } catch (e) {
      errSettled = e;
    }
    const orderAfterSettledCancel = await SubscriptionOrder.findOne({ where: { id: retryOrd.id } });
    let errDupCancel = null;
    try {
      await cancelUserOrder(woA.id, alfaOrd.order_number, { httpClient: async () => makeJsonRes(200, {}) });
    } catch (e) {
      errDupCancel = e;
    }
    let errCrossCancel = null;
    try {
      await cancelUserOrder(woA.id, retryOrd.order_number, { httpClient: async () => makeJsonRes(200, {}) });
    } catch (e) {
      errCrossCancel = e;
    }
    // Legacy Snap transaction WITH provider_transaction_id
    const legacySnapOrd = await createFreshPendingOrder(woB.id, 'LGSNP00001');
    await PaymentTransaction.create({
      subscription_order_id: legacySnapOrd.id,
      provider: 'midtrans',
      provider_order_id: 'WS-PAY-LEGACY-SNAP-TX-001',
      provider_transaction_id: 'midtrans-legacy-tx-id-001',
      amount: 79000,
      currency: 'IDR',
      status: 'token_created',
      snap_token: 'legacy-snap-tok-001',
      token_created_at: new Date(),
      token_expires_at: new Date(Date.now() + 3600 * 1000),
    });
    const legacyCancelled = await cancelUserOrder(woB.id, legacySnapOrd.order_number, {
      httpClient: async (url) => {
        if (url.includes('/v2/')) return makeJsonRes(403, { error: 'Access denied' });
        return makeJsonRes(200, { canceled_at: '2026-12-04T03:00:00Z' });
      },
    });
    record(
      'Cancellation',
      'Settled (412) ditolak, duplicate cancel (409), cross-WO (404), & legacy Snap tx w/ provider_transaction_id dibatalkan aman',
      errSettled?.code === 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL' &&
        orderAfterSettledCancel.status === 'pending' &&
        errDupCancel?.status === 409 &&
        errDupCancel?.code === 'ORDER_NOT_CANCELLABLE' &&
        errCrossCancel?.status === 404 &&
        legacyCancelled.status === 'cancelled',
      `settled=${errSettled?.code}, dup=${errDupCancel?.code}, cross=${errCrossCancel?.status}, legacySnap=${legacyCancelled.status}`
    );

    // 11. Regression Bug B: Permata vs BCA VA bank consistency + mismatch rejection (no silent BCA fallback)
    const permataOrd = await createFreshPendingOrder(woA.id, 'REGBPRM001');
    const permataRes = await createOrReuseCorePayment(woA.id, permataOrd.order_number, {
      paymentMethod: 'permata_va',
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '201',
          transaction_id: 'tx-permata-reg',
          payment_type: 'permata',
          transaction_status: 'pending',
          permata_va_number: '856200001234',
        }),
    });
    const mismatchOrd = await createFreshPendingOrder(woA.id, 'REGBMIS001');
    let errBankMismatch = null;
    try {
      await createOrReuseCorePayment(woA.id, mismatchOrd.order_number, {
        paymentMethod: 'permata_va',
        httpClient: async () =>
          makeJsonRes(200, {
            status_code: '201',
            transaction_id: 'tx-mismatch-reg',
            payment_type: 'bank_transfer',
            transaction_status: 'pending',
            va_numbers: [{ bank: 'bca', va_number: '111000222333' }],
          }),
      });
    } catch (e) {
      errBankMismatch = e;
    }
    record(
      'RegressionBugB',
      'Permata VA menyimpan bank_name=PERMATA & label Permata; respons bank berbeda ditolak (MIDTRANS_PAYMENT_METHOD_MISMATCH)',
      permataRes.instruction.bank_name === 'PERMATA' &&
        permataRes.instruction.payment_method === 'permata_va' &&
        permataRes.instruction.payment_method_label === 'Permata Virtual Account' &&
        permataRes.instruction.va_number === '856200001234' &&
        errBankMismatch?.code === 'MIDTRANS_PAYMENT_METHOD_MISMATCH',
      `bank=${permataRes.instruction.bank_name}, label=${permataRes.instruction.payment_method_label}, mismatch=${errBankMismatch?.code}`
    );

    // 12. Regression Bug C & D: Cancelled order shows cancelled (not pending) in history & HTTP 200 + status_code 412 rejected
    const histAfterCancel = await listUserOrders(woA.id, { page: 1, limit: 30 });
    const cancelledInHist = histAfterCancel.items.find((i) => i.order_number === alfaOrd.order_number);
    const cancelledTxDb = await PaymentTransaction.findOne({
      where: { subscription_order_id: alfaOrd.id },
      order: [['id', 'DESC']],
    });
    let errHttp200Status412 = null;
    try {
      await cancelUserOrder(woB.id, retryOrd.order_number, {
        httpClient: async () =>
          makeJsonRes(200, { status_code: '412', status_message: 'Merchant cannot modify the status of the transaction' }),
      });
    } catch (e) {
      errHttp200Status412 = e;
    }
    record(
      'RegressionBugC',
      'Order dibatalkan memperbarui provider_status=cancel, tampil cancelled di riwayat (is_active_order=false), & HTTP 200 status_code 412 ditolak',
      cancelledInHist?.display_payment_status === 'cancelled' &&
        cancelledInHist?.is_active_order === false &&
        cancelledTxDb?.provider_status === 'cancel' &&
        errHttp200Status412?.code === 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL',
      `histDisplay=${cancelledInHist?.display_payment_status}, active=${cancelledInHist?.is_active_order}, txProv=${cancelledTxDb?.provider_status}, http200_412=${errHttp200Status412?.code}`
    );

    // 13. Regression Bug A & D: Settled order leaves active orders, hides active VA instructions, blocks re-charge & cancel
    const settledInHist = histAfterCancel.items.find((i) => i.order_number === qrisOrderNum);
    const settledInst = await getOrderPaymentInstructions(woA.id, qrisOrderNum);
    let errRechargeSettled = null;
    try {
      await createOrReuseCorePayment(woA.id, qrisOrderNum, {
        paymentMethod: 'other_qris',
        httpClient: mockQrisCharge,
      });
    } catch (e) {
      errRechargeSettled = e;
    }
    let errCancelSettled = null;
    try {
      await cancelUserOrder(woA.id, qrisOrderNum, {
        httpClient: async () => makeJsonRes(200, { status_code: '200', transaction_status: 'cancel' }),
      });
    } catch (e) {
      errCancelSettled = e;
    }
    record(
      'RegressionBugAD',
      'Order settlement keluar dari active orders (is_active_order=false), instruksi aktif disembunyikan, & re-charge/cancel ditolak',
      settledInHist?.display_payment_status === 'success' &&
        settledInHist?.is_active_order === false &&
        settledInst.instruction?.is_active_payment === false &&
        settledInst.instruction?.qr_data_url === null &&
        errRechargeSettled?.code === 'ORDER_ALREADY_PAID' &&
        errCancelSettled?.code === 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL',
      `hist=${settledInHist?.display_payment_status}/active=${settledInHist?.is_active_order}, instActive=${settledInst.instruction?.is_active_payment}, recharge=${errRechargeSettled?.code}, cancel=${errCancelSettled?.code}`
    );
  } finally {
    await cleanup();
    await sequelize.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== RINGKASAN CORE API PAYMENTS: ${passed}/${results.length} LULUS, ${failed} GAGAL ===`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Core API test error:', err);
  process.exit(1);
});
