/**
 * Text-to-3D External Provider Abstraction.
 *
 * Keeps external 3D generation services completely decoupled from catalog,
 * workspace, and worker orchestration.
 *
 * Supported provider modes via `process.env.TEXT_TO_3D_PROVIDER`:
 *  - `disabled` (default when no API key is configured): fails gracefully with
 *    clear configuration instructions without spending credits or faking output.
 *  - `meshy`: Official Meshy Text-to-3D v2 async API (`https://api.meshy.ai/openapi/v2/text-to-3d`)
 *    requiring `TEXT_TO_3D_API_KEY`.
 *  - `mock_async`: Deterministic in-process async mock provider for isolated tests ONLY
 *    (explicitly blocked in NODE_ENV=production).
 */
const crypto = require('node:crypto');
const { generateProceduralGlbBuffer } = require('./customAssetGenerator');
const { MAX_GLB_BYTES } = require('./glbValidator');

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'assets.meshy.ai',
  'api.meshy.ai',
  'cdn.meshy.ai',
]);

const DEFAULT_PROVIDER_TIMEOUT_MS = Number(process.env.TEXT_TO_3D_TIMEOUT_MS || 30000);
const ALLOWED_GLB_CONTENT_TYPES = new Set([
  '',
  'model/gltf-binary',
  'application/octet-stream',
  'binary/octet-stream',
]);

function createTimeoutSignal(timeoutMs = DEFAULT_PROVIDER_TIMEOUT_MS) {
  const safeMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) >= 100
    ? Math.floor(Number(timeoutMs))
    : DEFAULT_PROVIDER_TIMEOUT_MS;
  return AbortSignal.timeout(safeMs);
}

// In-memory store for `mock_async` test mode only
const mockExternalJobs = new Map();

function getActiveProviderName() {
  const configured = String(process.env.TEXT_TO_3D_PROVIDER || '').trim().toLowerCase();
  if (configured === 'mock_async') {
    if (process.env.NODE_ENV === 'production') {
      return 'disabled';
    }
    return 'mock_async';
  }
  if (configured === 'meshy' && String(process.env.TEXT_TO_3D_API_KEY || '').trim()) {
    return 'meshy';
  }
  return 'disabled';
}

function getProviderInfo() {
  const name = getActiveProviderName();
  if (name === 'meshy') {
    return {
      provider: 'meshy',
      configured: true,
      supportsRemoteCancel: false,
      pollIntervalMs: 5000,
      note: 'Meshy Text-to-3D v2 async API aktif.',
    };
  }
  if (name === 'mock_async') {
    return {
      provider: 'mock_async',
      configured: true,
      supportsRemoteCancel: true,
      pollIntervalMs: 50,
      note: 'Mock asynchronous Text-to-3D provider (hanya untuk pengujian terisolasi).',
    };
  }
  return {
    provider: 'disabled',
    configured: false,
    supportsRemoteCancel: false,
    pollIntervalMs: 5000,
    note: 'Provider Text-to-3D eksternal belum dikonfigurasi. Atur TEXT_TO_3D_PROVIDER=meshy dan TEXT_TO_3D_API_KEY di .env, atau gunakan metode Parametrik.',
  };
}

function validateDownloadOrigin(urlStr) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('URL unduhan model 3D eksternal tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('URL unduhan model 3D eksternal wajib menggunakan HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL unduhan model 3D eksternal tidak boleh mengandung kredensial.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Port URL unduhan model 3D eksternal tidak diizinkan.');
  }
  if (!ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Origin unduhan model 3D eksternal tidak diizinkan (${parsed.hostname}).`);
  }
  return parsed.toString();
}

async function submitTextTo3DJob({ prompt, spec }) {
  const provider = getActiveProviderName();
  if (provider === 'disabled') {
    const err = new Error(
      'Layanan Text-to-3D eksternal belum dikonfigurasi pada server (TEXT_TO_3D_API_KEY belum tersedia). Silakan gunakan metode Parametrik atau konfigurasi provider terlebih dahulu.'
    );
    err.code = 'TEXT_TO_3D_NOT_CONFIGURED';
    throw err;
  }

  if (provider === 'mock_async') {
    const extId = `mock_t3d_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const shouldFail = /__MOCK_FAIL__/i.test(prompt);
    const shouldCorrupt = /__MOCK_CORRUPT_GLB__/i.test(prompt);
    mockExternalJobs.set(extId, {
      id: extId,
      status: 'IN_PROGRESS',
      polls: 0,
      cancelled: false,
      shouldFail,
      shouldCorrupt,
      spec,
      prompt,
    });
    return { provider, externalJobId: extId };
  }

  if (provider === 'meshy') {
    const apiKey = String(process.env.TEXT_TO_3D_API_KEY || '').trim();
    const res = await fetch('https://api.meshy.ai/openapi/v2/text-to-3d', {
      method: 'POST',
      redirect: 'error',
      signal: createTimeoutSignal(),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'preview',
        prompt: String(prompt || '').slice(0, 600),
        art_style: 'realistic',
        should_remesh: true,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.result) {
      throw new Error(body.message || `Gagal membuat tugas Text-to-3D pada Meshy (HTTP ${res.status}).`);
    }
    return { provider, externalJobId: String(body.result) };
  }

  throw new Error(`Provider Text-to-3D tidak dikenal: ${provider}`);
}

