require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('node:path');
const { sequelize } = require('./models');
const authRoutes = require('./routes/auth');
const dekorasiRoutes = require('./routes/dekorasi');
const proyekRoutes = require('./routes/proyek');
const rancanganRoutes = require('./routes/rancangan');
const dashboardRoutes = require('./routes/dashboard');
const subscriptionRoutes = require('./routes/subscription');
const adminSubscriptionsRoutes = require('./routes/adminSubscriptions');
const rekomendasiRoutes = require('./routes/rekomendasi');
const paymentsRoutes = require('./routes/payments');
const aiGenerationRoutes = require('./routes/aiGeneration');
const { startWorkerLoop, startOnDemandWorker } = require('./services/aiGenerationWorker');
const { periksaAksesMedia } = require('./middleware/mediaAkses');
const { createStorageAdapter, resolveStorageDriver } = require('./services/storageService');
const { assertMidtransStartupSafety, buildMidtransCspOrigins } = require('./config/midtrans');

const isProduction = process.env.NODE_ENV === 'production';

// Validasi secret kritis saat startup (tanpa mencetak nilainya)
const jwtSecret = String(process.env.JWT_SECRET || '').trim();
if (!jwtSecret || (isProduction && jwtSecret.length < 32)) {
  console.error('[startup] JWT_SECRET wajib diisi (minimal 32 karakter pada mode produksi).');
  process.exit(1);
}
if (isProduction) {
  const mfaKey = String(process.env.MFA_ENCRYPTION_KEY || '').trim();
  if (!mfaKey || mfaKey.length < 32 || mfaKey === jwtSecret) {
    console.error('[startup] MFA_ENCRYPTION_KEY wajib diisi minimal 32 karakter dan berbeda dari JWT_SECRET pada mode produksi.');
    process.exit(1);
  }
  try {
    assertMidtransStartupSafety(process.env);
  } catch (err) {
    console.error(`[startup] Konfigurasi Midtrans produksi tidak aman (${err?.code || 'MIDTRANS_CONFIG_ERROR'}): ${err?.message}`);
    process.exit(1);
  }
}

const app = express();
app.disable('x-powered-by');

// Konfigurasi trust proxy opsional untuk deployment di balik reverse proxy (mis. TRUST_PROXY=1)
if (process.env.TRUST_PROXY) {
  const rawTrust = String(process.env.TRUST_PROXY).trim();
  const parsedTrust = rawTrust === 'true' ? true : Number.isFinite(Number(rawTrust)) ? Number(rawTrust) : rawTrust;
  app.set('trust proxy', parsedTrust);
}

// Header keamanan HTTP dasar + CSP ketat sesuai environment Midtrans (tanpa wildcard)
const midtransCsp = buildMidtransCspOrigins(process.env);
const CSP_POLICY = [
  "default-src 'self'",
  `script-src 'self' ${midtransCsp.scriptSrc} https://accounts.google.com`,
  `frame-src 'self' ${midtransCsp.frameSrc} https://accounts.google.com`,
  `connect-src 'self' ${midtransCsp.connectSrc.join(' ')} https://accounts.google.com`,
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Security-Policy', CSP_POLICY);
  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const extraOrigins = String(process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const frontendOrigin = String(process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
const configuredOrigins = Array.from(new Set([...(frontendOrigin ? [frontendOrigin] : []), ...extraOrigins]));
const allowedOrigins = isProduction
  ? configuredOrigins
  : [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/, ...configuredOrigins];

app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '2mb' }));

