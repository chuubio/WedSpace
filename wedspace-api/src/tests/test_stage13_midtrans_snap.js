/**
 * Suite Pengujian Stage 13 — Midtrans Snap Sandbox Integration.
 *
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test` (TIDAK menyentuh `wedspace`).
 * Menggunakan mock HTTP client untuk seluruh panggilan Midtrans API (tanpa kredensial asli).
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.PREMIUM_MONTHLY_PRICE_IDR = '79000';
process.env.PREMIUM_YEARLY_PRICE_IDR = '790000';
process.env.SUBSCRIPTION_INVOICE_EXPIRY_HOURS = '24';
process.env.RATE_LIMIT_SUB_ORDER_MAX = '200';
process.env.RATE_LIMIT_SUB_CANCEL_MAX = '200';
process.env.RATE_LIMIT_SNAP_TOKEN_MAX = '200';
delete process.env.ENABLE_SUBSCRIPTION_SIMULATION;

// Mock Sandbox env values (hanya untuk unit/integration test lokal)
const MOCK_SERVER_KEY = 'SB-Mid-server-TEST-MOCK-KEY-ONLY';
const MOCK_CLIENT_KEY = 'SB-Mid-client-TEST-MOCK-KEY-ONLY';
process.env.MIDTRANS_ENVIRONMENT = 'sandbox';
process.env.MIDTRANS_SERVER_KEY = MOCK_SERVER_KEY;
process.env.MIDTRANS_CLIENT_KEY = MOCK_CLIENT_KEY;
process.env.MIDTRANS_ENABLED_PAYMENTS = 'other_qris,bca_va,bni_va';
process.env.MIDTRANS_SNAP_BASE_URL = 'https://app.sandbox.midtrans.com';
process.env.MIDTRANS_SNAP_JS_URL = 'https://app.sandbox.midtrans.com/snap/snap.js';
process.env.MIDTRANS_CONNECTION_TIMEOUT_MS = '5000';

const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, SubscriptionOrder, PaymentTransaction } = require('../models');
const subscriptionRoutes = require('../routes/subscription');
const {
  inspectMidtransConfig,
  getPublicPaymentConfig,
} = require('../config/midtrans');
const { createOrReuseSnapToken } = require('../services/paymentService');
const { cancelUserOrder } = require('../services/subscriptionOrderService');
const {
  cancelSnapSession,
  buildBasicAuthHeader,
  buildSnapCancelAuthHeader,
} = require('../services/midtransService');

const app = express();
app.use(express.json());
app.use('/api/subscription', subscriptionRoutes);

const TEST_PORT = 3094;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const PREFIX = 's13_test_';
const results = [];
let server;

function record(group, name, pass, detail) {
  results.push({ group, name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] [${group}] ${name} -> ${detail}`);
}

function issueTok(user) {
  return jwt.sign(
    { id: user.id, role: user.role, nama: user.nama, tv: Number(user.token_version || 0) },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

async function cleanup() {
  const users = await User.findAll({
    where: { username_email: { [Op.like]: `${PREFIX}%` } },
    attributes: ['id'],
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    const orders = await SubscriptionOrder.findAll({
      where: { user_id: { [Op.in]: ids } },
      attributes: ['id'],
    });
    const orderIds = orders.map((o) => o.id);
    if (orderIds.length > 0) {
      await PaymentTransaction.destroy({ where: { subscription_order_id: { [Op.in]: orderIds } } });
    }
    await SubscriptionOrder.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Subscription.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

function makeJsonRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const pwHash = await bcrypt.hash('TestPass123!', 10);
  const woA = await User.create({
    nama: 'WO Stage 13 Alpha',
    username_email: `${PREFIX}wo_a@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woA.id, plan: 'free', status: 'active' });

  const woB = await User.create({
    nama: 'WO Stage 13 Beta',
    username_email: `${PREFIX}wo_b@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woB.id, plan: 'free', status: 'active' });

  const adminUser = await User.create({
    nama: 'Admin Stage 13',
    username_email: `${PREFIX}admin@wedspace.test`,
    password_hash: pwHash,
    role: 'admin',
  });

  const tokA = issueTok(woA);
  const tokB = issueTok(woB);
  const tokAdmin = issueTok(adminUser);

  await new Promise((resolve) => {
    server = app.listen(TEST_PORT, '127.0.0.1', resolve);
  });

  try {
    // =========================================================================
    // 1. CONFIGURATION & SANDBOX PROTECTION
    // =========================================================================
    const cfgOk = inspectMidtransConfig(process.env);
    const pubCfg = getPublicPaymentConfig(process.env);
    record(
      'Config',
      'Konfigurasi Sandbox valid memuat enabled=true, 3 metode pembayaran, & tidak membocorkan Server Key',
      cfgOk.ready === true &&
        pubCfg.enabled === true &&
        pubCfg.environment === 'sandbox' &&
        pubCfg.client_key === MOCK_CLIENT_KEY &&
        pubCfg.payment_methods.length === 3 &&
        !JSON.stringify(pubCfg).includes(MOCK_SERVER_KEY),
      `enabled=${pubCfg.enabled}, methods=${pubCfg.payment_methods.length}`
    );

    const cfgNoServer = inspectMidtransConfig({ ...process.env, MIDTRANS_SERVER_KEY: '' });
    const cfgNoClient = inspectMidtransConfig({ ...process.env, MIDTRANS_CLIENT_KEY: '' });
    const cfgProd = inspectMidtransConfig({ ...process.env, MIDTRANS_ENVIRONMENT: 'production' });
    const cfgProdUrl = inspectMidtransConfig({ ...process.env, MIDTRANS_SNAP_BASE_URL: 'https://app.midtrans.com' });
    const cfgNoMethods = inspectMidtransConfig({ ...process.env, MIDTRANS_ENABLED_PAYMENTS: '' });
    const cfgBadMethod = inspectMidtransConfig({ ...process.env, MIDTRANS_ENABLED_PAYMENTS: 'other_qris,fake_crypto_coin' });

    record(
      'Config',
      'Missing key, production env/URL, empty methods, dan unapproved method (fake_crypto_coin) semuanya ditolak aman',
      cfgNoServer.errorCode === 'MIDTRANS_NOT_CONFIGURED' &&
        cfgNoClient.errorCode === 'MIDTRANS_NOT_CONFIGURED' &&
        cfgProd.errorCode === 'MIDTRANS_NOT_CONFIGURED' &&
        cfgProdUrl.errorCode === 'MIDTRANS_NOT_CONFIGURED' &&
        cfgNoMethods.errorCode === 'MIDTRANS_PAYMENT_METHODS_NOT_CONFIGURED' &&
        cfgBadMethod.errorCode === 'MIDTRANS_PAYMENT_METHODS_NOT_CONFIGURED',
      `noSrv=${cfgNoServer.errorCode}, prod=${cfgProd.errorCode}, badMethod=${cfgBadMethod.errorCode}`
    );

    const cfgAll10 = inspectMidtransConfig({
      ...process.env,
      MIDTRANS_ENABLED_PAYMENTS:
        'other_qris,bca_va,bni_va,bri_va,permata_va,gopay,shopeepay,credit_card,alfamart,indomaret',
    });
    record(
      'Config',
      'Seluruh 10 kanal Midtrans resmi (QRIS, 4 VA, GoPay, ShopeePay, Card, Alfamart, Indomaret) diterima oleh allowlist backend',
      cfgAll10.ready === true && cfgAll10.enabledPayments.length === 10,
      `ready=${cfgAll10.ready}, count=${cfgAll10.enabledPayments.length}`
    );

    // HTTP GET /payment-config auth & no server key
    const rPubUnauth = await fetch(`${BASE}/api/subscription/payment-config`);
    const rPubAuth = await fetch(`${BASE}/api/subscription/payment-config`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dPubAuth = await rPubAuth.json();
    record(
      'Config',
      'GET /payment-config butuh auth (401) & tidak pernah mengembalikan Server Key',
      rPubUnauth.status === 401 &&
        rPubAuth.status === 200 &&
        dPubAuth.enabled === true &&
        !JSON.stringify(dPubAuth).includes(MOCK_SERVER_KEY),
      `unauth=${rPubUnauth.status}, auth=${rPubAuth.status}`
    );

    // =========================================================================
    // 2. CREATE ORDER & SNAP TOKEN AUTHORIZATION / VALIDATION
    // =========================================================================
    const rOrd = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const dOrd = await rOrd.json();
    const orderNumber = dOrd.order.order_number;

    const rTokUnauth = await fetch(`${BASE}/api/subscription/orders/${orderNumber}/snap-token`, {
      method: 'POST',
    });
    const rTokAdmin = await fetch(`${BASE}/api/subscription/orders/${orderNumber}/snap-token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokAdmin}` },
    });
    const dTokAdmin = await rTokAdmin.json();
    const rTokOther = await fetch(`${BASE}/api/subscription/orders/${orderNumber}/snap-token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokB}` },
    });
    const rPayOther = await fetch(`${BASE}/api/subscription/orders/${orderNumber}/payment`, {
      headers: { Authorization: `Bearer ${tokB}` },
    });

    record(
      'Authorization',
      'Unauth (401), Admin (403 ADMIN_CANNOT_PURCHASE), & WO B (404) ditolak pada endpoint Snap Token & Payment',
      rTokUnauth.status === 401 &&
        rTokAdmin.status === 403 &&
        dTokAdmin.code === 'ADMIN_CANNOT_PURCHASE' &&
        rTokOther.status === 404 &&
        rPayOther.status === 404,
      `unauth=${rTokUnauth.status}, admin=${rTokAdmin.status}/${dTokAdmin.code}, other=${rTokOther.status}/${rPayOther.status}`
    );

    // =========================================================================
    // 3. SNAP TOKEN CREATION, PAYLOAD INTEGRITY, & REUSE (MOCKED MIDTRANS)
    // =========================================================================
    let capturedRequests = [];
    const mockSnapSuccess = async (url, opts) => {
      capturedRequests.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
      return makeJsonRes(201, {
        token: 'snap-token-sandbox-001',
        redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-sandbox-001',
      });
    };

    const res1 = await createOrReuseSnapToken(woA.id, orderNumber, { httpClient: mockSnapSuccess });
    const req1 = capturedRequests[0];
    const expectedAuth = `Basic ${Buffer.from(`${MOCK_SERVER_KEY}:`, 'utf8').toString('base64')}`;

    record(
      'SnapToken',
      'Pembuatan Snap Token mengirim gross_amount/item/customer dari server, provider_order_id <= 50 char, & Basic Auth Sandbox',
      res1.reused === false &&
        res1.snap_token === 'snap-token-sandbox-001' &&
        req1.url === 'https://app.sandbox.midtrans.com/snap/v1/transactions' &&
        req1.headers.Authorization === expectedAuth &&
        req1.body.transaction_details.gross_amount === 79000 &&
        req1.body.item_details[0].price === 79000 &&
        req1.body.customer_details.email === woA.username_email &&
        req1.body.transaction_details.order_id.length <= 50 &&
        req1.body.transaction_details.order_id !== orderNumber &&
        Array.isArray(req1.body.enabled_payments) &&
        req1.body.enabled_payments.length === 3,
      `providerOrderId=${res1.provider_order_id} (len=${res1.provider_order_id.length}), amount=${req1.body.transaction_details.gross_amount}`
    );

    // Reuse active token (must NOT call Midtrans again)
    const res2 = await createOrReuseSnapToken(woA.id, orderNumber, { httpClient: mockSnapSuccess });
    record(
      'SnapToken',
      'Permintaan ulang pada invoice pending menggunakan ulang token aktif tanpa memanggil Midtrans ulang',
      res2.reused === true &&
        res2.snap_token === res1.snap_token &&
        res2.provider_order_id === res1.provider_order_id &&
        capturedRequests.length === 1,
      `reused=${res2.reused}, midtransCalls=${capturedRequests.length}`
    );

    // GET /payment read-only summary
    const rPayMe = await fetch(`${BASE}/api/subscription/orders/${orderNumber}/payment`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dPayMe = await rPayMe.json();
    record(
      'SnapToken',
      'GET /orders/:orderNumber/payment mengembalikan ringkasan sesi tanpa membocorkan Server Key',
      rPayMe.status === 200 &&
        dPayMe.payment?.has_active_token === true &&
        dPayMe.payment?.provider_order_id === res1.provider_order_id &&
        !JSON.stringify(dPayMe).includes(MOCK_SERVER_KEY),
      `status=${rPayMe.status}, hasActive=${dPayMe.payment?.has_active_token}`
    );

    // =========================================================================
    // 4. REMOTE SNAP SESSION CANCELLATION SAFETY
    // =========================================================================
    // 4a. Remote returns 409 (in progress) -> local invoice MUST remain pending
    let errInProgress = null;
    try {
      await cancelUserOrder(woA.id, orderNumber, {
        httpClient: async () => makeJsonRes(409, { status_code: '409', status_message: 'Transaction in progress' }),
      });
    } catch (e) {
      errInProgress = e;
    }
    const orderAfterInProgress = await SubscriptionOrder.findOne({ where: { order_number: orderNumber } });
    record(
      'Cancellation',
      'Saat Midtrans menolak cancel karena transaksi sedang diproses (409), invoice lokal tetap pending',
      errInProgress?.code === 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL' && orderAfterInProgress.status === 'pending',
      `errCode=${errInProgress?.code}, dbStatus=${orderAfterInProgress.status}`
    );

    // 4b. Remote cancel timeout -> local invoice MUST remain pending
    let errUncertainCancel = null;
    try {
      await cancelUserOrder(woA.id, orderNumber, {
        httpClient: async () => {
          const abortErr = new Error('Timed out');
          abortErr.name = 'AbortError';
          throw abortErr;
        },
      });
    } catch (e) {
      errUncertainCancel = e;
    }
    const orderAfterTimeoutCancel = await SubscriptionOrder.findOne({ where: { order_number: orderNumber } });
    record(
      'Cancellation',
      'Saat pembatalan remote timeout (tidak pasti), invoice lokal tetap pending (tidak ditandai batal)',
      errUncertainCancel?.status === 503 && orderAfterTimeoutCancel.status === 'pending',
      `status=${errUncertainCancel?.status}, code=${errUncertainCancel?.code}, dbStatus=${orderAfterTimeoutCancel.status}`
    );

    // 4c. Remote cancel succeeds (200) -> local order & payment tx both become cancelled, AND uses raw Server Key Authorization header
    let cancelUrlCalled = '';
    let cancelAuthHeader = '';
    const cancelledOrd = await cancelUserOrder(woA.id, orderNumber, {
      httpClient: async (url, opts) => {
        cancelUrlCalled = url;
        cancelAuthHeader = opts?.headers?.Authorization || '';
        return makeJsonRes(200, { canceled_at: '2026-12-03T12:00:00.000Z' });
      },
    });
    const txAfterCancel = await PaymentTransaction.findOne({
      where: { provider_order_id: res1.provider_order_id },
    });
    record(
      'Cancellation',
      'Pembatalan remote Snap memakai Basic Auth (Base64(ServerKey + ":")) sesuai live Midtrans Sandbox & menandai order/tx cancelled',
      cancelUrlCalled.includes(`/snap/v1/transactions/${encodeURIComponent(res1.snap_token)}/cancel`) &&
        cancelAuthHeader === expectedAuth &&
        buildBasicAuthHeader(MOCK_SERVER_KEY) === expectedAuth &&
        cancelledOrd.status === 'cancelled' &&
        txAfterCancel.status === 'cancelled',
      `basicAuth=${cancelAuthHeader === expectedAuth}, orderStatus=${cancelledOrd.status}, txStatus=${txAfterCancel.status}`
    );

    // 4c-bis. Direct unit tests for cancelSnapSession edge cases & secret sanitization
    const mockCfg = {
      snapBaseUrl: 'https://app.sandbox.midtrans.com',
      serverKey: MOCK_SERVER_KEY,
      timeoutMs: 5000,
    };
    const resAlreadyCancelled = await cancelSnapSession('tok-already-cancelled', mockCfg, async () =>
      makeJsonRes(400, { error_messages: ['token already canceled'] })
    );
    const resNotFound = await cancelSnapSession('tok-not-found', mockCfg, async () =>
      makeJsonRes(404, { error_messages: ['token not found'] })
    );
    const resOnProgress = await cancelSnapSession('tok-on-progress', mockCfg, async () =>
      makeJsonRes(400, { error_messages: ['Transaction is on progress'] })
    );
    const resNetFail = await cancelSnapSession('tok-net-fail', mockCfg, async () => {
      throw new Error('ECONNREFUSED');
    });
    const combinedSerialized = JSON.stringify([resAlreadyCancelled, resNotFound, resOnProgress, resNetFail]);
    record(
      'Cancellation',
      'cancelSnapSession menangani token already canceled, token not found, on progress, network error, & tanpa kebocoran secret',
      resAlreadyCancelled.ok === true &&
        resAlreadyCancelled.alreadyCancelled === true &&
        resNotFound.ok === false &&
        resNotFound.notFound === true &&
        resNotFound.errorCode === 'REMOTE_CANCEL_TOKEN_NOT_FOUND' &&
        resOnProgress.ok === false &&
        resOnProgress.inProgress === true &&
        resOnProgress.errorCode === 'PAYMENT_IN_PROGRESS_CANNOT_CANCEL' &&
        resNetFail.ok === false &&
        resNetFail.uncertain === true &&
        resNetFail.errorCode === 'REMOTE_CANCEL_NETWORK_ERROR' &&
        !combinedSerialized.includes(MOCK_SERVER_KEY) &&
        !combinedSerialized.includes('tok-already-cancelled'),
      `alreadyCancelled=${resAlreadyCancelled.alreadyCancelled}, notFound=${resNotFound.errorCode}, inProgress=${resOnProgress.errorCode}, netFail=${resNetFail.errorCode}`
    );

    // 4d. Cancelled order cannot generate Snap token
    let errCancelledTok = null;
    try {
      await createOrReuseSnapToken(woA.id, orderNumber, { httpClient: mockSnapSuccess });
    } catch (e) {
      errCancelledTok = e;
    }
    record(
      'SnapToken',
      'Invoice yang sudah dibatalkan ditolak membuat Snap Token (409 ORDER_NOT_PAYABLE)',
      errCancelledTok?.status === 409 && errCancelledTok?.code === 'ORDER_NOT_PAYABLE',
      `status=${errCancelledTok?.status}, code=${errCancelledTok?.code}`
    );

    // =========================================================================
    // 5. API FAILURE RETRY (NEW PROVIDER ORDER ID), TIMEOUT -> UNKNOWN, CONCURRENCY
    // =========================================================================
    const rOrd2 = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'yearly' }),
    });
    const orderNum2 = (await rOrd2.json()).order.order_number;

    // 5a. Midtrans API returns 500 -> marks tx failed (502), then retry creates NEW provider_order_id
    let errApiFail = null;
    try {
      await createOrReuseSnapToken(woA.id, orderNum2, {
        httpClient: async () => makeJsonRes(500, { error_messages: ['Internal error'] }),
      });
    } catch (e) {
      errApiFail = e;
    }
    const resRetry = await createOrReuseSnapToken(woA.id, orderNum2, {
      httpClient: async () => makeJsonRes(201, { token: 'snap-token-retry-002', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-retry-002' }),
    });
    const order2Row = await SubscriptionOrder.findOne({ where: { order_number: orderNum2 } });
    const order2Txs = await PaymentTransaction.findAll({
      where: { subscription_order_id: order2Row.id },
      order: [['id', 'ASC']],
    });
    record(
      'Reliability',
      'Kegagalan API Midtrans (502) menandai attempt failed & percobaan baru membuat provider_order_id baru',
      errApiFail?.status === 502 &&
        errApiFail?.code === 'MIDTRANS_API_ERROR' &&
        order2Txs.length === 2 &&
        order2Txs[0].status === 'failed' &&
        order2Txs[1].status === 'token_created' &&
        order2Txs[0].provider_order_id !== order2Txs[1].provider_order_id &&
        resRetry.snap_token === 'snap-token-retry-002',
      `attempts=${order2Txs.length}, uniqueIds=${order2Txs[0].provider_order_id !== order2Txs[1].provider_order_id}`
    );

    // 5b. Timeout -> marks tx `unknown` (504) & blocks blind retry (503 PAYMENT_STATUS_UNCERTAIN)
    const rOrdB = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokB}` },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const orderNumB = (await rOrdB.json()).order.order_number;

    let errTimeout = null;
    try {
      await createOrReuseSnapToken(woB.id, orderNumB, {
        httpClient: async () => {
          const e = new Error('Request timed out');
          e.name = 'AbortError';
          throw e;
        },
      });
    } catch (e) {
      errTimeout = e;
    }
    let errBlindRetry = null;
    try {
      await createOrReuseSnapToken(woB.id, orderNumB, { httpClient: mockSnapSuccess });
    } catch (e) {
      errBlindRetry = e;
    }
    const orderBRow = await SubscriptionOrder.findOne({ where: { order_number: orderNumB } });
    const orderBTxs = await PaymentTransaction.findAll({ where: { subscription_order_id: orderBRow.id } });
    record(
      'Reliability',
      'Timeout Midtrans mencatat status unknown (504) dan mencegah retry buta (503 PAYMENT_STATUS_UNCERTAIN)',
      errTimeout?.status === 504 &&
        errTimeout?.code === 'PAYMENT_STATUS_UNCERTAIN' &&
        errBlindRetry?.status === 503 &&
        errBlindRetry?.code === 'PAYMENT_STATUS_UNCERTAIN' &&
        orderBTxs.length === 1 &&
        orderBTxs[0].status === 'unknown',
      `timeout=${errTimeout?.status}, retryBlocked=${errBlindRetry?.code}, txStatus=${orderBTxs[0]?.status}`
    );

    // 5c. Concurrent token creation on fresh order produces only 1 active session
    const freshOrder = await SubscriptionOrder.create({
      order_number: 'WS-ORD-20261203-CONCUR0001',
      invoice_number: 'INV-WS-20261203-CONCUR0001',
      user_id: woB.id,
      plan: 'premium',
      billing_cycle: 'monthly',
      amount: 79000,
      currency: 'IDR',
      status: 'pending',
      billing_name: woB.nama,
      billing_email: woB.username_email,
      issued_at: new Date(),
      expires_at: new Date(Date.now() + 24 * 3600 * 1000),
    });
    const slowMock = async () => {
      await new Promise((r) => setTimeout(r, 120));
      return makeJsonRes(201, { token: 'snap-token-concur-001', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-concur-001' });
    };
    const concurResults = await Promise.allSettled([
      createOrReuseSnapToken(woB.id, freshOrder.order_number, { httpClient: slowMock }),
      createOrReuseSnapToken(woB.id, freshOrder.order_number, { httpClient: slowMock }),
    ]);
    const fulfilled = concurResults.filter((r) => r.status === 'fulfilled');
    const rejected = concurResults.filter((r) => r.status === 'rejected');
    const concurTxs = await PaymentTransaction.count({ where: { subscription_order_id: freshOrder.id } });
    record(
      'Concurrency',
      'Permintaan Snap Token paralel tidak membuat sesi ganda (1 sukses, 1 ditolak PAYMENT_SESSION_IN_PROGRESS)',
      fulfilled.length === 1 &&
        rejected.length === 1 &&
        rejected[0].reason?.code === 'PAYMENT_SESSION_IN_PROGRESS' &&
        concurTxs === 1,
      `fulfilled=${fulfilled.length}, rejected=${rejected[0]?.reason?.code}, dbTxCount=${concurTxs}`
    );

    // 5d. Expired & Paid invoice rejected for Snap token
    const expOrder = await SubscriptionOrder.create({
      order_number: 'WS-ORD-20261203-EXPIRED001',
      invoice_number: 'INV-WS-20261203-EXPIRED001',
      user_id: woB.id,
      plan: 'premium',
      billing_cycle: 'monthly',
      amount: 79000,
      currency: 'IDR',
      status: 'pending',
      billing_name: woB.nama,
      billing_email: woB.username_email,
      issued_at: new Date(Date.now() - 25 * 3600 * 1000),
      expires_at: new Date(Date.now() - 3600 * 1000),
    });
    const paidOrder = await SubscriptionOrder.create({
      order_number: 'WS-ORD-20261203-PAID000001',
      invoice_number: 'INV-WS-20261203-PAID000001',
      user_id: woB.id,
      plan: 'premium',
      billing_cycle: 'monthly',
      amount: 79000,
      currency: 'IDR',
      status: 'paid',
      billing_name: woB.nama,
      billing_email: woB.username_email,
      issued_at: new Date(),
      expires_at: new Date(Date.now() + 24 * 3600 * 1000),
      paid_at: new Date(),
    });
    let errExp = null;
    try {
      await createOrReuseSnapToken(woB.id, expOrder.order_number, { httpClient: mockSnapSuccess });
    } catch (e) {
      errExp = e;
    }
    let errPaid = null;
    try {
      await createOrReuseSnapToken(woB.id, paidOrder.order_number, { httpClient: mockSnapSuccess });
    } catch (e) {
      errPaid = e;
    }
    record(
      'SnapToken',
      'Invoice kedaluwarsa (409 ORDER_EXPIRED) & lunas (409 ORDER_NOT_PAYABLE) ditolak membuat Snap Token',
      errExp?.status === 409 &&
        errExp?.code === 'ORDER_EXPIRED' &&
        errPaid?.status === 409 &&
        errPaid?.code === 'ORDER_NOT_PAYABLE',
      `expired=${errExp?.code}, paid=${errPaid?.code}`
    );

    // 5e. Invoice without Snap token cancels locally without calling Midtrans
    const plainOrder = await SubscriptionOrder.create({
      order_number: 'WS-ORD-20261203-PLAIN00001',
      invoice_number: 'INV-WS-20261203-PLAIN00001',
      user_id: woB.id,
      plan: 'premium',
      billing_cycle: 'monthly',
      amount: 79000,
      currency: 'IDR',
      status: 'pending',
      billing_name: woB.nama,
      billing_email: woB.username_email,
      issued_at: new Date(),
      expires_at: new Date(Date.now() + 24 * 3600 * 1000),
    });

    // 5e-bis. Valid optional paymentMethod narrows enabled_payments, invalid method is rejected (400 INVALID_PAYMENT_METHOD)
    let errBadMethod = null;
    try {
      await createOrReuseSnapToken(woB.id, plainOrder.order_number, {
        paymentMethod: 'credit_card',
        httpClient: mockSnapSuccess,
      });
    } catch (e) {
      errBadMethod = e;
    }
    const methodNarrowOrder = await SubscriptionOrder.create({
      order_number: 'WS-ORD-20261203-METHOD0001',
      invoice_number: 'INV-WS-20261203-METHOD0001',
      user_id: woB.id,
      plan: 'premium',
      billing_cycle: 'monthly',
      amount: 79000,
      currency: 'IDR',
      status: 'pending',
      billing_name: woB.nama,
      billing_email: woB.username_email,
      issued_at: new Date(),
      expires_at: new Date(Date.now() + 24 * 3600 * 1000),
    });
    let narrowedPayload = null;
    await createOrReuseSnapToken(woB.id, methodNarrowOrder.order_number, {
      paymentMethod: 'other_qris',
      httpClient: async (url, opts) => {
        narrowedPayload = JSON.parse(opts.body);
        return makeJsonRes(201, {
          token: 'snap-token-qris-only-001',
          redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-qris-only-001',
        });
      },
    });
    record(
      'SnapToken',
      'paymentMethod valid membatasi enabled_payments Midtrans (other_qris) & di luar allowlist ditolak (400 INVALID_PAYMENT_METHOD)',
      errBadMethod?.status === 400 &&
        errBadMethod?.code === 'INVALID_PAYMENT_METHOD' &&
        Array.isArray(narrowedPayload?.enabled_payments) &&
        narrowedPayload.enabled_payments.length === 1 &&
        narrowedPayload.enabled_payments[0] === 'other_qris',
      `badStatus=${errBadMethod?.status}, narrowed=${JSON.stringify(narrowedPayload?.enabled_payments)}`
    );
    let remoteCalled = false;
    const plainCancelled = await cancelUserOrder(woB.id, plainOrder.order_number, {
      httpClient: async () => {
        remoteCalled = true;
        return makeJsonRes(200, {});
      },
    });
    record(
      'Cancellation',
      'Invoice tanpa Snap Token tetap dapat dibatalkan lokal tanpa panggilan Midtrans',
      plainCancelled.status === 'cancelled' && remoteCalled === false,
      `status=${plainCancelled.status}, remoteCalled=${remoteCalled}`
    );

    // =========================================================================
    // 6. SUBSCRIPTION INTEGRITY (NO PREMIUM ACTIVATION IN STAGE 13)
    // =========================================================================
    const subA = await Subscription.findOne({ where: { user_id: woA.id } });
    const subB = await Subscription.findOne({ where: { user_id: woB.id } });
    record(
      'Integrity',
      'Seluruh operasi Snap Token & pembatalan TIDAK mengaktifkan Premium pada tabel subscriptions',
      subA.plan === 'free' && subB.plan === 'free',
      `woA=${subA.plan}, woB=${subB.plan}`
    );
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await cleanup();
    await sequelize.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== RINGKASAN STAGE 13: ${passed}/${results.length} LULUS, ${failed} GAGAL ===`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Stage 13 test error:', err);
  process.exit(1);
});
