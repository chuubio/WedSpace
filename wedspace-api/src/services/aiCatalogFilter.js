/**
 * Safe, Deterministic Catalog Candidate Filtering & Thinking-Level Classification
 * for WedSpace AI (Zero LLM Calls, Zero DB Queries).
 *
 * Security & Privacy Invariant:
 * - MUST ONLY receive the already-authorized catalog produced by `ambilKatalogUntukGemini(userId)`.
 * - NEVER queries the database and NEVER accesses other WOs' private decorations.
 * - Preserves original `id`, `sumber_katalog`, and all authorized catalog fields unmodified.
 */

const STOP_WORDS = new Set([
  'tolong', 'buatkan', 'buat', 'tambahkan', 'tambah', 'pasang', 'letakkan', 'taruh', 'beri',
  'berikan', 'cari', 'carikan', 'pilih', 'pilihkan', 'susun', 'atur', 'tata', 'letak', 'penataan',
  'rancangan', 'dekorasi', 'dekor', 'aset', 'item', 'objek', 'untuk', 'pada', 'dengan', 'yang',
  'dari', 'dan', 'atau', 'serta', 'juga', 'agar', 'supaya', 'bisa', 'dapat', 'akan', 'sudah',
  'belum', 'tidak', 'jangan', 'harus', 'wajib', 'gunakan', 'pakai', 'tersedia', 'katalog', 'resmi',
  'terlebih', 'dahulu', 'area', 'bagian', 'sisi', 'dekat', 'dalam', 'luar', 'ruangan', 'venue',
  'ballroom', 'gedung', 'taman', 'pernikahan', 'wedding', 'acara', 'resepsi', 'tamu', 'undangan',
  'unit', 'buah', 'set', 'pcs', 'meter', 'ukuran', 'bertema', 'tema', 'gaya', 'nuansa', 'warna',
  'awal', 'bagus', 'cantik', 'indah', 'rapi', 'nyaman', 'elegan', 'mewah', 'simpel', 'sederhana',
  'hias', 'menghias', 'ini', 'itu', 'terlihat', 'tampak', 'suasana', 'lebih', 'sangat', 'sekali',
  'keseluruhan', 'semua', 'seluruh', 'konsep', 'kesan', 'nuansa',
  'depan', 'belakang', 'kiri', 'kanan', 'tengah', 'pojok', 'sudut', 'utara', 'selatan', 'barat', 'timur',
  'create', 'make', 'add', 'place', 'with', 'from', 'the', 'and', 'for', 'arrangement', 'venue',
]);

/**
 * Indonesian & English wedding domain synonym map keyed by canonical WedSpace category.
 */
const CATEGORY_SYNONYMS = {
  Pelaminan: [
    'pelaminan', 'panggung', 'stage', 'wedding stage', 'backdrop', 'gebyok', 'siger',
    'altar', 'pelaminan pengantin', 'panggung utama', 'panggung band',
  ],
  Karpet: [
    'karpet', 'karpet merah', 'red carpet', 'aisle', 'aisle runner', 'runner',
    'permadani', 'lorong', 'jalan pengantin',
  ],
  Meja: [
    'meja', 'table', 'meja tamu', 'meja bundar', 'meja banquet', 'banquet',
    'meja penerima tamu', 'reception table', 'meja registrasi', 'meja buku tamu',
    'meja prasmanan', 'prasmanan', 'buffet', 'catering', 'pondokan', 'meja akad',
    'meja vip', 'meja dessert', 'meja kue', 'meja souvenir', 'coffee corner',
  ],
  Kursi: [
    'kursi', 'chair', 'tempat duduk', 'tiffany', 'chiavari', 'crossback', 'futura',
    'kursi tamu', 'kursi pengantin', 'kursi bar',
  ],
  Photobooth: [
    'photobooth', 'photo booth', 'foto', 'spot foto', 'area foto', 'backdrop foto',
    'foto keluarga', 'mini stage foto',
  ],
  Bunga: [
    'bunga', 'flower', 'floral', 'rangkaian bunga', 'standing flower', 'centerpiece',
    'pergola', 'gapura', 'arch', 'vas', 'tanaman', 'pot', 'eucalyptus', 'anggrek',
    'mawar', 'baby breath', 'pampas', 'melati',
  ],
  Lighting: [
    'lighting', 'lampu', 'pencahayaan', 'cahaya', 'chandelier', 'string light',
    'fairy', 'uplight', 'sorot', 'par led', 'moving head', 'standing lamp', 'kristal',
  ],
  Sofa: [
    'sofa', 'lounge', 'armchair', 'kursi santai', 'sofa pengantin', 'sofa tamu',
  ],
  'Welcome Sign': [
    'welcome sign', 'papan selamat datang', 'papan sambutan', 'signage', 'penunjuk arah',
    'papan kayu', 'cermin', 'easel', 'kotak angpao', 'angpao', 'amplop',
  ],
};

