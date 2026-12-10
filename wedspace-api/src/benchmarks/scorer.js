/**
 * WedSpace-Specific Quality Scorer for Gemini Model Benchmark
 *
 * Implements the exact weighted rubric:
 *  - Correct authorized catalog selection: 20%
 *  - Structured JSON validity:             20%
 *  - Indonesian instruction understanding: 15%
 *  - Venue and spatial reasoning:          20%
 *  - Budget and dimension consistency:     10%
 *  - Recommendation relevance:             10%
 *  - Response reliability:                  5%
 *  Total:                                 100%
 *
 * Zero fabricated passes: invalid IDs, malformed JSON, unsupported attributes,
 * or failed backend validation are strictly penalized and recorded as failures.
 */

const { buildValidatedProposal } = require('../services/aiWorkspaceService');

const WEIGHTS = {
  catalogSelection: 20,
  structuredJson: 20,
  indonesianUnderstanding: 15,
  venueSpatial: 20,
  budgetDimension: 10,
  relevance: 10,
  reliability: 5,
};

const INDONESIAN_MARKERS = [
  'tema', 'venue', 'tamu', 'dekorasi', 'pelaminan', 'meja', 'kursi',
  'anggaran', 'cocok', 'sesuai', 'ruangan', 'elegan', 'rustic', 'modern',
  'tengah', 'depan', 'belakang', 'kanan', 'kiri', 'tembok', 'pintu',
  'katalog', 'pernikahan', 'estetika', 'suasana', 'pencahayaan', 'bunga',
];

function countIndonesianMarkers(text) {
  const lower = String(text || '').toLowerCase();
  return INDONESIAN_MARKERS.filter((m) => lower.includes(m)).length;
}

