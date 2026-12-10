const jwt = require('jsonwebtoken');

const MEDIA_TOKEN_TTL_SECONDS = Number(process.env.MEDIA_TOKEN_TTL_SECONDS || 120);

/**
 * Menerbitkan token akses media berumur pendek (default 120 detik) yang terikat
 * pada tepat satu resource path (res) dan satu pengguna (sub + tv).
 * Token ini ditolak oleh middleware authWajib sehingga tidak bisa dipakai memanggil API.
 */
function signPrivateMediaToken({ userId, resourcePath, tokenVersion = 0, ttlSeconds = MEDIA_TOKEN_TTL_SECONDS }) {
  return jwt.sign(
    {
      type: 'media_access',
      id: Number(userId),
      res: String(resourcePath || ''),
      tv: Number(tokenVersion || 0),
    },
    process.env.JWT_SECRET,
    { expiresIn: Math.max(15, Math.min(Number(ttlSeconds) || 120, 300)), algorithm: 'HS256' }
  );
}

function buildSignedMediaUrl(resourcePath, user) {
  if (!resourcePath || !String(resourcePath).startsWith('/uploads/') || !user?.id) {
    return null;
  }
  const mt = signPrivateMediaToken({
    userId: user.id,
    resourcePath: String(resourcePath),
    tokenVersion: Number(user.tv ?? user.token_version ?? 0),
  });
  return `${resourcePath}?mt=${encodeURIComponent(mt)}`;
}

module.exports = {
  MEDIA_TOKEN_TTL_SECONDS,
  signPrivateMediaToken,
  buildSignedMediaUrl,
};
