const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');
const {
  MAX_GLB_BYTES,
  MAX_MESHES,
  MAX_PRIMITIVES_TOTAL,
  isAllowedDataUri,
  validateGlbFile,
} = require('../services/glbValidator');

const UPLOAD_SIZE_LIMITS = Object.freeze({
  image: 10 * 1024 * 1024, // 10 MB
  glb: MAX_GLB_BYTES,      // 20 MB
  gltf: 15 * 1024 * 1024,  // 15 MB
  dae: 15 * 1024 * 1024,   // 15 MB
  obj: 15 * 1024 * 1024,   // 15 MB
});

const MAX_OBJ_VERTICES = 300000;
const MAX_OBJ_FACES = 200000;
const MAX_GLTF_JSON_DEPTH = 32;

function exceedsJsonDepth(value, maxDepth, current = 0) {
  if (current > maxDepth) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (exceedsJsonDepth(value[i], maxDepth, current + 1)) return true;
    }
    return false;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    if (exceedsJsonDepth(value[keys[i]], maxDepth, current + 1)) return true;
  }
  return false;
}

/**
 * Parser boolean eksplisit (mencegah z.coerce.boolean() menganggap string "false" sebagai true).
 */
function zStrictBoolean(defaultValue = undefined) {
  const schema = z.preprocess((val) => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') {
      if (val === 1) return true;
      if (val === 0) return false;
      return val;
    }
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0') return false;
    }
    return val;
  }, z.boolean({ message: 'Nilai boolean tidak valid (gunakan true atau false).' }));

  return defaultValue !== undefined ? schema.optional().default(defaultValue) : schema.optional();
}

/**
 * Escape karakter wildcard SQL LIKE (%, _, \) dan batasi panjang teks pencarian.
 */
