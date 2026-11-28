<script setup>
import { computed } from 'vue'
import { useAuthStore } from '../stores/auth'

const props = defineProps({
  tampil: { type: Boolean, default: false },
  dekorasi: { type: Object, default: null },
})

defineEmits(['tutup'])

const auth = useAuthStore()

function rupiah(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID')
}

const urlGambar = computed(() => {
  const d = props.dekorasi
  if (!d?.gambar) return ''
  let url = d.gambar.startsWith('http') ? d.gambar : `http://localhost:3000${d.gambar}`
  if (d.visibility === 'private' && auth?.token) {
    const sep = url.includes('?') ? '&' : '?'
    url += `${sep}token=${encodeURIComponent(auth.token)}`
  }
  return url
})

const adalahAsetPlatform = computed(() => {
  return props.dekorasi?.created_by_user_id === null || props.dekorasi?.kontributor === 'WedSpace'
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="tampil && dekorasi"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      @click.self="$emit('tutup')"
    >
      <div class="ws-paper-card max-h-[90vh] w-full max-w-lg overflow-y-auto">
        <!-- Image Header -->
        <div class="relative border-b border-burgundy/15 bg-champagne">
          <img
            v-if="urlGambar"
            :src="urlGambar"
            :alt="dekorasi.nama_dekorasi"
            class="h-56 w-full object-cover"
          />
          <div
            v-else
            class="flex h-48 items-center justify-center bg-champagne"
          >
            <span class="flex h-16 w-16 items-center justify-center rounded-[3px] bg-ivory font-heading text-3xl font-black text-burgundy">
              {{ (dekorasi.nama_dekorasi || '?').trim().charAt(0).toUpperCase() }}
            </span>
          </div>

          <span class="absolute bottom-3 left-4 rounded-[2px] bg-burgundy-deep/90 px-2.5 py-0.5 text-[0.65rem] font-medium uppercase tracking-[0.14em] text-ivory">
            {{ dekorasi.kategori }}
          </span>

          <span
            v-if="dekorasi.visibility === 'public'"
            class="absolute bottom-3 right-4 rounded-[2px] bg-ivory/95 px-2.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.1em] text-burgundy"
          >
            <i class="fa-solid fa-globe mr-1 text-crimson"></i>Katalog Publik
          </span>
          <span
            v-else
            class="absolute bottom-3 right-4 rounded-[2px] bg-burgundy/90 px-2.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.1em] text-ivory"
          >
            <i class="fa-solid fa-lock mr-1"></i>Katalog Privat
          </span>
        </div>

        <div class="p-6">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="font-heading text-2xl font-black text-burgundy">{{ dekorasi.nama_dekorasi }}</h2>
              <div class="mt-1.5 flex items-center gap-2">
                <span class="text-xs font-medium text-muted">Kontributor:</span>
                <span
                  v-if="adalahAsetPlatform"
                  class="inline-flex items-center gap-1 rounded-[2px] bg-champagne px-2 py-0.5 text-xs font-semibold text-burgundy"
                >
                  <i class="fa-solid fa-certificate text-[0.625rem] text-crimson"></i>WedSpace Platform
                </span>
                <span
                  v-else
                  class="inline-flex items-center gap-1 rounded-[2px] bg-champagne px-2 py-0.5 text-xs font-semibold text-burgundy"
                >
                  <i class="fa-solid fa-user-pen text-[0.625rem] text-crimson"></i>{{ dekorasi.kontributor || 'Wedding Organizer' }}
                </span>
              </div>
            </div>

            <div class="text-right">
              <span class="ws-price-pill text-sm">{{ rupiah(dekorasi.harga) }}</span>
              <p class="mt-1 text-[0.65rem] font-medium uppercase tracking-[0.1em] text-muted">Harga Referensi</p>
            </div>
          </div>

          <div class="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div class="rounded-[3px] bg-champagne/55 p-2.5 text-center">
              <span class="block text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted">Dimensi</span>
              <span class="mt-0.5 block text-xs font-bold text-burgundy">
                {{ dekorasi.panjang }} × {{ dekorasi.lebar }} × {{ dekorasi.tinggi }} cm
              </span>
            </div>
            <div class="rounded-[3px] bg-champagne/55 p-2.5 text-center">
              <span class="block text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted">Visibilitas</span>
              <span class="mt-0.5 block text-xs font-bold uppercase" :class="dekorasi.visibility === 'public' ? 'text-crimson' : 'text-burgundy'">
                {{ dekorasi.visibility }}
              </span>
            </div>
            <div class="col-span-2 rounded-[3px] bg-champagne/55 p-2.5 text-center sm:col-span-1">
              <span class="block text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted">Aset 3D</span>
              <span class="mt-0.5 block text-xs font-bold" :class="dekorasi.model_3d ? 'text-burgundy' : 'text-muted'">
                {{ dekorasi.model_3d ? 'Tersedia' : 'Standar' }}
              </span>
            </div>
          </div>

          <div class="mt-4">
            <h3 class="text-xs font-semibold uppercase tracking-[0.14em] text-burgundy">Deskripsi</h3>
            <p class="mt-1 text-sm leading-relaxed text-ink/80">
              {{ dekorasi.deskripsi || 'Tidak ada deskripsi tambahan untuk item dekorasi ini.' }}
            </p>
          </div>

          <div class="mt-5 flex items-start gap-3 rounded-[3px] bg-champagne/70 p-3.5">
            <i class="fa-solid fa-shapes mt-0.5 text-sm text-crimson"></i>
            <div class="text-xs leading-relaxed text-ink/85">
              <strong class="font-semibold text-burgundy">Dapat Digunakan pada Rancangan:</strong>
              Dekorasi ini tersedia untuk ditambahkan ke rancangan venue pernikahan Anda melalui Workspace 2D &amp; Visualisasi 3D.
            </div>
          </div>

          <button
            type="button"
            class="ws-btn-cherry mt-6 w-full py-2.5"
            @click="$emit('tutup')"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
