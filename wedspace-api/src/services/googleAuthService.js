/**
 * Layanan verifikasi Google ID Token menggunakan google-auth-library resmi.
 *
 * Memverifikasi:
 * - Tanda tangan kriptografi token (melalui Google JWKS)
 * - Audience (aud) harus cocok dengan GOOGLE_CLIENT_ID
 * - Issuer (iss) harus accounts.google.com atau https://accounts.google.com
 * - Expiration (exp) belum kedaluwarsa
 * - Subject (sub) valid & unik
 * - email_verified === true
 */
const { OAuth2Client } = require('google-auth-library');

const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

let cachedClient = null;
let cachedClientId = '';

function getGoogleClientId() {
  return String(process.env.GOOGLE_CLIENT_ID || '').trim();
}

function isGoogleAuthConfigured() {
  return getGoogleClientId().length > 0;
}

function getOAuthClient(clientId) {
  if (!cachedClient || cachedClientId !== clientId) {
    cachedClient = new OAuth2Client(clientId);
    cachedClientId = clientId;
  }
  return cachedClient;
}

async function verifyGoogleIdToken(idToken, { clientId = getGoogleClientId(), customVerifier = null } = {}) {
  if (!clientId) {
    const err = new Error('Login Google belum dikonfigurasi pada server (GOOGLE_CLIENT_ID kosong).');
    err.status = 503;
    err.code = 'GOOGLE_NOT_CONFIGURED';
    throw err;
  }

  if (!idToken || typeof idToken !== 'string' || idToken.trim().length < 20) {
    const err = new Error('Kredensial Google tidak valid.');
    err.status = 400;
    err.code = 'INVALID_GOOGLE_TOKEN';
    throw err;
  }

  let payload;
  try {
    if (typeof customVerifier === 'function') {
      payload = await customVerifier(idToken, clientId);
    } else {
      const client = getOAuthClient(clientId);
      const ticket = await client.verifyIdToken({
        idToken: idToken.trim(),
        audience: clientId,
      });
      payload = ticket.getPayload();
    }
  } catch (verifyErr) {
    const err = new Error('Token Google tidak valid atau telah kedaluwarsa.');
    err.status = 401;
    err.code = 'GOOGLE_VERIFY_FAILED';
    throw err;
  }

  if (!payload || typeof payload !== 'object') {
    const err = new Error('Payload token Google kosong.');
    err.status = 401;
    err.code = 'GOOGLE_EMPTY_PAYLOAD';
    throw err;
  }

  if (payload.aud !== clientId) {
    const err = new Error('Audience token Google tidak sesuai dengan aplikasi WedSpace.');
    err.status = 401;
    err.code = 'GOOGLE_AUD_MISMATCH';
    throw err;
  }

  if (!VALID_ISSUERS.has(String(payload.iss || ''))) {
    const err = new Error('Issuer token Google tidak valid.');
    err.status = 401;
    err.code = 'GOOGLE_ISS_INVALID';
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(Number(payload.exp)) || Number(payload.exp) <= nowSec) {
    const err = new Error('Token Google sudah kedaluwarsa.');
    err.status = 401;
    err.code = 'GOOGLE_TOKEN_EXPIRED';
    throw err;
  }

  const sub = String(payload.sub || '').trim();
  const email = String(payload.email || '').trim().toLowerCase();
  if (!sub || !email) {
    const err = new Error('Identitas akun Google tidak lengkap.');
    err.status = 401;
    err.code = 'GOOGLE_INCOMPLETE_CLAIMS';
    throw err;
  }

  if (payload.email_verified !== true) {
    const err = new Error('Email pada akun Google Anda belum terverifikasi.');
    err.status = 403;
    err.code = 'GOOGLE_EMAIL_UNVERIFIED';
    throw err;
  }

  return {
    sub,
    email,
    emailVerified: true,
    nama: String(payload.name || email.split('@')[0] || 'Pengguna WedSpace').trim().slice(0, 100),
    picture: payload.picture ? String(payload.picture) : null,
  };
}

module.exports = {
  getGoogleClientId,
  isGoogleAuthConfigured,
  verifyGoogleIdToken,
};
