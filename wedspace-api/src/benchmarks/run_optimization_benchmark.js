/**
 * WedSpace Controlled Combined Optimization Benchmark
 * Evaluates Catalog Filtering x Gemini 3.6 Flash Thinking Levels (Default / Low / Minimal)
 *
 * Usage:
 *   node src/benchmarks/run_optimization_benchmark.js --dry-run
 *   node src/benchmarks/run_optimization_benchmark.js --live
 *
 * Guardrails:
 *  - Uses ONLY primary model `gemini-3.6-flash` and existing 15,000ms Workspace AI timeout.
 *  - Max 10 live requests (5 configurations x 2 Workspace AI scenarios: 30-item medium & 60-item complex).
 *  - Zero automatic retries; zero DB writes; preserves existing `results.json`.
 */

require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { GoogleGenAI } = require('@google/genai');
const geminiService = require('../services/gemini');
const { filterCatalogCandidates } = require('../services/aiCatalogFilter');
const { CATALOG_MEDIUM, SCENARIOS } = require('./fixtures');
const { buildRequestPayload, computeCostUsd, classifyError } = require('./run_gemini_benchmark');
const { scoreScenario } = require('./scorer');

const MODEL_ID = 'gemini-3.6-flash';
const TIMEOUT_MS = 15000;
const MAX_LIVE_CALLS = 10;

// 2 Workspace AI scenarios: Medium (30 items, ordinary multi-category) & Complex Large (60 items, structural + spatial)
const OPT_SCENARIOS = {
  B_WS: {
    id: 'B_WS',
    name: 'Scenario B (Medium 30-item Workspace AI — Ordinary Multi-Category)',
    flow: 'workspace',
    timeoutMs: TIMEOUT_MS,
    proyek: SCENARIOS.B.proyek,
    prompt:
      'Buatkan penataan pernikahan Modern Minimalist Ivory & Gold: pasang pelaminan modern ivory & gold di belakang tengah, karpet aisle putih glossy dari depan menuju pelaminan, 4 meja bundar banquet di area tengah, dan 1 photobooth panel ivory di sisi kanan. Gunakan aset yang tersedia di katalog resmi.',
    allowCustom: true,
    existingItems: [],
    katalog: CATALOG_MEDIUM,
    expectedStructures: [],
    expectedCatalogCategories: ['Pelaminan', 'Karpet', 'Meja', 'Photobooth'],
  },
  C_WS: {
    ...SCENARIOS.C,
    id: 'C_WS',
    name: 'Scenario C (Complex 60-item Workspace AI — Walls + Door + Multi-Category)',
    timeoutMs: TIMEOUT_MS,
  },
};

const CONFIGS = [
  { id: 'Baseline', useFilter: false, thinkingLevel: null, label: 'Full Catalog + Default Thinking' },
  { id: 'A', useFilter: true, thinkingLevel: null, label: 'Filtered Catalog + Default Thinking' },
  { id: 'B', useFilter: false, thinkingLevel: 'low', label: 'Full Catalog + Low Thinking' },
  { id: 'C', useFilter: true, thinkingLevel: 'low', label: 'Filtered Catalog + Low Thinking' },
  { id: 'D', useFilter: true, thinkingLevel: 'minimal', label: 'Filtered Catalog + Minimal Thinking' },
];

