<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { API_URL as API } from '../config/api'

const route = useRoute()
const router = useRouter()

const token = computed(() => String(route.query.token || '').trim())
const memeriksa = ref(true)
const tokenValid = ref(false)
const tokenError = ref('')
const isAdmin = ref(false)
const mfaRequired = ref(false)
const minPasswordLength = ref(8)

const newPassword = ref('')
const confirmPassword = ref('')
const mfaCode = ref('')
const tampilPassword = ref(false)
const tampilKonfirmasi = ref(false)
const sibuk = ref(false)
const berhasil = ref(false)
const pesan = ref('')
const error = ref('')

async function periksaToken() {
  memeriksa.value = true
  tokenValid.value = false
  tokenError.value = ''

  if (!token.value || token.value.length < 32) {
    tokenError.value = 'Tautan reset password tidak valid atau tidak lengkap.'
    memeriksa.value = false
    return
  }

  try {
    const res = await fetch(`${API}/auth/reset-password/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token.value }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.valid) {
      tokenError.value = data.pesan || 'Token reset password tidak valid atau telah kedaluwarsa.'
      return
    }
    tokenValid.value = true
    isAdmin.value = Boolean(data.is_admin)
    mfaRequired.value = Boolean(data.mfa_required)
    minPasswordLength.value = Number(data.min_password_length || 8)
  } catch {
    tokenError.value = 'Tidak dapat memverifikasi tautan reset password saat ini. Silakan coba lagi.'
  } finally {
    memeriksa.value = false
  }
}

async function simpanPasswordBaru() {
  error.value = ''
  pesan.value = ''

  if (newPassword.value.length < minPasswordLength.value) {
    error.value = `Password baru minimal ${minPasswordLength.value} karakter.`
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    error.value = 'Konfirmasi password tidak cocok dengan password baru.'
    return
  }
  if (mfaRequired.value && !mfaCode.value.trim()) {
    error.value = 'Kode MFA (6 digit TOTP atau recovery code) wajib diisi untuk akun Admin.'
    return
  }

  sibuk.value = true
  try {
    const payload = {
      token: token.value,
      new_password: newPassword.value,
      confirm_password: confirmPassword.value,
    }
    if (mfaRequired.value) {
      payload.mfa_code = mfaCode.value.trim()
    }

    const res = await fetch(`${API}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (['TOKEN_INVALID', 'TOKEN_EXPIRED', 'TOKEN_USED'].includes(data.code)) {
        tokenValid.value = false
        tokenError.value = data.pesan || 'Token reset password sudah tidak berlaku.'
        return
      }
      throw new Error(data.pesan || 'Gagal menyimpan password baru.')
    }

    berhasil.value = true
    newPassword.value = ''
    confirmPassword.value = ''
    mfaCode.value = ''
    pesan.value = data.pesan || 'Password berhasil diperbarui. Silakan login menggunakan password baru.'
    setTimeout(() => {
      router.push('/login')
    }, 2500)
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

onMounted(periksaToken)
</script>

<template>
  <section class="relative flex min-h-[calc(100vh-140px)] items-center bg-burgundy px-6 py-16 md:px-12">
    <div class="mx-auto w-full max-w-5xl">
      <div class="grid overflow-hidden rounded-[3px] bg-paper shadow-2xl md:grid-cols-12">
        <!-- Left Editorial Panel -->
        <div class="relative flex flex-col justify-between overflow-hidden bg-burgundy-deep p-8 text-ivory sm:p-10 md:col-span-5">
          <img
            src="/images/venues/venue-crimson-garden.png"
            alt=""
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-25"
          />
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-burgundy-deep/95 via-burgundy-deep/80 to-burgundy/80"
            aria-hidden="true"
          ></div>

          <div class="relative z-10">
            <p class="text-[0.68rem] font-medium uppercase tracking-[0.22em] text-rose-mist">
              Keamanan Akun WedSpace
            </p>
          </div>

          <div class="relative z-10 my-10">
            <p class="font-heading text-2xl italic leading-snug text-ivory sm:text-3xl">
              &ldquo;Buat password baru yang kuat untuk melindungi ruang kerja Anda.&rdquo;
            </p>
            <ul class="mt-4 space-y-1.5 text-xs leading-relaxed text-rose-mist">
              <li>&bull; Minimal {{ minPasswordLength }} karakter (disarankan kombinasi huruf, angka, dan simbol).</li>
              <li>&bull; Seluruh sesi login sebelumnya akan otomatis dicabut.</li>
              <li v-if="mfaRequired">&bull; Akun Admin dengan MFA wajib memasukkan kode TOTP atau recovery code.</li>
            </ul>
          </div>

          <div class="relative z-10 border-t border-ivory/15 pt-4 text-[0.7rem] leading-relaxed text-ivory/70">
            Setelah berhasil, Anda akan diarahkan kembali ke halaman Login untuk masuk menggunakan password baru.
          </div>
        </div>

        <!-- Right Panel -->
        <div class="bg-paper p-8 text-ink sm:p-12 md:col-span-7">
          <div v-if="memeriksa" class="py-12 text-center text-sm text-muted">
            Memeriksa keabsahan tautan reset password…
          </div>

          <div v-else-if="berhasil" class="space-y-5 py-4">
            <p class="mr-rule-label text-muted">Reset Password Berhasil</p>
            <h1 class="font-heading text-3xl font-black tracking-[-0.03em] text-burgundy">
              Password Diperbarui
            </h1>
            <p class="rounded-[3px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
              <i class="fa-solid fa-circle-check mr-1.5"></i>{{ pesan }}
            </p>
            <div class="pt-2">
              <RouterLink to="/login" class="mr-btn-burgundy inline-flex w-full justify-center !py-3.5 text-sm">
                <i class="fa-solid fa-right-to-bracket text-xs"></i>
                <span>Masuk ke Halaman Login</span>
              </RouterLink>
            </div>
          </div>

          <div v-else-if="!tokenValid" class="space-y-5 py-4">
            <p class="mr-rule-label text-muted">Tautan Tidak Berlaku</p>
            <h1 class="font-heading text-3xl font-black tracking-[-0.03em] text-burgundy">
              Tautan Reset Kedaluwarsa
            </h1>
            <p class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson">
              <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ tokenError }}
            </p>
            <div class="flex flex-col gap-2.5 pt-2">
              <RouterLink to="/lupa-password" class="mr-btn-burgundy inline-flex w-full justify-center !py-3.5 text-sm">
                <i class="fa-solid fa-rotate-right text-xs"></i>
                <span>Minta Link Reset Password Baru</span>
              </RouterLink>
              <RouterLink to="/login" class="ws-btn-paper inline-flex w-full justify-center py-2.5 text-xs">
                Kembali ke halaman Login
              </RouterLink>
            </div>
          </div>

          <template v-else>
            <div>
              <p class="mr-rule-label text-muted">Atur Password Baru</p>
              <h1 class="font-heading mt-4 text-3xl font-black tracking-[-0.03em] text-burgundy sm:text-4xl">
                Buat Password Baru
              </h1>
              <p class="mt-2 text-sm text-muted">
                Password minimal {{ minPasswordLength }} karakter. Pastikan konfirmasi password cocok.
              </p>
            </div>

            <form class="mt-7 space-y-5" @submit.prevent="simpanPasswordBaru">
              <div>
                <label for="new-password" class="ws-eyebrow mb-2 block !text-burgundy/80">Password Baru</label>
                <div class="relative">
                  <input
                    id="new-password"
                    v-model="newPassword"
                    :type="tampilPassword ? 'text' : 'password'"
                    autocomplete="new-password"
                    :placeholder="`Minimal ${minPasswordLength} karakter`"
                    class="ws-input pr-11"
                  />
                  <button
                    type="button"
                    class="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted transition-colors hover:text-burgundy"
                    aria-label="Tampil/sembunyi password baru"
                    @click="tampilPassword = !tampilPassword"
                  >
                    <i :class="['fa-solid text-sm', tampilPassword ? 'fa-eye-slash' : 'fa-eye']"></i>
                  </button>
                </div>
              </div>

              <div>
                <label for="confirm-password" class="ws-eyebrow mb-2 block !text-burgundy/80">Konfirmasi Password Baru</label>
                <div class="relative">
                  <input
                    id="confirm-password"
                    v-model="confirmPassword"
                    :type="tampilKonfirmasi ? 'text' : 'password'"
                    autocomplete="new-password"
                    placeholder="Ketik ulang password baru"
                    class="ws-input pr-11"
                  />
                  <button
                    type="button"
                    class="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted transition-colors hover:text-burgundy"
                    aria-label="Tampil/sembunyi konfirmasi password"
                    @click="tampilKonfirmasi = !tampilKonfirmasi"
                  >
                    <i :class="['fa-solid text-sm', tampilKonfirmasi ? 'fa-eye-slash' : 'fa-eye']"></i>
                  </button>
                </div>
              </div>

              <div v-if="mfaRequired" class="rounded-[3px] border border-burgundy/15 bg-champagne/55 p-4">
                <label for="reset-mfa-code" class="ws-eyebrow mb-1.5 block !text-burgundy">
                  Verifikasi MFA Admin (Wajib)
                </label>
                <input
                  id="reset-mfa-code"
                  v-model="mfaCode"
                  type="text"
                  autocomplete="one-time-code"
                  placeholder="Kode 6 digit TOTP atau recovery code"
                  class="ws-input font-mono tracking-widest"
                />
                <p class="mt-2 text-[0.72rem] leading-relaxed text-muted">
                  Jika Anda kehilangan akses aplikasi authenticator, gunakan prosedur pemulihan Admin melalui CLI server (<code class="font-mono">npm run admin:reset-mfa</code>).
                </p>
              </div>

              <p
                v-if="error"
                class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
              >
                <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
              </p>

              <div class="pt-1">
                <button
                  type="submit"
                  :disabled="sibuk"
                  class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
                >
                  <i class="fa-solid fa-key text-xs"></i>
                  <span>{{ sibuk ? 'Menyimpan...' : 'Simpan Password Baru' }}</span>
                </button>
              </div>
            </form>

            <div class="mt-7 border-t border-burgundy/12 pt-5 text-center text-sm text-muted">
              <RouterLink to="/login" class="font-semibold text-burgundy underline-offset-4 hover:underline">
                Kembali ke halaman Login
              </RouterLink>
            </div>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
