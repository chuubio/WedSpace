/**
 * Suite Pengujian Stage 11B — Plan Configuration, Entitlement Architecture,
 * Calendar Billing Period, Premium Price Guards, & Simulation Route Security.
 *
 * Berjalan ketat pada database terisolasi `wedspace_ai_validation_test`.
 */
const {
  requireAiValidationEnvironment,
  assertAiValidationDbActive,
  assertMigration013Present,
} = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment();
delete process.env.ENABLE_SUBSCRIPTION_SIMULATION;

const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { sequelize, User, Subscription, Project, Design, RecommendationUsage } = require('../models');
const subscriptionRoutes = require('../routes/subscription');
const proyekRoutes = require('../routes/proyek');
const rancanganRoutes = require('../routes/rancangan');
const {
  PAKET,
  BILLING_CYCLES,
  ENTITLEMENT_KEYS,
  PLANS,
  getConfiguredPremiumPrice,
  getPremiumPricingStatus,
  isSubscriptionSimulationEnabled,
} = require('../config/subscription');
const {
  addCalendarMonths,
  addCalendarYears,
  calculateSubscriptionPeriod,
} = require('../utils/subscriptionCalendar');
const {
  getUserEntitlements,
  hasEntitlement,
  assertEntitlement,
  aktifkanPremium,
} = require('../services/subscription');

const app = express();
app.use(express.json());
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/proyek', proyekRoutes);
app.use('/api/rancangan', rancanganRoutes);

const TEST_PORT = 3092;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const PREFIX = 's11b_test_';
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
    await RecommendationUsage.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Project.destroy({ where: { user_id: { [Op.in]: ids } } });
    await Subscription.destroy({ where: { user_id: { [Op.in]: ids } } });
    await User.destroy({ where: { id: { [Op.in]: ids } } });
  }
}

