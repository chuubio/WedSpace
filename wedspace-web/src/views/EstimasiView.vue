<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const sub = useSubscriptionStore()
import { API_URL as API, API_BASE } from '../config/api'
import { resolveDecorationImageUrl } from '../utils/mediaUrl'

const memuat = ref(true)
const error = ref('')
const errorStatus = ref(null)
const dataEstimasi = ref(null)
const mengekspor = ref(false)
const pesanEkspor = ref('')
const suksesEkspor = ref('')

async function muatEstimasi() {
  memuat.value = true
  error.value = ''
  errorStatus.value = null
  try {
    const res = await fetch(`${API}/rancangan/${route.params.id}/estimasi`, {
      headers: auth.authHeader(),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      errorStatus.value = res.status
      if (res.status === 404) {
        throw new Error(data.pesan || 'Rancangan tidak ditemukan.')
      } else if (res.status === 403) {
        throw new Error(data.pesan || 'Kamu tidak memiliki akses ke rancangan ini.')
      } else if (res.status === 401) {
        throw new Error('Sesi berakhir, silakan login kembali.')
      } else {
        throw new Error(data.pesan || 'Gagal memuat estimasi biaya.')
      }
    }
    dataEstimasi.value = data.data
  } catch (err) {
    if (errorStatus.value === null && err instanceof TypeError) {
      error.value = 'Tidak dapat terhubung ke server. Periksa koneksi atau pastikan backend berjalan.'
    } else {
      error.value = err.message || 'Terjadi kesalahan saat memuat estimasi biaya.'
    }
  } finally {
    memuat.value = false
  }
}

const rancangan = computed(() => dataEstimasi.value?.rancangan || {})
const proyek = computed(() => dataEstimasi.value?.proyek || {})
const detailBiaya = computed(() => dataEstimasi.value?.detail_biaya || [])
const ringkasan = computed(() => dataEstimasi.value?.ringkasan || {})
const jumlahJenisDekorasi = computed(() => Number(ringkasan.value.jumlah_jenis_dekorasi ?? detailBiaya.value.length))
const totalUnitDekorasi = computed(() => Number(ringkasan.value.total_unit_dekorasi ?? 0))
const totalEstimasi = computed(() => Number(ringkasan.value.total_estimasi ?? dataEstimasi.value?.total_estimasi ?? 0))
const jumlahItemTanpaHarga = computed(() => {
  if (ringkasan.value.jumlah_item_tanpa_harga !== undefined && ringkasan.value.jumlah_item_tanpa_harga !== null) {
    return Number(ringkasan.value.jumlah_item_tanpa_harga)
  }
  return detailBiaya.value.filter((item) => item.harga_belum_ditentukan || Number(item.harga_satuan) === 0).length
})
const anggaran = computed(() => {
  const val = ringkasan.value.anggaran !== undefined ? ringkasan.value.anggaran : dataEstimasi.value?.anggaran
  return val !== null && val !== undefined ? Number(val) : null
})
const sisaAnggaran = computed(() => {
  const val = ringkasan.value.sisa_anggaran !== undefined ? ringkasan.value.sisa_anggaran : dataEstimasi.value?.sisa_anggaran
  return val !== null && val !== undefined ? Number(val) : null
})
const statusAnggaran = computed(() => {
  const s = ringkasan.value.status_anggaran || dataEstimasi.value?.status_anggaran || 'belum_ditentukan'
  if (s === 'sesuai_anggaran') return 'anggaran_tepat'
  if (s === 'belum_ditetapkan') return 'belum_ditentukan'
  return s
})

const persentasePenggunaan = computed(() => {
  if (!anggaran.value || anggaran.value <= 0) return 0
  return Math.min(100, Math.round((totalEstimasi.value / anggaran.value) * 100))
})

const formatIDR = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
})

function rupiah(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-'
  return formatIDR.format(Number(n))
}

