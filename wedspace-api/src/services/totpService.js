/**
 * Layanan TOTP MFA (RFC 6238 / RFC 4226) + enkripsi AES-256-GCM untuk secret
 * + recovery codes sekali pakai (tersimpan sebagai SHA-256 hash).
 *
 * Kompatibel dengan Google Authenticator, Microsoft Authenticator, dan aplikasi TOTP standar.
 */
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { Op } = require('sequelize');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpSecret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

function generateTotpToken(base32Secret, timeMs = Date.now(), stepSeconds = TOTP_STEP_SECONDS) {
  const key = base32Decode(base32Secret);
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % (10 ** TOTP_DIGITS);
  return String(otp).padStart(TOTP_DIGITS, '0');
}

function verifyTotpTokenWithStep(
  base32Secret,
  inputCode,
  { window = 1, timeMs = Date.now(), lastUsedStep = null } = {}
) {
  const clean = String(inputCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) {
    return { valid: false, replayed: false, step: null };
  }

  const baseStep = Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS);
  const inputBuf = Buffer.from(clean, 'utf8');
  for (let delta = -window; delta <= window; delta++) {
    const step = baseStep + delta;
    const candidate = generateTotpToken(base32Secret, step * TOTP_STEP_SECONDS * 1000);
    const candBuf = Buffer.from(candidate, 'utf8');
    if (crypto.timingSafeEqual(inputBuf, candBuf)) {
      if (lastUsedStep !== null && lastUsedStep !== undefined && step <= Number(lastUsedStep)) {
        return { valid: false, replayed: true, step };
      }
      return { valid: true, replayed: false, step };
    }
  }
  return { valid: false, replayed: false, step: null };
}

function verifyTotpToken(base32Secret, inputCode, opts = {}) {
  return verifyTotpTokenWithStep(base32Secret, inputCode, opts).valid;
}

/**
 * Mencatat time-step TOTP secara atomik pada DB (anti-replay & anti-race-condition).
 * Hanya berhasil jika `mfa_last_used_step` masih NULL atau lebih kecil dari `step`.
 */
async function consumeTotpStepAtomic(UserModel, userId, step, transaction = undefined) {
  if (!Number.isInteger(step)) return false;
  const [affected] = await UserModel.update(
    { mfa_last_used_step: step },
    {
      where: {
        id: userId,
        [Op.or]: [
          { mfa_last_used_step: null },
          { mfa_last_used_step: { [Op.lt]: step } },
        ],
      },
      transaction,
    }
  );
  return affected === 1;
}

function buildOtpAuthUri({ email, secret, issuer = 'WedSpace' }) {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function generateQrDataUrl(otpauthUri) {
  return QRCode.toDataURL(otpauthUri, { width: 220, margin: 1 });
}

function getEncryptionKey() {
  const raw = process.env.MFA_ENCRYPTION_KEY || (process.env.NODE_ENV !== 'production' ? process.env.JWT_SECRET : '');
  if (!raw) {
    throw new Error('MFA_ENCRYPTION_KEY wajib dikonfigurasi pada environment production.');
  }
  return crypto.createHash('sha256').update(String(raw)).digest();
}

function encryptSecret(plainSecret) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainSecret), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(encryptedPayload) {
  const parts = String(encryptedPayload || '').split(':');
  if (parts.length !== 3) throw new Error('Format secret MFA terenkripsi tidak valid.');
  const [ivHex, tagHex, dataHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

function hashRecoveryCode(code) {
  const normalized = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function generateRecoveryCodes(count = 8) {
  const plainCodes = [];
  const hashedCodes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    plainCodes.push(formatted);
    hashedCodes.push(hashRecoveryCode(formatted));
  }
  return { plainCodes, hashedCodes };
}

function consumeRecoveryCode(hashedCodes = [], inputCode = '') {
  if (!Array.isArray(hashedCodes) || hashedCodes.length === 0) {
    return { valid: false, remainingHashes: [] };
  }
  const inputHash = hashRecoveryCode(inputCode);
  const inputBuf = Buffer.from(inputHash, 'hex');
  let matchIdx = -1;
  for (let i = 0; i < hashedCodes.length; i++) {
    const stored = String(hashedCodes[i] || '');
    if (stored.length !== 64) continue;
    const storedBuf = Buffer.from(stored, 'hex');
    if (storedBuf.length === inputBuf.length && crypto.timingSafeEqual(storedBuf, inputBuf)) {
      matchIdx = i;
      break;
    }
  }
  if (matchIdx === -1) {
    return { valid: false, remainingHashes: hashedCodes };
  }
  const remainingHashes = hashedCodes.filter((_, idx) => idx !== matchIdx);
  return { valid: true, remainingHashes };
}

module.exports = {
  TOTP_STEP_SECONDS,
  generateTotpSecret,
  generateTotpToken,
  verifyTotpToken,
  verifyTotpTokenWithStep,
  consumeTotpStepAtomic,
  buildOtpAuthUri,
  generateQrDataUrl,
  encryptSecret,
  decryptSecret,
  generateRecoveryCodes,
  consumeRecoveryCode,
};
