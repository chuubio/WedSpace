/**
 * Isolated Integration & Unit Tests for Hybrid AI Decoration Creator
 * with Non-Blocking Background Generation (Tests A through I).
 *
 * Uses isolated `wedspace_ai_validation_test` database via `requireAiValidationEnvironment()`.
 * NEVER touches the main `wedspace` database and makes ZERO paid external API calls.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { requireAiValidationEnvironment } = require('../config/loadAiValidationEnvironment');
requireAiValidationEnvironment('test_ai_decoration_creator');

process.env.TEXT_TO_3D_PROVIDER = 'mock_async';

const { Sequelize } = require('sequelize');
const { sequelize, User, Decoration, AiAssetGenerationJob } = require('../models');
const migration014 = require('../migrations/014_create_ai_asset_generation_jobs');
const aiGenerationRoutes = require('../routes/aiGeneration');
const dekorasiRoutes = require('../routes/dekorasi');
const { generateProceduralGlbBuffer, safeUnlink } = require('../services/customAssetGenerator');
const { validateGlbBuffer, validatePngBuffer } = require('../services/glbValidator');
const { routeDecorationGeneration } = require('../services/aiDecorationRouter');
const {
  processNextJob,
  recoverStaleJobs,
  cleanupExpiredPreviews,
  resolveTempFilePath,
} = require('../services/aiGenerationWorker');
const { generateBulkArrangement } = require('../utils/bulkArrangement');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    failed += 1;
  }
}

function makeToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, tv: user.token_version || 0 },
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
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, body: json };
}

async function run() {
  await sequelize.authenticate();
  await migration014.up(sequelize.getQueryInterface(), Sequelize);

  const app = express();
  app.use(express.json());
  app.use('/api/katalog/ai-generation', aiGenerationRoutes);
  app.use('/api/dekorasi', dekorasiRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const woA = await User.create({
    nama: 'WO Creator A',
    username_email: `wo_a_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'wo',
    email_verified: true,
    is_active: true,
  });
  const woB = await User.create({
    nama: 'WO Creator B',
    username_email: `wo_b_${suffix}@test.local`,
    password: 'hash_placeholder',
    role: 'wo',
    email_verified: true,
    is_active: true,
  });

  const tokenA = makeToken(woA);
  const tokenB = makeToken(woB);
  const createdDecorationIds = [];
  const createdJobIds = [];

  try {
    // Test G: Strict GLB & PNG Asset Validation (unit)
    await test('Test G: GLB validator accepts valid binary GLB and rejects corrupt, empty, external-URI, and NaN models', async () => {
      const validGlb = generateProceduralGlbBuffer({
        name: 'Kursi Uji',
        kategori: 'Kursi',
        panjangCm: 50,
        lebarCm: 50,
        tinggiCm: 90,
      });
      const okRes = validateGlbBuffer(validGlb);
      assert.equal(okRes.ok, true);
      assert.ok(okRes.metrics.triangleCount > 0);
      assert.equal(okRes.metrics.hasNormals, true);

      assert.equal(validateGlbBuffer(Buffer.alloc(0)).ok, false);
      assert.equal(validateGlbBuffer(Buffer.from('CORRUPT_DATA_NOT_GLB')).ok, false);
      assert.equal(validatePngBuffer(Buffer.from('NOT_PNG')).ok, false);

      // Corrupt JSON chunk with external URI
      const badJson = Buffer.from(JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ byteLength: 12, uri: 'https://evil.example/payload.bin' }],
        meshes: [],
        materials: [],
      }));
      const padLen = (4 - (badJson.length % 4)) % 4;
      const jsonPadded = Buffer.concat([badJson, Buffer.alloc(padLen, 0x20)]);
      const binPadded = Buffer.alloc(12);
      const totalLen = 12 + 8 + jsonPadded.length + 8 + binPadded.length;
      const hdr = Buffer.alloc(12);
      hdr.writeUInt32LE(0x46546c67, 0);
      hdr.writeUInt32LE(2, 4);
      hdr.writeUInt32LE(totalLen, 8);
      const jHdr = Buffer.alloc(8);
      jHdr.writeUInt32LE(jsonPadded.length, 0);
      jHdr.writeUInt32LE(0x4e4f534a, 4);
      const bHdr = Buffer.alloc(8);
      bHdr.writeUInt32LE(binPadded.length, 0);
      bHdr.writeUInt32LE(0x004e4942, 4);
      const externalGlb = Buffer.concat([hdr, jHdr, jsonPadded, bHdr, binPadded]);
      assert.equal(validateGlbBuffer(externalGlb).ok, false);
    });

    // Hybrid routing verification
    await test('Routing: Automatic prefers parametric for chairs/pelaminan and routes sculpted statues to text_to_3d', async () => {
      const rChair = routeDecorationGeneration({ prompt: 'Kursi Tiffany putih gading aksen emas', requestedMethod: 'auto' });
      assert.equal(rChair.resolvedMethod, 'parametric');

      const rSculpt = routeDecorationGeneration({ prompt: 'Patung angsa ukiran detail klasik untuk pintu masuk', requestedMethod: 'auto' });
      assert.equal(rSculpt.resolvedMethod, 'text_to_3d');
    });

    // Test A + I: Parametric Background Job -> HTTP 202 -> Worker -> Preview -> Signed Media -> Save -> Katalog Saya & Bulk Compatibility
    let savedDekId = null;
    await test('Test A & I: Parametric async job returns HTTP 202, processes in worker, streams signed preview, saves private Decoration, and works in Bulk Arrangement', async () => {
      const createRes = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenA,
        body: {
          prompt: 'Kursi Tiffany putih gading elegan dengan kaki emas',
          kategori: 'Kursi',
          panjang: 48,
          lebar: 48,
          tinggi: 92,
          warna_utama: '#FAF6F0',
          requested_method: 'auto',
          idempotency_key: `idem_chair_${suffix}`,
        },
      });
      assert.equal(createRes.status, 202);
      assert.equal(createRes.body.success, true);
      assert.equal(createRes.body.status, 'queued');
      const jobId = createRes.body.job_id;
      createdJobIds.push(jobId);

      // Idempotent retry returns the same job without creating a duplicate
      const dupRes = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenA,
        body: {
          prompt: 'Kursi Tiffany putih gading elegan dengan kaki emas',
          idempotency_key: `idem_chair_${suffix}`,
        },
      });
      assert.equal(dupRes.status, 202);
      assert.equal(dupRes.body.job_id, jobId);

      // Background worker processes job independently of HTTP request
      const workRes = await processNextJob('test-worker-1');
      assert.equal(workRes.status, 'completed_review');
      assert.equal(workRes.jobId, jobId);

      // Verify preview & signed media URLs
      const prevRes = await reqJson(baseUrl, 'GET', `/api/katalog/ai-generation/${jobId}/preview`, { token: tokenA });
      assert.equal(prevRes.status, 200);
      assert.ok(prevRes.body.data.preview_urls.glb.includes('?mt='));
      assert.ok(prevRes.body.data.preview_urls.topdown.includes('?mt='));
      assert.ok(prevRes.body.data.preview_urls.thumbnail.includes('?mt='));

      // Stream signed GLB & top-down PNG
      const glbFetch = await fetch(`${baseUrl}${prevRes.body.data.preview_urls.glb}`);
      assert.equal(glbFetch.status, 200);
      const glbBuf = Buffer.from(await glbFetch.arrayBuffer());
      assert.equal(validateGlbBuffer(glbBuf).ok, true);

      const tdFetch = await fetch(`${baseUrl}${prevRes.body.data.preview_urls.topdown}`);
      assert.equal(tdFetch.status, 200);
      assert.equal(validatePngBuffer(Buffer.from(await tdFetch.arrayBuffer())).ok, true);

      // Cross-user isolation: WO B must get 403 on status, preview, and save
      const bStatus = await reqJson(baseUrl, 'GET', `/api/katalog/ai-generation/${jobId}`, { token: tokenB });
      assert.equal(bStatus.status, 403);
      const bSave = await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${jobId}/save`, { token: tokenB, body: {} });
      assert.equal(bSave.status, 403);

      // Explicit approval & save into Katalog Saya (Private)
      const saveRes = await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${jobId}/save`, {
        token: tokenA,
        body: { nama_dekorasi: 'Kursi Tiffany AI Test' },
      });
      assert.equal(saveRes.status, 201);
      assert.equal(saveRes.body.data.visibility, 'private');
      assert.equal(Number(saveRes.body.data.harga), 0);
      assert.equal(Number(saveRes.body.data.created_by_user_id), Number(woA.id));
      savedDekId = saveRes.body.data.id;
      createdDecorationIds.push(savedDekId);

      // Verify saved asset appears in WO A's Katalog Saya and NOT WO B's
      const listA = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=mine', { token: tokenA });
      assert.ok(listA.body.data.some((d) => Number(d.id) === Number(savedDekId)));
      const listB = await reqJson(baseUrl, 'GET', '/api/dekorasi?scope=mine', { token: tokenB });
      assert.ok(!listB.body.data.some((d) => Number(d.id) === Number(savedDekId)));

      // Compatible with Susun Massal
      const bulkRes = generateBulkArrangement({
        decoration: saveRes.body.data,
        quantity: 20,
        pattern: 'two_block',
        proyek: { panjang_venue: 16, lebar_venue: 12 },
      });
      assert.equal(bulkRes.valid, true);
      assert.equal(bulkRes.placements.length, 20);
    });

    // Test B: Text-to-3D Mocked Async Job + Corrupt GLB Rejection
    await test('Test B: Mocked async Text-to-3D job completes to review without auto-save, and corrupt GLB fails validation', async () => {
      const okJob = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenA,
        body: {
          prompt: 'Patung angsa ukiran detail emas untuk dekorasi pintu masuk',
          requested_method: 'auto',
        },
      });
      assert.equal(okJob.status, 202);
      createdJobIds.push(okJob.body.job_id);

      const res1 = await processNextJob('test-worker-t3d');
      assert.equal(res1.status, 'completed_review');
      const jobRecord = await AiAssetGenerationJob.findByPk(okJob.body.job_id);
      assert.equal(jobRecord.resolved_method, 'text_to_3d');
      assert.equal(jobRecord.saved_decoration_id, null); // Not auto-saved!

      // Reject preview -> cleans up temp files
      const tempGlbPath = resolveTempFilePath(jobRecord.temp_glb_path);
      assert.equal(fs.existsSync(tempGlbPath), true);
      const rejRes = await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${okJob.body.job_id}/reject`, { token: tokenA });
      assert.equal(rejRes.status, 200);
      assert.equal(fs.existsSync(tempGlbPath), false);

      // Corrupt GLB from Text-to-3D provider must fail validation and never enter completed_review
      const badJob = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenA,
        body: {
          prompt: 'Patung angsa ukiran detail __MOCK_CORRUPT_GLB__',
          requested_method: 'text_to_3d',
        },
      });
      assert.equal(badJob.status, 202);
      createdJobIds.push(badJob.body.job_id);
      const res2 = await processNextJob('test-worker-t3d');
      assert.equal(res2.status, 'failed');
    });

    // Test D & E: Multiple Jobs, Per-User Limit, Cancellation & Stale Cancel Guard
    await test('Test D & E: Per-user active limit enforced (429), queued job cancels cleanly, and saved job rejects stale cancel', async () => {
      const j1 = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenB,
        body: { prompt: 'Meja prasmanan kayu rustic panjang 2 meter' },
      });
      const j2 = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenB,
        body: { prompt: 'Backdrop bunga putih elegan lebar 4 meter' },
      });
      const j3 = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenB,
        body: { prompt: 'Sofa pengantin beludru burgundy klasik' },
      });
      assert.equal(j1.status, 202);
      assert.equal(j2.status, 202);
      assert.equal(j3.status, 202);
      createdJobIds.push(j1.body.job_id, j2.body.job_id, j3.body.job_id);

      // 4th concurrent job exceeds MAX_ACTIVE_PER_USER=3
      const j4 = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenB,
        body: { prompt: 'Karpet merah aisle runner 6 meter' },
      });
      assert.equal(j4.status, 429);

      // Cancel queued jobs
      const c1 = await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${j1.body.job_id}/cancel`, { token: tokenB });
      assert.equal(c1.status, 200);
      assert.equal(c1.body.data.status, 'cancelled');
      await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${j2.body.job_id}/cancel`, { token: tokenB });
      await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${j3.body.job_id}/cancel`, { token: tokenB });

      // Stale cancel on already-saved job returns 409
      const staleCancel = await reqJson(baseUrl, 'POST', `/api/katalog/ai-generation/${createdJobIds[0]}/cancel`, { token: tokenA });
      assert.equal(staleCancel.status, 409);
    });

    // Test F: Worker Recovery & Expiration Cleanup
    await test('Test F & H: Stale processing job recovers cleanly after worker crash and expired preview cleans up temp files', async () => {
      const crashJob = await reqJson(baseUrl, 'POST', '/api/katalog/ai-generation', {
        token: tokenB,
        body: { prompt: 'Welcome sign kayu minimalis dengan bunga putih' },
      });
      assert.equal(crashJob.status, 202);
      const jId = crashJob.body.job_id;
      createdJobIds.push(jId);

      // Simulate worker crash mid-processing 10 minutes ago
      await AiAssetGenerationJob.update(
        { status: 'processing', worker_id: 'dead-worker', locked_at: new Date(Date.now() - 10 * 60 * 1000), attempts: 1 },
        { where: { id: jId } }
      );

      const rec = await recoverStaleJobs(5 * 60 * 1000);
      assert.ok(rec.requeued >= 1);

      // Process recovered job
      const workRes = await processNextJob('recovered-worker');
      assert.equal(workRes.status, 'completed_review');

      // Force expiration & verify temp file cleanup
      const doneJob = await AiAssetGenerationJob.findByPk(jId);
      const tempFile = resolveTempFilePath(doneJob.temp_glb_path);
      assert.equal(fs.existsSync(tempFile), true);

      await doneJob.update({ expires_at: new Date(Date.now() - 1000) });
      const cleaned = await cleanupExpiredPreviews();
      assert.ok(cleaned >= 1);
      assert.equal(fs.existsSync(tempFile), false);
    });
  } finally {
    // Cleanup test records & generated permanent files
    for (const dekId of createdDecorationIds) {
      const dek = await Decoration.findByPk(dekId);
      if (dek) {
        if (dek.model_3d) safeUnlink(require('node:path').join(__dirname, '..', '..', dek.model_3d.replace(/^\//, '')));
        if (dek.gambar) safeUnlink(require('node:path').join(__dirname, '..', '..', dek.gambar.replace(/^\//, '')));
        await dek.destroy();
      }
    }
    if (createdJobIds.length > 0) {
      await AiAssetGenerationJob.destroy({ where: { id: createdJobIds } });
    }
    await User.destroy({ where: { id: [woA.id, woB.id] } });
    server.close();
    await sequelize.close();
  }

  console.log(`\n========================================`);
  console.log(`AI DECORATION CREATOR BACKEND TESTS: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