function scoreWorkspaceOrdinaryOrComplex(scenario, rawResult) {
  if (scenario.expectedStructures && scenario.expectedStructures.length === 0) {
    // Score B_WS cleanly using real buildValidatedProposal without expecting walls/doors
    const { buildValidatedProposal } = require('../services/aiWorkspaceService');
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
      return { weightedScore: 0, breakdown: scores, failures, notes, details: { proposalValidationOk: false } };
    }
    scores.reliability = 100;
    let parsed;
    try {
      parsed = JSON.parse(rawResult.text);
    } catch (err) {
      failures.push(`Malformed JSON: ${err.message}`);
      return { weightedScore: 5, breakdown: scores, failures, notes, details: { proposalValidationOk: false } };
    }
    if (!parsed || !Array.isArray(parsed.aksi) || parsed.aksi.length === 0 || typeof parsed.ringkasan !== 'string') {
      failures.push('Missing ringkasan or non-empty aksi array.');
      return { weightedScore: 9, breakdown: scores, failures, notes, details: { proposalValidationOk: false } };
    }
    const katalogMap = new Map(scenario.katalog.map((d) => [d.id, d]));
    let proposalValidationOk = false;
    let validatedItems = [];
    try {
      validatedItems = buildValidatedProposal({
        daftarAksi: parsed.aksi,
        katalogMap,
        existingWalls: [],
        proyek: scenario.proyek,
        mode: '3d',
        allowCustomRequested: true,
        canGenerateCustom: true,
        user: null,
      });
      proposalValidationOk = true;
    } catch (err) {
      failures.push(`Backend buildValidatedProposal rejected AI actions: ${err.message}`);
    }

    const addExisting = parsed.aksi.filter((a) => a?.jenis === 'add_existing');
    const createAndAdd = parsed.aksi.filter((a) => a?.jenis === 'create_and_add');
    const validCatalog = addExisting.filter((a) => katalogMap.has(Number(a.decoration_id)));
    const fabricatedIds = addExisting.length - validCatalog.length;
    if (fabricatedIds > 0) failures.push(`${fabricatedIds} fabricated decoration_id(s).`);
    if (createAndAdd.length > 0) failures.push(`Unnecessary create_and_add (${createAndAdd.length}) when catalog items exist.`);

    scores.structuredJson = proposalValidationOk ? 100 : 60;
    scores.catalogSelection = Math.max(0, (validCatalog.length > 0 ? 100 : 0) - fabricatedIds * 40 - createAndAdd.length * 25);
    scores.indonesianUnderstanding = parsed.ringkasan.length >= 20 ? 100 : 80;

    const venueWCm = scenario.proyek.panjang_venue * 100;
    const venueDCm = scenario.proyek.lebar_venue * 100;
    let outOfBounds = 0;
    for (const a of parsed.aksi) {
      if (a.posisi_x !== undefined && (a.posisi_x < 0 || a.posisi_x > venueWCm)) outOfBounds += 1;
      if (a.posisi_y !== undefined && (a.posisi_y < 0 || a.posisi_y > venueDCm)) outOfBounds += 1;
    }
    if (outOfBounds > 0) failures.push(`${outOfBounds} out-of-bounds coordinate(s).`);
    scores.venueSpatial = proposalValidationOk && outOfBounds === 0 ? 100 : proposalValidationOk ? 80 : 40;

    const totalCost = validCatalog.reduce((s, a) => s + katalogMap.get(Number(a.decoration_id)).harga * Math.max(1, Number(a.jumlah || 1)), 0);
    const mejaQty = validCatalog
      .filter((a) => katalogMap.get(Number(a.decoration_id)).kategori === 'Meja')
      .reduce((s, a) => s + Math.max(1, Number(a.jumlah || 1)), 0);
    let budDim = 100;
    if (totalCost > scenario.proyek.anggaran) {
      budDim -= 40;
      failures.push(`Total cost Rp ${totalCost.toLocaleString('id-ID')} exceeds budget.`);
    }
    if (mejaQty !== 4) {
      budDim -= 20;
      notes.push(`Requested 4 tables, got ${mejaQty}.`);
    }
    scores.budgetDimension = Math.max(0, budDim);

    const selectedCats = new Set(validCatalog.map((a) => katalogMap.get(Number(a.decoration_id)).kategori));
    const matchedCats = scenario.expectedCatalogCategories.filter((c) => selectedCats.has(c)).length;
    scores.relevance = Math.round((matchedCats / scenario.expectedCatalogCategories.length) * 100);
    if (matchedCats < scenario.expectedCatalogCategories.length) {
      failures.push(`Missing requested categories: ${scenario.expectedCatalogCategories.filter((c) => !selectedCats.has(c)).join(', ')}`);
    }

    const weightedScore = Number(
      (
        (scores.catalogSelection * 20 +
          scores.structuredJson * 20 +
          scores.indonesianUnderstanding * 15 +
          scores.venueSpatial * 20 +
          scores.budgetDimension * 10 +
          scores.relevance * 10 +
          scores.reliability * 5) /
        100
      ).toFixed(2)
    );
    notes.push(`Validated ${validatedItems.length} items across ${selectedCats.size} categories; cost Rp ${totalCost.toLocaleString('id-ID')}.`);
    return {
      weightedScore,
      breakdown: scores,
      failures,
      notes,
      details: { proposalValidationOk, validCatalogCount: validCatalog.length, fabricatedIds, createAndAddCount: createAndAdd.length },
    };
  }
  return scoreScenario(scenario, rawResult);
}

