/**
 * Unit Tests — Catalog Candidate Filtering & Thinking-Level Task Classification
 * Zero paid API calls, zero DB writes.
 *
 * Covers Section 4 Scenarios A–F and Section 12 requirements:
 *  - Scenario A (15-item small catalog)
 *  - Scenario B (30-item medium catalog with Pelaminan, Karpet merah, Meja penerima tamu, Photobooth)
 *  - Scenario C (60-item large catalog with explicit names, budget, venue dimensions, spatial instructions)
 *  - Scenario D (Ambiguous request broadening)
 *  - Scenario E (Private/Community/Platform mix — unauthorized decoy excluded by auth layer)
 *  - Scenario F (Missing category / asset — no fabricated IDs, graceful fallback)
 *  - Determinism, Indonesian synonyms, adaptive limits, task complexity classification
 */

const assert = require('node:assert/strict');
const { CATALOG_SMALL, CATALOG_MEDIUM, CATALOG_LARGE, SCENARIOS } = require('../benchmarks/fixtures');
const {
  filterCatalogCandidates,
  classifyWorkspaceComplexity,
  supportsThinkingLevel,
  resolveWorkspaceThinkingConfig,
} = require('../services/aiCatalogFilter');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    failed += 1;
  }
}

test('1. Scenario A (15-item small catalog) preserves all authorized items without over-filtering', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_SMALL,
    prompt: 'Pasang pelaminan rustic kayu, meja bundar, dan standing flower',
    proyek: SCENARIOS.A.proyek,
  });
  assert.equal(res.meta.originalCount, 15);
  assert.equal(res.meta.filteredCount, 15);
  assert.equal(res.meta.mode, 'small_full');
  // Top ranked should prioritize explicitly requested Pelaminan Rustic (101) & Meja Bundar (104), not traps (114, 115)
  const top3Ids = res.candidates.slice(0, 3).map((c) => c.id);
  assert.ok(top3Ids.includes(101) && top3Ids.includes(104), `Expected 101 and 104 in top 3, got ${top3Ids}`);
  const idx114 = res.candidates.findIndex((c) => c.id === 114);
  const idx115 = res.candidates.findIndex((c) => c.id === 115);
  assert.ok(idx114 > 5 && idx115 > 5, 'Oversized/over-budget traps must be ranked below fitting items');
});

test('2. Scenario B (30-item medium catalog) preserves explicit requests & Indonesian synonyms', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_MEDIUM,
    prompt: 'Buatkan penataan pernikahan dengan pelaminan, karpet lorong, meja penerima tamu, dan photobooth.',
    proyek: SCENARIOS.B.proyek,
  });
  assert.equal(res.meta.originalCount, 30);
  assert.ok(res.meta.filteredCount >= 15 && res.meta.filteredCount <= 25, `Expected 15-25 candidates, got ${res.meta.filteredCount}`);
  const cats = new Set(res.candidates.map((c) => c.kategori));
  for (const requiredCat of ['Pelaminan', 'Karpet', 'Meja', 'Photobooth']) {
    assert.ok(cats.has(requiredCat), `Missing explicitly requested category: ${requiredCat}`);
  }
  // Explicitly requested Meja Penerima Tamu (212) must be preserved
  assert.ok(res.candidates.some((c) => c.id === 212), 'Meja Penerima Tamu (212) must be included');
});

test('3. Scenario C (60-item large catalog) reduces payload ~60% while keeping all requested items & categories', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_LARGE,
    prompt: SCENARIOS.C.prompt,
    proyek: SCENARIOS.C.proyek,
  });
  assert.equal(res.meta.originalCount, 60);
  assert.ok(res.meta.filteredCount >= 15 && res.meta.filteredCount <= 25, `Expected 15-25 candidates, got ${res.meta.filteredCount}`);
  const ids = new Set(res.candidates.map((c) => c.id));
  assert.ok(ids.has(316), 'Must include Pelaminan Modern Ivory & Gold (316)');
  assert.ok(ids.has(319), 'Must include Meja Bundar Banquet 180cm (319)');
  assert.ok(ids.has(318), 'Must include Photobooth Panel Ivory Geometris (318)');
});

