/**
 * Layanan Inti Langganan, Hak Akses (Entitlement), dan Kuota Paket Free/Premium
 * Fitur: Langganan WO, Pembuatan Proyek, AI Rekomendasi Dekorasi, dan Ekspor PDF.
 * Tanggung jawab utama:
 * - Menghitung status paket aktif (Free vs Premium) dan menandai langganan kedaluwarsa.
 * - Mengecek batas proyek aktif serta mereservasi/mencatat kuota rekomendasi AI secara atomik.
 * Relasi modul: config/subscription, utils/subscriptionCalendar, models/Subscription.
 */
const { Op } = require('sequelize');
const { sequelize, User, Subscription, Project, Design, RecommendationUsage } = require('../models');
const {
  PAKET,
  STATUS_LANGGANAN,
  BILLING_CYCLES,
  ENTITLEMENT_KEYS,
  PLANS,
  BATAS_PAKET,
  JENDELA_KUOTA_REKOMENDASI_HARI,
  getPlanConfig,
  getPlanEntitlements,
  batasPaket,
  getPremiumPricingStatus,
  isSubscriptionSimulationEnabled,
  pesanBatasProyek,
  pesanKuotaRekomendasi,
} = require('../config/subscription');
const { calculateSubscriptionPeriod } = require('../utils/subscriptionCalendar');

const SEHARI_MS = 24 * 60 * 60 * 1000;

function extractUserId(userOrId) {
  if (typeof userOrId === 'number' || typeof userOrId === 'string') {
    const n = Number(userOrId);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  if (userOrId && typeof userOrId === 'object' && userOrId.id) {
    const n = Number(userOrId.id);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return null;
}

async function tandaiKedaluwarsa(userId) {
  await Subscription.update(
    { status: STATUS_LANGGANAN.EXPIRED },
    {
      where: {
        user_id: userId,
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
        expires_at: { [Op.lte]: new Date() },
      },
    }
  );
}

async function ambilLanggananPremiumAktif(userId) {
  return Subscription.findOne({
    where: {
      user_id: userId,
      plan: PAKET.PREMIUM,
      status: STATUS_LANGGANAN.ACTIVE,
      [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gt]: new Date() } }],
    },
    order: [['expires_at', 'DESC'], ['id', 'DESC']],
  });
}

async function getUserPlan(userOrId) {
  const userId = extractUserId(userOrId);
  if (!userId) return null;

  const user = await User.findByPk(userId, { attributes: ['id', 'role'] });
  if (!user) return null;
  if (user.role === 'admin') return PAKET.ADMIN;

  await tandaiKedaluwarsa(userId);
  const langganan = await ambilLanggananPremiumAktif(userId);
  return langganan ? PAKET.PREMIUM : PAKET.FREE;
}

/**
 * Layanan Entitlement Terpusat: sumber kebenaran backend untuk seluruh hak akses fitur.
 */
async function getUserEntitlements(userOrId) {
  const plan = await getUserPlan(userOrId);
  if (!plan) return null;
  return {
    plan,
    entitlements: getPlanEntitlements(plan),
  };
}

async function hasEntitlement(userOrId, featureKey) {
  const resolved = await getUserEntitlements(userOrId);
  if (!resolved) return false;
  if (!(featureKey in resolved.entitlements)) return false;
  const val = resolved.entitlements[featureKey];
  if (typeof val === 'boolean') return val;
  // Nilai null pada batas numerik berarti unlimited (diizinkan)
  return val === null || (typeof val === 'number' && val > 0);
}

async function assertEntitlement(userOrId, featureKey, customMessage = null) {
  const allowed = await hasEntitlement(userOrId, featureKey);
  if (!allowed) {
    const err = new Error(customMessage || 'Fitur ini hanya tersedia pada paket Premium.');
    err.status = 403;
    err.code = 'ENTITLEMENT_REQUIRED';
    err.featureKey = featureKey;
    throw err;
  }
  return true;
}

