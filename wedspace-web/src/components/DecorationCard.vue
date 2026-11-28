<script setup>
import { computed } from 'vue'
import { useAuthStore } from '../stores/auth'

const props = defineProps({
  dekorasi: { type: Object, required: true },
  mode: { type: String, default: 'komunitas' }, // 'saya' | 'komunitas'
})

defineEmits(['detail', 'edit', 'hapus', 'toggle-visibility'])

const auth = useAuthStore()

function rupiah(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID')
}

function inisial(nama) {
  return (nama || '?').trim().charAt(0).toUpperCase()
}

const urlGambar = computed(() => {
  const d = props.dekorasi
  if (!d?.gambar) return ''
  let url = d.gambar.startsWith('http') ? d.gambar : `http://localhost:3000${d.gambar}`
  // Untuk file privat, tambahkan token autentikasi pemilik agar middleware media backend mengizinkan akses
  if (d.visibility === 'private' && auth?.token) {
    const sep = url.includes('?') ? '&' : '?'
    url += `${sep}token=${encodeURIComponent(auth.token)}`
  }
  return url
})

const adalahAsetPlatform = computed(() => {
  return props.dekorasi.created_by_user_id === null || props.dekorasi.kontributor === 'WedSpace'
})
</script>

<template>
  <article
    class="ws-paper-card ws-paper-card-hover flex flex-col justify-between overflow-hidden"
    :class="{ 'opacity-70': !dekorasi.is_active }"
  >
    <!-- Preview Image Area -->
    <div class="relative block w-full overflow-hidden border-b border-burgundy/15">
      <button
        type="button"
        class="group relative block w-full text-left"
        @click="$emit('detail', dekorasi)"
      >
        <img
          v-if="urlGambar"
          :src="urlGambar"
          :alt="dekorasi.nama_dekorasi"
          class="h-40 w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
        <div
          v-else
          class="flex h-40 items-center justify-center bg-champagne"
        >
          <span class="flex h-14 w-14 items-center justify-center rounded-[3px] bg-ivory font-heading text-2xl font-black text-burgundy">
            {{ inisial(dekorasi.nama_dekorasi) }}
          </span>
        </div>
      </button>

      <!-- Category Tag -->
      <span class="absolute left-2.5 top-2.5 rounded-[2px] bg-burgundy-deep/90 px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-[0.14em] text-ivory">
        {{ dekorasi.kategori }}
      </span>

      <!-- Status Visibilitas Badge (Top Right) -->
      <div class="absolute right-2.5 top-2.5 flex flex-col items-end gap-1">
        <span
          v-if="dekorasi.visibility === 'public'"
          class="rounded-[2px] bg-ivory/95 px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-burgundy"
          title="Dapat dilihat dan digunakan seluruh WO"
        >
          <i class="fa-solid fa-globe mr-1 text-crimson"></i>Public
        </span>
        <span
          v-else
          class="rounded-[2px] bg-burgundy/90 px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-ivory"
          title="Hanya dapat dilihat dan digunakan oleh Anda"
        >
          <i class="fa-solid fa-lock mr-1"></i>Private
        </span>

        <span
          v-if="!dekorasi.is_active"
          class="rounded-[2px] bg-crimson px-2 py-0.5 text-[0.625rem] font-semibold uppercase text-ivory"
        >
          Nonaktif
        </span>
      </div>
    </div>

    <!-- Content Area -->
    <div class="flex flex-1 flex-col justify-between p-4">
      <div>
        <!-- Mode Komunitas: Contributor Tag -->
        <div v-if="mode === 'komunitas'" class="mb-2 flex items-center justify-between gap-2">
          <span
            v-if="adalahAsetPlatform"
            class="inline-flex items-center gap-1 rounded-[2px] bg-champagne px-2 py-0.5 text-[0.68rem] font-semibold text-burgundy"
          >
            <i class="fa-solid fa-certificate text-[0.625rem] text-crimson"></i>WedSpace Platform
          </span>
          <span
            v-else
            class="inline-flex items-center gap-1 truncate text-xs font-medium text-ink/75"
            :title="dekorasi.kontributor"
          >
            <i class="fa-solid fa-user-pen text-crimson"></i>{{ dekorasi.kontributor || 'Kontributor' }}
          </span>

          <span class="text-[0.65rem] font-medium uppercase tracking-[0.12em] text-muted">
            Komunitas
          </span>
        </div>

        <h2 class="font-heading line-clamp-1 text-lg font-bold leading-snug text-burgundy" :title="dekorasi.nama_dekorasi">
          {{ dekorasi.nama_dekorasi }}
        </h2>

        <p class="mt-1 text-xs font-normal text-muted">
          <i class="fa-solid fa-ruler-combined mr-1 text-burgundy/60"></i>
          {{ dekorasi.panjang }} × {{ dekorasi.lebar }} × {{ dekorasi.tinggi }} cm
        </p>

        <p v-if="dekorasi.deskripsi" class="mt-2 line-clamp-2 text-xs leading-relaxed text-ink/75">
          {{ dekorasi.deskripsi }}
        </p>
      </div>

      <!-- Footer Info & Actions -->
      <div class="mt-3.5 border-t border-burgundy/12 pt-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[0.65rem] font-medium uppercase tracking-[0.12em] text-muted">
            {{ mode === 'komunitas' ? 'Harga Referensi' : 'Harga Estimasi' }}
          </span>
          <span class="ws-price-pill">{{ rupiah(dekorasi.harga) }}</span>
        </div>

        <!-- ACTIONS: Mode Katalog Saya -->
        <div v-if="mode === 'saya'" class="mt-3 space-y-2">
          <button
            type="button"
            class="ws-btn-violet flex w-full items-center justify-center gap-1.5 py-1.5 text-xs"
            @click="$emit('toggle-visibility', dekorasi)"
          >
            <i :class="dekorasi.visibility === 'private' ? 'fa-solid fa-arrow-up-from-bracket' : 'fa-solid fa-lock'"></i>
            <span>{{ dekorasi.visibility === 'private' ? 'Bagikan ke Publik' : 'Tarik ke Private' }}</span>
          </button>

          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="ws-btn-paper flex-1 py-1.5 text-xs"
              title="Lihat Detail Lengkap"
              @click="$emit('detail', dekorasi)"
            >
              <i class="fa-solid fa-eye mr-1"></i>Detail
            </button>
            <button
              type="button"
              class="ws-btn-paper flex-1 py-1.5 text-xs"
              title="Edit Informasi Dekorasi"
              @click="$emit('edit', dekorasi)"
            >
              <i class="fa-solid fa-pen mr-1"></i>Edit
            </button>
            <button
              type="button"
              class="ws-btn-paper !border-crimson/40 !text-crimson hover:!bg-crimson hover:!text-ivory px-2.5 py-1.5 text-xs"
              title="Hapus / Nonaktifkan Dekorasi"
              @click="$emit('hapus', dekorasi)"
            >
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>

        <!-- ACTIONS: Mode Katalog Komunitas -->
        <div v-else class="mt-3">
          <button
            type="button"
            class="ws-btn-paper w-full py-2 text-xs uppercase tracking-[0.1em]"
            @click="$emit('detail', dekorasi)"
          >
            <i class="fa-solid fa-circle-info mr-1.5"></i>Lihat Detail
          </button>
        </div>
      </div>
    </div>
  </article>
</template>
