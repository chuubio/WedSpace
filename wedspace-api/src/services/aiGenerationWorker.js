/**
 * Durable MySQL-Backed Background Worker for Hybrid AI Decoration Generation.
 *
 * Lifecycle:
 *   queued -> processing -> validating -> completed_review -> saved | rejected | expired
 *   queued -> cancelled
 *   processing -> cancel_requested -> cancelled
 *   processing | validating -> failed
 *
 * Features:
 *  - Atomic job claiming (InnoDB row lock + status guard) preventing double execution.
 *  - Controlled global concurrency & per-user active job limits.
 *  - Stale processing-job recovery after unexpected worker restarts.
 *  - Strict GLB & PNG validation before entering `completed_review`.
 *  - Safe temporary file storage in `uploads/ai-temp/` and automatic expiration cleanup.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Op } = require('sequelize');
const { sequelize, AiAssetGenerationJob } = require('../models');
const {
  generateProceduralGlbBuffer,
  generatePreviewPngBuffer,
  generateTopDownPngBuffer,
  safeUnlink,
} = require('./customAssetGenerator');
const { validateGlbBuffer, validatePngBuffer } = require('./glbValidator');
const { routeDecorationGeneration, buildValidatedParametricSpec } = require('./aiDecorationRouter');
const {
  getProviderInfo,
  submitTextTo3DJob,
  pollTextTo3DJob,
  downloadTextTo3DGlb,
  cancelTextTo3DJob,
} = require('./textTo3dProvider');
const { createOnDemandWorkerController } = require('./onDemandWorkerController');

let activeOnDemandController = null;

const UPLOADS_AI_TEMP_DIR = path.join(__dirname, '..', '..', 'uploads', 'ai-temp');
fs.mkdirSync(UPLOADS_AI_TEMP_DIR, { recursive: true });

const MAX_CONCURRENCY = Math.max(1, Number(process.env.AI_GEN_MAX_CONCURRENCY || 2));
const MAX_ACTIVE_PER_USER = Math.max(1, Number(process.env.AI_GEN_MAX_ACTIVE_PER_USER || 3));
const STALE_LOCK_MS = Math.max(30000, Number(process.env.AI_GEN_STALE_TIMEOUT_MS || 5 * 60 * 1000));
const PREVIEW_TTL_MS = Math.max(60000, Number(process.env.AI_GEN_PREVIEW_TTL_MS || 24 * 60 * 60 * 1000));
const WORKER_ID = `worker-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;

function resolveTempFilePath(filename) {
  if (!filename) return null;
  const clean = path.basename(String(filename));
  const full = path.resolve(UPLOADS_AI_TEMP_DIR, clean);
  if (!full.startsWith(path.resolve(UPLOADS_AI_TEMP_DIR) + path.sep)) return null;
  return full;
}

function cleanupJobTempFiles(job) {
  if (!job) return;
  safeUnlink(resolveTempFilePath(job.temp_glb_path));
  safeUnlink(resolveTempFilePath(job.temp_png_path));
  safeUnlink(resolveTempFilePath(job.temp_topdown_path));
}

async function isCancellationRequested(jobId) {
  const fresh = await AiAssetGenerationJob.findByPk(jobId, { attributes: ['id', 'status'] });
  return !fresh || fresh.status === 'cancel_requested' || fresh.status === 'cancelled';
}

/**
 * Recovers stale jobs whose worker died mid-processing.
 */
async function recoverStaleJobs(staleMs = STALE_LOCK_MS) {
  const cutoff = new Date(Date.now() - staleMs);
  const stale = await AiAssetGenerationJob.findAll({
    where: {
      status: { [Op.in]: ['processing', 'validating'] },
      locked_at: { [Op.lt]: cutoff },
    },
  });

  let requeued = 0;
  let failed = 0;
  for (const job of stale) {
    if (job.attempts < job.max_attempts) {
      await job.update({
        status: 'queued',
        progress_stage: 'recovered_queued',
        worker_id: null,
        locked_at: null,
      });
      requeued += 1;
    } else {
      cleanupJobTempFiles(job);
      await job.update({
        status: 'failed',
        progress_stage: 'failed',
        error_message: 'Proses generasi terhenti melebihi batas percobaan. Silakan coba buat ulang.',
        worker_id: null,
        locked_at: null,
        completed_at: new Date(),
      });
      failed += 1;
    }
  }
  return { requeued, failed };
}

