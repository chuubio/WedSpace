<script setup>
import { onMounted, onUnmounted } from 'vue'

const props = defineProps({
  tampil: { type: Boolean, default: false },
  judul: { type: String, default: 'Perubahan Belum Disimpan' },
  pesan: {
    type: String,
    default: 'Ada perubahan pada rancangan yang belum disimpan. Jika kamu keluar sekarang, perubahan tersebut akan hilang.',
  },
  labelWorkspace: { type: String, default: 'Workspace 3D' },
  bisaSimpan: { type: Boolean, default: true },
  menyimpan: { type: Boolean, default: false },
})

const emit = defineEmits(['batal', 'keluar', 'simpan-keluar'])

function onKeyDown(e) {
  if (props.tampil && e.key === 'Escape' && !props.menyimpan) {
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
        aria-labelledby="ws-unsaved-title"
        class="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
        @click.self="!menyimpan && $emit('batal')"
      >
        <div class="ws-paper-card relative w-full max-w-[400px] overflow-hidden">
          <div class="border-b border-burgundy/12 bg-burgundy-deep px-5 py-3">
            <p class="text-[0.65rem] font-medium uppercase tracking-[0.18em] text-ivory/80">
              {{ labelWorkspace }}
            </p>
          </div>
          <div class="px-6 py-5">
            <h2 id="ws-unsaved-title" class="font-heading text-xl font-bold leading-snug text-burgundy">
              {{ judul }}
            </h2>
            <p class="mt-2 text-sm leading-relaxed text-muted">
              {{ pesan }}
            </p>

            <div class="mt-6 space-y-2.5">
              <button
                v-if="bisaSimpan"
                type="button"
                :disabled="menyimpan"
                class="ws-btn-cherry w-full gap-1.5 py-2.5 text-xs disabled:opacity-60"
                @click="$emit('simpan-keluar')"
              >
                <i v-if="menyimpan" class="fa-solid fa-circle-notch fa-spin"></i>
                <i v-else class="fa-solid fa-floppy-disk"></i>
                <span>{{ menyimpan ? 'Menyimpan Perubahan…' : 'Simpan & Keluar' }}</span>
              </button>

              <div class="flex gap-2.5">
                <button
                  type="button"
                  :disabled="menyimpan"
                  class="ws-btn-paper flex-1 py-2 text-xs disabled:opacity-60"
                  @click="$emit('batal')"
                >
                  Tetap di Sini
                </button>
                <button
                  type="button"
                  :disabled="menyimpan"
                  class="ws-btn-violet flex-1 py-2 text-xs disabled:opacity-60"
                  @click="$emit('keluar')"
                >
                  Keluar Tanpa Simpan
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
