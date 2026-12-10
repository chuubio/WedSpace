const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { Decoration, User, Model3DLibrary } = require('../models');
const { validateUploadedFileContent } = require('../utils/validation');

const UPLOADS_GAMBAR_DIR = path.join(__dirname, '..', '..', 'uploads', 'gambar');
const UPLOADS_MODEL_DIR = path.join(__dirname, '..', '..', 'uploads', 'model');
const MAX_GENERATED_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

for (const dir of [UPLOADS_GAMBAR_DIR, UPLOADS_MODEL_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

// =========================================================================
// COLOR UTILITIES
// =========================================================================

const CATEGORY_DEFAULT_COLORS = {
  pelaminan: ['#F3ECE0', '#D4AF37'],
  backdrop: ['#F3ECE0', '#C99789'],
  photobooth: ['#EFE7DD', '#7F1125'],
  meja: ['#F5EFE6', '#8B5A2B'],
  kursi: ['#FAF6F0', '#D4AF37'],
  sofa: ['#EFE6DC', '#7F1125'],
  bunga: ['#E8A0B0', '#4F7942'],
  lighting: ['#FFF6D6', '#D4AF37'],
  karpet: ['#7F1125', '#D4AF37'],
  'welcome sign': ['#FAF5EE', '#8B5A2B'],
  aksesoris: ['#EAE0D5', '#B59458'],
};

function parseHexColor(hex, fallback = [0.85, 0.78, 0.7]) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255,
    ];
  }
  return fallback;
}

function rgbFloatToBytes(rgb) {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * 255))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * 255))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * 255))),
  ];
}

function resolveCategoryPalette(kategori, colorHex) {
  const key = String(kategori || '').trim().toLowerCase();
  let pair = CATEGORY_DEFAULT_COLORS.aksesoris;
  for (const [k, v] of Object.entries(CATEGORY_DEFAULT_COLORS)) {
    if (key.includes(k)) {
      pair = v;
      break;
    }
  }
  const primary = colorHex ? parseHexColor(colorHex, parseHexColor(pair[0])) : parseHexColor(pair[0]);
  const accent = parseHexColor(pair[1]);
  return { primary, accent };
}

// =========================================================================
// GENUINE BINARY GLTF 2.0 (.GLB) PROCEDURAL MESH GENERATOR
// =========================================================================

/**
 * Adds a box (centered at cx, cy, cz with size sx, sy, sz) into mutable geometry arrays.
 */
