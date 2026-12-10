<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useAuthStore } from '../../stores/auth'
import {
  hasGlbModel,
  isFlatFloorDecoration,
  renderAsset2DFrontThumbnail,
  loadAsset2DFrontThumbnail,
  renderAsset2DTopDownThumbnail,
  loadAsset2DTopDownThumbnail,
} from '../../utils/workspace3d/AssetThumbnail'

defineProps({
  terbuka: { type: Boolean, default: false },
})

const emit = defineEmits(['tambah-item', 'tutup'])

const auth = useAuthStore()
import { API_URL as API } from '../../config/api'
import { resolveDecorationImageUrl } from '../../utils/mediaUrl'

const selectedCategory = ref(null) // null = daftar folder | '__saya__' | '<NamaKategori>'
const cari = ref('')
const daftarSaya = ref([])
const daftarKomunitas = ref([])
const sibuk = ref(false)
const error = ref('')
const gagalMuatGambar = ref({})

// State Modal Unggah Aset 2D (PNG / JPG / WebP)
const modalUnggah = ref(false)
const unggahSibuk = ref(false)
const unggahError = ref('')
const unggahNama = ref('')
const unggahKategori = ref('Aksesoris')
const unggahPanjang = ref(150)
const unggahLebar = ref(150)
const unggahHarga = ref(0)
const unggahLangsungMasuk = ref(true)
const unggahFileGambar = ref(null)
const unggahPreviewUrl = ref('')
const isDraggingGambar = ref(false)
const isDraggingCard = ref(false)
const inputGambarRef = ref(null)

const kategoriOpsi = [
  'Pelaminan',
  'Backdrop',
  'Kursi',
  'Meja',
  'Bunga',
  'Lighting',
  'Photobooth',
  'Welcome Sign',
  'Meja Buffet',
  'Karpet',
  'Aksesoris',
]

function bersihkanPreviewUrl() {
  if (unggahPreviewUrl.value) {
    URL.revokeObjectURL(unggahPreviewUrl.value)
    unggahPreviewUrl.value = ''
  }
}

function bukaModalUnggah(initialFile = null) {
  bersihkanPreviewUrl()
  unggahError.value = ''
  unggahNama.value = ''
  unggahKategori.value = selectedCategory.value && selectedCategory.value !== '__saya__'
    ? selectedCategory.value
    : 'Aksesoris'
  unggahPanjang.value = 150
  unggahLebar.value = 150
  unggahHarga.value = 0
  unggahLangsungMasuk.value = true
  unggahFileGambar.value = null
  isDraggingGambar.value = false
  modalUnggah.value = true
  if (initialFile) {
    terimaFileGambar2D(initialFile)
  }
}

function tutupModalUnggah() {
  if (unggahSibuk.value) return
  modalUnggah.value = false
  bersihkanPreviewUrl()
}

function formatUkuranFile(bytes) {
  if (!bytes) return '0 B'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function terimaFileGambar2D(f) {
  unggahError.value = ''
  if (!f) return false
  const ext = (f.name.split('.').pop() || '').toLowerCase()
  const tipeValid = /^image\/(png|jpe?g|webp)$/i.test(f.type) || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)
  if (!tipeValid) {
    unggahError.value = 'Format tidak didukung. Gunakan gambar PNG, JPG, atau WebP.'
    return false
  }
  bersihkanPreviewUrl()
  unggahFileGambar.value = f
  unggahPreviewUrl.value = URL.createObjectURL(f)
  if (!unggahNama.value.trim()) {
    unggahNama.value = f.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim()
  }
  return true
}

function onPilihFileGambar2D(e) {
  const f = e.target.files?.[0]
  if (!f) return
  if (!terimaFileGambar2D(f)) {
    e.target.value = ''
  }
}

function onDropGambar2D(e) {
  isDraggingGambar.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) terimaFileGambar2D(f)
}

function onDropQuickCard(e) {
  isDraggingCard.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) bukaModalUnggah(f)
}

