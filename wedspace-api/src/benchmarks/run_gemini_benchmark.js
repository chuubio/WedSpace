/**
 * WedSpace Controlled Gemini Model Benchmark Harness (Isolated — Zero Production Changes)
 *
 * Usage:
 *   node src/benchmarks/run_gemini_benchmark.js --dry-run   (Cost estimate only, 0 live generateContent calls)
 *   node src/benchmarks/run_gemini_benchmark.js --live      (Max 15 live generateContent calls, no retries)
 *
 * Strict Guardrails:
 *  - Evaluates current baseline (gemini-3.5-flash) + 4 mandatory candidates
 *    (gemini-3.6-flash, gemini-3.8-flash, gemini-4-hydrogen, gemini-3.5-flash-lite).
 *  - Exactly 3 scenarios per model (A: 15 items, B: 30 items, C: 60 items) = max 15 live requests.
 *  - Never retries a failed request automatically.
 *  - Caps maxOutputTokens to bound maximum possible token cost.
 *  - Never prints API keys or secrets, and never touches production DB or production config.
 */

require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { GoogleGenAI } = require('@google/genai');
const geminiService = require('../services/gemini');
const { SCENARIOS } = require('./fixtures');
const { scoreScenario } = require('./scorer');

const MAX_LIVE_CALLS = 15;
const MAX_OUTPUT_TOKENS = 4096;

// Official Google Gemini API pricing verified 2026-12-09 (USD per 1M tokens)
// Thinking tokens are billed at the output token rate on all tested models.
const PRICING_PER_1M = {
  'gemini-3.5-flash': {
    input2026: 0.75,
    output2026: 3.75,
    input2027: 1.50,
    output2027: 7.50,
    note: 'Deprecated; auto-routed to gemini-3.6-flash',
  },
  'gemini-3.6-flash': {
    input2026: 0.75,
    output2026: 3.75,
    input2027: 1.50,
    output2027: 7.50,
    note: 'Introductory Flash rate through 2026-12-31; standard $1.50/$7.50 effective 2027-01-01',
  },
  'gemini-3.8-flash': {
    input2026: 0.75,
    output2026: 3.75,
    input2027: 1.50,
    output2027: 7.50,
    note: 'Introductory Flash rate through 2026-12-31; standard $1.50/$7.50 effective 2027-01-01',
  },
  'gemini-4-hydrogen': {
    input2026: 1.50,
    output2026: 7.50,
    input2027: 1.50,
    output2027: 7.50,
    note: 'Standard Gemini 4 rate; unaffected by Jan 1, 2027 Flash-tier doubling',
  },
  'gemini-3.5-flash-lite': {
    input2026: 0.30,
    output2026: 2.50,
    input2027: 0.30,
    output2027: 2.50,
    note: 'Flash-Lite tier; unaffected by Jan 1, 2027 Flash-tier doubling',
  },
};

const TARGET_MODELS = [
  { id: 'gemini-3.5-flash', role: 'baseline (deprecated -> auto-routed)' },
  { id: 'gemini-3.6-flash', role: 'candidate (explicit replacement)' },
  { id: 'gemini-3.8-flash', role: 'candidate (newer agentic Flash)' },
  { id: 'gemini-4-hydrogen', role: 'candidate (Gemini 4 everyday agentic)' },
  { id: 'gemini-3.5-flash-lite', role: 'candidate (cost-efficient / fallback)' },
];

// Exact production schemas copied without modifying production code
function skemaRekomendasi() {
  return {
    type: 'object',
    properties: {
      rekomendasi: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            decoration_id: { type: 'integer', format: 'int32', description: 'ID dekorasi dari katalog yang diberikan ke AI.' },
            alasan: { type: 'string', description: 'Alasan rekomendasi dalam bahasa Indonesia.' },
            jumlah_disarankan: { type: 'integer', format: 'int32', description: 'Jumlah dekorasi yang disarankan (bilangan bulat positif).' },
          },
          required: ['decoration_id', 'alasan', 'jumlah_disarankan'],
          additionalProperties: false,
        },
      },
      ringkasan: { type: 'string', description: 'Ringkasan singkat rekomendasi dalam bahasa Indonesia.' },
    },
    required: ['rekomendasi', 'ringkasan'],
    additionalProperties: false,
  };
}