function appendBox(geom, cx, cy, cz, sx, sy, sz) {
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const baseVertex = geom.positions.length / 3;

  const faces = [
    // +Z front
    { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    // -Z back
    { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    // +X right
    { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    // -X left
    { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    // +Y top
    { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    // -Y bottom
    { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
  ];

  let vOffset = baseVertex;
  for (const face of faces) {
    for (const [vx, vy, vz] of face.v) {
      geom.positions.push(cx + vx, cy + vy, cz + vz);
      geom.normals.push(face.n[0], face.n[1], face.n[2]);
    }
    geom.indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
    vOffset += 4;
  }
}

/**
 * Builds category-aware parametric 3D wedding asset geometry in meters.
 * Bottom sits at y = 0, centered on X and Z.
 */
function buildParametricParts(kategori, wM, hM, dM) {
  const key = String(kategori || '').toLowerCase();
  const primary = { positions: [], normals: [], indices: [] };
  const accent = { positions: [], normals: [], indices: [] };

  if (/(pelaminan|backdrop|panggung|stage)/.test(key)) {
    const stageH = Math.min(0.42, hM * 0.18);
    // Raised stage deck
    appendBox(primary, 0, stageH / 2, 0, wM, stageH, dM);
    // Main rear backdrop panel
    const wallD = Math.min(0.24, dM * 0.18);
    const wallH = Math.max(0.5, hM - stageH);
    appendBox(primary, 0, stageH + wallH / 2, -dM / 2 + wallD / 2, wM * 0.92, wallH, wallD);
    // Left & right accent pillars + crown trim
    const pillarW = Math.min(0.28, wM * 0.08);
    appendBox(accent, -wM * 0.44, stageH + wallH / 2, -dM / 2 + wallD * 0.85, pillarW, wallH, wallD * 1.2);
    appendBox(accent, wM * 0.44, stageH + wallH / 2, -dM / 2 + wallD * 0.85, pillarW, wallH, wallD * 1.2);
    appendBox(accent, 0, stageH + wallH - 0.08, -dM / 2 + wallD * 0.85, wM * 0.94, 0.16, wallD * 1.25);
  } else if (/(photobooth|gapura|arch|gazebo|gerbang)/.test(key)) {
    const colW = Math.min(0.26, wM * 0.14);
    const colD = Math.min(0.26, dM * 0.35);
    const topH = Math.min(0.32, hM * 0.16);
    const baseH = Math.min(0.12, hM * 0.06);
    // Base plinths
    appendBox(accent, -wM / 2 + colW / 2, baseH / 2, 0, colW * 1.3, baseH, Math.min(dM, colD * 1.4));
    appendBox(accent, wM / 2 - colW / 2, baseH / 2, 0, colW * 1.3, baseH, Math.min(dM, colD * 1.4));
    // Left & right columns
    const colH = Math.max(0.4, hM - topH - baseH);
    appendBox(primary, -wM / 2 + colW / 2, baseH + colH / 2, 0, colW, colH, colD);
    appendBox(primary, wM / 2 - colW / 2, baseH + colH / 2, 0, colW, colH, colD);
    // Top lintel / arch crown
    appendBox(accent, 0, hM - topH / 2, 0, wM, topH, Math.min(dM, colD * 1.3));
  } else if (/(meja|buffet|prasmanan|table)/.test(key)) {
    const topH = Math.min(0.08, hM * 0.12);
    const legH = Math.max(0.1, hM - topH);
    const legW = Math.min(0.08, Math.min(wM, dM) * 0.1);
    appendBox(primary, 0, hM - topH / 2, 0, wM, topH, dM);
    const ox = Math.max(0, wM / 2 - legW * 1.2);
    const oz = Math.max(0, dM / 2 - legW * 1.2);
    appendBox(accent, -ox, legH / 2, -oz, legW, legH, legW);
    appendBox(accent, ox, legH / 2, -oz, legW, legH, legW);
    appendBox(accent, -ox, legH / 2, oz, legW, legH, legW);
    appendBox(accent, ox, legH / 2, oz, legW, legH, legW);
  } else if (/(kursi|chair|sofa|bangku)/.test(key)) {
    const seatH = hM * 0.45;
    const seatThick = Math.min(0.12, hM * 0.14);
    const backThick = Math.min(0.12, dM * 0.18);
    const legW = Math.min(0.06, Math.min(wM, dM) * 0.12);
    // Seat cushion
    appendBox(primary, 0, seatH - seatThick / 2, 0, wM, seatThick, dM);
    // Backrest
    const backH = Math.max(0.2, hM - seatH);
    appendBox(primary, 0, seatH + backH / 2, -dM / 2 + backThick / 2, wM, backH, backThick);
    // 4 legs
    const legH = Math.max(0.08, seatH - seatThick);
    const ox = Math.max(0, wM / 2 - legW);
    const oz = Math.max(0, dM / 2 - legW);
    appendBox(accent, -ox, legH / 2, -oz, legW, legH, legW);
    appendBox(accent, ox, legH / 2, -oz, legW, legH, legW);
    appendBox(accent, -ox, legH / 2, oz, legW, legH, legW);
    appendBox(accent, ox, legH / 2, oz, legW, legH, legW);
  } else if (/(bunga|flower|floral|vas|standing)/.test(key)) {
    const pedH = hM * 0.62;
    const crownH = hM - pedH;
    appendBox(accent, 0, 0.05, 0, wM * 0.55, 0.1, dM * 0.55);
    appendBox(accent, 0, pedH / 2, 0, wM * 0.22, pedH, dM * 0.22);
    appendBox(primary, 0, pedH + crownH * 0.42, 0, wM * 0.85, crownH * 0.72, dM * 0.85);
    appendBox(primary, 0, pedH + crownH * 0.82, 0, wM * 0.52, crownH * 0.36, dM * 0.52);
  } else if (/(lampu|lighting|chandelier)/.test(key)) {
    const baseH = Math.min(0.1, hM * 0.06);
    const headH = Math.min(0.35, hM * 0.2);
    const poleH = Math.max(0.2, hM - baseH - headH);
    appendBox(accent, 0, baseH / 2, 0, wM * 0.65, baseH, dM * 0.65);
    appendBox(accent, 0, baseH + poleH / 2, 0, Math.min(0.1, wM * 0.12), poleH, Math.min(0.1, dM * 0.12));
    appendBox(primary, 0, hM - headH / 2, 0, wM * 0.85, headH, dM * 0.85);
  } else if (/(karpet|aisle|runner)/.test(key)) {
    const h = Math.max(0.02, Math.min(0.06, hM));
    appendBox(primary, 0, h / 2, 0, wM, h, dM);
    appendBox(accent, 0, h + 0.004, 0, wM * 0.9, 0.008, dM * 0.82);
  } else if (/(welcome|sign|papan)/.test(key)) {
    const legH = hM * 0.55;
    const boardH = hM * 0.52;
    const boardD = Math.min(0.08, dM * 0.25);
    appendBox(accent, -wM * 0.3, legH / 2, 0, 0.05, legH, 0.05);
    appendBox(accent, wM * 0.3, legH / 2, 0, 0.05, legH, 0.05);
    appendBox(primary, 0, hM - boardH / 2, 0, wM * 0.88, boardH, boardD);
  } else {
    // Decorative pedestal + main showcase form
    const plinthH = Math.min(0.2, hM * 0.18);
    const bodyH = Math.max(0.15, hM - plinthH);
    appendBox(accent, 0, plinthH / 2, 0, wM, plinthH, dM);
    appendBox(primary, 0, plinthH + bodyH / 2, 0, wM * 0.84, bodyH, dM * 0.84);
  }

  return { primary, accent };
}

function pad4(buf, padByte = 0x00) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, padByte)]);
}

function computeMinMaxVec3(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i] < min[0]) min[0] = positions[i];
    if (positions[i] > max[0]) max[0] = positions[i];
    if (positions[i + 1] < min[1]) min[1] = positions[i + 1];
    if (positions[i + 1] > max[1]) max[1] = positions[i + 1];
    if (positions[i + 2] < min[2]) min[2] = positions[i + 2];
    if (positions[i + 2] > max[2]) max[2] = positions[i + 2];
  }
  return { min, max };
}