// High-value multi-word phrases that signal explicit user requests
const EXPLICIT_PHRASES = [
  'karpet merah', 'red carpet', 'aisle runner', 'karpet putih', 'karpet permadani',
  'meja penerima tamu', 'reception table', 'meja registrasi', 'meja buku tamu',
  'meja bundar', 'meja banquet', 'meja prasmanan', 'meja akad', 'meja vip',
  'meja dessert', 'meja souvenir', 'coffee corner',
  'pelaminan modern', 'pelaminan rustic', 'pelaminan floral', 'pelaminan adat', 'pelaminan jawa', 'pelaminan sunda',
  'wedding stage', 'flower arrangement', 'rangkaian bunga',
  'photobooth panel', 'photobooth neon', 'photobooth arch', 'photobooth taman',
  'standing flower', 'centerpiece bunga', 'gapura masuk', 'pergola bunga',
  'string light', 'chandelier kristal', 'lampu sorot', 'fairy curtain', 'standing lamp',
  'sofa pengantin', 'sofa lounge', 'welcome sign', 'kotak angpao',
  'kursi tiffany', 'kursi chiavari', 'kursi crossback', 'kursi futura',
];

// Cross-lingual canonical expansions so English requests preserve Indonesian catalog items as explicit matches
const PHRASE_EQUIVALENTS = {
  'red carpet': ['karpet merah', 'red carpet'],
  'aisle runner': ['karpet aisle', 'karpet lorong', 'aisle runner'],
  'reception table': ['meja penerima tamu', 'meja registrasi', 'meja buku tamu', 'reception table'],
  'wedding stage': ['pelaminan', 'panggung', 'wedding stage'],
  'flower arrangement': ['rangkaian bunga', 'standing flower', 'centerpiece', 'flower arrangement'],
};

const STRUCTURAL_REGEX = /\b(tembok|dinding|partisi|sekat|wall|pintu|door|jendela|window|bukaan|gerbang masuk)\b/i;
const SPATIAL_REGEX = /\b(depan|belakang|kiri|kanan|tengah|pojok|sudut|lorong|menempel|sepanjang|menuju|dari\s+.+\s+ke)\b/i;

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text) {
  return normalizeText(text)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));
}

function detectRequestedCategories(normalizedPrompt) {
  const matched = new Map(); // category -> array of matched synonyms
  for (const [category, synonyms] of Object.entries(CATEGORY_SYNONYMS)) {
    const hits = [];
    for (const syn of synonyms) {
      const escaped = syn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i');
      if (re.test(normalizedPrompt) || (syn.length >= 5 && normalizedPrompt.includes(syn))) {
        hits.push(syn);
      }
    }
    if (hits.length > 0) {
      matched.set(category, hits);
    }
  }
  return matched;
}

function extractExplicitPhrases(normalizedPrompt) {
  return EXPLICIT_PHRASES.filter((phrase) => normalizedPrompt.includes(phrase));
}

/**
 * Classifies whether a Workspace AI request is structurally/spatially complex or simple.
 * Transparent, deterministic rules based on structural elements and multi-category spatial constraints.
 */
function classifyWorkspaceComplexity({ prompt = '', proyek = {}, existingItems = [] } = {}) {
  const norm = normalizeText(prompt);
  const categories = detectRequestedCategories(norm);
  const hasStructure = STRUCTURAL_REGEX.test(norm);
  const hasSpatial = SPATIAL_REGEX.test(norm);
  const multiCategoryCount = categories.size;
  const hasExistingLayout = Array.isArray(existingItems) && existingItems.length >= 5;

  const reasons = [];
  if (hasStructure) reasons.push('structural_elements');
  if (multiCategoryCount >= 3 && hasSpatial) reasons.push('multi_category_spatial');
  if (multiCategoryCount >= 4) reasons.push('high_category_count');
  if (hasExistingLayout && hasSpatial) reasons.push('existing_layout_coordination');

  const isComplex = reasons.length > 0;
  return {
    complexity: isComplex ? 'complex' : 'simple',
    reasons,
    hasStructure,
    hasSpatial,
    detectedCategories: [...categories.keys()],
  };
}

