/**
 * Strict binary GLTF 2.0 (.glb) & PNG asset validator for AI-generated decorations.
 * Ensures no corrupt, empty, degenerate, NaN, oversized, or externally-linked model
 * can reach `completed_review` or Katalog Saya.
 */
const fs = require('node:fs');

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942;  // 'BIN\0'
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const MAX_GLB_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_PNG_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TRIANGLES = 150000;
const MAX_VERTICES = 300000;
const MAX_MESHES = 500;
const MAX_PRIMITIVES_TOTAL = 2000;
const MAX_BUFFER_VIEWS = 2000;
const MAX_ACCESSORS = 4000;
const MIN_EXTENT_M = 0.005; // 0.5 cm minimum non-degenerate dimension
const MAX_EXTENT_M = 100;   // 100 m maximum sanity bound

const ALLOWED_DATA_URI_PREFIXES = [
  'data:application/octet-stream;base64,',
  'data:application/gltf-buffer;base64,',
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/webp;base64,',
];

const COMPONENT_BYTE_SIZES = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};

const TYPE_COMPONENTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

function isAllowedDataUri(uri) {
  const lower = String(uri || '').trim().toLowerCase();
  return ALLOWED_DATA_URI_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function hasUnsafeExternalUri(uri) {
  if (!uri || typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith('data:')) {
    return !isAllowedDataUri(trimmed);
  }
  return true; // Reject external http(s), file://, relative paths, etc.
}

function isValidNonNegativeInt(val) {
  return Number.isInteger(val) && val >= 0;
}

function validateVec3FloatStride(rawStride) {
  if (rawStride === undefined || rawStride === null) {
    return { valid: true, stride: 12 };
  }
  if (!Number.isInteger(rawStride) || rawStride < 12 || rawStride > 252 || rawStride % 4 !== 0) {
    return { valid: false, stride: 0 };
  }
  return { valid: true, stride: rawStride };
}

function validateGlbBuffer(buf, options = {}) {
  const requireMaterials = options.requireMaterials !== false;
  const requireNormals = options.requireNormals !== false;
  try {
    return validateGlbBufferInternal(buf, { requireMaterials, requireNormals });
  } catch {
    return { ok: false, errors: ['Struktur biner file GLB tidak valid atau korup.'] };
  }
}

function validateGlbBufferInternal(buf, { requireMaterials, requireNormals }) {
  const errors = [];
  if (!Buffer.isBuffer(buf) || buf.length < 28) {
    return { ok: false, errors: ['File GLB kosong atau terlalu kecil untuk header glTF 2.0.'] };
  }
  if (buf.length > MAX_GLB_BYTES) {
    return { ok: false, errors: [`Ukuran file GLB melebihi batas maksimum ${MAX_GLB_BYTES / (1024 * 1024)} MB.`] };
  }

  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLen = buf.readUInt32LE(8);

  if (magic !== GLB_MAGIC) {
    return { ok: false, errors: ['Signature header GLB tidak valid (bukan format biner glTF).'] };
  }
  if (version !== GLB_VERSION) {
    return { ok: false, errors: [`Versi glTF tidak didukung (${version}); hanya glTF 2.0 yang diizinkan.`] };
  }
  if (declaredLen !== buf.length) {
    return { ok: false, errors: ['Panjang byte file GLB tidak sesuai header (file korup atau terpotong).'] };
  }

  // Parse chunks
  let offset = 12;
  let jsonChunk = null;
  let binChunk = null;

  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    offset += 8;
    if (chunkLen > buf.length - offset) {
      return { ok: false, errors: ['Chunk biner GLB terpotong melebihi ukuran file.'] };
    }
    const slice = buf.subarray(offset, offset + chunkLen);
    if (chunkType === CHUNK_JSON && !jsonChunk) {
      jsonChunk = slice;
    } else if (chunkType === CHUNK_BIN && !binChunk) {
      binChunk = slice;
    }
    offset += chunkLen;
  }

  if (!jsonChunk) {
    return { ok: false, errors: ['Chunk JSON glTF tidak ditemukan.'] };
  }
  if (!binChunk || binChunk.length === 0) {
    return { ok: false, errors: ['Chunk BIN geometri glTF kosong atau tidak ditemukan.'] };
  }

  let gltf;
  try {
    gltf = JSON.parse(jsonChunk.toString('utf8').replace(/\0+$/, ''));
  } catch {
    return { ok: false, errors: ['Struktur JSON internal GLB rusak dan tidak dapat dibaca.'] };
  }
  if (!gltf || typeof gltf !== 'object' || Array.isArray(gltf)) {
    return { ok: false, errors: ['Struktur JSON internal GLB tidak valid.'] };
  }

  // Reject external or unsupported data URI buffer/image references
  for (const b of gltf.buffers || []) {
    if (hasUnsafeExternalUri(b?.uri)) {
      errors.push('Model GLB mengandung referensi buffer eksternal atau data URI yang tidak diizinkan.');
    }
  }
  for (const img of gltf.images || []) {
    if (hasUnsafeExternalUri(img?.uri)) {
      errors.push('Model GLB mengandung referensi tekstur/gambar eksternal atau data URI yang tidak diizinkan.');
    }
  }

  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
  const materials = Array.isArray(gltf.materials) ? gltf.materials : [];

  if (meshes.length === 0) {
    errors.push('Model GLB tidak memiliki mesh/geometri.');
  }
  if (meshes.length > MAX_MESHES) {
    errors.push(`Jumlah mesh (${meshes.length}) melebihi batas maksimum (${MAX_MESHES}).`);
  }
  if (bufferViews.length > MAX_BUFFER_VIEWS) {
    errors.push(`Jumlah bufferView (${bufferViews.length}) melebihi batas maksimum (${MAX_BUFFER_VIEWS}).`);
  }
  if (accessors.length > MAX_ACCESSORS) {
    errors.push(`Jumlah accessor (${accessors.length}) melebihi batas maksimum (${MAX_ACCESSORS}).`);
  }
  if (requireMaterials && materials.length === 0) {
    errors.push('Model GLB tidak memiliki definisi material.');
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Validasi awal seluruh bufferView agar offset dan panjang selalu valid dalam chunk BIN
  for (let i = 0; i < bufferViews.length; i += 1) {
    const bv = bufferViews[i];
    const bvOffset = bv?.byteOffset === undefined ? 0 : bv.byteOffset;
    const bvLength = bv?.byteLength;
    if (!isValidNonNegativeInt(bvOffset) || !Number.isInteger(bvLength) || bvLength < 0 || bvOffset + bvLength > binChunk.length) {
      return { ok: false, errors: ['BufferView GLB memiliki byteOffset atau byteLength di luar batas chunk BIN.'] };
    }
    if (bv?.byteStride !== undefined && (!Number.isInteger(bv.byteStride) || bv.byteStride < 4 || bv.byteStride > 252 || bv.byteStride % 4 !== 0)) {
      return { ok: false, errors: ['BufferView GLB memiliki byteStride tidak valid.'] };
    }
  }

  let totalVertices = 0;
  let totalTriangles = 0;
  let totalPrimitives = 0;
  let hasNormals = false;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (const mesh of meshes) {
    const primitives = Array.isArray(mesh?.primitives) ? mesh.primitives : [];
    for (const prim of primitives) {
      totalPrimitives += 1;
      if (totalPrimitives > MAX_PRIMITIVES_TOTAL) {
        return { ok: false, errors: [`Jumlah primitif mesh melebihi batas maksimum (${MAX_PRIMITIVES_TOTAL}).`] };
      }

      const attrs = prim?.attributes || {};
      if (attrs.POSITION === undefined) {
        errors.push('Primitif mesh tidak memiliki atribut POSITION.');
        continue;
      }
      const posAcc = accessors[attrs.POSITION];
      if (
        !posAcc ||
        posAcc.type !== 'VEC3' ||
        posAcc.componentType !== 5126 ||
        !Number.isInteger(posAcc.count) ||
        posAcc.count <= 0
      ) {
        errors.push('Accessor POSITION tidak valid (wajib FLOAT VEC3 tidak kosong).');
        continue;
      }
      const posBv = bufferViews[posAcc.bufferView];
      if (!posBv) {
        errors.push('BufferView untuk POSITION tidak ditemukan.');
        continue;
      }
      const posBvOffset = posBv.byteOffset === undefined ? 0 : posBv.byteOffset;
      const posAccOffset = posAcc.byteOffset === undefined ? 0 : posAcc.byteOffset;
      if (!isValidNonNegativeInt(posBvOffset) || !isValidNonNegativeInt(posAccOffset)) {
        errors.push('Offset byte POSITION tidak valid (harus bilangan bulat non-negatif).');
        continue;
      }
      const strideCheck = validateVec3FloatStride(posBv.byteStride);
      if (!strideCheck.valid) {
        errors.push('byteStride POSITION tidak valid (harus kelipatan 4 antara 12 dan 252).');
        continue;
      }
      const stride = strideCheck.stride;
      const startByte = posBvOffset + posAccOffset;
      const bvEnd = posBvOffset + posBv.byteLength;
      const requiredEnd = startByte + (posAcc.count - 1) * stride + 12;
      if (startByte < posBvOffset || requiredEnd > bvEnd || requiredEnd > binChunk.length) {
        errors.push('Buffer POSITION melewati batas bufferView atau chunk BIN.');
        continue;
      }

      // Periksa batas vertex SEBELUM loop pembacaan untuk mencegah CPU DoS melalui referensi berulang
      totalVertices += posAcc.count;
      if (totalVertices > MAX_VERTICES) {
        return { ok: false, errors: [`Jumlah vertex melebihi batas maksimum (${MAX_VERTICES}).`] };
      }

      for (let i = 0; i < posAcc.count; i += 1) {
        const base = startByte + i * stride;
        const x = binChunk.readFloatLE(base);
        const y = binChunk.readFloatLE(base + 4);
        const z = binChunk.readFloatLE(base + 8);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          errors.push('Koordinat vertex mengandung nilai NaN atau Infinity.');
          break;
        }
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }

      // Validate NORMAL accessor if present
      if (attrs.NORMAL !== undefined) {
        const normAcc = accessors[attrs.NORMAL];
        const normBv = normAcc ? bufferViews[normAcc.bufferView] : null;
        if (
          normAcc &&
          normBv &&
          normAcc.type === 'VEC3' &&
          normAcc.componentType === 5126 &&
          Number.isInteger(normAcc.count) &&
          normAcc.count > 0
        ) {
          const nBvOffset = normBv.byteOffset === undefined ? 0 : normBv.byteOffset;
          const nAccOffset = normAcc.byteOffset === undefined ? 0 : normAcc.byteOffset;
          const nStrideCheck = validateVec3FloatStride(normBv.byteStride);
          if (!isValidNonNegativeInt(nBvOffset) || !isValidNonNegativeInt(nAccOffset) || !nStrideCheck.valid) {
            errors.push('Offset atau byteStride NORMAL tidak valid.');
          } else {
            const nStart = nBvOffset + nAccOffset;
            const nBvEnd = nBvOffset + normBv.byteLength;
            const nEnd = nStart + (normAcc.count - 1) * nStrideCheck.stride + 12;
            if (nStart >= nBvOffset && nEnd <= nBvEnd && nEnd <= binChunk.length) {
              hasNormals = true;
            } else {
              errors.push('Buffer NORMAL melewati batas chunk BIN.');
            }
          }
        } else {
          errors.push('Accessor NORMAL tidak valid.');
        }
      }

      // Validate indices accessor if present & count triangles incrementally
      if (prim.indices !== undefined) {
        const idxAcc = accessors[prim.indices];
        const idxBv = idxAcc ? bufferViews[idxAcc.bufferView] : null;
        const compBytes = idxAcc ? COMPONENT_BYTE_SIZES[idxAcc.componentType] : 0;
        if (
          !idxAcc ||
          !idxBv ||
          !compBytes ||
          idxAcc.type !== 'SCALAR' ||
          !Number.isInteger(idxAcc.count) ||
          idxAcc.count <= 0
        ) {
          errors.push('Accessor indices tidak valid.');
        } else {
          const iBvOffset = idxBv.byteOffset === undefined ? 0 : idxBv.byteOffset;
          const iAccOffset = idxAcc.byteOffset === undefined ? 0 : idxAcc.byteOffset;
          if (!isValidNonNegativeInt(iBvOffset) || !isValidNonNegativeInt(iAccOffset)) {
            errors.push('Offset byte indices tidak valid.');
          } else {
            const iStart = iBvOffset + iAccOffset;
            const iBvEnd = iBvOffset + idxBv.byteLength;
            const iEnd = iStart + idxAcc.count * compBytes;
            if (iStart < iBvOffset || iEnd > iBvEnd || iEnd > binChunk.length) {
              errors.push('Buffer indices melewati batas chunk BIN.');
            } else {
              totalTriangles += Math.floor(idxAcc.count / 3);
            }
          }
        }
      } else {
        totalTriangles += Math.floor(posAcc.count / 3);
      }

      if (totalTriangles > MAX_TRIANGLES) {
        return { ok: false, errors: [`Jumlah poligon (${totalTriangles}) melebihi batas maksimum (${MAX_TRIANGLES}).`] };
      }
    }
  }

  if (totalVertices === 0 || totalTriangles === 0) {
    errors.push('Model GLB tidak memiliki vertex atau segitiga yang valid.');
  }
  if (requireNormals && !hasNormals) {
    errors.push('Model GLB tidak memiliki normal vertex yang valid.');
  }
  if (totalTriangles > MAX_TRIANGLES) {
    errors.push(`Jumlah poligon (${totalTriangles}) melebihi batas maksimum (${MAX_TRIANGLES}).`);
  }

  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;
  if (
    !Number.isFinite(sizeX) ||
    !Number.isFinite(sizeY) ||
    !Number.isFinite(sizeZ) ||
    sizeX < MIN_EXTENT_M ||
    sizeY < MIN_EXTENT_M ||
    sizeZ < MIN_EXTENT_M
  ) {
    errors.push('Bounding box model 3D terlalu kecil atau degenerasi (nol).');
  }
  if (sizeX > MAX_EXTENT_M || sizeY > MAX_EXTENT_M || sizeZ > MAX_EXTENT_M) {
    errors.push('Bounding box model 3D melebihi batas skala aman.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    metrics: {
      bytes: buf.length,
      meshCount: meshes.length,
      materialCount: materials.length,
      vertexCount: totalVertices,
      triangleCount: totalTriangles,
      hasNormals,
      boundsMeters: {
        width: Number(sizeX.toFixed(3)),
        height: Number(sizeY.toFixed(3)),
        depth: Number(sizeZ.toFixed(3)),
      },
    },
  };
}

function validatePngBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) {
    return { ok: false, errors: ['File PNG kosong atau terlalu kecil.'] };
  }
  if (buf.length > MAX_PNG_BYTES) {
    return { ok: false, errors: ['Ukuran file PNG melebihi batas maksimum 10 MB.'] };
  }
  if (!buf.subarray(0, 8).equals(PNG_SIG)) {
    return { ok: false, errors: ['Signature header file bukan PNG yang valid.'] };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height || width > 4096 || height > 4096) {
    return { ok: false, errors: ['Dimensi gambar PNG tidak valid.'] };
  }
  return { ok: true, errors: [], metrics: { bytes: buf.length, width, height } };
}

function validateGlbFile(filePath, options = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, errors: ['File GLB tidak ditemukan di penyimpanan.'] };
  }
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_GLB_BYTES) {
    return { ok: false, errors: [`Ukuran file GLB melebihi batas maksimum ${MAX_GLB_BYTES / (1024 * 1024)} MB.`] };
  }
  return validateGlbBuffer(fs.readFileSync(filePath), options);
}

module.exports = {
  MAX_GLB_BYTES,
  MAX_PNG_BYTES,
  MAX_TRIANGLES,
  MAX_VERTICES,
  MAX_MESHES,
  MAX_PRIMITIVES_TOTAL,
  ALLOWED_DATA_URI_PREFIXES,
  isAllowedDataUri,
  validateGlbBuffer,
  validateGlbFile,
  validatePngBuffer,
};