function generateProceduralGlbBuffer({
  name = 'CustomAsset',
  kategori = 'Aksesoris',
  panjangCm = 150,
  lebarCm = 100,
  tinggiCm = 150,
  colorHex = null,
}) {
  const wM = Math.max(0.2, Math.min(20, Number(panjangCm || 150) / 100));
  const dM = Math.max(0.2, Math.min(20, Number(lebarCm || 100) / 100));
  const hM = Math.max(0.03, Math.min(8, Number(tinggiCm || 150) / 100));

  const { primary, accent } = buildParametricParts(kategori, wM, hM, dM);
  const palette = resolveCategoryPalette(kategori, colorHex);

  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  const primitives = [];
  let byteOffset = 0;

  const pushChunk = (typedArray, target) => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const padded = pad4(raw, 0x00);
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.byteLength,
      ...(target ? { target } : {}),
    });
    chunks.push(padded);
    byteOffset += padded.byteLength;
    return viewIndex;
  };

  const addPrimitive = (geom, materialIndex) => {
    if (!geom.positions.length || !geom.indices.length) return;
    const posArr = new Float32Array(geom.positions);
    const normArr = new Float32Array(geom.normals);
    const idxArr = new Uint16Array(geom.indices);

    const posView = pushChunk(posArr, 34962); // ARRAY_BUFFER
    const normView = pushChunk(normArr, 34962);
    const idxView = pushChunk(idxArr, 34963); // ELEMENT_ARRAY_BUFFER

    const { min, max } = computeMinMaxVec3(geom.positions);

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126, // FLOAT
      count: posArr.length / 3,
      type: 'VEC3',
      min,
      max,
    });

    const normAcc = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126, // FLOAT
      count: normArr.length / 3,
      type: 'VEC3',
    });

    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5123, // UNSIGNED_SHORT
      count: idxArr.length,
      type: 'SCALAR',
    });

    primitives.push({
      attributes: {
        POSITION: posAcc,
        NORMAL: normAcc,
      },
      indices: idxAcc,
      material: materialIndex,
    });
  };

  addPrimitive(primary, 0);
  addPrimitive(accent, 1);

  const binBuffer = Buffer.concat(chunks);

  const gltf = {
    asset: {
      version: '2.0',
      generator: 'WedSpace-Parametric-GLB-Generator',
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: String(name || 'CustomAsset').slice(0, 80), mesh: 0 }],
    meshes: [{ name: String(name || 'CustomAsset').slice(0, 80), primitives }],
    materials: [
      {
        name: 'PrimaryMaterial',
        pbrMetallicRoughness: {
          baseColorFactor: [...palette.primary, 1.0],
          metallicFactor: 0.08,
          roughnessFactor: 0.65,
        },
      },
      {
        name: 'AccentMaterial',
        pbrMetallicRoughness: {
          baseColorFactor: [...palette.accent, 1.0],
          metallicFactor: 0.25,
          roughnessFactor: 0.45,
        },
      },
    ],
    buffers: [{ byteLength: binBuffer.byteLength }],
    bufferViews,
    accessors,
  };

  const jsonBuf = pad4(Buffer.from(JSON.stringify(gltf), 'utf8'), 0x20);
  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuffer.length;

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(binBuffer.length, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonChunkHeader, jsonBuf, binChunkHeader, binBuffer]);
}

