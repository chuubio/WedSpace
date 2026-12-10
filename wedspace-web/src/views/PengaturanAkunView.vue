<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import { API_URL as API, API_BASE } from '../config/api'
import GoogleSignInButton from '../components/GoogleSignInButton.vue'

const auth = useAuthStore()

const nama = ref('')
const fotoPratinjau = ref('')
const fileFoto = ref(null)
const inputFile = ref(null)
const sibuk = ref(false)
const menyimpan = ref(false)
const error = ref('')
const pesan = ref('')

// Verifikasi email opsional (WO)
const emailVerificationEnabled = ref(false)
const kirimVerifikasiSibuk = ref(false)
const pesanVerifikasi = ref('')
const errorVerifikasi = ref('')

// Hubungkan Akun Google (WO & Admin)
const passwordKonfirmasiGoogle = ref('')
const mfaKonfirmasiGoogle = ref('')
const tampilFormHubungkanGoogle = ref(false)
const linkGoogleSibuk = ref(false)
const pesanGoogle = ref('')
const errorGoogle = ref('')

// MFA TOTP (Admin saja)
const mfaSetupData = ref(null) // { qr_data_url, secret_manual }
const mfaSetupSibuk = ref(false)
const mfaCurrentPassword = ref('')
const mfaConfirmCode = ref('')
const mfaConfirmSibuk = ref(false)
const mfaRecoveryCodes = ref([])
const pesanMfa = ref('')
const errorMfa = ref('')

const avatarUrl = computed(() => {
  if (fotoPratinjau.value) return fotoPratinjau.value
  const foto = auth.user?.foto_profil
  if (!foto) return ''
  if (/^https?:\/\//.test(foto)) return foto
  return `${API_BASE}${foto.startsWith('/') ? foto : `/${foto}`}`
})

const inisial = computed(() => (nama.value || auth.user?.nama || '?').trim().charAt(0).toUpperCase())
const emailTerverifikasi = computed(() => Boolean(auth.user?.email_verified || auth.user?.email_verified_at))
const googleTerhubung = computed(() => Boolean(auth.user?.google_linked))
const mfaAktif = computed(() => Boolean(auth.user?.mfa_enabled))

function segarkanDariStore() {
  nama.value = auth.user?.nama || ''
  fotoPratinjau.value = ''
  fileFoto.value = null
}

function pilihFoto(e) {
  const f = e.target.files?.[0]
  if (!f) return
  if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) {
    error.value = 'Foto profil harus PNG, JPG, atau WebP.'
    return
  }
  if (f.size > 5 * 1024 * 1024) {
    error.value = 'Ukuran foto maksimal 5 MB.'
    return
  }
  error.value = ''
  fileFoto.value = f
  fotoPratinjau.value = URL.createObjectURL(f)
}

function hapusPilihanFoto() {
  fileFoto.value = null
  if (fotoPratinjau.value) URL.revokeObjectURL(fotoPratinjau.value)
  fotoPratinjau.value = ''
  if (inputFile.value) inputFile.value.value = ''
}