// File profil pengguna dapat diakses publik (dengan nosniff)
app.use('/uploads/profil', express.static(path.join(__dirname, '..', 'uploads', 'profil')));
// File library model 3D platform dapat diakses publik
app.use('/uploads/library', express.static(path.join(__dirname, '..', 'uploads', 'library')));
// Fallback S3/Railway Bucket untuk aset publik (library & profil) saat STORAGE_DRIVER=s3
if (resolveStorageDriver() === 's3') {
  const publicS3 = createStorageAdapter();
  app.use('/uploads', async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    try {
      const rel = decodeURIComponent(req.path || '').replace(/^\/+/, '');
      if (!rel.startsWith('library/') && !rel.startsWith('profil/')) return next();
      const buf = await publicS3.getObjectBuffer(rel);
      if (!buf) return res.status(404).json({ pesan: 'File tidak ditemukan.' });
      const ext = path.extname(rel).toLowerCase();
      if (ext === '.glb') res.setHeader('Content-Type', 'model/gltf-binary');
      else if (ext === '.gltf') res.setHeader('Content-Type', 'model/gltf+json');
      else if (ext === '.png') res.setHeader('Content-Type', 'image/png');
      else if (ext === '.jpg' || ext === '.jpeg') res.setHeader('Content-Type', 'image/jpeg');
      else if (ext === '.webp') res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.status(200).send(buf);
    } catch {
      return res.status(400).json({ pesan: 'Path file tidak valid.' });
    }
  });
}
// File gambar dan model dekorasi diperiksa izin aksesnya (privat vs publik)
app.get('/uploads/:tipe/:file', periksaAksesMedia);

app.get('/api/ping', (req, res) => {
  res.json({ pesan: 'API WedSpace berjalan' });
});

app.get('/api/health', async (req, res) => {
  try {
    await sequelize.authenticate();
    return res.json({ status: 'ok', database: 'connected' });
  } catch {
    return res.status(503).json({ status: 'degraded', database: 'disconnected' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/dekorasi', dekorasiRoutes);
app.use('/api/proyek', proyekRoutes);
app.use('/api/rancangan', rancanganRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/admin/subscriptions', adminSubscriptionsRoutes);
app.use('/api/rekomendasi', rekomendasiRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/katalog/ai-generation', aiGenerationRoutes);

// Global error handler: jangan pernah bocorkan stack trace atau detail internal ke klien
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ pesan: 'Ukuran payload melebihi batas maksimum.' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ pesan: 'Format JSON tidak valid.' });
  }
  const status = Number(err?.status) || 500;
  console.error(`[api:error] ${req.method} ${req.path} -> ${status} (${err?.code || err?.name || 'Error'})`);
  return res.status(status).json({
    pesan: status >= 500 ? 'Terjadi kesalahan internal pada server.' : err?.message || 'Permintaan tidak dapat diproses.',
  });
});

const PORT = process.env.PORT || 3000;
let server = null;
let stopEmbeddedWorker = null;

async function startServer() {
  try {
    await sequelize.authenticate();
    // Skema database dikelola secara eksklusif melalui migration terstruktur (src/migrations/run-migration.js).
    // Nonaktifkan sequelize.sync() secara default di semua environment agar tidak membuat tabel diam-diam tanpa index/riwayat migration.
    if (!isProduction && process.env.ALLOW_DEV_SEQUELIZE_SYNC === 'true') {
      await sequelize.sync();
    }
    console.log('Terhubung ke MySQL');
    server = app.listen(PORT, () => console.log(`Server jalan di http://localhost:${PORT}`));

    // Di mode development lokal, jalankan loop worker latar belakang otomatis (kecuali dimatikan via AI_GEN_EMBEDDED_WORKER=false).
    // Di produksi, jalankan proses worker terpisah: `npm run worker`.
    const enableEmbeddedWorker = isProduction
      ? process.env.AI_GEN_EMBEDDED_WORKER === 'true'
      : process.env.AI_GEN_EMBEDDED_WORKER !== 'false';
    if (enableEmbeddedWorker) {
      const workerMode = String(process.env.AI_GEN_WORKER_MODE || 'poll').trim().toLowerCase();
      if (workerMode === 'on_demand') {
        stopEmbeddedWorker = startOnDemandWorker();
        console.log('[ai-worker] Embedded background worker aktif (mode on-demand / hemat-sleep).');
      } else {
        stopEmbeddedWorker = startWorkerLoop({
          pollMs: Math.max(500, Number(process.env.AI_GEN_POLL_MS || 1500)),
          maintenanceMs: 60000,
        });
        console.log('[ai-worker] Embedded background worker aktif (mode poll).');
      }
    }
  } catch (err) {
    console.error('Gagal terhubung ke database:', err.message);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`[shutdown] Menerima ${signal}, menutup server dengan aman...`);
  if (stopEmbeddedWorker) {
    stopEmbeddedWorker();
    stopEmbeddedWorker = null;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await sequelize.close().catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

startServer();
