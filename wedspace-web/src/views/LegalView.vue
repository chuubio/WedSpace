<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()

const tabs = [
  { id: 'privacy', path: '/kebijakan-privasi', label: 'Kebijakan Privasi' },
  { id: 'terms', path: '/syarat-ketentuan', label: 'Syarat & Ketentuan' },
  { id: 'ai', path: '/pengungkapan-ai', label: 'Pengungkapan AI' },
  { id: 'deletion', path: '/penghapusan-data', label: 'Penghapusan Data' },
  { id: 'support', path: '/kontak-dukungan', label: 'Kontak Dukungan' },
]

const activeSection = computed(() => {
  const name = String(route.meta?.legalSection || 'privacy')
  return name
})
</script>

<template>
  <section class="min-h-[calc(100vh-140px)] bg-burgundy px-6 py-14 text-ivory md:px-12">
    <div class="mx-auto max-w-4xl space-y-6">
      <div class="border-b border-ivory/15 pb-5">
        <p class="mr-rule-label text-rose-mist">Transparansi &amp; Informasi Layanan</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory sm:text-4xl">
          Informasi Privasi, Ketentuan &amp; AI WedSpace
        </h1>
        <p class="mt-2 text-sm text-ivory/75">
          Informasi kebijakan privasi, ketentuan penggunaan, pengungkapan AI, penghapusan data, dan dukungan layanan WedSpace.
        </p>
      </div>

      <!-- Navigasi Tab -->
      <nav aria-label="Navigasi dokumen layanan" class="flex flex-wrap gap-2">
        <RouterLink
          v-for="t in tabs"
          :key="t.id"
          :to="t.path"
          class="rounded-[3px] px-3.5 py-2 text-xs font-semibold uppercase tracking-wider transition-colors"
          :class="
            activeSection === t.id
              ? 'bg-paper text-burgundy shadow'
              : 'border border-ivory/25 bg-burgundy-deep/60 text-ivory/85 hover:bg-burgundy-deep'
          "
        >
          {{ t.label }}
        </RouterLink>
      </nav>

      <!-- Konten Kertas Maison Rouge -->
      <article class="ws-paper-card space-y-5 p-7 text-sm leading-relaxed text-ink sm:p-10">
        <!-- 1. KEBIJAKAN PRIVASI -->
        <template v-if="activeSection === 'privacy'">
          <h2 class="font-heading text-2xl font-black text-burgundy">Kebijakan Privasi</h2>
          <p class="text-xs text-muted">
            Pengelola Layanan: Tim Pengelola WedSpace.
          </p>

          <section class="space-y-2">
            <h3 class="font-heading text-lg font-bold text-burgundy">1. Data yang Dikumpulkan</h3>
            <ul class="list-disc space-y-1 pl-5 text-muted">
              <li><strong>Informasi Akun &amp; Profil:</strong> nama lengkap, alamat email, kata sandi (disimpan dalam bentuk hash bcrypt), foto profil, peran akun (Wedding Organizer / Admin), serta identitas Google (<code>google_sub</code>) bila Anda menautkan akun Google.</li>
              <li><strong>Data Proyek &amp; Rancangan:</strong> nama proyek, nama dan dimensi venue, jumlah tamu, tema, anggaran, tata letak 2D/3D, catatan rancangan, serta estimasi biaya.</li>
              <li><strong>Aset Dekorasi Unggahan:</strong> gambar dan model 3D yang Anda unggah (bersifat privat untuk akun Anda atau publik bila Anda memilih membagikannya ke katalog komunitas).</li>
              <li><strong>Keamanan &amp; Sesi:</strong> token verifikasi email dan token reset password (disimpan sebagai hash SHA-256 berbatas waktu), serta pengaturan MFA TOTP khusus Admin (secret terenkripsi AES-256-GCM).</li>
            </ul>
          </section>

          <section class="space-y-2">
            <h3 class="font-heading text-lg font-bold text-burgundy">2. Layanan Pihak Ketiga</h3>
            <ul class="list-disc space-y-1 pl-5 text-muted">
              <li><strong>Google Identity Services:</strong> digunakan jika Anda memilih masuk atau menautkan akun menggunakan Google.</li>
              <li><strong>Google Gemini API:</strong> digunakan saat Anda memicu fitur Rekomendasi Dekorasi AI (lihat halaman <RouterLink to="/pengungkapan-ai" class="font-semibold text-burgundy underline">Pengungkapan AI</RouterLink>).</li>
              <li><strong>Layanan Email (SMTP):</strong> digunakan untuk mengirim email verifikasi akun, tautan reset password, dan kode verifikasi perubahan email Admin.</li>
            </ul>
          </section>

          <section class="space-y-2">
            <h3 class="font-heading text-lg font-bold text-burgundy">3. Penyimpanan &amp; Retensi Data</h3>
            <p class="text-muted">
              Data akun, proyek, rancangan, dan riwayat rekomendasi AI disimpan selama akun tetap aktif atau hingga pengguna menghapus data terkait maupun mengajukan permintaan penghapusan akun melalui saluran dukungan resmi.
            </p>
          </section>
        </template>

        <!-- 2. SYARAT & KETENTUAN -->
        <template v-else-if="activeSection === 'terms'">
          <h2 class="font-heading text-2xl font-black text-burgundy">Syarat &amp; Ketentuan Layanan</h2>
          <p class="text-muted">
            Dengan mendaftar dan menggunakan WedSpace, pengguna menyetujui ketentuan penggunaan berikut:
          </p>
          <ul class="list-disc space-y-1.5 pl-5 text-muted">
            <li>Pendaftaran publik ditujukan khusus bagi Wedding Organizer (WO) untuk perancangan tata letak venue, katalog dekorasi, dan estimasi anggaran.</li>
            <li>Pengguna bertanggung jawab menjaga kerahasiaan kata sandi, akses akun Google tertaut, dan kode autentikasi dua faktor (MFA).</li>
            <li>Pengguna menjamin memiliki hak atas gambar maupun model 3D yang diunggah ke WedSpace dan tidak mengunggah konten berbahaya atau melanggar hukum.</li>
            <li>Batas kuota paket Free dan Premium (jumlah proyek aktif, kuota rekomendasi AI mingguan, dan ekspor PDF) ditegakkan secara otomatis oleh server.</li>
            <li>Penggunaan layanan ini tunduk pada ketentuan operasional WedSpace serta peraturan perundang-undangan yang berlaku.</li>
          </ul>
        </template>

        <!-- 3. PENGUNGKAPAN AI -->
        <template v-else-if="activeSection === 'ai'">
          <h2 class="font-heading text-2xl font-black text-burgundy">Pengungkapan Penggunaan AI</h2>
          <p class="text-muted">
            Fitur <strong>Rekomendasi Dekorasi AI</strong> pada WedSpace memanfaatkan <strong>Google Gemini API</strong> untuk membantu memilih kombinasi dekorasi dari katalog yang sesuai dengan kebutuhan proyek pernikahan Anda.
          </p>
          <section class="space-y-2">
            <h3 class="font-heading text-lg font-bold text-burgundy">Data yang Dikirim ke Google Gemini</h3>
            <ul class="list-disc space-y-1 pl-5 text-muted">
              <li>Dimensi venue (panjang &amp; lebar), perkiraan jumlah tamu, tema dekorasi, dan anggaran proyek.</li>
              <li>Ringkasan katalog dekorasi publik serta katalog pribadi milik akun Anda sendiri yang memenuhi syarat (tidak pernah menyertakan dekorasi privat milik WO lain).</li>
              <li><strong>Minimisasi Data:</strong> Nama proyek (yang berpotensi memuat nama klien/pasangan) dan alamat email akun <strong>tidak</strong> dikirimkan secara otomatis ke Google Gemini. Mohon hindari menuliskan data pribadi sensitif klien (seperti nomor telepon, alamat rumah, atau identitas resmi) di dalam detail tema proyek.</li>
            </ul>
          </section>
          <p class="text-xs text-muted">
            Hasil rekomendasi AI bersifat asistif dan dapat disimpan ke riwayat proyek untuk diterapkan ke Workspace 2D maupun Workspace 3D; pengguna tetap bertanggung jawab meninjau kelayakan tata letak dan estimasi biaya sebelum disajikan kepada klien.
          </p>
        </template>

        <!-- 4. PENGHAPUSAN DATA -->
        <template v-else-if="activeSection === 'deletion'">
          <h2 class="font-heading text-2xl font-black text-burgundy">Kebijakan Penghapusan Akun &amp; Data</h2>
          <p class="text-muted">
            Untuk melindungi data proyek pernikahan agar tidak terhapus secara tidak sengaja, penghapusan akun permanen saat ini diproses melalui prosedur permintaan terverifikasi.
          </p>
          <ul class="list-disc space-y-1.5 pl-5 text-muted">
            <li>Pengguna dapat menghapus proyek, catatan, atau dekorasi pribadi langsung dari dalam aplikasi.</li>
            <li>Untuk permintaan penghapusan akun beserta seluruh proyek dan file unggahan terkait, hubungi pengelola layanan melalui halaman <RouterLink to="/kontak-dukungan" class="font-semibold text-burgundy underline">Kontak Dukungan</RouterLink>.</li>
            <li>Penghapusan akun permanen diproses setelah identitas pemilik akun berhasil diverifikasi.</li>
          </ul>
        </template>

        <!-- 5. KONTAK DUKUNGAN -->
        <template v-else>
          <h2 class="font-heading text-2xl font-black text-burgundy">Kontak Dukungan</h2>
          <p class="text-muted">
            Jika Anda membutuhkan bantuan terkait akun, keamanan, pelaporan bug, atau permintaan penghapusan data, silakan hubungi tim pengelola WedSpace melalui saluran dukungan resmi yang disediakan oleh administrator layanan.
          </p>
          <div class="space-y-2 rounded-[3px] border border-burgundy/15 bg-champagne/60 p-4 text-xs text-ink">
            <p><strong>Pengelola Layanan:</strong> Tim Pengelola WedSpace</p>
            <p><strong>Saluran Dukungan:</strong> Hubungi administrator WedSpace Anda untuk bantuan akun, kendala teknis, atau permintaan penghapusan data.</p>
          </div>
        </template>

        <div class="border-t border-burgundy/12 pt-5 text-xs text-muted">
          <RouterLink to="/login" class="font-semibold text-burgundy underline-offset-4 hover:underline">
            <i class="fa-solid fa-arrow-left mr-1"></i>Kembali ke halaman Login
          </RouterLink>
        </div>
      </article>
    </div>
  </section>
</template>