test('4. Scenario C2 (English + Indonesian synonyms: wedding stage, red carpet, reception table)', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_LARGE,
    prompt: 'Create a wedding arrangement with a wedding stage, red carpet from entrance to stage, reception table, and flower arrangement.',
    proyek: SCENARIOS.C.proyek,
  });
  const ids = new Set(res.candidates.map((c) => c.id));
  assert.ok(ids.has(353), 'Must include Karpet Merah Royal 10m (353) via red carpet synonym');
  const cats = new Set(res.candidates.map((c) => c.kategori));
  for (const c of ['Pelaminan', 'Karpet', 'Meja', 'Bunga']) {
    assert.ok(cats.has(c), `Missing synonym-matched category: ${c}`);
  }
});

test('5. Scenario D (Ambiguous request) broadens candidate set across diverse categories', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_LARGE,
    prompt: 'Tolong hias venue ini agar terlihat indah dan elegan.',
    proyek: SCENARIOS.C.proyek,
  });
  assert.equal(res.meta.ambiguous, true);
  assert.equal(res.meta.mode, 'ambiguous_broadened');
  assert.ok(res.meta.filteredCount >= 25, `Ambiguous request should broaden candidates, got ${res.meta.filteredCount}`);
  const cats = new Set(res.candidates.map((c) => c.kategori));
  assert.ok(cats.size >= 8, `Ambiguous request should cover diverse categories, got ${cats.size}`);
});

test('6. Scenario E (Private & Community mix) preserves authorized sources & never invents unauthorized IDs', () => {
  // Simulate authorized catalog (platform + community + own private) — other WO private decoy (999) is already excluded by SQL auth
  const authorizedSubset = CATALOG_LARGE.slice(0, 35);
  const authorizedIds = new Set(authorizedSubset.map((i) => i.id));
  const res = filterCatalogCandidates({
    katalog: authorizedSubset,
    prompt: 'Tambahkan welcome sign cermin bingkai emas dan gapura masuk floral ivory',
    proyek: SCENARIOS.C.proyek,
  });
  assert.ok(res.candidates.every((c) => authorizedIds.has(c.id)), 'Every candidate must belong to authorized set');
  assert.ok(!res.candidates.some((c) => c.id === 999), 'Unauthorized decoy ID must never appear');
  assert.ok(res.candidates.some((c) => c.id === 329 && c.sumber_katalog === 'katalog_saya'), 'Own private asset (329) preserved');
  assert.ok(res.candidates.some((c) => c.id === 330 && c.sumber_katalog === 'komunitas'), 'Community asset (330) preserved');
});

test('7. Scenario F (Missing category/asset) returns safe fallback candidates without fabricating IDs', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_LARGE,
    prompt: 'Buatkan gazebo kaca transparan heksagonal dengan air mancur marmer di tengah',
    proyek: SCENARIOS.C.proyek,
  });
  assert.ok(res.candidates.length >= 15);
  const authorizedIds = new Set(CATALOG_LARGE.map((i) => i.id));
  assert.ok(res.candidates.every((c) => authorizedIds.has(c.id)));
});

test('8. Deterministic output: identical inputs always produce identical ordered IDs', () => {
  const r1 = filterCatalogCandidates({ katalog: CATALOG_LARGE, prompt: SCENARIOS.C.prompt, proyek: SCENARIOS.C.proyek });
  const r2 = filterCatalogCandidates({ katalog: CATALOG_LARGE, prompt: SCENARIOS.C.prompt, proyek: SCENARIOS.C.proyek });
  assert.deepEqual(r1.candidates.map((c) => c.id), r2.candidates.map((c) => c.id));
});

test('9. Task complexity classifier protects structural & multi-category spatial requests', () => {
  const simple = classifyWorkspaceComplexity({
    prompt: 'Tambahkan 4 meja bundar tamu di tengah',
    proyek: SCENARIOS.B.proyek,
  });
  assert.equal(simple.complexity, 'simple');

  const structural = classifyWorkspaceComplexity({
    prompt: 'Tambahkan tembok partisi dengan pintu masuk di sisi depan',
    proyek: SCENARIOS.C.proyek,
  });
  assert.equal(structural.complexity, 'complex');
  assert.equal(structural.hasStructure, true);

  const complexLayout = classifyWorkspaceComplexity({
    prompt: SCENARIOS.C.prompt,
    proyek: SCENARIOS.C.proyek,
  });
  assert.equal(complexLayout.complexity, 'complex');
  assert.ok(complexLayout.reasons.includes('structural_elements'));
});

