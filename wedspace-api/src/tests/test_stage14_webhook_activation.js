/**
 * Suite Pengujian Stage 14 — Midtrans Webhook & Automatic Premium Activation.
 *
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test` (TIDAK menyentuh `wedspace`).
 * Mencakup Test Group A–H:
 * A. Signature Verification (MIDTRANS_SIGNATURE_SECRET_KEY, SHA-512 timing-safe, no Server Key fallback)
 * B. Transaction Verification (order_id, amount, currency, tx_id, GET Status independence & failure)
 * C. Payment Status (pending, settlement, capture+accept, challenge, cancel, expire, deny, failure, duplicate, stale pending, reversal, refund/chargeback)
 * D. Monthly Premium Activation (calendar billing + duplicate idempotency)
 * E. Yearly Premium Activation (calendar billing + duplicate idempotency)
 * F. Existing Active Premium Renewal (monthly & yearly extend from previous expires_at, no duplicate extend)
 * G. Expired Subscription Renewal (starts from verified settlement time)
 * H. Concurrent Processing (two concurrent webhooks, concurrent webhook + polling)
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.PREMIUM_MONTHLY_PRICE_IDR = '79000';
process.env.PREMIUM_YEARLY_PRICE_IDR = '790000';
process.env.SUBSCRIPTION_INVOICE_EXPIRY_HOURS = '24';
delete process.env.ENABLE_SUBSCRIPTION_SIMULATION;

const MOCK_SERVER_KEY = 'SB-Mid-server-STAGE14-TEST-ONLY';
const MOCK_CLIENT_KEY = 'SB-Mid-client-STAGE14-TEST-ONLY';
const MOCK_SIGNATURE_SECRET = 'SB-Mid-sig-STAGE14-SECRET-ONLY-2026';
const MOCK_MERCHANT_ID = 'G141414141';

process.env.MIDTRANS_ENVIRONMENT = 'sandbox';
process.env.MIDTRANS_SERVER_KEY = MOCK_SERVER_KEY;
process.env.MIDTRANS_CLIENT_KEY = MOCK_CLIENT_KEY;
process.env.MIDTRANS_SIGNATURE_SECRET_KEY = MOCK_SIGNATURE_SECRET;
process.env.MIDTRANS_MERCHANT_ID = MOCK_MERCHANT_ID;
process.env.MIDTRANS_ENABLED_PAYMENTS = 'other_qris,bca_va,permata_va,credit_card';
process.env.MIDTRANS_SNAP_BASE_URL = 'https://app.sandbox.midtrans.com';
process.env.MIDTRANS_SNAP_JS_URL = 'https://app.sandbox.midtrans.com/snap/snap.js';
process.env.MIDTRANS_CONNECTION_TIMEOUT_MS = '5000';

const express = require('express');
const bcrypt = require('bcrypt');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, SubscriptionOrder, PaymentTransaction } = require('../models');
const paymentsRoutes = require('../routes/payments');
const { addCalendarMonths, addCalendarYears } = require('../utils/subscriptionCalendar');
const { getUserPlan, ringkasLangganan } = require('../services/subscription');
const { checkOrderPaymentStatus } = require('../services/paymentService');
const {
  computeMidtransSignature,
  verifyMidtransSignature,
  handleMidtransNotification,
} = require('../services/paymentWebhookService');

const PREFIX = 's14_test_';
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

function buildSignedNotif({
  order_id,
  status_code = '200',
  gross_amount = '79000.00',
  transaction_status = 'settlement',
  fraud_status = 'accept',
  payment_type = 'permata',
  transaction_id = 'tx-s14-001',
  currency = 'IDR',
  merchant_id = MOCK_MERCHANT_ID,
  settlement_time = '2026-12-04 12:30:00',
  secret = MOCK_SIGNATURE_SECRET,
}) {
  const signature_key = computeMidtransSignature({
    orderId: order_id,
    statusCode: status_code,
    grossAmount: gross_amount,
    signatureSecretKey: secret,
  });
  return {
    order_id,
    status_code,
    gross_amount,
    signature_key,
    transaction_status,
    fraud_status,
    payment_type,
    transaction_id,
    currency,
    merchant_id,
    settlement_time,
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

async function createOrderAndTx(user, { tag, billingCycle = 'monthly', amount = 79000, method = 'permata_va', txId = null }) {
  const order = await SubscriptionOrder.create({
    order_number: `WS-ORD-20261204-${tag}`,
    invoice_number: `INV-WS-20261204-${tag}`,
    user_id: user.id,
    plan: 'premium',
    billing_cycle: billingCycle,
    amount,
    currency: 'IDR',
    status: 'pending',
    billing_name: user.nama,
    billing_email: user.username_email,
    issued_at: new Date(),
    expires_at: new Date(Date.now() + 24 * 3600 * 1000),
  });

  const providerOrderId = `WS-PAY-S14-${tag}`;
  const tx = await PaymentTransaction.create({
    subscription_order_id: order.id,
    provider: 'midtrans',
    provider_order_id: providerOrderId,
    provider_transaction_id: txId,
    amount,
    currency: 'IDR',
    status: 'pending',
    payment_method: method,
    provider_payment_type: method === 'permata_va' ? 'permata' : method === 'credit_card' ? 'credit_card' : 'bank_transfer',
    provider_status: 'pending',
    payment_instruction_type: method === 'credit_card' ? 'card' : 'va',
    virtual_account_bank: method === 'permata_va' ? 'PERMATA' : method === 'bca_va' ? 'BCA' : null,
    virtual_account_number: method === 'permata_va' ? '856200001414' : method === 'bca_va' ? '111222333444' : null,
    payment_expired_at: new Date(Date.now() + 24 * 3600 * 1000),
  });

  return { order, tx };
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const pwHash = await bcrypt.hash('TestPass123!', 10);
  async function createWo(code) {
    const u = await User.create({
      nama: `WO Stage14 ${code}`,
      username_email: `${PREFIX}${code}@wedspace.test`,
      password_hash: pwHash,
      role: 'wo',
    });
    await Subscription.create({ user_id: u.id, plan: 'free', status: 'active' });
    return u;
  }

  try {
    // =========================================================================
    // TEST GROUP A — SIGNATURE VERIFICATION
    // =========================================================================
    const woA = await createWo('group_a');
    const { order: ordA, tx: txA } = await createOrderAndTx(woA, { tag: 'GRPA000001' });
    const validNotifA = buildSignedNotif({ order_id: txA.provider_order_id });
    const signedWithServerKey = buildSignedNotif({
      order_id: txA.provider_order_id,
      secret: MOCK_SERVER_KEY,
    });

    const sigValid = verifyMidtransSignature({
      orderId: validNotifA.order_id,
      statusCode: validNotifA.status_code,
      grossAmount: validNotifA.gross_amount,
      signatureKey: validNotifA.signature_key,
      signatureSecretKey: MOCK_SIGNATURE_SECRET,
    });

    let errBadSig = null;
    try {
      await handleMidtransNotification({ ...validNotifA, signature_key: '0'.repeat(128) });
    } catch (e) {
      errBadSig = e;
    }

    let errServerKeySig = null;
    try {
      await handleMidtransNotification(signedWithServerKey);
    } catch (e) {
      errServerKeySig = e;
    }

    let errMissingSig = null;
    try {
      const { signature_key: _, ...noSig } = validNotifA;
      await handleMidtransNotification(noSig);
    } catch (e) {
      errMissingSig = e;
    }

    let errMissingSecret = null;
    try {
      await handleMidtransNotification(validNotifA, {
        envSource: { ...process.env, MIDTRANS_SIGNATURE_SECRET_KEY: '' },
      });
    } catch (e) {
      errMissingSecret = e;
    }

    const planAfterBadSig = await getUserPlan(woA.id);
    const txAfterBadSig = await PaymentTransaction.findByPk(txA.id);
    record(
      'GroupA',
      'Signature valid diterima; invalid/missing/ServerKey signature & missing MIDTRANS_SIGNATURE_SECRET_KEY ditolak tanpa aktivasi',
      sigValid === true &&
        errBadSig?.status === 403 &&
        errBadSig?.code === 'INVALID_SIGNATURE' &&
        errServerKeySig?.status === 403 &&
        errServerKeySig?.code === 'INVALID_SIGNATURE' &&
        errMissingSig?.status === 400 &&
        errMissingSecret?.status === 503 &&
        errMissingSecret?.code === 'MIDTRANS_SIGNATURE_SECRET_NOT_CONFIGURED' &&
        planAfterBadSig === 'free' &&
        txAfterBadSig.provider_status === 'pending',
      `badSig=${errBadSig?.code}, srvKeySig=${errServerKeySig?.code}, missingSecret=${errMissingSecret?.code}, plan=${planAfterBadSig}`
    );

    // HTTP route check: public (no auth header required) & rejects invalid signature safely
    const app = express();
    app.use(express.json());
    app.use('/api/payments', paymentsRoutes);
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;
    const httpBadRes = await fetch(`http://127.0.0.1:${port}/api/payments/midtrans/notification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validNotifA, signature_key: 'a'.repeat(128) }),
    });
    const httpBadBody = await httpBadRes.json();
    await new Promise((resolve) => server.close(resolve));
    record(
      'GroupA',
      'POST /api/payments/midtrans/notification publik (tanpa auth user), menolak signature salah (403) tanpa bocorkan secret',
      httpBadRes.status === 403 &&
        httpBadBody.code === 'INVALID_SIGNATURE' &&
        !JSON.stringify(httpBadBody).includes(MOCK_SIGNATURE_SECRET) &&
        !JSON.stringify(httpBadBody).includes(MOCK_SERVER_KEY),
      `httpStatus=${httpBadRes.status}, code=${httpBadBody.code}`
    );

    // =========================================================================
    // TEST GROUP B — TRANSACTION VERIFICATION
    // =========================================================================
    const woB = await createWo('group_b');
    const { order: ordB, tx: txB } = await createOrderAndTx(woB, { tag: 'GRPB000001', txId: 'tx-fixed-b-001' });

    let errUnknown = null;
    try {
      await handleMidtransNotification(buildSignedNotif({ order_id: 'WS-PAY-UNKNOWN-999' }));
    } catch (e) {
      errUnknown = e;
    }

    let errBadAmount = null;
    try {
      await handleMidtransNotification(buildSignedNotif({ order_id: txB.provider_order_id, gross_amount: '1000.00' }));
    } catch (e) {
      errBadAmount = e;
    }

    let errBadCurr = null;
    try {
      await handleMidtransNotification(buildSignedNotif({ order_id: txB.provider_order_id, currency: 'USD' }));
    } catch (e) {
      errBadCurr = e;
    }

    let errBadTxId = null;
    try {
      await handleMidtransNotification(buildSignedNotif({ order_id: txB.provider_order_id, transaction_id: 'tx-wrong-999' }));
    } catch (e) {
      errBadTxId = e;
    }

    let errGetStatusFail = null;
    try {
      await handleMidtransNotification(
        buildSignedNotif({ order_id: txB.provider_order_id, transaction_id: 'tx-fixed-b-001' }),
        { httpClient: async () => makeJsonRes(500, { status_message: 'Internal error' }) }
      );
    } catch (e) {
      errGetStatusFail = e;
    }

    let errGetStatusMismatch = null;
    try {
      await handleMidtransNotification(
        buildSignedNotif({ order_id: txB.provider_order_id, transaction_id: 'tx-fixed-b-001' }),
        {
          httpClient: async () =>
            makeJsonRes(200, {
              status_code: '200',
              order_id: txB.provider_order_id,
              transaction_id: 'tx-fixed-b-001',
              gross_amount: '99999.00',
              currency: 'IDR',
              transaction_status: 'settlement',
            }),
        }
      );
    } catch (e) {
      errGetStatusMismatch = e;
    }

    const planB = await getUserPlan(woB.id);
    record(
      'GroupB',
      'Unknown order (404), amount/currency/txId mismatch (422), GET Status fail (503), & GET Status amount mismatch ditolak tanpa aktivasi',
      errUnknown?.status === 404 &&
        errBadAmount?.status === 422 &&
        errBadCurr?.status === 422 &&
        errBadTxId?.status === 422 &&
        errGetStatusFail?.status === 503 &&
        errGetStatusFail?.code === 'PROVIDER_VERIFICATION_UNAVAILABLE' &&
        errGetStatusMismatch?.status === 422 &&
        planB === 'free',
      `unknown=${errUnknown?.status}, amt=${errBadAmount?.status}, curr=${errBadCurr?.status}, txId=${errBadTxId?.status}, getFail=${errGetStatusFail?.status}, plan=${planB}`
    );

    // =========================================================================
    // TEST GROUP C — PAYMENT STATUS & REVERSAL / RECONCILIATION
    // =========================================================================
    const woC = await createWo('group_c');
    const nonActivatingStatuses = [
      { tag: 'STCPEND001', txSt: 'pending', frSt: null, expectedDisplay: 'pending' },
      { tag: 'STCCHAL001', txSt: 'capture', frSt: 'challenge', expectedDisplay: 'verifying', method: 'credit_card' },
      { tag: 'STCCANC001', txSt: 'cancel', frSt: null, expectedDisplay: 'cancelled' },
      { tag: 'STCEXP0001', txSt: 'expire', frSt: null, expectedDisplay: 'expired' },
      { tag: 'STCDENY001', txSt: 'deny', frSt: null, expectedDisplay: 'failed' },
      { tag: 'STCFAIL001', txSt: 'failure', frSt: null, expectedDisplay: 'failed' },
    ];
    let nonActOk = true;
    for (const sc of nonActivatingStatuses) {
      const { tx } = await createOrderAndTx(woC, { tag: sc.tag, method: sc.method || 'permata_va' });
      const res = await handleMidtransNotification(
        buildSignedNotif({
          order_id: tx.provider_order_id,
          transaction_status: sc.txSt,
          fraud_status: sc.frSt || undefined,
        }),
        {
          httpClient: async () =>
            makeJsonRes(200, {
              status_code: '200',
              order_id: tx.provider_order_id,
              gross_amount: '79000.00',
              currency: 'IDR',
              transaction_status: sc.txSt,
              fraud_status: sc.frSt,
            }),
        }
      );
      if (res.display_payment_status !== sc.expectedDisplay || res.subscription_updated !== false) {
        nonActOk = false;
      }
    }
    const planCAfterNonAct = await getUserPlan(woC.id);
    record(
      'GroupC',
      'pending, capture+challenge, cancel, expire, deny, failure tidak mengaktifkan Premium',
      nonActOk && planCAfterNonAct === 'free',
      `allMatched=${nonActOk}, plan=${planCAfterNonAct}`
    );

    // capture + accept activates Premium; stale pending cannot revert; genuine reversal (deny / refund / chargeback) reconciles
    const { order: ordCap, tx: txCap } = await createOrderAndTx(woC, { tag: 'STCCAP0001', method: 'credit_card' });
    const resCapOk = await handleMidtransNotification(
      buildSignedNotif({
        order_id: txCap.provider_order_id,
        transaction_status: 'capture',
        fraud_status: 'accept',
        payment_type: 'credit_card',
      }),
      {
        httpClient: async () =>
          makeJsonRes(200, {
            status_code: '200',
            order_id: txCap.provider_order_id,
            gross_amount: '79000.00',
            currency: 'IDR',
            transaction_status: 'capture',
            fraud_status: 'accept',
            settlement_time: '2026-12-04 12:30:00',
          }),
      }
    );
    const resStalePending = await handleMidtransNotification(
      buildSignedNotif({ order_id: txCap.provider_order_id, transaction_status: 'pending' }),
      {
        httpClient: async () =>
          makeJsonRes(200, {
            status_code: '200',
            order_id: txCap.provider_order_id,
            gross_amount: '79000.00',
            currency: 'IDR',
            transaction_status: 'pending',
          }),
      }
    );
    const planAfterCap = await getUserPlan(woC.id);

    // Genuine provider-confirmed reversal -> refund revokes subscription since no other paid order covers woC
    const resReversal = await handleMidtransNotification(
      buildSignedNotif({ order_id: txCap.provider_order_id, transaction_status: 'refund' }),
      {
        httpClient: async () =>
          makeJsonRes(200, {
            status_code: '200',
            order_id: txCap.provider_order_id,
            gross_amount: '79000.00',
            currency: 'IDR',
            transaction_status: 'refund',
          }),
      }
    );
    const planAfterReversal = await getUserPlan(woC.id);
    const ordCapAfterRev = await SubscriptionOrder.findByPk(ordCap.id);
    record(
      'GroupC',
      'capture+accept mengaktifkan Premium, stale pending diabaikan, & reversal terkonfirmasi (refund) merekonsiliasi langganan ke Free',
      resCapOk.activation_result === 'activated' &&
        planAfterCap === 'premium' &&
        resStalePending.display_payment_status === 'success' &&
        resReversal.activation_result === 'reversed:revoked_no_remaining_paid_order' &&
        planAfterReversal === 'free' &&
        Boolean(ordCapAfterRev.entitlement_reversed_at) &&
        ordCapAfterRev.entitlement_reversal_reason === 'provider_reversal:refund',
      `cap=${resCapOk.activation_result}, stale=${resStalePending.display_payment_status}, rev=${resReversal.activation_result}, planAfterRev=${planAfterReversal}`
    );

    // =========================================================================
    // TEST GROUP D — MONTHLY PREMIUM ACTIVATION & DUPLICATE IDEMPOTENCY
    // =========================================================================
    const woD = await createWo('group_d');
    const { order: ordD, tx: txD } = await createOrderAndTx(woD, { tag: 'GRPD000001', billingCycle: 'monthly', amount: 79000 });
    const settleStrD = '2026-12-04 12:30:00';
    const expectedStartD = new Date('2026-12-04T12:30:00+07:00');
    const expectedEndD = addCalendarMonths(expectedStartD, 1);

    const mockSettleD = async () =>
      makeJsonRes(200, {
        status_code: '200',
        order_id: txD.provider_order_id,
        transaction_id: 'tx-d-001',
        gross_amount: '79000.00',
        currency: 'IDR',
        transaction_status: 'settlement',
        settlement_time: settleStrD,
      });

    const dRes1 = await handleMidtransNotification(
      buildSignedNotif({ order_id: txD.provider_order_id, transaction_id: 'tx-d-001' }),
      { httpClient: mockSettleD }
    );
    const subD1 = await Subscription.findOne({ where: { user_id: woD.id } });
    const dRes2 = await handleMidtransNotification(
      buildSignedNotif({ order_id: txD.provider_order_id, transaction_id: 'tx-d-001' }),
      { httpClient: mockSettleD }
    );
    const subD2 = await Subscription.findOne({ where: { user_id: woD.id } });
    const ordDAfter = await SubscriptionOrder.findByPk(ordD.id);

    record(
      'GroupD',
      'User Free membeli Premium Bulanan -> aktif otomatis (+1 bulan kalender) & webhook duplikat tidak memperpanjang ganda',
      dRes1.activation_result === 'activated' &&
        dRes2.activation_result === 'already_activated' &&
        subD1.plan === 'premium' &&
        subD1.billing_cycle === 'monthly' &&
        new Date(subD1.expires_at).getTime() === expectedEndD.getTime() &&
        new Date(subD2.expires_at).getTime() === expectedEndD.getTime() &&
        ordDAfter.status === 'paid' &&
        Boolean(ordDAfter.entitlement_applied_at),
      `act1=${dRes1.activation_result}, act2=${dRes2.activation_result}, exp=${subD2.expires_at.toISOString()}`
    );

    // =========================================================================
    // TEST GROUP E — YEARLY PREMIUM ACTIVATION & DUPLICATE IDEMPOTENCY
    // =========================================================================
    const woE = await createWo('group_e');
    const { tx: txE } = await createOrderAndTx(woE, { tag: 'GRPE000001', billingCycle: 'yearly', amount: 790000 });
    const expectedEndE = addCalendarYears(expectedStartD, 1);

    const mockSettleE = async () =>
      makeJsonRes(200, {
        status_code: '200',
        order_id: txE.provider_order_id,
        transaction_id: 'tx-e-001',
        gross_amount: '790000.00',
        currency: 'IDR',
        transaction_status: 'settlement',
        settlement_time: settleStrD,
      });

    const eRes1 = await handleMidtransNotification(
      buildSignedNotif({ order_id: txE.provider_order_id, gross_amount: '790000.00', transaction_id: 'tx-e-001' }),
      { httpClient: mockSettleE }
    );
    const eRes2 = await handleMidtransNotification(
      buildSignedNotif({ order_id: txE.provider_order_id, gross_amount: '790000.00', transaction_id: 'tx-e-001' }),
      { httpClient: mockSettleE }
    );
    const subE = await Subscription.findOne({ where: { user_id: woE.id } });
    record(
      'GroupE',
      'User Free membeli Premium Tahunan -> aktif otomatis (+1 tahun kalender) & webhook duplikat idempoten',
      eRes1.activation_result === 'activated' &&
        eRes2.activation_result === 'already_activated' &&
        subE.plan === 'premium' &&
        subE.billing_cycle === 'yearly' &&
        new Date(subE.expires_at).getTime() === expectedEndE.getTime(),
      `act1=${eRes1.activation_result}, act2=${eRes2.activation_result}, exp=${subE.expires_at.toISOString()}`
    );

    // =========================================================================
    // TEST GROUP F — EXISTING ACTIVE PREMIUM RENEWAL (MONTHLY & YEARLY) + PARTIAL REVERSAL PRESERVATION
    // =========================================================================
    const woF = await createWo('group_f');
    const existingStart = new Date('2026-12-01T00:00:00Z');
    const existingExpiry = new Date('2027-01-15T00:00:00Z');
    await Subscription.update(
      { plan: 'premium', status: 'active', billing_cycle: 'monthly', started_at: existingStart, expires_at: existingExpiry },
      { where: { user_id: woF.id } }
    );

    // Monthly early renewal extends from 2027-01-15 -> 2027-02-15
    const { tx: txFm } = await createOrderAndTx(woF, { tag: 'GRPFM00001', billingCycle: 'monthly', amount: 79000 });
    const mockFm = async () =>
      makeJsonRes(200, {
        status_code: '200',
        order_id: txFm.provider_order_id,
        gross_amount: '79000.00',
        currency: 'IDR',
        transaction_status: 'settlement',
        settlement_time: '2026-12-04 12:30:00',
      });
    const fmRes1 = await handleMidtransNotification(buildSignedNotif({ order_id: txFm.provider_order_id }), { httpClient: mockFm });
    const fmRes2 = await handleMidtransNotification(buildSignedNotif({ order_id: txFm.provider_order_id }), { httpClient: mockFm });
    const subFm = await Subscription.findOne({ where: { user_id: woF.id } });
    const expectedFmEnd = addCalendarMonths(existingExpiry, 1);

    // Yearly early renewal extends from 2027-02-15 -> 2028-02-15
    const { tx: txFy } = await createOrderAndTx(woF, { tag: 'GRPFY00001', billingCycle: 'yearly', amount: 790000 });
    const mockFy = async () =>
      makeJsonRes(200, {
        status_code: '200',
        order_id: txFy.provider_order_id,
        gross_amount: '790000.00',
        currency: 'IDR',
        transaction_status: 'settlement',
        settlement_time: '2026-12-04 12:35:00',
      });
    const fyRes = await handleMidtransNotification(
      buildSignedNotif({ order_id: txFy.provider_order_id, gross_amount: '790000.00' }),
      { httpClient: mockFy }
    );
    const subFy = await Subscription.findOne({ where: { user_id: woF.id } });
    const expectedFyEnd = addCalendarYears(expectedFmEnd, 1);

    // If the yearly renewal is later reversed (chargeback), subscription must reconcile back to the valid monthly order (2027-02-15), NOT revoke completely!
    const fyRev = await handleMidtransNotification(
      buildSignedNotif({ order_id: txFy.provider_order_id, gross_amount: '790000.00', transaction_status: 'chargeback' }),
      {
        httpClient: async () =>
          makeJsonRes(200, {
            status_code: '200',
            order_id: txFy.provider_order_id,
            gross_amount: '790000.00',
            currency: 'IDR',
            transaction_status: 'chargeback',
          }),
      }
    );
    const subAfterPartialRev = await Subscription.findOne({ where: { user_id: woF.id } });

    record(
      'GroupF',
      'Renewal bulanan & tahunan memperpanjang dari expires_at lama, duplikat idempoten, & reversal order kedua mempertahankan order valid sebelumnya',
      fmRes1.activation_result === 'extended' &&
        fmRes2.activation_result === 'already_activated' &&
        new Date(subFm.expires_at).getTime() === expectedFmEnd.getTime() &&
        fyRes.activation_result === 'extended' &&
        new Date(subFy.expires_at).getTime() === expectedFyEnd.getTime() &&
        fyRev.activation_result === 'reversed:adjusted_to_remaining_paid_order' &&
        subAfterPartialRev.status === 'active' &&
        new Date(subAfterPartialRev.expires_at).getTime() === expectedFmEnd.getTime(),
      `fm=${fmRes1.activation_result}, fy=${fyRes.activation_result}, rev=${fyRev.activation_result}, finalExp=${subAfterPartialRev.expires_at.toISOString()}`
    );

    // =========================================================================
    // TEST GROUP G — EXPIRED SUBSCRIPTION RENEWAL
    // =========================================================================
    const woG = await createWo('group_g');
    await Subscription.update(
      {
        plan: 'premium',
        status: 'expired',
        billing_cycle: 'monthly',
        started_at: new Date('2026-09-01T00:00:00Z'),
        expires_at: new Date('2026-10-01T00:00:00Z'),
      },
      { where: { user_id: woG.id } }
    );
    const { tx: txG } = await createOrderAndTx(woG, { tag: 'GRPG000001', billingCycle: 'monthly', amount: 79000 });
    const settleG = '2026-12-04 14:00:00';
    const expectedStartG = new Date('2026-12-04T14:00:00+07:00');
    const expectedEndG = addCalendarMonths(expectedStartG, 1);

    const gRes = await handleMidtransNotification(buildSignedNotif({ order_id: txG.provider_order_id }), {
      httpClient: async () =>
        makeJsonRes(200, {
          status_code: '200',
          order_id: txG.provider_order_id,
          gross_amount: '79000.00',
          currency: 'IDR',
          transaction_status: 'settlement',
          settlement_time: settleG,
        }),
    });
    const subG = await Subscription.findOne({ where: { user_id: woG.id } });
    const ringkasG = await ringkasLangganan(woG.id);
    record(
      'GroupG',
      'User dengan Premium expired memulai periode baru dari waktu settlement terverifikasi & entitlement Premium langsung aktif',
      gRes.activation_result === 'activated' &&
        subG.status === 'active' &&
        new Date(subG.started_at).getTime() === expectedStartG.getTime() &&
        new Date(subG.expires_at).getTime() === expectedEndG.getTime() &&
        ringkasG.plan === 'premium' &&
        ringkasG.entitlements.pdf_export_enabled === true &&
        ringkasG.entitlements.ai_recommendation_limit === 30,
      `act=${gRes.activation_result}, start=${subG.started_at.toISOString()}, exp=${subG.expires_at.toISOString()}, plan=${ringkasG.plan}`
    );

    // =========================================================================
    // TEST GROUP H — CONCURRENT PROCESSING (2 WEBHOOKS & WEBHOOK + POLLING)
    // =========================================================================
    const woH = await createWo('group_h');
    const { order: ordH1, tx: txH1 } = await createOrderAndTx(woH, { tag: 'GRPH000001', billingCycle: 'monthly', amount: 79000 });
    const settleH = '2026-12-04 15:00:00';
    const expectedEndH1 = addCalendarMonths(new Date('2026-12-04T15:00:00+07:00'), 1);

    const mockH1 = async () =>
      makeJsonRes(200, {
        status_code: '200',
        order_id: txH1.provider_order_id,
        gross_amount: '79000.00',
        currency: 'IDR',
        transaction_status: 'settlement',
        settlement_time: settleH,
      });

    // Two identical webhooks concurrently
    const [wh1, wh2] = await Promise.all([
      handleMidtransNotification(buildSignedNotif({ order_id: txH1.provider_order_id }), { httpClient: mockH1 }),
      handleMidtransNotification(buildSignedNotif({ order_id: txH1.provider_order_id }), { httpClient: mockH1 }),
    ]);
    const subH1 = await Subscription.findOne({ where: { user_id: woH.id } });
    const activatedCount1 = [wh1, wh2].filter((r) => r.subscription_updated).length;

    // Concurrent webhook + polling on a second order
    const { order: ordH2, tx: txH2 } = await createOrderAndTx(woH, { tag: 'GRPH000002', billingCycle: 'monthly', amount: 79000 });
    const expectedEndH2 = addCalendarMonths(expectedEndH1, 1);
    const mockH2 = async () =>
      makeJsonRes(200, {
        status_code: '200',
        order_id: txH2.provider_order_id,
        gross_amount: '79000.00',
        currency: 'IDR',
        transaction_status: 'settlement',
        settlement_time: '2026-12-04 15:05:00',
      });

    const [whConcurrent, pollConcurrent] = await Promise.all([
      handleMidtransNotification(buildSignedNotif({ order_id: txH2.provider_order_id }), { httpClient: mockH2 }),
      checkOrderPaymentStatus(woH.id, ordH2.order_number, { httpClient: mockH2 }),
    ]);
    const subH2 = await Subscription.findOne({ where: { user_id: woH.id } });
    const activatedCount2 = [whConcurrent, pollConcurrent].filter((r) => r.subscription_updated).length;

    record(
      'GroupH',
      '2 webhook paralel & webhook+polling paralel hanya mengaktifkan/memperpanjang tepat 1 kali (row lock + idempotensi)',
      activatedCount1 === 1 &&
        new Date(subH1.expires_at).getTime() === expectedEndH1.getTime() &&
        activatedCount2 === 1 &&
        new Date(subH2.expires_at).getTime() === expectedEndH2.getTime(),
      `pair1Updated=${activatedCount1}, pair2Updated=${activatedCount2}, exp2=${subH2.expires_at.toISOString()}`
    );
  } finally {
    await cleanup();
    await sequelize.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== RINGKASAN STAGE 14 WEBHOOK & ACTIVATION: ${passed}/${results.length} LULUS, ${failed} GAGAL ===`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Stage 14 test error:', err);
  process.exit(1);
});
