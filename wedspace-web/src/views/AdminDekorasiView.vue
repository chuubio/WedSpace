<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const API = 'http://localhost:3000/api'

const daftar = ref([])
const sibuk = ref(false)
const error = ref('')
const cari = ref('')
const filterKategori = ref('')

const kategoriList = computed(() => [...new Set(daftar.value.map((d) => d.kategori))].sort())
const totalAktif = computed(() => daftar.value.filter((d) => d.is_active).length)
const totalNonaktif = computed(() => daftar.value.filter((d) => !d.is_active).length)
const tampil = computed(() => daftar.value.filter((d) => {
  const cocokCari = !cari.value || d.nama_dekorasi.toLowerCase().includes(cari.value.toLowerCase())
  const cocokKategori = !filterKategori.value || d.kategori === filterKategori.value
  return cocokCari && cocokKategori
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
    const res = await fetch(`${API}/dekorasi`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat data.')
    daftar.value = data.data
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
      <div class="rounded-[3px] bg-burgundy-deep px-4 py-2 text-xs font-medium text-ivory/85">
        <i class="fa-solid fa-shield-halved mr-1.5 text-ivory/65"></i>Mode Pengawas (Read-Only)
      </div>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <!-- 3 Summary Stats -->
    <div class="grid grid-cols-3 gap-4">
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
        <p class="ws-eyebrow mt-1">Nonaktif</p>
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
      <select v-model="filterKategori" class="ws-input sm:w-64">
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
        <div class="relative flex h-28 items-center justify-center border-b border-burgundy/12 bg-champagne">
          <span class="flex h-12 w-12 items-center justify-center rounded-[3px] bg-ivory font-heading text-2xl font-black text-burgundy">
            {{ inisial(d.nama_dekorasi) }}
          </span>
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
                class="rounded-[2px] bg-champagne px-2 py-0.5 text-[0.625rem] font-semibold uppercase text-muted"
              >
                Nonaktif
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
              <span class="rounded-[2px] bg-champagne px-2 py-0.5 text-[0.625rem] font-medium text-burgundy">Read-Only</span>
            </div>
          </div>
        </div>
      </article>
    </div>

    <p v-if="!sibuk && !tampil.length" class="ws-paper-card p-8 text-center text-muted">
      Tidak ada dekorasi yang cocok.
    </p>
  </section>
</template>