async function getActiveProjectLimit(userOrId) {
  const resolved = await getUserEntitlements(userOrId);
  if (!resolved) return { plan: null, limit: 0 };
  return {
    plan: resolved.plan,
    limit: resolved.entitlements[ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT],
  };
}

async function hitungProyekAktif(userId) {
  return Project.count({ where: { user_id: userId } });
}

async function cekBatasProyek(userId) {
  const resolved = await getUserEntitlements(userId);
  if (!resolved) return { boleh: false, plan: null, pesan: 'Akun tidak ditemukan.' };

  const maks = resolved.entitlements[ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT];
  const terpakai = await hitungProyekAktif(userId);
  const boleh = maks === null || terpakai < maks;

  return {
    boleh,
    plan: resolved.plan,
    maks,
    terpakai,
    sisa: maks === null ? null : Math.max(maks - terpakai, 0),
    pesan: boleh ? null : pesanBatasProyek(maks),
  };
}

function awalMingguBerjalan() {
  const sekarang = new Date();
  const hariSejakSenin = (sekarang.getDay() + 6) % 7; // Senin = 0, Minggu = 6 (konvensi timezone server eksisting)
  return new Date(sekarang.getFullYear(), sekarang.getMonth(), sekarang.getDate() - hariSejakSenin);
}

function batasWaktuMinggu() {
  const mulai = awalMingguBerjalan();
  const akhir = new Date(mulai.getFullYear(), mulai.getMonth(), mulai.getDate() + JENDELA_KUOTA_REKOMENDASI_HARI);
  return { mulai, akhir };
}

async function hitungPemakaianRekomendasi(projectId) {
  const { mulai, akhir } = batasWaktuMinggu();
  return RecommendationUsage.count({
    where: { project_id: projectId, createdAt: { [Op.gte]: mulai, [Op.lt]: akhir } },
  });
}

async function hitungPemakaianRekomendasiUser(userId) {
  const { mulai, akhir } = batasWaktuMinggu();
  return RecommendationUsage.count({
    where: { user_id: userId, createdAt: { [Op.gte]: mulai, [Op.lt]: akhir } },
  });
}

async function cekKuotaRekomendasi(userId, projectId) {
  const resolved = await getUserEntitlements(userId);
  if (!resolved) return { boleh: false, plan: null, pesan: 'Akun tidak ditemukan.' };

  const kuota = resolved.entitlements[ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT];
  const terpakai = await hitungPemakaianRekomendasi(projectId);
  const boleh = kuota === null || terpakai < kuota;

  return {
    boleh,
    plan: resolved.plan,
    kuota,
    terpakai,
    sisa: kuota === null ? null : Math.max(kuota - terpakai, 0),
    per_minggu: JENDELA_KUOTA_REKOMENDASI_HARI,
    pesan: boleh ? null : pesanKuotaRekomendasi(kuota, resolved.plan),
  };
}

async function getAIRecommendationLimit(userOrId, projectId) {
  const userId = extractUserId(userOrId);
  if (!userId) return { boleh: false, plan: null, pesan: 'Akun tidak ditemukan.' };
  return cekKuotaRekomendasi(userId, projectId);
}

async function catatPemakaianRekomendasi(userId, projectId, plan, requestData = null, resultData = null) {
  return RecommendationUsage.create({
    user_id: userId,
    project_id: projectId,
    plan,
    dipakai_pada: new Date(),
    request_data: requestData,
    result_data: resultData,
  });
}

/**
 * Reservasi kuota AI secara atomik (SELECT FOR UPDATE pada baris Project) untuk mencegah
 * race condition saat beberapa request AI masuk secara bersamaan.
 */