/**
 * Selects a safe, deterministic subset of relevant authorized catalog candidates.
 *
 * @param {Object} params
 * @param {Array}  params.katalog - Authorized catalog items from `ambilKatalogUntukGemini()`
 * @param {string} params.prompt - WO natural-language request (empty for general recommendations)
 * @param {Object} params.proyek - Project dimensions, theme, guests, budget
 * @param {number} [params.minCandidates=15]
 * @param {number} [params.maxCandidates=25]
 * @returns {{ candidates: Array, meta: Object }}
 */
function filterCatalogCandidates({
  katalog = [],
  prompt = '',
  proyek = {},
  minCandidates = 15,
  maxCandidates = 25,
} = {}) {
  const totalCount = Array.isArray(katalog) ? katalog.length : 0;
  if (totalCount === 0) {
    return {
      candidates: [],
      meta: {
        originalCount: 0,
        filteredCount: 0,
        mode: 'empty',
        detectedCategories: [],
        explicitPhrases: [],
        ambiguous: false,
      },
    };
  }

  const normPrompt = normalizeText(prompt);
  const normTheme = normalizeText(proyek?.tema || '');
  const promptTokens = tokenize(prompt);
  const themeTokens = tokenize(proyek?.tema || '');
  const requestedCategories = detectRequestedCategories(normPrompt);
  const explicitPhrases = extractExplicitPhrases(normPrompt);

  const venueWCm = Number(proyek?.panjang_venue || 0) * 100;
  const venueDCm = Number(proyek?.lebar_venue || 0) * 100;
  const budget = Number(proyek?.anggaran || 0);

  // Ambiguous request detection: no clear category and very few specific nouns
  const isAmbiguous = requestedCategories.size === 0 && promptTokens.length < 2;

  // Small catalog: keep all items (still deterministically sorted by relevance)
  if (totalCount <= Math.max(18, minCandidates)) {
    const scored = scoreAllItems(katalog, {
      normPrompt,
      promptTokens,
      themeTokens,
      requestedCategories,
      explicitPhrases,
      venueWCm,
      venueDCm,
      budget,
    });
    return {
      candidates: scored.map((s) => s.item),
      meta: {
        originalCount: totalCount,
        filteredCount: totalCount,
        mode: 'small_full',
        detectedCategories: [...requestedCategories.keys()],
        explicitPhrases,
        ambiguous: isAmbiguous,
      },
    };
  }

  const scored = scoreAllItems(katalog, {
    normPrompt,
    promptTokens,
    themeTokens,
    requestedCategories,
    explicitPhrases,
    venueWCm,
    venueDCm,
    budget,
  });

  // Broaden candidate set safely when prompt is ambiguous
  if (isAmbiguous) {
    const broadLimit = Math.min(totalCount, Math.max(maxCandidates, 30));
    const picked = pickDiverseAcrossCategories(scored, broadLimit);
    return {
      candidates: picked.map((s) => s.item),
      meta: {
        originalCount: totalCount,
        filteredCount: picked.length,
        mode: 'ambiguous_broadened',
        detectedCategories: [],
        explicitPhrases,
        ambiguous: true,
      },
    };
  }

  // Adaptive target limit based on number of requested categories & explicit phrases
  const adaptiveLimit = Math.min(
    totalCount,
    Math.max(
      minCandidates,
      Math.min(
        Math.max(maxCandidates, requestedCategories.size * 5 + 4),
        requestedCategories.size * 5 + explicitPhrases.length * 2 + 6
      )
    )
  );

  const selectedIds = new Set();
  const selected = [];

  const addCandidate = (entry) => {
    if (!entry || selectedIds.has(entry.item.id)) return false;
    selectedIds.add(entry.item.id);
    selected.push(entry);
    return true;
  };

  // Phase 1: Preserve ALL high-confidence explicit phrase / exact name matches
  for (const entry of scored) {
    if (entry.explicitMatch) {
      addCandidate(entry);
    }
  }

  // Phase 2: Guarantee category coverage — top diverse items from every requested category
  const perCategoryQuota = requestedCategories.size >= 5 ? 3 : 4;
  for (const cat of requestedCategories.keys()) {
    const catLower = cat.toLowerCase();
    const inCat = scored.filter((s) => String(s.item.kategori || '').toLowerCase() === catLower);
    let addedInCat = 0;
    for (const entry of inCat) {
      if (addedInCat >= perCategoryQuota) break;
      if (addCandidate(entry)) addedInCat += 1;
    }
  }

  // Phase 3: Fill remaining slots up to adaptiveLimit with highest-scoring relevant items,
  // avoiding over-packing a single category beyond 6 items when other relevant items exist.
  const catCounts = new Map();
  for (const entry of selected) {
    const c = String(entry.item.kategori || 'Lainnya');
    catCounts.set(c, (catCounts.get(c) || 0) + 1);
  }

  for (const entry of scored) {
    if (selected.length >= adaptiveLimit) break;
    if (selectedIds.has(entry.item.id)) continue;
    const c = String(entry.item.kategori || 'Lainnya');
    if ((catCounts.get(c) || 0) >= 6) continue;
    if (addCandidate(entry)) {
      catCounts.set(c, (catCounts.get(c) || 0) + 1);
    }
  }

  // Final pass if diversity cap left slots below minCandidates
  for (const entry of scored) {
    if (selected.length >= Math.min(totalCount, minCandidates)) break;
    addCandidate(entry);
  }

  // Check if any meaningful prompt terms had zero catalog matches (missing-asset signal)
  const matchedAnyPromptTerm = scored.some((s) => s.promptRelevance > 0);

  return {
    candidates: selected.map((s) => s.item),
    meta: {
      originalCount: totalCount,
      filteredCount: selected.length,
      mode: matchedAnyPromptTerm ? 'relevance_filtered' : 'fallback_broadened',
      detectedCategories: [...requestedCategories.keys()],
      explicitPhrases,
      ambiguous: false,
      adaptiveLimit,
      matchedAnyPromptTerm,
    },
  };
}