async function kirimUnggahAset2D() {
  if (!unggahFileGambar.value) {
    unggahError.value = 'Pilih file gambar 2D (PNG, JPG, atau WebP) terlebih dahulu.'
    return
  }
  if (!unggahNama.value.trim()) {
    unggahError.value = 'Nama aset wajib diisi.'
    return
  }
  unggahSibuk.value = true
  unggahError.value = ''
  try {
    const fd = new FormData()
    fd.append('nama_dekorasi', unggahNama.value.trim())
    fd.append('kategori', unggahKategori.value)
    fd.append('harga', String(Math.max(0, Math.round(Number(unggahHarga.value) || 0))))
    fd.append('panjang', String(Math.max(10, Number(unggahPanjang.value) || 150)))
    fd.append('lebar', String(Math.max(10, Number(unggahLebar.value) || 150)))
    fd.append('tinggi', '100')
    fd.append('visibility', 'private')
    fd.append('model_3d_source', 'placeholder')
    fd.append('gambar', unggahFileGambar.value)

    const res = await fetch(`${API}/dekorasi`, {
      method: 'POST',
      headers: auth.authHeader(),
      body: fd,
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal mengunggah aset 2D.')

    const created = body.data
    await muatSemua()
    selectedCategory.value = '__saya__'
    modalUnggah.value = false
    bersihkanPreviewUrl()
    if (unggahLangsungMasuk.value && created) {
      emit('tambah-item', created)
    }
  } catch (err) {
    unggahError.value = err.message || 'Terjadi kesalahan saat mengunggah aset 2D.'
  } finally {
    unggahSibuk.value = false
  }
}

async function muatKatalogSaya() {
  const res = await fetch(`${API}/dekorasi?scope=mine`, { headers: auth.authHeader() })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.pesan || 'Gagal memuat Katalog Saya.')
  daftarSaya.value = (data.data || []).filter((d) => d.is_active)
}

async function muatKatalogKomunitas() {
  const res = await fetch(`${API}/dekorasi?scope=community`, { headers: auth.authHeader() })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.pesan || 'Gagal memuat Katalog Komunitas.')
  daftarKomunitas.value = (data.data || []).filter((d) => d.is_active)
}

async function muatSemua() {
  sibuk.value = true
  error.value = ''
  try {
    await Promise.all([muatKatalogSaya(), muatKatalogKomunitas()])
  } catch (err) {
    error.value = err instanceof TypeError
      ? 'Tidak dapat terhubung ke server untuk memuat katalog.'
      : err.message || 'Gagal memuat katalog dekorasi.'
  } finally {
    sibuk.value = false
  }
}

const daftarKategori = computed(() => {
  const map = new Map()
  for (const d of daftarKomunitas.value) {
    const raw = String(d.kategori || 'Lainnya').trim() || 'Lainnya'
    if (!map.has(raw)) map.set(raw, [])
    map.get(raw).push(d)
  }
  const prioritas = ['Pelaminan', 'Backdrop', 'Kursi', 'Meja', 'Bunga', 'Lighting', 'Photobooth', 'Welcome Sign', 'Meja Buffet', 'Karpet', 'Aksesoris']
  return Array.from(map.entries())
    .sort((a, b) => {
      const ia = prioritas.findIndex((p) => p.toLowerCase() === a[0].toLowerCase())
      const ib = prioritas.findIndex((p) => p.toLowerCase() === b[0].toLowerCase())
      if (ia !== -1 && ib !== -1) return ia - ib
      if (ia !== -1) return -1
      if (ib !== -1) return 1
      return a[0].localeCompare(b[0])
    })
    .map(([nama, items]) => ({ nama, count: items.length }))
})

const daftarFilter = computed(() => {
  const q = cari.value.trim().toLowerCase()
  let src = []
  if (selectedCategory.value === '__saya__') {
    src = daftarSaya.value
  } else if (selectedCategory.value) {
    src = daftarKomunitas.value.filter(
      (d) => (String(d.kategori || 'Lainnya').trim() || 'Lainnya') === selectedCategory.value
    )
  } else {
    src = [...daftarSaya.value, ...daftarKomunitas.value]
  }
  if (!q) return src
  return src.filter(
    (d) =>
      (d.nama_dekorasi || '').toLowerCase().includes(q) ||
      (d.kategori || '').toLowerCase().includes(q)
  )
})

