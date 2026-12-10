<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import DecorationCard from '../components/DecorationCard.vue'
import DecorationDetailModal from '../components/DecorationDetailModal.vue'

const auth = useAuthStore()
import { API_URL as API } from '../config/api'

const daftar = ref([])
const sibuk = ref(false)
const error = ref('')
const terpilihDetail = ref(null)
const infoVenueTerbuka = ref(false)

// Filter & Pencarian
const cari = ref('')
const filterKategori = ref('')
const filterSumber = ref('') // '' (Semua) | 'platform' | 'komunitas'

let debouncePewaktu = null

const kategoriList = computed(() => {
  return [...new Set(daftar.value.map((d) => d.kategori).filter(Boolean))].sort()
})

const totalSemua = computed(() => daftar.value.length)
const totalPlatform = computed(() => daftar.value.filter((d) => !d.created_by_user_id).length)
const totalKomunitas = computed(() => daftar.value.filter((d) => !!d.created_by_user_id).length)

const tampil = computed(() => {
  const k = cari.value.trim().toLowerCase()
  return daftar.value.filter((d) => {
    const cocokCari = !k || (d.nama_dekorasi || '').toLowerCase().includes(k)
    const cocokKat = !filterKategori.value || d.kategori === filterKategori.value

    let cocokSumber = true
    if (filterSumber.value === 'platform') {
      cocokSumber = !d.created_by_user_id
    } else if (filterSumber.value === 'komunitas') {
      cocokSumber = !!d.created_by_user_id
    }

    return cocokCari && cocokKat && cocokSumber
  })
})

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    params.set('scope', 'community')
    if (cari.value) params.set('q', cari.value.trim())
    if (filterKategori.value) params.set('kategori', filterKategori.value)

    const res = await fetch(`${API}/dekorasi?${params}`, {
      headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal memuat katalog komunitas.')
    }
    daftar.value = data.data || []
  } catch (err) {
    error.value = err.message || 'Terjadi kesalahan saat memuat katalog komunitas.'
  } finally {
    sibuk.value = false
  }
}

watch(cari, () => {
  clearTimeout(debouncePewaktu)
  debouncePewaktu = setTimeout(muat, 300)
})

watch(filterKategori, () => {
  muat()
})

onMounted(muat)
</script>

