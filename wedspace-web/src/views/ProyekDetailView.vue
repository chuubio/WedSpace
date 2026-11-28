<script setup>
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'
import ConfirmModal from '../components/ConfirmModal.vue'
import RecommendationPanel from '../components/RecommendationPanel.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const sub = useSubscriptionStore()
const API = 'http://localhost:3000/api'

const proyek = ref(null)
const sibuk = ref(false)
const error = ref('')
const namaBaru = ref('')
const menambah = ref(false)
const targetHapus = ref(false)
const pesanEkspor = ref('')
const mengekspor = ref(null)

function rupiah(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID')
}

function tanggal(t) {
  return new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
}

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/proyek/${route.params.id}`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat proyek.')
    proyek.value = data.data
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function tambahRancangan() {
  if (!namaBaru.value.trim() && (proyek.value?.rancangan?.length || 0) > 0) {
    // nama opsional: backend memberi nomor otomatis
  }
  menambah.value = true
  try {
    const res = await fetch(`${API}/proyek/${route.params.id}/rancangan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(namaBaru.value.trim() ? { nama_rancangan: namaBaru.value.trim() } : {}),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal menambah rancangan.')
    namaBaru.value = ''
    await muat()
  } catch (err) {
    error.value = err.message
  } finally {
    menambah.value = false
  }
}

// Ekspor rancangan ke PDF (fitur Premium). Backend menolak paket Free dengan 403.
async function eksporPdf(rancangan) {
  pesanEkspor.value = ''
  mengekspor.value = rancangan.id
  try {
    const res = await fetch(`${API}/rancangan/${rancangan.id}/ekspor`, { headers: auth.authHeader() })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.pesan || 'Gagal mengekspor PDF.')
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const tautan = document.createElement('a')
    tautan.href = url
    tautan.download = `${String(rancangan.nama_rancangan || 'rancangan').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.pdf`
    document.body.appendChild(tautan)
    tautan.click()
    tautan.remove()
    URL.revokeObjectURL(url)
  } catch (err) {
    pesanEkspor.value = err.message
  } finally {
    mengekspor.value = null
  }
}

