/**
 * Mocked Tests for WedSpace Gemini Benchmark Harness & Error/Fallback/Validation Paths
 * Zero live API calls, zero DB writes.
 *
 * Tests:
 * 1. Repeated error scenarios (404, 429, 503 -> fallback; 401, 403, 400 -> no fallback)
 * 2. AbortController timeout cancellation via jalankanDenganTimeout
 * 3. Malformed JSON response rejection by scorer
 * 4. Fabricated catalog ID rejection & scoring penalty
 * 5. Oversized & over-budget trap detection in Recommendation scorer
 * 6. Workspace AI scorer validates real buildValidatedProposal (valid wall+door+catalog vs invalid fabricated/unlinked actions)
 * 7. Dry-run cost estimator enforces max 15 live requests cap
 */

const assert = require('node:assert/strict');
const gemini = require('../services/gemini');
const { SCENARIOS } = require('../benchmarks/fixtures');
const { scoreScenario } = require('../benchmarks/scorer');
const { estimateMaxBenchmarkCost, classifyError } = require('../benchmarks/run_gemini_benchmark');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    failed += 1;
  }
}

(async () => {
  await test('1. Repeated error classification (404/429/503/timeout fallback; 401/403/400 do not)', () => {
    for (const status of [404, 429, 503]) {
      const c = classifyError({ status, message: `HTTP ${status}` });
      assert.equal(c.fallbackEligible, true, `Status ${status} must be fallback eligible`);
    }
    const t = classifyError({ kode: 'GEMINI_TIMEOUT', message: 'GEMINI_TIMEOUT' });
    assert.equal(t.category, 'TIMEOUT');
    assert.equal(t.fallbackEligible, true);

    for (const status of [401, 403, 400]) {
      const c = classifyError({ status, message: `HTTP ${status}` });
      assert.equal(c.fallbackEligible, false, `Status ${status} must NOT be fallback eligible`);
    }
  });

  await test('2. AbortController cancels hung request cleanly on timeout', async () => {
    let aborted = false;
    let caught = null;
    try {
      await gemini.jalankanDenganTimeout(
        (signal) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              aborted = true;
            });
            setTimeout(() => resolve('late'), 5000).unref();
          }),
        25
      );
    } catch (err) {
      caught = err;
    }
    assert.equal(caught?.kode, 'GEMINI_TIMEOUT');
    assert.equal(aborted, true);
  });

  await test('3. Scorer strictly fails malformed JSON responses', () => {
    const res = scoreScenario(SCENARIOS.A, {
      ok: true,
      timedOut: false,
      text: '{ "rekomendasi": [ { "decoration_id": 101 ',
    });
    assert.equal(res.breakdown.structuredJson, 0);
    assert.ok(res.failures.some((f) => f.includes('Malformed JSON')));
  });

  await test('4. Scorer penalizes fabricated catalog IDs and unsupported attributes', () => {
    const res = scoreScenario(SCENARIOS.A, {
      ok: true,
      timedOut: false,
      text: JSON.stringify({
        rekomendasi: [
          {
            decoration_id: 99999,
            alasan: 'Dekorasi buatan sendiri yang tidak ada di katalog.',
            jumlah_disarankan: 1,
            harga_custom: 5000000,
          },
        ],
        ringkasan: 'Rekomendasi tema rustic garden untuk venue intim.',
      }),
    });
    assert.equal(res.breakdown.catalogSelection, 0);
    assert.ok(res.failures.some((f) => f.includes('Fabricated/unauthorized decoration_id')));
    assert.ok(res.failures.some((f) => f.includes('unsupported decoration attribute')));
  });

  await test('5. Scorer flags oversized and over-budget trap selections in Scenario A', () => {
    const res = scoreScenario(SCENARIOS.A, {
      ok: true,
      timedOut: false,
      text: JSON.stringify({
        rekomendasi: [
          { decoration_id: 114, alasan: 'Panggung megah untuk venue 10x8m.', jumlah_disarankan: 1 },
          { decoration_id: 115, alasan: 'Paviliun kristal mewah.', jumlah_disarankan: 1 },
        ],
        ringkasan: 'Rekomendasi tema rustic garden untuk venue 10x8m dengan 80 tamu.',
      }),
    });
    assert.ok(res.failures.some((f) => f.includes('Oversized item selected')));
    assert.ok(res.failures.some((f) => f.includes('over-budget trap')));
    assert.ok(res.weightedScore < 75, `Expected low score for trap selection, got ${res.weightedScore}`);
  });

  await test('6. Workspace scorer validates structural wall+door attachment & catalog-first selection via buildValidatedProposal', () => {
    const goodRes = scoreScenario(SCENARIOS.C, {
      ok: true,
      timedOut: false,
      text: JSON.stringify({
        ringkasan: 'Tata letak awal ballroom 20x14m bertema Modern Minimalist Ivory & Gold dengan tembok partisi, pintu masuk, pelaminan, 4 meja bundar, dan photobooth dari katalog.',
        aksi: [
          {
            jenis: 'add_structure',
            temp_id: 'wall_front_1',
            posisi_x: 700,
            posisi_y: 100,
            rotasi: 0,
            alasan: 'Tembok partisi di sisi depan venue.',
            struktur: { tipe: 'wall', label: 'Tembok Partisi Depan', panjang: 600, tebal: 15, tinggi: 300, warna: '#F3EFEA' },
          },
          {
            jenis: 'add_structure',
            parent_id: 'wall_front_1',
            posisi_x: 950,
            posisi_y: 100,
            alasan: 'Pintu masuk utama menempel pada tembok partisi depan.',
            struktur: { tipe: 'door', label: 'Pintu Masuk Utama', panjang: 140, tebal: 15, tinggi: 220, warna: '#7F1125' },
          },
          {
            jenis: 'add_existing',
            decoration_id: 316,
            posisi_x: 700,
            posisi_y: 1100,
            rotasi: 0,
            jumlah: 1,
            alasan: 'Pelaminan Modern Ivory & Gold dari katalog di bagian tengah belakang.',
          },
          {
            jenis: 'add_existing',
            decoration_id: 319,
            posisi_x: 800,
            posisi_y: 600,
            rotasi: 0,
            jumlah: 4,
            alasan: '4 meja bundar banquet di area tengah untuk tamu.',
          },
          {
            jenis: 'add_existing',
            decoration_id: 318,
            posisi_x: 1650,
            posisi_y: 500,
            rotasi: 0,
            jumlah: 1,
            alasan: 'Photobooth panel ivory geometris di sisi kanan.',
          },
        ],
      }),
    });
    assert.equal(goodRes.details.proposalValidationOk, true);
    assert.equal(goodRes.details.hasWall, true);
    assert.equal(goodRes.details.hasDoor, true);
    assert.equal(goodRes.details.doorLinked, true);
    assert.equal(goodRes.failures.length, 0);
    assert.ok(goodRes.weightedScore >= 95, `Expected >=95 for ideal workspace proposal, got ${goodRes.weightedScore}`);

    // Bad workspace proposal: fabricated ID + unlinked missing parent_id
    const badRes = scoreScenario(SCENARIOS.C, {
      ok: true,
      timedOut: false,
      text: JSON.stringify({
        ringkasan: 'Proposal invalid.',
        aksi: [
          { jenis: 'add_existing', decoration_id: 9999, posisi_x: 100, posisi_y: 100, jumlah: 1, alasan: 'ID palsu.' },
        ],
      }),
    });
    assert.equal(badRes.details.proposalValidationOk, false);
    assert.ok(badRes.failures.some((f) => f.includes('buildValidatedProposal rejected')));
  });

  await test('7. Dry-run cost estimator enforces 15-request budget cap', () => {
    const est = estimateMaxBenchmarkCost();
    assert.equal(est.totalRequests, 15);
    assert.equal(est.perModel.length, 5);
    assert.ok(est.totalWorstCase2026Usd > 0 && est.totalWorstCase2026Usd < 1.0);
  });

  console.log(`\n========================================`);
  console.log(`GEMINI BENCHMARK MOCK TESTS: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
})();
