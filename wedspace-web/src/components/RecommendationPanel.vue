<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'

const props = defineProps({
  projectId: { type: [Number, String], required: true },
})

const auth = useAuthStore()
const API = 'http://localhost:3000/api'

const rekomendasi = ref([])
const ringkasan = ref('')
const kuota = ref(null)
const error = ref('')
const sedangMembuat = ref(false)
const sedangMemuatKuota = ref(true)

const batasKuota = computed(() => Number(kuota.value?.kuota ?? 3))
const sisaKuota = computed(() => Number(kuota.value?.sisa ?? 0))
const kuotaHabis = computed(() => kuota.value?.boleh === false || sisaKuota.value <= 0)

async function muatKuota() {
  sedangMemuatKuota.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/rekomendasi/${props.projectId}/kuota`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat kuota rekomendasi.')
    kuota.value = data.data
  } catch (err) {
    error.value = err.message
  } finally {
    sedangMemuatKuota.value = false
  }
}

async function dapatkanRekomendasi() {
  sedangMembuat.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/rekomendasi/${props.projectId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify({}),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal mendapatkan rekomendasi dekorasi.')
    rekomendasi.value = data.data?.rekomendasi || []
    ringkasan.value = data.data?.ringkasan || ''
    kuota.value = data.data?.kuota || null
  } catch (err) {
    error.value = err.message
  } finally {
    sedangMembuat.value = false
  }
}

onMounted(muatKuota)
</script>

<template>
  <section class="ws-paper-card mt-8 overflow-hidden">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-burgundy/15 bg-burgundy-deep px-6 py-4 text-ivory">
      <div class="flex items-center gap-3">
        <span class="flex h-9 w-9 items-center justify-center rounded-[2px] bg-crimson text-ivory">
          <i class="fa-solid fa-wand-magic-sparkles text-sm"></i>
        </span>
        <div>
          <h2 class="font-heading text-xl font-bold text-ivory">Rekomendasi AI</h2>
          <p class="text-xs text-ivory/70">Rekomendasi dekorasi dari AI berdasarkan informasi proyek.</p>
        </div>
      </div>

      <span class="rounded-[2px] bg-burgundy px-2.5 py-0.5 text-[0.65rem] font-medium uppercase tracking-[0.14em] text-ivory/85">
        AI Curator
      </span>
    </div>

    <div class="p-6">
      <div v-if="sedangMemuatKuota" class="text-sm font-medium text-muted">
        <i class="fa-solid fa-spinner fa-spin mr-2 text-crimson"></i>Memuat kuota rekomendasi…
      </div>

      <template v-else>
        <div class="flex flex-wrap items-center justify-between gap-4 rounded-[3px] bg-champagne/60 p-4">
          <div class="flex flex-wrap items-center gap-3">
            <span class="rounded-[2px] bg-burgundy px-2.5 py-1 text-[0.68rem] font-medium uppercase tracking-[0.12em] text-ivory">
              Kuota Mingguan
            </span>
            <p class="text-sm text-muted">
              Sisa minggu ini:
              <span class="font-heading ml-1 text-xl font-black text-burgundy">{{ sisaKuota }} / {{ batasKuota }}</span>
            </p>
          </div>

          <button
            class="ws-btn-cherry px-5 py-2.5 disabled:opacity-60"
            :disabled="sedangMembuat || kuotaHabis"
            @click="dapatkanRekomendasi"
          >
            <i class="fa-solid fa-wand-magic-sparkles mr-2"></i>
            {{ sedangMembuat ? 'Membuat Rekomendasi…' : 'Dapatkan Rekomendasi' }}
          </button>
        </div>

        <p
          v-if="kuotaHabis"
          class="mt-4 rounded-[3px] bg-champagne px-4 py-3 text-sm text-burgundy"
        >
          <i class="fa-solid fa-crown mr-1.5 text-crimson"></i>
          Kuota rekomendasi AI untuk proyek ini sudah habis minggu ini.
          <RouterLink to="/langganan" class="font-bold text-crimson underline">Upgrade ke Premium</RouterLink>
          untuk mendapatkan kuota rekomendasi yang lebih besar.
        </p>

        <p
          v-if="error"
          class="mt-4 rounded-[3px] bg-crimson/10 px-4 py-3 text-sm font-medium text-crimson"
        >
          <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
        </p>

        <div
          v-if="sedangMembuat"
          class="mt-5 rounded-[3px] bg-champagne/40 p-7 text-center text-sm font-medium text-burgundy"
        >
          <i class="fa-solid fa-spinner fa-spin mr-2 text-crimson"></i>Menggunakan AI untuk membuat rekomendasi…
        </div>

        <ul v-else-if="rekomendasi.length" class="mt-5 grid gap-4 sm:grid-cols-2">
          <li
            v-for="r in rekomendasi"
            :key="r.decoration_id"
            class="flex flex-col justify-between rounded-[3px] bg-champagne/40 p-4"
          >
            <div>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="rounded-[2px] bg-burgundy px-2 py-0.5 text-[0.65rem] font-medium uppercase tracking-[0.12em] text-ivory">{{ r.kategori }}</span>
                <span class="ws-price-pill">Rp{{ Number(r.harga || 0).toLocaleString('id-ID') }}</span>
              </div>
              <h3 class="font-heading mt-3 text-lg font-bold text-burgundy">{{ r.nama_dekorasi }}</h3>
              <p class="mt-1.5 text-sm leading-relaxed text-muted">{{ r.alasan }}</p>
            </div>

            <div class="mt-4 flex items-center justify-between border-t border-burgundy/12 pt-3 text-xs font-semibold uppercase tracking-[0.1em] text-burgundy">
              <span>Jumlah disarankan</span>
              <span class="rounded-[2px] bg-ivory px-2.5 py-0.5 text-burgundy">
                {{ r.jumlah_disarankan ?? '-' }} unit
              </span>
            </div>
          </li>
        </ul>

        <div
          v-else
          class="mt-5 rounded-[3px] bg-champagne/35 p-6 text-center text-sm text-muted"
        >
          Belum ada rekomendasi. Klik tombol untuk mendapatkan rekomendasi dari AI.
        </div>

        <div
          v-if="ringkasan"
          class="mt-5 rounded-[3px] bg-champagne/70 px-5 py-4 text-sm leading-relaxed text-ink"
        >
          <span class="ws-eyebrow mr-2 !text-crimson">Ringkasan Kurator AI:</span>
          <span>{{ ringkasan }}</span>
        </div>
      </template>
    </div>
  </section>
</template>
