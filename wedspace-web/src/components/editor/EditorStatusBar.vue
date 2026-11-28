<script setup>
import { computed } from 'vue'

const props = defineProps({
  panjangVenue: { type: Number, default: 0 },
  lebarVenue: { type: Number, default: 0 },
  zoom: { type: Number, default: 1 },
  gridVisible: { type: Boolean, default: true },
  snapToGrid: { type: Boolean, default: true },
  selectedItem: { type: Object, default: null },
  selectedCount: { type: Number, default: 0 },
  itemCount: { type: Number, default: 0 },
  isDirty: { type: Boolean, default: false },
  isSaving: { type: Boolean, default: false },
})

const zoomPersen = computed(() => `${Math.round(props.zoom * 100)}%`)
</script>

<template>
  <footer class="pointer-events-none absolute inset-x-3.5 bottom-3 z-20 flex justify-center">
    <div class="pointer-events-auto flex max-w-full select-none items-center gap-2.5 sm:gap-3 rounded-[3px] bg-ivory/95 px-3.5 py-1.5 text-[0.6875rem] text-muted shadow-[0_4px_16px_rgba(44,2,6,0.12)] backdrop-blur-md">
      <span class="whitespace-nowrap font-semibold text-burgundy">Venue {{ panjangVenue }}m × {{ lebarVenue }}m</span>
      <span class="hidden text-burgundy/25 sm:inline">|</span>
      <span class="hidden whitespace-nowrap sm:inline">{{ itemCount }} dekorasi</span>

      <template v-if="selectedCount > 1">
        <span class="hidden text-burgundy/25 md:inline">|</span>
        <span class="hidden whitespace-nowrap font-semibold text-[#7E131D] md:inline">{{ selectedCount }} dipilih</span>
      </template>
      <template v-else-if="selectedItem">
        <span class="hidden text-burgundy/25 md:inline">|</span>
        <span class="hidden whitespace-nowrap font-mono text-muted md:inline">
          X:{{ Math.round(selectedItem.posisi_x) }} Y:{{ Math.round(selectedItem.posisi_y) }} · {{ Math.round(selectedItem.rotasi || 0) }}°
        </span>
      </template>
      <template v-else>
        <span class="hidden text-burgundy/25 lg:inline">|</span>
        <span class="hidden whitespace-nowrap text-muted lg:inline">Seret aset ke kanvas · Shift+Klik multi-pilih · Scroll Zoom</span>
      </template>

      <span class="text-burgundy/25">|</span>
      <span class="whitespace-nowrap font-mono font-semibold text-burgundy">{{ zoomPersen }}</span>
    </div>
  </footer>
</template>
