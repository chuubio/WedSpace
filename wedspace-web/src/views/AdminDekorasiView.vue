<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import { resolveDecorationImageUrl } from '../utils/mediaUrl'
import DecorationFormModal from '../components/DecorationFormModal.vue'
import DecorationThumbnail from '../components/DecorationThumbnail.vue'
import DecorationDetailModal from '../components/DecorationDetailModal.vue'
import ConfirmModal from '../components/ConfirmModal.vue'

const auth = useAuthStore()
import { API_URL as API } from '../config/api'

const daftar = ref([])
const sibuk = ref(false)
const error = ref('')
const pesanSukses = ref('')
const modalForm = ref(false)
const sedangEdit = ref(null)
const terpilihDetail = ref(null)
const modalArsip = ref(null)
const cari = ref('')
const filterKategori = ref('')
const filterKepemilikan = ref('') // '' | 'admin' | 'lainnya'
const filterStatus = ref('') // '' | 'active' | 'inactive'

const kategoriList = computed(() => [...new Set(daftar.value.map((d) => d.kategori))].sort())
const totalAktif = computed(() => daftar.value.filter((d) => d.is_active).length)
const totalNonaktif = computed(() => daftar.value.filter((d) => !d.is_active).length)
const totalMilikAdmin = computed(() => daftar.value.filter((d) => d.is_admin_owner).length)
const tampil = computed(() => daftar.value.filter((d) => {
  const cocokCari = !cari.value || d.nama_dekorasi.toLowerCase().includes(cari.value.toLowerCase())
  const cocokKategori = !filterKategori.value || d.kategori === filterKategori.value
  const cocokPemilik = !filterKepemilikan.value ||
    (filterKepemilikan.value === 'admin' ? Boolean(d.is_admin_owner) : !d.is_admin_owner)
  const cocokStatus = !filterStatus.value ||
    (filterStatus.value === 'active' ? Boolean(d.is_active) : !d.is_active)
  return cocokCari && cocokKategori && cocokPemilik && cocokStatus
}))

function rupiah(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID')
}

