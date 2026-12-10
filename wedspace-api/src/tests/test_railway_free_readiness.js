/**
 * Railway Free Deployment Readiness Unit Tests (100% DB-free):
 * - Midtrans Sandbox opt-in in NODE_ENV=production + fail-closed allowlist
 * - Pluggable Storage Adapter (local default + S3/Railway Bucket + path traversal guard)
 * - On-Demand AI Worker Controller (zero idle polling + concurrency + queue drain)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const midtrans = require('../config/midtrans');
const storage = require('../services/storageService');
const { createOnDemandWorkerController } = require('../services/onDemandWorkerController');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`[FAIL] ${name}: ${err.message}`);
  }
}

const VALID_SANDBOX_PROD_ENV = {
  NODE_ENV: 'production',
  MIDTRANS_ENVIRONMENT: 'sandbox',
  MIDTRANS_ALLOW_SANDBOX_IN_PRODUCTION: 'true',
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-TestKey123',
  MIDTRANS_CLIENT_KEY: 'SB-Mid-client-TestKey123',
  MIDTRANS_SIGNATURE_SECRET_KEY: 'sig-secret-test-123',
  MIDTRANS_MERCHANT_ID: 'G123456789',
  MIDTRANS_ENABLED_PAYMENTS: 'other_qris,bca_va',
  MIDTRANS_SANDBOX_ALLOWED_EMAILS: 'wo-demo@wedspace.test, QA-Tester@WedSpace.Test',
};

async function main() {
  await test('Midtrans: default NODE_ENV=production rejects Sandbox (fail-closed without opt-in)', () => {
    const env = { ...VALID_SANDBOX_PROD_ENV, MIDTRANS_ALLOW_SANDBOX_IN_PRODUCTION: '' };
    const cfg = midtrans.inspectMidtransConfig(env);
    assert.equal(cfg.ready, false);
    assert.equal(cfg.errorCode, 'MIDTRANS_SANDBOX_FORBIDDEN_IN_PRODUCTION');
    assert.throws(() => midtrans.assertMidtransStartupSafety(env), /MIDTRANS_ENVIRONMENT=sandbox dilarang/);
  });

  await test('Midtrans: explicit opt-in allows official Sandbox in NODE_ENV=production', () => {
    const cfg = midtrans.inspectMidtransConfig(VALID_SANDBOX_PROD_ENV);
    assert.equal(cfg.ready, true);
    assert.equal(cfg.environment, 'sandbox');
    assert.equal(cfg.snapBaseUrl, midtrans.ALLOWED_SANDBOX_BASE_URL);
    assert.equal(cfg.coreApiBaseUrl, midtrans.ALLOWED_SANDBOX_CORE_API_BASE_URL);
    const startup = midtrans.assertMidtransStartupSafety(VALID_SANDBOX_PROD_ENV);
    assert.equal(startup.ok, true);
    assert.equal(startup.mode, 'production-sandbox-opt-in');
  });

  await test('Midtrans: rejects Production non-SB- keys when Sandbox opt-in active', () => {
    const env = { ...VALID_SANDBOX_PROD_ENV, MIDTRANS_SERVER_KEY: 'Mid-server-RealProdKey' };
    const cfg = midtrans.inspectMidtransConfig(env);
    assert.equal(cfg.ready, false);
    assert.equal(cfg.errorCode, 'MIDTRANS_PRODUCTION_KEY_FORBIDDEN_IN_SANDBOX');
  });

  await test('Midtrans: rejects missing MIDTRANS_MERCHANT_ID when Sandbox opt-in active', () => {
    const env = { ...VALID_SANDBOX_PROD_ENV, MIDTRANS_MERCHANT_ID: '' };
    const cfg = midtrans.inspectMidtransConfig(env);
    assert.equal(cfg.ready, false);
    assert.equal(cfg.errorCode, 'MIDTRANS_MERCHANT_ID_REQUIRED');
  });

  await test('Midtrans: CSP emits official Sandbox origins only (never mixes Production)', () => {
    const csp = midtrans.buildMidtransCspOrigins(VALID_SANDBOX_PROD_ENV);
    assert.equal(csp.environment, 'sandbox');
    assert.equal(csp.scriptSrc, midtrans.ALLOWED_SANDBOX_BASE_URL);
    assert.ok(!csp.connectSrc.includes(midtrans.ALLOWED_PRODUCTION_CORE_API_BASE_URL));
  });

  await test('Midtrans Allowlist: fail-closed when MIDTRANS_SANDBOX_ALLOWED_EMAILS is empty', () => {
    const env = { ...VALID_SANDBOX_PROD_ENV, MIDTRANS_SANDBOX_ALLOWED_EMAILS: '' };
    const res = midtrans.isSandboxPaymentAllowedForEmail('wo-demo@wedspace.test', env);
    assert.equal(res.allowed, false);
    assert.equal(res.restricted, true);
  });

  await test('Midtrans Allowlist: allows designated test email and blocks public WO', () => {
    assert.equal(midtrans.isSandboxPaymentAllowedForEmail('WO-DEMO@wedspace.test', VALID_SANDBOX_PROD_ENV).allowed, true);
    assert.equal(midtrans.isSandboxPaymentAllowedForEmail('random-public@gmail.com', VALID_SANDBOX_PROD_ENV).allowed, false);
    const pubCfg = midtrans.getPublicPaymentConfig(VALID_SANDBOX_PROD_ENV, 'random-public@gmail.com');
    assert.equal(pubCfg.is_sandbox, true);
    assert.equal(pubCfg.sandbox_mode_label, 'MODE SIMULASI SANDBOX');
    assert.equal(pubCfg.sandbox_allowed_for_user, false);
  });

  await test('Storage Adapter: local driver default put/exists/get/delete works and blocks path traversal', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wedspace-storage-test-'));
    try {
      const adapter = storage.createStorageAdapter({ envSource: {}, localRoot: tmpDir });
      assert.equal(adapter.driver, 'local');
      await adapter.putObject('gambar/test.png', Buffer.from('PNGDATA'));
      assert.equal(await adapter.exists('gambar/test.png'), true);
      assert.equal((await adapter.getObjectBuffer('gambar/test.png')).toString(), 'PNGDATA');
      await adapter.deleteObject('gambar/test.png');
      assert.equal(await adapter.exists('gambar/test.png'), false);
      await assert.rejects(() => adapter.putObject('../escape.txt', Buffer.from('x')), /path traversal/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('Storage Adapter: s3 driver fails closed when bucket missing & works with mock Railway Bucket', async () => {
    assert.throws(() => storage.createStorageAdapter({ envSource: { STORAGE_DRIVER: 's3' } }), /S3_BUCKET/);
    const store = new Map();
    const mockS3 = {
      async put({ Bucket, Key, Body }) { store.set(`${Bucket}/${Key}`, Buffer.from(Body)); },
      async get({ Bucket, Key }) { return store.get(`${Bucket}/${Key}`) || null; },
      async head({ Bucket, Key }) { return store.has(`${Bucket}/${Key}`); },
      async del({ Bucket, Key }) { store.delete(`${Bucket}/${Key}`); },
    };
    const adapter = storage.createStorageAdapter({
      envSource: { STORAGE_DRIVER: 's3', S3_BUCKET: 'wedspace-uploads' },
      s3Client: mockS3,
    });
    assert.equal(adapter.driver, 's3');
    await adapter.putObject('model/arch.glb', Buffer.from('glTF_MOCK'));
    assert.equal(await adapter.exists('model/arch.glb'), true);
    assert.equal((await adapter.getObjectBuffer('model/arch.glb')).toString(), 'glTF_MOCK');
    await adapter.deleteObject('model/arch.glb');
    assert.equal(await adapter.exists('model/arch.glb'), false);
  });

  await test('On-Demand Worker: zero idle polling, drains burst queue within maxConcurrency', async () => {
    const queue = ['job-1', 'job-2', 'job-3', 'job-4', 'job-5'];
    const processed = [];
    let currentRunning = 0;
    let peakConcurrency = 0;
    let recoverCalls = 0;

    const ctrl = createOnDemandWorkerController({
      maxConcurrency: 2,
      recoverStale: async () => { recoverCalls += 1; return 0; },
      claimAndProcessOne: async () => {
        const next = queue.shift();
        if (!next) return false;
        currentRunning += 1;
        peakConcurrency = Math.max(peakConcurrency, currentRunning);
        await new Promise((r) => setTimeout(r, 15));
        processed.push(next);
        currentRunning -= 1;
        return true;
      },
    });

    await ctrl.startup();
    ctrl.trigger();
    ctrl.trigger();
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(recoverCalls, 1);
    assert.equal(processed.length, 5);
    assert.ok(peakConcurrency <= 2);
    assert.equal(ctrl.getStats().isIdle, true);
    ctrl.stop();
  });

  console.log(`\nRAILWAY FREE READINESS TESTS: ${passed}/${passed + failed} PASSED`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
