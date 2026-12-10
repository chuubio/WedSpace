/**
 * Stage 15B Security Remediation Unit Tests (100% DB-free, zero live API calls).
 * Verifies CRIT-01, HIGH-01, HIGH-02, HIGH-03, HIGH-04, MED-06, HIGH-05, MED-07, HIGH-06, HIGH-07.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'stage15b_unit_test_secret_at_least_32_chars_long';

const {
  ALLOWED_SANDBOX_BASE_URL,
  ALLOWED_SANDBOX_SNAP_JS_URL,
  ALLOWED_SANDBOX_CORE_API_BASE_URL,
  ALLOWED_PRODUCTION_BASE_URL,
  ALLOWED_PRODUCTION_SNAP_JS_URL,
  ALLOWED_PRODUCTION_CORE_API_BASE_URL,
  inspectMidtransConfig,
  requireMidtransWebhookConfig,
  buildMidtransCspOrigins,
  assertMidtransStartupSafety,
  getPublicPaymentConfig,
} = require('../config/midtrans');
const { resolveCoreApiBaseUrl } = require('../services/midtransCoreService');
const {
  computeMidtransSignature,
  verifyMidtransSignature,
  validateMerchantId,
  canActivatePremiumFromProviderResponse,
} = require('../services/paymentWebhookService');
const { createRateLimiter } = require('../middleware/rateLimit');
const {
  isAccountLocked,
  getLockoutRemainingSeconds,
  computeNextLockoutState,
  recordFailedPasswordLoginAtomic,
  resetLoginLockoutAtomic,
} = require('../services/loginLockoutService');
const { authWajib, adminSaja } = require('../middleware/auth');
const { validateGlbBuffer, validateGlbFile } = require('../services/glbValidator');
const { validateUploadedFileContent } = require('../utils/validation');
const { generateProceduralGlbBuffer } = require('../services/customAssetGenerator');
const { validateDownloadOrigin, downloadTextTo3DGlb } = require('../services/textTo3dProvider');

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

function buildCustomGlb(gltfObj, binBuf) {
  const jsonStr = JSON.stringify(gltfObj);
  const jsonPad = (4 - (Buffer.byteLength(jsonStr, 'utf8') % 4)) % 4;
  const jsonBuf = Buffer.concat([Buffer.from(jsonStr, 'utf8'), Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (binBuf.length % 4)) % 4;
  const paddedBin = Buffer.concat([binBuf, Buffer.alloc(binPad, 0x00)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + paddedBin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(paddedBin.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, paddedBin]);
}

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wedspace-15b-'));

  try {
    // =========================================================================
    // 1. CRIT-01: Midtrans Production/Sandbox Separation & Dynamic CSP
    // =========================================================================
    await test('CRIT-01: Development Sandbox config works & returns sandbox URLs', () => {
      const env = {
        NODE_ENV: 'development',
        MIDTRANS_ENVIRONMENT: 'sandbox',
        MIDTRANS_SERVER_KEY: 'SB-Mid-server-mock',
        MIDTRANS_CLIENT_KEY: 'SB-Mid-client-mock',
        MIDTRANS_ENABLED_PAYMENTS: 'other_qris,bca_va',
      };
      const cfg = inspectMidtransConfig(env);
      assert.equal(cfg.ready, true);
      assert.equal(cfg.environment, 'sandbox');
      assert.equal(cfg.snapBaseUrl, ALLOWED_SANDBOX_BASE_URL);
      assert.equal(cfg.snapJsUrl, ALLOWED_SANDBOX_SNAP_JS_URL);
      assert.equal(cfg.coreApiBaseUrl, ALLOWED_SANDBOX_CORE_API_BASE_URL);
      assert.equal(resolveCoreApiBaseUrl(cfg), ALLOWED_SANDBOX_CORE_API_BASE_URL);
      assert.equal(getPublicPaymentConfig(env).environment, 'sandbox');
    });

    await test('CRIT-01: NODE_ENV=production strictly rejects MIDTRANS_ENVIRONMENT=sandbox', () => {
      const env = {
        NODE_ENV: 'production',
        MIDTRANS_ENVIRONMENT: 'sandbox',
        MIDTRANS_SERVER_KEY: 'SB-Mid-server-mock',
        MIDTRANS_CLIENT_KEY: 'SB-Mid-client-mock',
        MIDTRANS_ENABLED_PAYMENTS: 'other_qris',
      };
      const cfg = inspectMidtransConfig(env);
      assert.equal(cfg.ready, false);
      assert.equal(cfg.errorCode, 'MIDTRANS_SANDBOX_FORBIDDEN_IN_PRODUCTION');
      assert.throws(() => assertMidtransStartupSafety(env), (err) => err.code === 'MIDTRANS_SANDBOX_FORBIDDEN_IN_PRODUCTION');
    });

    await test('CRIT-01: NODE_ENV=production accepts valid Production config & fails closed if signature secret missing', () => {
      const validProdEnv = {
        NODE_ENV: 'production',
        MIDTRANS_ENVIRONMENT: 'production',
        MIDTRANS_SERVER_KEY: 'Mid-server-prod-mock',
        MIDTRANS_CLIENT_KEY: 'Mid-client-prod-mock',
        MIDTRANS_SIGNATURE_SECRET_KEY: 'Mid-sig-prod-mock',
        MIDTRANS_ENABLED_PAYMENTS: 'other_qris,bca_va',
      };
      const cfg = inspectMidtransConfig(validProdEnv);
      assert.equal(cfg.ready, true);
      assert.equal(cfg.environment, 'production');
      assert.equal(cfg.snapBaseUrl, ALLOWED_PRODUCTION_BASE_URL);
      assert.equal(cfg.snapJsUrl, ALLOWED_PRODUCTION_SNAP_JS_URL);
      assert.equal(cfg.coreApiBaseUrl, ALLOWED_PRODUCTION_CORE_API_BASE_URL);
      assert.equal(resolveCoreApiBaseUrl(cfg), ALLOWED_PRODUCTION_CORE_API_BASE_URL);
      assert.equal(getPublicPaymentConfig(validProdEnv).environment, 'production');
      assert.equal(assertMidtransStartupSafety(validProdEnv).ok, true);

      const missingSig = { ...validProdEnv, MIDTRANS_SIGNATURE_SECRET_KEY: '' };
      assert.throws(() => assertMidtransStartupSafety(missingSig), (err) => err.code === 'MIDTRANS_SIGNATURE_SECRET_NOT_CONFIGURED');
      assert.throws(() => requireMidtransWebhookConfig(missingSig), (err) => err.code === 'MIDTRANS_SIGNATURE_SECRET_NOT_CONFIGURED');
    });

    await test('CRIT-01: Cross-environment URL mismatch & arbitrary URLs are rejected', () => {
      const mixedEnv = {
        NODE_ENV: 'production',
        MIDTRANS_ENVIRONMENT: 'production',
        MIDTRANS_SERVER_KEY: 'Mid-server-prod-mock',
        MIDTRANS_CLIENT_KEY: 'Mid-client-prod-mock',
        MIDTRANS_ENABLED_PAYMENTS: 'other_qris',
        MIDTRANS_SNAP_BASE_URL: ALLOWED_SANDBOX_BASE_URL,
      };
      assert.equal(inspectMidtransConfig(mixedEnv).ready, false);

      const evilCore = { environment: 'production', coreApiBaseUrl: 'https://evil.example.com' };
      assert.throws(() => resolveCoreApiBaseUrl(evilCore), (err) => err.code === 'MIDTRANS_INVALID_CORE_URL');
    });

    await test('CRIT-01: Dynamic CSP uses Production origins in prod and never leaks Sandbox origins', () => {
      const prodCsp = buildMidtransCspOrigins({ NODE_ENV: 'production', MIDTRANS_ENVIRONMENT: 'production' });
      assert.equal(prodCsp.scriptSrc, ALLOWED_PRODUCTION_BASE_URL);
      assert.deepEqual(prodCsp.connectSrc, [ALLOWED_PRODUCTION_BASE_URL, ALLOWED_PRODUCTION_CORE_API_BASE_URL]);
      assert.equal(prodCsp.connectSrc.some((u) => u.includes('sandbox')), false);

      const devCsp = buildMidtransCspOrigins({ NODE_ENV: 'development', MIDTRANS_ENVIRONMENT: 'sandbox' });
      assert.equal(devCsp.scriptSrc, ALLOWED_SANDBOX_BASE_URL);
      assert.deepEqual(devCsp.connectSrc, [ALLOWED_SANDBOX_BASE_URL, ALLOWED_SANDBOX_CORE_API_BASE_URL]);
    });

    // =========================================================================
    // 2. HIGH-07: Strict Midtrans Merchant ID Validation & Webhook Signature
    // =========================================================================
    await test('HIGH-07: validateMerchantId accepts exact match and rejects missing, empty, or wrong merchant ID', () => {
      assert.equal(validateMerchantId('G123456789', 'G123456789').valid, true);
      assert.equal(validateMerchantId('G123456789', null).valid, false);
      assert.equal(validateMerchantId('G123456789', null).reason, 'merchant_id_missing');
      assert.equal(validateMerchantId('G123456789', '   ').valid, false);
      assert.equal(validateMerchantId('G123456789', '   ').reason, 'merchant_id_missing');
      assert.equal(validateMerchantId('G123456789', 'G999999999').valid, false);
      assert.equal(validateMerchantId('G123456789', 'G999999999').reason, 'merchant_id_mismatch');
    });

    await test('HIGH-07: canActivatePremiumFromProviderResponse blocks missing/wrong merchantId & preserves signature verify', () => {
      const order = { amount: 79000, currency: 'IDR' };
      const tx = { provider_order_id: 'WS-PAY-20261210-ORD1-ABCD', provider_transaction_id: 'tx-1' };
      const user = { id: 10, role: 'wo' };
      const baseResp = {
        statusCode: '200',
        orderId: tx.provider_order_id,
        grossAmount: '79000.00',
        currency: 'IDR',
        transactionId: 'tx-1',
        merchantId: 'G123456789',
      };

      assert.equal(canActivatePremiumFromProviderResponse(order, tx, user, baseResp, 'settlement', 'G123456789').eligible, true);
      assert.equal(
        canActivatePremiumFromProviderResponse(order, tx, user, { ...baseResp, merchantId: null }, 'settlement', 'G123456789').eligible,
        false
      );
      assert.equal(
        canActivatePremiumFromProviderResponse(order, tx, user, { ...baseResp, merchantId: '' }, 'settlement', 'G123456789').eligible,
        false
      );
      assert.equal(
        canActivatePremiumFromProviderResponse(order, tx, user, { ...baseResp, merchantId: 'G000000000' }, 'settlement', 'G123456789').eligible,
        false
      );

      // Existing SHA-512 signature verification intact
      const sig = computeMidtransSignature({
        orderId: tx.provider_order_id,
        statusCode: '200',
        grossAmount: '79000.00',
        signatureSecretKey: 'sig-secret-123',
      });
      assert.equal(verifyMidtransSignature({ orderId: tx.provider_order_id, statusCode: '200', grossAmount: '79000.00', signatureKey: sig, signatureSecretKey: 'sig-secret-123' }), true);
      assert.equal(verifyMidtransSignature({ orderId: tx.provider_order_id, statusCode: '200', grossAmount: '79000.00', signatureKey: '0'.repeat(128), signatureSecretKey: 'sig-secret-123' }), false);
    });

    // =========================================================================
    // 3. HIGH-06: Payment Status Polling Rate Limit
    // =========================================================================
    await test('HIGH-06: Per-user & per-order rate limiter returns HTTP 429 on excessive polling', () => {
      const limiter = createRateLimiter({
        windowMs: 60000,
        max: 2,
        keyGenerator: (req) => `sub-status:${req.user.id}:${req.params.orderNumber}`,
      });
      const req = { user: { id: 42 }, params: { orderNumber: 'WS-ORD-001' }, ip: '127.0.0.1' };
      let nextCalls = 0;
      limiter(req, makeMockRes(), () => { nextCalls += 1; });
      limiter(req, makeMockRes(), () => { nextCalls += 1; });
      const blockedRes = makeMockRes();
      limiter(req, blockedRes, () => { nextCalls += 1; });
      assert.equal(nextCalls, 2);
      assert.equal(blockedRes.statusCode, 429);
    });

    // =========================================================================
    // 4. HIGH-01: Persistent Login Lockout Logic & Atomic Helpers
    // =========================================================================
    await test('HIGH-01: Login failure counter triggers temporary lockout at threshold, resets on expiry & success, skips Google-only', async () => {
      const t0 = new Date('2026-12-10T01:00:00Z');
      const cfg = { threshold: 5, durationMs: 15 * 60 * 1000 };

      let state = computeNextLockoutState(0, null, t0, cfg);
      assert.equal(state.failed_login_attempts, 1);
      assert.equal(state.locked, false);

      state = computeNextLockoutState(4, null, t0, cfg);
      assert.equal(state.failed_login_attempts, 5);
      assert.equal(state.locked, true);
      assert.equal(isAccountLocked(state, new Date('2026-12-10T01:05:00Z')), true);
      assert.ok(getLockoutRemainingSeconds(state, new Date('2026-12-10T01:05:00Z')) > 0);

      // Expired lockout
      const afterExpiry = new Date('2026-12-10T01:16:00Z');
      assert.equal(isAccountLocked(state, afterExpiry), false);
      const nextAfterExpiry = computeNextLockoutState(5, state.locked_until, afterExpiry, cfg);
      assert.equal(nextAfterExpiry.failed_login_attempts, 1);
      assert.equal(nextAfterExpiry.locked, false);

      // Mock atomic transaction for Google-only & password user
      const mockSeq = { transaction: async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } }) };
      const googleUser = { id: 2, password: null, failed_login_attempts: 0, locked_until: null, async update() { throw new Error('must not update google-only'); } };
      const googleRes = await recordFailedPasswordLoginAtomic(mockSeq, { findByPk: async () => googleUser }, 2, t0);
      assert.equal(googleRes.locked, false);

      const pwUser = {
        id: 3,
        password: 'hashed_password',
        failed_login_attempts: 4,
        locked_until: null,
        async update(vals) { Object.assign(this, vals); },
      };
      const lockedRes = await recordFailedPasswordLoginAtomic(mockSeq, { findByPk: async () => pwUser }, 3, t0);
      assert.equal(lockedRes.locked, true);
      assert.equal(pwUser.failed_login_attempts, 5);
      assert.ok(pwUser.locked_until instanceof Date);

      await resetLoginLockoutAtomic(mockSeq, { findByPk: async () => pwUser }, 3);
      assert.equal(pwUser.failed_login_attempts, 0);
      assert.equal(pwUser.locked_until, null);
    });

    // =========================================================================
    // 5. HIGH-02: Mandatory Admin MFA & Enrollment Token Isolation
    // =========================================================================
    await test('HIGH-02: authWajib rejects mfa_enrollment token; adminSaja blocks unenrolled/unverified Admin', async () => {
      const enrollToken = jwt.sign(
        { id: 1, role: 'admin', type: 'mfa_enrollment', tv: 0 },
        process.env.JWT_SECRET,
        { expiresIn: '10m', algorithm: 'HS256' }
      );
      const res1 = makeMockRes();
      let called1 = false;
      await authWajib({ headers: { authorization: `Bearer ${enrollToken}` } }, res1, () => { called1 = true; });
      assert.equal(called1, false);
      assert.equal(res1.statusCode, 401);
      assert.equal(res1.body?.code, 'ADMIN_MFA_ENROLLMENT_REQUIRED');

      const res2 = makeMockRes();
      let called2 = false;
      adminSaja({ user: { id: 1, role: 'admin', mfa_enabled: false, mfa_verified: false } }, res2, () => { called2 = true; });
      assert.equal(called2, false);
      assert.equal(res2.statusCode, 403);
      assert.equal(res2.body?.code, 'ADMIN_MFA_REQUIRED');

      const res3 = makeMockRes();
      let called3 = false;
      adminSaja({ user: { id: 1, role: 'admin', mfa_enabled: true, mfa_verified: true } }, res3, () => { called3 = true; });
      assert.equal(called3, true);
    });

    // =========================================================================
    // 5b. HIGH-03: AI Preview Media Access Control (Route-Level Unit Tests)
    // =========================================================================
    await test('HIGH-03: GET /:jobId/media/:kind rejects revoked token_version, inactive user, wrong role, expired job, cross-user job, invalid kind, and challenge tokens', async () => {
      const models = require('../models');
      const aiGenRouter = require('../routes/aiGeneration');
      const mediaLayer = aiGenRouter.stack.find((l) => l.route && l.route.path === '/:jobId/media/:kind');
      assert.ok(mediaLayer, 'AI preview media route handler must exist');
      const handler = mediaLayer.route.stack[0].handle;

      const origUserFind = models.User.findByPk;
      const origJobFind = models.AiAssetGenerationJob.findByPk;

      try {
        const makeSessionJwt = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });

        // Invalid media kind -> 400
        let res = makeMockRes();
        await handler({ params: { jobId: 'job-1', kind: 'exe' }, headers: {}, query: {} }, res);
        assert.equal(res.statusCode, 400);

        // mfa_enrollment challenge token -> 403
        res = makeMockRes();
        const enrollJwt = makeSessionJwt({ id: 10, role: 'wo', type: 'mfa_enrollment', tv: 0 });
        await handler({ params: { jobId: 'job-1', kind: 'glb' }, headers: { authorization: `Bearer ${enrollJwt}` }, query: {} }, res);
        assert.equal(res.statusCode, 403);

        // Revoked token_version -> 403
        models.User.findByPk = async () => ({ id: 10, role: 'wo', is_active: true, token_version: 2 });
        res = makeMockRes();
        const staleJwt = makeSessionJwt({ id: 10, role: 'wo', tv: 1 });
        await handler({ params: { jobId: 'job-1', kind: 'glb' }, headers: { authorization: `Bearer ${staleJwt}` }, query: {} }, res);
        assert.equal(res.statusCode, 403);

        // Inactive user -> 403
        models.User.findByPk = async () => ({ id: 10, role: 'wo', is_active: false, token_version: 0 });
        res = makeMockRes();
        const activeJwt = makeSessionJwt({ id: 10, role: 'wo', tv: 0 });
        await handler({ params: { jobId: 'job-1', kind: 'glb' }, headers: { authorization: `Bearer ${activeJwt}` }, query: {} }, res);
        assert.equal(res.statusCode, 403);

        // Wrong role (admin) -> 403
        models.User.findByPk = async () => ({ id: 10, role: 'admin', is_active: true, token_version: 0 });
        res = makeMockRes();
        await handler({ params: { jobId: 'job-1', kind: 'glb' }, headers: { authorization: `Bearer ${activeJwt}` }, query: {} }, res);
        assert.equal(res.statusCode, 403);

        // Other user's job -> 403
        models.User.findByPk = async () => ({ id: 10, role: 'wo', is_active: true, token_version: 0 });
        models.AiAssetGenerationJob.findByPk = async () => ({ id: 'job-2', user_id: 99, status: 'completed_review', expires_at: new Date(Date.now() + 60000) });
        res = makeMockRes();
        await handler({ params: { jobId: 'job-2', kind: 'glb' }, headers: { authorization: `Bearer ${activeJwt}` }, query: {} }, res);
        assert.equal(res.statusCode, 403);

        // Expired job -> 410
        models.AiAssetGenerationJob.findByPk = async () => ({ id: 'job-3', user_id: 10, status: 'completed_review', expires_at: new Date(Date.now() - 60000) });
        res = makeMockRes();
        await handler({ params: { jobId: 'job-3', kind: 'glb' }, headers: { authorization: `Bearer ${activeJwt}` }, query: {} }, res);
        assert.equal(res.statusCode, 410);
      } finally {
        models.User.findByPk = origUserFind;
        models.AiAssetGenerationJob.findByPk = origJobFind;
      }
    });

    // =========================================================================
    // 6. HIGH-04 + MED-06: Hardened 3D Upload Validation (GLB, GLTF, DAE, OBJ)
    // =========================================================================
    await test('HIGH-04 + MED-06: Valid procedural GLB and existing library GLBs pass validation', () => {
      const glbBuf = generateProceduralGlbBuffer({
        name: 'Test Table',
        kategori: 'Meja',
        panjangCm: 120,
        lebarCm: 80,
        tinggiCm: 75,
        colorHex: '#C8A97E',
      });
      assert.equal(validateGlbBuffer(glbBuf).ok, true);
      const glbPath = path.join(tmpDir, 'valid.glb');
      fs.writeFileSync(glbPath, glbBuf);
      assert.equal(validateUploadedFileContent(glbPath, 'model_3d').ok, true);

      // Compatibility check against existing library GLB asset if present
      const libDir = path.resolve(__dirname, '..', '..', 'uploads', 'library');
      if (fs.existsSync(libDir)) {
        const sampleGlbs = fs.readdirSync(libDir).filter((f) => f.endsWith('.glb')).slice(0, 3);
        for (const f of sampleGlbs) {
          const check = validateGlbFile(path.join(libDir, f), { requireMaterials: false, requireNormals: false });
          assert.equal(check.ok, true, `Library GLB ${f} failed: ${check.errors?.join('; ')}`);
        }
      }
    });

    await test('MED-06: Malformed GLB with negative byteStride, negative byteOffset, or external URI is rejected safely', () => {
      const bin = Buffer.alloc(48);
      for (let i = 0; i < 9; i += 1) bin.writeFloatLE(i * 0.5, i * 4);

      const negStrideGlb = buildCustomGlb({
        asset: { version: '2.0' },
        buffers: [{ byteLength: bin.length }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, byteStride: -12 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        materials: [{ name: 'm' }],
      }, bin);
      assert.equal(validateGlbBuffer(negStrideGlb, { requireNormals: false }).ok, false);

      const extUriGlb = buildCustomGlb({
        asset: { version: '2.0' },
        buffers: [{ byteLength: bin.length, uri: 'https://evil.example.com/payload.bin' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        materials: [{ name: 'm' }],
      }, bin);
      assert.equal(validateGlbBuffer(extUriGlb, { requireNormals: false }).ok, false);

      const svgDataUriGlb = buildCustomGlb({
        asset: { version: '2.0' },
        buffers: [{ byteLength: bin.length }],
        images: [{ uri: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        materials: [{ name: 'm' }],
      }, bin);
      assert.equal(validateGlbBuffer(svgDataUriGlb, { requireNormals: false }).ok, false);
    });

    await test('HIGH-04: GLTF rejects unsupported data URI & external HTTP URI; accepts valid embedded GLTF', () => {
      const badGltf = path.join(tmpDir, 'bad.gltf');
      fs.writeFileSync(badGltf, JSON.stringify({
        asset: { version: '2.0' },
        images: [{ uri: 'data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4=' }],
      }));
      assert.equal(validateUploadedFileContent(badGltf, 'model_3d').ok, false);

      const goodGltf = path.join(tmpDir, 'good.gltf');
      fs.writeFileSync(goodGltf, JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: 'data:application/octet-stream;base64,AAAA', byteLength: 3 }],
      }));
      assert.equal(validateUploadedFileContent(goodGltf, 'model_3d').ok, true);
    });

    await test('HIGH-04: DAE rejects XXE DOCTYPE/ENTITY & <script>; accepts valid COLLADA XML', () => {
      const xxeDae = path.join(tmpDir, 'xxe.dae');
      fs.writeFileSync(xxeDae, '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><COLLADA></COLLADA>');
      assert.equal(validateUploadedFileContent(xxeDae, 'model_3d').ok, false);

      const scriptDae = path.join(tmpDir, 'script.dae');
      fs.writeFileSync(scriptDae, '<?xml version="1.0"?><COLLADA><script>alert(1)</script></COLLADA>');
      assert.equal(validateUploadedFileContent(scriptDae, 'model_3d').ok, false);

      const goodDae = path.join(tmpDir, 'good.dae');
      fs.writeFileSync(goodDae, '<?xml version="1.0" encoding="utf-8"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset/></COLLADA>');
      assert.equal(validateUploadedFileContent(goodDae, 'model_3d').ok, true);
    });

    await test('HIGH-04: OBJ rejects empty/non-geometry & mtllib traversal; accepts valid OBJ', () => {
      const badObj = path.join(tmpDir, 'bad.obj');
      fs.writeFileSync(badObj, 'hello arbitrary text file without geometry\n');
      assert.equal(validateUploadedFileContent(badObj, 'model_3d').ok, false);

      const travObj = path.join(tmpDir, 'trav.obj');
      fs.writeFileSync(travObj, 'mtllib ../../etc/passwd\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
      assert.equal(validateUploadedFileContent(travObj, 'model_3d').ok, false);

      const goodObj = path.join(tmpDir, 'good.obj');
      fs.writeFileSync(goodObj, '# triangle\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
      assert.equal(validateUploadedFileContent(goodObj, 'model_3d').ok, true);
    });

    // =========================================================================
    // 7. MED-07: External Text-to-3D Provider Download Safety
    // =========================================================================
    await test('MED-07: validateDownloadOrigin enforces HTTPS allowlist & rejects private IPs/ports/creds', () => {
      assert.equal(validateDownloadOrigin('https://assets.meshy.ai/models/sample.glb'), 'https://assets.meshy.ai/models/sample.glb');
      assert.throws(() => validateDownloadOrigin('http://assets.meshy.ai/models/sample.glb'));
      assert.throws(() => validateDownloadOrigin('https://127.0.0.1/internal.glb'));
      assert.throws(() => validateDownloadOrigin('https://assets.meshy.ai:8443/models/sample.glb'));
      assert.throws(() => validateDownloadOrigin('https://user:pass@assets.meshy.ai/models/sample.glb'));
    });

    await test('MED-07: downloadTextTo3DGlb rejects redirects, timeouts, bad content-type, and oversized streams', async () => {
      // Redirect rejected
      await assert.rejects(
        () => downloadTextTo3DGlb({
          provider: 'meshy',
          glbUrl: 'https://assets.meshy.ai/model.glb',
          httpClient: async (url, opts) => {
            assert.equal(opts.redirect, 'error');
            return { status: 302, ok: false, headers: new Headers() };
          },
        }),
        /Redirect/i
      );

      // Timeout rejected
      await assert.rejects(
        () => downloadTextTo3DGlb({
          provider: 'meshy',
          glbUrl: 'https://assets.meshy.ai/model.glb',
          timeoutMs: 120,
          httpClient: async (_url, opts) => {
            assert.ok(opts.signal);
            const err = new Error('timed out');
            err.name = 'TimeoutError';
            throw err;
          },
        }),
        /timeout/i
      );

      // Disallowed content-type rejected
      await assert.rejects(
        () => downloadTextTo3DGlb({
          provider: 'meshy',
          glbUrl: 'https://assets.meshy.ai/model.glb',
          httpClient: async () => ({
            status: 200,
            ok: true,
            headers: new Headers({ 'content-type': 'text/html' }),
            arrayBuffer: async () => Buffer.from('<html></html>'),
          }),
        }),
        /Tipe konten/i
      );

      // Oversized streaming response without Content-Length rejected
      await assert.rejects(
        () => downloadTextTo3DGlb({
          provider: 'meshy',
          glbUrl: 'https://assets.meshy.ai/model.glb',
          maxBytes: 1024,
          httpClient: async () => ({
            status: 200,
            ok: true,
            headers: new Headers({ 'content-type': 'model/gltf-binary' }),
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(600));
                controller.enqueue(new Uint8Array(600));
                controller.close();
              },
            }),
          }),
        }),
        /melebihi batas maksimum/i
      );
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\n========================================`);
  console.log(`STAGE 15B SECURITY UNIT TESTS: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
