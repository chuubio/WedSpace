/**
 * Pluggable Storage Adapter for WedSpace Uploads & 3D Library Assets.
 * - Default (`STORAGE_DRIVER=local` or unset): preserves 100% existing local filesystem behavior under `uploads/`.
 * - Optional (`STORAGE_DRIVER=s3`): stores and retrieves private/public media via S3-compatible Railway Bucket
 *   while keeping all authorization checks inside Express (`mediaAkses.js`, `aiGeneration.js`).
 */
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_UPLOADS_ROOT = path.resolve(__dirname, '..', '..', 'uploads');

function normalizeStorageKey(rawKey) {
  const key = String(rawKey || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!key || key.includes('\0') || key.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
    const err = new Error('Storage key tidak valid (path traversal ditolak).');
    err.code = 'INVALID_STORAGE_KEY';
    err.status = 400;
    throw err;
  }
  return key;
}

function resolveStorageDriver(envSource = process.env) {
  const driver = String(envSource.STORAGE_DRIVER || 'local').trim().toLowerCase();
  if (driver !== 'local' && driver !== 's3') {
    const err = new Error(`STORAGE_DRIVER tidak didukung: ${driver} (gunakan "local" atau "s3").`);
    err.code = 'INVALID_STORAGE_DRIVER';
    err.status = 500;
    throw err;
  }
  return driver;
}

function createStorageAdapter({ envSource = process.env, localRoot = DEFAULT_UPLOADS_ROOT, s3Client = null } = {}) {
  const driver = resolveStorageDriver(envSource);
  const resolvedRoot = path.resolve(localRoot);

  if (driver === 'local') {
    const resolveLocalPath = (key) => {
      const safeKey = normalizeStorageKey(key);
      const fullPath = path.resolve(resolvedRoot, safeKey);
      if (!fullPath.startsWith(resolvedRoot + path.sep)) {
        const err = new Error('Path keluar dari direktori uploads.');
        err.code = 'PATH_TRAVERSAL_BLOCKED';
        err.status = 400;
        throw err;
      }
      return fullPath;
    };

    return {
      driver: 'local',
      async putObject(key, buffer) {
        const fullPath = resolveLocalPath(key);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, buffer);
        return { key: normalizeStorageKey(key), size: buffer.length };
      },
      async getObjectBuffer(key) {
        const fullPath = resolveLocalPath(key);
        if (!fs.existsSync(fullPath)) return null;
        return fs.readFileSync(fullPath);
      },
      async exists(key) {
        const fullPath = resolveLocalPath(key);
        return fs.existsSync(fullPath);
      },
      async deleteObject(key) {
        const fullPath = resolveLocalPath(key);
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
        return true;
      },
    };
  }

  // S3 / Railway Bucket driver (fail-closed if required env vars missing when no mock client injected)
  const bucket = String(envSource.S3_BUCKET || envSource.BUCKET_NAME || '').trim();
  const endpoint = String(envSource.S3_ENDPOINT || envSource.BUCKET_ENDPOINT || '').trim();
  if (!bucket) {
    const err = new Error('S3_BUCKET / BUCKET_NAME wajib diisi saat STORAGE_DRIVER=s3.');
    err.code = 'S3_CONFIG_MISSING';
    err.status = 500;
    throw err;
  }

  if (!s3Client) {
    // Lazy require so local dev without @aws-sdk/client-s3 keeps working untouched
    const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
    const client = new S3Client({
      region: String(envSource.S3_REGION || envSource.BUCKET_REGION || 'auto').trim(),
      endpoint: endpoint || undefined,
      forcePathStyle: String(envSource.S3_FORCE_PATH_STYLE || 'true').trim().toLowerCase() !== 'false',
      credentials: {
        accessKeyId: String(envSource.S3_ACCESS_KEY_ID || envSource.BUCKET_ACCESS_KEY_ID || '').trim(),
        secretAccessKey: String(envSource.S3_SECRET_ACCESS_KEY || envSource.BUCKET_SECRET_ACCESS_KEY || '').trim(),
      },
    });
    s3Client = {
      async put({ Bucket, Key, Body, ContentType }) {
        await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }));
      },
      async get({ Bucket, Key }) {
        try {
          const out = await client.send(new GetObjectCommand({ Bucket, Key }));
          const chunks = [];
          for await (const ch of out.Body) chunks.push(Buffer.from(ch));
          return Buffer.concat(chunks);
        } catch (err) {
          if (err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) return null;
          throw err;
        }
      },
      async head({ Bucket, Key }) {
        try {
          await client.send(new HeadObjectCommand({ Bucket, Key }));
          return true;
        } catch {
          return false;
        }
      },
      async del({ Bucket, Key }) {
        await client.send(new DeleteObjectCommand({ Bucket, Key }));
      },
    };
  }

  return {
    driver: 's3',
    bucket,
    async putObject(key, buffer, contentType = 'application/octet-stream') {
      const safeKey = normalizeStorageKey(key);
      await s3Client.put({ Bucket: bucket, Key: safeKey, Body: buffer, ContentType: contentType });
      return { key: safeKey, size: buffer.length };
    },
    async getObjectBuffer(key) {
      const safeKey = normalizeStorageKey(key);
      return s3Client.get({ Bucket: bucket, Key: safeKey });
    },
    async exists(key) {
      const safeKey = normalizeStorageKey(key);
      return s3Client.head({ Bucket: bucket, Key: safeKey });
    },
    async deleteObject(key) {
      const safeKey = normalizeStorageKey(key);
      await s3Client.del({ Bucket: bucket, Key: safeKey });
      return true;
    },
  };
}

module.exports = {
  normalizeStorageKey,
  resolveStorageDriver,
  createStorageAdapter,
};
