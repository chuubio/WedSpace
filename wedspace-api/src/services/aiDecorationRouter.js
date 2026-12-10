/**
 * Hybrid AI Decoration Router & Parametric Parameter Translator.
 *
 * Routing priority:
 *  1. Parametric 3D Generation (local `customAssetGenerator.js`) — PREFERRED for
 *     supported structured wedding decorations (chairs, tables, sofas, pelaminan,
 *     backdrops, photobooths, flower stands, lighting, carpets, welcome signs).
 *  2. Text-to-3D Generation (external async provider adapter) — SPECIALIZED for
 *     intricately sculpted, organic, figurative, or ornamental forms outside
 *     parametric templates.
 */

const PARAMETRIC_CATEGORY_RULES = [
  { kategori: 'Pelaminan', pattern: /(pelaminan|panggung|wedding\s*stage|stage)/i, defaults: { panjang: 600, lebar: 250, tinggi: 320 } },
  { kategori: 'Backdrop', pattern: /(backdrop|latar\s*belakang)/i, defaults: { panjang: 400, lebar: 80, tinggi: 280 } },
  { kategori: 'Photobooth', pattern: /(photobooth|photo\s*booth|gapura|arch|gazebo|gerbang)/i, defaults: { panjang: 260, lebar: 120, tinggi: 250 } },
  { kategori: 'Meja', pattern: /(meja|buffet|prasmanan|table|podium)/i, defaults: { panjang: 180, lebar: 90, tinggi: 78 } },
  { kategori: 'Kursi', pattern: /(kursi|chair|tiffany|crossback|bangku)/i, defaults: { panjang: 48, lebar: 48, tinggi: 92 } },
  { kategori: 'Sofa', pattern: /(sofa|couch|lounger|kursi\s*pengantin)/i, defaults: { panjang: 180, lebar: 85, tinggi: 95 } },
  { kategori: 'Bunga', pattern: /(bunga|flower|floral|standing\s*flower|vas\s*bunga)/i, defaults: { panjang: 65, lebar: 65, tinggi: 140 } },
  { kategori: 'Lighting', pattern: /(lampu|lighting|standing\s*lamp|spotlight|tiang\s*lampu)/i, defaults: { panjang: 50, lebar: 50, tinggi: 210 } },
  { kategori: 'Karpet', pattern: /(karpet|carpet|aisle\s*runner|runner|permadani)/i, defaults: { panjang: 200, lebar: 600, tinggi: 2 } },
  { kategori: 'Welcome Sign', pattern: /(welcome\s*sign|papan\s*selamat\s*datang|signage|standing\s*board)/i, defaults: { panjang: 70, lebar: 50, tinggi: 160 } },
];

const COMPLEX_TEXT_TO_3D_SIGNALS = [
  /(patung|statue|figur|sculpture|sculpted)/i,
  /(ukiran\s*(detail|rumit|halus|kompleks|baroque|jepara|klasik)|carved\s*ornament|ornamen\s*ukir)/i,
  /(organik|organic\s*shape|karakter|hewan|burung|kuda|naga|angsa|swan|angels|malaikat)/i,
  /(chandelier\s*kristal|lampu\s*gantung\s*kristal\s*kompleks|kereta\s*kencana|carriage)/i,
  /(air\s*mancur|fountain|pohon\s*sakura\s*realistis|pohon\s*beringin)/i,
];

const COLOR_MAP = [
  { pattern: /(merah\s*marun|burgundy|maroon|wine)/i, hex: '#7F1125' },
  { pattern: /(merah|red|crimson)/i, hex: '#B91C1C' },
  { pattern: /(emas|gold|keemasan)/i, hex: '#D4AF37' },
  { pattern: /(putih|white|ivory|gading|cream|krem)/i, hex: '#FAF6F0' },
  { pattern: /(rose\s*gold|blush|pink|merah\s*muda|dusty\s*pink)/i, hex: '#E5A3B0' },
  { pattern: /(hijau\s*sage|sage|olive)/i, hex: '#8FA98F' },
  { pattern: /(hijau|green|emerald)/i, hex: '#2F6F4E' },
  { pattern: /(biru\s*navy|navy)/i, hex: '#1E3A5F' },
  { pattern: /(biru|blue)/i, hex: '#3B82F6' },
  { pattern: /(coklat|kayu|wood|walnut|oak|rustic)/i, hex: '#8B5A2B' },
  { pattern: /(hitam|black|ebony)/i, hex: '#262626' },
  { pattern: /(silver|perak|abu|grey|gray)/i, hex: '#C0C5CE' },
  { pattern: /(champagne|beige|nude)/i, hex: '#E9D8C8' },
];

function detectCategoryAndDefaults(prompt, explicitCategory) {
  const combined = `${explicitCategory || ''} ${prompt || ''}`.trim();
  for (const rule of PARAMETRIC_CATEGORY_RULES) {
    if (explicitCategory && rule.kategori.toLowerCase() === String(explicitCategory).trim().toLowerCase()) {
      return { matched: true, kategori: rule.kategori, defaults: rule.defaults };
    }
  }
  for (const rule of PARAMETRIC_CATEGORY_RULES) {
    if (rule.pattern.test(combined)) {
      return { matched: true, kategori: rule.kategori, defaults: rule.defaults };
    }
  }
  return {
    matched: false,
    kategori: String(explicitCategory || 'Aksesoris').trim() || 'Aksesoris',
    defaults: { panjang: 120, lebar: 100, tinggi: 140 },
  };
}