const WORKSPACE_AI_INSTRUCTION = `Kamu adalah AI Workspace Assistant yang sadar-katalog untuk aplikasi perencanaan venue pernikahan WedSpace (mendukung Workspace 2D dan 3D).

Tugasmu adalah menafsirkan permintaan Wedding Organizer (WO), mencari aset yang paling cocok di katalog resmi WedSpace terlebih dahulu, lalu menghasilkan proposal terstruktur untuk penempatan dekorasi dan/atau struktur ruangan (tembok, pintu, jendela) pada denah venue.

Aturan wajib:
1. CARI KATALOG TERLEBIH DAHULU: Periksa daftar \`katalog\` (mencakup aset platform WedSpace, Katalog Komunitas publik, dan Katalog Saya milik WO saat ini). Evaluasi kesesuaian secara menyeluruh berdasarkan kategori, tema, gaya, dimensi fisik, deskripsi, dan kebutuhan venue — bukan sekadar kesamaan kata kunci dangkal.
2. JANGAN DUPLIKASI ASET: Jika aset yang sesuai sudah tersedia di \`katalog\`, WAJIB pilih aset tersebut menggunakan aksi "add_existing" dengan \`decoration_id\` asli dari \`katalog\`. Jangan membuat aset custom jika aset katalog sudah memadai.
3. JANGAN MENGARANG ID ATAU URL: Jangan pernah mengarang \`decoration_id\`, path file, atau URL aset.
4. ASET CUSTOM HANYA JIKA PERLU: Jika benar-benar tidak ada aset katalog yang cocok DAN \`allow_custom\` bernilai true, usulkan aksi "create_and_add" lengkap dengan \`nama_dekorasi\`, \`kategori\`, \`panjang\` (cm), \`lebar\` (cm), \`tinggi\` (cm), \`warna_utama\` (hex seperti #F3ECE0), \`gaya\`, \`material\`, dan \`deskripsi\`. JANGAN mengarang harga pasar (biarkan harga ditentukan oleh WO).
5. STRUKTUR RUANGAN (TEMBOK, PINTU, JENDELA): Jangan pernah menyimpan tembok, partisi, pintu, atau jendela sebagai dekorasi biasa. Gunakan aksi "add_structure" dengan \`tipe\` ("wall" | "door" | "window"). Pintu dan jendela HARUS menempel pada tembok induk (\`parent_id\` ke ID tembok eksisting atau \`temp_id\` tembok pada batch yang sama).
6. KOORDINAT & BATAS VENUE: Koordinat \`posisi_x\` dan \`posisi_y\` menggunakan centimeter fisik relatif terhadap sudut kiri atas venue (0,0) sampai (panjang_venue_m*100, lebar_venue_m*100). Pastikan posisi tidak keluar dari batas venue.
7. Kembalikan JSON valid sesuai skema yang diberikan beserta alasan pemilihan yang singkat dan jelas dalam bahasa Indonesia.`;

function skemaWorkspaceAi() {
  return {
    type: 'object',
    properties: {
      ringkasan: { type: 'string', description: 'Ringkasan singkat proposal penataan dalam bahasa Indonesia.' },
      aksi: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            jenis: { type: 'string', enum: ['add_existing', 'create_and_add', 'add_structure'] },
            decoration_id: { type: 'integer' },
            temp_id: { type: 'string' },
            parent_id: { type: 'string' },
            posisi_x: { type: 'number' },
            posisi_y: { type: 'number' },
            rotasi: { type: 'number' },
            jumlah: { type: 'integer' },
            alasan: { type: 'string' },
            custom_dekorasi: {
              type: 'object',
              properties: {
                nama_dekorasi: { type: 'string' },
                kategori: { type: 'string' },
                panjang: { type: 'number' },
                lebar: { type: 'number' },
                tinggi: { type: 'number' },
                warna_utama: { type: 'string' },
                gaya: { type: 'string' },
                material: { type: 'string' },
                deskripsi: { type: 'string' },
              },
            },
            struktur: {
              type: 'object',
              properties: {
                tipe: { type: 'string', enum: ['wall', 'door', 'window'] },
                label: { type: 'string' },
                panjang: { type: 'number' },
                tebal: { type: 'number' },
                tinggi: { type: 'number' },
                warna: { type: 'string' },
              },
            },
          },
          required: ['jenis'],
        },
      },
    },
    required: ['ringkasan', 'aksi'],
  };
}

