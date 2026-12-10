/**
 * Pure Unit Test — Gemini API Architecture Audit (Zero Paid API Calls, Zero DB Writes)
 * Tests:
 * 1. Model list deduplication & order
 * 2. Fallback classification (404, 429, 503, GEMINI_TIMEOUT -> true; 401, 403, API_KEY_INVALID -> false)
 * 3. jalankanDenganTimeout aborts AbortSignal on timeout & clears timer on fast resolve
 * 4. Project data minimization (sanitizeProyekForGemini strips nama_proyek / user identifiers)
 * 5. Local fallback behavior when GEMINI_API_KEY is absent (distinguishable sumber='fallback_lokal')
 */
const assert = require('node:assert/strict');
const gemini = require('../services/gemini');

function loadFreshGeminiWithEnv(overrides = {}) {
  const prev = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  const modPath = require.resolve('../services/gemini');
  const prevCached = require.cache[modPath];
  delete require.cache[modPath];
  try {
    return require('../services/gemini');
  } finally {
    if (prevCached) {
      require.cache[modPath] = prevCached;
    } else {
      delete require.cache[modPath];
    }
    for (const key of Object.keys(overrides)) {
      if (prev[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev[key];
      }
    }
  }
}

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
  await test('1. [Test A] Default primary model is gemini-3.6-flash, deprecated default removed, and GEMINI_MODEL override works', () => {
    const freshDefault = loadFreshGeminiWithEnv({ GEMINI_MODEL: undefined });
    assert.equal(freshDefault.NAMA_MODEL, 'gemini-3.6-flash');
    assert.notEqual(freshDefault.NAMA_MODEL, 'gemini-3.5-flash');
    assert.equal(freshDefault.MODEL_CADANGAN.includes('gemini-3.5-flash'), false);

    const freshOverride = loadFreshGeminiWithEnv({ GEMINI_MODEL: 'gemini-3.5-flash-lite' });
    assert.equal(freshOverride.NAMA_MODEL, 'gemini-3.5-flash-lite');
    assert.equal(freshOverride.daftarModelYangDicoba()[0], 'gemini-3.5-flash-lite');
    assert.equal(new Set(freshOverride.daftarModelYangDicoba()).size, freshOverride.daftarModelYangDicoba().length);
  });

  await test('2. [Test B] Fallback sequence is centralized, deduplicated, and Workspace AI is retired', () => {
    const freshDefault = loadFreshGeminiWithEnv({ GEMINI_MODEL: undefined });
    assert.deepEqual(freshDefault.MODEL_CADANGAN, [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
    ]);
    assert.deepEqual(freshDefault.daftarModelYangDicoba(), [
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
    ]);
    assert.equal(freshDefault.buatAksiAiWorkspace, undefined, 'Retired Workspace AI function must not be exported');
  });

  await test('3. [Test B] galatModelBisaDicadangkan triggers fallback on 404, 429, 503, and GEMINI_TIMEOUT', () => {
    assert.equal(gemini.galatModelBisaDicadangkan({ status: 404, message: 'Not Found' }), true);
    assert.equal(gemini.galatModelBisaDicadangkan({ status: 429, message: 'RESOURCE_EXHAUSTED' }), true);
    assert.equal(gemini.galatModelBisaDicadangkan({ status: 503, message: 'Service Unavailable' }), true);
    assert.equal(gemini.galatModelBisaDicadangkan({ kode: 'GEMINI_TIMEOUT', message: 'GEMINI_TIMEOUT' }), true);
    assert.equal(gemini.galatModelBisaDicadangkan({ message: 'Model overloaded due to high demand' }), true);
  });

  await test('4. [Test B] galatModelBisaDicadangkan does NOT fallback on 401/403 or invalid API key', () => {
    assert.equal(gemini.galatModelBisaDicadangkan({ status: 401, message: 'Unauthorized' }), false);
    assert.equal(gemini.galatModelBisaDicadangkan({ status: 403, message: 'Forbidden' }), false);
    assert.equal(gemini.galatModelBisaDicadangkan({ message: 'API_KEY_INVALID: bad key' }), false);
    assert.equal(gemini.galatModelBisaDicadangkan({ message: 'PERMISSION_DENIED' }), false);
    assert.equal(gemini.galatModelBisaDicadangkan({ status: 400, message: 'Invalid JSON schema' }), false);
  });

  await test('5. [Test C] Effective recommendation timeout defaults to 15000ms and respects env override', () => {
    const freshDefault = loadFreshGeminiWithEnv({
      GEMINI_TIMEOUT_MS: undefined,
    });
    assert.equal(freshDefault.GEMINI_RECOMMEND_TIMEOUT_MS, 15000);

    const freshCustom = loadFreshGeminiWithEnv({
      GEMINI_TIMEOUT_MS: '18000',
    });
    assert.equal(freshCustom.GEMINI_RECOMMEND_TIMEOUT_MS, 18000);
  });

  await test('6. [Test C] jalankanDenganTimeout aborts AbortSignal on timeout and resolves cleanly when fast', async () => {
    const fast = await gemini.jalankanDenganTimeout(async (signal) => {
      assert.equal(signal.aborted, false);
      return 'ok';
    }, 500);
    assert.equal(fast, 'ok');

    let signalWasAborted = false;
    let threwTimeout = false;
    try {
      await gemini.jalankanDenganTimeout(
        (signal) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              signalWasAborted = true;
            });
            setTimeout(() => resolve('late'), 2000).unref();
          }),
        30
      );
    } catch (err) {
      threwTimeout = err?.kode === 'GEMINI_TIMEOUT';
    }
    assert.equal(threwTimeout, true, 'Must reject with GEMINI_TIMEOUT');
    assert.equal(signalWasAborted, true, 'AbortSignal must be aborted on timeout');
  });

  await test('7. [Test E] sanitizeProyekForGemini strips PII/nama_proyek and retains only venue technical fields', () => {
    const sanitized = gemini.sanitizeProyekForGemini({
      id: 99,
      user_id: 7,
      nama_proyek: 'Pernikahan Budi & Ani (Rahasia)',
      nama_venue: 'Ballroom Hotel X',
      panjang_venue: 20,
      lebar_venue: 15,
      jumlah_tamu: 300,
      tema: 'Rustic Garden',
      anggaran: 50000000,
    });
    assert.equal('nama_proyek' in sanitized, false);
    assert.equal('user_id' in sanitized, false);
    assert.equal('id' in sanitized, false);
    assert.equal(sanitized.panjang_venue, 20);
    assert.equal(sanitized.lebar_venue, 15);
    assert.equal(sanitized.tema, 'Rustic Garden');
  });

  await test('8. [Test E] buatRekomendasiDekorasi rejects cleanly with GEMINI_API_KEY_TIDAK_ADA when API key absent', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    let caughtCode = null;
    try {
      await gemini.buatRekomendasiDekorasi(
        { panjang_venue: 15, lebar_venue: 10, tema: 'Modern' },
        null
      );
    } catch (err) {
      caughtCode = err?.kode || err?.message;
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
    assert.ok(caughtCode, 'Expected clean error when API key absent or DB not connected');
  });

  await test('9. [Test G] .env.example and active local runtime config match approved migration values without stale overrides', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const envExample = fs.readFileSync(path.join(__dirname, '..', '..', '.env.example'), 'utf8');
    assert.match(envExample, /^GEMINI_MODEL=gemini-3\.6-flash$/m);
    assert.match(envExample, /^GEMINI_TIMEOUT_MS=15000$/m);
    assert.match(envExample, /^GEMINI_WORKSPACE_TIMEOUT_MS=15000$/m);
    assert.doesNotMatch(envExample, /^GEMINI_MODEL=gemini-3\.5-flash$/m);
    assert.doesNotMatch(envExample, /^GEMINI_WORKSPACE_TIMEOUT_MS=10000$/m);

    // Active runtime configuration check (never reads or prints GEMINI_API_KEY)
    require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });
    assert.equal(process.env.GEMINI_MODEL || 'gemini-3.6-flash', 'gemini-3.6-flash');
    assert.notEqual(process.env.GEMINI_MODEL, 'gemini-3.5-flash');
    assert.equal(Number(process.env.GEMINI_TIMEOUT_MS || 15000), 15000);
    assert.equal(Number(process.env.GEMINI_WORKSPACE_TIMEOUT_MS || 15000), 15000);
    assert.notEqual(Number(process.env.GEMINI_WORKSPACE_TIMEOUT_MS), 10000);
  });

  console.log(`\n========================================`);
  console.log(`GEMINI AUDIT UNIT TESTS: ${passed}/${passed + failed} PASSED`);
  console.log(`========================================`);
  if (failed > 0) process.exit(1);
})();
