/**
 * Helper perhitungan periode langganan berbasis kalender (UTC-konsisten).
 *
 * Menggunakan komponen kalender UTC (tahun, bulan, tanggal, jam, menit, detik, ms)
 * agar perhitungan identik di seluruh timezone mesin/server dan menangani akhir bulan
 * serta tahun kabisat secara deterministik (bukan penambahan 30 hari tetap).
 */

const BILLING_CYCLES = {
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
};

function toValidDate(input, label = 'Tanggal') {
  const d = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  if (Number.isNaN(d.getTime())) {
    const err = new Error(`${label} tidak valid.`);
    err.code = 'INVALID_DATE';
    throw err;
  }
  return d;
}

function daysInUtcMonth(year, monthIndexZeroBased) {
  // Hari ke-0 bulan berikutnya adalah hari terakhir bulan ini
  return new Date(Date.UTC(year, monthIndexZeroBased + 1, 0)).getUTCDate();
}

/**
 * Menambahkan sejumlah bulan kalender ke tanggal input.
 * Contoh:
 * - 31 Jan 2025 + 1 bulan = 28 Feb 2025 (non-kabisat)
 * - 31 Jan 2024 + 1 bulan = 29 Feb 2024 (kabisat)
 * - 31 Mar 2025 + 1 bulan = 30 Apr 2025
 */
function addCalendarMonths(dateInput, months) {
  const d = toValidDate(dateInput, 'Tanggal awal');
  const m = Number(months);
  if (!Number.isInteger(m)) {
    const err = new Error('Jumlah bulan harus bilangan bulat.');
    err.code = 'INVALID_MONTHS';
    throw err;
  }

  const totalMonths = d.getUTCFullYear() * 12 + d.getUTCMonth() + m;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const clampedDay = Math.min(d.getUTCDate(), daysInUtcMonth(targetYear, targetMonth));

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
      d.getUTCMilliseconds()
    )
  );
}

/**
 * Menambahkan sejumlah tahun kalender ke tanggal input.
 * Contoh:
 * - 29 Feb 2024 + 1 tahun = 28 Feb 2025
 * - 28 Feb 2025 + 1 tahun = 28 Feb 2026
 */
function addCalendarYears(dateInput, years) {
  const y = Number(years);
  if (!Number.isInteger(y)) {
    const err = new Error('Jumlah tahun harus bilangan bulat.');
    err.code = 'INVALID_YEARS';
    throw err;
  }
  return addCalendarMonths(dateInput, y * 12);
}

/**
 * Menghitung periode langganan Premium baru untuk pembelian awal, perpanjangan dini,
 * maupun perpanjangan setelah kedaluwarsa.
 *
 * Aturan bisnis:
 * - Jika langganan Premium masih aktif (`expires_at > paidAt`), periode baru dimulai dari `expires_at` lama.
 * - Jika belum Premium atau sudah kedaluwarsa (`expires_at <= paidAt`), periode baru dimulai dari `paidAt`.
 */
function calculateSubscriptionPeriod(currentSubscription, paidAt, billingCycle) {
  const cycle = String(billingCycle || '').trim().toLowerCase();
  if (cycle !== BILLING_CYCLES.MONTHLY && cycle !== BILLING_CYCLES.YEARLY) {
    const err = new Error('Billing cycle tidak valid (harus monthly atau yearly).');
    err.code = 'INVALID_BILLING_CYCLE';
    err.status = 400;
    throw err;
  }

  const settledAt = toValidDate(paidAt, 'Waktu pembayaran');
  const existingExpires =
    currentSubscription &&
    currentSubscription.plan === 'premium' &&
    currentSubscription.status === 'active' &&
    currentSubscription.expires_at
      ? toValidDate(currentSubscription.expires_at, 'Tanggal kedaluwarsa saat ini')
      : null;

  const isEarlyRenewal = Boolean(existingExpires && existingExpires.getTime() > settledAt.getTime());
  const periodStart = isEarlyRenewal ? existingExpires : settledAt;
  const periodEnd =
    cycle === BILLING_CYCLES.YEARLY
      ? addCalendarYears(periodStart, 1)
      : addCalendarMonths(periodStart, 1);

  return {
    billingCycle: cycle,
    periodStart,
    periodEnd,
    isEarlyRenewal,
  };
}

module.exports = {
  BILLING_CYCLES,
  addCalendarMonths,
  addCalendarYears,
  calculateSubscriptionPeriod,
};