function scoreAllItems(katalog, ctx) {
  const {
    normPrompt,
    promptTokens,
    themeTokens,
    requestedCategories,
    explicitPhrases,
    venueWCm,
    venueDCm,
    budget,
  } = ctx;

  const scored = katalog.map((item) => {
    const nameNorm = normalizeText(item.nama_dekorasi);
    const catNorm = normalizeText(item.kategori);
    const descNorm = normalizeText(item.deskripsi);
    const combined = `${nameNorm} ${catNorm} ${descNorm}`;

    let score = 0;
    let promptRelevance = 0;
    let explicitMatch = false;

    // 1. Explicit phrase match (strongest signal, including cross-lingual equivalents)
    for (const phrase of explicitPhrases) {
      const variants = PHRASE_EQUIVALENTS[phrase] || [phrase];
      const matchedName = variants.some((v) => nameNorm.includes(v));
      const matchedDesc = !matchedName && variants.some((v) => descNorm.includes(v));
      if (matchedName) {
        score += 50;
        promptRelevance += 50;
        explicitMatch = true;
      } else if (matchedDesc) {
        score += 25;
        promptRelevance += 25;
        explicitMatch = true;
      }
    }

    // 2. Requested category & synonym match
    for (const [cat, syns] of requestedCategories.entries()) {
      if (catNorm === cat.toLowerCase()) {
        score += 18;
        promptRelevance += 18;
        for (const syn of syns) {
          if (nameNorm.includes(syn)) {
            score += 12;
            promptRelevance += 12;
            if (syn.includes(' ')) explicitMatch = true;
          } else if (descNorm.includes(syn)) {
            score += 5;
            promptRelevance += 5;
          }
        }
      }
    }

    // 3. Direct prompt token matches
    const themeTokenSet = new Set(themeTokens);
    let specificNameTokenHits = 0;
    for (const tok of promptTokens) {
      if (nameNorm.includes(tok)) {
        score += 12;
        promptRelevance += 12;
        if (!themeTokenSet.has(tok)) specificNameTokenHits += 1;
      } else if (catNorm.includes(tok)) {
        score += 8;
        promptRelevance += 8;
      } else if (descNorm.includes(tok)) {
        score += 4;
        promptRelevance += 4;
      }
    }
    if (specificNameTokenHits >= 3) {
      explicitMatch = true;
    }

    // 4. Theme relevance
    for (const tok of themeTokens) {
      if (combined.includes(tok)) {
        score += 6;
      }
    }

    // 5. Physical venue dimension compatibility
    if (venueWCm > 0 && venueDCm > 0) {
      const p = Number(item.panjang || 0);
      const l = Number(item.lebar || 0);
      const fits = (p <= venueWCm && l <= venueDCm) || (l <= venueWCm && p <= venueDCm);
      score += fits ? 5 : -30;
    }

    // 6. Budget compatibility
    const harga = Number(item.harga || 0);
    if (budget > 0 && harga > 0) {
      if (harga > budget) {
        score -= 25;
      } else if (harga <= budget * 0.5) {
        score += 4;
      }
    }

    // 7. Gentle preference for WO's own catalog & 3D-ready assets as tie-breakers
    if (item.sumber_katalog === 'katalog_saya') score += 2;
    if (item.has_3d_model) score += 1;

    return { item, score, promptRelevance, explicitMatch };
  });

  // Deterministic sort: score DESC, promptRelevance DESC, id ASC
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.promptRelevance !== a.promptRelevance) return b.promptRelevance - a.promptRelevance;
    return Number(a.item.id || 0) - Number(b.item.id || 0);
  });

  return scored;
}