function urlGambar(item) {
  const gambar = typeof item === 'string' ? item : item?.gambar
  if (!gambar) return ''
  if (typeof item === 'object' && item) {
    return resolveDecorationImageUrl(item)
  }
  return gambar.startsWith('http') ? gambar : `${API_BASE}${gambar}`
}

function inisial(nama) {
  return (nama || '?').trim().charAt(0).toUpperCase()
}

async function eksporPdf() {
  if (mengekspor.value || !route.params.id) return
  pesanEkspor.value = ''
  suksesEkspor.value = ''
  mengekspor.value = true
  try {
    const res = await fetch(`${API}/rancangan/${route.params.id}/ekspor`, {
      headers: auth.authHeader(),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.pesan || 'Gagal mengekspor PDF estimasi.')
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const tautan = document.createElement('a')
    tautan.href = url
    const namaFile = String(rancangan.value?.nama_rancangan || `rancangan-${route.params.id}`)
      .replace(/[^a-z0-9-_]+/gi, '-')
      .toLowerCase()
    tautan.download = `${namaFile}.pdf`
    document.body.appendChild(tautan)
    tautan.click()
    tautan.remove()
    URL.revokeObjectURL(url)
    suksesEkspor.value = 'PDF estimasi rancangan berhasil diunduh.'
  } catch (err) {
    pesanEkspor.value = err.message || 'Gagal mengekspor PDF estimasi.'
  } finally {
    mengekspor.value = false
  }
}

onMounted(() => {
  muatEstimasi()
  sub.muat().catch(() => {})
})
</script>

<template>
  <section class="mx-auto max-w-5xl space-y-6 pb-10">
    <!-- Top Action Bar on Deep Maroon -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <RouterLink
          v-if="route.params.id"
          :to="`/rancangan/${route.params.id}/editor`"
          class="ws-btn-outline-cream px-4 py-2 text-xs uppercase tracking-[0.08em]"
          title="Kembali ke Workspace Layout 2D"
        >
          <i class="fa-solid fa-arrow-left mr-2 text-[0.68rem]"></i>Kembali ke Workspace 2D
        </RouterLink>
        <RouterLink
          v-if="proyek.id"
          :to="`/proyek/${proyek.id}`"
          class="ws-btn-outline-cream px-3.5 py-2 text-xs"
          title="Lihat Detail Proyek"
        >
          <i class="fa-solid fa-folder-open mr-1.5 text-[0.68rem]"></i>Detail Proyek
        </RouterLink>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="route.params.id && sub.bisaEksporPdf"
          type="button"
          class="ws-btn-cream px-4 py-2 text-xs disabled:opacity-50"
          :disabled="mengekspor || memuat || !!error"
          title="Ekspor ringkasan estimasi ke PDF (Premium)"
          @click="eksporPdf"
        >
          <i :class="['fa-solid mr-1.5 text-crimson', mengekspor ? 'fa-spinner fa-spin' : 'fa-file-pdf']"></i>
          {{ mengekspor ? 'Mengekspor…' : 'Ekspor PDF' }}
        </button>
        <RouterLink
          v-else-if="route.params.id"
          to="/langganan"
          class="ws-btn-outline-cream px-4 py-2 text-xs"
          title="Ekspor PDF hanya tersedia pada paket Premium. Klik untuk melihat paket."
        >
          <i class="fa-solid fa-lock mr-1.5 text-[0.68rem]"></i>Ekspor PDF (Premium)
        </RouterLink>
        <RouterLink
          v-if="route.params.id"
          :to="`/rancangan/${route.params.id}/3d`"
          class="ws-btn-cream px-4 py-2 text-xs"
          title="Buka Visualisasi 3D"
        >
          <i class="fa-solid fa-cube mr-1.5 text-crimson"></i>Visualisasi 3D
        </RouterLink>
      </div>
    </div>

    <div
      v-if="suksesEkspor"
      class="flex items-center justify-between rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory"
    >
      <span><i class="fa-solid fa-circle-check mr-1.5 text-emerald-300"></i>{{ suksesEkspor }}</span>
      <button type="button" class="text-ivory/65 hover:text-ivory" @click="suksesEkspor = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <div
      v-if="pesanEkspor"
      class="flex items-center justify-between rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory"
    >
      <span><i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ pesanEkspor }}</span>
      <button type="button" class="text-ivory/75 hover:text-ivory" @click="pesanEkspor = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <!-- Loading State -->
    <div v-if="memuat" class="ws-paper-card p-12 text-center">
      <i class="fa-solid fa-circle-notch fa-spin text-3xl text-crimson"></i>
      <h2 class="font-heading mt-4 text-xl font-bold text-burgundy">Memuat Estimasi Biaya…</h2>
      <p class="mt-1 text-xs text-muted">Menghitung rincian harga dekorasi dan membandingkan dengan anggaran venue.</p>
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="ws-paper-card p-8 text-center">
      <i
        v-if="errorStatus === 404"
        class="fa-solid fa-compass-drafting text-3xl text-crimson"
      ></i>
      <i
        v-else-if="errorStatus === 403"
        class="fa-solid fa-shield-halved text-3xl text-crimson"
      ></i>
      <i
        v-else-if="errorStatus === 401"
        class="fa-solid fa-right-to-bracket text-3xl text-crimson"
      ></i>
      <i
        v-else
        class="fa-solid fa-circle-exclamation text-3xl text-crimson"
      ></i>

      <h2 class="font-heading mt-4 text-2xl font-bold text-burgundy">
        {{
          errorStatus === 404
            ? 'Rancangan Tidak Ditemukan'
            : errorStatus === 403
            ? 'Kamu Tidak Memiliki Akses ke Rancangan Ini'
            : errorStatus === 401
            ? 'Sesi Berakhir'
            : 'Gagal Memuat Estimasi'
        }}
      </h2>
      <p class="mx-auto mt-2 max-w-md text-xs leading-relaxed text-muted">{{ error }}</p>

      <div class="mt-6 flex flex-wrap items-center justify-center gap-2">
        <RouterLink
          v-if="errorStatus === 404"
          to="/proyek"
          class="ws-btn-cherry px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
        >
          <i class="fa-solid fa-folder-open mr-1.5"></i>Daftar Proyek
        </RouterLink>
        <RouterLink
          v-else-if="errorStatus === 403"
          to="/dashboard"
          class="ws-btn-cherry px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
        >
          <i class="fa-solid fa-house mr-1.5"></i>Dashboard
        </RouterLink>
        <RouterLink
          v-else-if="errorStatus === 401"
          :to="{ path: '/login', query: { dari: route.fullPath } }"
          class="ws-btn-cherry px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
        >
          <i class="fa-solid fa-right-to-bracket mr-1.5"></i>Login Kembali
        </RouterLink>
        <template v-else>
          <button
            type="button"
            class="ws-btn-cherry px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
            @click="muatEstimasi"
          >
            <i class="fa-solid fa-rotate-right mr-1.5"></i>Coba Lagi
          </button>
          <RouterLink
            to="/proyek"
            class="ws-btn-paper px-4 py-2.5 text-xs"
          >
            Daftar Proyek
          </RouterLink>
        </template>
      </div>
    </div>

    <!-- Main Editorial Budget Content -->
    <template v-else>
      <!-- Header on Deep Maroon -->
      <div class="border-b border-ivory/15 pb-5">
        <p class="mr-rule-label text-ivory/65">Estimasi Anggaran Dekorasi</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
          {{ rancangan.nama_rancangan || 'Estimasi Biaya Rancangan' }}
        </h1>
        <p class="mt-1.5 text-sm text-ivory/75">
          Proyek: <strong class="font-semibold text-ivory">{{ proyek.nama_proyek || '-' }}</strong>
          <template v-if="proyek.nama_venue">
            <span class="mx-2 text-ivory/35">|</span>
            {{ proyek.nama_venue }}
            <template v-if="proyek.panjang_venue && proyek.lebar_venue">
              ({{ proyek.panjang_venue }}m × {{ proyek.lebar_venue }}m)
            </template>
          </template>
        </p>
      </div>

      <!-- 1. Ringkasan Anggaran (3 Cream Cards) -->
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <!-- Card 1: Total Estimasi -->
        <div class="ws-paper-card flex flex-col justify-between p-5">
          <div>
            <div class="flex items-center justify-between border-b border-burgundy/12 pb-3">
              <span class="ws-eyebrow !text-muted">Total Estimasi</span>
              <span class="flex h-7 w-7 items-center justify-center rounded-[2px] bg-burgundy text-ivory">
                <i class="fa-solid fa-receipt text-xs"></i>
              </span>
            </div>
            <p class="font-heading mt-3.5 text-2xl font-black tracking-tight text-crimson sm:text-3xl">
              {{ rupiah(totalEstimasi) }}
            </p>
          </div>
          <p class="mt-3 border-t border-burgundy/10 pt-2.5 text-xs text-muted">
            <strong class="text-burgundy">{{ jumlahJenisDekorasi }}</strong> jenis dekorasi ·
            <strong class="text-burgundy">{{ totalUnitDekorasi }}</strong> unit dalam layout.
            <span v-if="jumlahItemTanpaHarga > 0" class="mt-1 block text-[0.7rem] text-crimson">
              <strong>{{ jumlahItemTanpaHarga }}</strong> item belum memiliki harga referensi (belum termasuk dalam total).
              <RouterLink to="/katalog/saya" class="ml-1 font-semibold underline">Atur di Katalog Saya</RouterLink>
            </span>
          </p>
        </div>

        <!-- Card 2: Anggaran Proyek -->
        <div class="ws-paper-card flex flex-col justify-between p-5">
          <div>
            <div class="flex items-center justify-between border-b border-burgundy/12 pb-3">
              <span class="ws-eyebrow !text-muted">Anggaran Proyek</span>
              <span class="flex h-7 w-7 items-center justify-center rounded-[2px] bg-burgundy text-ivory">
                <i class="fa-solid fa-wallet text-xs"></i>
              </span>
            </div>
            <p
              class="font-heading mt-3.5 font-black tracking-tight"
              :class="anggaran ? 'text-2xl text-burgundy sm:text-3xl' : 'text-xl text-muted'"
            >
              {{ anggaran ? rupiah(anggaran) : 'Belum Ditentukan' }}
            </p>
          </div>
          <div class="mt-3 flex items-center justify-between border-t border-burgundy/10 pt-2.5 text-xs text-muted">
            <span>Batas pagu proyek</span>
            <RouterLink
              v-if="proyek.id"
              :to="`/proyek/${proyek.id}/edit`"
              class="font-semibold text-crimson hover:underline"
            >
              Ubah
            </RouterLink>
          </div>
        </div>

        <!-- Card 3: Sisa Anggaran / Status Anggaran -->
        <div class="ws-paper-card flex flex-col justify-between p-5 sm:col-span-2 lg:col-span-1">
          <div>
            <div class="flex items-center justify-between gap-2 border-b border-burgundy/12 pb-3">
              <span class="ws-eyebrow !text-muted">Status &amp; Selisih</span>
              <span
                v-if="statusAnggaran === 'dalam_anggaran'"
                class="inline-flex items-center gap-1 rounded-[2px] bg-[#2F5D46]/12 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-[#2F5D46]"
              >
                <i class="fa-solid fa-circle-check"></i>
                <span>Dalam Anggaran</span>
              </span>
              <span
                v-else-if="statusAnggaran === 'anggaran_tepat'"
                class="inline-flex items-center gap-1 rounded-[2px] bg-champagne px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-burgundy"
              >
                <i class="fa-solid fa-check-double"></i>
                <span>Tepat Anggaran</span>
              </span>
              <span
                v-else-if="statusAnggaran === 'melebihi_anggaran'"
                class="inline-flex items-center gap-1 rounded-[2px] bg-crimson px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-ivory"
              >
                <i class="fa-solid fa-triangle-exclamation"></i>
                <span>Melebihi</span>
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1 rounded-[2px] bg-champagne/60 px-2 py-0.5 text-[0.65rem] font-medium uppercase tracking-wider text-muted"
              >
                <i class="fa-solid fa-circle-info"></i>
                <span>Belum Diatur</span>
              </span>
            </div>

            <p
              v-if="anggaran !== null"
              class="font-heading mt-3.5 text-2xl font-black tracking-tight sm:text-3xl"
              :class="sisaAnggaran >= 0 ? 'text-[#2F5D46]' : 'text-crimson'"
            >
              <template v-if="sisaAnggaran > 0">+{{ rupiah(sisaAnggaran) }}</template>
              <template v-else-if="sisaAnggaran === 0">Rp0</template>
              <template v-else>-{{ rupiah(Math.abs(sisaAnggaran)) }}</template>
            </p>
            <p v-else class="font-heading mt-3.5 text-base font-bold text-muted">
              Anggaran proyek belum diisi.
            </p>
          </div>

          <div class="mt-3 border-t border-burgundy/10 pt-2.5 text-xs">
            <template v-if="statusAnggaran === 'melebihi_anggaran'">
              <span class="font-semibold text-crimson">
                Estimasi melebihi anggaran sebesar {{ rupiah(Math.abs(sisaAnggaran)) }}.
              </span>
            </template>
            <template v-else-if="statusAnggaran === 'dalam_anggaran'">
              <span class="text-ink/80">
                Masih dalam anggaran — sisa {{ rupiah(sisaAnggaran) }} ({{ 100 - persentasePenggunaan }}%).
              </span>
            </template>
            <template v-else-if="statusAnggaran === 'anggaran_tepat'">
              <span class="font-medium text-burgundy">
                Anggaran tepat terpakai (100% dari anggaran proyek).
              </span>
            </template>
            <template v-else>
              <span class="text-muted">
                Isi anggaran pada detail proyek untuk memantau batas biaya.
              </span>
            </template>
          </div>
        </div>
      </div>

      <!-- Budget Usage Progress Bar -->
      <div v-if="anggaran && anggaran > 0" class="ws-paper-card p-4 text-xs">
        <div class="mb-2 flex items-center justify-between font-semibold text-burgundy">
          <span>Tingkat Penyerapan Anggaran Dekorasi</span>
          <span :class="totalEstimasi > anggaran ? 'font-bold text-crimson' : 'text-burgundy'">
            {{ Math.round((totalEstimasi / anggaran) * 100) }}% Terpakai
          </span>
        </div>
        <div class="h-2 w-full overflow-hidden rounded-[2px] bg-champagne">
          <div
            class="h-full transition-all duration-500"
            :class="totalEstimasi > anggaran ? 'bg-crimson' : 'bg-burgundy'"
            :style="{ width: `${persentasePenggunaan}%` }"
          ></div>
        </div>
      </div>

      <!-- 2. Rincian Item Dekorasi -->
      <div class="ws-paper-card overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-burgundy/15 bg-burgundy-deep px-6 py-4 text-ivory">
          <div class="flex items-center gap-2.5">
            <i class="fa-solid fa-list-check text-xs text-ivory/75"></i>
            <h2 class="font-heading text-lg font-bold text-ivory">Rincian Item Dekorasi</h2>
          </div>
          <span class="text-xs font-medium text-ivory/70">
            Total: {{ detailBiaya.length }} item
          </span>
        </div>

        <!-- Empty State -->
        <div v-if="detailBiaya.length === 0" class="p-10 text-center">
          <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-[3px] bg-champagne">
            <i class="fa-solid fa-box-open text-lg text-crimson"></i>
          </div>
          <h3 class="font-heading mt-4 text-xl font-bold text-burgundy">Belum Ada Dekorasi</h3>
          <p class="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-muted">
            Rancangan ini belum memiliki item dekorasi di dalam layout. Masukkan dekorasi pada Workspace 2D untuk mengkalkulasi estimasi biaya.
          </p>
          <RouterLink
            :to="`/rancangan/${route.params.id}/editor`"
            class="ws-btn-cherry mt-5 inline-flex px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
          >
            <i class="fa-solid fa-vector-square mr-1.5"></i>Buka Editor Layout 2D
          </RouterLink>
        </div>

        <!-- Table & Mobile Cards -->
        <div v-else>
          <!-- Desktop Table View -->
          <div class="hidden overflow-x-auto md:block">
            <table class="w-full text-left text-xs">
              <thead class="border-b border-burgundy/15 bg-champagne/80 text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-burgundy">
                <tr>
                  <th scope="col" class="w-12 px-4 py-3 text-center">No.</th>
                  <th scope="col" class="px-4 py-3">Dekorasi</th>
                  <th scope="col" class="px-4 py-3">Kategori</th>
                  <th scope="col" class="px-4 py-3 text-right">Harga Satuan (Snapshot)</th>
                  <th scope="col" class="w-20 px-4 py-3 text-center">Jumlah</th>
                  <th scope="col" class="px-4 py-3 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-burgundy/10 font-medium">
                <tr
                  v-for="(item, idx) in detailBiaya"
                  :key="item.design_item_id || idx"
                  class="transition-colors hover:bg-champagne/40"
                >
                  <td class="px-4 py-3 text-center font-semibold text-muted">{{ idx + 1 }}</td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-3">
                      <div class="h-10 w-10 flex-shrink-0 overflow-hidden rounded-[2px] bg-champagne">
                        <img
                          v-if="urlGambar(item)"
                          :src="urlGambar(item)"
                          :alt="item.nama_dekorasi"
                          class="h-full w-full object-cover"
                        />
                        <div v-else class="flex h-full w-full items-center justify-center font-heading text-sm font-bold text-burgundy">
                          {{ inisial(item.nama_dekorasi) }}
                        </div>
                      </div>
                      <div class="min-w-0">
                        <span class="font-heading block text-sm font-bold text-burgundy">
                          {{ item.nama_dekorasi }}
                        </span>
                        <span v-if="item.kontributor" class="text-[0.6875rem] text-muted">
                          Kontributor: {{ item.kontributor }}
                          <span v-if="item.is_active === false" class="ml-1 font-semibold text-crimson">(Nonaktif)</span>
                        </span>
                      </div>
                    </div>
                  </td>
                  <td class="px-4 py-3">
                    <span class="rounded-[2px] bg-champagne px-2 py-0.5 text-[0.68rem] font-medium uppercase tracking-wider text-burgundy">
                      {{ item.kategori }}
                    </span>
                  </td>
                  <td class="px-4 py-3 text-right font-semibold text-ink">
                    <span v-if="item.harga_belum_ditentukan || Number(item.harga_satuan) === 0" class="inline-flex flex-col items-end gap-0.5">
                      <span class="rounded-[2px] bg-champagne px-2 py-0.5 text-[0.65rem] font-semibold text-burgundy">Belum ditetapkan</span>
                      <RouterLink to="/katalog/saya" class="text-[0.625rem] font-medium text-crimson hover:underline">Atur di Katalog Saya</RouterLink>
                    </span>
                    <template v-else>{{ rupiah(item.harga_satuan) }}</template>
                  </td>
                  <td class="px-4 py-3 text-center">
                    <span class="rounded-[2px] bg-champagne/60 px-2.5 py-0.5 font-bold text-burgundy">
                      {{ item.jumlah }}
                    </span>
                  </td>
                  <td class="px-4 py-3 text-right text-sm font-bold text-crimson">
                    <span v-if="item.harga_belum_ditentukan || Number(item.harga_satuan) === 0" class="text-xs font-semibold text-muted">Belum ditetapkan</span>
                    <template v-else>{{ rupiah(item.subtotal) }}</template>
                  </td>
                </tr>
              </tbody>
              <tfoot class="border-t border-burgundy/20 bg-champagne/75 font-bold">
                <tr>
                  <td colspan="5" class="px-4 py-3.5 text-right text-xs uppercase tracking-[0.12em] text-burgundy">
                    Total Seluruh Biaya Dekorasi
                  </td>
                  <td class="px-4 py-3.5 text-right font-heading text-lg font-black text-crimson">
                    {{ rupiah(totalEstimasi) }}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <!-- Mobile Card View -->
          <div class="divide-y divide-burgundy/12 md:hidden">
            <div
              v-for="(item, idx) in detailBiaya"
              :key="item.design_item_id || idx"
              class="space-y-2.5 p-4"
            >
              <div class="flex items-center gap-3">
                <div class="h-11 w-11 flex-shrink-0 overflow-hidden rounded-[2px] bg-champagne">
                  <img
                    v-if="urlGambar(item)"
                    :src="urlGambar(item)"
                    :alt="item.nama_dekorasi"
                    class="h-full w-full object-cover"
                  />
                  <div v-else class="flex h-full w-full items-center justify-center font-heading text-base font-bold text-burgundy">
                    {{ inisial(item.nama_dekorasi) }}
                  </div>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="rounded-[2px] bg-champagne px-1.5 py-0.5 text-[0.625rem] font-medium uppercase text-burgundy">
                      {{ item.kategori }}
                    </span>
                    <span v-if="item.kontributor" class="truncate text-[0.65rem] text-muted">
                      · {{ item.kontributor }}
                    </span>
                  </div>
                  <h4 class="font-heading mt-0.5 truncate text-sm font-bold text-burgundy">
                    {{ item.nama_dekorasi }}
                  </h4>
                </div>
              </div>

              <div class="grid grid-cols-3 gap-2 border-t border-burgundy/10 pt-2 text-xs">
                <div>
                  <span class="block text-[0.65rem] text-muted">Harga Satuan</span>
                  <span class="font-semibold text-ink">
                    <span v-if="item.harga_belum_ditentukan || Number(item.harga_satuan) === 0" class="inline-flex flex-col items-start gap-0.5">
                      <span>Belum ditetapkan</span>
                      <RouterLink to="/katalog/saya" class="text-[0.625rem] font-medium text-crimson hover:underline">Atur di Katalog Saya</RouterLink>
                    </span>
                    <template v-else>{{ rupiah(item.harga_satuan) }}</template>
                  </span>
                </div>
                <div class="text-center">
                  <span class="block text-[0.65rem] text-muted">Jumlah</span>
                  <span class="font-bold text-burgundy">× {{ item.jumlah }}</span>
                </div>
                <div class="text-right">
                  <span class="block text-[0.65rem] text-muted">Subtotal</span>
                  <span v-if="item.harga_belum_ditentukan || Number(item.harga_satuan) === 0" class="text-xs font-semibold text-muted">Belum ditetapkan</span>
                  <span v-else class="font-bold text-crimson">{{ rupiah(item.subtotal) }}</span>
                </div>
              </div>
            </div>

            <div class="flex items-center justify-between bg-champagne/75 p-4 font-bold">
              <span class="text-xs uppercase tracking-[0.12em] text-burgundy">Total Estimasi</span>
              <span class="font-heading text-xl font-black text-crimson">{{ rupiah(totalEstimasi) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. Final Summary Box & Disclaimer -->
      <div class="ws-surface-maroon space-y-1.5 p-5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-ivory/15 pb-2">
          <span class="font-semibold uppercase tracking-[0.12em] text-ivory">Catatan Referensi Anggaran</span>
          <span class="text-ivory/60">ID Rancangan: #{{ rancangan.id }}</span>
        </div>
        <p class="leading-relaxed text-ivory/75">
          Angka yang tertera adalah estimasi biaya dekorasi berbasis snapshot harga saat item dimasukkan ke dalam rancangan. Harga ini berfungsi sebagai acuan perancangan tata ruang dan bukan merupakan faktur tagihan resmi atau kontrak vendor.
        </p>
      </div>
    </template>
  </section>
</template>
