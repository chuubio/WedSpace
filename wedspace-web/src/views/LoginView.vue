<script setup>
import { ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import GoogleSignInButton from '../components/GoogleSignInButton.vue'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()

const email = ref('')
const password = ref('')
const tampilPassword = ref(false)
const error = ref('')
const info = ref('')
const sibuk = ref(false)
const googleSibuk = ref(false)

// State MFA TOTP khusus Admin (verifikasi login)
const mfaPending = ref(false)
const mfaToken = ref('')
const mfaCode = ref('')

// State pendaftaran MFA wajib untuk Admin yang belum mengaktifkan MFA (memori lokal saja, tidak disimpan di localStorage)
const mfaEnrollmentPending = ref(false)
const mfaEnrollmentToken = ref('')
const mfaEnrollmentPassword = ref('')
const mfaEnrollmentSetup = ref(null)
const mfaEnrollmentCode = ref('')
const mfaEnrollmentRecoveryCodes = ref([])
const mfaEnrollmentSession = ref(null)
const mfaEnrollmentExpired = ref(false)

function tujuanSetelahLogin() {
  const dari = String(route.query.dari || '').trim()
  if (dari && dari.startsWith('/') && !dari.startsWith('//') && !dari.startsWith('/\\')) return dari
  return '/dashboard'
}

async function masuk() {
  error.value = ''
  info.value = ''
  if (!email.value || !password.value) {
    error.value = 'Email dan password wajib diisi.'
    return
  }
  sibuk.value = true
  try {
    const hasil = await auth.login(email.value, password.value)
    if (hasil?.mfa_required) {
      mfaPending.value = true
      mfaToken.value = hasil.mfa_token
      mfaCode.value = ''
      info.value = hasil.pesan || 'Masukkan kode 6 digit dari aplikasi authenticator Anda.'
      return
    }
    if (hasil?.mfa_enrollment_required) {
      mulaiAlurEnrollmentMfa(hasil.mfa_enrollment_token, hasil.pesan)
      return
    }
    router.push(tujuanSetelahLogin())
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function verifikasiMfa() {
  error.value = ''
  if (!mfaCode.value.trim()) {
    error.value = 'Masukkan kode 6 digit authenticator atau recovery code.'
    return
  }
  sibuk.value = true
  try {
    await auth.verifyMfaLogin(mfaToken.value, mfaCode.value.trim())
    router.push(tujuanSetelahLogin())
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

function batalMfa() {
  mfaPending.value = false
  mfaToken.value = ''
  mfaCode.value = ''
  resetEnrollmentMfa()
  error.value = ''
  info.value = ''
}

function mulaiAlurEnrollmentMfa(enrollmentToken, pesan) {
  mfaPending.value = false
  mfaToken.value = ''
  mfaCode.value = ''
  mfaEnrollmentPending.value = true
  mfaEnrollmentToken.value = enrollmentToken || ''
  mfaEnrollmentPassword.value = ''
  mfaEnrollmentSetup.value = null
  mfaEnrollmentCode.value = ''
  mfaEnrollmentRecoveryCodes.value = []
  mfaEnrollmentSession.value = null
  mfaEnrollmentExpired.value = false
  error.value = ''
  info.value = pesan || 'Akun Admin wajib mengaktifkan MFA TOTP sebelum mengakses panel Admin.'
}

function resetEnrollmentMfa() {
  mfaEnrollmentPending.value = false
  mfaEnrollmentToken.value = ''
  mfaEnrollmentPassword.value = ''
  mfaEnrollmentSetup.value = null
  mfaEnrollmentCode.value = ''
  mfaEnrollmentRecoveryCodes.value = []
  mfaEnrollmentSession.value = null
  mfaEnrollmentExpired.value = false
}

async function mulaiSetupEnrollmentMfa() {
  error.value = ''
  if (!mfaEnrollmentPassword.value) {
    error.value = 'Masukkan password akun Admin Anda saat ini untuk memulai pendaftaran MFA.'
    return
  }
  sibuk.value = true
  try {
    const data = await auth.startAdminMfaSetup({
      current_password: mfaEnrollmentPassword.value,
      enrollmentToken: mfaEnrollmentToken.value,
    })
    mfaEnrollmentSetup.value = {
      qr_data_url: data.qr_data_url,
      secret_manual: data.secret_manual,
    }
    mfaEnrollmentCode.value = ''
  } catch (err) {
    if (err.status === 401 && err.code !== 'INVALID_CURRENT_PASSWORD') {
      mfaEnrollmentExpired.value = true
      mfaEnrollmentToken.value = ''
      mfaEnrollmentSetup.value = null
    }
    error.value = err.message || 'Gagal menyiapkan pendaftaran MFA Admin.'
  } finally {
    sibuk.value = false
  }
}

async function konfirmasiEnrollmentMfa() {
  error.value = ''
  if (!mfaEnrollmentPassword.value) {
    error.value = 'Password akun Admin saat ini wajib dimasukkan untuk mengonfirmasi aktivasi MFA.'
    return
  }
  if (!/^\d{6}$/.test(mfaEnrollmentCode.value.trim())) {
    error.value = 'Masukkan kode 6 digit dari aplikasi authenticator Anda.'
    return
  }
  sibuk.value = true
  try {
    const data = await auth.confirmAdminMfaEnrollment({
      code: mfaEnrollmentCode.value.trim(),
      current_password: mfaEnrollmentPassword.value,
      enrollmentToken: mfaEnrollmentToken.value,
      commitSession: false,
    })
    mfaEnrollmentSetup.value = null
    mfaEnrollmentPassword.value = ''
    mfaEnrollmentCode.value = ''
    mfaEnrollmentToken.value = ''
    mfaEnrollmentRecoveryCodes.value = Array.isArray(data.recovery_codes) ? data.recovery_codes : []
    mfaEnrollmentSession.value = data.token && data.user ? { token: data.token, user: data.user } : null
    info.value = data.pesan || 'MFA TOTP berhasil diaktifkan! Simpan recovery codes Anda sekarang.'
  } catch (err) {
    if (
      err.status === 401 &&
      err.code !== 'INVALID_CURRENT_PASSWORD' &&
      err.code !== 'MFA_INVALID' &&
      err.code !== 'TOTP_REPLAYED'
    ) {
      mfaEnrollmentExpired.value = true
      mfaEnrollmentToken.value = ''
      mfaEnrollmentSetup.value = null
    }
    error.value = err.message || 'Gagal mengonfirmasi aktivasi MFA Admin.'
  } finally {
    sibuk.value = false
  }
}

function lanjutKeDashboardSetelahEnrollment() {
  const pendingSession = mfaEnrollmentSession.value
  resetEnrollmentMfa()
  error.value = ''
  info.value = ''
  if (pendingSession?.token && pendingSession?.user) {
    auth.selesaikanSesiMfa(pendingSession.token, pendingSession.user)
    router.push(tujuanSetelahLogin())
  }
}

async function onGoogleCredential(credential) {
  error.value = ''
  info.value = ''
  googleSibuk.value = true
  try {
    const hasil = await auth.loginWithGoogle(credential)
    if (hasil?.mfa_required) {
      mfaPending.value = true
      mfaToken.value = hasil.mfa_token
      mfaCode.value = ''
      info.value = hasil.pesan || 'Masukkan kode 6 digit dari aplikasi authenticator Anda.'
      return
    }
    if (hasil?.mfa_enrollment_required) {
      mulaiAlurEnrollmentMfa(hasil.mfa_enrollment_token, hasil.pesan)
      return
    }
    router.push(tujuanSetelahLogin())
  } catch (err) {
    error.value = err.message
  } finally {
    googleSibuk.value = false
  }
}
</script>

<template>
  <section class="relative flex min-h-[calc(100vh-140px)] items-center bg-burgundy px-6 py-16 md:px-12">
    <div class="mx-auto w-full max-w-5xl">
      <div class="grid overflow-hidden rounded-[3px] bg-paper shadow-2xl md:grid-cols-12">
        <!-- Left Editorial Visual Panel -->
        <div class="relative flex flex-col justify-between overflow-hidden bg-burgundy-deep p-8 text-ivory sm:p-10 md:col-span-5">
          <img
            src="/images/venues/venue-crimson-garden.png"
            alt=""
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-30"
          />
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-burgundy-deep/95 via-burgundy-deep/75 to-burgundy/80"
            aria-hidden="true"
          ></div>

          <div class="relative z-10">
            <p class="text-[0.68rem] font-medium uppercase tracking-[0.22em] text-rose-mist">
              WedSpace Workspace
            </p>
          </div>

          <div class="relative z-10 my-10">
            <p class="font-heading text-2xl italic leading-snug text-ivory sm:text-3xl">
              &ldquo;Every great celebration begins with a thoughtful blueprint.&rdquo;
            </p>
            <p class="mt-4 text-xs leading-relaxed text-rose-mist">
              Akses proyek venue, kanvas 2D, visualisasi 3D, katalog dekorasi, dan estimasi anggaran dalam satu ruang kerja.
            </p>
          </div>
        </div>

        <!-- Right Clean Login / MFA Form Panel -->
        <div class="bg-paper p-8 text-ink sm:p-12 md:col-span-7">
          <template v-if="mfaPending">
            <div>
              <p class="mr-rule-label text-muted">Verifikasi Dua Faktor (Admin)</p>
              <h1 class="font-heading mt-4 text-3xl font-black tracking-[-0.03em] text-burgundy sm:text-4xl">Masukkan Kode MFA</h1>
              <p class="mt-2 text-sm text-muted">
                {{ info || 'Buka aplikasi authenticator Anda dan masukkan kode 6 digit atau gunakan recovery code.' }}
              </p>
            </div>

            <form class="mt-8 space-y-5" @submit.prevent="verifikasiMfa">
              <div>
                <label for="mfa-code" class="ws-eyebrow mb-2 block !text-burgundy/80">Kode Authenticator / Recovery Code</label>
                <input
                  id="mfa-code"
                  v-model="mfaCode"
                  type="text"
                  inputmode="text"
                  autocomplete="one-time-code"
                  placeholder="123456 atau XXXXX-XXXXX"
                  class="ws-input font-mono tracking-widest"
                />
              </div>

              <p
                v-if="error"
                class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
              >
                <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
              </p>

              <div class="flex flex-col gap-2.5 pt-2">
                <button
                  type="submit"
                  :disabled="sibuk"
                  class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
                >
                  <i class="fa-solid fa-shield-halved text-xs"></i>
                  <span>{{ sibuk ? 'Memverifikasi...' : 'Verifikasi & Masuk' }}</span>
                </button>
                <button
                  type="button"
                  class="ws-btn-paper w-full py-2.5 text-xs"
                  @click="batalMfa"
                >
                  Kembali ke halaman Login
                </button>
              </div>
            </form>
          </template>

          <template v-else-if="mfaEnrollmentPending">
            <div>
              <p class="mr-rule-label text-muted">Aktivasi MFA Wajib (Admin)</p>
              <h1 class="font-heading mt-4 text-3xl font-black tracking-[-0.03em] text-burgundy sm:text-4xl">
                Daftarkan MFA Admin
              </h1>
              <p class="mt-2 text-sm text-muted">
                {{ info || 'Akun Administrator wajib mengaktifkan MFA TOTP sebelum dapat mengakses Dashboard Admin.' }}
              </p>
            </div>

            <!-- Tahap 3: Recovery Codes Sekali Tampil -->
            <div v-if="mfaEnrollmentRecoveryCodes.length > 0" class="mt-6 space-y-5">
              <div class="rounded-[3px] border border-amber-300 bg-amber-50 p-4">
                <p class="text-xs font-bold uppercase tracking-wider text-amber-900">
                  Simpan Recovery Codes Anda Sekarang (Hanya Ditampilkan Sekali)
                </p>
                <p class="mt-1 text-xs leading-relaxed text-amber-800">
                  Kode pemulihan ini tidak disimpan di browser dan tidak akan ditampilkan lagi setelah Anda meninggalkan halaman ini.
                </p>
                <div class="mt-3 grid grid-cols-2 gap-2 font-mono text-xs font-semibold text-burgundy">
                  <div
                    v-for="rc in mfaEnrollmentRecoveryCodes"
                    :key="rc"
                    class="rounded-[2px] bg-white px-3 py-1.5 text-center ring-1 ring-amber-200"
                  >
                    {{ rc }}
                  </div>
                </div>
              </div>

              <button
                type="button"
                class="mr-btn-burgundy w-full !py-3.5 text-sm"
                @click="lanjutKeDashboardSetelahEnrollment"
              >
                <i class="fa-solid fa-check-double text-xs"></i>
                <span>Saya Sudah Menyimpan Recovery Codes — Masuk ke Dashboard</span>
              </button>
            </div>

            <!-- Tantangan Enrollment Kedaluwarsa -->
            <div v-else-if="mfaEnrollmentExpired" class="mt-6 space-y-4">
              <p class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson">
                <i class="fa-solid fa-circle-exclamation mr-1.5"></i>
                {{ error || 'Sesi pendaftaran MFA telah kedaluwarsa. Silakan login kembali untuk memulai ulang.' }}
              </p>
              <button type="button" class="mr-btn-burgundy w-full !py-3 text-sm" @click="batalMfa">
                Kembali ke halaman Login
              </button>
            </div>

            <!-- Tahap 1: Konfirmasi Password untuk Memulai Setup QR -->
            <form v-else-if="!mfaEnrollmentSetup" class="mt-6 space-y-5" @submit.prevent="mulaiSetupEnrollmentMfa">
              <div>
                <label for="mfa-enroll-password" class="ws-eyebrow mb-2 block !text-burgundy/80">
                  Konfirmasi Password Akun Admin Saat Ini
                </label>
                <input
                  id="mfa-enroll-password"
                  v-model="mfaEnrollmentPassword"
                  type="password"
                  autocomplete="current-password"
                  placeholder="Masukkan password akun Admin Anda"
                  class="ws-input"
                />
                <p class="mt-1.5 text-xs text-muted">
                  Re-autentikasi password wajib dilakukan sebelum membuat kunci MFA baru, termasuk setelah masuk melalui Google.
                </p>
              </div>

              <p
                v-if="error"
                class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
              >
                <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
              </p>

              <div class="flex flex-col gap-2.5 pt-2">
                <button
                  type="submit"
                  :disabled="sibuk"
                  class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
                >
                  <i class="fa-solid fa-qrcode text-xs"></i>
                  <span>{{ sibuk ? 'Menyiapkan QR Code...' : 'Mulai Pendaftaran MFA' }}</span>
                </button>
                <button type="button" class="ws-btn-paper w-full py-2.5 text-xs" @click="batalMfa">
                  Kembali ke halaman Login
                </button>
              </div>
            </form>

            <!-- Tahap 2: Pindai QR & Konfirmasi Kode 6 Digit -->
            <form v-else class="mt-6 space-y-4" @submit.prevent="konfirmasiEnrollmentMfa">
              <div class="space-y-3 rounded-[3px] border border-burgundy/15 bg-champagne/40 p-4">
                <p class="text-xs font-semibold text-burgundy">
                  1. Pindai QR Code berikut dengan Google Authenticator atau Microsoft Authenticator:
                </p>
                <div class="flex flex-col items-center gap-2">
                  <img
                    :src="mfaEnrollmentSetup.qr_data_url"
                    alt="QR Code MFA TOTP Admin"
                    class="h-44 w-44 rounded-[3px] border border-burgundy/15 bg-white p-2"
                  />
                  <p class="text-[0.72rem] text-muted">
                    Kunci manual:
                    <code class="rounded bg-white px-2 py-0.5 font-mono text-burgundy">{{ mfaEnrollmentSetup.secret_manual }}</code>
                  </p>
                </div>
              </div>

              <div>
                <label for="mfa-enroll-confirm-password" class="ws-eyebrow mb-1.5 block !text-burgundy/80">
                  2. Password Akun Admin Saat Ini
                </label>
                <input
                  id="mfa-enroll-confirm-password"
                  v-model="mfaEnrollmentPassword"
                  type="password"
                  autocomplete="current-password"
                  placeholder="Masukkan password akun Admin Anda"
                  class="ws-input"
                />
              </div>

              <div>
                <label for="mfa-enroll-code" class="ws-eyebrow mb-1.5 block !text-burgundy/80">
                  3. Kode 6 Digit Authenticator
                </label>
                <input
                  id="mfa-enroll-code"
                  v-model="mfaEnrollmentCode"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  maxlength="6"
                  placeholder="123456"
                  class="ws-input font-mono tracking-widest"
                />
              </div>

              <p
                v-if="error"
                class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
              >
                <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
              </p>

              <div class="flex flex-col gap-2.5 pt-2">
                <button
                  type="submit"
                  :disabled="sibuk"
                  class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
                >
                  <i class="fa-solid fa-shield-halved text-xs"></i>
                  <span>{{ sibuk ? 'Mengaktifkan MFA...' : 'Konfirmasi & Aktifkan MFA' }}</span>
                </button>
                <button type="button" class="ws-btn-paper w-full py-2.5 text-xs" @click="batalMfa">
                  Batal & Kembali ke Login
                </button>
              </div>
            </form>
          </template>

          <template v-else>
            <div>
              <p class="mr-rule-label text-muted">Masuk Akun</p>
              <h1 class="font-heading mt-4 text-3xl font-black tracking-[-0.03em] text-burgundy sm:text-4xl">Selamat Datang Kembali</h1>
              <p class="mt-2 text-sm text-muted">Masuk untuk melanjutkan perancangan venue pernikahan Anda.</p>
            </div>

            <form class="mt-8 space-y-5" @submit.prevent="masuk">
              <div>
                <label for="email" class="ws-eyebrow mb-2 block !text-burgundy/80">Email</label>
                <input
                  id="email"
                  v-model="email"
                  type="email"
                  autocomplete="username"
                  placeholder="nama@email.com"
                  class="ws-input"
                />
              </div>

              <div>
                <div class="mb-2 flex items-center justify-between gap-2">
                  <label for="password" class="ws-eyebrow block !text-burgundy/80">Password</label>
                  <RouterLink
                    to="/lupa-password"
                    class="text-xs font-medium text-burgundy underline-offset-4 transition-colors hover:text-crimson hover:underline"
                  >
                    Lupa Password?
                  </RouterLink>
                </div>
                <div class="relative">
                  <input
                    id="password"
                    v-model="password"
                    :type="tampilPassword ? 'text' : 'password'"
                    autocomplete="current-password"
                    placeholder="••••••••"
                    class="ws-input pr-11"
                  />
                  <button
                    type="button"
                    class="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted transition-colors hover:text-burgundy"
                    aria-label="Tampil/sembunyi password"
                    @click="tampilPassword = !tampilPassword"
                  >
                    <i :class="['fa-solid text-sm', tampilPassword ? 'fa-eye-slash' : 'fa-eye']"></i>
                  </button>
                </div>
              </div>

              <p
                v-if="error"
                class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
              >
                <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
              </p>

              <div class="pt-2">
                <button
                  type="submit"
                  :disabled="sibuk || googleSibuk"
                  class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
                >
                  <i class="fa-solid fa-right-to-bracket text-xs"></i>
                  <span>{{ sibuk ? 'Memproses...' : 'Masuk ke Workspace' }}</span>
                </button>
              </div>
            </form>

            <div class="my-6 flex items-center gap-3">
              <span class="h-px flex-1 bg-burgundy/15"></span>
              <span class="text-xs font-medium uppercase tracking-widest text-muted">atau</span>
              <span class="h-px flex-1 bg-burgundy/15"></span>
            </div>

            <GoogleSignInButton
              text="continue_with"
              :disabled="sibuk || googleSibuk"
              @credential="onGoogleCredential"
              @error="error = $event"
            />

            <p class="mt-6 text-center text-sm text-muted">
              Belum punya akun Wedding Organizer?
              <RouterLink to="/daftar" class="font-semibold text-burgundy underline-offset-4 hover:underline">
                Daftar sekarang
              </RouterLink>
            </p>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
