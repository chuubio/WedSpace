<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const router = useRouter()
const auth = useAuthStore()

const email = ref('')
const password = ref('')
const tampilPassword = ref(false)
const error = ref('')
const sibuk = ref(false)

async function masuk() {
  error.value = ''
  if (!email.value || !password.value) {
    error.value = 'Email dan password wajib diisi.'
    return
  }
  sibuk.value = true
  try {
    await auth.login(email.value, password.value)
    router.push('/dashboard')
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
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

          <div class="relative z-10 flex items-center gap-4 border-t border-ivory/15 pt-4 text-[0.7rem] tracking-wider text-ivory/65">
            <span>Workspace 2D</span>
            <span>&middot;</span>
            <span>Workspace 3D</span>
            <span>&middot;</span>
            <span>Estimasi Biaya</span>
          </div>
        </div>

        <!-- Right Clean Login Form Panel -->
        <div class="bg-paper p-8 text-ink sm:p-12 md:col-span-7">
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
              <label for="password" class="ws-eyebrow mb-2 block !text-burgundy/80">Password</label>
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
                :disabled="sibuk"
                class="mr-btn-burgundy w-full !py-3.5 text-sm disabled:opacity-60"
              >
                <i class="fa-solid fa-right-to-bracket text-xs"></i>
                <span>{{ sibuk ? 'Memproses...' : 'Masuk ke Workspace' }}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </section>
</template>