async function runTests() {
  await assertAiValidationDbActive(sequelize);
  await assertMigration013Present(sequelize);
  await cleanup();

  try {
    // =========================================================================
    // 1. UNIT: CENTRALIZED PLAN CONFIGURATION
    // =========================================================================
    const fEnt = PLANS[PAKET.FREE].entitlements;
    const pEnt = PLANS[PAKET.PREMIUM].entitlements;
    const aEnt = PLANS[PAKET.ADMIN].entitlements;
    record(
      'PlanConfig',
      'Free=2 proyek/3 AI/semua fitur Premium false; Premium=unlimited/30 AI/semua fitur Premium true; Admin unrestricted',
      fEnt.active_project_limit === 2 &&
        fEnt.ai_recommendation_limit === 3 &&
        fEnt.pdf_export_enabled === false &&
        fEnt.premium_ai_enabled === false &&
        fEnt.decoration_asset_recommendations_enabled === false &&
        fEnt.additional_3d_model_sources_enabled === false &&
        pEnt.active_project_limit === null &&
        pEnt.ai_recommendation_limit === 30 &&
        pEnt.pdf_export_enabled === true &&
        pEnt.premium_ai_enabled === true &&
        pEnt.decoration_asset_recommendations_enabled === true &&
        pEnt.additional_3d_model_sources_enabled === true &&
        aEnt.active_project_limit === null &&
        aEnt.ai_recommendation_limit === null &&
        aEnt.pdf_export_enabled === true,
      `free=${fEnt.active_project_limit}/${fEnt.ai_recommendation_limit}, prem=${pEnt.active_project_limit}/${pEnt.ai_recommendation_limit}`
    );

    // =========================================================================
    // 2. UNIT: CALENDAR BILLING PERIOD HELPERS (ALL 10 EDGE CASES)
    // =========================================================================
    const jan31NonLeap = addCalendarMonths('2025-01-31T10:00:00.000Z', 1).toISOString();
    const jan31Leap = addCalendarMonths('2024-01-31T10:00:00.000Z', 1).toISOString();
    const mar31 = addCalendarMonths('2025-03-31T10:00:00.000Z', 1).toISOString();
    const aug31 = addCalendarMonths('2025-08-31T10:00:00.000Z', 1).toISOString();
    const feb29Yr = addCalendarYears('2024-02-29T10:00:00.000Z', 1).toISOString();
    const feb28Yr = addCalendarYears('2025-02-28T10:00:00.000Z', 1).toISOString();

    const earlyMonthly = calculateSubscriptionPeriod(
      { plan: 'premium', status: 'active', expires_at: '2027-01-31T00:00:00.000Z' },
      '2027-01-20T12:00:00.000Z',
      BILLING_CYCLES.MONTHLY
    );
    const earlyYearly = calculateSubscriptionPeriod(
      { plan: 'premium', status: 'active', expires_at: '2024-02-29T00:00:00.000Z' },
      '2024-02-10T00:00:00.000Z',
      BILLING_CYCLES.YEARLY
    );
    const afterExpiry = calculateSubscriptionPeriod(
      { plan: 'premium', status: 'active', expires_at: '2026-01-10T00:00:00.000Z' },
      '2026-01-20T08:30:00.000Z',
      BILLING_CYCLES.MONTHLY
    );
    const exactBoundary = calculateSubscriptionPeriod(
      { plan: 'premium', status: 'active', expires_at: '2026-05-01T00:00:00.000Z' },
      '2026-05-01T00:00:00.000Z',
      BILLING_CYCLES.MONTHLY
    );

    record(
      'Calendar',
      'Akhir bulan (Jan 31 non-kabisat/kabisat, Mar 31, Agu 31), tahun kabisat (Feb 29), early renewal, expired & exact boundary',
      jan31NonLeap === '2025-02-28T10:00:00.000Z' &&
        jan31Leap === '2024-02-29T10:00:00.000Z' &&
        mar31 === '2025-04-30T10:00:00.000Z' &&
        aug31 === '2025-09-30T10:00:00.000Z' &&
        feb29Yr === '2025-02-28T10:00:00.000Z' &&
        feb28Yr === '2026-02-28T10:00:00.000Z' &&
        earlyMonthly.isEarlyRenewal === true &&
        earlyMonthly.periodStart.toISOString() === '2027-01-31T00:00:00.000Z' &&
        earlyMonthly.periodEnd.toISOString() === '2027-02-28T00:00:00.000Z' &&
        earlyYearly.isEarlyRenewal === true &&
        earlyYearly.periodEnd.toISOString() === '2025-02-28T00:00:00.000Z' &&
        afterExpiry.isEarlyRenewal === false &&
        afterExpiry.periodStart.toISOString() === '2026-01-20T08:30:00.000Z' &&
        afterExpiry.periodEnd.toISOString() === '2026-02-20T08:30:00.000Z' &&
        exactBoundary.isEarlyRenewal === false &&
        exactBoundary.periodStart.toISOString() === '2026-05-01T00:00:00.000Z',
      `jan25=${jan31NonLeap.slice(0, 10)}, jan24=${jan31Leap.slice(0, 10)}, earlyEnd=${earlyMonthly.periodEnd.toISOString().slice(0, 10)}`
    );

    // =========================================================================
    // 3. UNIT: PREMIUM PRICE CONFIGURATION GUARDS
    // =========================================================================
    const expectPriceErr = (cycle, envObj) => {
      try {
        getConfiguredPremiumPrice(cycle, envObj);
        return false;
      } catch (e) {
        return e.code === 'PLAN_PRICE_NOT_CONFIGURED';
      }
    };
    const missM = expectPriceErr('monthly', {});
    const missY = expectPriceErr('yearly', {});
    const zeroP = expectPriceErr('monthly', { PREMIUM_MONTHLY_PRICE_IDR: '0' });
    const negP = expectPriceErr('monthly', { PREMIUM_MONTHLY_PRICE_IDR: '-50000' });
    const decP = expectPriceErr('yearly', { PREMIUM_YEARLY_PRICE_IDR: '990000.5' });
    const strP = expectPriceErr('monthly', { PREMIUM_MONTHLY_PRICE_IDR: 'gratis' });
    const validM = getConfiguredPremiumPrice('monthly', { PREMIUM_MONTHLY_PRICE_IDR: '99000' });
    const validY = getConfiguredPremiumPrice('yearly', { PREMIUM_YEARLY_PRICE_IDR: '990000' });
    const uncfgStatus = getPremiumPricingStatus({});

    record(
      'PriceConfig',
      'Harga kosong/0/negatif/desimal/string ditolak PLAN_PRICE_NOT_CONFIGURED; integer positif diterima',
      missM &&
        missY &&
        zeroP &&
        negP &&
        decP &&
        strP &&
        validM.amountIdr === 99000 &&
        validM.currency === 'IDR' &&
        validY.amountIdr === 990000 &&
        uncfgStatus.monthly.configured === false &&
        uncfgStatus.monthly.amount_idr === null &&
        uncfgStatus.yearly.configured === false,
      `rejectedBad=true, validM=${validM.amountIdr}, validY=${validY.amountIdr}`
    );

    // =========================================================================
    // 4. INTEGRATION: ENTITLEMENT ENFORCEMENT & EXPIRY DOWNGRADE
    // =========================================================================
    const pwdHash = await bcrypt.hash('PasswordAman123!', 10);
    const wo = await User.create({
      nama: 'WO Stage11B',
      username_email: `${PREFIX}wo@wedspace.test`,
      password: pwdHash,
      role: 'wo',
      is_active: true,
    });
    await Subscription.create({ user_id: wo.id, plan: 'free', status: 'active', started_at: new Date(), expires_at: null });
    const adm = await User.create({
      nama: 'Admin Stage11B',
      username_email: `${PREFIX}admin@wedspace.test`,
      password: pwdHash,
      role: 'admin',
      is_active: true,
    });
    const tokWo = issueTok(wo);

    // Unauthorized access to /api/subscription/me rejected (401)
    const rUnauth = await fetch(`${BASE}/api/subscription/me`);

    // Free user entitlements
    const freeHasPdf = await hasEntitlement(wo.id, ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED);
    const freeHasPremAi = await hasEntitlement(wo.id, ENTITLEMENT_KEYS.PREMIUM_AI_ENABLED);
    const freeHasAssetRec = await hasEntitlement(wo.id, ENTITLEMENT_KEYS.DECORATION_ASSET_RECOMMENDATIONS_ENABLED);
    const freeHas3DSrc = await hasEntitlement(wo.id, ENTITLEMENT_KEYS.ADDITIONAL_3D_MODEL_SOURCES_ENABLED);
    let assertThrew403 = false;
    try {
      await assertEntitlement(wo.id, ENTITLEMENT_KEYS.PREMIUM_AI_ENABLED);
    } catch (e) {
      assertThrew403 = e.status === 403 && e.code === 'ENTITLEMENT_REQUIRED';
    }

    // Create 2 projects (allowed), 3rd blocked (403)
    const mkProj = (n) =>
      fetch(`${BASE}/api/proyek`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
        body: JSON.stringify({ nama_proyek: `${PREFIX}P${n}`, nama_venue: 'Hall', panjang_venue: 12, lebar_venue: 10 }),
      });
    const p1 = await mkProj(1);
    const p2 = await mkProj(2);
    const p3Blocked = await mkProj(3);
    const p1Body = await p1.json();
    const design1Id = p1Body.data?.rancangan?.[0]?.id;

    // PDF export blocked for Free (403)
    const rPdfFree = await fetch(`${BASE}/api/rancangan/${design1Id}/ekspor`, {
      headers: { Authorization: `Bearer ${tokWo}` },
    });

    record(
      'Entitlements',
      'Free WO ditolak fitur Premium, PDF export (403), & proyek ke-3 (403); unauth /me ditolak (401)',
      rUnauth.status === 401 &&
        !freeHasPdf &&
        !freeHasPremAi &&
        !freeHasAssetRec &&
        !freeHas3DSrc &&
        assertThrew403 &&
        p1.status === 201 &&
        p2.status === 201 &&
        p3Blocked.status === 403 &&
        rPdfFree.status === 403,
      `unauth=${rUnauth.status}, p1=${p1.status}, p2=${p2.status}, p3=${p3Blocked.status}, pdf=${rPdfFree.status}`
    );

    // Activate Premium (monthly calendar) -> unlimited projects (p3 succeeds), PDF & Premium entitlements true
    await aktifkanPremium(wo.id, { billingCycle: BILLING_CYCLES.MONTHLY, paidAt: new Date('2026-12-03T00:00:00.000Z') });
    const subRowPrem = await Subscription.findOne({ where: { user_id: wo.id } });
    const premEnt = await getUserEntitlements(wo.id);
    const p3Prem = await mkProj(3);
    const rPdfPrem = await fetch(`${BASE}/api/rancangan/${design1Id}/ekspor`, {
      headers: { Authorization: `Bearer ${tokWo}` },
    });
    const admEnt = await getUserEntitlements(adm.id);

    record(
      'Entitlements',
      'Premium WO menerima unlimited proyek (p3=201), PDF (200), seluruh entitlement Premium & billing_cycle=monthly; Admin unrestricted',
      subRowPrem?.billing_cycle === 'monthly' &&
        premEnt.plan === 'premium' &&
        premEnt.entitlements.active_project_limit === null &&
        premEnt.entitlements.premium_ai_enabled === true &&
        p3Prem.status === 201 &&
        rPdfPrem.status === 200 &&
        admEnt.plan === 'admin' &&
        admEnt.entitlements.active_project_limit === null,
      `cycle=${subRowPrem?.billing_cycle}, p3=${p3Prem.status}, pdf=${rPdfPrem.status}, adm=${admEnt.plan}`
    );

    // Expire Premium -> existing 3 projects preserved, 4th blocked (403)
    await subRowPrem.update({ expires_at: new Date(Date.now() - 60_000) });
    const rListAfterExp = await fetch(`${BASE}/api/proyek`, { headers: { Authorization: `Bearer ${tokWo}` } }).then((r) => r.json());
    const p4Blocked = await mkProj(4);
    record(
      'Entitlements',
      'Saat Premium kedaluwarsa, 3 proyek lama tetap utuh & proyek ke-4 ditolak (403)',
      Array.isArray(rListAfterExp.data) && rListAfterExp.data.length === 3 && p4Blocked.status === 403,
      `existingProjects=${rListAfterExp.data?.length}, p4=${p4Blocked.status}`
    );

    // =========================================================================
    // 5. INTEGRATION: SUBSCRIPTION SIMULATION ROUTE SECURITY
    // =========================================================================
    // Default (ENABLE_SUBSCRIPTION_SIMULATION unset) -> 403 SIMULATION_DISABLED
    const rSimDef = await fetch(`${BASE}/api/subscription/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
      body: JSON.stringify({ billing_cycle: 'monthly', enable_simulation: true }),
    });
    const simDefBody = await rSimDef.json();

    // Production with ENABLE_SUBSCRIPTION_SIMULATION=true -> STILL 403!
    const origNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_SUBSCRIPTION_SIMULATION = 'true';
    const rSimProd = await fetch(`${BASE}/api/subscription/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
      body: JSON.stringify({ billing_cycle: 'monthly' }),
    });
    const simProdAllowed = isSubscriptionSimulationEnabled({ NODE_ENV: 'production', ENABLE_SUBSCRIPTION_SIMULATION: 'true' });

    // Development with explicit ENABLE_SUBSCRIPTION_SIMULATION=true -> 200
    process.env.NODE_ENV = 'development';
    process.env.ENABLE_SUBSCRIPTION_SIMULATION = 'true';
    const rSimDev = await fetch(`${BASE}/api/subscription/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokWo}` },
      body: JSON.stringify({ billing_cycle: 'yearly' }),
    });
    const simDevBody = await rSimDev.json();

    // Restore env
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    delete process.env.ENABLE_SUBSCRIPTION_SIMULATION;

    record(
      'SimulationSecurity',
      'Simulasi mati secara default (403), selalu ditolak di production (403), hanya aktif jika dev + ENABLE_SUBSCRIPTION_SIMULATION=true (200)',
      rSimDef.status === 403 &&
        simDefBody.code === 'SIMULATION_DISABLED' &&
        rSimProd.status === 403 &&
        simProdAllowed === false &&
        rSimDev.status === 200 &&
        simDevBody.billing_cycle === 'yearly',
      `default=${rSimDef.status}, prod=${rSimProd.status}, dev=${rSimDev.status}/${simDevBody.billing_cycle}`
    );
  } finally {
    await cleanup();
  }
}

server = app.listen(TEST_PORT, async () => {
  try {
    await runTests();
  } catch (err) {
    console.error('Fatal error:', err);
    process.exitCode = 1;
  } finally {
    server.close();
    await sequelize.close();
    const failed = results.filter((r) => !r.pass);
    console.log(`\nStage 11B Subscription Architecture Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) process.exit(1);
  }
});