// =========================================================================
// GENUINE PNG 2D PREVIEW GENERATOR (PURE NODE.JS ZLIB + CRC32)
// =========================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function generatePreviewPngBuffer({ kategori = 'Aksesoris', colorHex = null, width = 192, height = 192 }) {
  const { primary, accent } = resolveCategoryPalette(kategori, colorHex);
  const pri = rgbFloatToBytes(primary);
  const acc = rgbFloatToBytes(accent);
  const bg = [247, 242, 234]; // warm ivory card background
  const border = [127, 17, 37]; // wedspace burgundy frame
  const key = String(kategori || '').toLowerCase();

  // Raw scanlines: 1 filter byte (0) + RGBA * width per row
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = y * stride + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = a;
  };

  const fillRect = (x0, y0, x1, y1, rgb) => {
    const rx0 = Math.max(0, Math.floor(x0));
    const ry0 = Math.max(0, Math.floor(y0));
    const rx1 = Math.min(width - 1, Math.ceil(x1));
    const ry1 = Math.min(height - 1, Math.ceil(y1));
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        setPixel(x, y, rgb[0], rgb[1], rgb[2], 255);
      }
    }
  };

  // Fill background + subtle blueprint grid
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const isGrid = x % 24 === 0 || y % 24 === 0;
      const isFrame = x < 4 || x >= width - 4 || y < 4 || y >= height - 4;
      const c = isFrame ? border : isGrid ? [235, 226, 214] : bg;
      setPixel(x, y, c[0], c[1], c[2], 255);
    }
  }

  // Draw category architectural silhouette
  if (/(pelaminan|backdrop|panggung|stage)/.test(key)) {
    fillRect(28, 128, 164, 152, acc);
    fillRect(36, 48, 156, 128, pri);
    fillRect(32, 44, 48, 132, acc);
    fillRect(144, 44, 160, 132, acc);
    fillRect(32, 40, 160, 52, acc);
  } else if (/(photobooth|gapura|arch|gazebo)/.test(key)) {
    fillRect(38, 42, 58, 152, pri);
    fillRect(134, 42, 154, 152, pri);
    fillRect(34, 38, 158, 58, acc);
    fillRect(32, 142, 64, 154, acc);
    fillRect(128, 142, 160, 154, acc);
  } else if (/(meja|buffet|table)/.test(key)) {
    fillRect(32, 74, 160, 92, pri);
    fillRect(42, 92, 54, 148, acc);
    fillRect(138, 92, 150, 148, acc);
  } else if (/(kursi|chair|sofa)/.test(key)) {
    fillRect(46, 48, 146, 100, pri);
    fillRect(42, 100, 150, 118, pri);
    fillRect(48, 118, 58, 152, acc);
    fillRect(134, 118, 144, 152, acc);
  } else if (/(bunga|flower|floral|vas)/.test(key)) {
    fillRect(72, 140, 120, 152, acc);
    fillRect(88, 92, 104, 142, acc);
    fillRect(58, 52, 134, 94, pri);
    fillRect(74, 38, 118, 58, pri);
  } else {
    fillRect(44, 132, 148, 152, acc);
    fillRect(56, 54, 136, 132, pri);
    fillRect(56, 54, 136, 66, acc);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Generates a dedicated orthographic top-down 2D footprint PNG with transparent background
 * preserving width:depth proportions for Workspace 2D rendering.
 */
function generateTopDownPngBuffer({ kategori = 'Aksesoris', panjangCm = 150, lebarCm = 100, colorHex = null }) {
  const wCm = Math.max(10, Number(panjangCm) || 100);
  const dCm = Math.max(10, Number(lebarCm) || 100);
  const maxSide = 192;
  const aspect = wCm / dCm;
  const width = aspect >= 1 ? maxSide : Math.max(48, Math.round(maxSide * aspect));
  const height = aspect >= 1 ? Math.max(48, Math.round(maxSide / aspect)) : maxSide;

  const { primary, accent } = resolveCategoryPalette(kategori, colorHex);
  const pri = rgbFloatToBytes(primary);
  const acc = rgbFloatToBytes(accent);
  const border = [Math.max(0, pri[0] - 55), Math.max(0, pri[1] - 55), Math.max(0, pri[2] - 55)];

  const raw = Buffer.alloc((width * 4 + 1) * height);
  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = y * (width * 4 + 1) + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = a;
  };
  const fillRect = (x0, y0, x1, y1, rgb, a = 255) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y1)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x1)); x += 1) {
        setPx(x, y, rgb[0], rgb[1], rgb[2], a);
      }
    }
  };

  const pad = 4;
  fillRect(pad, pad, width - pad, height - pad, border, 255);
  fillRect(pad + 3, pad + 3, width - pad - 3, height - pad - 3, pri, 255);

  const key = String(kategori || '').toLowerCase();
  if (/(kursi|chair|sofa|bangku)/.test(key)) {
    // Top-down backrest bar along top edge
    fillRect(pad + 3, pad + 3, width - pad - 3, pad + Math.max(8, Math.round((height - pad * 2) * 0.24)), acc, 255);
  } else if (/(pelaminan|backdrop|stage)/.test(key)) {
    // Top-down rear backdrop + side accent pillars
    fillRect(pad + 3, pad + 3, width - pad - 3, pad + Math.max(10, Math.round((height - pad * 2) * 0.22)), acc, 255);
  } else if (/(karpet|carpet|runner)/.test(key)) {
    // Decorative inner border
    const inset = Math.max(8, Math.round(Math.min(width, height) * 0.14));
    fillRect(inset, inset, width - inset, height - inset, acc, 255);
    fillRect(inset + 4, inset + 4, width - inset - 4, height - inset - 4, pri, 255);
  } else {
    // Subtle center accent detail
    const cx0 = Math.round(width * 0.35);
    const cy0 = Math.round(height * 0.35);
    fillRect(cx0, cy0, width - cx0, height - cy0, acc, 220);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA (transparent background outside footprint)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// =========================================================================
// PERSISTENCE INTO KATALOG SAYA (PRIVATE BY DEFAULT, VALIDATED FILES)
// =========================================================================

function safeUnlink(filePath) {
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // ignore cleanup error
    }
  }
}