async function reservasiKuotaRekomendasi(userId, projectId, requestData = null) {
  const { mulai, akhir } = batasWaktuMinggu();
  return sequelize.transaction(async (t) => {
    const project = await Project.findByPk(projectId, {
      attributes: ['id', 'user_id'],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!project) {
      return { boleh: false, plan: null, pesan: 'Proyek tidak ditemukan.' };
    }

    const plan = await getUserPlan(userId);
    if (!plan) return { boleh: false, plan: null, pesan: 'Akun tidak ditemukan.' };

    const entitlements = getPlanEntitlements(plan);
    const kuota = entitlements[ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT];
    const terpakai = await RecommendationUsage.count({
      where: { project_id: projectId, createdAt: { [Op.gte]: mulai, [Op.lt]: akhir } },
      transaction: t,
    });

    if (kuota !== null && terpakai >= kuota) {
      return {
        boleh: false,
        plan,
        kuota,
        terpakai,
        sisa: 0,
        per_minggu: JENDELA_KUOTA_REKOMENDASI_HARI,
        pesan: pesanKuotaRekomendasi(kuota, plan),
      };
    }

    const usage = await RecommendationUsage.create(
      {
        user_id: userId,
        project_id: projectId,
        plan,
        dipakai_pada: new Date(),
        request_data: requestData,
        result_data: null,
      },
      { transaction: t }
    );

    const terpakaiBaru = terpakai + 1;
    return {
      boleh: true,
      plan,
      kuota,
      terpakai: terpakaiBaru,
      sisa: kuota === null ? null : Math.max(kuota - terpakaiBaru, 0),
      per_minggu: JENDELA_KUOTA_REKOMENDASI_HARI,
      usageId: usage.id,
      pesan: null,
    };
  });
}

/**
 * Membuat proyek baru secara atomik dengan penguncian baris User (mencegah race condition
 * pada batas proyek aktif paket Free).
 */
async function buatProyekDenganBatasAtomik(userId, projectData) {
  return sequelize.transaction(async (t) => {
    const user = await User.findByPk(userId, {
      attributes: ['id', 'role'],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!user) return { boleh: false, plan: null, pesan: 'Akun tidak ditemukan.' };

    const plan = await getUserPlan(userId);
    const entitlements = getPlanEntitlements(plan);
    const maks = entitlements[ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT];
    const terpakai = await Project.count({ where: { user_id: userId }, transaction: t });

    if (maks !== null && terpakai >= maks) {
      return {
        boleh: false,
        plan,
        maks,
        terpakai,
        pesan: pesanBatasProyek(maks),
      };
    }

    const proyek = await Project.create({ ...projectData, user_id: userId }, { transaction: t });
    const rancangan = await Design.create(
      { project_id: proyek.id, nama_rancangan: 'Rancangan 1' },
      { transaction: t }
    );
    return { boleh: true, plan, proyek, rancangan };
  });
}

async function ringkasLangganan(userId) {
  const user = await User.findByPk(userId, { attributes: ['id', 'role'] });
  if (!user) return null;

  await tandaiKedaluwarsa(userId);

  const langgananAktif = user.role === 'admin' ? null : await ambilLanggananPremiumAktif(userId);
  const plan =
    user.role === 'admin'
      ? PAKET.ADMIN
      : langgananAktif
        ? PAKET.PREMIUM
        : PAKET.FREE;

  const planCfg = getPlanConfig(plan);
  const entitlements = getPlanEntitlements(plan);
  const [proyekAktif, rekomendasiMingguIni, langgananTerakhir] = await Promise.all([
    hitungProyekAktif(userId),
    hitungPemakaianRekomendasiUser(userId),
    Subscription.findOne({ where: { user_id: userId }, order: [['id', 'DESC']] }),
  ]);

  const maks = entitlements[ENTITLEMENT_KEYS.ACTIVE_PROJECT_LIMIT];

  return {
    plan,
    status: langgananAktif ? langgananAktif.status : STATUS_LANGGANAN.ACTIVE,
    billing_cycle: langgananAktif ? langgananAktif.billing_cycle || null : null,
    started_at: langgananAktif ? langgananAktif.started_at : null,
    expires_at: langgananAktif ? langgananAktif.expires_at : null,
    role: user.role,
    entitlements,
    pricing: getPremiumPricingStatus(),
    simulation_enabled: isSubscriptionSimulationEnabled(),
    batas: {
      maks_proyek_aktif: maks,
      kuota_rekomendasi_per_minggu: entitlements[ENTITLEMENT_KEYS.AI_RECOMMENDATION_LIMIT],
      ekspor_pdf: entitlements[ENTITLEMENT_KEYS.PDF_EXPORT_ENABLED],
      jendela_kuota_hari: JENDELA_KUOTA_REKOMENDASI_HARI,
    },
    paket: {
      free: { ...PLANS[PAKET.FREE], entitlements: getPlanEntitlements(PAKET.FREE) },
      premium: { ...PLANS[PAKET.PREMIUM], entitlements: getPlanEntitlements(PAKET.PREMIUM) },
    },
    pemakaian: {
      proyek_aktif: proyekAktif,
      proyek_tersisa: maks === null ? null : Math.max(maks - proyekAktif, 0),
      rekomendasi_minggu_ini: rekomendasiMingguIni,
    },
    langganan_terakhir: langgananTerakhir
      ? {
          plan: langgananTerakhir.plan,
          status: langgananTerakhir.status,
          billing_cycle: langgananTerakhir.billing_cycle || null,
          started_at: langgananTerakhir.started_at,
          expires_at: langgananTerakhir.expires_at,
        }
      : null,
  };
}

/**
 * Mengaktifkan atau memperpanjang Premium secara atomik.
 * Mendukung mode kalender (`{ billingCycle: 'monthly'|'yearly', paidAt }`) maupun
 * mode durasi hari untuk kompatibilitas pengujian simulasi lama.
 */
async function aktifkanPremium(userId, optionsOrDays = { billingCycle: BILLING_CYCLES.MONTHLY }) {
  return sequelize.transaction(async (t) => {
    const baris = await Subscription.findOne({
      where: { user_id: userId },
      order: [['id', 'DESC']],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });

    let data;
    if (typeof optionsOrDays === 'number' && Number.isFinite(optionsOrDays) && optionsOrDays > 0) {
      const mulai = new Date();
      const selesai = new Date(mulai.getTime() + optionsOrDays * SEHARI_MS);
      data = {
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
        billing_cycle: null,
        started_at: mulai,
        expires_at: selesai,
      };
    } else {
      const billingCycle = optionsOrDays?.billingCycle || BILLING_CYCLES.MONTHLY;
      const paidAt = optionsOrDays?.paidAt || new Date();
      const calc = calculateSubscriptionPeriod(baris, paidAt, billingCycle);
      data = {
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
        billing_cycle: calc.billingCycle,
        started_at: calc.isEarlyRenewal && baris?.started_at ? baris.started_at : calc.periodStart,
        expires_at: calc.periodEnd,
      };
    }

    if (baris) {
      await baris.update(data, { transaction: t });
      return baris;
    }
    return Subscription.create({ user_id: userId, ...data }, { transaction: t });
  });
}

async function batalkanPremium(userId) {
  const [jumlah] = await Subscription.update(
    { status: STATUS_LANGGANAN.CANCELLED },
    {
      where: {
        user_id: userId,
        plan: PAKET.PREMIUM,
        status: STATUS_LANGGANAN.ACTIVE,
      },
    }
  );
  return jumlah;
}

module.exports = {
  getUserPlan,
  getUserEntitlements,
  hasEntitlement,
  assertEntitlement,
  getActiveProjectLimit,
  getAIRecommendationLimit,
  ambilLanggananPremiumAktif,
  tandaiKedaluwarsa,
  hitungProyekAktif,
  cekBatasProyek,
  cekKuotaRekomendasi,
  catatPemakaianRekomendasi,
  reservasiKuotaRekomendasi,
  buatProyekDenganBatasAtomik,
  hitungPemakaianRekomendasi,
  ringkasLangganan,
  aktifkanPremium,
  batalkanPremium,
};