<template>
  <section class="space-y-6">
    <!-- Editorial Header on Deep Maroon -->
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <p class="mr-rule-label text-ivory/65">Katalog Publik &amp; Komunitas</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Katalog Komunitas</h1>
        <p class="mt-1.5 max-w-2xl text-sm leading-relaxed text-ivory/75">
          Jelajahi dekorasi yang dibagikan oleh para Wedding Organizer dan koleksi bawaan WedSpace sebagai referensi perancangan tata ruang venue.
        </p>
      </div>

      <RouterLink
        to="/katalog/saya"
        class="ws-btn-cream px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
      >
        <i class="fa-solid fa-box-open mr-2 text-crimson"></i>Kelola Dekorasi Saya
      </RouterLink>
    </div>

    <!-- Tab Switcher Bar on Deep Maroon -->
    <div class="flex flex-wrap items-center gap-2">
      <RouterLink
        to="/katalog/saya"
        class="rounded-[3px] bg-burgundy-deep px-4 py-2 text-xs font-medium uppercase tracking-[0.08em] text-ivory/80 transition-colors hover:bg-burgundy-soft hover:text-ivory"
      >
        <i class="fa-solid fa-box-open mr-1.5"></i>Katalog Saya
      </RouterLink>
      <RouterLink
        to="/katalog/komunitas"
        class="rounded-[3px] bg-ivory px-4 py-2 text-xs font-bold uppercase tracking-[0.08em] text-burgundy"
      >
        <i class="fa-solid fa-users-viewfinder mr-1.5 text-crimson"></i>Katalog Komunitas &amp; Platform ({{ totalSemua }})
      </RouterLink>
    </div>

    <!-- Collapsible Informative Non-Marketplace Disclosure (tertutup default) -->
    <div class="ws-surface-maroon overflow-hidden">
      <button
        type="button"
        class="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs text-ivory/80 transition-colors hover:bg-burgundy-soft/30 hover:text-ivory focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ivory"
        :aria-expanded="infoVenueTerbuka ? 'true' : 'false'"
        aria-controls="info-perancangan-venue-panel"
        @click="infoVenueTerbuka = !infoVenueTerbuka"
      >
        <span class="flex items-center gap-2.5">
          <i class="fa-solid fa-circle-info text-xs text-ivory/70" aria-hidden="true"></i>
          <span class="font-medium text-ivory/90">Informasi Perancangan Venue</span>
        </span>
        <i
          :class="[
            'fa-solid fa-chevron-down text-[0.68rem] text-ivory/65 transition-transform duration-200',
            infoVenueTerbuka ? 'rotate-180' : '',
          ]"
          aria-hidden="true"
        ></i>
      </button>
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0 -translate-y-1"
        enter-to-class="opacity-100 translate-y-0"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="opacity-100 translate-y-0"
        leave-to-class="opacity-0 -translate-y-1"
      >
        <div
          v-if="infoVenueTerbuka"
          id="info-perancangan-venue-panel"
          class="border-t border-ivory/12 px-4 py-3 text-xs leading-relaxed text-ivory/80"
        >
          <strong class="font-semibold text-ivory">Informasi Perancangan Venue:</strong>
          Harga yang tercantum merupakan <em>harga referensi estimasi</em> dari penyedia/kontributor untuk keperluan kalkulasi anggaran rancangan venue.
          WedSpace adalah aplikasi perancangan tata letak venue pernikahan, bukan platform e-commerce marketplace jual-beli.
        </div>
      </Transition>
    </div>

    <!-- Error Alert -->
    <div
      v-if="error"
      class="flex items-center justify-between rounded-[3px] bg-crimson/90 px-5 py-3 text-sm font-medium text-ivory"
    >
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-circle-exclamation"></i>
        <span>{{ error }}</span>
      </div>
      <button type="button" class="text-ivory/70 hover:text-ivory" @click="error = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <!-- Stats Summary -->
    <div class="grid grid-cols-3 gap-4">
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ totalSemua }}</p>
        <p class="ws-eyebrow mt-1">Total Publik</p>
      </div>

      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-crimson">{{ totalPlatform }}</p>
        <p class="ws-eyebrow mt-1 !text-crimson">
          <i class="fa-solid fa-certificate mr-1 text-[0.65rem]"></i>Aset WedSpace
        </p>
      </div>

      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ totalKomunitas }}</p>
        <p class="ws-eyebrow mt-1 !text-burgundy/80">
          <i class="fa-solid fa-user-pen mr-1 text-[0.65rem] text-crimson"></i>Dari Komunitas
        </p>
      </div>
    </div>

    <!-- Search & Filter Bar -->
    <div class="ws-paper-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div class="relative flex-1">
        <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-muted"></i>
        <input
          v-model="cari"
          type="search"
          placeholder="Cari nama dekorasi komunitas…"
          class="ws-input pl-10"
        />
      </div>

      <select v-model="filterSumber" class="ws-input text-xs font-medium sm:w-52">
        <option value="">Semua Sumber Aset</option>
        <option value="platform">Bawaan WedSpace</option>
        <option value="komunitas">Kontributor Komunitas</option>
      </select>

      <select v-model="filterKategori" class="ws-input text-xs font-medium sm:w-56">
        <option value="">Semua Kategori</option>
        <option v-for="kat in kategoriList" :key="kat" :value="kat">{{ kat }}</option>
      </select>
    </div>

    <!-- Loading State -->
    <div v-if="sibuk && !daftar.length" class="ws-paper-card p-12 text-center text-muted">
      <i class="fa-solid fa-circle-notch fa-spin text-2xl text-crimson"></i>
      <p class="mt-3 text-sm font-medium text-burgundy">Memuat Katalog Komunitas…</p>
    </div>

    <!-- Community Cards Grid -->
    <div v-else-if="tampil.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <DecorationCard
        v-for="d in tampil"
        :key="d.id"
        :dekorasi="d"
        mode="komunitas"
        @detail="terpilihDetail = $event"
      />
    </div>

    <!-- Empty State -->
    <div v-else class="ws-paper-card p-12 text-center">
      <h3 class="font-heading text-2xl font-bold text-burgundy">
        Tidak Ada Dekorasi Ditemukan
      </h3>
      <p class="mx-auto mt-2 max-w-md text-sm text-muted">
        Tidak ada dekorasi komunitas yang cocok dengan kata kunci pencarian atau filter yang dipilih.
      </p>
      <button
        type="button"
        class="ws-btn-paper mt-5 px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
        @click="cari = ''; filterKategori = ''; filterSumber = ''"
      >
        Reset Filter Pencarian
      </button>
    </div>

    <!-- Detail Modal -->
    <DecorationDetailModal
      :tampil="!!terpilihDetail"
      :dekorasi="terpilihDetail"
      @tutup="terpilihDetail = null"
    />
  </section>
</template>