async function hapusProyek() {
  try {
    const res = await fetch(`${API}/proyek/${route.params.id}`, {
      method: 'DELETE', headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal menghapus proyek.')
    router.push('/proyek')
  } catch (err) {
    error.value = err.message
  } finally {
    targetHapus.value = false
  }
}

onMounted(() => {
  muat()
  // Status paket langganan (free/premium) untuk menentukan fitur yang tersedia.
  sub.muat().catch(() => {})
})
</script>

<template>
  <section class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <button
        type="button"
        class="ws-btn-outline-cream px-4 py-2 text-xs uppercase tracking-[0.1em]"
        @click="router.push('/proyek')"
      >
        <i class="fa-solid fa-arrow-left mr-2 text-[0.68rem]"></i>Kembali ke Proyek Saya
      </button>

      <div v-if="proyek" class="flex items-center gap-2">
        <RouterLink
          :to="`/proyek/${proyek.id}/edit`"
          class="ws-btn-outline-cream px-4 py-2 text-xs uppercase tracking-[0.08em]"
        >
          <i class="fa-solid fa-pen mr-1.5 text-[0.68rem]"></i>Ubah
        </RouterLink>
        <button
          type="button"
          class="ws-btn-outline-cream !border-ivory/35 hover:!border-crimson hover:!bg-crimson hover:!text-ivory px-4 py-2 text-xs uppercase tracking-[0.08em]"
          @click="targetHapus = true"
        >
          <i class="fa-solid fa-trash mr-1.5 text-[0.68rem]"></i>Hapus
        </button>
      </div>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>
    <p v-else-if="sibuk && !proyek" class="ws-paper-card p-8 text-center text-muted">Memuat proyek…</p>

    <template v-else-if="proyek">
      <!-- Project Brief Header on Deep Maroon -->
      <div class="border-b border-ivory/15 pb-6">
        <p class="mr-rule-label text-ivory/65">Detail Proyek Pernikahan</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
          {{ proyek.nama_proyek }}
        </h1>
        <p class="mt-2 text-sm text-ivory/80">
          <i class="fa-solid fa-location-dot mr-1.5 text-ivory/65"></i>{{ proyek.nama_venue }}
          <span class="mx-2 text-ivory/35">|</span>
          {{ proyek.panjang_venue }} × {{ proyek.lebar_venue }} m
        </p>

        <div class="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span
            v-if="proyek.tema"
            class="rounded-[2px] bg-burgundy-deep px-3 py-1 font-medium text-ivory"
          >
            <i class="fa-solid fa-palette mr-1.5 text-ivory/65"></i>{{ proyek.tema }}
          </span>
          <span
            v-if="proyek.jumlah_tamu"
            class="rounded-[2px] bg-burgundy-deep px-3 py-1 font-medium text-ivory"
          >
            <i class="fa-solid fa-users mr-1.5 text-ivory/65"></i>{{ proyek.jumlah_tamu }} tamu
          </span>
          <span
            v-if="proyek.anggaran"
            class="rounded-[2px] bg-ivory px-3 py-1 font-bold text-burgundy"
          >
            Anggaran {{ rupiah(proyek.anggaran) }}
          </span>
        </div>
      </div>

      <!-- Rancangan Section -->
      <div class="space-y-4">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 class="font-heading text-2xl font-bold tracking-tight text-ivory">
              Rancangan ({{ proyek.rancangan?.length || 0 }})
            </h2>
            <p class="mt-0.5 text-xs text-ivory/65">Pilih skenario layout 2D, estimasi biaya, atau visualisasi 3D.</p>
          </div>
        </div>

        <div v-if="proyek.rancangan?.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <article
            v-for="r in proyek.rancangan"
            :key="r.id"
            class="ws-paper-card ws-paper-card-hover flex flex-col justify-between overflow-hidden"
          >
            <div class="border-b border-burgundy/12 bg-champagne/70 px-5 py-3.5">
              <div class="flex items-start justify-between gap-2">
                <h3 class="font-heading text-xl font-bold leading-snug text-burgundy">{{ r.nama_rancangan }}</h3>
                <button
                  v-if="sub.bisaEksporPdf"
                  type="button"
                  class="ws-btn-paper h-8 w-8 flex-none disabled:opacity-50"
                  :disabled="mengekspor === r.id"
                  title="Ekspor rancangan ke PDF (Premium)"
                  aria-label="Ekspor rancangan ke PDF"
                  @click="eksporPdf(r)"
                >
                  <i :class="['fa-solid text-xs text-crimson', mengekspor === r.id ? 'fa-spinner fa-spin' : 'fa-file-pdf']"></i>
                </button>
                <button
                  v-else
                  type="button"
                  class="flex h-8 w-8 flex-none cursor-not-allowed items-center justify-center rounded-[3px] border border-burgundy/15 bg-ivory/70 text-muted/45"
                  disabled
                  title="Ekspor rancangan ke PDF hanya tersedia pada paket Premium."
                  aria-label="Ekspor rancangan ke PDF (Paket Free)"
                >
                  <i class="fa-solid fa-file-pdf text-xs"></i>
                </button>
              </div>
              <p class="mt-1 text-xs text-muted">
                {{ r.jumlah_item }} item · diubah {{ tanggal(r.updatedAt) }}
              </p>
            </div>

            <div class="p-5">
              <div class="grid grid-cols-3 gap-2">
                <RouterLink
                  :to="`/rancangan/${r.id}/editor`"
                  class="ws-btn-cherry py-2 text-center text-xs"
                >
                  Buka
                </RouterLink>
                <RouterLink
                  :to="`/rancangan/${r.id}/estimasi`"
                  class="ws-btn-paper py-2 text-center text-xs"
                >
                  Estimasi
                </RouterLink>
                <RouterLink
                  :to="`/rancangan/${r.id}/3d`"
                  class="ws-btn-violet py-2 text-center text-xs"
                >
                  3D
                </RouterLink>
              </div>
              <p v-if="!sub.bisaEksporPdf" class="mt-3.5 border-t border-burgundy/12 pt-2.5 text-xs text-muted">
                Ekspor PDF tersedia pada paket Premium.
                <RouterLink to="/langganan" class="font-semibold text-crimson underline">Upgrade</RouterLink>
              </p>
            </div>
          </article>
        </div>
        <p v-else class="ws-paper-card p-6 text-center text-sm text-muted">Belum ada rancangan.</p>

        <!-- Form Tambah Rancangan -->
        <form
          class="ws-paper-card flex flex-col gap-3 p-4 sm:flex-row"
          @submit.prevent="tambahRancangan"
        >
          <input
            v-model="namaBaru"
            placeholder="Nama rancangan baru (opsional — otomatis bernomor)"
            class="ws-input flex-1"
          />
          <button
            type="submit"
            :disabled="menambah"
            class="ws-btn-cherry px-6 py-2.5 disabled:opacity-60"
          >
            <i class="fa-solid fa-plus mr-2 text-xs"></i>{{ menambah ? 'Menambah…' : 'Rancangan Baru' }}
          </button>
        </form>
      </div>

      <RecommendationPanel v-if="proyek" :project-id="proyek.id" />
    </template>

    <p
      v-if="pesanEkspor"
      class="flex flex-wrap items-center gap-2 rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory"
    >
      <i class="fa-solid fa-circle-info text-ivory/75"></i>
      <span>{{ pesanEkspor }}</span>
      <RouterLink to="/langganan" class="font-semibold text-ivory underline">Lihat paket</RouterLink>
    </p>

    <ConfirmModal
      :tampil="targetHapus"
      judul="Hapus proyek?"
      pesan="Proyek beserta seluruh rancangannya akan dihapus permanen."
      label-konfirmasi="Ya, Hapus"
      @batal="targetHapus = false"
      @konfirmasi="hapusProyek"
    />
  </section>
</template>
