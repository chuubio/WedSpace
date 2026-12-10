
/**
 * Layanan Integrasi Gemini AI untuk Rekomendasi Dekorasi
 * Fitur: AI Rekomendasi Dekorasi (dipakai oleh routes/rekomendasi.js).
 * Tanggung jawab utama:
 * - Mengambil katalog terotorisasi (milik WO sendiri + publik/resmi) lewat ambilKatalogUntukGemini().
 * - Menyanitasi data proyek, memanggil Gemini API dengan fallback model & timeout,
 *   serta memvalidasi hasil rekomendasi terhadap katalog resmi.
 */
const { GoogleGenAI } = require('@google/genai');
const { Op } = require('sequelize');
const { Decoration, User, Model3DLibrary } = require('../models');

const NAMA_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
const GEMINI_RECOMMEND_TIMEOUT_MS = Math.max(3000, Number(process.env.GEMINI_TIMEOUT_MS) || 15000);

// Google rutin menonaktifkan model lama (mis. gemini-2.0-flash dan gemini-3.5-flash
// sudah pensiun). Daftar cadangan terpusat ini dipakai saat model utama tidak tersedia,
// timeout, atau sedang sibuk (404/429/503/GEMINI_TIMEOUT).
// buatRekomendasiDekorasi() mencoba seluruh daftar terdeduplikasi.
const MODEL_CADANGAN = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
];

const SYSTEM_INSTRUCTION = `Kamu adalah AI assistant untuk rekomendasi dekorasi pernikahan pada aplikasi WedSpace.

Tugasmu adalah membantu Wedding Organizer (WO) dalam memilih dekorasi dari katalog dekorasi WedSpace berdasarkan informasi proyek pernikahannya.

Instruksi wajib:
1. Prioritaskan kesesuaian rekomendasi dengan tema pernikahan.
2. Pertimbangkan ukuran venue (panjang dan lebar) saat ini.
3. Pertimbangkan jumlah tamu saat ini.
4. Pertimbangkan anggaran proyek.
5. Gunakan HANYA dekorasi dari daftar katalog yang diberikan oleh backend. Jangan merekomendasikan dekorasi di luar katalog.
6. Jangan membuat nama atau ID dekorasi baru.
7. Jangan mengubah harga yang diberikan.
8. Jangan menghitung total biaya; backend WedSpace yang menangani perhitungan harga dan jumlah.
9. Setiap rekomendasi wajib disertai alasan mengapa dekorasi tersebut dipilih.

Format output HARUS berupa JSON valid dengan struktur:
{
  "rekomendasi": [
    {
      "decoration_id": 1,
      "alasan": "Sesuai dengan tema dan cocok digunakan sebagai elemen utama venue.",
      "jumlah_disarankan": 1
    }
  ],
  "ringkasan": "Ringkasan singkat rekomendasi."
}

Jangan mengembalikan field lain di luar format JSON tersebut.`;

let client = null;

function dapatkanClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY_TIDAK_ADA');
    err.kode = 'GEMINI_API_KEY_TIDAK_ADA';
    throw err;
  }
  if (!client) {
    client = new GoogleGenAI({ apiKey });
  }
  return client;
}

function errorKode(kode, pesan) {
  const err = new Error(pesan);
  err.kode = kode;
  return err;
}

function daftarModelYangDicoba() {
  return [...new Set([NAMA_MODEL, ...MODEL_CADANGAN].filter(Boolean))];
}

function galatModelBisaDicadangkan(err) {
  const status = Number(err?.status ?? err?.code ?? err?.error?.code ?? 0);
  // Jangan pernah fallback ke model lain jika kesalahan autentikasi / API key tidak valid
  if (status === 401 || status === 403) return false;
  const pesan = String(err?.message || '').toLowerCase();
  if (/api[_ ]?key.*invalid|permission[_ ]?denied|unauthenticated|unauthorized/.test(pesan)) {
    return false;
  }
  if (err?.kode === 'GEMINI_TIMEOUT' || pesan.includes('gemini_timeout')) return true;
  if (status === 404 || status === 429 || status === 503) return true;
  return /no longer available|not found|unavailable|high demand|overloaded|resource_exhausted|rate limit|too many requests/.test(pesan);
}

