/**
 * Suite Pengujian Stage 12 — Subscription Orders & Invoice Management.
 *
 * Berjalan ketat pada database terisolasi `wedspace_e2e_test` (TIDAK menyentuh `wedspace`).
 */
process.env.DB_NAME = 'wedspace_e2e_test';
require('dotenv').config();
process.env.DB_NAME = 'wedspace_e2e_test';
process.env.PREMIUM_MONTHLY_PRICE_IDR = '79000';
process.env.PREMIUM_YEARLY_PRICE_IDR = '790000';
process.env.SUBSCRIPTION_INVOICE_EXPIRY_HOURS = '24';
process.env.RATE_LIMIT_SUB_ORDER_MAX = '200';
process.env.RATE_LIMIT_SUB_CANCEL_MAX = '200';
delete process.env.ENABLE_SUBSCRIPTION_SIMULATION;
process.env.MIDTRANS_SERVER_KEY = '';
process.env.MIDTRANS_CLIENT_KEY = '';

const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, SubscriptionOrder } = require('../models');
const subscriptionRoutes = require('../routes/subscription');
const { getUserEntitlements } = require('../services/subscription');

const app = express();
app.use(express.json());
app.use('/api/subscription', subscriptionRoutes);

const TEST_PORT = 3093;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const PREFIX = 's12_test_';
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
    await SubscriptionOrder.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Subscription.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

