<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

const props = defineProps({
  proyek: { type: Object, default: () => ({}) },
  rancangan: { type: Object, default: () => ({}) },
  isDirty: { type: Boolean, default: false },
  isSaving: { type: Boolean, default: false },
  zoom: { type: Number, default: 1.0 },
  gridVisible: { type: Boolean, default: true },
  snapToGrid: { type: Boolean, default: true },
  canUndo: { type: Boolean, default: false },
  canRedo: { type: Boolean, default: false },
  activeToolPanel: { type: String, default: null },
  noteCount: { type: Number, default: 0 },
  themeMode: { type: String, default: 'light' }, // 'light' | 'dark'
})

defineEmits([
  'simpan',
  'kembali',
  'undo',
  'redo',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'zoom-fit',
  'toggle-grid',
  'toggle-snap',
  'toggle-tool-panel',
  'toggle-theme',
])

const zoomPersen = computed(() => `${Math.round(props.zoom * 100)}%`)
</script>

<template>
  <header class="pointer-events-none flex w-full items-center justify-between gap-2 xl:gap-3">
    <!-- 1. Kartu Kiri Atas Terpisah: Kembali, Nama Rancangan & Status Simpan -->
    <button
      type="button"
      class="pointer-events-auto group relative flex h-10 w-10 md:h-11 md:w-auto xl:h-12 md:max-w-[145px] lg:max-w-[175px] xl:max-w-[210px] flex-shrink-0 items-center justify-center md:justify-start gap-2 rounded-[4px] bg-ivory/95 md:px-2.5 xl:px-3 text-left shadow-[0_6px_20px_rgba(44,2,6,0.14)] backdrop-blur-md hover:bg-ivory transition"
      :title="`Kembali ke Detail Proyek (${proyek?.nama_proyek || 'Proyek Venue'}) — ${isDirty ? 'Belum disimpan' : 'Tersimpan'}`"
      @click="$emit('kembali')"
    >
      <span class="relative flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-[3px] border border-burgundy/15 bg-champagne text-burgundy group-hover:bg-crimson group-hover:text-ivory transition">
        <i class="fa-solid fa-house text-[0.6875rem] xl:text-xs"></i>
        <span
          class="md:hidden absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-ivory"
          :class="isDirty ? 'bg-[#7E131D]' : 'bg-emerald-600'"
        ></span>
      </span>
      <div class="hidden md:block min-w-0 leading-tight">
        <p class="truncate text-[0.6875rem] xl:text-xs font-semibold text-burgundy">
          {{ rancangan?.nama_rancangan || 'Workspace 2D' }}
        </p>
        <div class="mt-0.5 flex items-center gap-1">
          <span
            class="h-1.5 w-1.5 flex-shrink-0 rounded-full"
            :class="isDirty ? 'bg-[#7E131D]' : 'bg-emerald-600'"
          ></span>
          <span
            class="truncate text-[0.625rem] font-semibold"
            :class="isDirty ? 'text-[#7E131D]' : 'text-emerald-700'"
          >
            {{ isDirty ? 'Belum disimpan' : 'Tersimpan' }}
          </span>
        </div>
      </div>
    </button>

    <!-- 2. Floating Sharp Toolbar Tengah: Alat 2D + Catatan + Rekomendasi + Estimasi + Simpan + Switch Tema -->
    <div class="pointer-events-auto mx-auto flex h-10 md:h-11 xl:h-12 max-w-full min-w-0 items-center gap-0.5 xl:gap-1 overflow-x-auto overflow-y-hidden rounded-[4px] bg-ivory/95 px-1.5 sm:px-2 xl:px-2.5 shadow-[0_6px_20px_rgba(44,2,6,0.14)] backdrop-blur-md">
      <!-- Undo / Redo -->
      <button
        type="button"
        :disabled="!canUndo"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs text-burgundy hover:bg-champagne disabled:opacity-35 transition"
        title="Urungkan (Ctrl+Z)"
        @click="$emit('undo')"
      >
        <i class="fa-solid fa-rotate-left"></i>
      </button>
      <button
        type="button"
        :disabled="!canRedo"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs text-burgundy hover:bg-champagne disabled:opacity-35 transition"
        title="Ulangi (Ctrl+Y)"
        @click="$emit('redo')"
      >
        <i class="fa-solid fa-rotate-right"></i>
      </button>

      <div class="mx-0.5 h-4 w-px flex-shrink-0 bg-burgundy/20"></div>

      <!-- Zoom Controls -->
      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs text-burgundy hover:bg-champagne transition"
        title="Perkecil (Zoom Out)"
        @click="$emit('zoom-out')"
      >
        <i class="fa-solid fa-minus"></i>
      </button>
      <button
        type="button"
        class="h-7 xl:h-8 min-w-[40px] flex-shrink-0 rounded-[3px] px-1.5 text-[0.6875rem] xl:text-xs font-semibold text-burgundy hover:bg-champagne transition"
        title="Reset Zoom ke 100%"
        @click="$emit('zoom-reset')"
      >
        {{ zoomPersen }}
      </button>
      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs text-burgundy hover:bg-champagne transition"
        title="Perbesar (Zoom In)"
        @click="$emit('zoom-in')"
      >
        <i class="fa-solid fa-plus"></i>
      </button>
      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs text-burgundy hover:bg-champagne transition"
        title="Paskan ke Layar (Fit to Screen)"
        @click="$emit('zoom-fit')"
      >
        <i class="fa-solid fa-expand"></i>
      </button>

      <div class="mx-0.5 h-4 w-px flex-shrink-0 bg-burgundy/20"></div>

      <!-- Grid & Snap -->
      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs transition"
        :class="gridVisible ? 'bg-champagne text-[#7E131D] ring-1 ring-burgundy/25' : 'text-muted hover:bg-champagne'"
        title="Tampilkan / Sembunyikan Grid"
        @click="$emit('toggle-grid')"
      >
        <i class="fa-solid fa-border-all"></i>
      </button>
      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs transition"
        :class="snapToGrid ? 'bg-champagne text-[#7E131D] ring-1 ring-burgundy/25' : 'text-muted hover:bg-champagne'"
        title="Snap to Grid (10 cm)"
        @click="$emit('toggle-snap')"
      >
        <i class="fa-solid fa-magnet"></i>
      </button>

      <!-- Switch 2D / 3D -->
      <span class="flex h-7 xl:h-8 flex-shrink-0 items-center justify-center rounded-[3px] bg-[#7E131D] px-2 text-[0.6875rem] xl:text-xs font-semibold text-ivory">
        2D
      </span>
      <RouterLink
        v-if="rancangan?.id"
        :to="`/rancangan/${rancangan.id}/3d`"
        class="flex h-7 xl:h-8 flex-shrink-0 items-center justify-center rounded-[3px] px-2 text-[0.6875rem] xl:text-xs font-semibold text-muted hover:bg-champagne hover:text-burgundy transition"
        title="Buka Workspace 3D"
      >
        3D
      </RouterLink>

      <div class="mx-0.5 h-4 w-px flex-shrink-0 bg-burgundy/20"></div>

      <!-- Catatan WO, Rekomendasi Tersimpan, Estimasi, Simpan -->
      <button
        type="button"
        class="relative flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs transition"
        :class="activeToolPanel === 'notes' ? 'bg-champagne text-[#7E131D] ring-1 ring-burgundy/25' : 'text-burgundy hover:bg-champagne'"
        title="Catatan WO"
        @click="$emit('toggle-tool-panel', 'notes')"
      >
        <i class="fa-solid fa-note-sticky"></i>
        <span
          v-if="noteCount > 0"
          class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-[2px] bg-[#7E131D] px-1 text-[0.5625rem] font-bold text-ivory"
        >
          {{ noteCount }}
        </span>
      </button>

      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs transition"
        :class="activeToolPanel === 'recommendations' ? 'bg-[#7E131D] text-ivory' : 'text-burgundy hover:bg-champagne'"
        title="Rekomendasi Tersimpan"
        aria-label="Rekomendasi Tersimpan"
        @click="$emit('toggle-tool-panel', 'recommendations')"
      >
        <i class="fa-solid fa-bookmark"></i>
      </button>

      <button
        type="button"
        class="flex h-7 w-7 xl:h-8 xl:w-8 flex-shrink-0 items-center justify-center rounded-[3px] text-[0.6875rem] xl:text-xs transition"
        :class="activeToolPanel === 'bulk' ? 'bg-[#7E131D] text-ivory' : 'text-burgundy hover:bg-champagne'"
        title="Susun Massal"
        aria-label="Susun Massal"
        @click="$emit('toggle-tool-panel', 'bulk')"
      >
        <i class="fa-solid fa-table-cells"></i>
      </button>

      <RouterLink
        v-if="rancangan?.id"
        :to="`/rancangan/${rancangan.id}/estimasi`"
        class="flex h-7 xl:h-8 flex-shrink-0 items-center gap-1.5 rounded-[3px] px-1.5 xl:px-2 text-[0.6875rem] xl:text-xs font-medium text-burgundy hover:bg-champagne hover:text-[#7E131D] transition"
        title="Lihat Estimasi Biaya"
      >
        <i class="fa-solid fa-receipt text-[#7E131D]"></i>
        <span class="hidden xl:inline">Estimasi</span>
      </RouterLink>

      <button
        type="button"
        :disabled="isSaving"
        class="ml-0.5 flex h-7 xl:h-8 flex-shrink-0 items-center gap-1.5 rounded-[3px] bg-[#7E131D] px-2.5 xl:px-3 text-[0.6875rem] xl:text-xs font-semibold text-ivory hover:bg-[#9A1825] transition disabled:opacity-60"
        title="Simpan Rancangan 2D (Ctrl+S)"
        @click="$emit('simpan')"
      >
        <i v-if="isSaving" class="fa-solid fa-circle-notch fa-spin text-[0.6875rem] xl:text-xs"></i>
        <i v-else class="fa-solid fa-floppy-disk text-[0.6875rem] xl:text-xs"></i>
        <span class="hidden lg:inline">{{ isSaving ? 'Menyimpan…' : 'Simpan' }}</span>
      </button>

      <div class="mx-0.5 h-4 w-px flex-shrink-0 bg-burgundy/20"></div>

      <!-- Switch Mode Terang / Gelap -->
      <button
        type="button"
        role="switch"
        :aria-checked="themeMode === 'dark'"
        aria-label="Ganti Mode Terang atau Gelap"
        class="ws2d-theme-switch flex h-7 xl:h-8 flex-shrink-0 items-center gap-1 rounded-[3px] px-1.5 transition hover:bg-champagne/70"
        :title="themeMode === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'"
        @click="$emit('toggle-theme')"
      >
        <i
          class="fa-regular fa-sun text-[0.6875rem] transition-colors"
          :class="themeMode === 'light' ? 'text-amber-600' : 'text-muted'"
        ></i>
        <span
          class="relative inline-flex h-4 w-7 items-center rounded-full transition-colors"
          :class="themeMode === 'dark' ? 'bg-[#7E131D]' : 'bg-burgundy/25'"
        >
          <span
            class="inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform duration-200"
            :class="themeMode === 'dark' ? 'translate-x-3.5' : 'translate-x-0.5'"
          ></span>
        </span>
        <i
          class="fa-regular fa-moon text-[0.6875rem] transition-colors"
          :class="themeMode === 'dark' ? 'text-ivory' : 'text-muted'"
        ></i>
      </button>
    </div>

    <!-- Spacer kanan transparan agar toolbar seimbang di tengah pada layar ekstra lebar -->
    <div class="hidden 2xl:block w-[160px] flex-shrink-0"></div>
  </header>
</template>