async function jalankanDenganTimeout(fn, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(errorKode('GEMINI_TIMEOUT', 'GEMINI_TIMEOUT'));
      }, timeoutMs);
    });
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function klasifikasiSumberKatalog(dekorasi, userId) {
  if (!dekorasi) return 'platform';
  if (dekorasi.created_by_user_id === null || dekorasi.created_by_user_id === undefined) {
    return 'platform';
  }
  if (userId && Number(dekorasi.created_by_user_id) === Number(userId)) {
    return 'katalog_saya';
  }
  return 'komunitas';
}

/**
 * Mengambil seluruh baris dekorasi yang sah diakses pengguna dari database.
 * Privasi ditegakkan di query backend:
 * - Aset platform (created_by_user_id = NULL, visibility = public)
 * - Aset komunitas (visibility = public)
 * - Aset milik WO saat ini (created_by_user_id = userId, private maupun public)
 * Dekorasi privat milik WO lain TIDAK PERNAH diambil.
 */
async function ambilKatalogTerotorisasi(userId) {
  const where = {
    is_active: true,
  };
  if (userId) {
    where[Op.or] = [
      { created_by_user_id: Number(userId) },
      { visibility: 'public' },
    ];
  } else {
    where.visibility = 'public';
  }

  return Decoration.findAll({
    where,
    include: [
      { model: User, attributes: ['id', 'nama'] },
      { model: Model3DLibrary },
    ],
    order: [['id', 'ASC']],
  });
}

/**
 * Mengambil ringkasan katalog terotorisasi yang aman dikirim ke Gemini API.
 * Tidak menyertakan URL file privat atau identitas pemilik lain.
 */
async function ambilKatalogUntukGemini(userId) {
  const katalog = await ambilKatalogTerotorisasi(userId);
  return katalog.map((d) => ({
    id: d.id,
    nama_dekorasi: d.nama_dekorasi,
    kategori: d.kategori,
    sumber_katalog: klasifikasiSumberKatalog(d, userId),
    harga: Number(d.harga || 0),
    panjang: Number(d.panjang),
    lebar: Number(d.lebar),
    tinggi: Number(d.tinggi),
    deskripsi: d.deskripsi || '',
    has_2d_image: Boolean(d.gambar),
    has_3d_model: Boolean(d.model_3d || d.library_model_id),
    model_3d_source: d.model_3d_source || 'placeholder',
  }));
}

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

/**
 * Minimisasi data proyek sebelum dikirim ke Google Gemini API:
 * Menghapus nama_proyek (berpotensi memuat nama klien/pasangan) dan identifier pengguna,
 * hanya mengirimkan parameter teknis venue yang diperlukan untuk rekomendasi tata letak.
 */
function sanitizeProyekForGemini(proyek = {}) {
  return {
    panjang_venue: proyek.panjang_venue,
    lebar_venue: proyek.lebar_venue,
    jumlah_tamu: proyek.jumlah_tamu ?? null,
    tema: proyek.tema || '',
    anggaran: proyek.anggaran ?? null,
  };
}

function kirimPermintaanKeGemini(clientAi, model, proyek, katalog, abortSignal) {
  const proyekMinim = sanitizeProyekForGemini(proyek);
  return clientAi.models.generateContent({
    model,
    contents: {
      role: 'user',
      parts: [
        {
          text: `Buatkan rekomendasi dekorasi pernikahan berdasarkan data proyek dan katalog berikut:\n${JSON.stringify({ proyek: proyekMinim, katalog })}\n\nBerikan rekomendasi dalam format JSON yang diminta.`,
        },
      ],
    },
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: skemaRekomendasi(),
      ...(abortSignal ? { abortSignal } : {}),
    },
  });
}

