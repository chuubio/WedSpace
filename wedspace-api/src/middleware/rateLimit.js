/**
 * Sliding-window in-memory rate limiter untuk endpoint autentikasi,
 * pendaftaran, verifikasi email, dan MFA.
 */

function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 10,
  message = 'Terlalu banyak percobaan. Silakan tunggu beberapa saat sebelum mencoba lagi.',
  keyGenerator = (req) => req.ip || req.socket?.remoteAddress || 'unknown',
} = {}) {
  const hits = new Map();

  function cleanup(now) {
    if (hits.size < 2000) return;
    for (const [key, timestamps] of hits.entries()) {
      const valid = timestamps.filter((t) => now - t < windowMs);
      if (valid.length === 0) hits.delete(key);
      else hits.set(key, valid);
    }
  }

  function middleware(req, res, next) {
    const now = Date.now();
    cleanup(now);
    const key = String(keyGenerator(req) || 'unknown');
    const prev = hits.get(key) || [];
    const recent = prev.filter((t) => now - t < windowMs);

    if (recent.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        pesan: message,
        retry_after_seconds: retryAfterSec,
      });
    }

    recent.push(now);
    hits.set(key, recent);
    return next();
  }

  middleware.reset = () => hits.clear();
  return middleware;
}

module.exports = { createRateLimiter };