function pickDiverseAcrossCategories(scored, limit) {
  const byCat = new Map();
  for (const entry of scored) {
    const cat = String(entry.item.kategori || 'Lainnya');
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(entry);
  }

  const picked = [];
  const pickedIds = new Set();
  // Round-robin across categories to ensure broad coverage for ambiguous prompts
  let round = 0;
  while (picked.length < limit) {
    let addedInRound = false;
    for (const entries of byCat.values()) {
      if (round < entries.length && picked.length < limit) {
        const e = entries[round];
        if (!pickedIds.has(e.item.id)) {
          pickedIds.add(e.item.id);
          picked.push(e);
          addedInRound = true;
        }
      }
    }
    if (!addedInRound) break;
    round += 1;
  }
  return picked;
}

/**
 * Resolves the Gemini `thinkingConfig` for a Workspace AI request based on model capability,
 * configured strategy ('default' | 'low' | 'minimal' | 'task_based'), and task complexity.
 *
 * Only attaches `thinkingConfig` for Gemini 3.6+ / 4+ models that officially support
 * `thinkingLevel` so fallback Flash-Lite models never receive an unsupported parameter.
 */
function supportsThinkingLevel(modelName) {
  return /^gemini-(3\.[6-9]|4)/i.test(String(modelName || '').trim());
}

function resolveWorkspaceThinkingConfig({
  model = '',
  prompt = '',
  proyek = {},
  existingItems = [],
  strategy = 'task_based',
} = {}) {
  const classification = classifyWorkspaceComplexity({ prompt, proyek, existingItems });
  if (!supportsThinkingLevel(model)) {
    return {
      thinkingConfig: undefined,
      thinkingLevel: 'default',
      classification,
      applied: false,
    };
  }

  const normalizedStrategy = String(strategy || 'default').toLowerCase();
  let level = null;

  if (normalizedStrategy === 'low') {
    level = 'low';
  } else if (normalizedStrategy === 'minimal') {
    level = 'minimal';
  } else if (normalizedStrategy === 'task_based') {
    // Ordinary decoration placement uses 'low'; structural/complex layouts preserve default reasoning
    level = classification.complexity === 'complex' ? null : 'low';
  }

  return {
    thinkingConfig: level ? { thinkingLevel: level } : undefined,
    thinkingLevel: level || 'default',
    classification,
    applied: Boolean(level),
  };
}

module.exports = {
  CATEGORY_SYNONYMS,
  filterCatalogCandidates,
  classifyWorkspaceComplexity,
  supportsThinkingLevel,
  resolveWorkspaceThinkingConfig,
  detectRequestedCategories,
  extractExplicitPhrases,
};