function buildRequestPayload(scenario) {
  if (scenario.flow === 'workspace') {
    const userText = `Permintaan WO: "${scenario.prompt}"\nData Workspace:\n${JSON.stringify({
      proyek: {
        panjang_venue_m: scenario.proyek.panjang_venue,
        lebar_venue_m: scenario.proyek.lebar_venue,
        tema: scenario.proyek.tema || '',
        jumlah_tamu: scenario.proyek.jumlah_tamu ?? null,
      },
      allow_custom: scenario.allowCustom,
      jumlah_item_saat_ini: scenario.existingItems.length,
      katalog: scenario.katalog.slice(0, 60),
    })}\nKembalikan daftar aksi JSON yang paling akurat.`;

    return {
      contents: { role: 'user', parts: [{ text: userText }] },
      config: {
        systemInstruction: WORKSPACE_AI_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: skemaWorkspaceAi(),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
      estimatedChars: WORKSPACE_AI_INSTRUCTION.length + userText.length,
    };
  }

  const proyekMinim = geminiService.sanitizeProyekForGemini(scenario.proyek);
  const userText = `Buatkan rekomendasi dekorasi pernikahan berdasarkan data proyek dan katalog berikut:\n${JSON.stringify({
    proyek: proyekMinim,
    katalog: scenario.katalog,
  })}\n\nBerikan rekomendasi dalam format JSON yang diminta.`;

  return {
    contents: { role: 'user', parts: [{ text: userText }] },
    config: {
      systemInstruction: geminiService.SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: skemaRekomendasi(),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    },
    estimatedChars: geminiService.SYSTEM_INSTRUCTION.length + userText.length,
  };
}

function computeCostUsd(modelId, inputTokens, outputPlusThinkingTokens, year = 2026) {
  const p = PRICING_PER_1M[modelId];
  if (!p) return 0;
  const inRate = year === 2027 ? p.input2027 : p.input2026;
  const outRate = year === 2027 ? p.output2027 : p.output2026;
  return (inputTokens / 1e6) * inRate + (outputPlusThinkingTokens / 1e6) * outRate;
}

function classifyError(err) {
  if (err?.kode === 'GEMINI_TIMEOUT' || String(err?.message || '').includes('GEMINI_TIMEOUT')) {
    return { httpStatus: null, category: 'TIMEOUT', fallbackEligible: true };
  }
  const status = Number(err?.status ?? err?.code ?? err?.error?.code ?? 0) || null;
  const fallbackEligible = geminiService.galatModelBisaDicadangkan(err);
  let category = 'UNKNOWN_ERROR';
  if (status === 401 || status === 403) category = 'AUTH_ERROR';
  else if (status === 404) category = 'MODEL_NOT_FOUND';
  else if (status === 429) category = 'RATE_LIMIT_OR_QUOTA';
  else if (status === 503 || status === 500) category = 'SERVICE_UNAVAILABLE';
  else if (status === 400) category = 'BAD_REQUEST_OR_SCHEMA';
  return { httpStatus: status, category, fallbackEligible };
}

function estimateMaxBenchmarkCost() {
  const scenarioList = Object.values(SCENARIOS);
  let totalWorstCase2026 = 0;
  let totalWorstCase2027 = 0;
  const perModel = [];

  for (const m of TARGET_MODELS) {
    let modelInTokens = 0;
    let modelMaxOutTokens = 0;
    for (const sc of scenarioList) {
      const payload = buildRequestPayload(sc);
      // Conservative upper bound: ~1 token per 2.5 chars + 400 schema overhead
      modelInTokens += Math.ceil(payload.estimatedChars / 2.5) + 400;
      modelMaxOutTokens += MAX_OUTPUT_TOKENS;
    }
    const cost2026 = computeCostUsd(m.id, modelInTokens, modelMaxOutTokens, 2026);
    const cost2027 = computeCostUsd(m.id, modelInTokens, modelMaxOutTokens, 2027);
    totalWorstCase2026 += cost2026;
    totalWorstCase2027 += cost2027;
    perModel.push({
      model: m.id,
      requests: scenarioList.length,
      estMaxInputTokens: modelInTokens,
      maxOutputTokens: modelMaxOutTokens,
      worstCaseCost2026Usd: Number(cost2026.toFixed(5)),
      worstCaseCost2027Usd: Number(cost2027.toFixed(5)),
    });
  }

  return {
    totalRequests: TARGET_MODELS.length * scenarioList.length,
    maxOutputTokensPerRequest: MAX_OUTPUT_TOKENS,
    totalWorstCase2026Usd: Number(totalWorstCase2026.toFixed(5)),
    totalWorstCase2027Usd: Number(totalWorstCase2027.toFixed(5)),
    perModel,
  };
}

async function runLiveBenchmark() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length < 10) {
    throw new Error('GEMINI_API_KEY is missing. Cannot run live benchmark.');
  }

  const sdkPkg = require('../../node_modules/@google/genai/package.json');
  const ai = new GoogleGenAI({ apiKey });
  const costEstimate = estimateMaxBenchmarkCost();

  if (costEstimate.totalRequests > MAX_LIVE_CALLS) {
    throw new Error(`Planned requests (${costEstimate.totalRequests}) exceed hard cap (${MAX_LIVE_CALLS}).`);
  }

  console.log('=== PRE-EXECUTION WORST-CASE COST ESTIMATE ===');
  console.log(`Planned live requests: ${costEstimate.totalRequests} (hard cap: ${MAX_LIVE_CALLS})`);
  console.log(`Worst-case total cost (2026 pricing): $${costEstimate.totalWorstCase2026Usd.toFixed(5)} USD`);
  console.log(`Worst-case total cost (2027 pricing): $${costEstimate.totalWorstCase2027Usd.toFixed(5)} USD`);

  let liveCallsMade = 0;
  let liveSuccessCount = 0;
  let liveFailureCount = 0;
  const runs = [];

  for (const modelInfo of TARGET_MODELS) {
    for (const scKey of ['A', 'B', 'C']) {
      if (liveCallsMade >= MAX_LIVE_CALLS) {
        throw new Error('Hard live-call cap reached; aborting further requests.');
      }

      const scenario = SCENARIOS[scKey];
      const payload = buildRequestPayload(scenario);
      liveCallsMade += 1;

      console.log(`\n[${liveCallsMade}/${costEstimate.totalRequests}] Testing ${modelInfo.id} | Scenario ${scKey} (${scenario.flow}, timeout ${scenario.timeoutMs}ms)...`);

      const t0 = performance.now();
      let rawResult;
      try {
        const response = await geminiService.jalankanDenganTimeout(
          (signal) =>
            ai.models.generateContent({
              model: modelInfo.id,
              contents: payload.contents,
              config: {
                ...payload.config,
                abortSignal: signal,
              },
            }),
          scenario.timeoutMs
        );
        const providerLatencyMs = Math.round(performance.now() - t0);
        const usage = response?.usageMetadata || {};
        const inputTokens = Number(usage.promptTokenCount || 0);
        const outputTokens = Number(usage.candidatesTokenCount || 0);
        const thinkingTokens = Number(usage.thoughtsTokenCount || 0);
        const returnedModel = response?.modelVersion || null;
        const text = response?.text || '';

        liveSuccessCount += 1;
        rawResult = {
          ok: true,
          timedOut: false,
          httpStatus: 200,
          errorCategory: null,
          errorMessage: null,
          requestedModel: modelInfo.id,
          returnedModel,
          providerLatencyMs,
          inputTokens,
          outputTokens,
          thinkingTokens,
          totalTokens: Number(usage.totalTokenCount || inputTokens + outputTokens + thinkingTokens),
          text,
        };
      } catch (err) {
        const providerLatencyMs = Math.round(performance.now() - t0);
        const classified = classifyError(err);
        liveFailureCount += 1;
        rawResult = {
          ok: false,
          timedOut: classified.category === 'TIMEOUT',
          httpStatus: classified.httpStatus,
          errorCategory: classified.category,
          errorMessage: String(err?.message || 'Unknown error').slice(0, 300),
          fallbackEligible: classified.fallbackEligible,
          requestedModel: modelInfo.id,
          returnedModel: null,
          providerLatencyMs,
          inputTokens: 0,
          outputTokens: 0,
          thinkingTokens: 0,
          totalTokens: 0,
          text: '',
        };
      }

      const tVal0 = performance.now();
      const evaluation = scoreScenario(scenario, rawResult);
      const localValidationMs = Number((performance.now() - tVal0).toFixed(2));

      const billedOutTokens = rawResult.outputTokens + rawResult.thinkingTokens;
      const actualCost2026Usd = Number(computeCostUsd(modelInfo.id, rawResult.inputTokens, billedOutTokens, 2026).toFixed(6));
      const actualCost2027Usd = Number(computeCostUsd(modelInfo.id, rawResult.inputTokens, billedOutTokens, 2027).toFixed(6));

      console.log(
        `  -> ok=${rawResult.ok} | returned=${rawResult.returnedModel || 'n/a'} | latency=${rawResult.providerLatencyMs}ms (val ${localValidationMs}ms) | tokens in=${rawResult.inputTokens} out=${rawResult.outputTokens} think=${rawResult.thinkingTokens} | score=${evaluation.weightedScore}/100`
      );
      if (evaluation.failures.length > 0) {
        console.log(`  -> failures: ${evaluation.failures.join(' ; ')}`);
      }

      runs.push({
        model: modelInfo.id,
        role: modelInfo.role,
        scenarioId: scKey,
        scenarioFlow: scenario.flow,
        catalogSize: scenario.katalog.length,
        timeoutMs: scenario.timeoutMs,
        requestedModel: rawResult.requestedModel,
        returnedModel: rawResult.returnedModel,
        ok: rawResult.ok,
        timedOut: rawResult.timedOut,
        httpStatus: rawResult.httpStatus,
        errorCategory: rawResult.errorCategory,
        errorMessage: rawResult.errorMessage,
        providerLatencyMs: rawResult.providerLatencyMs,
        localValidationMs,
        inputTokens: rawResult.inputTokens,
        outputTokens: rawResult.outputTokens,
        thinkingTokens: rawResult.thinkingTokens,
        totalTokens: rawResult.totalTokens,
        actualCost2026Usd,
        actualCost2027Usd,
        evaluation,
      });
    }
  }

  const totalActualCost2026Usd = Number(runs.reduce((s, r) => s + r.actualCost2026Usd, 0).toFixed(6));
  const totalActualCost2027Usd = Number(runs.reduce((s, r) => s + r.actualCost2027Usd, 0).toFixed(6));

  const summary = {
    timestamp: new Date().toISOString(),
    nodeVersion: process.version,
    sdkVersion: sdkPkg.version,
    productionModelConfigUntouched: true,
    productionPrimaryModel: geminiService.NAMA_MODEL,
    productionFallbackModels: geminiService.MODEL_CADANGAN,
    liveCallsMade,
    liveSuccessCount,
    liveFailureCount,
    preExecutionEstimate: costEstimate,
    totalActualCost2026Usd,
    totalActualCost2027Usd,
    runs,
  };

  const outPath = path.join(__dirname, 'results.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\n=== BENCHMARK COMPLETE ===`);
  console.log(`Live calls: ${liveCallsMade} (${liveSuccessCount} succeeded, ${liveFailureCount} failed)`);
  console.log(`Actual cost (2026 rates): $${totalActualCost2026Usd.toFixed(6)} USD`);
  console.log(`Actual cost (2027 rates): $${totalActualCost2027Usd.toFixed(6)} USD`);
  console.log(`Results written to: ${outPath}`);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--live')) {
    await runLiveBenchmark();
    return;
  }

  const est = estimateMaxBenchmarkCost();
  console.log('=== WEDSPACE GEMINI BENCHMARK DRY-RUN (0 LIVE CALLS) ===');
  console.log(JSON.stringify(est, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Benchmark error:', err.message);
    process.exit(1);
  });
}

module.exports = {
  TARGET_MODELS,
  PRICING_PER_1M,
  estimateMaxBenchmarkCost,
  buildRequestPayload,
  computeCostUsd,
  classifyError,
};
