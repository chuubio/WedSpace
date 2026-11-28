<script setup>
import { computed } from 'vue'

const props = defineProps({
  zoom: { type: Number, default: 1.0 },
  gridVisible: { type: Boolean, default: true },
  snapToGrid: { type: Boolean, default: true },
  itemCount: { type: Number, default: 0 },
})

defineEmits(['zoom-in', 'zoom-out', 'zoom-fit', 'zoom-reset', 'toggle-grid', 'toggle-snap'])

const zoomPersen = computed(() => `${Math.round(props.zoom * 100)}%`)
</script>

<template>
  <div class="ws-paper-card flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs">
    <!-- Left: Zoom & View Controls -->
    <div class="flex items-center gap-1.5">
      <span class="mr-1 hidden text-[10px] font-semibold uppercase tracking-wider text-muted sm:inline">
        Tampilan:
      </span>

      <!-- Zoom Out -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-[3px] border border-burgundy/25 bg-ivory font-bold text-burgundy transition-colors hover:bg-champagne"
        title="Perkecil Tampilan (Zoom Out)"
        @click="$emit('zoom-out')"
      >
        <i class="fa-solid fa-minus text-[10px]"></i>
      </button>

      <!-- Zoom Badge -->
      <button
        type="button"
        class="font-heading min-w-[48px] rounded-[3px] border border-burgundy/25 bg-ivory px-2 py-1 text-center text-xs font-bold text-burgundy transition-colors hover:border-burgundy"
        title="Klik untuk Reset Zoom (100%)"
        @click="$emit('zoom-reset')"
      >
        {{ zoomPersen }}
      </button>

      <!-- Zoom In -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-[3px] border border-burgundy/25 bg-ivory font-bold text-burgundy transition-colors hover:bg-champagne"
        title="Perbesar Tampilan (Zoom In)"
        @click="$emit('zoom-in')"
      >
        <i class="fa-solid fa-plus text-[10px]"></i>
      </button>

      <!-- Fit to Venue -->
      <button
        type="button"
        class="flex items-center gap-1 rounded-[3px] border border-burgundy/25 bg-ivory px-2 py-1 text-[11px] font-semibold text-burgundy transition-colors hover:bg-champagne"
        title="Paskan Denah ke Layar (Fit View)"
        @click="$emit('zoom-fit')"
      >
        <i class="fa-solid fa-expand text-[10px] text-crimson"></i>
        <span class="hidden md:inline">Fit</span>
      </button>
    </div>

    <!-- Right: Grid, Snap, & Item Counter -->
    <div class="flex items-center gap-2">
      <!-- Toggle Grid -->
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] font-semibold transition-colors"
        :class="gridVisible
          ? 'border-crimson bg-crimson text-ivory'
          : 'border-burgundy/25 bg-ivory text-muted hover:border-burgundy'"
        title="Tampilkan / Sembunyikan Garis Grid 1 Meter"
        @click="$emit('toggle-grid')"
      >
        <i class="fa-solid fa-border-all text-[10px]"></i>
        <span>Grid: {{ gridVisible ? 'On' : 'Off' }}</span>
      </button>

      <!-- Toggle Snap to Grid -->
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] font-semibold transition-colors"
        :class="snapToGrid
          ? 'border-burgundy bg-burgundy text-ivory'
          : 'border-burgundy/25 bg-ivory text-muted hover:border-burgundy'"
        title="Ratakan Posisi Otomatis ke Titik Grid 10cm"
        @click="$emit('toggle-snap')"
      >
        <i class="fa-solid fa-magnet text-[10px]"></i>
        <span>Snap: {{ snapToGrid ? 'On' : 'Off' }}</span>
      </button>

      <!-- Item Counter -->
      <div class="hidden items-center gap-1 rounded-[2px] border border-burgundy/20 bg-champagne px-2.5 py-0.5 text-[11px] font-semibold text-burgundy sm:flex">
        <span class="text-crimson">{{ itemCount }}</span>
        <span class="text-muted">Item di Canvas</span>
      </div>
    </div>
  </div>
</template>