function escapeSqlLike(raw, maxLen = 120) {
  return String(raw || '')
    .trim()
    .slice(0, maxLen)
    .replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Validasi konten file (magic bytes / struktur aman) setelah diunggah oleh Multer.
 * Mengembalikan { ok: true } atau { ok: false, pesan: '...' }.
 */
function validateUploadedFileContent(filePath, kind) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, pesan: 'File unggahan tidak ditemukan.' };
  }

  const ext = path.extname(filePath).toLowerCase();
  const fileSize = fs.statSync(filePath).size;
  if (fileSize === 0) {
    return { ok: false, pesan: 'File unggahan kosong.' };
  }

  if (kind === 'image') {
    if (fileSize > UPLOAD_SIZE_LIMITS.image) {
      return { ok: false, pesan: 'Ukuran file gambar melebihi batas maksimum 10 MB.' };
    }
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);

    if (bytesRead < 4) {
      return { ok: false, pesan: 'File gambar rusak atau kosong.' };
    }
    const isPng =
      bytesRead >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isWebp =
      bytesRead >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP';

    if (ext === '.png' && !isPng) return { ok: false, pesan: 'Isi file bukan gambar PNG yang valid.' };
    if ((ext === '.jpg' || ext === '.jpeg') && !isJpeg) return { ok: false, pesan: 'Isi file bukan gambar JPEG yang valid.' };
    if (ext === '.webp' && !isWebp) return { ok: false, pesan: 'Isi file bukan gambar WebP yang valid.' };
    if (!isPng && !isJpeg && !isWebp) {
      return { ok: false, pesan: 'Signature konten gambar tidak valid (hanya PNG, JPEG, WebP).' };
    }
    return { ok: true };
  }

  if (kind === 'model_3d') {
    if (ext === '.glb') {
      if (fileSize > UPLOAD_SIZE_LIMITS.glb) {
        return { ok: false, pesan: 'Ukuran file GLB melebihi batas maksimum 20 MB.' };
      }
      // Gunakan validator biner GLB ketat (HIGH-04 + MED-06) dengan kompatibilitas katalog
      const glbCheck = validateGlbFile(filePath, { requireMaterials: false, requireNormals: false });
      if (!glbCheck.ok) {
        return { ok: false, pesan: glbCheck.errors[0] || 'File GLB tidak valid atau korup.' };
      }
      return { ok: true };
    }

    if (ext === '.gltf') {
      if (fileSize > UPLOAD_SIZE_LIMITS.gltf) {
        return { ok: false, pesan: 'Ukuran file glTF melebihi batas maksimum 15 MB.' };
      }
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        if (raw.includes('\0')) {
          return { ok: false, pesan: 'File glTF mengandung byte biner tidak valid.' };
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.asset || typeof parsed.asset !== 'object') {
          return { ok: false, pesan: 'Struktur JSON glTF tidak valid (properti asset tidak ditemukan).' };
        }
        if (exceedsJsonDepth(parsed, MAX_GLTF_JSON_DEPTH)) {
          return { ok: false, pesan: 'Struktur JSON glTF terlalu dalam dan tidak aman.' };
        }
        const meshes = Array.isArray(parsed.meshes) ? parsed.meshes : [];
        if (meshes.length > MAX_MESHES) {
          return { ok: false, pesan: `Jumlah mesh glTF melebihi batas maksimum (${MAX_MESHES}).` };
        }
        let primCount = 0;
        for (const m of meshes) {
          primCount += Array.isArray(m?.primitives) ? m.primitives.length : 0;
          if (primCount > MAX_PRIMITIVES_TOTAL) {
            return { ok: false, pesan: `Jumlah primitif glTF melebihi batas maksimum (${MAX_PRIMITIVES_TOTAL}).` };
          }
        }
        // Cek URI berbahaya & batasi data URI hanya ke MIME yang didukung
        const uris = [
          ...(Array.isArray(parsed.buffers) ? parsed.buffers.map((b) => b?.uri) : []),
          ...(Array.isArray(parsed.images) ? parsed.images.map((i) => i?.uri) : []),
        ].filter(Boolean);
        for (const u of uris) {
          const s = String(u).trim();
          if (s.toLowerCase().startsWith('data:')) {
            if (!isAllowedDataUri(s)) {
              return { ok: false, pesan: 'Tipe data URI pada file glTF tidak diizinkan.' };
            }
            continue;
          }
          if (/^(https?:|file:|javascript:|ftp:|vbscript:)/i.test(s) || s.includes('..') || s.startsWith('/') || s.includes('\\')) {
            return { ok: false, pesan: 'Referensi URI eksternal atau path traversal pada file glTF tidak diizinkan.' };
          }
        }
        return { ok: true };
      } catch {
        return { ok: false, pesan: 'File glTF bukan dokumen JSON yang valid.' };
      }
    }

    if (ext === '.dae') {
      if (fileSize > UPLOAD_SIZE_LIMITS.dae) {
        return { ok: false, pesan: 'Ukuran file DAE melebihi batas maksimum 15 MB.' };
      }
      const rawBuf = fs.readFileSync(filePath);
      if (rawBuf.includes(0x00)) {
        return { ok: false, pesan: 'File DAE harus berupa XML teks valid (bukan binary).' };
      }
      const text = rawBuf.toString('utf8');
      if (!text.includes('<COLLADA') && !text.includes('<?xml')) {
        return { ok: false, pesan: 'Isi file DAE bukan dokumen XML COLLADA yang valid.' };
      }
      // Cegah XXE, DTD/Entity injection, script injection, dan referensi jaringan eksternal
      if (/<!\s*(DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i.test(text)) {
        return { ok: false, pesan: 'Deklarasi DOCTYPE/ENTITY XML pada file DAE tidak diizinkan.' };
      }
      if (/<\s*script\b|javascript\s*:/i.test(text)) {
        return { ok: false, pesan: 'Konten skrip berbahaya pada file DAE tidak diizinkan.' };
      }
      if (/<init_from[^>]*>\s*(https?:|file:|ftp:)/i.test(text) || /\b(?:href|src)\s*=\s*["']\s*(https?:|file:|ftp:|javascript:)/i.test(text)) {
        return { ok: false, pesan: 'Referensi sumber daya jaringan eksternal pada file DAE tidak diizinkan.' };
      }
      return { ok: true };
    }

    if (ext === '.obj') {
      if (fileSize > UPLOAD_SIZE_LIMITS.obj) {
        return { ok: false, pesan: 'Ukuran file OBJ melebihi batas maksimum 15 MB.' };
      }
      const rawBuf = fs.readFileSync(filePath);
      if (rawBuf.includes(0x00)) {
        return { ok: false, pesan: 'File OBJ harus berupa teks valid (bukan binary).' };
      }
      const text = rawBuf.toString('utf8');
      const lines = text.split(/\r?\n/);
      let vertexCount = 0;
      let faceCount = 0;
      let validObjDirectives = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i].trim();
        if (!line || line.startsWith('#')) continue;
        const token = line.split(/\s+/, 1)[0];
        if (token === 'v') {
          vertexCount += 1;
          validObjDirectives += 1;
          if (vertexCount > MAX_OBJ_VERTICES) {
            return { ok: false, pesan: `Jumlah vertex OBJ melebihi batas maksimum (${MAX_OBJ_VERTICES}).` };
          }
        } else if (token === 'f' || token === 'l' || token === 'p') {
          faceCount += 1;
          validObjDirectives += 1;
          if (faceCount > MAX_OBJ_FACES) {
            return { ok: false, pesan: `Jumlah face/geometri OBJ melebihi batas maksimum (${MAX_OBJ_FACES}).` };
          }
        } else if (token === 'mtllib') {
          const ref = line.slice(6).trim();
          if (ref.includes('..') || ref.startsWith('/') || ref.includes('\\') || /^(https?:|file:|ftp:)/i.test(ref)) {
            return { ok: false, pesan: 'Referensi mtllib eksternal atau path traversal pada file OBJ tidak diizinkan.' };
          }
          validObjDirectives += 1;
        } else if (['vt', 'vn', 'vp', 'g', 'o', 's', 'usemtl'].includes(token)) {
          validObjDirectives += 1;
        }
      }

      if (vertexCount === 0 || faceCount === 0 || validObjDirectives === 0) {
        return { ok: false, pesan: 'Isi file OBJ tidak memiliki geometri vertex dan face yang valid.' };
      }
      return { ok: true };
    }

    return { ok: false, pesan: 'Format model 3D tidak didukung.' };
  }

  return { ok: false, pesan: 'Jenis file tidak dikenal.' };
}

module.exports = {
  UPLOAD_SIZE_LIMITS,
  MAX_OBJ_VERTICES,
  MAX_OBJ_FACES,
  zStrictBoolean,
  escapeSqlLike,
  validateUploadedFileContent,
};
