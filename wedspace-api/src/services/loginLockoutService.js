/**
 * Layanan pelacakan kegagalan login persisten dan penguncian akun sementara (HIGH-01).
 *
 * Prinsip keamanan:
 * - Persisten di database (`users.failed_login_attempts`, `users.locked_until`), tidak hilang saat restart.
 * - Pembaruan atomik dengan `SELECT ... FOR UPDATE` mencegah bypass melalui request paralel.
 * - Penguncian bersifat sementara (default 15 menit setelah 5 kegagalan beruntun) — bukan permanen.
 * - Akun Google-only (`!user.password`) tidak pernah dikunci melalui jalur login password.
 */

const DEFAULT_LOCKOUT_THRESHOLD = 5;
const DEFAULT_LOCKOUT_DURATION_MS = 15 * 60 * 1000;

function getLockoutConfig(envSource = process.env) {
  const rawThreshold = Number(envSource.LOGIN_LOCKOUT_THRESHOLD);
  const rawDurationMs = Number(envSource.LOGIN_LOCKOUT_DURATION_MS);
  const threshold = Number.isInteger(rawThreshold) && rawThreshold >= 3 && rawThreshold <= 50
    ? rawThreshold
    : DEFAULT_LOCKOUT_THRESHOLD;
  const durationMs = Number.isFinite(rawDurationMs) && rawDurationMs >= 60 * 1000 && rawDurationMs <= 24 * 60 * 60 * 1000
    ? Math.floor(rawDurationMs)
    : DEFAULT_LOCKOUT_DURATION_MS;
  return { threshold, durationMs };
}

function isAccountLocked(user, now = new Date()) {
  if (!user || !user.locked_until) return false;
  const lockMs = new Date(user.locked_until).getTime();
  const nowMs = new Date(now).getTime();
  return Number.isFinite(lockMs) && lockMs > nowMs;
}

function getLockoutRemainingSeconds(user, now = new Date()) {
  if (!isAccountLocked(user, now)) return 0;
  const lockMs = new Date(user.locked_until).getTime();
  const nowMs = new Date(now).getTime();
  return Math.max(1, Math.ceil((lockMs - nowMs) / 1000));
}

function computeNextLockoutState(currentAttempts, previousLockedUntil, now = new Date(), config = getLockoutConfig()) {
  const nowMs = new Date(now).getTime();
  const prevLockMs = previousLockedUntil ? new Date(previousLockedUntil).getTime() : NaN;
  const lockExpired = Number.isFinite(prevLockMs) && prevLockMs <= nowMs;

  // Jika lockout sebelumnya sudah kedaluwarsa, mulai hitungan baru dari 0
  const baseAttempts = lockExpired ? 0 : Math.max(0, Number(currentAttempts || 0));
  const nextAttempts = baseAttempts + 1;
  const triggered = nextAttempts >= config.threshold;
  const lockedUntil = triggered ? new Date(nowMs + config.durationMs) : null;

  return {
    failed_login_attempts: nextAttempts,
    locked_until: lockedUntil,
    locked: triggered,
    retryAfterSeconds: triggered ? Math.ceil(config.durationMs / 1000) : 0,
  };
}

/**
 * Mencatat kegagalan verifikasi password secara atomik memakai row lock `FOR UPDATE`.
 */
async function recordFailedPasswordLoginAtomic(sequelize, UserModel, userId, now = new Date(), envSource = process.env) {
  const config = getLockoutConfig(envSource);
  return sequelize.transaction(async (t) => {
    const lockedUser = await UserModel.findByPk(userId, {
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!lockedUser || !lockedUser.password) {
      return { locked: false, failed_login_attempts: 0, locked_until: null, retryAfterSeconds: 0 };
    }
    if (isAccountLocked(lockedUser, now)) {
      return {
        locked: true,
        failed_login_attempts: Number(lockedUser.failed_login_attempts || 0),
        locked_until: lockedUser.locked_until,
        retryAfterSeconds: getLockoutRemainingSeconds(lockedUser, now),
      };
    }

    const next = computeNextLockoutState(
      lockedUser.failed_login_attempts,
      lockedUser.locked_until,
      now,
      config
    );
    await lockedUser.update(
      {
        failed_login_attempts: next.failed_login_attempts,
        locked_until: next.locked_until,
      },
      { transaction: t }
    );
    return next;
  });
}

/**
 * Mereset counter kegagalan & timestamp lockout secara atomik setelah login berhasil.
 */
async function resetLoginLockoutAtomic(sequelize, UserModel, userId) {
  return sequelize.transaction(async (t) => {
    const lockedUser = await UserModel.findByPk(userId, {
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!lockedUser) return false;
    if (Number(lockedUser.failed_login_attempts || 0) === 0 && !lockedUser.locked_until) {
      return false;
    }
    await lockedUser.update(
      {
        failed_login_attempts: 0,
        locked_until: null,
      },
      { transaction: t }
    );
    return true;
  });
}

module.exports = {
  DEFAULT_LOCKOUT_THRESHOLD,
  DEFAULT_LOCKOUT_DURATION_MS,
  getLockoutConfig,
  isAccountLocked,
  getLockoutRemainingSeconds,
  computeNextLockoutState,
  recordFailedPasswordLoginAtomic,
  resetLoginLockoutAtomic,
};