/**
 * Cleans up expired unapproved previews (`completed_review` past `expires_at`).
 */
async function cleanupExpiredPreviews() {
  const now = new Date();
  const expired = await AiAssetGenerationJob.findAll({
    where: {
      status: 'completed_review',
      expires_at: { [Op.lt]: now },
    },
  });

  for (const job of expired) {
    cleanupJobTempFiles(job);
    await job.update({
      status: 'expired',
      progress_stage: 'expired',
      temp_glb_path: null,
      temp_png_path: null,
      temp_topdown_path: null,
    });
  }
  return expired.length;
}

/**
 * Atomically claims the oldest `queued` job using InnoDB row locking.
 */
async function claimNextQueuedJob(workerId = WORKER_ID) {
  return sequelize.transaction(async (t) => {
    let candidate = null;
    try {
      const [rows] = await sequelize.query(
        `SELECT id FROM ai_asset_generation_jobs
         WHERE status = 'queued'
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        { transaction: t }
      );
      if (rows && rows.length > 0) {
        candidate = await AiAssetGenerationJob.findByPk(rows[0].id, { transaction: t });
      }
    } catch {
      // Fallback for MySQL versions without SKIP LOCKED
      candidate = await AiAssetGenerationJob.findOne({
        where: { status: 'queued' },
        order: [['created_at', 'ASC']],
        lock: t.LOCK.UPDATE,
        transaction: t,
      });
    }

    if (!candidate) return null;

    const now = new Date();
    const [updatedCount] = await AiAssetGenerationJob.update(
      {
        status: 'processing',
        progress_stage: 'routing',
        worker_id: workerId,
        locked_at: now,
        started_at: candidate.started_at || now,
        attempts: Number(candidate.attempts || 0) + 1,
        error_message: null,
      },
      {
        where: { id: candidate.id, status: 'queued' },
        transaction: t,
      }
    );

    if (updatedCount !== 1) return null;
    return AiAssetGenerationJob.findByPk(candidate.id, { transaction: t });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a claimed job end-to-end (routing -> generation -> strict validation -> temp storage).
 */
async function executeClaimedJob(job) {
  const tempFilesCreated = [];
  try {
    if (await isCancellationRequested(job.id)) {
      await job.update({ status: 'cancelled', progress_stage: 'cancelled', worker_id: null, locked_at: null, completed_at: new Date() });
      return { status: 'cancelled', jobId: job.id };
    }

    const routing = routeDecorationGeneration({
      prompt: job.prompt,
      inputParams: job.input_params || {},
      requestedMethod: job.requested_method || 'auto',
    });

    const spec = buildValidatedParametricSpec({
      prompt: job.prompt,
      inputParams: job.input_params || {},
      routing,
    });

    await job.update({
      resolved_method: routing.resolvedMethod,
      routing_reason: routing.routingReason,
      resolved_spec: spec,
      provider_name: routing.resolvedMethod === 'parametric' ? 'local_parametric' : getProviderInfo().provider,
      progress_stage: routing.resolvedMethod === 'parametric' ? 'generating_parametric' : 'submitting_text_to_3d',
      locked_at: new Date(),
    });

    let glbBuffer = null;

    if (routing.resolvedMethod === 'parametric') {
      glbBuffer = generateProceduralGlbBuffer({
        name: spec.nama_dekorasi,
        kategori: spec.kategori,
        panjangCm: spec.panjang,
        lebarCm: spec.lebar,
        tinggiCm: spec.tinggi,
        colorHex: spec.warna_utama,
      });
    } else {
      // Specialized Text-to-3D async flow
      let providerName = job.provider_name;
      let externalJobId = job.external_job_id;

      if (!externalJobId) {
        const submitted = await submitTextTo3DJob({ prompt: job.prompt, spec });
        providerName = submitted.provider;
        externalJobId = submitted.externalJobId;
        await job.update({
          provider_name: providerName,
          external_job_id: externalJobId,
          progress_stage: 'polling_text_to_3d',
          locked_at: new Date(),
        });
      }

      const info = getProviderInfo();
      const pollIntervalMs = Math.max(20, info.pollIntervalMs || 5000);
      const maxPolls = providerName === 'mock_async' ? 10 : 120;
      let glbUrl = null;

      for (let i = 0; i < maxPolls; i += 1) {
        if (await isCancellationRequested(job.id)) {
          await cancelTextTo3DJob({ provider: providerName, externalJobId });
          await job.update({
            status: 'cancelled',
            progress_stage: 'cancelled',
            worker_id: null,
            locked_at: null,
            completed_at: new Date(),
          });
          return { status: 'cancelled', jobId: job.id };
        }

        const polled = await pollTextTo3DJob({ provider: providerName, externalJobId });
        if (polled.status === 'succeeded') {
          glbUrl = polled.glbUrl;
          break;
        }
        if (polled.status === 'cancelled') {
          await job.update({ status: 'cancelled', progress_stage: 'cancelled', worker_id: null, locked_at: null, completed_at: new Date() });
          return { status: 'cancelled', jobId: job.id };
        }
        if (polled.status === 'failed') {
          throw new Error(polled.error || 'Generasi Text-to-3D gagal pada provider eksternal.');
        }

        await job.update({ locked_at: new Date(), progress_stage: polled.stage || 'polling_text_to_3d' });
        await sleep(pollIntervalMs);
      }

      if (!glbUrl) {
        throw new Error('Generasi Text-to-3D melebihi batas waktu tunggu.');
      }

      await job.update({ progress_stage: 'downloading_model', locked_at: new Date() });
      glbBuffer = await downloadTextTo3DGlb({ provider: providerName, glbUrl, externalJobId });
    }

    if (await isCancellationRequested(job.id)) {
      await job.update({ status: 'cancelled', progress_stage: 'cancelled', worker_id: null, locked_at: null, completed_at: new Date() });
      return { status: 'cancelled', jobId: job.id };
    }

    // Strict Validation Stage
    await job.update({ status: 'validating', progress_stage: 'validating_assets', locked_at: new Date() });

    const glbCheck = validateGlbBuffer(glbBuffer);
    if (!glbCheck.ok) {
      throw new Error(`Validasi model 3D gagal: ${glbCheck.errors[0]}`);
    }

    const thumbPng = generatePreviewPngBuffer({
      kategori: spec.kategori,
      colorHex: spec.warna_utama,
    });
    const topDownPng = generateTopDownPngBuffer({
      kategori: spec.kategori,
      panjangCm: spec.panjang,
      lebarCm: spec.lebar,
      colorHex: spec.warna_utama,
    });

    const thumbCheck = validatePngBuffer(thumbPng);
    const topDownCheck = validatePngBuffer(topDownPng);
    if (!thumbCheck.ok || !topDownCheck.ok) {
      throw new Error('Validasi gambar pratinjau 2D/thumbnail gagal.');
    }

    const token = `${job.id.slice(0, 8)}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const glbName = `gen-${token}.glb`;
    const thumbName = `gen-${token}-thumb.png`;
    const topDownName = `gen-${token}-topdown.png`;

    const glbFull = resolveTempFilePath(glbName);
    const thumbFull = resolveTempFilePath(thumbName);
    const topDownFull = resolveTempFilePath(topDownName);

    fs.writeFileSync(glbFull, glbBuffer);
    tempFilesCreated.push(glbFull);
    fs.writeFileSync(thumbFull, thumbPng);
    tempFilesCreated.push(thumbFull);
    fs.writeFileSync(topDownFull, topDownPng);
    tempFilesCreated.push(topDownFull);

    // Final cancellation check before publishing to completed_review
    if (await isCancellationRequested(job.id)) {
      for (const f of tempFilesCreated) safeUnlink(f);
      await job.update({ status: 'cancelled', progress_stage: 'cancelled', worker_id: null, locked_at: null, completed_at: new Date() });
      return { status: 'cancelled', jobId: job.id };
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS);

    await job.update({
      status: 'completed_review',
      progress_stage: 'ready_for_review',
      temp_glb_path: glbName,
      temp_png_path: thumbName,
      temp_topdown_path: topDownName,
      validation_report: {
        glb: glbCheck.metrics,
        thumbnail: thumbCheck.metrics,
        topdown: topDownCheck.metrics,
        validatedAt: now.toISOString(),
      },
      worker_id: null,
      locked_at: null,
      completed_at: now,
      expires_at: expiresAt,
      error_message: null,
    });

    return { status: 'completed_review', jobId: job.id };
  } catch (err) {
    for (const f of tempFilesCreated) safeUnlink(f);
    const safeMsg = String(err?.message || 'Gagal memproses generasi dekorasi.').slice(0, 480);
    await job.update({
      status: 'failed',
      progress_stage: 'failed',
      error_message: safeMsg,
      worker_id: null,
      locked_at: null,
      completed_at: new Date(),
    });
    return { status: 'failed', jobId: job.id, error: safeMsg };
  }
}

async function processNextJob(workerId = WORKER_ID) {
  const claimed = await claimNextQueuedJob(workerId);
  if (!claimed) return null;
  return executeClaimedJob(claimed);
}

/**
 * Starts a long-running polling loop with bounded concurrency (used by `src/worker.js`).
 */
function startWorkerLoop({ pollMs = 1500, maintenanceMs = 60000 } = {}) {
  let activeCount = 0;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    while (!stopped && activeCount < MAX_CONCURRENCY) {
      let claimed = null;
      try {
        claimed = await claimNextQueuedJob(WORKER_ID);
      } catch (err) {
        console.error('[ai-worker] Gagal claim job:', err?.message || err);
        break;
      }
      if (!claimed) break;

      activeCount += 1;
      executeClaimedJob(claimed)
        .catch((err) => console.error('[ai-worker] Error eksekusi job:', err?.message || err))
        .finally(() => {
          activeCount -= 1;
        });
    }
  };

  const maintenance = async () => {
    if (stopped) return;
    try {
      await recoverStaleJobs();
      await cleanupExpiredPreviews();
    } catch (err) {
      console.error('[ai-worker] Maintenance error:', err?.message || err);
    }
  };

  maintenance();
  const pollTimer = setInterval(tick, pollMs);
  const maintTimer = setInterval(maintenance, maintenanceMs);
  tick();

  return () => {
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(maintTimer);
  };
}

/**
 * Mode hemat-sleep untuk Railway Free / serverless:
 * Tidak menjalankan setInterval polling saat idle agar Express & MySQL bisa tidur.
 * Worker hanya berjalan saat startup (recovery) dan saat `notifyJobEnqueued()` dipanggil.
 */
function startOnDemandWorker() {
  const controller = createOnDemandWorkerController({
    maxConcurrency: MAX_CONCURRENCY,
    recoverStale: async () => {
      const recovered = await recoverStaleJobs().catch(() => 0);
      await cleanupExpiredPreviews().catch(() => 0);
      return recovered;
    },
    claimAndProcessOne: async () => {
      const claimed = await claimNextQueuedJob(WORKER_ID);
      if (!claimed) return false;
      await executeClaimedJob(claimed);
      return true;
    },
  });
  activeOnDemandController = controller;
  controller.startup().catch((err) => {
    console.error('[ai-worker] On-demand startup error:', err?.message || err);
  });
  return () => {
    controller.stop();
    if (activeOnDemandController === controller) {
      activeOnDemandController = null;
    }
  };
}

function notifyJobEnqueued() {
  if (activeOnDemandController) {
    activeOnDemandController.trigger();
    return true;
  }
  return false;
}

module.exports = {
  UPLOADS_AI_TEMP_DIR,
  MAX_CONCURRENCY,
  MAX_ACTIVE_PER_USER,
  STALE_LOCK_MS,
  PREVIEW_TTL_MS,
  resolveTempFilePath,
  cleanupJobTempFiles,
  recoverStaleJobs,
  cleanupExpiredPreviews,
  claimNextQueuedJob,
  executeClaimedJob,
  processNextJob,
  startWorkerLoop,
  startOnDemandWorker,
  notifyJobEnqueued,
};