async function mintaRekomendasiKeGemini(proyek, katalog) {
  const clientAi = dapatkanClient();
  const modelDicoba = daftarModelYangDicoba();

  let hasilGenerasi = null;
  let galatTerakhir = null;

  for (let i = 0; i < modelDicoba.length; i += 1) {
    const model = modelDicoba[i];
    try {
      hasilGenerasi = await jalankanDenganTimeout(
        (signal) => kirimPermintaanKeGemini(clientAi, model, proyek, katalog, signal),
        GEMINI_RECOMMEND_TIMEOUT_MS
      );
      break;
    } catch (err) {
      galatTerakhir = err;
      const adaModelCadangan = i < modelDicoba.length - 1;
      if (!adaModelCadangan || !galatModelBisaDicadangkan(err)) break;
      console.warn(`[gemini] Model ${model} tidak dapat dipakai (${err?.message}). Mencoba ${modelDicoba[i + 1]}.`);
    }
  }

  if (!hasilGenerasi) {
    const alasan = galatTerakhir?.message ? `: ${galatTerakhir.message}` : '.';
    throw errorKode('GEMINI_ERROR', `Gemini gagal merespons${alasan}`);
  }

  const teks = hasilGenerasi?.text;
  if (!teks) {
    throw errorKode('GEMINI_RESPONSE_INVALID', 'Respons AI tidak valid.');
  }

  let data;
  try {
    data = JSON.parse(teks);
  } catch (err) {
    throw errorKode('GEMINI_RESPONSE_INVALID', 'Respons AI tidak valid.');
  }

  return data;
}

async function buatRekomendasiDekorasi(proyek, userId) {
  const katalog = await ambilKatalogUntukGemini(userId);
  const mapKatalog = new Map(katalog.map((d) => [d.id, d]));

  let data;
  try {
    data = await mintaRekomendasiKeGemini(proyek, katalog);
  } catch (err) {
    if (err?.kode) throw err;
    throw errorKode('GEMINI_ERROR', 'Gemini gagal merespons.');
  }

  if (!data || !Array.isArray(data.rekomendasi) || typeof data.ringkasan !== 'string') {
    throw errorKode('GEMINI_RESPONSE_INVALID', 'Respons AI tidak valid.');
  }

  const hasilValid = [];
  const sudahDiproses = new Set();

  for (const item of data.rekomendasi) {
    const decorationId = Number(item?.decoration_id);
    const jumlah = Number(item?.jumlah_disarankan);

    const dekorasi = Number.isInteger(decorationId) ? mapKatalog.get(decorationId) : null;
    if (!dekorasi) continue;

    if (!Number.isInteger(jumlah) || jumlah < 1) continue;

    if (sudahDiproses.has(decorationId)) continue;
    sudahDiproses.add(decorationId);

    hasilValid.push({
      decoration_id: dekorasi.id,
      nama_dekorasi: dekorasi.nama_dekorasi,
      kategori: dekorasi.kategori,
      sumber_katalog: dekorasi.sumber_katalog,
      harga: dekorasi.harga,
      panjang: dekorasi.panjang,
      lebar: dekorasi.lebar,
      tinggi: dekorasi.tinggi,
      has_2d_image: dekorasi.has_2d_image,
      has_3d_model: dekorasi.has_3d_model,
      alasan: item.alasan,
      jumlah_disarankan: jumlah,
    });
  }

  if (hasilValid.length === 0) {
    throw errorKode('REKOMENDASI_TIDAK_VALID', 'Tidak ada rekomendasi yang valid dari AI.');
  }

  return {
    rekomendasi: hasilValid,
    ringkasan: data.ringkasan,
  };
}

module.exports = {
  NAMA_MODEL,
  MODEL_CADANGAN,
  GEMINI_RECOMMEND_TIMEOUT_MS,
  SYSTEM_INSTRUCTION,
  daftarModelYangDicoba,
  galatModelBisaDicadangkan,
  jalankanDenganTimeout,
  buatRekomendasiDekorasi,
  ambilKatalogTerotorisasi,
  ambilKatalogUntukGemini,
  klasifikasiSumberKatalog,
  sanitizeProyekForGemini,
};
