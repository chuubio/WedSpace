<script setup>
import { onMounted, onUnmounted } from 'vue'

const props = defineProps({
  tampil: { type: Boolean, default: false },
  judul: { type: String, default: 'Kamu yakin?' },
  pesan: { type: String, default: '' },
  labelKonfirmasi: { type: String, default: 'Ya' },
  labelBatal: { type: String, default: 'Batal' },
  badge: { type: String, default: 'Konfirmasi' },
})

const emit = defineEmits(['batal', 'konfirmasi'])

function onKeyDown(e) {
  if (props.tampil && e.key === 'Escape') {
    emit('batal')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="tampil"
        role="dialog"
        aria-modal="true"
        class="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
        @click.self="$emit('batal')"
      >
        <div class="ws-paper-card relative w-full max-w-[380px] overflow-hidden">
          <div class="border-b border-burgundy/12 bg-burgundy-deep px-5 py-3">
            <p class="text-[0.65rem] font-medium uppercase tracking-[0.18em] text-ivory/80">
              {{ badge }}
            </p>
          </div>
          <div class="px-6 py-5">
            <h2 class="font-heading text-xl font-bold leading-snug text-burgundy">
              {{ judul }}
            </h2>
            <p v-if="pesan" class="mt-2 text-sm leading-relaxed text-muted">
              {{ pesan }}
            </p>

            <div class="mt-6 flex gap-2.5">
              <button
                type="button"
                class="ws-btn-paper flex-1 py-2.5 text-xs"
                @click="$emit('batal')"
              >
                {{ labelBatal }}
              </button>
              <button
                type="button"
                class="ws-btn-cherry flex-1 py-2.5 text-xs"
                @click="$emit('konfirmasi')"
              >
                {{ labelKonfirmasi }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
