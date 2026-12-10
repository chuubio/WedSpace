<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useAiGenerationStore } from '../stores/aiGeneration'
import DecorationCard from '../components/DecorationCard.vue'
import DecorationDetailModal from '../components/DecorationDetailModal.vue'
import DecorationFormModal from '../components/DecorationFormModal.vue'
import AiDecorationCreatorModal from '../components/AiDecorationCreatorModal.vue'
import ConfirmModal from '../components/ConfirmModal.vue'

const auth = useAuthStore()
const aiGenStore = useAiGenerationStore()
import { API_URL as API } from '../config/api'

const daftar = ref([])
const sibuk = ref(false)
const error = ref('')
const pesanSukses = ref('')

// Filter & Pencarian
const cari = ref('')
const filterVisibilitas = ref('') // '' (Semua) | 'private' | 'public'
const filterKategori = ref('')

// State Modals
const modalForm = ref(false)
const modalAiCreator = ref(false)
const sedangEdit = ref(null)
const terpilihDetail = ref(null)
const modalHapus = ref(null)
const modalVisibilitas = ref(null)

const kategoriList = computed(() => {
  return [...new Set(daftar.value.map((d) => d.kategori).filter(Boolean))].sort()
})

const totalSemua = computed(() => daftar.value.length)
const totalPrivate = computed(() => daftar.value.filter((d) => d.visibility === 'private').length)
const totalPublic = computed(() => daftar.value.filter((d) => d.visibility === 'public').length)
const totalAktif = computed(() => daftar.value.filter((d) => d.is_active).length)

const tampil = computed(() => {
  const k = cari.value.trim().toLowerCase()
  return daftar.value.filter((d) => {
    const cocokCari = !k || (d.nama_dekorasi || '').toLowerCase().includes(k)
    const cocokVis = !filterVisibilitas.value || d.visibility === filterVisibilitas.value
    const cocokKat = !filterKategori.value || d.kategori === filterKategori.value
    return cocokCari && cocokVis && cocokKat
  })
})

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    // Gunakan scope=mine agar backend memfilter dekorasi milik WO yang sedang login
    const res = await fetch(`${API}/dekorasi?scope=mine`, {
      headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal memuat katalog pribadi.')
    }
    daftar.value = data.data || []
  } catch (err) {
    error.value = err.message || 'Terjadi kesalahan saat memuat data.'
  } finally {
    sibuk.value = false
  }
}

function bukaTambah() {
  sedangEdit.value = null
  modalForm.value = true
}

function bukaEdit(d) {
  sedangEdit.value = d
  modalForm.value = true
}

function onFormBerhasil(payload) {
  pesanSukses.value = payload.pesan || 'Operasi berhasil.'
  muat()
  setTimeout(() => {
    pesanSukses.value = ''
  }, 4000)
}

watch(
  () => aiGenStore.lastSavedDecoration,
  (saved) => {
    if (saved) {
      muat()
    }
  }
)

function mintaKonfirmasiHapus(d) {
  modalHapus.value = d
}

async function konfirmasiHapus() {
  if (!modalHapus.value) return
  const item = modalHapus.value
  modalHapus.value = null
  sibuk.value = true

  try {
    const res = await fetch(`${API}/dekorasi/${item.id}`, {
      method: 'DELETE',
      headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal menonaktifkan dekorasi.')
    }
    pesanSukses.value = data.pesan || `Dekorasi "${item.nama_dekorasi}" berhasil dinonaktifkan.`
    await muat()
  } catch (err) {
    error.value = err.message || 'Gagal menonaktifkan dekorasi.'
  } finally {
    sibuk.value = false
    setTimeout(() => {
      pesanSukses.value = ''
    }, 4000)
  }
}

function mintaKonfirmasiVisibilitas(d) {
  modalVisibilitas.value = d
}

async function konfirmasiVisibilitas() {
  if (!modalVisibilitas.value) return
  const item = modalVisibilitas.value
  const targetVis = item.visibility === 'private' ? 'public' : 'private'
  modalVisibilitas.value = null
  sibuk.value = true

  try {
    const res = await fetch(`${API}/dekorasi/${item.id}/visibility`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...auth.authHeader(),
      },
      body: JSON.stringify({ visibility: targetVis }),
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal mengubah visibilitas dekorasi.')
    }
    pesanSukses.value = data.pesan || `Visibilitas berhasil diubah menjadi ${targetVis.toUpperCase()}.`
    await muat()
  } catch (err) {
    error.value = err.message || 'Gagal mengubah visibilitas.'
  } finally {
    sibuk.value = false
    setTimeout(() => {
      pesanSukses.value = ''
    }, 4000)
  }
}