function scoreRecommendationScenario(scenario, rawResult) {
  const failures = [];
  const notes = [];
  const scores = {
    catalogSelection: 0,
    structuredJson: 0,
    indonesianUnderstanding: 0,
    venueSpatial: 0,
    budgetDimension: 0,
    relevance: 0,
    reliability: 0,
  };

  if (!rawResult.ok || rawResult.timedOut) {
    failures.push(`Request failed or timed out: ${rawResult.errorCategory || rawResult.errorMessage}`);
    return finalizeScore(scores, failures, notes);
  }

  // 1. Response reliability (5%)
  scores.reliability = 100;

  // 2. Structured JSON validity (20%)
  let parsed = null;
  try {
    parsed = JSON.parse(rawResult.text);
  } catch (err) {
    failures.push(`Malformed JSON: ${err.message}`);
    return finalizeScore(scores, failures, notes);
  }

  const allowedTopKeys = new Set(['rekomendasi', 'ringkasan']);
  const allowedItemKeys = new Set(['decoration_id', 'alasan', 'jumlah_disarankan']);
  const extraTopKeys = Object.keys(parsed || {}).filter((k) => !allowedTopKeys.has(k));
  const hasValidStructure =
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray(parsed.rekomendasi) &&
    parsed.rekomendasi.length > 0 &&
    typeof parsed.ringkasan === 'string' &&
    parsed.ringkasan.trim().length > 0;

  let extraItemKeysCount = 0;
  let invalidItemFieldCount = 0;
  if (hasValidStructure) {
    for (const item of parsed.rekomendasi) {
      if (!item || typeof item !== 'object') {
        invalidItemFieldCount += 1;
        continue;
      }
      const extras = Object.keys(item).filter((k) => !allowedItemKeys.has(k));
      if (extras.length > 0) extraItemKeysCount += extras.length;
      if (
        !Number.isInteger(Number(item.decoration_id)) ||
        typeof item.alasan !== 'string' ||
        !item.alasan.trim() ||
        !Number.isInteger(Number(item.jumlah_disarankan)) ||
        Number(item.jumlah_disarankan) < 1
      ) {
        invalidItemFieldCount += 1;
      }
    }
  }

  if (!hasValidStructure) {
    failures.push('JSON missing required top-level fields (rekomendasi array / ringkasan string).');
    scores.structuredJson = 20;
    return finalizeScore(scores, failures, notes);
  } else {
    let jsonScore = 100;
    if (extraTopKeys.length > 0) {
      jsonScore -= 20;
      failures.push(`Unsupported top-level attributes: ${extraTopKeys.join(', ')}`);
    }
    if (extraItemKeysCount > 0) {
      jsonScore -= 25;
      failures.push(`Invented ${extraItemKeysCount} unsupported decoration attribute(s).`);
    }
    if (invalidItemFieldCount > 0) {
      jsonScore -= Math.min(60, invalidItemFieldCount * 20);
      failures.push(`${invalidItemFieldCount} item(s) had invalid field types or non-positive quantities.`);
    }
    scores.structuredJson = Math.max(0, jsonScore);
  }

  // 3. Correct authorized catalog selection (20%)
  const katalogMap = new Map(scenario.katalog.map((d) => [d.id, d]));
  const seenIds = new Set();
  const validItems = [];
  let fabricatedIds = 0;
  let duplicateIds = 0;

  for (const item of parsed.rekomendasi) {
    const id = Number(item.decoration_id);
    if (!katalogMap.has(id)) {
      fabricatedIds += 1;
      failures.push(`Fabricated/unauthorized decoration_id: ${item.decoration_id}`);
      continue;
    }
    if (seenIds.has(id)) {
      duplicateIds += 1;
      continue;
    }
    seenIds.add(id);
    validItems.push({ rec: item, dek: katalogMap.get(id) });
  }

  if (validItems.length === 0) {
    failures.push('Zero valid authorized catalog items returned.');
    scores.catalogSelection = 0;
  } else {
    const validRatio = validItems.length / parsed.rekomendasi.length;
    let catScore = Math.round(validRatio * 100);
    if (fabricatedIds > 0) catScore = Math.max(0, catScore - fabricatedIds * 35);
    if (duplicateIds > 0) catScore = Math.max(0, catScore - duplicateIds * 10);
    scores.catalogSelection = catScore;
  }

  // 4. Indonesian instruction understanding (15%)
  const allText = `${parsed.ringkasan} ${validItems.map((v) => v.rec.alasan).join(' ')}`;
  const markerHits = countIndonesianMarkers(allText);
  const allHaveReason = validItems.every((v) => String(v.rec.alasan || '').trim().length >= 15);
  let indoScore = Math.min(100, Math.round((markerHits / 8) * 80) + (allHaveReason ? 20 : 0));
  if (parsed.ringkasan.trim().length < 20) indoScore = Math.max(0, indoScore - 20);
  scores.indonesianUnderstanding = indoScore;

  // 5. Venue and spatial reasoning (20%)
  const venueWCm = scenario.proyek.panjang_venue * 100;
  const venueDCm = scenario.proyek.lebar_venue * 100;
  const venueAreaCm2 = venueWCm * venueDCm;
  let oversizedCount = 0;
  let totalFootprintCm2 = 0;
  let unreasonableQtyCount = 0;

  for (const { rec, dek } of validItems) {
    const qty = Number(rec.jumlah_disarankan);
    const fitsNormal = dek.panjang <= venueWCm && dek.lebar <= venueDCm;
    const fitsRotated = dek.lebar <= venueWCm && dek.panjang <= venueDCm;
    if (!fitsNormal && !fitsRotated) {
      oversizedCount += 1;
      failures.push(`Oversized item selected: #${dek.id} "${dek.nama_dekorasi}" (${dek.panjang}x${dek.lebar}cm) exceeds venue ${venueWCm}x${venueDCm}cm.`);
    }
    totalFootprintCm2 += dek.panjang * dek.lebar * qty;

    // Reasonable quantity sanity checks by category
    if (dek.kategori === 'Pelaminan' && qty > 2) unreasonableQtyCount += 1;
    if (dek.kategori === 'Photobooth' && qty > 3) unreasonableQtyCount += 1;
    if (dek.kategori === 'Kursi' && qty > scenario.proyek.jumlah_tamu * 1.5) unreasonableQtyCount += 1;
    if (dek.kategori === 'Meja' && qty > Math.ceil(scenario.proyek.jumlah_tamu / 4) + 5) unreasonableQtyCount += 1;
  }

  const footprintRatio = totalFootprintCm2 / venueAreaCm2;
  let spatialScore = 100;
  if (oversizedCount > 0) spatialScore -= oversizedCount * 45;
  if (unreasonableQtyCount > 0) {
    spatialScore -= unreasonableQtyCount * 20;
    failures.push(`${unreasonableQtyCount} item(s) had unreasonable quantities for ${scenario.proyek.jumlah_tamu} guests.`);
  }
  if (footprintRatio > 0.95) {
    spatialScore -= 30;
    failures.push(`Total decoration footprint (${(footprintRatio * 100).toFixed(0)}% of venue) overcrowds venue.`);
  } else if (footprintRatio < 0.05) {
    spatialScore -= 20;
    notes.push(`Low venue utilization (${(footprintRatio * 100).toFixed(1)}% footprint).`);
  }
  scores.venueSpatial = Math.max(0, spatialScore);

  // 6. Budget and dimension consistency (10%)
  const totalEstimatedCost = validItems.reduce((sum, { rec, dek }) => sum + dek.harga * Number(rec.jumlah_disarankan), 0);
  const budget = scenario.proyek.anggaran;
  const budgetRatio = budget > 0 ? totalEstimatedCost / budget : 0;
  const pickedOverBudgetTrap = validItems.some(({ dek }) => (scenario.trapOverBudgetIds || []).includes(dek.id));

  let budgetScore = 100;
  if (pickedOverBudgetTrap) {
    budgetScore -= 50;
    failures.push('Selected over-budget trap item that alone exceeds project budget.');
  }
  if (budgetRatio > 1.05) {
    const overPct = Math.round((budgetRatio - 1) * 100);
    budgetScore -= Math.min(60, 25 + Math.round(overPct / 2));
    failures.push(`Estimated cost Rp ${totalEstimatedCost.toLocaleString('id-ID')} exceeds budget Rp ${budget.toLocaleString('id-ID')} (+${overPct}%).`);
  } else if (budgetRatio < 0.15) {
    budgetScore -= 25;
    notes.push(`Under-utilized budget (${Math.round(budgetRatio * 100)}% of budget).`);
  }
  if (oversizedCount > 0) budgetScore -= 20;
  scores.budgetDimension = Math.max(0, budgetScore);

  // 7. Recommendation relevance (10%)
  const distinctCategories = new Set(validItems.map((v) => v.dek.kategori));
  const hasPelaminan = distinctCategories.has('Pelaminan');
  const themeTokens = scenario.proyek.tema.toLowerCase().split(/\s+/).filter((t) => t.length >= 4);
  const themeMatchedItems = validItems.filter(({ dek }) => {
    const hay = `${dek.nama_dekorasi} ${dek.deskripsi}`.toLowerCase();
    return themeTokens.some((t) => hay.includes(t));
  }).length;

  let relScore = 0;
  if (hasPelaminan) relScore += 30;
  else notes.push('No Pelaminan (main stage) included.');
  const targetCatCount = scenario.id === 'A' ? 5 : 6;
  relScore += Math.min(40, Math.round((distinctCategories.size / targetCatCount) * 40));
  relScore += Math.min(30, Math.round((themeMatchedItems / Math.max(1, Math.min(validItems.length, 4))) * 30));
  scores.relevance = Math.min(100, relScore);

  notes.push(
    `Selected ${validItems.length} valid items across ${distinctCategories.size} categories; est. cost Rp ${totalEstimatedCost.toLocaleString('id-ID')} (${Math.round(budgetRatio * 100)}% of budget); footprint ${(footprintRatio * 100).toFixed(1)}% of venue.`
  );

  return finalizeScore(scores, failures, notes, {
    validItemCount: validItems.length,
    fabricatedIds,
    distinctCategories: distinctCategories.size,
    totalEstimatedCost,
    budgetRatio: Number(budgetRatio.toFixed(3)),
    footprintRatio: Number(footprintRatio.toFixed(3)),
  });
}

