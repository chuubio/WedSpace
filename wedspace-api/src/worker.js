/**
 * Standalone Background Worker Process for WedSpace Hybrid AI Decoration Creator.
 *
 * Run separately from the Express API server:
 *   npm run worker
 *   (or: node src/worker.js)
 */
require('dotenv').config();
const { sequelize } = require('./models');
const { startWorkerLoop, MAX_CONCURRENCY } = require('./services/aiGenerationWorker');
const { getProviderInfo } = require('./services/textTo3dProvider');

async function main() {
  await sequelize.authenticate();
  const providerInfo = getProviderInfo();
  console.log(`[ai-worker] Terhubung ke database MySQL. Concurrency=${MAX_CONCURRENCY}, Text-to-3D=${providerInfo.provider}`);

  const stop = startWorkerLoop({
    pollMs: Math.max(500, Number(process.env.AI_GEN_POLL_MS || 1500)),
    maintenanceMs: 60000,
  });

  const shutdown = async (sig) => {
    console.log(`[ai-worker] Menerima ${sig}, menghentikan worker dengan aman...`);
    stop();
    await sequelize.close().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[ai-worker] Gagal menjalankan worker:', err);
  process.exit(1);
});
