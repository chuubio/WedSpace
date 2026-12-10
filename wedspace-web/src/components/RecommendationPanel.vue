<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import { API_URL as API } from '../config/api'
import DecorationThumbnail from './DecorationThumbnail.vue'

const props = defineProps({
  projectId: { type: [Number, String], required: true },
})

const auth = useAuthStore()

const riwayat = ref([])
const activeSessionId = ref(null)
const kuota = ref(null)
const error = ref('')
const sedangMembuat = ref(false)
const sedangMemuat = ref(true)

const activeSession = computed(() => {
  if (!riwayat.value.length) return null
  return riwayat.value.find((s) => Number(s.id) === Number(activeSessionId.value)) || riwayat.value[0]
})

const rekomendasi = computed(() => activeSession.value?.rekomendasi || [])
const ringkasan = computed(() => activeSession.value?.ringkasan || '')

const batasKuota = computed(() => Number(kuota.value?.kuota ?? 3))
const sisaKuota = computed(() => Number(kuota.value?.sisa ?? 0))
const kuotaHabis = computed(() => kuota.value?.boleh === false || sisaKuota.value <= 0)

function formatTanggal(iso) {
  if (!iso) return '-'
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return String(iso)
  }
}

function toThumbnailDekorasi(item) {
  if (!item) return null
  return {
    ...item,
    id: item.decoration_id ?? item.id,
    visibility: item.gambar_signed_url ? 'private' : 'public',
  }
}

async function muatRiwayat(selectId = null) {
  const res = await fetch(`${API}/rekomendasi/${props.projectId}/riwayat`, { headers: auth.authHeader() })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.pesan || 'Gagal memuat riwayat rekomendasi.')
  riwayat.value = Array.isArray(data.data) ? data.data : []
  if (selectId && riwayat.value.some((s) => Number(s.id) === Number(selectId))) {
    activeSessionId.value = Number(selectId)
  } else if (riwayat.value.length > 0 && !riwayat.value.some((s) => Number(s.id) === Number(activeSessionId.value))) {
    activeSessionId.value = riwayat.value[0].id
  }
}

async function muatAwal() {
  sedangMemuat.value = true
  error.value = ''
  try {
    const [kuotaRes] = await Promise.all([
      fetch(`${API}/rekomendasi/${props.projectId}/kuota`, { headers: auth.authHeader() }),
      muatRiwayat().catch(() => {}),
    ])
    const data = await kuotaRes.json().catch(() => ({}))
    if (!kuotaRes.ok) throw new Error(data.pesan || 'Gagal memuat kuota rekomendasi.')
    kuota.value = data.data
  } catch (err) {
    error.value = err.message
  } finally {
    sedangMemuat.value = false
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
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Gagal mendapatkan rekomendasi dekorasi.')
    kuota.value = data.data?.kuota || kuota.value
    const newId = data.data?.recommendation_id || null
    await muatRiwayat(newId)
  } catch (err) {
    error.value = err.message
  } finally {
    sedangMembuat.value = false
  }
}

watch(() => props.projectId, muatAwal)
onMounted(muatAwal)
</script>

<template>
  <section class="ws-paper-card mt-8 overflow-hidden">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-burgundy/15 bg-burgundy-deep px-6 py-4 text-ivory">
      <div class="flex items-center gap-3">
        <span class="flex h-9 w-9 items-center justify-center rounded-[2px] bg-crimson text-ivory">
          <i class="fa-solid fa-wand-magic-sparkles text-sm"></i>
        </span>
        <div>
          <h2 class="font-heading text-xl font-bold text-ivory">Rekomendasi Dekorasi AI</h2>
          <p class="text-xs text-ivory/70">Hasil rekomendasi tersimpan otomatis pada proyek dan dapat dibuka kembali di Workspace 2D & 3D.</p>
        </div>
      </div>

    </div>

    <div class="p-6">
      <div v-if="sedangMemuat" class="text-sm font-medium text-muted">
        <i class="fa-solid fa-spinner fa-spin mr-2 text-crimson"></i>Memuat kuota & riwayat rekomendasi…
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

        <template v-else-if="riwayat.length > 0 && activeSession">
          <!-- Saved Recommendation History Bar -->
          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-burgundy/15 bg-ivory px-4 py-3">
            <div class="flex flex-wrap items-center gap-2 text-xs text-burgundy">
              <i class="fa-solid fa-bookmark text-crimson"></i>
              <span class="font-semibold uppercase tracking-[0.1em]">Rekomendasi Tersimpan</span>
              <span class="text-muted">• {{ formatTanggal(activeSession.created_at) }}</span>
            </div>

            <div v-if="riwayat.length > 1" class="flex items-center gap-2">
              <label for="rec-history-select" class="text-xs font-medium text-muted">Riwayat:</label>
              <select
                id="rec-history-select"
                :value="activeSession.id"
                class="rounded-[3px] border border-burgundy/20 bg-white px-2.5 py-1 text-xs font-medium text-burgundy focus:outline-none"
                @change="activeSessionId = Number($event.target.value)"
              >
                <option v-for="(s, idx) in riwayat" :key="s.id" :value="s.id">
                  Sesi #{{ riwayat.length - idx }} — {{ formatTanggal(s.created_at) }} ({{ s.total_items }} dekorasi)
                </option>
              </select>
            </div>
          </div>

          <ul v-if="rekomendasi.length" class="mt-4 grid gap-4 sm:grid-cols-2">
            <li
              v-for="r in rekomendasi"
              :key="r.decoration_id"
              class="flex flex-col justify-between rounded-[3px] bg-champagne/40 p-4"
            >
              <div>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="rounded-[2px] bg-burgundy px-2 py-0.5 text-[0.65rem] font-medium uppercase tracking-[0.12em] text-ivory">{{ r.kategori }}</span>
                  <span class="ws-price-pill">
                    {{ r.harga_belum_ditentukan || Number(r.harga || 0) === 0 ? 'Belum ditetapkan' : `Rp${Number(r.harga).toLocaleString('id-ID')}` }}
                  </span>
                </div>
                <div class="mt-3 flex items-start gap-3">
                  <div class="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[2px] border border-burgundy/15">
                    <DecorationThumbnail :dekorasi="toThumbnailDekorasi(r)" :compact="true" />
                  </div>
                  <div class="min-w-0">
                    <h3 class="font-heading text-lg font-bold text-burgundy">{{ r.nama_dekorasi }}</h3>
                    <p class="mt-1 text-sm leading-relaxed text-muted">{{ r.alasan }}</p>
                  </div>
                </div>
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
            v-if="ringkasan"
            class="mt-5 rounded-[3px] bg-champagne/70 px-5 py-4 text-sm leading-relaxed text-ink"
          >
            <span class="ws-eyebrow mr-2 !text-crimson">Ringkasan Kurator AI:</span>
            <span>{{ ringkasan }}</span>
          </div>
        </template>

        <div
          v-else
          class="mt-5 rounded-[3px] bg-champagne/35 p-6 text-center text-sm text-muted"
        >
          Belum ada rekomendasi tersimpan. Klik tombol di atas untuk mendapatkan rekomendasi dekorasi dari AI.
        </div>
      </template>
    </div>
  </section>
</template>