async function runTests() {
  await sequelize.authenticate();
  await cleanup();

  const pwHash = await bcrypt.hash('TestPass123!', 10);
  const woA = await User.create({
    nama: 'WO Stage 12 Alpha',
    username_email: `${PREFIX}wo_a@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woA.id, plan: 'free', status: 'active' });

  const woB = await User.create({
    nama: 'WO Stage 12 Beta',
    username_email: `${PREFIX}wo_b@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woB.id, plan: 'free', status: 'active' });

  const woRace = await User.create({
    nama: 'WO Stage 12 Concurrent',
    username_email: `${PREFIX}wo_race@wedspace.test`,
    password_hash: pwHash,
    role: 'wo',
  });
  await Subscription.create({ user_id: woRace.id, plan: 'free', status: 'active' });

  const adminUser = await User.create({
    nama: 'Admin Stage 12',
    username_email: `${PREFIX}admin@wedspace.test`,
    password_hash: pwHash,
    role: 'admin',
  });

  const tokA = issueTok(woA);
  const tokB = issueTok(woB);
  const tokRace = issueTok(woRace);
  const tokAdmin = issueTok(adminUser);

  await new Promise((resolve) => {
    server = app.listen(TEST_PORT, '127.0.0.1', resolve);
  });

  try {
    // =========================================================================
    // 1. AUTHORIZATION: UNAUTHENTICATED & ADMIN GUARD
    // =========================================================================
    const rUnauth1 = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const rUnauth2 = await fetch(`${BASE}/api/subscription/orders`);
    record(
      'Authorization',
      'Unauthenticated POST/GET /orders ditolak dengan 401',
      rUnauth1.status === 401 && rUnauth2.status === 401,
      `POST=${rUnauth1.status}, GET=${rUnauth2.status}`
    );

    const rAdmin = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokAdmin}` },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const dAdmin = await rAdmin.json();
    record(
      'Authorization',
      'Admin ditolak membuat pesanan langganan (403 ADMIN_CANNOT_PURCHASE)',
      rAdmin.status === 403 && dAdmin.code === 'ADMIN_CANNOT_PURCHASE',
      `status=${rAdmin.status}, code=${dAdmin.code}`
    );

    // =========================================================================
    // 2. PRICING & VALIDATION
    // =========================================================================
    const rMe = await fetch(`${BASE}/api/subscription/me`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dMe = await rMe.json();
    record(
      'Pricing',
      'GET /me menampilkan harga resmi Rp79.000/bulan, Rp790.000/tahun, dan expiry 24 jam',
      rMe.status === 200 &&
        dMe.pricing?.monthly?.amount_idr === 79000 &&
        dMe.pricing?.yearly?.amount_idr === 790000 &&
        dMe.pricing?.invoice_expiry_hours === 24,
      `monthly=${dMe.pricing?.monthly?.amount_idr}, yearly=${dMe.pricing?.yearly?.amount_idr}, expiry=${dMe.pricing?.invoice_expiry_hours}h`
    );

    const rInvalidCycle = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'weekly' }),
    });
    record(
      'Validation',
      'billing_cycle tidak valid (weekly) ditolak dengan 400',
      rInvalidCycle.status === 400,
      `status=${rInvalidCycle.status}`
    );

    // Missing price guard (503)
    const savedMonthly = process.env.PREMIUM_MONTHLY_PRICE_IDR;
    process.env.PREMIUM_MONTHLY_PRICE_IDR = '';
    const rMissingPrice = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const dMissingPrice = await rMissingPrice.json();
    process.env.PREMIUM_MONTHLY_PRICE_IDR = savedMonthly;
    record(
      'Pricing',
      'Konfigurasi harga kosong menolak pembuatan order (503 PLAN_PRICE_NOT_CONFIGURED)',
      rMissingPrice.status === 503 && dMissingPrice.code === 'PLAN_PRICE_NOT_CONFIGURED',
      `status=${rMissingPrice.status}, code=${dMissingPrice.code}`
    );

    // Client-supplied amount/user_id/status/currency ignored
    const rCreateMonthly = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({
        billing_cycle: 'monthly',
        amount: 1,
        user_id: woB.id,
        status: 'paid',
        currency: 'USD',
      }),
    });
    const dMonthly = await rCreateMonthly.json();
    const monthlyOrder = dMonthly.order;
    const monthlyInvoice = dMonthly.invoice;
    const expiryDiffMs =
      new Date(monthlyOrder.expires_at).getTime() - new Date(monthlyOrder.issued_at).getTime();

    record(
      'OrderLifecycle',
      'Buat order Bulanan (201), harga Rp79.000 dari server, payload manipulasi klien diabaikan, expiry tepat 24 jam',
      rCreateMonthly.status === 201 &&
        dMonthly.reused === false &&
        monthlyOrder.amount === 79000 &&
        monthlyOrder.currency === 'IDR' &&
        monthlyOrder.status === 'pending' &&
        monthlyOrder.billing_email === woA.username_email &&
        /^WS-ORD-\d{8}-[A-F0-9]{10}$/.test(monthlyOrder.order_number) &&
        /^INV-WS-\d{8}-[A-F0-9]{10}$/.test(monthlyOrder.invoice_number) &&
        expiryDiffMs === 24 * 60 * 60 * 1000,
      `status=${rCreateMonthly.status}, amount=${monthlyOrder.amount}, order=${monthlyOrder.order_number}, expiryHours=${expiryDiffMs / 3600000}`
    );

    record(
      'Invoice',
      'Payload invoice memuat identitas brand/placeholder, customer snapshot, non-tax disclaimer, dan info Stage 13',
      monthlyInvoice.invoice_number === monthlyOrder.invoice_number &&
        monthlyInvoice.customer?.billing_name === woA.nama &&
        monthlyInvoice.is_tax_invoice === false &&
        monthlyInvoice.is_payment_proof === false &&
        monthlyInvoice.payment_gateway_ready === false &&
        Boolean(monthlyInvoice.disclaimer) &&
        Boolean(monthlyInvoice.payment_notice),
      `inv=${monthlyInvoice.invoice_number}, payment_status=${monthlyInvoice.payment_status}`
    );

    // =========================================================================
    // 3. DUPLICATE PENDING HANDLING & CONFLICT
    // =========================================================================
    const rReuse = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const dReuse = await rReuse.json();
    record(
      'OrderLifecycle',
      'Permintaan order pending siklus sama mengembalikan order yang sudah ada (200 reused: true)',
      rReuse.status === 200 &&
        dReuse.reused === true &&
        dReuse.order.order_number === monthlyOrder.order_number,
      `status=${rReuse.status}, reused=${dReuse.reused}, sameOrder=${dReuse.order.order_number === monthlyOrder.order_number}`
    );

    const rConflict = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'yearly' }),
    });
    const dConflict = await rConflict.json();
    record(
      'OrderLifecycle',
      'Permintaan order siklus berbeda saat masih ada pending ditolak (409 PENDING_ORDER_CONFLICT)',
      rConflict.status === 409 &&
        dConflict.code === 'PENDING_ORDER_CONFLICT' &&
        dConflict.existing_order_number === monthlyOrder.order_number,
      `status=${rConflict.status}, code=${dConflict.code}`
    );

    // =========================================================================
    // 4. CROSS-USER ISOLATION (WO B TIDAK BOLEH AKSES ORDER WO A)
    // =========================================================================
    const rBDetail = await fetch(`${BASE}/api/subscription/orders/${monthlyOrder.order_number}`, {
      headers: { Authorization: `Bearer ${tokB}` },
    });
    const rBInvoice = await fetch(`${BASE}/api/subscription/orders/${monthlyOrder.order_number}/invoice`, {
      headers: { Authorization: `Bearer ${tokB}` },
    });
    const rBCancel = await fetch(`${BASE}/api/subscription/orders/${monthlyOrder.order_number}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokB}` },
    });
    record(
      'Authorization',
      'WO B tidak dapat melihat detail, invoice, atau membatalkan order WO A (404)',
      rBDetail.status === 404 && rBInvoice.status === 404 && rBCancel.status === 404,
      `detail=${rBDetail.status}, invoice=${rBInvoice.status}, cancel=${rBCancel.status}`
    );

    // =========================================================================
    // 5. CONCURRENT ORDER CREATION RACE CONDITION GUARD
    // =========================================================================
    const concurrentResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${BASE}/api/subscription/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokRace}` },
          body: JSON.stringify({ billing_cycle: 'monthly' }),
        }).then((r) => r.json())
      )
    );
    const racePendingCount = await SubscriptionOrder.count({
      where: { user_id: woRace.id, status: 'pending' },
    });
    const uniqueOrderNums = new Set(concurrentResponses.map((r) => r.order?.order_number));
    record(
      'Concurrency',
      '5 request paralel untuk WO yang sama hanya menghasilkan 1 order pending di database',
      racePendingCount === 1 && uniqueOrderNums.size === 1,
      `dbPendingCount=${racePendingCount}, uniqueOrderNums=${uniqueOrderNums.size}`
    );

    // =========================================================================
    // 6. CANCELLATION, YEARLY ORDER, & SNAPSHOT IMMUTABILITY
    // =========================================================================
    const rCancelOk = await fetch(`${BASE}/api/subscription/orders/${monthlyOrder.order_number}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dCancelOk = await rCancelOk.json();
    record(
      'OrderLifecycle',
      'Pembatalan order pending berhasil (200, status=cancelled, cancelled_at terisi)',
      rCancelOk.status === 200 &&
        dCancelOk.order?.status === 'cancelled' &&
        Boolean(dCancelOk.order?.cancelled_at),
      `status=${rCancelOk.status}, orderStatus=${dCancelOk.order?.status}`
    );

    const rCancelAgain = await fetch(`${BASE}/api/subscription/orders/${monthlyOrder.order_number}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dCancelAgain = await rCancelAgain.json();
    record(
      'OrderLifecycle',
      'Order yang sudah dibatalkan tidak bisa dibatalkan ulang (409 ORDER_NOT_CANCELLABLE)',
      rCancelAgain.status === 409 && dCancelAgain.code === 'ORDER_NOT_CANCELLABLE',
      `status=${rCancelAgain.status}, code=${dCancelAgain.code}`
    );

    // Snapshot immutability: ubah env harga bulanan lalu cek invoice order lama tetap 79000
    process.env.PREMIUM_MONTHLY_PRICE_IDR = '99000';
    const rOldInv = await fetch(`${BASE}/api/subscription/orders/${monthlyOrder.order_number}/invoice`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dOldInv = await rOldInv.json();
    process.env.PREMIUM_MONTHLY_PRICE_IDR = '79000';
    record(
      'Integrity',
      'Snapshot amount order lama tetap Rp79.000 meski env harga berubah menjadi Rp99.000',
      rOldInv.status === 200 && dOldInv.invoice?.amount === 79000,
      `snapshotAmount=${dOldInv.invoice?.amount}`
    );

    // Buat order tahunan setelah monthly dibatalkan
    const rYearly = await fetch(`${BASE}/api/subscription/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ billing_cycle: 'yearly' }),
    });
    const dYearly = await rYearly.json();
    record(
      'OrderLifecycle',
      'Buat order Tahunan berhasil (201, amount=790000, billing_cycle=yearly)',
      rYearly.status === 201 &&
        dYearly.order?.amount === 790000 &&
        dYearly.order?.billing_cycle === 'yearly',
      `status=${rYearly.status}, amount=${dYearly.order?.amount}`
    );

    // =========================================================================
    // 7. EXPIRATION TRANSITION & PAID GUARD
    // =========================================================================
    // Simulasikan order tahunan melewati batas waktu expires_at
    await SubscriptionOrder.update(
      { expires_at: new Date(Date.now() - 60 * 1000) },
      { where: { order_number: dYearly.order.order_number } }
    );
    const rCancelExpired = await fetch(`${BASE}/api/subscription/orders/${dYearly.order.order_number}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dCancelExpired = await rCancelExpired.json();
    const reloadedExpired = await SubscriptionOrder.findOne({
      where: { order_number: dYearly.order.order_number },
    });
    record(
      'OrderLifecycle',
      'Order pending yang melewati expires_at berubah otomatis ke expired dan menolak pembatalan (409 ORDER_EXPIRED)',
      rCancelExpired.status === 409 &&
        dCancelExpired.code === 'ORDER_EXPIRED' &&
        reloadedExpired.status === 'expired' &&
        Boolean(reloadedExpired.expired_at),
      `status=${rCancelExpired.status}, code=${dCancelExpired.code}, dbStatus=${reloadedExpired.status}`
    );

    // Simulasikan order berstatus paid langsung di DB untuk memastikan cancel ditolak
    const paidOrder = await SubscriptionOrder.create({
      order_number: 'WS-ORD-20261203-PAIDTEST01',
      invoice_number: 'INV-WS-20261203-PAIDTEST01',
      user_id: woA.id,
      plan: 'premium',
      billing_cycle: 'monthly',
      amount: 79000,
      currency: 'IDR',
      status: 'paid',
      billing_name: woA.nama,
      billing_email: woA.username_email,
      issued_at: new Date(),
      expires_at: new Date(Date.now() + 24 * 3600 * 1000),
      paid_at: new Date(),
    });
    const rCancelPaid = await fetch(`${BASE}/api/subscription/orders/${paidOrder.order_number}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dCancelPaid = await rCancelPaid.json();
    record(
      'OrderLifecycle',
      'Order berstatus paid tidak dapat dibatalkan (409 ORDER_NOT_CANCELLABLE)',
      rCancelPaid.status === 409 && dCancelPaid.code === 'ORDER_NOT_CANCELLABLE',
      `status=${rCancelPaid.status}, code=${dCancelPaid.code}`
    );

    // =========================================================================
    // 8. ORDER HISTORY PAGINATION
    // =========================================================================
    const rList = await fetch(`${BASE}/api/subscription/orders?page=1&limit=2`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    const dList = await rList.json();
    record(
      'OrderHistory',
      'GET /orders mendukung paginasi dan hanya mengembalikan pesanan milik WO A',
      rList.status === 200 &&
        dList.items.length === 2 &&
        dList.pagination.total === 3 &&
        dList.pagination.total_pages === 2,
      `items=${dList.items.length}, total=${dList.pagination.total}, pages=${dList.pagination.total_pages}`
    );

    // =========================================================================
    // 9. SUBSCRIPTION INTEGRITY (TIDAK BOLEH MENGAKTIFKAN PREMIUM)
    // =========================================================================
    const subAfter = await Subscription.findOne({ where: { user_id: woA.id } });
    const entAfter = await getUserEntitlements(woA.id);
    record(
      'Integrity',
      'Operasi order/invoice/cancel/expire TIDAK mengubah tabel subscriptions maupun entitlement Free',
      subAfter.plan === 'free' &&
        subAfter.status === 'active' &&
        subAfter.billing_cycle === null &&
        entAfter.plan === 'free' &&
        entAfter.entitlements.active_project_limit === 2 &&
        entAfter.entitlements.ai_recommendation_limit === 3 &&
        entAfter.entitlements.pdf_export_enabled === false,
      `subPlan=${subAfter.plan}, activeLimit=${entAfter.entitlements.active_project_limit}, pdf=${entAfter.entitlements.pdf_export_enabled}`
    );
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await cleanup();
    await sequelize.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== RINGKASAN STAGE 12: ${passed}/${results.length} LULUS, ${failed} GAGAL ===`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Stage 12 test error:', err);
  process.exit(1);
});
