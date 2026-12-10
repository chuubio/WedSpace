<script setup>
import { ref } from 'vue'
import { API_URL as API } from '../config/api'

const email = ref('')
const sibuk = ref(false)
const terkirim = ref(false)
const pesan = ref('')
const error = ref('')

async function kirimPermintaan() {
  error.value = ''
  pesan.value = ''
  const bersih = email.value.trim()
  if (!bersih) {
    error.value = 'Alamat email wajib diisi.'
    return
  }

  sibuk.value = true
  try {
    const res = await fetch(`${API}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: bersih }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal memproses permintaan reset password.')
    }
    terkirim.value = true
    pesan.value =
      data.pesan ||
      'Jika alamat email tersebut terdaftar dan memenuhi syarat, kami akan mengirimkan instruksi untuk mengatur ulang password.'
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
              Pemulihan Akun WedSpace
            </p>
          </div>

          <div class="relative z-10 my-10">
            <p class="font-heading text-2xl italic leading-snug text-ivory sm:text-3xl">
              &ldquo;Akses aman menuju setiap rancangan pernikahan Anda.&rdquo;
            </p>
            <p class="mt-4 text-xs leading-relaxed text-rose-mist">
              Tautan pengaturan ulang password berlaku selama 15 menit dan hanya dapat digunakan satu kali untuk menjaga keamanan akun Anda.
            </p>
          </div>

          <div class="relative z-10 border-t border-ivory/15 pt-4 text-[0.7rem] leading-relaxed text-ivory/70">
            Akun yang terdaftar khusus dengan Google dapat langsung masuk melalui tombol <em>Continue with Google</em> di halaman Login.
          </div>
        </div>

        <!-- Right Clean Form Panel -->
        <div class="bg-paper p-8 text-ink sm:p-12 md:col-span-7">
          <div>
            <p class="mr-rule-label text-muted">Atur Ulang Password</p>
            <h1 class="font-heading mt-4 text-3xl font-black tracking-[-0.03em] text-burgundy sm:text-4xl">
              Lupa Password?
            </h1>
            <p class="mt-2 text-sm leading-relaxed text-muted">
              Masukkan alamat email akun WedSpace Anda. Kami akan mengirimkan tautan untuk mengatur ulang password melalui email.
            </p>
          </div>

          <form class="mt-8 space-y-5" @submit.prevent="kirimPermintaan">
            <div>
              <label for="forgot-email" class="ws-eyebrow mb-2 block !text-burgundy/80">Alamat Email</label>
              <input
                id="forgot-email"
                v-model="email"
                type="email"
                autocomplete="email"
                placeholder="nama@email.com"
                class="ws-input"
              />
            </div>

            <p
              v-if="pesan"
              class="rounded-[3px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
            >
              <i class="fa-solid fa-envelope-circle-check mr-1.5"></i>{{ pesan }}
            </p>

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
                <i class="fa-solid fa-paper-plane text-xs"></i>
                <span>{{ sibuk ? 'Mengirim...' : 'Kirim Link Reset Password' }}</span>
              </button>
            </div>
          </form>

          <div class="mt-8 border-t border-burgundy/12 pt-5 text-center text-sm text-muted">
            <RouterLink to="/login" class="font-semibold text-burgundy underline-offset-4 hover:underline">
              <i class="fa-solid fa-arrow-left mr-1.5 text-xs"></i>Kembali ke halaman Login
            </RouterLink>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
