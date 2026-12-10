#!/usr/bin/env node
/**
 * CLI Perubahan Email Akun Admin WedSpace Secara Aman (Server-Only).
 * Jalankan: npm run admin:change-email
 *
 * Keamanan:
 * - Meminta autentikasi ulang dengan password saat ini (input tersembunyi) + MFA TOTP bila aktif.
 * - Memvalidasi format email, menormalisasi ke huruf kecil, dan menolak email duplikat.
 * - Memverifikasi kepemilikan email baru melalui kode OTP 6 digit via SMTP sebelum commit.
 * - Tidak mengubah user ID, role, password hash, relasi proyek, subscription, atau pengaturan MFA.
 * - Menaikkan token_version untuk mencabut seluruh JWT lama & membatalkan token verifikasi lama.
 * - Tidak pernah mencetak password, token, OTP, maupun secret ke terminal/log.
 */
require('dotenv').config();
const readline = require('node:readline');
const { sequelize, User } = require('../models');
const {
  normalizeEmail,
  requestAdminEmailChange,
  confirmAdminEmailChange,
} = require('../services/adminEmailService');

function askLine(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (ans) => {
      rl.close();
      resolve(String(ans || '').trim());
    });
  });
}

function askHidden(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(prompt);

    if (!stdin.isTTY) {
      stdin.setEncoding('utf8');
      stdin.once('data', (chunk) => resolve(String(chunk || '').trim()));
      return;
    }

    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (char) => {
      if (char === '\r' || char === '\n' || char === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        resolve(value);
      } else if (char === '\u0003') {
        stdin.setRawMode(false);
        stdout.write('\nDibatalkan.\n');
        process.exit(1);
      } else if (char === '\u007f' || char === '\b') {
        if (value.length > 0) value = value.slice(0, -1);
      } else {
        value += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const allowUnverifiedLocal = process.argv.includes('--allow-unverified-local');
  await sequelize.authenticate();

  console.log('=== Ubah Email Akun Admin WedSpace ===');
  const currentEmailInput = await askLine('Email Admin saat ini (mis. admin@wedspace.test): ');
  const normalizedCurrent = normalizeEmail(currentEmailInput);
  if (!normalizedCurrent) {
    throw new Error('Email Admin saat ini wajib diisi.');
  }

  const admin = await User.findOne({
    where: sequelize.where(sequelize.fn('LOWER', sequelize.col('username_email')), normalizedCurrent),
    attributes: ['id', 'nama', 'username_email', 'role', 'is_active', 'mfa_enabled'],
  });
  if (!admin || admin.role !== 'admin') {
    throw new Error('Akun Admin dengan email tersebut tidak ditemukan.');
  }
  if (admin.is_active === false) {
    throw new Error('Akun Admin sedang dinonaktifkan.');
  }

  console.log(`Akun ditemukan -> ID: ${admin.id} | Nama: ${admin.nama} | MFA: ${admin.mfa_enabled ? 'Aktif' : 'Belum aktif'}`);

  const currentPassword = await askHidden('Password Admin saat ini: ');
  let mfaCode = '';
  if (admin.mfa_enabled) {
    mfaCode = await askLine('Kode MFA (6 digit TOTP atau recovery code): ');
  }

  const newEmailInput = await askLine('Email Admin baru: ');
  const { challenge, delivery } = await requestAdminEmailChange({
    adminId: admin.id,
    currentPassword,
    mfaCode,
    newEmail: newEmailInput,
  });

  if (delivery.configured && delivery.sent) {
    console.log(`\nKode verifikasi 6 digit telah dikirim ke ${challenge.newEmail} (berlaku 15 menit).`);
    let done = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const otpCode = await askLine(`Masukkan kode verifikasi 6 digit (percobaan ${attempt}/3): `);
      try {
        done = await confirmAdminEmailChange({ challenge, otpCode });
        break;
      } catch (err) {
        console.error(`Verifikasi gagal: ${err.message}`);
        if (attempt === 3) {
          throw new Error('Batas percobaan verifikasi kepemilikan email tercapai. Perubahan dibatalkan.');
        }
      }
    }
    console.log(`\nEmail Admin (ID: ${done.id}) berhasil diubah menjadi ${done.newEmail}.`);
    console.log('Seluruh sesi JWT lama telah dicabut (token_version dinaikkan). Silakan login ulang dengan email baru.');
    return;
  }

  if (!allowUnverifiedLocal) {
    console.error('\n[DIBATALKAN] Layanan SMTP belum dikonfigurasi pada server.');
    console.error('Verifikasi kepemilikan email baru memerlukan SMTP agar kode OTP dapat dikirim ke kotak masuk email baru.');
    console.error('Pilihan:');
    console.error('  1. (Direkomendasikan) Konfigurasi SMTP_HOST, SMTP_USER, SMTP_PASS di wedspace-api/.env lalu jalankan ulang.');
    console.error('  2. (Khusus lokal tanpa SMTP) Jalankan ulang dengan flag: npm run admin:change-email -- --allow-unverified-local');
    process.exitCode = 1;
    return;
  }

  console.log('\n[MODE LOKAL TANPA SMTP] Email baru tidak akan ditandai terverifikasi hingga diverifikasi melalui SMTP.');
  const retype = normalizeEmail(await askLine(`Ketik ulang email baru "${challenge.newEmail}" untuk konfirmasi akhir: `));
  if (retype !== challenge.newEmail) {
    throw new Error('Konfirmasi email baru tidak cocok. Perubahan dibatalkan.');
  }

  const done = await confirmAdminEmailChange({ challenge, allowUnverifiedLocal: true });
  console.log(`\nEmail Admin (ID: ${done.id}) berhasil diubah menjadi ${done.newEmail} (email_verified: false).`);
  console.log('Seluruh sesi JWT lama telah dicabut (token_version dinaikkan). Silakan login ulang dengan email baru.');
}

main()
  .catch((err) => {
    console.error(`[admin:change-email] Gagal: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sequelize.close();
  });