function estimateCost() {
  let estIn = 0;
  let estMaxOut = 0;
  const rows = [];
  for (const cfg of CONFIGS) {
    for (const sc of Object.values(OPT_SCENARIOS)) {
      const effectiveCatalog = cfg.useFilter
        ? filterCatalogCandidates({ katalog: sc.katalog, prompt: sc.prompt, proyek: sc.proyek }).candidates
        : sc.katalog;
      const payload = buildRequestPayload({ ...sc, katalog: effectiveCatalog });
      const inTok = Math.ceil(payload.estimatedChars / 2.5) + 400;
      estIn += inTok;
      estMaxOut += 4096;
      rows.push({
        config: cfg.id,
        scenario: sc.id,
        catalogSize: sc.katalog.length,
        candidateCount: effectiveCatalog.length,
        estInputTokens: inTok,
      });
    }
  }
  return {
    totalRequests: rows.length,
    worstCaseCost2026Usd: Number(computeCostUsd(MODEL_ID, estIn, estMaxOut, 2026).toFixed(5)),
    worstCaseCost2027Usd: Number(computeCostUsd(MODEL_ID, estIn, estMaxOut, 2027).toFixed(5)),
    rows,
  };
}

async function runLive() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length < 10) {
    throw new Error('GEMINI_API_KEY missing.');
  }
  const ai = new GoogleGenAI({ apiKey });
  const est = estimateCost();
  if (est.totalRequests > MAX_LIVE_CALLS) {
    throw new Error(`Planned ${est.totalRequests} > cap ${MAX_LIVE_CALLS}`);
  }

  console.log(`=== PRE-EXECUTION COST ESTIMATE (${est.totalRequests} live calls on ${MODEL_ID}) ===`);
  console.log(`Worst-case cost: $${est.worstCaseCost2026Usd} USD (2026) / $${est.worstCaseCost2027Usd} USD (2027)`);

  const runs = [];
  let callNum = 0;
  let okCount = 0;
  let failCount = 0;

  for (const cfg of CONFIGS) {
    for (const sc of Object.values(OPT_SCENARIOS)) {
      callNum += 1;
      const tFilter0 = performance.now();
      const filterRes = cfg.useFilter
        ? filterCatalogCandidates({ katalog: sc.katalog, prompt: sc.prompt, proyek: sc.proyek })
        : { candidates: sc.katalog, meta: { originalCount: sc.katalog.length, filteredCount: sc.katalog.length, mode: 'full_unfiltered' } };
      const filterMs = Number((performance.now() - tFilter0).toFixed(2));

      const effectiveScenario = { ...sc, katalog: filterRes.candidates };
      const payload = buildRequestPayload(effectiveScenario);
      const genConfig = {
        ...payload.config,
        ...(cfg.thinkingLevel ? { thinkingConfig: { thinkingLevel: cfg.thinkingLevel } } : {}),
      };

      console.log(
        `\n[${callNum}/${est.totalRequests}] Config ${cfg.id} (${cfg.label}) | ${sc.id} | items ${sc.katalog.length}->${filterRes.candidates.length} | thinking=${cfg.thinkingLevel || 'default'}`
      );

      const t0 = performance.now();
      let rawResult;
      try {
        const res = await geminiService.jalankanDenganTimeout(
          (signal) =>
            ai.models.generateContent({
              model: MODEL_ID,
              contents: payload.contents,
              config: { ...genConfig, abortSignal: signal },
            }),
          TIMEOUT_MS
        );
        const providerLatencyMs = Math.round(performance.now() - t0);
        const u = res?.usageMetadata || {};
        okCount += 1;
        rawResult = {
          ok: true,
          timedOut: false,
          httpStatus: 200,
          errorCategory: null,
          errorMessage: null,
          returnedModel: res?.modelVersion || null,
          providerLatencyMs,
          inputTokens: Number(u.promptTokenCount || 0),
          outputTokens: Number(u.candidatesTokenCount || 0),
          thinkingTokens: Number(u.thoughtsTokenCount || 0),
          text: res?.text || '',
        };
      } catch (err) {
        const providerLatencyMs = Math.round(performance.now() - t0);
        const cl = classifyError(err);
        failCount += 1;
        rawResult = {
          ok: false,
          timedOut: cl.category === 'TIMEOUT',
          httpStatus: cl.httpStatus,
          errorCategory: cl.category,
          errorMessage: String(err?.message || 'Unknown error').slice(0, 250),
          returnedModel: null,
          providerLatencyMs,
          inputTokens: 0,
          outputTokens: 0,
          thinkingTokens: 0,
          text: '',
        };
      }

      const tVal0 = performance.now();
      // Validate against FULL authorized catalog (just like backend does with katalogMap)
      const evaluation = scoreWorkspaceOrdinaryOrComplex(sc, rawResult);
      const validationMs = Number((performance.now() - tVal0).toFixed(2));
      const cost2026 = Number(computeCostUsd(MODEL_ID, rawResult.inputTokens, rawResult.outputTokens + rawResult.thinkingTokens, 2026).toFixed(6));
      const cost2027 = Number(computeCostUsd(MODEL_ID, rawResult.inputTokens, rawResult.outputTokens + rawResult.thinkingTokens, 2027).toFixed(6));

      console.log(
        `  -> ok=${rawResult.ok} | latency=${rawResult.providerLatencyMs}ms (filter ${filterMs}ms, val ${validationMs}ms) | tokens in=${rawResult.inputTokens} out=${rawResult.outputTokens} think=${rawResult.thinkingTokens} | valid=${evaluation.details?.proposalValidationOk} | score=${evaluation.weightedScore}/100 | cost=$${cost2026}`
      );
      if (evaluation.failures.length > 0) {
        console.log(`  -> failures: ${evaluation.failures.join(' ; ')}`);
      }

      runs.push({
        configId: cfg.id,
        configLabel: cfg.label,
        useFilter: cfg.useFilter,
        thinkingLevel: cfg.thinkingLevel || 'default',
        scenarioId: sc.id,
        catalogSize: sc.katalog.length,
        candidateCount: filterRes.candidates.length,
        filterMs,
        validationMs,
        returnedModel: rawResult.returnedModel,
        ok: rawResult.ok,
        timedOut: rawResult.timedOut,
        httpStatus: rawResult.httpStatus,
        errorCategory: rawResult.errorCategory,
        errorMessage: rawResult.errorMessage,
        providerLatencyMs: rawResult.providerLatencyMs,
        inputTokens: rawResult.inputTokens,
        outputTokens: rawResult.outputTokens,
        thinkingTokens: rawResult.thinkingTokens,
        cost2026Usd: cost2026,
        cost2027Usd: cost2027,
        evaluation,
      });
    }
  }

  const totalCost2026 = Number(runs.reduce((s, r) => s + r.cost2026Usd, 0).toFixed(6));
  const totalCost2027 = Number(runs.reduce((s, r) => s + r.cost2027Usd, 0).toFixed(6));
  const out = {
    timestamp: new Date().toISOString(),
    model: MODEL_ID,
    timeoutMs: TIMEOUT_MS,
    liveCallsMade: callNum,
    liveSuccessCount: okCount,
    liveFailureCount: failCount,
    totalCost2026Usd: totalCost2026,
    totalCost2027Usd: totalCost2027,
    runs,
  };
  const outPath = path.join(__dirname, 'optimization_results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
  console.log(`\n=== OPTIMIZATION BENCHMARK COMPLETE ===`);
  console.log(`Calls: ${callNum} (${okCount} ok, ${failCount} failed) | Cost: $${totalCost2026} (2026) / $${totalCost2027} (2027)`);
  console.log(`Saved: ${outPath}`);
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--live')) {
    runLive().catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
  } else {
    console.log(JSON.stringify(estimateCost(), null, 2));
  }
}

module.exports = { CONFIGS, OPT_SCENARIOS, estimateCost };