function inisial(nama) {
  return (nama || '?').trim().charAt(0).toUpperCase()
}

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/dekorasi?include_inactive=true`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat data.')
    daftar.value = data.data
  } catch (err) {
    error.value = err.message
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
  pesanSukses.value = payload?.pesan || 'Perubahan dekorasi Katalog Komunitas berhasil disimpan.'
  muat()
  setTimeout(() => {
    pesanSukses.value = ''
  }, 4500)
}

async function konfirmasiArsip() {
  if (!modalArsip.value) return
  const item = modalArsip.value
  modalArsip.value = null
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/dekorasi/${item.id}`, {
      method: 'DELETE',
      headers: auth.authHeader(),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Gagal mengarsipkan dekorasi.')
    pesanSukses.value = data.pesan || `Dekorasi "${item.nama_dekorasi}" berhasil diarsipkan.`
    await muat()
    setTimeout(() => {
      pesanSukses.value = ''
    }, 4500)
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

onMounted(muat)
</script>

<template>
  <section class="space-y-6">
    <!-- Editorial Admin Header on Deep Maroon -->
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <p class="mr-rule-label text-ivory/65">Pengawasan Inventaris Dekorasi</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
          Data Dekorasi
        </h1>
        <p class="mt-1.5 text-sm text-ivory/75">
          Pengawasan katalog publik platform dan kontribusi komunitas WedSpace.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          class="ws-btn-cream px-4 py-2 text-xs uppercase tracking-[0.08em]"
          @click="bukaTambah"
        >
          <i class="fa-solid fa-plus mr-2 text-xs text-crimson"></i>Tambah ke Katalog Komunitas
        </button>
      </div>
    </div>

    <div
      v-if="pesanSukses"
      class="flex items-center justify-between rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory"
    >
      <span><i class="fa-solid fa-circle-check mr-1.5 text-emerald-300"></i>{{ pesanSukses }}</span>
      <button type="button" class="text-ivory/65 hover:text-ivory" @click="pesanSukses = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <!-- 4 Summary Stats -->
    <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ daftar.length }}</p>
        <p class="ws-eyebrow mt-1">Total Publik</p>
      </div>
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-crimson">{{ totalAktif }}</p>
        <p class="ws-eyebrow mt-1">Aktif</p>
      </div>
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-muted">{{ totalNonaktif }}</p>
        <p class="ws-eyebrow mt-1">Diarsipkan</p>
      </div>
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ totalMilikAdmin }}</p>
        <p class="ws-eyebrow mt-1">Dibuat Anda</p>
      </div>
    </div>

    <!-- Search & Filter Bar -->
    <div class="ws-paper-card flex flex-col gap-3 p-4 sm:flex-row">
      <div class="relative flex-1">
        <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-muted"></i>
        <input
          v-model="cari"
          type="search"
          placeholder="Cari nama dekorasi…"
          class="ws-input pl-10"
        />
      </div>
      <select v-model="filterStatus" class="ws-input sm:w-44">
        <option value="">Semua Status</option>
        <option value="active">Aktif</option>
        <option value="inactive">Diarsipkan (Nonaktif)</option>
      </select>
      <select v-model="filterKepemilikan" class="ws-input sm:w-52">
        <option value="">Semua Kontributor</option>
        <option value="admin">Dibuat oleh Anda (Admin)</option>
        <option value="lainnya">Platform Bawaan &amp; WO</option>
      </select>
      <select v-model="filterKategori" class="ws-input sm:w-52">
        <option value="">Semua kategori</option>
        <option v-for="k in kategoriList" :key="k" :value="k">{{ k }}</option>
      </select>
    </div>

    <p v-if="sibuk && !daftar.length" class="ws-paper-card p-8 text-center text-muted">Memuat data…</p>

    <div v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <article
        v-for="d in tampil"
        :key="d.id"
        class="ws-paper-card ws-paper-card-hover flex flex-col justify-between overflow-hidden"
        :class="{ 'opacity-65': !d.is_active }"
      >
        <div class="relative h-36 overflow-hidden border-b border-burgundy/12 bg-champagne">
          <DecorationThumbnail
            :dekorasi="d"
            :show-missing-badge="true"
          />
          <span class="absolute left-2.5 top-2.5 rounded-[2px] bg-burgundy-deep px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-[0.12em] text-ivory">
            {{ d.kategori }}
          </span>
        </div>

        <div class="flex flex-1 flex-col justify-between p-4">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <span class="text-xs font-medium text-crimson">
                <i class="fa-solid fa-user-pen mr-1"></i>{{ d.kontributor || 'WedSpace' }}
              </span>
              <span
                v-if="!d.is_active"
                class="rounded-[2px] border border-burgundy/20 bg-champagne px-2 py-0.5 text-[0.625rem] font-semibold uppercase text-burgundy"
              >
                Diarsipkan
              </span>
            </div>
            <h2 class="font-heading mt-2 text-lg font-bold leading-snug text-burgundy">{{ d.nama_dekorasi }}</h2>
            <p class="mt-0.5 text-xs text-muted">
              {{ d.panjang }} × {{ d.lebar }} × {{ d.tinggi }} cm
            </p>
            <p v-if="d.deskripsi" class="mt-1.5 line-clamp-2 text-xs text-ink/75">
              {{ d.deskripsi }}
            </p>
          </div>

          <div class="mt-3 border-t border-burgundy/12 pt-3">
            <div class="flex items-center justify-between">
              <span class="text-[0.65rem] font-medium uppercase tracking-[0.12em] text-muted">Harga</span>
              <span class="ws-price-pill">{{ rupiah(d.harga) }}</span>
            </div>
            <div class="mt-2.5 flex items-center justify-between text-xs text-muted">
              <span>Visibilitas: <strong class="uppercase text-burgundy">{{ d.visibility }}</strong></span>
              <span
                v-if="d.is_admin_owner"
                class="rounded-[2px] bg-crimson/10 px-2 py-0.5 text-[0.625rem] font-semibold text-crimson"
              >
                Dibuat Admin
              </span>
              <span
                v-else
                class="rounded-[2px] bg-champagne px-2 py-0.5 text-[0.625rem] font-medium text-burgundy"
              >
                Read-Only
              </span>
            </div>

            <div class="mt-3 flex items-center gap-1.5">
              <button
                type="button"
                class="ws-btn-paper flex-1 py-1.5 text-xs"
                @click="terpilihDetail = d"
              >
                <i class="fa-solid fa-eye mr-1"></i>Detail
              </button>
              <template v-if="d.is_admin_owner && d.is_active">
                <button
                  type="button"
                  class="ws-btn-paper flex-1 py-1.5 text-xs"
                  @click="bukaEdit(d)"
                >
                  <i class="fa-solid fa-pen mr-1"></i>Edit
                </button>
                <button
                  type="button"
                  class="ws-btn-paper !border-crimson/40 !text-crimson hover:!bg-crimson hover:!text-ivory px-2.5 py-1.5 text-xs"
                  title="Arsipkan dari Katalog Komunitas"
                  @click="modalArsip = d"
                >
                  <i class="fa-solid fa-box-archive"></i>
                </button>
              </template>
              <span
                v-else-if="!d.is_active"
                class="rounded-[2px] border border-burgundy/15 bg-champagne/70 px-2.5 py-1.5 text-[0.68rem] font-medium text-muted"
                title="Dekorasi yang diarsipkan tidak tersedia untuk rancangan baru."
              >
                Arsip
              </span>
            </div>
          </div>
        </div>
      </article>
    </div>

    <p v-if="!sibuk && !tampil.length" class="ws-paper-card p-8 text-center text-muted">
      Tidak ada dekorasi yang cocok.
    </p>

    <DecorationFormModal
      :tampil="modalForm"
      :dekorasi="sedangEdit"
      :is-community-admin="true"
      @tutup="modalForm = false; sedangEdit = null"
      @berhasil="onFormBerhasil"
    />

    <DecorationDetailModal
      :tampil="!!terpilihDetail"
      :dekorasi="terpilihDetail"
      @tutup="terpilihDetail = null"
    />

    <ConfirmModal
      :tampil="!!modalArsip"
      judul="Arsipkan Dekorasi Komunitas?"
      :pesan="modalArsip ? `Dekorasi '${modalArsip.nama_dekorasi}' akan disembunyikan dari Katalog Komunitas aktif sehingga WO tidak dapat menambahkannya ke rancangan baru. Rancangan WO yang sudah memakai dekorasi ini tetap utuh dan tidak terhapus.` : ''"
      label-konfirmasi="Ya, Arsipkan"
      bahaya
      @batal="modalArsip = null"
      @konfirmasi="konfirmasiArsip"
    />
  </section>
</template>
