#!/usr/bin/env node
/**
 * CLI Pembuatan Akun Admin WedSpace Secara Manual (Server-Only).
 * Jalankan: npm run admin:create
 *
 * Keamanan:
 * - Tidak ada endpoint publik untuk membuat Admin.
 * - Password diminta secara tersembunyi (tidak ditampilkan di terminal/log).
 * - Mencegah duplikasi email dan mencegah pembuatan Admin kedua tanpa flag --force.
 */
require('dotenv').config();
const readline = require('node:readline');
const bcrypt = require('bcrypt');
const { sequelize, User } = require('../models');

function askQuestion(rl, prompt) {
  return new Promise((resolve) => rl.question(prompt, (ans) => resolve(ans.trim())));
}

function askHiddenPassword(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(prompt);

    if (!stdin.isTTY) {
      let data = '';
      stdin.setEncoding('utf8');
      stdin.once('data', (chunk) => resolve(String(chunk).trim()));
      return;
    }

    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let password = '';
    const onData = (char) => {
      if (char === '\r' || char === '\n' || char === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        resolve(password);
      } else if (char === '\u0003') {
        stdin.setRawMode(false);
        stdout.write('\nDibatalkan.\n');
        process.exit(1);
      } else if (char === '\u007f' || char === '\b') {
        if (password.length > 0) password = password.slice(0, -1);
      } else {
        password += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const force = process.argv.includes('--force');
  await sequelize.authenticate();

  const existingAdmins = await User.findAll({
    where: { role: 'admin', is_active: true },
    attributes: ['id', 'nama', 'username_email', 'mfa_enabled'],
  });

  if (existingAdmins.length > 0 && !force) {
    console.log('Peringatan: Sudah terdapat akun Admin aktif di database:');
    for (const a of existingAdmins) {
      console.log(`  - ID ${a.id}: ${a.nama} <${a.username_email}> (MFA: ${a.mfa_enabled ? 'Aktif' : 'Belum aktif'})`);
    }
    console.log('Untuk mencegah pembuatan Admin kedua secara tidak sengaja, proses dihentikan.');
    console.log('Jalankan ulang dengan flag "--force" hanya jika Anda benar-benar ingin menambah Admin baru.');
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let nama;
  let email;
  try {
    nama = await askQuestion(rl, 'Nama lengkap Admin: ');
    email = (await askQuestion(rl, 'Email Admin: ')).toLowerCase();
  } finally {
    rl.close();
  }

  if (!nama || nama.length < 2) {
    throw new Error('Nama Admin minimal 2 karakter.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Format email tidak valid.');
  }

  const dup = await User.findOne({ where: { username_email: email } });
  if (dup) {
    throw new Error(`Email ${email} sudah terdaftar pada sistem.`);
  }

  const password = await askHiddenPassword('Password Admin (min 10 karakter): ');
  if (!password || password.length < 10) {
    throw new Error('Password Admin minimal 10 karakter.');
  }
  const confirm = await askHiddenPassword('Konfirmasi Password Admin: ');
  if (password !== confirm) {
    throw new Error('Konfirmasi password tidak cocok.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const created = await User.create({
    nama,
    username_email: email,
    password: passwordHash,
    role: 'admin',
    auth_provider: 'local',
    is_active: true,
    email_verified_at: new Date(),
  });

  console.log(`\nAkun Admin berhasil dibuat (ID: ${created.id}, Email: ${created.username_email}).`);
  console.log('Langkah berikutnya: login ke Dashboard Admin dan segera aktifkan MFA TOTP di Pengaturan Akun.');
}

main()
  .catch((err) => {
    console.error(`[admin:create] Gagal: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sequelize.close();
  });
