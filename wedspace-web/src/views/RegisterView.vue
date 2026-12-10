<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import GoogleSignInButton from '../components/GoogleSignInButton.vue'

const router = useRouter()
const auth = useAuthStore()

const nama = ref('')
const email = ref('')
const password = ref('')
const konfirmasiPassword = ref('')
const tampilPassword = ref(false)
const tampilKonfirmasi = ref(false)
const error = ref('')
const sibuk = ref(false)
const googleSibuk = ref(false)

async function daftar() {
  error.value = ''
  if (!nama.value.trim() || !email.value.trim() || !password.value) {
    error.value = 'Nama lengkap, email, dan password wajib diisi.'
    return
  }
  if (password.value.length < 8) {
    error.value = 'Password minimal 8 karakter.'
    return
  }
  if (password.value !== konfirmasiPassword.value) {
    error.value = 'Konfirmasi password tidak cocok.'
    return
  }

  sibuk.value = true
  try {
    await auth.register({
      nama: nama.value.trim(),
      username_email: email.value.trim(),
      password: password.value,
    })
    router.push('/dashboard')
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function onGoogleCredential(credential) {
  error.value = ''
  googleSibuk.value = true
  try {
    await auth.loginWithGoogle(credential)
    router.push('/dashboard')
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
              &ldquo;Mulai merancang venue pernikahan impian klien Anda dengan presisi.&rdquo;
            </p>
            <p class="mt-4 text-xs leading-relaxed text-rose-mist">
              Buat akun Wedding Organizer gratis untuk mengakses Workspace 2D, Visualisasi 3D, Katalog Dekorasi, dan Estimasi Biaya.
            </p>
          </div>

          <div class="relative z-10 flex items-center gap-4 border-t border-ivory/15 pt-4 text-[0.7rem] tracking-wider text-ivory/65">
            <span>Paket Gratis</span>
            <span>&middot;</span>
            <span>Workspace 2D &amp; 3D</span>
            <span>&middot;</span>
            <span>Estimasi Biaya</span>
          </div>
        </div>

        <!-- Right Register Form Panel -->
        <div class="bg-paper p-8 text-ink sm:p-12 md:col-span-7">
          <div>
            <p class="mr-rule-label text-muted">Daftar Akun WO</p>
            <h1 class="font-heading mt-4 text-3xl font-black tracking-[-0.03em] text-burgundy sm:text-4xl">Buat Akun WedSpace</h1>
            <p class="mt-2 text-sm text-muted">Daftar sebagai Wedding Organizer dan langsung mulai merancang.</p>
          </div>

          <form class="mt-7 space-y-4" @submit.prevent="daftar">
            <div>
              <label for="reg-nama" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Nama Lengkap</label>
              <input
                id="reg-nama"
                v-model="nama"
                type="text"
                autocomplete="name"
                placeholder="Nama lengkap atau nama studio WO"
                class="ws-input"
              />
            </div>

            <div>
              <label for="reg-email" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Email</label>
              <input
                id="reg-email"
                v-model="email"
                type="email"
                autocomplete="email"
                placeholder="nama@email.com"
                class="ws-input"
              />
            </div>

            <div>
              <label for="reg-password" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Password</label>
              <div class="relative">
                <input
                  id="reg-password"
                  v-model="password"
                  :type="tampilPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="Minimal 8 karakter"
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

            <div>
              <label for="reg-confirm" class="ws-eyebrow mb-1.5 block !text-burgundy/80">Konfirmasi Password</label>
              <div class="relative">
                <input
                  id="reg-confirm"
                  v-model="konfirmasiPassword"
                  :type="tampilKonfirmasi ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="Ulangi password"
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

            <p
              v-if="error"
              class="rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
            >
              <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
            </p>

            <p class="text-xs leading-relaxed text-muted">
              Dengan mendaftar, Anda menyetujui
              <RouterLink to="/syarat-ketentuan" class="font-semibold text-burgundy underline-offset-2 hover:underline">Syarat &amp; Ketentuan</RouterLink>
              serta
              <RouterLink to="/kebijakan-privasi" class="font-semibold text-burgundy underline-offset-2 hover:underline">Kebijakan Privasi</RouterLink>
              (draf layanan WedSpace).
            </p>

            <div class="pt-1">
              <button
                type="submit"
                :disabled="sibuk || googleSibuk"
                class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
              >
                <i class="fa-solid fa-user-plus text-xs"></i>
                <span>{{ sibuk ? 'Mendaftarkan Akun...' : 'Daftar Sekarang' }}</span>
              </button>
            </div>
          </form>

          <div class="my-6 flex items-center gap-3">
            <span class="h-px flex-1 bg-burgundy/15"></span>
            <span class="text-xs font-medium uppercase tracking-widest text-muted">atau</span>
            <span class="h-px flex-1 bg-burgundy/15"></span>
          </div>

          <GoogleSignInButton
            text="signup_with"
            :disabled="sibuk || googleSibuk"
            @credential="onGoogleCredential"
            @error="error = $event"
          />

          <p class="mt-6 text-center text-sm text-muted">
            Sudah punya akun?
            <RouterLink to="/login" class="font-semibold text-burgundy underline-offset-4 hover:underline">
              Masuk di sini
            </RouterLink>
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