/**
 * Generates real validated .glb and .png files, saves a private Decoration owned by userId,
 * and ensures atomic cleanup if anything fails.
 */
async function createCustomDecorationAsset({
  userId,
  spec,
  prompt = '',
  transaction = null,
}) {
  if (!userId || !Number.isInteger(Number(userId))) {
    throw new Error('Identitas pengguna tidak valid untuk pembuatan aset custom.');
  }

  const nama = String(spec?.nama_dekorasi || 'Dekorasi Custom AI').trim().slice(0, 120);
  const kategori = String(spec?.kategori || 'Aksesoris').trim().slice(0, 60);
  const panjang = Math.max(20, Math.min(2000, Number(spec?.panjang || 150)));
  const lebar = Math.max(20, Math.min(2000, Number(spec?.lebar || 100)));
  const tinggi = Math.max(5, Math.min(600, Number(spec?.tinggi || 150)));
  const colorHex = spec?.warna_utama || spec?.color || null;
  const gaya = spec?.gaya || spec?.style || '';
  const material = spec?.material || '';

  const detailMeta = [
    spec?.deskripsi ? String(spec.deskripsi).trim() : '',
    gaya ? `Gaya: ${gaya}` : '',
    material ? `Material: ${material}` : '',
    colorHex ? `Warna utama: ${colorHex}` : '',
    prompt ? `Permintaan AI: "${String(prompt).slice(0, 200)}"` : '',
    'Aset 3D parametrik dibuat otomatis oleh AI Workspace WedSpace (harga referensi belum ditetapkan).',
  ]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 2000);

  const uniqueToken = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const glbFilename = `ai-custom-${uniqueToken}.glb`;
  const pngFilename = `ai-custom-${uniqueToken}.png`;
  const glbFullPath = path.join(UPLOADS_MODEL_DIR, glbFilename);
  const pngFullPath = path.join(UPLOADS_GAMBAR_DIR, pngFilename);

  try {
    const glbBuffer = generateProceduralGlbBuffer({
      name: nama,
      kategori,
      panjangCm: panjang,
      lebarCm: lebar,
      tinggiCm: tinggi,
      colorHex,
    });
    const pngBuffer = generatePreviewPngBuffer({
      kategori,
      colorHex,
    });

    if (glbBuffer.length === 0 || glbBuffer.length > MAX_GENERATED_FILE_BYTES) {
      throw new Error('Ukuran file model 3D hasil generasi tidak valid.');
    }
    if (pngBuffer.length === 0 || pngBuffer.length > MAX_GENERATED_FILE_BYTES) {
      throw new Error('Ukuran file gambar preview hasil generasi tidak valid.');
    }

    fs.writeFileSync(glbFullPath, glbBuffer);
    fs.writeFileSync(pngFullPath, pngBuffer);

    const checkModel = validateUploadedFileContent(glbFullPath, 'model_3d');
    if (!checkModel.ok) {
      throw new Error(checkModel.pesan || 'Validasi file model 3D GLB gagal.');
    }
    const checkImg = validateUploadedFileContent(pngFullPath, 'image');
    if (!checkImg.ok) {
      throw new Error(checkImg.pesan || 'Validasi file gambar PNG gagal.');
    }

    // Ownership and visibility strictly controlled by backend:
    // - created_by_user_id = authenticated user
    // - visibility = 'private' (never auto-published to Katalog Komunitas)
    // - harga = 0 (never silently fabricate a market price)
    const created = await Decoration.create(
      {
        nama_dekorasi: nama,
        kategori,
        harga: 0,
        panjang,
        lebar,
        tinggi,
        gambar: `/uploads/gambar/${pngFilename}`,
        model_3d: `/uploads/model/${glbFilename}`,
        model_3d_source: 'upload',
        library_model_id: null,
        deskripsi: detailMeta,
        created_by_user_id: Number(userId),
        visibility: 'private',
        is_active: true,
      },
      transaction ? { transaction } : undefined
    );

    const loaded = await Decoration.findByPk(created.id, {
      include: [
        { model: User, attributes: ['id', 'nama'] },
        { model: Model3DLibrary },
      ],
      ...(transaction ? { transaction } : {}),
    });

    return {
      decoration: loaded || created,
      files: {
        glbFullPath,
        pngFullPath,
        glbUrl: `/uploads/model/${glbFilename}`,
        pngUrl: `/uploads/gambar/${pngFilename}`,
        glbBytes: glbBuffer.length,
        pngBytes: pngBuffer.length,
      },
    };
  } catch (err) {
    safeUnlink(glbFullPath);
    safeUnlink(pngFullPath);
    throw err;
  }
}

module.exports = {
  generateProceduralGlbBuffer,
  generatePreviewPngBuffer,
  generateTopDownPngBuffer,
  createCustomDecorationAsset,
  safeUnlink,
};
