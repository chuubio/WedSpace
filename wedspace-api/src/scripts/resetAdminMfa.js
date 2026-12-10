#!/usr/bin/env node
/**
 * CLI Reset MFA Admin Secara Aman (Server-Only).
 * Jalankan: npm run admin:reset-mfa -- admin@domain.com
 */
require('dotenv').config();
const { sequelize, User } = require('../models');

async function main() {
  const targetEmail = String(process.argv[2] || '').trim().toLowerCase();
  if (!targetEmail) {
    throw new Error('Gunakan: npm run admin:reset-mfa -- <email_admin>');
  }

  await sequelize.authenticate();
  const admin = await User.findOne({ where: { username_email: targetEmail, role: 'admin' } });
  if (!admin) {
    throw new Error(`Akun Admin dengan email "${targetEmail}" tidak ditemukan.`);
  }

  await admin.update({
    mfa_enabled: false,
    mfa_secret_encrypted: null,
    mfa_recovery_codes: null,
    token_version: Number(admin.token_version || 0) + 1,
  });

  console.log(`MFA untuk Admin ${admin.username_email} berhasil direset dan seluruh sesi lama telah dicabut.`);
  console.log('Admin wajib login ulang dan mengaktifkan kembali MFA TOTP di Pengaturan Akun.');
}

main()
  .catch((err) => {
    console.error(`[admin:reset-mfa] Gagal: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sequelize.close();
  });