function detectColorHex(prompt, explicitColor) {
  if (explicitColor && /^#?[0-9a-fA-F]{3,6}$/.test(String(explicitColor).trim())) {
    const clean = String(explicitColor).trim();
    return clean.startsWith('#') ? clean : `#${clean}`;
  }
  const text = `${explicitColor || ''} ${prompt || ''}`;
  for (const entry of COLOR_MAP) {
    if (entry.pattern.test(text)) return entry.hex;
  }
  return null;
}

/**
 * Determines whether a request should use `parametric` or `text_to_3d`.
 */
function routeDecorationGeneration({ prompt = '', inputParams = {}, requestedMethod = 'auto' } = {}) {
  const req = ['auto', 'parametric', 'text_to_3d'].includes(requestedMethod) ? requestedMethod : 'auto';
  const catInfo = detectCategoryAndDefaults(prompt, inputParams?.kategori);
  const complexHit = COMPLEX_TEXT_TO_3D_SIGNALS.find((rx) => rx.test(String(prompt || '')));

  if (req === 'parametric') {
    const warning = complexHit
      ? 'Deskripsi mengandung bentuk organik/ukiran kompleks; generator parametrik akan membuat bentuk geometris dasar sesuai kategori.'
      : null;
    return {
      resolvedMethod: 'parametric',
      supportedByParametric: catInfo.matched && !complexHit,
      kategori: catInfo.kategori,
      defaults: catInfo.defaults,
      routingReason: 'Pengguna memilih metode Parametrik secara eksplisit.',
      capabilityWarning: warning,
    };
  }

  if (req === 'text_to_3d') {
    return {
      resolvedMethod: 'text_to_3d',
      supportedByParametric: catInfo.matched && !complexHit,
      kategori: catInfo.kategori,
      defaults: catInfo.defaults,
      routingReason: 'Pengguna memilih metode Text-to-3D secara eksplisit.',
      capabilityWarning: null,
    };
  }

  // Automatic routing: prefer parametric whenever supported & non-sculpted
  if (complexHit) {
    return {
      resolvedMethod: 'text_to_3d',
      supportedByParametric: false,
      kategori: catInfo.kategori,
      defaults: catInfo.defaults,
      routingReason: 'Deskripsi memerlukan bentuk organik/ukiran detail di luar template parametrik; diarahkan ke Text-to-3D.',
      capabilityWarning: null,
    };
  }

  if (catInfo.matched) {
    return {
      resolvedMethod: 'parametric',
      supportedByParametric: true,
      kategori: catInfo.kategori,
      defaults: catInfo.defaults,
      routingReason: `Kategori "${catInfo.kategori}" didukung penuh oleh generator 3D parametrik lokal (cepat & dimensi akurat).`,
      capabilityWarning: null,
    };
  }

  // Unrecognized custom form in auto mode -> Text-to-3D
  return {
    resolvedMethod: 'text_to_3d',
    supportedByParametric: false,
    kategori: catInfo.kategori,
    defaults: catInfo.defaults,
    routingReason: 'Bentuk dekorasi khusus tidak cocok dengan template parametrik standar; diarahkan ke Text-to-3D.',
    capabilityWarning: null,
  };
}

function buildValidatedParametricSpec({ prompt = '', inputParams = {}, routing }) {
  const catInfo = routing || routeDecorationGeneration({ prompt, inputParams, requestedMethod: 'parametric' });
  const defaults = catInfo.defaults || { panjang: 120, lebar: 100, tinggi: 140 };

  const rawName = String(inputParams?.nama_dekorasi || '').trim();
  const autoName = rawName || String(prompt || '').trim().replace(/\s+/g, ' ').slice(0, 64) || `${catInfo.kategori} Custom AI`;
  const clampDim = (val, fallback, min, max) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.round(Math.max(min, Math.min(max, n)));
  };

  return {
    nama_dekorasi: autoName.slice(0, 120),
    kategori: catInfo.kategori,
    panjang: clampDim(inputParams?.panjang, defaults.panjang, 20, 2000),
    lebar: clampDim(inputParams?.lebar, defaults.lebar, 20, 2000),
    tinggi: clampDim(inputParams?.tinggi, defaults.tinggi, 2, 600),
    warna_utama: detectColorHex(prompt, inputParams?.warna_utama || inputParams?.warna),
    material: String(inputParams?.material || '').trim().slice(0, 80) || null,
    gaya: String(inputParams?.gaya || '').trim().slice(0, 80) || null,
    deskripsi: String(prompt || '').trim().slice(0, 600),
  };
}

module.exports = {
  PARAMETRIC_CATEGORY_RULES,
  routeDecorationGeneration,
  buildValidatedParametricSpec,
  detectColorHex,
};