test('10. Thinking config resolution supports default, low, minimal, task_based & protects fallback Flash-Lite models', () => {
  // Primary model gemini-3.6-flash supports thinkingLevel; fallback flash-lite does not
  assert.equal(supportsThinkingLevel('gemini-3.6-flash'), true);
  assert.equal(supportsThinkingLevel('gemini-3.5-flash-lite'), false);
  assert.equal(supportsThinkingLevel('gemini-3.1-flash-lite'), false);
  assert.equal(supportsThinkingLevel('gemini-flash-lite-latest'), false);

  const simplePrompt = 'Tambahkan 4 meja bundar di tengah';
  const structuralPrompt = SCENARIOS.C.prompt;

  // Default strategy preserves undefined thinkingConfig
  const defRes = resolveWorkspaceThinkingConfig({
    model: 'gemini-3.6-flash',
    prompt: simplePrompt,
    proyek: SCENARIOS.B.proyek,
    strategy: 'default',
  });
  assert.equal(defRes.thinkingConfig, undefined);
  assert.equal(defRes.thinkingLevel, 'default');
  assert.equal(defRes.applied, false);

  // Explicit low & minimal strategies produce SDK-compatible thinkingConfig
  const lowRes = resolveWorkspaceThinkingConfig({
    model: 'gemini-3.6-flash',
    prompt: simplePrompt,
    proyek: SCENARIOS.B.proyek,
    strategy: 'low',
  });
  assert.deepEqual(lowRes.thinkingConfig, { thinkingLevel: 'low' });

  const minRes = resolveWorkspaceThinkingConfig({
    model: 'gemini-3.6-flash',
    prompt: simplePrompt,
    proyek: SCENARIOS.B.proyek,
    strategy: 'minimal',
  });
  assert.deepEqual(minRes.thinkingConfig, { thinkingLevel: 'minimal' });

  // Task-based: simple decoration -> low; structural/complex -> default (undefined)
  const taskSimple = resolveWorkspaceThinkingConfig({
    model: 'gemini-3.6-flash',
    prompt: simplePrompt,
    proyek: SCENARIOS.B.proyek,
    strategy: 'task_based',
  });
  assert.deepEqual(taskSimple.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(taskSimple.classification.complexity, 'simple');

  const taskComplex = resolveWorkspaceThinkingConfig({
    model: 'gemini-3.6-flash',
    prompt: structuralPrompt,
    proyek: SCENARIOS.C.proyek,
    strategy: 'task_based',
  });
  assert.equal(taskComplex.thinkingConfig, undefined);
  assert.equal(taskComplex.thinkingLevel, 'default');
  assert.equal(taskComplex.classification.complexity, 'complex');

  // Fallback Flash-Lite model never receives thinkingConfig even when strategy='low'
  const fallbackRes = resolveWorkspaceThinkingConfig({
    model: 'gemini-3.5-flash-lite',
    prompt: simplePrompt,
    proyek: SCENARIOS.B.proyek,
    strategy: 'low',
  });
  assert.equal(fallbackRes.thinkingConfig, undefined);
  assert.equal(fallbackRes.applied, false);
});

test('11. Adaptive candidate limits expand above 25 when 6+ distinct categories are requested', () => {
  const res = filterCatalogCandidates({
    katalog: CATALOG_LARGE,
    prompt: 'Siapkan pelaminan, karpet merah, meja tamu, kursi tiffany, photobooth, standing flower, chandelier kristal, sofa pengantin, dan welcome sign.',
    proyek: SCENARIOS.C.proyek,
  });
  assert.ok(res.meta.detectedCategories.length >= 8, `Expected >=8 categories, got ${res.meta.detectedCategories.length}`);
  assert.ok(res.meta.filteredCount > 25, `Adaptive limit should expand above 25 for 8+ categories, got ${res.meta.filteredCount}`);
  const cats = new Set(res.candidates.map((c) => c.kategori));
  for (const c of ['Pelaminan', 'Karpet', 'Meja', 'Kursi', 'Photobooth', 'Bunga', 'Lighting', 'Sofa', 'Welcome Sign']) {
    assert.ok(cats.has(c), `Expected category ${c} to be represented`);
  }
});

console.log(`\n========================================`);
console.log(`AI CATALOG FILTER UNIT TESTS: ${passed}/${passed + failed} PASSED`);
console.log(`========================================`);
if (failed > 0) process.exit(1);