const tampilkanGridAset = computed(() => Boolean(selectedCategory.value) || Boolean(cari.value.trim()))
const front2DThumbs = ref({})

function muatFront2DUntukDaftar(list) {
  for (const d of list || []) {
    if (!d?.id || front2DThumbs.value[d.id] || !hasGlbModel(d)) continue
    const loader = isFlatFloorDecoration(d) ? loadAsset2DTopDownThumbnail : loadAsset2DFrontThumbnail
    loader(d, auth.token).then((url) => {
      if (url) {
        front2DThumbs.value = { ...front2DThumbs.value, [d.id]: url }
      }
    })
  }
}

watch(
  [tampilkanGridAset, daftarFilter],
  ([show, list]) => {
    if (show && list.length) {
      muatFront2DUntukDaftar(list)
    }
  },
  { immediate: true }
)

function resolveThumbnail(d) {
  if (!d) return { src: '', isPhoto: false }
  // 1. Jika aset khusus unggahan 2D (punya gambar dan bukan model GLB), tampilkan gambar aslinya
  if (d.gambar && !hasGlbModel(d) && !gagalMuatGambar.value[`img_${d.id}`]) {
    const url = resolveDecorationImageUrl(d)
    return { src: url, isPhoto: false }
  }
  // 2. Render tampak atas untuk aset lantai datar (karpet/runner) & tampak depan ortografis untuk aset tegak di katalog 2D
  if (front2DThumbs.value[d.id]) {
    return { src: front2DThumbs.value[d.id], isPhoto: false }
  }
  const preview = isFlatFloorDecoration(d)
    ? renderAsset2DTopDownThumbnail(d)
    : renderAsset2DFrontThumbnail(d)
  if (preview) return { src: preview, isPhoto: false }
  return { src: '', isPhoto: false }
}

function onThumbError(d) {
  if (d?.gambar && !gagalMuatGambar.value[`img_${d.id}`]) {
    gagalMuatGambar.value = { ...gagalMuatGambar.value, [`img_${d.id}`]: true }
  }
}

function onDragStart(e, d) {
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData('application/json', JSON.stringify(d))
}

function tambahKeCanvas(d) {
  emit('tambah-item', d)
}

defineExpose({ muatSemua })

onMounted(muatSemua)
onUnmounted(bersihkanPreviewUrl)
</script>