async function pollTextTo3DJob({ provider, externalJobId }) {
  if (provider === 'mock_async') {
    const entry = mockExternalJobs.get(externalJobId);
    if (!entry) {
      return { status: 'failed', error: 'Tugas mock eksternal tidak ditemukan.' };
    }
    if (entry.cancelled) {
      return { status: 'cancelled' };
    }
    entry.polls += 1;
    if (entry.polls < 1) {
      return { status: 'processing', stage: 'generating_mesh' };
    }
    if (entry.shouldFail) {
      return { status: 'failed', error: 'Simulasi kegagalan provider Text-to-3D.' };
    }
    return {
      status: 'succeeded',
      glbUrl: `mock://glb/${externalJobId}`,
      entry,
    };
  }

  if (provider === 'meshy') {
    const apiKey = String(process.env.TEXT_TO_3D_API_KEY || '').trim();
    const res = await fetch(`https://api.meshy.ai/openapi/v2/text-to-3d/${encodeURIComponent(externalJobId)}`, {
      redirect: 'error',
      signal: createTimeoutSignal(),
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.message || `Gagal memeriksa status Meshy (HTTP ${res.status}).`);
    }
    const st = String(body.status || '').toUpperCase();
    if (st === 'SUCCEEDED') {
      const glbUrl = body.model_urls?.glb;
      if (!glbUrl) throw new Error('Provider Meshy selesai tetapi tidak mengembalikan URL GLB.');
      return { status: 'succeeded', glbUrl };
    }
    if (st === 'FAILED' || st === 'EXPIRED') {
      return { status: 'failed', error: body.task_error?.message || 'Generasi 3D gagal pada provider eksternal.' };
    }
    return { status: 'processing', stage: st.toLowerCase() };
  }

  throw new Error(`Provider Text-to-3D tidak didukung: ${provider}`);
}

async function readBoundedResponseBuffer(res, maxBytes = MAX_GLB_BYTES) {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Ukuran file GLB dari provider eksternal melebihi batas maksimum ${Math.round(maxBytes / (1024 * 1024))} MB.`);
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, total);
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    }
  }

  const arrBuf = await res.arrayBuffer();
  const buf = Buffer.from(arrBuf);
  if (buf.length > maxBytes) {
    throw new Error(`Ukuran file GLB dari provider eksternal melebihi batas maksimum ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  return buf;
}

async function downloadTextTo3DGlb({
  provider,
  glbUrl,
  externalJobId,
  httpClient = fetch,
  timeoutMs = DEFAULT_PROVIDER_TIMEOUT_MS,
  maxBytes = MAX_GLB_BYTES,
}) {
  if (provider === 'mock_async') {
    const entry = mockExternalJobs.get(externalJobId);
    if (!entry) throw new Error('Data mock GLB tidak ditemukan.');
    if (entry.shouldCorrupt) {
      return Buffer.from('NOT_A_VALID_GLB_BINARY_PAYLOAD', 'utf8');
    }
    return generateProceduralGlbBuffer({
      name: entry.spec?.nama_dekorasi || 'Text-to-3D Mock Asset',
      kategori: entry.spec?.kategori || 'Aksesoris',
      panjangCm: entry.spec?.panjang || 120,
      lebarCm: entry.spec?.lebar || 100,
      tinggiCm: entry.spec?.tinggi || 140,
      colorHex: entry.spec?.warna_utama || '#D4AF37',
    });
  }

  const safeUrl = validateDownloadOrigin(glbUrl);
  let res;
  try {
    res = await httpClient(safeUrl, {
      method: 'GET',
      redirect: 'error',
      signal: createTimeoutSignal(timeoutMs),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
      const timeoutErr = new Error('Unduhan model GLB dari provider eksternal melebihi batas waktu (timeout).');
      timeoutErr.code = 'TEXT_TO_3D_DOWNLOAD_TIMEOUT';
      throw timeoutErr;
    }
    const netErr = new Error('Unduhan model GLB eksternal ditolak (kemungkinan redirect tidak diizinkan atau gangguan jaringan).');
    netErr.code = 'TEXT_TO_3D_DOWNLOAD_BLOCKED';
    throw netErr;
  }

  if (res.status >= 300 && res.status < 400) {
    const redirErr = new Error('Redirect HTTP pada unduhan model 3D eksternal tidak diizinkan.');
    redirErr.code = 'TEXT_TO_3D_REDIRECT_REJECTED';
    throw redirErr;
  }
  if (!res.ok) {
    throw new Error(`Gagal mengunduh model GLB dari provider eksternal (HTTP ${res.status}).`);
  }

  const rawContentType = String(res.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_GLB_CONTENT_TYPES.has(rawContentType)) {
    throw new Error(`Tipe konten unduhan model 3D tidak diizinkan (${rawContentType}).`);
  }

  const contentLen = Number(res.headers?.get?.('content-length') || 0);
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    throw new Error(`Ukuran file GLB dari provider eksternal melebihi batas maksimum ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }

  const buf = await readBoundedResponseBuffer(res, maxBytes);
  if (buf.length === 0 || buf.length > maxBytes) {
    throw new Error('Ukuran file GLB hasil unduhan tidak valid.');
  }
  return buf;
}

async function cancelTextTo3DJob({ provider, externalJobId }) {
  if (provider === 'mock_async') {
    const entry = mockExternalJobs.get(externalJobId);
    if (entry) entry.cancelled = true;
    return { remoteCancelled: true, message: 'Tugas Text-to-3D dibatalkan.' };
  }
  return {
    remoteCancelled: false,
    message:
      'Provider eksternal tidak mendukung pembatalan jarak jauh; pelacakan lokal dihentikan dan hasil tidak akan disimpan ke katalog.',
  };
}

module.exports = {
  getActiveProviderName,
  getProviderInfo,
  validateDownloadOrigin,
  submitTextTo3DJob,
  pollTextTo3DJob,
  downloadTextTo3DGlb,
  cancelTextTo3DJob,
};
