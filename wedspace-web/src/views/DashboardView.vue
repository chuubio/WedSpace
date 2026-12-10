<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'
import StatCard from '../components/StatCard.vue'

const auth = useAuthStore()
const sub = useSubscriptionStore()
import { API_URL as API } from '../config/api'

const adalahAdmin = computed(() => auth.adalahAdmin)

const infoPaket = computed(() => {
  if (sub.adalahAdmin) return 'Tanpa batasan paket Free/Premium.'
  if (sub.maksProyek === null) {
    return `Proyek tanpa batas paket | AI ${sub.batas.kuota_rekomendasi_per_minggu ?? '-'}/minggu/proyek`
  }
  return `${sub.proyekAktif}/${sub.maksProyek} proyek aktif | AI ${sub.batas.kuota_rekomendasi_per_minggu}/minggu/proyek`
})

const ringkasan = ref({ total_proyek: 0, rancangan_tersimpan: 0, dekorasi_tersedia: 0 })
const dataDekorasi = ref([])
const sibuk = ref(false)
const error = ref('')

const totalDekorasi = computed(() => dataDekorasi.value.length)
const dekorasiAktif = computed(() => dataDekorasi.value.filter((d) => d.is_active).length)
const dekorasiNonaktif = computed(() => totalDekorasi.value - dekorasiAktif.value)
const totalKategori = computed(() => new Set(dataDekorasi.value.map((d) => d.kategori)).size)

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    if (adalahAdmin.value) {
      const res = await fetch(`${API}/dekorasi?include_inactive=true`, { headers: auth.authHeader() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal memuat data dekorasi.')
      dataDekorasi.value = data.data
    } else {
      const res = await fetch(`${API}/dashboard`, { headers: auth.authHeader() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.pesan || 'Gagal memuat dashboard.')
      ringkasan.value = data.data
    }
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

onMounted(() => {
  muat()
  sub.muat().catch(() => {})
})
</script>

<template>
  <!-- Dashboard Admin: Deep Maroon Primary Background + Cream #FFF5E1 Surfaces -->
  <section v-if="adalahAdmin" class="space-y-6">
    <div class="border-b border-ivory/15 pb-5">
      <p class="mr-rule-label text-ivory/65">Administrator</p>
      <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
        Dashboard Admin
      </h1>
      <p class="mt-1.5 text-sm text-ivory/75">
        Ringkasan data dekorasi dan pengawasan katalog platform WedSpace.
      </p>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <div v-if="sibuk && !totalDekorasi" class="ws-paper-card p-8 text-center text-muted">Memuat data…</div>

    <div v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <StatCard judul="Total Dekorasi" :nilai="totalDekorasi" ikon="fa-box-archive" />
      <StatCard judul="Dekorasi Aktif" :nilai="dekorasiAktif" ikon="fa-circle-check" />
      <StatCard judul="Dekorasi Nonaktif" :nilai="dekorasiNonaktif" ikon="fa-circle-pause" />
    </div>

    <RouterLink
      to="/admin/dekorasi"
      class="ws-paper-card ws-paper-card-hover flex flex-wrap items-center justify-between gap-4 p-6"
    >
      <span class="flex items-center gap-4">
        <span class="flex h-11 w-11 flex-none items-center justify-center rounded-[3px] bg-burgundy text-base text-ivory">
          <i class="fa-solid fa-box-archive"></i>
        </span>
        <span>
          <span class="ws-eyebrow block !text-crimson">Manajemen Katalog</span>
          <span class="font-heading mt-0.5 block text-xl font-bold text-burgundy">Kelola Data Dekorasi</span>
          <span class="mt-0.5 block text-sm text-muted">
            Tinjau data dekorasi platform dan komunitas beserta harga dan ukurannya.
            <template v-if="totalKategori"> Terdapat {{ totalKategori }} kategori.</template>
          </span>
        </span>
      </span>
      <span class="ws-btn-cherry px-5 py-2.5">
        Buka <i class="fa-solid fa-arrow-right ml-2 text-xs"></i>
      </span>
    </RouterLink>

    <RouterLink
      to="/admin/langganan"
      class="ws-paper-card ws-paper-card-hover flex flex-wrap items-center justify-between gap-4 p-6"
    >
      <span class="flex items-center gap-4">
        <span class="flex h-11 w-11 flex-none items-center justify-center rounded-[3px] bg-crimson text-base text-ivory">
          <i class="fa-solid fa-crown"></i>
        </span>
        <span>
          <span class="ws-eyebrow block !text-crimson">Hak Akses &amp; Audit</span>
          <span class="font-heading mt-0.5 block text-xl font-bold text-burgundy">Manajemen Langganan WO</span>
          <span class="mt-0.5 block text-sm text-muted">
            Pantau paket Free/Premium WO, kelola pemberian Premium manual, dan tinjau riwayat pembayaran serta audit.
          </span>
        </span>
      </span>
      <span class="ws-btn-cherry px-5 py-2.5">
        Buka <i class="fa-solid fa-arrow-right ml-2 text-xs"></i>
      </span>
    </RouterLink>
  </section>

  <!-- Dashboard WO: Deep Maroon Primary Background + Cream #FFF5E1 Surfaces -->
  <section v-else class="space-y-6">
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <p class="mr-rule-label text-ivory/65">Wedding Organizer Workspace</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
          Halo, {{ auth.user?.nama || 'Perencana' }}
        </h1>
        <p class="mt-1.5 text-sm text-ivory/75">
          Berikut ringkasan proyek, rancangan, dan katalog dekorasi Anda.
        </p>
      </div>
      <RouterLink to="/proyek/baru" class="ws-btn-cream px-5 py-2.5">
        <i class="fa-solid fa-plus mr-2 text-xs"></i>Proyek Baru
      </RouterLink>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <div v-if="sibuk && !ringkasan.total_proyek" class="ws-paper-card p-8 text-center text-muted">Memuat data…</div>

    <div v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <StatCard judul="Total Proyek" :nilai="ringkasan.total_proyek" ikon="fa-folder-open" />
      <StatCard judul="Rancangan Tersimpan" :nilai="ringkasan.rancangan_tersimpan" ikon="fa-pen-ruler" />
      <StatCard judul="Dekorasi Tersedia" :nilai="ringkasan.dekorasi_tersedia" ikon="fa-wand-magic-sparkles" />
    </div>

    <!-- Quick Actions -->
    <div class="grid gap-4 sm:grid-cols-2">
      <RouterLink
        to="/proyek/baru"
        class="ws-paper-card ws-paper-card-hover group flex items-start justify-between gap-4 p-6"
      >
        <div>
          <p class="ws-eyebrow !text-crimson">Aksi Cepat</p>
          <h2 class="font-heading mt-2 text-2xl font-bold text-burgundy group-hover:text-crimson">Buat Proyek Baru</h2>
          <p class="mt-1 text-sm text-muted">Mulai rancangan venue pernikahan berikutnya.</p>
        </div>
        <span class="flex h-10 w-10 flex-none items-center justify-center rounded-[3px] bg-burgundy text-sm text-ivory">
          <i class="fa-solid fa-plus"></i>
        </span>
      </RouterLink>

      <RouterLink
        to="/katalog"
        class="ws-paper-card ws-paper-card-hover group flex items-start justify-between gap-4 p-6"
      >
        <div>
          <p class="ws-eyebrow !text-crimson">Koleksi Item</p>
          <h2 class="font-heading mt-2 text-2xl font-bold text-burgundy group-hover:text-crimson">Jelajahi Katalog</h2>
          <p class="mt-1 text-sm text-muted">Lihat dekorasi yang tersedia beserta harganya.</p>
        </div>
        <span class="flex h-10 w-10 flex-none items-center justify-center rounded-[3px] bg-burgundy text-sm text-ivory">
          <i class="fa-solid fa-images"></i>
        </span>
      </RouterLink>
    </div>

    <!-- Status paket langganan WO -->
    <RouterLink
      to="/langganan"
      v-if="sub.ringkasan"
      class="ws-surface-maroon flex flex-wrap items-center justify-between gap-4 p-5 transition-colors hover:border-ivory/35"
    >
      <span class="flex items-center gap-4">
        <span class="flex h-10 w-10 flex-none items-center justify-center rounded-[3px] bg-crimson text-sm text-ivory">
          <i class="fa-solid fa-crown"></i>
        </span>
        <span>
          <span class="block text-[0.65rem] font-medium uppercase tracking-[0.16em] text-ivory/60">Status Langganan</span>
          <span class="font-heading mt-0.5 block text-xl font-bold text-ivory">Paket {{ sub.namaPaket }}</span>
          <span class="block text-xs text-ivory/75">{{ infoPaket }}</span>
        </span>
      </span>
      <span class="ws-btn-cream px-4 py-2 text-xs">
        {{ sub.adalahPremium ? 'Lihat detail' : 'Upgrade ke Premium' }}
        <i class="fa-solid fa-arrow-right ml-1.5"></i>
      </span>
    </RouterLink>
  </section>
</template>
