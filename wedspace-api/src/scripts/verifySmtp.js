#!/usr/bin/env node
/**
 * Script verifikasi koneksi SMTP Nodemailer (tanpa pernah mencetak kredensial).
 * Penggunaan:
 *   node src/scripts/verifySmtp.js                              -> hanya transporter.verify()
 *   node src/scripts/verifySmtp.js --send-test                  -> verify() + kirim 1 email uji ke SMTP_USER
 *   node src/scripts/verifySmtp.js --send-test --to=email@...   -> verify() + kirim 1 email uji ke penerima tertentu
 */
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { getSmtpConfig, createSmtpTransporter, verifySmtpConnection } = require('../services/emailService');

function parseRecipientArg(argv) {
  const arg = argv.find((a) => a.startsWith('--to='));
  if (!arg) return '';
  return arg.slice('--to='.length).trim().toLowerCase();
}

async function main() {
  const sendTest = process.argv.includes('--send-test');
  const explicitTo = parseRecipientArg(process.argv);
  if (explicitTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(explicitTo)) {
    console.error('[SMTP VERIFY] GAGAL: Format alamat email pada --to tidak valid.');
    process.exitCode = 1;
    return;
  }

  const status = await verifySmtpConnection();

  if (!status.ok) {
    console.error(`[SMTP VERIFY] GAGAL (${status.code}): ${status.pesan}`);
    process.exitCode = 1;
    return;
  }

  console.log(`[SMTP VERIFY] OK: Terhubung ke ${status.host}:${status.port} (secure=${status.secure}, STARTTLS=${!status.secure && status.port === 587})`);

  if (sendTest) {
    const cfg = getSmtpConfig();
    const recipient = explicitTo || cfg.user;
    const transporter = createSmtpTransporter(cfg);
    await transporter.sendMail({
      from: cfg.from,
      to: recipient,
      subject: 'Uji Koneksi SMTP WedSpace Berhasil',
      text: 'Halo,\n\nKonfigurasi Gmail SMTP pada WedSpace berhasil diverifikasi dan siap digunakan untuk pengiriman email autentikasi dan OTP perubahan email Admin.',
    });
    console.log(`[SMTP VERIFY] OK: 1 email pengujian berhasil dikirim ke ${explicitTo ? recipient : 'akun pengirim'}.`);
  }
}

main().catch((err) => {
  console.error(`[SMTP VERIFY] ERROR: ${err.message}`);
  process.exitCode = 1;
});
