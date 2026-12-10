<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'
import ProjectCard from '../components/ProjectCard.vue'
import ConfirmModal from '../components/ConfirmModal.vue'

const auth = useAuthStore()
const sub = useSubscriptionStore()
import { API_URL as API } from '../config/api'

const daftar = ref([])
const sibuk = ref(false)
const error = ref('')
const pesan = ref('')
const cari = ref('')
const targetHapus = ref(null)

const tampil = computed(() => {
  if (!cari.value) return daftar.value
  const k = cari.value.toLowerCase()
  return daftar.value.filter((p) =>
    (p.nama_proyek || '').toLowerCase().includes(k) ||
    (p.nama_venue || '').toLowerCase().includes(k) ||
    (p.tema || '').toLowerCase().includes(k),
  )
})

const batasInfo = computed(() => {
  if (sub.adalahAdmin) return 'Admin: proyek tanpa batas paket.'
  if (sub.maksProyek === null) return `Paket ${sub.namaPaket}: proyek tanpa batas.`
  const dasar = `Paket ${sub.namaPaket}: ${sub.proyekAktif}/${sub.maksProyek} proyek aktif`
  return sub.proyekPenuh ? `${dasar} - batas paket tercapai.` : `${dasar}.`
})

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/proyek`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat proyek.')
    daftar.value = data.data
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function hapus() {
  if (!targetHapus.value) return
  sibuk.value = true
  try {
    const res = await fetch(`${API}/proyek/${targetHapus.value.id}`, {
      method: 'DELETE', headers: auth.authHeader(),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal menghapus proyek.')
    pesan.value = data.pesan || 'Proyek dihapus.'
    targetHapus.value = null
    await muat()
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
  <section class="space-y-5">
    <!-- Header on Deep Maroon -->
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <p class="mr-rule-label text-ivory/65">Arsip Perancangan Venue</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Proyek Saya</h1>
        <p class="mt-1.5 text-sm text-ivory/75">
          Kelola seluruh proyek venue pernikahan Anda ({{ daftar.length }} proyek tersimpan).
        </p>
      </div>
      <RouterLink
        v-if="!sub.proyekPenuh"
        to="/proyek/baru"
        class="ws-btn-cream px-5 py-2.5"
      >
        <i class="fa-solid fa-plus mr-2 text-xs"></i>Proyek Baru
      </RouterLink>
      <RouterLink
        v-else
        to="/langganan"
        class="ws-btn-cream px-5 py-2.5"
      >
        <i class="fa-solid fa-crown mr-2 text-xs text-crimson"></i>Upgrade ke Premium
      </RouterLink>
    </div>

    <div
      v-if="sub.ringkasan"
      class="ws-surface-maroon flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
    >
      <span :class="['font-medium text-ivory/90', sub.proyekPenuh ? '!font-bold !text-ivory' : '']">
        <i class="fa-solid fa-crown mr-2 text-ivory/70"></i>{{ batasInfo }}
      </span>
      <RouterLink
        v-if="!sub.adalahAdmin && !sub.adalahPremium"
        to="/langganan"
        class="text-xs font-semibold uppercase tracking-[0.12em] text-ivory underline hover:text-ivory/80"
      >
        Lihat paket →
      </RouterLink>
    </div>

    <p v-if="pesan" class="rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-check mr-1.5"></i>{{ pesan }}
    </p>
    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <!-- Search Bar -->
    <div class="relative">
      <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-muted"></i>
      <input
        v-model="cari"
        type="search"
        placeholder="Cari proyek, venue, atau tema…"
        class="ws-input pl-10"
      />
    </div>

    <p v-if="sibuk && !daftar.length" class="ws-paper-card p-8 text-center text-muted">Memuat proyek…</p>

    <div v-else-if="tampil.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <ProjectCard v-for="p in tampil" :key="p.id" :proyek="p" @hapus="targetHapus = $event" />
    </div>

    <!-- Clean Empty State -->
    <div
      v-else
      class="ws-paper-card p-12 text-center"
    >
      <p class="font-heading text-2xl font-bold text-burgundy">Belum ada proyek</p>
      <p class="mt-1.5 text-sm text-muted">Buat proyek pertamamu untuk mulai merancang venue.</p>
      <RouterLink
        to="/proyek/baru"
        class="ws-btn-cherry mt-5 inline-flex px-6 py-2.5"
      >
        Buat Proyek
      </RouterLink>
    </div>

    <ConfirmModal
      :tampil="!!targetHapus"
      judul="Hapus proyek?"
      :pesan="targetHapus ? `&quot;${targetHapus.nama_proyek}&quot; beserta seluruh rancangannya akan dihapus permanen.` : ''"
      label-konfirmasi="Ya, Hapus"
      @batal="targetHapus = null"
      @konfirmasi="hapus"
    />
  </section>
</template>