onMounted(muat)
</script>

<template>
  <section class="space-y-6">
    <!-- Editorial Header on Deep Maroon -->
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <p class="mr-rule-label text-ivory/65">Katalog Pribadi WO</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Katalog Saya</h1>
        <p class="mt-1.5 max-w-2xl text-sm leading-relaxed text-ivory/75">
          Kelola inventaris dekorasi milik Anda. Item baru otomatis berstatus <strong class="font-semibold text-ivory">Private</strong> dan dapat dibagikan ke <strong class="font-semibold text-ivory">Katalog Komunitas</strong>.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="rounded-[3px] border border-ivory/35 bg-crimson px-4 py-2.5 text-xs font-bold uppercase tracking-[0.08em] text-ivory shadow-sm hover:bg-crimson-dark transition"
          @click="modalAiCreator = true"
        >
          <i class="fa-solid fa-wand-magic-sparkles mr-2 text-xs"></i>Buat Dekorasi dengan AI
        </button>
        <button
          type="button"
          class="ws-btn-cream px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
          @click="bukaTambah"
        >
          <i class="fa-solid fa-plus mr-2 text-xs text-crimson"></i>Tambah Dekorasi
        </button>
      </div>
    </div>

    <!-- Tab Navigation Switcher on Deep Maroon -->
    <div class="flex flex-wrap items-center gap-2">
      <RouterLink
        to="/katalog/saya"
        class="rounded-[3px] bg-ivory px-4 py-2 text-xs font-bold uppercase tracking-[0.08em] text-burgundy"
      >
        <i class="fa-solid fa-box-open mr-1.5 text-crimson"></i>Katalog Saya ({{ totalSemua }})
      </RouterLink>
      <RouterLink
        to="/katalog/komunitas"
        class="rounded-[3px] bg-burgundy-deep px-4 py-2 text-xs font-medium uppercase tracking-[0.08em] text-ivory/80 transition-colors hover:bg-burgundy-soft hover:text-ivory"
      >
        <i class="fa-solid fa-users-viewfinder mr-1.5"></i>Katalog Komunitas &amp; Platform
      </RouterLink>
    </div>

    <!-- Feedback Notification Alerts -->
    <div
      v-if="pesanSukses"
      class="flex items-center justify-between rounded-[3px] bg-burgundy-deep px-5 py-3 text-sm font-medium text-ivory"
    >
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-circle-check text-ivory/80"></i>
        <span>{{ pesanSukses }}</span>
      </div>
      <button type="button" class="text-ivory/60 hover:text-ivory" @click="pesanSukses = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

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

    <!-- Summary Stats -->
    <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ totalSemua }}</p>
        <p class="ws-eyebrow mt-1">Total Koleksi</p>
      </div>

      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ totalPrivate }}</p>
        <p class="ws-eyebrow mt-1 !text-burgundy/80">
          <i class="fa-solid fa-lock mr-1 text-[0.65rem]"></i>Private
        </p>
      </div>

      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-crimson">{{ totalPublic }}</p>
        <p class="ws-eyebrow mt-1 !text-crimson">
          <i class="fa-solid fa-globe mr-1 text-[0.65rem]"></i>Public
        </p>
      </div>

      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ totalAktif }}</p>
        <p class="ws-eyebrow mt-1">Aktif Digunakan</p>
      </div>
    </div>

    <!-- Filter & Search Controls -->
    <div class="ws-paper-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div class="relative flex-1">
        <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-muted"></i>
        <input
          v-model="cari"
          type="search"
          placeholder="Cari nama dekorasi pribadi…"
          class="ws-input pl-10"
        />
      </div>

      <select v-model="filterVisibilitas" class="ws-input text-xs font-medium sm:w-48">
        <option value="">Semua Visibilitas</option>
        <option value="private">Hanya Private</option>
        <option value="public">Hanya Public</option>
      </select>

      <select v-model="filterKategori" class="ws-input text-xs font-medium sm:w-52">
        <option value="">Semua Kategori</option>
        <option v-for="kat in kategoriList" :key="kat" :value="kat">{{ kat }}</option>
      </select>
    </div>

    <!-- Loading State -->
    <div v-if="sibuk && !daftar.length" class="ws-paper-card p-12 text-center text-muted">
      <i class="fa-solid fa-circle-notch fa-spin text-2xl text-crimson"></i>
      <p class="mt-3 text-sm font-medium text-burgundy">Memuat Katalog Saya…</p>
    </div>

    <!-- Cards Grid -->
    <div v-else-if="tampil.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <DecorationCard
        v-for="d in tampil"
        :key="d.id"
        :dekorasi="d"
        mode="saya"
        @detail="terpilihDetail = $event"
        @edit="bukaEdit($event)"
        @hapus="mintaKonfirmasiHapus($event)"
        @toggle-visibility="mintaKonfirmasiVisibilitas($event)"
      />
    </div>

    <!-- Empty State: Belum ada dekorasi sama sekali -->
    <div
      v-else-if="!daftar.length && !sibuk"
      class="ws-paper-card p-12 text-center"
    >
      <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-[3px] bg-champagne">
        <i class="fa-solid fa-box-open text-lg text-crimson"></i>
      </div>
      <h3 class="font-heading mt-4 text-2xl font-bold text-burgundy">
        Katalog Pribadi Masih Kosong
      </h3>
      <p class="mx-auto mt-2 max-w-md text-sm text-muted">
        Tambahkan dekorasi pertama milik Wedding Organizer Anda untuk langsung digunakan dalam rancangan venue.
      </p>
      <button
        type="button"
        class="ws-btn-cherry mt-6 px-6 py-2.5 text-xs uppercase tracking-[0.08em]"
        @click="bukaTambah"
      >
        <i class="fa-solid fa-plus mr-1.5"></i>Tambah Dekorasi Sekarang
      </button>
    </div>

    <!-- Empty State: Filter/pencarian tidak cocok -->
    <div
      v-else
      class="ws-paper-card p-10 text-center"
    >
      <p class="font-heading text-2xl font-bold text-burgundy">Tidak ada dekorasi yang cocok</p>
      <p class="mt-1 text-sm text-muted">Coba ubah kata kunci pencarian atau sesuaikan pilihan filter.</p>
      <button
        type="button"
        class="ws-btn-paper mt-4 px-5 py-2 text-xs uppercase tracking-[0.08em]"
        @click="cari = ''; filterVisibilitas = ''; filterKategori = ''"
      >
        Reset Filter
      </button>
    </div>

    <!-- Modal Form Tambah/Edit -->
    <DecorationFormModal
      :tampil="modalForm"
      :dekorasi="sedangEdit"
      @tutup="modalForm = false"
      @berhasil="onFormBerhasil"
    />

    <!-- Modal Buat Dekorasi dengan AI (Non-Blocking Background Job) -->
    <AiDecorationCreatorModal
      :tampil="modalAiCreator"
      @tutup="modalAiCreator = false"
    />

    <!-- Modal Detail Dekorasi -->
    <DecorationDetailModal
      :tampil="!!terpilihDetail"
      :dekorasi="terpilihDetail"
      @tutup="terpilihDetail = null"
    />

    <!-- Modal Konfirmasi Hapus/Nonaktifkan -->
    <ConfirmModal
      :tampil="!!modalHapus"
      judul="Nonaktifkan Dekorasi?"
      :pesan="`Dekorasi '${modalHapus?.nama_dekorasi}' akan dinonaktifkan dari katalog Anda. Dekorasi tidak akan tersedia untuk rancangan baru, tetapi referensi pada rancangan tersimpan akan tetap aman.`"
      label-konfirmasi="Ya, Nonaktifkan"
      @batal="modalHapus = null"
      @konfirmasi="konfirmasiHapus"
    />

    <!-- Modal Konfirmasi Perubahan Visibilitas -->
    <ConfirmModal
      :tampil="!!modalVisibilitas"
      :judul="modalVisibilitas?.visibility === 'private' ? 'Bagikan ke Katalog Komunitas?' : 'Tarik Menjadi Private?'"
      :pesan="modalVisibilitas?.visibility === 'private'
        ? `Dekorasi '${modalVisibilitas?.nama_dekorasi}' akan diubah menjadi Public. Seluruh Wedding Organizer lain dapat melihat detailnya dan menggunakannya dalam rancangan venue dengan namamu sebagai kontributor.`
        : `Dekorasi '${modalVisibilitas?.nama_dekorasi}' akan ditarik menjadi Private. WO lain tidak lagi dapat menemukan atau menggunakannya untuk rancangan baru. Rancangan lama yang sudah menggunakannya tidak akan rusak.`"
      :label-konfirmasi="modalVisibilitas?.visibility === 'private' ? 'Ya, Jadikan Public' : 'Ya, Jadikan Private'"
      @batal="modalVisibilitas = null"
      @konfirmasi="konfirmasiVisibilitas"
    />
  </section>
</template>