async function muatProfil() {
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/auth/me`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat profil.')
    auth.perbaruiUser(data.user)
    emailVerificationEnabled.value = Boolean(data.email_verification_enabled)
    segarkanDariStore()
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function simpan() {
  pesan.value = ''
  error.value = ''
  if (!nama.value.trim()) {
    error.value = 'Nama tidak boleh kosong.'
    return
  }
  menyimpan.value = true
  try {
    const fd = new FormData()
    fd.append('nama', nama.value.trim())
    if (fileFoto.value) fd.append('foto_profil', fileFoto.value)
    const res = await fetch(`${API}/auth/profil`, {
      method: 'PUT',
      headers: auth.authHeader(),
      body: fd,
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal menyimpan pengaturan akun.')
    auth.perbaruiUser(data.user)
    if (fotoPratinjau.value) URL.revokeObjectURL(fotoPratinjau.value)
    fotoPratinjau.value = ''
    fileFoto.value = null
    if (inputFile.value) inputFile.value.value = ''
    pesan.value = 'Pengaturan akun berhasil disimpan.'
  } catch (err) {
    error.value = err.message
  } finally {
    menyimpan.value = false
  }
}

async function kirimUlangVerifikasi() {
  pesanVerifikasi.value = ''
  errorVerifikasi.value = ''
  kirimVerifikasiSibuk.value = true
  try {
    const res = await fetch(`${API}/auth/resend-verification`, {
      method: 'POST',
      headers: auth.authHeader(),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Gagal mengirim email verifikasi.')
    if (data.user) auth.perbaruiUser(data.user)
    pesanVerifikasi.value = data.pesan || 'Permintaan verifikasi email diproses.'
  } catch (err) {
    errorVerifikasi.value = err.message
  } finally {
    kirimVerifikasiSibuk.value = false
  }
}

async function onLinkGoogleCredential(credential) {
  pesanGoogle.value = ''
  errorGoogle.value = ''
  if (!passwordKonfirmasiGoogle.value) {
    errorGoogle.value = 'Masukkan password akun Anda saat ini terlebih dahulu sebelum menghubungkan akun Google.'
    return
  }
  if (auth.adalahAdmin && mfaAktif.value && !mfaKonfirmasiGoogle.value.trim()) {
    errorGoogle.value = 'Masukkan kode MFA (6 digit TOTP atau recovery code) untuk menghubungkan akun Google Admin.'
    return
  }
  linkGoogleSibuk.value = true
  try {
    const data = await auth.linkGoogleAccount({
      credential,
      current_password: passwordKonfirmasiGoogle.value,
      mfa_code: auth.adalahAdmin && mfaAktif.value ? mfaKonfirmasiGoogle.value.trim() : undefined,
    })
    passwordKonfirmasiGoogle.value = ''
    mfaKonfirmasiGoogle.value = ''
    tampilFormHubungkanGoogle.value = false
    pesanGoogle.value =
      data.pesan ||
      'Akun Google berhasil dihubungkan. Sekarang Anda dapat menggunakan Google untuk login ke WedSpace.'
  } catch (err) {
    errorGoogle.value = err.message
  } finally {
    linkGoogleSibuk.value = false
  }
}

async function mulaiSetupMfa() {
  pesanMfa.value = ''
  errorMfa.value = ''
  mfaRecoveryCodes.value = []
  if (!mfaCurrentPassword.value) {
    errorMfa.value = 'Masukkan password akun Admin Anda saat ini untuk memulai pengaturan MFA.'
    return
  }
  mfaSetupSibuk.value = true
  try {
    const data = await auth.startAdminMfaSetup({ current_password: mfaCurrentPassword.value })
    mfaSetupData.value = {
      qr_data_url: data.qr_data_url,
      secret_manual: data.secret_manual,
    }
    mfaConfirmCode.value = ''
  } catch (err) {
    errorMfa.value = err.message
  } finally {
    mfaSetupSibuk.value = false
  }
}

async function konfirmasiAktifkanMfa() {
  pesanMfa.value = ''
  errorMfa.value = ''
  if (!mfaCurrentPassword.value) {
    errorMfa.value = 'Password akun Admin saat ini wajib dimasukkan untuk mengonfirmasi aktivasi MFA.'
    return
  }
  if (!/^\d{6}$/.test(mfaConfirmCode.value.trim())) {
    errorMfa.value = 'Masukkan kode 6 digit dari aplikasi authenticator Anda.'
    return
  }
  mfaConfirmSibuk.value = true
  try {
    const data = await auth.confirmAdminMfaEnrollment({
      code: mfaConfirmCode.value.trim(),
      current_password: mfaCurrentPassword.value,
      commitSession: true,
    })
    mfaRecoveryCodes.value = Array.isArray(data.recovery_codes) ? data.recovery_codes : []
    mfaSetupData.value = null
    mfaConfirmCode.value = ''
    mfaCurrentPassword.value = ''
    pesanMfa.value = data.pesan || 'MFA TOTP berhasil diaktifkan.'
  } catch (err) {
    errorMfa.value = err.message
  } finally {
    mfaConfirmSibuk.value = false
  }
}

onMounted(muatProfil)
</script>

<template>
  <section class="mx-auto max-w-2xl space-y-5">
    <div class="border-b border-ivory/15 pb-4">
      <p class="mr-rule-label text-ivory/65">Identitas &amp; Keamanan Akun</p>
      <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Pengaturan Akun</h1>
      <p class="mt-1.5 text-sm text-ivory/75">Kelola profil, verifikasi email, koneksi Google, dan keamanan autentikasi WedSpace Anda.</p>
    </div>

    <p v-if="pesan" class="rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-check mr-1.5"></i>{{ pesan }}
    </p>
    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <div v-if="sibuk && !nama" class="ws-paper-card p-8 text-center text-muted">Memuat profil…</div>

    <template v-else>
      <!-- 1. Profil Pengguna -->
      <form class="ws-paper-card overflow-hidden" @submit.prevent="simpan">
        <div class="flex items-center justify-between border-b border-burgundy/12 bg-champagne/70 px-6 py-3">
          <span class="ws-eyebrow !text-burgundy">Profil Pengguna</span>
          <span class="text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted">
            {{ auth.user?.role === 'admin' ? 'Administrator' : 'Wedding Organizer' }}
          </span>
        </div>

        <div class="p-6 sm:p-7">
          <div class="flex flex-wrap items-center gap-4 rounded-[3px] bg-champagne/55 p-4">
            <span class="flex h-16 w-16 flex-none items-center justify-center overflow-hidden rounded-[3px] bg-burgundy font-heading text-2xl font-black text-ivory">
              <img v-if="avatarUrl" :src="avatarUrl" alt="Foto profil" class="h-full w-full object-cover" />
              <span v-else>{{ inisial }}</span>
            </span>
            <div>
              <p class="font-heading text-xl font-bold text-burgundy">{{ auth.user?.nama || 'Akun' }}</p>
              <p class="text-sm text-muted">{{ auth.user?.username_email || '' }}</p>
              <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span class="inline-block rounded-[2px] bg-burgundy px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-[0.14em] text-ivory">
                  {{ auth.user?.role === 'admin' ? 'Admin' : 'Wedding Organizer' }}
                </span>
                <span
                  v-if="auth.user?.auth_provider"
                  class="inline-block rounded-[2px] border border-burgundy/25 bg-paper px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-[0.12em] text-burgundy"
                >
                  {{ auth.user.auth_provider === 'google' ? 'Google' : auth.user.auth_provider === 'hybrid' ? 'Email + Google' : 'Email & Password' }}
                </span>
              </div>
            </div>
          </div>

          <div class="mt-6">
            <label class="ws-eyebrow mb-2 block !text-burgundy/80">Foto profil</label>
            <div class="flex flex-wrap items-center gap-2.5">
              <input ref="inputFile" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" @change="pilihFoto" />
              <button type="button" class="ws-btn-paper px-4 py-2" @click="inputFile?.click()">
                <i class="fa-solid fa-image mr-2 text-crimson"></i>Pilih foto
              </button>
              <button
                v-if="fileFoto"
                type="button"
                class="ws-btn-paper !border-crimson/40 !text-crimson px-4 py-2"
                @click="hapusPilihanFoto"
              >
                Batalkan pilihan
              </button>
            </div>
            <p class="mt-1.5 text-xs text-muted">PNG, JPG, atau WebP, maksimal 5 MB.</p>
          </div>

          <div class="mt-5">
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">Nama</label>
            <input v-model="nama" placeholder="Nama lengkap" class="ws-input" />
          </div>

          <div class="mt-4">
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">Email</label>
            <input :value="auth.user?.username_email || ''" disabled class="ws-input cursor-not-allowed !bg-champagne/60 opacity-75" />
            <p class="mt-1.5 text-xs text-muted">Email dipakai untuk login dan tidak bisa diubah di sini.</p>
          </div>

          <div class="mt-6 flex gap-3 border-t border-burgundy/12 pt-5">
            <button type="button" class="ws-btn-paper flex-1 py-2.5" @click="segarkanDariStore">
              Atur Ulang
            </button>
            <button type="submit" :disabled="menyimpan" class="ws-btn-cherry flex-1 py-2.5 disabled:opacity-60">
              {{ menyimpan ? 'Menyimpan…' : 'Simpan Perubahan' }}
            </button>
          </div>
        </div>
      </form>

      <!-- 2. Verifikasi Email Opsional (WO) -->
      <div v-if="!auth.adalahAdmin" class="ws-paper-card overflow-hidden">
        <div class="flex items-center justify-between border-b border-burgundy/12 bg-champagne/70 px-6 py-3">
          <span class="ws-eyebrow !text-burgundy">Verifikasi Email (Opsional)</span>
          <span
            class="rounded-[2px] px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider"
            :class="emailTerverifikasi ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
          >
            {{ emailTerverifikasi ? 'Terverifikasi' : 'Belum Diverifikasi' }}
          </span>
        </div>

        <div class="space-y-3 p-6 text-sm text-ink">
          <p v-if="emailTerverifikasi" class="text-xs text-muted">
            Alamat email Anda sudah terverifikasi. Anda dapat menggunakan seluruh fitur WedSpace dengan aman.
          </p>
          <template v-else>
            <p class="text-xs leading-relaxed text-muted">
              Akun Anda tetap dapat digunakan tanpa verifikasi email, namun memverifikasi email membantu keamanan akun Anda.
            </p>
            <p v-if="!emailVerificationEnabled" class="rounded-[3px] border border-burgundy/15 bg-champagne/60 px-3 py-2 text-xs text-muted">
              Layanan SMTP email belum dikonfigurasi pada server ini. Anda tetap dapat menggunakan seluruh fitur WO.
            </p>
            <p v-if="pesanVerifikasi" class="rounded-[3px] bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
              {{ pesanVerifikasi }}
            </p>
            <p v-if="errorVerifikasi" class="rounded-[3px] bg-crimson/10 px-3 py-2 text-xs font-medium text-crimson">
              {{ errorVerifikasi }}
            </p>
            <button
              type="button"
              :disabled="kirimVerifikasiSibuk"
              class="ws-btn-paper px-4 py-2 text-xs disabled:opacity-60"
              @click="kirimUlangVerifikasi"
            >
              <i class="fa-solid fa-envelope mr-1.5 text-burgundy"></i>
              {{ kirimVerifikasiSibuk ? 'Mengirim...' : 'Kirim Ulang Email Verifikasi' }}
            </button>
          </template>
        </div>
      </div>

      <!-- 3. Hubungkan Akun Google (WO & Admin) -->
      <div class="ws-paper-card overflow-hidden">
        <div class="flex items-center justify-between border-b border-burgundy/12 bg-champagne/70 px-6 py-3">
          <span class="ws-eyebrow !text-burgundy">Hubungkan Akun Google</span>
          <span
            class="rounded-[2px] px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider"
            :class="googleTerhubung ? 'bg-emerald-100 text-emerald-800' : 'bg-burgundy/10 text-burgundy'"
          >
            {{ googleTerhubung ? 'Sudah Terhubung' : 'Belum Terhubung' }}
          </span>
        </div>

        <div class="space-y-4 p-6 text-sm text-ink">
          <p v-if="pesanGoogle" class="rounded-[3px] bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            <i class="fa-solid fa-check mr-1.5"></i>{{ pesanGoogle }}
          </p>
          <p v-if="errorGoogle" class="rounded-[3px] bg-crimson/10 px-3 py-2 text-xs font-medium text-crimson">
            <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ errorGoogle }}
          </p>

          <template v-if="googleTerhubung">
            <p class="text-xs leading-relaxed text-muted">
              Akun WedSpace Anda sudah terhubung dengan akun Google ({{ auth.user?.username_email }}). Anda tetap dapat masuk menggunakan email/password maupun tombol Continue with Google.
              <span v-if="auth.adalahAdmin && mfaAktif">
                Untuk keamanan Administrator, verifikasi MFA TOTP tetap diwajibkan setelah autentikasi Google.
              </span>
            </p>
          </template>

          <template v-else>
            <p class="text-xs leading-relaxed text-muted">
              Hubungkan akun Google dengan email yang sama (<strong class="text-burgundy">{{ auth.user?.username_email }}</strong>) agar Anda dapat masuk lebih cepat tanpa membuat akun baru. Role, proyek, dan data langganan tetap utuh.
            </p>

            <div v-if="!tampilFormHubungkanGoogle">
              <button
                type="button"
                class="ws-btn-cherry px-4 py-2 text-xs"
                @click="tampilFormHubungkanGoogle = true; errorGoogle = ''; pesanGoogle = ''"
              >
                <i class="fa-brands fa-google mr-2"></i>Hubungkan dengan Google
              </button>
            </div>

            <div v-else class="space-y-4 rounded-[3px] border border-burgundy/15 bg-champagne/40 p-4">
              <div>
                <label for="link-google-pwd" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Konfirmasi Password Saat Ini</label>
                <input
                  id="link-google-pwd"
                  v-model="passwordKonfirmasiGoogle"
                  type="password"
                  autocomplete="current-password"
                  placeholder="Masukkan password akun Anda"
                  class="ws-input"
                />
              </div>

              <div v-if="auth.adalahAdmin && mfaAktif">
                <label for="link-google-mfa" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Kode MFA Admin (TOTP / Recovery Code)</label>
                <input
                  id="link-google-mfa"
                  v-model="mfaKonfirmasiGoogle"
                  type="text"
                  autocomplete="one-time-code"
                  placeholder="123456 atau XXXXX-XXXXX"
                  class="ws-input font-mono tracking-widest"
                />
              </div>

              <div class="space-y-2 pt-1">
                <p class="text-[0.72rem] text-muted">
                  Setelah mengisi konfirmasi di atas, pilih akun Google Anda melalui tombol berikut:
                </p>
                <GoogleSignInButton
                  text="continue_with"
                  :disabled="linkGoogleSibuk"
                  @credential="onLinkGoogleCredential"
                  @error="errorGoogle = $event"
                />
              </div>

              <div class="flex justify-end">
                <button
                  type="button"
                  class="ws-btn-paper px-3 py-1.5 text-xs"
                  @click="tampilFormHubungkanGoogle = false; passwordKonfirmasiGoogle = ''; mfaKonfirmasiGoogle = ''; errorGoogle = ''"
                >
                  Batal
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- 4. Keamanan MFA TOTP (Khusus Admin) -->
      <div v-if="auth.adalahAdmin" class="ws-paper-card overflow-hidden">
        <div class="flex items-center justify-between border-b border-burgundy/12 bg-champagne/70 px-6 py-3">
          <span class="ws-eyebrow !text-burgundy">Autentikasi Dua Faktor (MFA TOTP Admin)</span>
          <span
            class="rounded-[2px] px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider"
            :class="mfaAktif ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
          >
            {{ mfaAktif ? 'Aktif' : 'Wajib Diaktifkan' }}
          </span>
        </div>

        <div class="space-y-4 p-6 text-sm text-ink">
          <p v-if="pesanMfa" class="rounded-[3px] bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {{ pesanMfa }}
          </p>
          <p v-if="errorMfa" class="rounded-[3px] bg-crimson/10 px-3 py-2 text-xs font-medium text-crimson">
            {{ errorMfa }}
          </p>

          <!-- Recovery Codes (hanya ditampilkan 1 kali setelah aktivasi) -->
          <div v-if="mfaRecoveryCodes.length > 0" class="rounded-[3px] border border-amber-300 bg-amber-50 p-4">
            <p class="text-xs font-bold uppercase tracking-wider text-amber-900">
              Simpan Recovery Codes Anda Sekarang (Hanya Ditampilkan Sekali)
            </p>
            <p class="mt-1 text-xs text-amber-800">
              Gunakan salah satu kode berikut jika Anda kehilangan akses ke aplikasi authenticator. Setiap kode hanya dapat dipakai satu kali.
            </p>
            <div class="mt-3 grid grid-cols-2 gap-2 font-mono text-xs font-semibold text-burgundy">
              <div v-for="rc in mfaRecoveryCodes" :key="rc" class="rounded-[2px] bg-white px-3 py-1.5 text-center ring-1 ring-amber-200">
                {{ rc }}
              </div>
            </div>
          </div>

          <div v-if="mfaAktif && mfaRecoveryCodes.length === 0" class="text-xs leading-relaxed text-muted">
            MFA TOTP aktif pada akun Administrator ini. Setiap login Admin memerlukan kode 6 digit dari aplikasi authenticator. Jika perlu mereset MFA, gunakan perintah CLI server <code class="font-mono">npm run admin:reset-mfa</code>.
          </div>

          <div v-if="!mfaAktif && !mfaSetupData" class="space-y-3">
            <p class="text-xs leading-relaxed text-muted">
              MFA TOTP (Google Authenticator / Microsoft Authenticator) wajib aktif untuk melindungi akses Dashboard Admin. Masukkan password akun Anda saat ini untuk memulai.
            </p>
            <div>
              <label for="mfa-current-password" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Password Akun Admin Saat Ini</label>
              <input
                id="mfa-current-password"
                v-model="mfaCurrentPassword"
                type="password"
                autocomplete="current-password"
                placeholder="Masukkan password saat ini"
                class="ws-input"
              />
            </div>
            <button
              type="button"
              :disabled="mfaSetupSibuk"
              class="ws-btn-cherry px-4 py-2 text-xs disabled:opacity-60"
              @click="mulaiSetupMfa"
            >
              <i class="fa-solid fa-shield-halved mr-1.5"></i>
              {{ mfaSetupSibuk ? 'Menyiapkan QR Code...' : 'Aktifkan MFA TOTP' }}
            </button>
          </div>

          <!-- Langkah Pindai QR & Konfirmasi Kode 6 Digit -->
          <div v-if="mfaSetupData" class="space-y-4 rounded-[3px] border border-burgundy/15 bg-champagne/40 p-4">
            <p class="text-xs font-semibold text-burgundy">
              1. Pindai QR Code berikut menggunakan Google Authenticator atau Microsoft Authenticator:
            </p>
            <div class="flex flex-col items-center gap-2">
              <img :src="mfaSetupData.qr_data_url" alt="QR Code MFA TOTP" class="h-48 w-48 rounded-[3px] border border-burgundy/15 bg-white p-2" />
              <p class="text-[0.7rem] text-muted">
                Atau masukkan kunci manual: <code class="rounded bg-white px-2 py-0.5 font-mono text-burgundy">{{ mfaSetupData.secret_manual }}</code>
              </p>
            </div>
            <form class="space-y-3" @submit.prevent="konfirmasiAktifkanMfa">
              <div>
                <label for="mfa-confirm-password" class="ws-eyebrow mb-1.5 block !text-burgundy/80">2. Konfirmasi Password Akun Admin Saat Ini</label>
                <input
                  id="mfa-confirm-password"
                  v-model="mfaCurrentPassword"
                  type="password"
                  autocomplete="current-password"
                  placeholder="Masukkan password saat ini"
                  class="ws-input"
                />
              </div>
              <div>
                <label for="mfa-confirm-code" class="ws-eyebrow mb-1.5 block !text-burgundy/80">3. Masukkan Kode 6 Digit untuk Konfirmasi</label>
                <input
                  id="mfa-confirm-code"
                  v-model="mfaConfirmCode"
                  type="text"
                  inputmode="numeric"
                  maxlength="6"
                  placeholder="123456"
                  class="ws-input font-mono tracking-widest"
                />
              </div>
              <div class="flex gap-2">
                <button type="button" class="ws-btn-paper flex-1 py-2 text-xs" @click="mfaSetupData = null">
                  Batal
                </button>
                <button type="submit" :disabled="mfaConfirmSibuk" class="ws-btn-cherry flex-1 py-2 text-xs disabled:opacity-60">
                  {{ mfaConfirmSibuk ? 'Mengaktifkan...' : 'Konfirmasi & Aktifkan MFA' }}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
