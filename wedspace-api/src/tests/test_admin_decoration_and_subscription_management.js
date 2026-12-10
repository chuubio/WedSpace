/**
 * Isolated Integration Tests for:
 * - MODULE A: Admin-Owned Community Decoration Management (Edit & Soft Archive)
 * - MODULE B: Admin Subscription Management & Audit Logging
 *
 * Uses isolated `wedspace_ai_validation_test` DB via `requireAiValidationEnvironment()`.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { requireAiValidationEnvironment } = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment('test_admin_decoration_and_subscription_management');

const {
  sequelize,
  User,
  Decoration,
  Project,
  Design,
  DesignItem,
  Subscription,
  SubscriptionOrder,
  PaymentTransaction,
  SubscriptionAuditLog,
} = require('../models');
const dekorasiRoutes = require('../routes/dekorasi');
const rancanganRoutes = require('../routes/rancangan');
const adminSubscriptionsRoutes = require('../routes/adminSubscriptions');
const { getUserPlan, getUserEntitlements } = require('../services/subscription');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err);
    failed += 1;
  }
}

function makeToken(user) {
  return jwt.sign(
    { id: user.id, email: user.username_email, role: user.role, nama: user.nama, tv: user.token_version || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

async function reqJson(baseUrl, method, urlPath, { token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

async function run() {
  await sequelize.authenticate();

  const app = express();
  app.use(express.json());
  app.use('/api/dekorasi', dekorasiRoutes);
  app.use('/api/rancangan', rancanganRoutes);
  app.use('/api/admin/subscriptions', adminSubscriptionsRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const admin1 = await User.create({
    nama: `Admin Utama ${suffix}`,
    username_email: `admin1_mgmt_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'admin',
    is_active: true,
  });
  const admin2 = await User.create({
    nama: `Admin Kedua ${suffix}`,
    username_email: `admin2_mgmt_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'admin',
    is_active: true,
  });
  const woA = await User.create({
    nama: `WO Alpha ${suffix}`,
    username_email: `wo_alpha_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'wo',
    is_active: true,
  });
  const woB = await User.create({
    nama: `WO Beta ${suffix}`,
    username_email: `wo_beta_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'wo',
    is_active: true,
  });

  const tokenAdmin1 = makeToken(admin1);
  const tokenAdmin2 = makeToken(admin2);
  const tokenWoA = makeToken(woA);
  const tokenWoB = makeToken(woB);

  const createdDekIds = [];
  let projA = null;
  let designA = null;
  let designNew = null;

  try {
    // =========================================================================
    // MODULE A: ADMIN DECORATION MANAGEMENT
    // =========================================================================
    let adminDekId = null;
    let woPrivateDekId = null;
    let seededDekId = null;

    await test('A1. Admin creates community decoration with created_by_admin_id attribution & public platform convention', async () => {
      const res = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenAdmin1,
        body: {
          nama_dekorasi: `Backdrop Admin ${suffix}`,
          kategori: 'Backdrop',
          harga: 2200000,
          panjang: 400,
          lebar: 100,
          tinggi: 280,
          deskripsi: 'Backdrop resmi buatan admin.',
        },
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.data.created_by_user_id, null);
      assert.equal(Number(res.body.data.created_by_admin_id), Number(admin1.id));
      assert.equal(res.body.data.visibility, 'public');
      assert.equal(res.body.data.is_admin_owner, true);
      assert.equal(res.body.data.kontributor, 'WedSpace');
      adminDekId = res.body.data.id;
      createdDekIds.push(adminDekId);
    });

    await test('A2. Admin edits own community decoration; stays public, ignores ownership/visibility spoof', async () => {
      const res = await reqJson(baseUrl, 'PUT', `/api/dekorasi/${adminDekId}`, {
        token: tokenAdmin1,
        body: {
          nama_dekorasi: `Backdrop Admin Updated ${suffix}`,
          harga: 2500000,
          visibility: 'private', // Must be ignored -> remains public
          created_by_user_id: woA.id, // Must be ignored -> remains null
          created_by_admin_id: admin2.id, // Must be ignored -> remains admin1
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.data.nama_dekorasi, `Backdrop Admin Updated ${suffix}`);
      assert.equal(res.body.data.harga, 2500000);
      assert.equal(res.body.data.visibility, 'public');
      assert.equal(res.body.data.created_by_user_id, null);
      assert.equal(Number(res.body.data.created_by_admin_id), Number(admin1.id));
    });

    await test('A3. Strict authorship: Admin2 cannot edit Admin1 or seeded decoration; WO cannot edit Admin decoration; Admin cannot edit WO private decoration', async () => {
      // Create a seeded-like platform decoration (created_by_user_id=null, created_by_admin_id=null)
      const seeded = await Decoration.create({
        nama_dekorasi: `Seeded Platform ${suffix}`,
        kategori: 'Kursi',
        harga: 20000,
        panjang: 50,
        lebar: 50,
        tinggi: 90,
        created_by_user_id: null,
        created_by_admin_id: null,
        visibility: 'public',
        is_active: true,
      });
      seededDekId = seeded.id;
      createdDekIds.push(seededDekId);

      // WO A creates private decoration
      const woRes = await reqJson(baseUrl, 'POST', '/api/dekorasi', {
        token: tokenWoA,
        body: {
          nama_dekorasi: `Privat WO A ${suffix}`,
          kategori: 'Meja',
          harga: 300000,
          panjang: 150,
          lebar: 90,
          tinggi: 75,
        },
      });
      assert.equal(woRes.status, 201);
      woPrivateDekId = woRes.body.data.id;
      createdDekIds.push(woPrivateDekId);

      // Admin2 -> Admin1's decoration: 403
      const a2EditA1 = await reqJson(baseUrl, 'PUT', `/api/dekorasi/${adminDekId}`, {
        token: tokenAdmin2,
        body: { nama_dekorasi: 'Hijack' },
      });
      assert.equal(a2EditA1.status, 403);

      // Admin1 -> Seeded decoration (no admin authorship): 403
      const a1EditSeeded = await reqJson(baseUrl, 'PUT', `/api/dekorasi/${seededDekId}`, {
        token: tokenAdmin1,
        body: { nama_dekorasi: 'Hijack Seeded' },
      });
      assert.equal(a1EditSeeded.status, 403);

      // Admin1 -> WO private decoration: 403 on PUT & DELETE
      const a1EditWo = await reqJson(baseUrl, 'PUT', `/api/dekorasi/${woPrivateDekId}`, {
        token: tokenAdmin1,
        body: { nama_dekorasi: 'Hijack WO' },
      });
      assert.equal(a1EditWo.status, 403);
      const a1DelWo = await reqJson(baseUrl, 'DELETE', `/api/dekorasi/${woPrivateDekId}`, { token: tokenAdmin1 });
      assert.equal(a1DelWo.status, 403);

      // WO A -> Admin decoration: 403 on PUT & DELETE
      const woEditAdmin = await reqJson(baseUrl, 'PUT', `/api/dekorasi/${adminDekId}`, {
        token: tokenWoA,
        body: { nama_dekorasi: 'WO Hijack Admin' },
      });
      assert.equal(woEditAdmin.status, 403);
      const woDelAdmin = await reqJson(baseUrl, 'DELETE', `/api/dekorasi/${adminDekId}`, { token: tokenWoA });
      assert.equal(woDelAdmin.status, 403);
    });

    await test('A4. Admin archives own decoration: hidden from active Community Catalog & new designs, while existing WO designs remain intact', async () => {
      projA = await Project.create({
        user_id: woA.id,
        nama_proyek: `Proyek Arsip ${suffix}`,
        nama_venue: 'Hall Arsip',
        panjang_venue: 20,
        lebar_venue: 15,
      });
      designA = await Design.create({ project_id: projA.id, nama_rancangan: 'Rancangan Lama' });
      designNew = await Design.create({ project_id: projA.id, nama_rancangan: 'Rancangan Baru' });

      // WO A saves existing design using Admin's decoration
      const saveOld = await reqJson(baseUrl, 'PUT', `/api/rancangan/${designA.id}`, {
        token: tokenWoA,
        body: { item: [{ decoration_id: adminDekId, posisi_x: 200, posisi_y: 200, rotasi: 0, jumlah: 2 }] },
      });
      assert.equal(saveOld.status, 200);

      // Admin1 archives the decoration (soft delete: is_active = false)
      const delRes = await reqJson(baseUrl, 'DELETE', `/api/dekorasi/${adminDekId}`, { token: tokenAdmin1 });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.data.is_active, false);

      // Must NOT appear in active Community Catalog
      const commList = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=community', { token: tokenWoA });
      assert.ok(!commList.body.data.some((d) => Number(d.id) === Number(adminDekId)));

      // Cannot be added to a NEW design
      const saveNew = await reqJson(baseUrl, 'PUT', `/api/rancangan/${designNew.id}`, {
        token: tokenWoA,
        body: { item: [{ decoration_id: adminDekId, posisi_x: 300, posisi_y: 300, rotasi: 0, jumlah: 1 }] },
      });
      assert.equal(saveNew.status, 400);

      // Existing design STILL loads cleanly with original snapshot price & decoration reference
      const loadOld = await reqJson(baseUrl, 'GET', `/api/rancangan/${designA.id}`, { token: tokenWoA });
      assert.equal(loadOld.status, 200);
      const oldItems = loadOld.body.data?.DesignItems || [];
      assert.equal(oldItems.length, 1);
      assert.equal(Number(oldItems[0].decoration_id), Number(adminDekId));
      assert.equal(Number(oldItems[0].harga_satuan_snapshot), 2500000);
    });

    // =========================================================================
    // MODULE B: ADMIN SUBSCRIPTION MANAGEMENT & AUDIT LOGGING
    // =========================================================================

    await test('B1. Admin lists, searches, and filters WO subscriptions (excludes admins & sensitive auth fields)', async () => {
      const listRes = await reqJson(baseUrl, 'GET', `/api/admin/subscriptions?q=${encodeURIComponent(suffix)}`, {
        token: tokenAdmin1,
      });
      assert.equal(listRes.status, 200);
      const items = listRes.body.data.items;
      assert.equal(items.length, 2, 'Only woA and woB should appear, never admin1/admin2');
      for (const row of items) {
        assert.equal(row.password, undefined);
        assert.equal(row.mfa_secret_encrypted, undefined);
        assert.equal(row.mfa_recovery_codes, undefined);
      }

      const detailRes = await reqJson(baseUrl, 'GET', `/api/admin/subscriptions/${woA.id}`, { token: tokenAdmin1 });
      assert.equal(detailRes.status, 200);
      assert.equal(detailRes.body.data.subscription.plan, 'free');
      assert.equal(detailRes.body.data.entitlements.active_project_limit, 2);
      assert.equal(detailRes.body.data.entitlements.ai_recommendation_limit, 3);
      assert.equal(detailRes.body.data.entitlements.pdf_export_enabled, false);
    });

    await test('B2. Admin grants Premium manually (no fake Midtrans orders, creates audit log, activates Premium entitlements)', async () => {
      const ordersBefore = await SubscriptionOrder.count({ where: { user_id: woA.id } });
      const txBefore = await PaymentTransaction.count();

      const grantRes = await reqJson(baseUrl, 'POST', `/api/admin/subscriptions/${woA.id}/grant`, {
        token: tokenAdmin1,
        body: { billing_cycle: 'monthly', reason: 'Kemitraan resmi WedSpace Q4' },
      });
      assert.equal(grantRes.status, 200);
      assert.equal(grantRes.body.data.subscription.plan, 'premium');
      assert.equal(grantRes.body.data.subscription.source, 'admin_manual');
      assert.equal(grantRes.body.data.entitlements.active_project_limit, null);
      assert.equal(grantRes.body.data.entitlements.ai_recommendation_limit, 30);
      assert.equal(grantRes.body.data.entitlements.pdf_export_enabled, true);
      assert.equal(grantRes.body.data.audit_logs.length, 1);
      assert.equal(grantRes.body.data.audit_logs[0].action_type, 'grant_premium');
      assert.equal(grantRes.body.data.audit_logs[0].previous_plan, 'free');
      assert.equal(grantRes.body.data.audit_logs[0].new_plan, 'premium');

      // Zero fake orders or payment transactions created
      assert.equal(await SubscriptionOrder.count({ where: { user_id: woA.id } }), ordersBefore);
      assert.equal(await PaymentTransaction.count(), txBefore);

      const ent = await getUserEntitlements(woA.id);
      assert.equal(ent.plan, 'premium');
    });

    await test('B3. Admin extends Premium (early renewal extends from existing expires_at) & modifies expiration with validation', async () => {
      const beforeDetail = await reqJson(baseUrl, 'GET', `/api/admin/subscriptions/${woA.id}`, { token: tokenAdmin1 });
      const prevExp = new Date(beforeDetail.body.data.subscription.expires_at);

      const extRes = await reqJson(baseUrl, 'POST', `/api/admin/subscriptions/${woA.id}/extend`, {
        token: tokenAdmin1,
        body: { billing_cycle: 'yearly', reason: 'Perpanjangan kompensasi kemitraan tahunan' },
      });
      assert.equal(extRes.status, 200);
      const extExp = new Date(extRes.body.data.subscription.expires_at);
      // Early renewal must be ~12 months AFTER prevExp (so at least 360 days after prevExp)
      assert.ok(extExp.getTime() - prevExp.getTime() >= 360 * 24 * 60 * 60 * 1000);
      assert.equal(extRes.body.data.audit_logs[0].action_type, 'extend_premium');

      // Past expiration date must be rejected (400)
      const badExp = await reqJson(baseUrl, 'PATCH', `/api/admin/subscriptions/${woA.id}/expiration`, {
        token: tokenAdmin1,
        body: { expires_at: '2020-01-01T00:00:00.000Z', reason: 'Percobaan tanggal lampau' },
      });
      assert.equal(badExp.status, 400);

      // Valid future expiration date succeeds and logs audit
      const customFuture = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
      const modRes = await reqJson(baseUrl, 'PATCH', `/api/admin/subscriptions/${woA.id}/expiration`, {
        token: tokenAdmin1,
        body: { expires_at: customFuture, reason: 'Penyesuaian tanggal kontrak khusus' },
      });
      assert.equal(modRes.status, 200);
      assert.equal(modRes.body.data.audit_logs[0].action_type, 'modify_expiration');
    });

    await test('B4. Admin revokes Premium: restores Free entitlements, preserves projects, logs audit; Admin account remains unrestricted', async () => {
      const revokeRes = await reqJson(baseUrl, 'POST', `/api/admin/subscriptions/${woA.id}/revoke`, {
        token: tokenAdmin1,
        body: { reason: 'Masa program uji coba telah selesai' },
      });
      assert.equal(revokeRes.status, 200);
      assert.equal(revokeRes.body.data.subscription.plan, 'free');
      assert.equal(revokeRes.body.data.subscription.status, 'cancelled');
      assert.equal(revokeRes.body.data.entitlements.active_project_limit, 2);
      assert.equal(revokeRes.body.data.entitlements.ai_recommendation_limit, 3);
      assert.equal(revokeRes.body.data.entitlements.pdf_export_enabled, false);
      assert.equal(revokeRes.body.data.audit_logs[0].action_type, 'revoke_premium');
      assert.equal(revokeRes.body.data.audit_logs.length, 4);

      // Existing WO project is NOT deleted
      const projStillExists = await Project.findByPk(projA.id);
      assert.ok(projStillExists);

      // Admin account stays unrestricted and cannot be mutated via WO subscription management
      assert.equal(await getUserPlan(admin1.id), 'admin');
      const mutateAdmin = await reqJson(baseUrl, 'POST', `/api/admin/subscriptions/${admin1.id}/revoke`, {
        token: tokenAdmin1,
        body: { reason: 'Should fail on admin account' },
      });
      assert.equal(mutateAdmin.status, 400);
    });

    await test('B5. WO is strictly blocked (403) from all Admin subscription management endpoints', async () => {
      const r1 = await reqJson(baseUrl, 'GET', '/api/admin/subscriptions', { token: tokenWoB });
      const r2 = await reqJson(baseUrl, 'GET', `/api/admin/subscriptions/${woB.id}`, { token: tokenWoB });
      const r3 = await reqJson(baseUrl, 'POST', `/api/admin/subscriptions/${woB.id}/grant`, {
        token: tokenWoB,
        body: { billing_cycle: 'yearly', reason: 'Self-upgrade attack' },
      });
      const r4 = await reqJson(baseUrl, 'POST', `/api/admin/subscriptions/${woA.id}/revoke`, {
        token: tokenWoB,
        body: { reason: 'Revoke attack' },
      });
      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
      assert.equal(r3.status, 403);
      assert.equal(r4.status, 403);
      assert.equal(await getUserPlan(woB.id), 'free');
    });
  } finally {
    if (designA) {
      await DesignItem.destroy({ where: { design_id: designA.id } });
      await Design.destroy({ where: { id: designA.id } });
    }
    if (designNew) {
      await DesignItem.destroy({ where: { design_id: designNew.id } });
      await Design.destroy({ where: { id: designNew.id } });
    }
    if (projA) await Project.destroy({ where: { id: projA.id } });
    if (createdDekIds.length > 0) await Decoration.destroy({ where: { id: createdDekIds } });
    await SubscriptionAuditLog.destroy({ where: { target_user_id: [woA.id, woB.id] } });
    await Subscription.destroy({ where: { user_id: [woA.id, woB.id] } });
    await User.destroy({ where: { id: [admin1.id, admin2.id, woA.id, woB.id] } });
    server.close();
    await sequelize.close();
  }

  console.log(`\n========================================`);
  console.log(`ADMIN DECORATION & SUBSCRIPTION TESTS: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
