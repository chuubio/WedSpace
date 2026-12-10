<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import DecorationCard from '../components/DecorationCard.vue'
import DecorationDetailModal from '../components/DecorationDetailModal.vue'

const auth = useAuthStore()
import { API_URL as API } from '../config/api'

const daftar = ref([])
const sibuk = ref(false)
const error = ref('')
const cari = ref('')
const filterKategori = ref('')
const terpilih = ref(null)
let pewaktu = null

const kategoriList = computed(() => [...new Set(daftar.value.map((d) => d.kategori))].sort())

const tampil = computed(() => {
  const k = cari.value.toLowerCase()
  return daftar.value.filter((d) => {
    const cocokCari = !k || (d.nama_dekorasi || '').toLowerCase().includes(k)
    const cocokKategori = !filterKategori.value || d.kategori === filterKategori.value
    return cocokCari && cocokKategori
  })
})

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (cari.value) params.set('q', cari.value)
    const res = await fetch(`${API}/dekorasi?${params}`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat katalog.')
    daftar.value = data.data
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

watch(cari, () => {
  clearTimeout(pewaktu)
  pewaktu = setTimeout(muat, 350)
})

onMounted(muat)
</script>

<template>
  <section class="space-y-6">
    <!-- Curated Catalog Header on Deep Maroon -->
    <div class="border-b border-ivory/15 pb-5">
      <p class="mr-rule-label text-ivory/65">Koleksi Dekorasi Kurasi</p>
      <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Katalog Dekorasi</h1>
      <p class="mt-1.5 text-sm text-ivory/75">Jelajahi dekorasi yang tersedia beserta harga dan ukurannya.</p>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <!-- Search & Category Filter Bar -->
    <div class="ws-paper-card flex flex-col gap-3 p-4 sm:flex-row">
      <div class="relative flex-1">
        <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-muted"></i>
        <input
          v-model="cari"
          type="search"
          placeholder="Cari dekorasi…"
          class="ws-input pl-10"
        />
      </div>
      <select
        v-model="filterKategori"
        class="ws-input sm:w-64"
      >
        <option value="">Semua kategori</option>
        <option v-for="k in kategoriList" :key="k" :value="k">{{ k }}</option>
      </select>
    </div>

    <p v-if="sibuk && !daftar.length" class="ws-paper-card p-8 text-center text-muted">Memuat katalog…</p>

    <div v-else-if="tampil.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <DecorationCard v-for="d in tampil" :key="d.id" :dekorasi="d" @detail="terpilih = $event" />
    </div>

    <div v-else class="ws-paper-card p-10 text-center">
      <p class="font-heading text-2xl font-bold text-burgundy">Tidak ada dekorasi yang cocok.</p>
    </div>

    <DecorationDetailModal :tampil="!!terpilih" :dekorasi="terpilih" @tutup="terpilih = null" />
  </section>
</template>