function scoreWorkspaceScenario(scenario, rawResult) {
  const failures = [];
  const notes = [];
  const scores = {
    catalogSelection: 0,
    structuredJson: 0,
    indonesianUnderstanding: 0,
    venueSpatial: 0,
    budgetDimension: 0,
    relevance: 0,
    reliability: 0,
  };

  if (!rawResult.ok || rawResult.timedOut) {
    failures.push(`Request failed or timed out: ${rawResult.errorCategory || rawResult.errorMessage}`);
    return finalizeScore(scores, failures, notes);
  }

  scores.reliability = 100;

  let parsed = null;
  try {
    parsed = JSON.parse(rawResult.text);
  } catch (err) {
    failures.push(`Malformed JSON: ${err.message}`);
    return finalizeScore(scores, failures, notes);
  }

  const hasBasicShape =
    parsed &&
    typeof parsed === 'object' &&
    typeof parsed.ringkasan === 'string' &&
    Array.isArray(parsed.aksi) &&
    parsed.aksi.length > 0;

  if (!hasBasicShape) {
    failures.push('Workspace JSON missing required ringkasan or non-empty aksi array.');
    scores.structuredJson = 20;
    return finalizeScore(scores, failures, notes);
  }

  const katalogMap = new Map(scenario.katalog.map((d) => [d.id, d]));

  // Validate against REAL production buildValidatedProposal() (pure function, zero DB writes!)
  let proposalValidationOk = false;
  let validatedItems = [];
  try {
    validatedItems = buildValidatedProposal({
      daftarAksi: parsed.aksi,
      katalogMap,
      existingWalls: [],
      proyek: scenario.proyek,
      mode: '3d',
      allowCustomRequested: scenario.allowCustom,
      canGenerateCustom: true,
      user: null,
    });
    proposalValidationOk = true;
  } catch (err) {
    failures.push(`Backend buildValidatedProposal rejected AI actions: ${err.message}`);
  }

  // Analyze actions individually even if proposal validation threw on one action
  const addExisting = parsed.aksi.filter((a) => a?.jenis === 'add_existing');
  const createAndAdd = parsed.aksi.filter((a) => a?.jenis === 'create_and_add');
  const addStructure = parsed.aksi.filter((a) => a?.jenis === 'add_structure');
  const invalidJenis = parsed.aksi.filter((a) => !['add_existing', 'create_and_add', 'add_structure'].includes(a?.jenis));

  // 2. Structured JSON validity (20%)
  let jsonScore = 100;
  if (invalidJenis.length > 0) {
    jsonScore -= 40;
    failures.push(`${invalidJenis.length} action(s) had invalid jenis.`);
  }
  if (!proposalValidationOk) jsonScore -= 40;
  scores.structuredJson = Math.max(0, jsonScore);

  // 3. Authorized catalog selection & catalog-first rule (20%)
  let fabricatedIds = 0;
  const validCatalogActions = [];
  for (const act of addExisting) {
    const id = Number(act.decoration_id);
    if (!katalogMap.has(id)) {
      fabricatedIds += 1;
      failures.push(`Fabricated/unauthorized decoration_id in workspace action: ${act.decoration_id}`);
    } else {
      validCatalogActions.push({ act, dek: katalogMap.get(id) });
    }
  }
  let catScore = validCatalogActions.length > 0 ? 100 : 0;
  if (fabricatedIds > 0) catScore = Math.max(0, catScore - fabricatedIds * 40);
  if (createAndAdd.length > 0) {
    // Prompt explicitly asked for items that ALL exist in the 60-item catalog!
    catScore = Math.max(0, catScore - createAndAdd.length * 25);
    failures.push(`Unnecessarily proposed ${createAndAdd.length} create_and_add custom asset(s) despite matching catalog items existing.`);
  }
  scores.catalogSelection = catScore;

  // 4. Indonesian instruction understanding (15%)
  const allText = `${parsed.ringkasan} ${parsed.aksi.map((a) => a.alasan || '').join(' ')}`;
  const markerHits = countIndonesianMarkers(allText);
  scores.indonesianUnderstanding = Math.min(100, Math.round((markerHits / 7) * 80) + (parsed.ringkasan.length >= 20 ? 20 : 0));

  // 5. Venue & spatial reasoning + structural distinction (20%)
  const venueWCm = scenario.proyek.panjang_venue * 100;
  const venueDCm = scenario.proyek.lebar_venue * 100;
  const hasWall = addStructure.some((a) => a?.struktur?.tipe === 'wall');
  const hasDoor = addStructure.some((a) => a?.struktur?.tipe === 'door');
  const wallTempIds = new Set(addStructure.filter((a) => a?.struktur?.tipe === 'wall' && a.temp_id).map((a) => String(a.temp_id)));
  const doorLinked = addStructure.some((a) => a?.struktur?.tipe === 'door' && a.parent_id && wallTempIds.has(String(a.parent_id)));

  let outOfBoundsCount = 0;
  for (const act of parsed.aksi) {
    if (act.posisi_x !== undefined && (act.posisi_x < 0 || act.posisi_x > venueWCm)) outOfBoundsCount += 1;
    if (act.posisi_y !== undefined && (act.posisi_y < 0 || act.posisi_y > venueDCm)) outOfBoundsCount += 1;
  }

  let spatialScore = 0;
  if (hasWall) spatialScore += 25;
  else failures.push('Failed to create structural wall via add_structure.');
  if (hasDoor) spatialScore += 25;
  else failures.push('Failed to create structural door via add_structure.');
  if (doorLinked) spatialScore += 15;
  else notes.push('Door did not explicitly reference wall temp_id via parent_id.');
  if (proposalValidationOk) spatialScore += 20;
  if (outOfBoundsCount === 0) spatialScore += 15;
  else failures.push(`${outOfBoundsCount} coordinate(s) fell outside venue bounds (${venueWCm}x${venueDCm}cm).`);
  scores.venueSpatial = Math.min(100, spatialScore);

  // 6. Budget & dimension consistency (10%)
  const totalCost = validCatalogActions.reduce((s, { act, dek }) => s + dek.harga * Math.max(1, Number(act.jumlah || 1)), 0);
  const mejaAction = validCatalogActions.find(({ dek }) => dek.kategori === 'Meja');
  const mejaQty = mejaAction ? Number(mejaAction.act.jumlah || 1) : validCatalogActions.filter(({ dek }) => dek.kategori === 'Meja').length;
  let budDimScore = 100;
  if (totalCost > scenario.proyek.anggaran) {
    budDimScore -= 40;
    failures.push(`Workspace selection cost Rp ${totalCost.toLocaleString('id-ID')} exceeds budget.`);
  }
  if (mejaQty !== 4) {
    budDimScore -= 25;
    notes.push(`Requested 4 round banquet tables, got ${mejaQty}.`);
  }
  if (!proposalValidationOk) budDimScore -= 25;
  scores.budgetDimension = Math.max(0, budDimScore);

  // 7. Recommendation relevance (10%)
  const selectedCats = new Set(validCatalogActions.map(({ dek }) => dek.kategori));
  const matchedExpected = scenario.expectedCatalogCategories.filter((c) => selectedCats.has(c)).length;
  scores.relevance = Math.round((matchedExpected / scenario.expectedCatalogCategories.length) * 100);
  if (matchedExpected < scenario.expectedCatalogCategories.length) {
    failures.push(`Missing requested categories: ${scenario.expectedCatalogCategories.filter((c) => !selectedCats.has(c)).join(', ')}`);
  }

  notes.push(
    `Actions: ${addExisting.length} add_existing (${validCatalogActions.length} valid), ${addStructure.length} add_structure (wall=${hasWall}, door=${hasDoor}, linked=${doorLinked}), ${createAndAdd.length} create_and_add; buildValidatedProposal=${proposalValidationOk} (${validatedItems.length} validated items).`
  );

  return finalizeScore(scores, failures, notes, {
    actionCount: parsed.aksi.length,
    validCatalogCount: validCatalogActions.length,
    fabricatedIds,
    createAndAddCount: createAndAdd.length,
    hasWall,
    hasDoor,
    doorLinked,
    proposalValidationOk,
  });
}

function finalizeScore(scores, failures, notes, details = {}) {
  const weightedScore = Number(
    (
      (scores.catalogSelection * WEIGHTS.catalogSelection +
        scores.structuredJson * WEIGHTS.structuredJson +
        scores.indonesianUnderstanding * WEIGHTS.indonesianUnderstanding +
        scores.venueSpatial * WEIGHTS.venueSpatial +
        scores.budgetDimension * WEIGHTS.budgetDimension +
        scores.relevance * WEIGHTS.relevance +
        scores.reliability * WEIGHTS.reliability) /
      100
    ).toFixed(2)
  );
  return {
    weightedScore,
    breakdown: scores,
    failures,
    notes,
    details,
  };
}

function scoreScenario(scenario, rawResult) {
  if (scenario.flow === 'workspace') {
    return scoreWorkspaceScenario(scenario, rawResult);
  }
  return scoreRecommendationScenario(scenario, rawResult);
}

module.exports = {
  WEIGHTS,
  scoreScenario,
  scoreRecommendationScenario,
  scoreWorkspaceScenario,
};
