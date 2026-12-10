/**
 * Unit test layanan emailService.js (konfigurasi SMTP, normalisasi App Password,
 * klasifikasi error, dan pengiriman OTP ke alamat email baru tanpa membocorkan rahasia).
 */
const assert = require('node:assert/strict');
const {
  getSmtpConfig,
  classifySmtpError,
  verifySmtpConnection,
  sendAdminEmailChangeOtp,
} = require('../services/emailService');

const savedEnv = {
  SMTP_HOST: process.env.SMTP_HOST,
  SMTP_PORT: process.env.SMTP_PORT,
  SMTP_SECURE: process.env.SMTP_SECURE,
  SMTP_USER: process.env.SMTP_USER,
  SMTP_PASS: process.env.SMTP_PASS,
  SMTP_FROM: process.env.SMTP_FROM,
};

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, pass: true });
    console.log(`[PASS] ${name}`);
  } catch (err) {
    results.push({ name, pass: false, err });
    console.error(`[FAIL] ${name} -> ${err.message}`);
  } finally {
    restoreEnv();
  }
}

(async () => {
  await test('Deteksi SMTP belum lengkap mengembalikan configured=false & daftar key kosong', async () => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    const cfg = getSmtpConfig();
    assert.equal(cfg.configured, false);
    assert.ok(cfg.missing.includes('SMTP_HOST'));
    assert.ok(cfg.missing.includes('SMTP_USER'));
    assert.ok(cfg.missing.includes('SMTP_PASS'));
    const v = await verifySmtpConnection();
    assert.equal(v.ok, false);
    assert.equal(v.code, 'SMTP_NOT_CONFIGURED');
  });

  await test('Google App Password dengan spasi otomatis dibersihkan & default port 587 STARTTLS', async () => {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'pengirim@gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    process.env.SMTP_FROM = 'WedSpace <pengirim@gmail.com>';
    const cfg = getSmtpConfig();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.pass, 'abcdefghijklmnop');
    assert.equal(cfg.port, 587);
    assert.equal(cfg.secure, false);
  });

  await test('Klasifikasi error autentikasi, TLS, dan koneksi ramah pengguna tanpa bocor password', async () => {
    const authErr = classifySmtpError({ code: 'EAUTH', responseCode: 535, message: 'Invalid login' });
    assert.equal(authErr.code, 'SMTP_AUTH_FAILED');
    assert.ok(authErr.pesan.includes('App Password'));

    const tlsErr = classifySmtpError({ code: 'ESOCKET', message: 'SSL routines:wrong version number' });
    assert.equal(tlsErr.code, 'SMTP_TLS_ERROR');

    const connErr = classifySmtpError({ code: 'ETIMEDOUT', message: 'Connection timeout' });
    assert.equal(connErr.code, 'SMTP_CONNECTION_ERROR');
  });

  await test('sendAdminEmailChangeOtp mengirim tepat ke email tujuan baru', async () => {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'sender@gmail.com';
    process.env.SMTP_PASS = 'xxxx yyyy zzzz wwww';
    process.env.SMTP_FROM = 'WedSpace <sender@gmail.com>';

    let sentMail = null;
    const res = await sendAdminEmailChangeOtp(
      { to: 'admin.baru@gmail.com', nama: 'Admin', otpCode: '654321' },
      {
        transporterFactory: () => ({
          sendMail: async (mail) => { sentMail = mail; },
        }),
      }
    );
    assert.equal(res.sent, true);
    assert.equal(sentMail.to, 'admin.baru@gmail.com');
    assert.equal(sentMail.from, 'WedSpace <sender@gmail.com>');
    assert.ok(sentMail.text.includes('654321'));
  });

  await test('verifySmtpConnection memanggil transporter.verify() dengan benar', async () => {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'sender@gmail.com';
    process.env.SMTP_PASS = 'abcdefghijklmnop';

    let called = false;
    const okRes = await verifySmtpConnection({
      transporterFactory: () => ({
        verify: async () => { called = true; return true; },
      }),
    });
    assert.equal(called, true);
    assert.equal(okRes.ok, true);
  });

  const failed = results.filter((r) => !r.pass);
  console.log(`\nEmail Service Summary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) process.exit(1);
})();