<template>
  <aside class="flex h-full flex-col overflow-hidden rounded-[4px] bg-ivory/95 shadow-[0_8px_24px_rgba(44,2,6,0.14)] backdrop-blur-md">
    <!-- Header Panel Kiri (identik dengan Workspace 3D) -->
    <div class="flex items-center justify-between border-b border-slate-200/80 px-3.5 py-2.5">
      <div class="flex items-center gap-2 min-w-0">
        <i class="fa-solid fa-folder-open text-xs text-[#7E131D]"></i>
        <span class="truncate text-sm font-semibold text-slate-900">Aset</span>
      </div>
      <button
        type="button"
        class="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-white hover:text-[#7E131D] transition"
        title="Tutup Panel Kiri"
        aria-label="Tutup Panel Kiri"
        @click="$emit('tutup')"
      >
        <i class="fa-solid fa-chevron-left text-xs"></i>
      </button>
    </div>

    <!-- Tombol Kartu Unggah Aset 2D (klik atau drag-and-drop gambar langsung ke sini) -->
    <div class="p-2.5 pb-1.5">
      <button
        type="button"
        class="group flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left shadow-2xs transition"
        :class="
          isDraggingCard
            ? 'border-[#7E131D] border-dashed bg-red-50/70 scale-[1.01]'
            : 'border-slate-200/90 bg-white hover:border-[#7E131D] hover:bg-red-50/40'
        "
        @click="bukaModalUnggah()"
        @dragenter.prevent="isDraggingCard = true"
        @dragover.prevent="isDraggingCard = true"
        @dragleave.prevent="isDraggingCard = false"
        @drop.prevent="onDropQuickCard"
      >
        <span class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-[#7E131D] text-white shadow-xs group-hover:bg-[#9A1825] transition">
          <i class="fa-solid fa-arrow-up-from-bracket text-xs"></i>
        </span>
        <div class="min-w-0 leading-tight">
          <p class="text-xs font-semibold text-slate-900">
            {{ isDraggingCard ? 'Lepaskan Gambar 2D di Sini' : 'Unggah Aset 2D' }}
          </p>
          <p class="mt-0.5 truncate text-[0.625rem] text-slate-500">Klik atau tarik PNG · JPG · WebP</p>
        </div>
      </button>
    </div>

    <!-- Pencarian + Breadcrumb Kategori -->
    <div class="px-2.5 pb-2 space-y-1.5 border-b border-slate-100">
      <div v-if="selectedCategory" class="flex items-center justify-between gap-1.5">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-white hover:text-[#7E131D] transition"
          @click="selectedCategory = null; cari = ''"
        >
          <i class="fa-solid fa-chevron-left text-[0.625rem]"></i>
          <span class="truncate">{{ selectedCategory === '__saya__' ? 'Aset Saya' : selectedCategory.toUpperCase() }}</span>
        </button>
        <span class="rounded-full bg-slate-200/70 px-2 py-0.5 text-[0.625rem] font-semibold text-slate-600">
          {{ daftarFilter.length }}
        </span>
      </div>

      <input
        v-model="cari"
        type="search"
        :placeholder="selectedCategory ? 'Cari di kategori ini…' : 'Cari semua aset…'"
        class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-[#7E131D] focus:outline-none"
      />
    </div>

    <!-- Loading / Error -->
    <div v-if="sibuk && !daftarSaya.length && !daftarKomunitas.length" class="flex-1 py-10 text-center text-xs text-slate-400">
      <i class="fa-solid fa-circle-notch fa-spin text-base text-[#7E131D]"></i>
      <p class="mt-2">Memuat katalog…</p>
    </div>
    <div v-else-if="error && !daftarSaya.length && !daftarKomunitas.length" class="flex-1 py-8 px-3 text-center text-xs">
      <i class="fa-solid fa-circle-exclamation text-xl text-[#7E131D] mb-2"></i>
      <p class="font-semibold text-slate-800">Gagal Memuat Aset</p>
      <p class="mt-1 text-slate-500">{{ error }}</p>
      <button type="button" class="mt-3 rounded-lg bg-[#7E131D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#9A1825]" @click="muatSemua">
        Coba Lagi
      </button>
    </div>

    <!-- Tampilan 1: Daftar Folder Kategori (identik dengan Workspace 3D) -->
    <div v-else-if="!tampilkanGridAset" class="flex-1 overflow-y-auto p-2.5 space-y-2">
      <!-- Folder Aset Saya -->
      <button
        type="button"
        class="group flex w-full items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#7E131D] hover:bg-red-50/40 transition"
        @click="selectedCategory = '__saya__'"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#7E131D]">
            <i class="fa-solid fa-user text-xs"></i>
          </span>
          <span class="truncate text-xs font-semibold text-slate-800">Aset Saya</span>
        </div>
        <div class="flex items-center gap-1.5 flex-shrink-0">
          <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[0.625rem] font-semibold text-slate-500">
            {{ daftarSaya.length }}
          </span>
          <i class="fa-solid fa-chevron-right text-[0.625rem] text-slate-400 group-hover:text-[#7E131D] transition"></i>
        </div>
      </button>

      <!-- Folder Per Kategori Dekorasi -->
      <button
        v-for="kat in daftarKategori"
        :key="kat.nama"
        type="button"
        class="group flex w-full items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#7E131D] hover:bg-red-50/40 transition"
        @click="selectedCategory = kat.nama"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 group-hover:bg-red-50 group-hover:text-[#7E131D] transition">
            <i class="fa-solid fa-folder text-xs"></i>
          </span>
          <span class="truncate text-xs font-bold uppercase tracking-wide text-slate-800">{{ kat.nama }}</span>
        </div>
        <div class="flex items-center gap-1.5 flex-shrink-0">
          <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[0.625rem] font-semibold text-slate-500">
            {{ kat.count }}
          </span>
          <i class="fa-solid fa-chevron-right text-[0.625rem] text-slate-400 group-hover:text-[#7E131D] transition"></i>
        </div>
      </button>
    </div>

    <!-- Tampilan 2: Grid Aset 2 Kolom (klik atau seret ke kanvas 2D) -->
    <div v-else class="flex-1 overflow-y-auto p-2.5">
      <div v-if="!daftarFilter.length" class="py-8 text-center text-xs text-slate-400">
        Tidak ada dekorasi ditemukan.
      </div>
      <div v-else class="grid grid-cols-2 gap-2">
        <div
          v-for="d in daftarFilter"
          :key="d.id"
          draggable="true"
          class="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-left cursor-grab hover:border-[#7E131D] hover:shadow-xs active:cursor-grabbing transition"
          @dragstart="onDragStart($event, d)"
          @click="tambahKeCanvas(d)"
        >
          <div class="relative aspect-[4/3] w-full bg-slate-50 overflow-hidden">
            <img
              v-if="resolveThumbnail(d).src"
              :src="resolveThumbnail(d).src"
              :alt="d.nama_dekorasi"
              class="h-full w-full transition-transform duration-200 group-hover:scale-105"
              :class="resolveThumbnail(d).isPhoto ? 'object-cover' : 'object-contain p-1'"
              loading="lazy"
              @error="onThumbError(d)"
            />
            <div v-else class="flex h-full w-full items-center justify-center bg-slate-100 text-slate-400">
              <i class="fa-solid fa-cube text-lg"></i>
            </div>
            <span class="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-white/95 text-[#7E131D] shadow-2xs ring-1 ring-slate-200 group-hover:bg-[#7E131D] group-hover:text-white transition">
              <i class="fa-solid fa-plus text-[0.625rem]"></i>
            </span>
          </div>
          <div class="p-1.5">
            <p class="truncate text-[0.6875rem] font-semibold text-slate-800" :title="d.nama_dekorasi">{{ d.nama_dekorasi }}</p>
            <p class="text-[0.625rem] text-slate-400">{{ d.panjang }}×{{ d.lebar }} cm</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal Unggah Aset 2D (PNG / JPG / WebP dengan drag-and-drop & preview) -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="modalUnggah"
          role="dialog"
          aria-modal="true"
          class="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
          @click.self="tutupModalUnggah"
        >
          <div class="ws-paper-card relative w-full max-w-[400px] overflow-hidden">
            <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-5 py-3.5 text-ivory">
              <div>
                <p class="text-[0.625rem] font-medium uppercase tracking-[0.18em] text-ivory/70">Aset Gambar 2D</p>
                <h2 class="font-heading mt-0.5 text-xl font-bold leading-tight text-ivory">
                  Unggah Aset 2D
                </h2>
              </div>
              <button
                type="button"
                :disabled="unggahSibuk"
                class="flex h-7 w-7 items-center justify-center rounded-[3px] border border-ivory/25 text-xs text-ivory transition hover:bg-burgundy-soft"
                title="Tutup"
                @click="tutupModalUnggah"
              >
                <i class="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div class="px-5 py-4">
              <p v-if="unggahError" class="mb-3 rounded-[2px] bg-crimson/10 px-3 py-2 text-[0.72rem] font-medium text-crimson">
                {{ unggahError }}
              </p>

              <form class="space-y-3 text-xs" @submit.prevent="kirimUnggahAset2D">
                <div>
                  <label class="mb-1 block text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-burgundy/85">Gambar Aset 2D (.png, .jpg, .webp)</label>
                  <input
                    ref="inputGambarRef"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    class="hidden"
                    @change="onPilihFileGambar2D"
                  />
                  <div
                    role="button"
                    tabindex="0"
                    class="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[3px] border border-dashed px-3 py-4 text-center transition"
                    :class="
                      isDraggingGambar
                        ? 'border-crimson bg-champagne'
                        : unggahFileGambar
                          ? 'border-burgundy/40 bg-champagne/40'
                          : 'border-burgundy/30 bg-champagne/30 hover:border-crimson hover:bg-champagne/60'
                    "
                    @click="inputGambarRef?.click()"
                    @keydown.enter.prevent="inputGambarRef?.click()"
                    @dragenter.prevent="isDraggingGambar = true"
                    @dragover.prevent="isDraggingGambar = true"
                    @dragleave.prevent="isDraggingGambar = false"
                    @drop.prevent="onDropGambar2D"
                  >
                    <template v-if="unggahFileGambar">
                      <img
                        v-if="unggahPreviewUrl"
                        :src="unggahPreviewUrl"
                        alt="Preview aset 2D"
                        class="h-16 w-24 rounded-[2px] border border-burgundy/20 bg-ivory object-contain p-1"
                      />
                      <p class="max-w-full truncate text-xs font-bold text-burgundy">{{ unggahFileGambar.name }}</p>
                      <p class="text-[0.65rem] text-muted">
                        {{ formatUkuranFile(unggahFileGambar.size) }} · Klik atau tarik file lain untuk mengganti
                      </p>
                    </template>
                    <template v-else>
                      <div class="flex h-9 w-9 items-center justify-center rounded-[3px] bg-burgundy text-ivory">
                        <i class="fa-solid fa-image text-sm"></i>
                      </div>
                      <p class="text-xs font-semibold text-burgundy">
                        {{ isDraggingGambar ? 'Lepaskan gambar di sini' : 'Tarik & lepas gambar 2D ke sini' }}
                      </p>
                      <p class="text-[0.65rem] text-muted">atau klik untuk memilih file (PNG transparan disarankan)</p>
                    </template>
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-2">
                  <label class="block">
                    <span class="text-[0.65rem] font-semibold uppercase tracking-[0.1em] text-burgundy/80">Nama Aset</span>
                    <input v-model="unggahNama" type="text" placeholder="mis. Meja VIP Bulat" class="ws-input mt-0.5 py-1.5 text-xs" />
                  </label>
                  <label class="block">
                    <span class="text-[0.65rem] font-semibold uppercase tracking-[0.1em] text-burgundy/80">Kategori</span>
                    <select v-model="unggahKategori" class="ws-input mt-0.5 py-1.5 text-xs">
                      <option v-for="k in kategoriOpsi" :key="k" :value="k">{{ k }}</option>
                    </select>
                  </label>
                </div>

                <div class="grid grid-cols-3 gap-1.5">
                  <label class="block">
                    <span class="text-[0.65rem] font-semibold text-burgundy/80">Panjang (cm)</span>
                    <input v-model.number="unggahPanjang" type="number" min="10" class="ws-input mt-0.5 py-1 text-xs" />
                  </label>
                  <label class="block">
                    <span class="text-[0.65rem] font-semibold text-burgundy/80">Lebar (cm)</span>
                    <input v-model.number="unggahLebar" type="number" min="10" class="ws-input mt-0.5 py-1 text-xs" />
                  </label>
                  <label class="block">
                    <span class="text-[0.65rem] font-semibold text-burgundy/80">Harga (Rp)</span>
                    <input v-model.number="unggahHarga" type="number" min="0" step="10000" class="ws-input mt-0.5 py-1 text-xs" />
                  </label>
                </div>

                <label class="flex cursor-pointer items-center gap-2 pt-0.5 text-[0.72rem] font-medium text-burgundy">
                  <input v-model="unggahLangsungMasuk" type="checkbox" class="accent-crimson" />
                  <span>Langsung tambahkan ke kanvas 2D setelah diunggah</span>
                </label>

                <div class="flex gap-2 border-t border-burgundy/12 pt-3">
                  <button
                    type="button"
                    :disabled="unggahSibuk"
                    class="ws-btn-paper flex-1 py-2 text-[0.72rem]"
                    @click="tutupModalUnggah"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    :disabled="unggahSibuk"
                    class="ws-btn-cherry flex-1 gap-1.5 py-2 text-[0.72rem] disabled:opacity-60"
                  >
                    <i v-if="unggahSibuk" class="fa-solid fa-circle-notch fa-spin"></i>
                    <i v-else class="fa-solid fa-arrow-up-from-bracket"></i>
                    <span>{{ unggahSibuk ? 'Mengunggah…' : 'Unggah Aset' }}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </aside>
</template>
