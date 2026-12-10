<script setup>
import { onMounted, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useAiGenerationStore } from '../stores/aiGeneration'
import AiGenerationPreviewModal from './AiGenerationPreviewModal.vue'

const auth = useAuthStore()
const aiStore = useAiGenerationStore()

watch(
  () => auth.sudahLogin,
  (loggedIn) => {
    if (loggedIn && auth.user?.role === 'wo') {
      aiStore.fetchJobs({ silent: true })
    } else {
      aiStore.reset()
    }
  }
)

onMounted(() => {
  if (auth.sudahLogin && auth.user?.role === 'wo') {
    aiStore.fetchJobs({ silent: true })
  }
})
</script>

<template>
  <template v-if="auth.sudahLogin && auth.user?.role === 'wo'">
    <!-- Compact Global Generation Status Indicator (persists across all routes & workspaces) -->
    <div
      v-if="aiStore.jobs.length > 0"
      class="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2"
    >
      <!-- Expandable Job List Drawer -->
      <div
        v-if="aiStore.drawerOpen"
        class="w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-burgundy/25 bg-ivory shadow-2xl"
      >
        <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-3.5 py-2.5 text-ivory">
          <span class="text-xs font-bold">
            <i class="fa-solid fa-wand-magic-sparkles mr-1.5 text-rose-300"></i>
            Generasi Dekorasi AI
          </span>
          <button type="button" class="text-ivory/80 hover:text-ivory" @click="aiStore.drawerOpen = false">
            <i class="fa-solid fa-xmark text-xs"></i>
          </button>
        </div>

        <div class="max-h-72 divide-y divide-burgundy/10 overflow-y-auto text-xs">
          <div
            v-for="job in aiStore.jobs.slice(0, 8)"
            :key="job.job_id"
            class="space-y-1.5 p-3"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="line-clamp-1 font-semibold text-burgundy">
                {{ job.resolved_spec?.nama_dekorasi || job.prompt }}
              </p>
              <span
                class="flex-shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :class="job.status === 'completed_review'
                  ? 'bg-emerald-100 text-emerald-800'
                  : job.status === 'failed'
                    ? 'bg-rose-100 text-crimson'
                    : ['queued', 'processing', 'validating'].includes(job.status)
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-champagne text-muted'"
              >
                {{ job.status_label }}
              </span>
            </div>

            <p v-if="job.error_message" class="text-[10.5px] text-crimson">{{ job.error_message }}</p>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-if="job.status === 'completed_review'"
                type="button"
                class="rounded bg-crimson px-2.5 py-1 text-[10.5px] font-semibold text-ivory hover:bg-crimson-dark transition"
                @click="aiStore.openPreview(job.job_id); aiStore.drawerOpen = false"
              >
                Lihat Pratinjau
              </button>
              <button
                v-if="['queued', 'processing'].includes(job.status)"
                type="button"
                class="rounded border border-burgundy/20 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-burgundy hover:bg-champagne transition"
                @click="aiStore.cancelJob(job.job_id)"
              >
                Batalkan
              </button>
              <button
                v-if="job.status === 'failed'"
                type="button"
                class="rounded border border-crimson/30 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-crimson hover:bg-crimson/10 transition"
                @click="aiStore.retryJob(job)"
              >
                Coba Lagi
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Compact Pill Button -->
      <button
        type="button"
        data-testid="ai-generation-status-pill"
        class="flex items-center gap-2 rounded-full border border-burgundy/25 bg-burgundy-deep px-3.5 py-2 text-xs font-semibold text-ivory shadow-lg hover:bg-crimson transition"
        @click="aiStore.drawerOpen = !aiStore.drawerOpen"
      >
        <i
          class="fa-solid"
          :class="aiStore.activeCount > 0 ? 'fa-circle-notch fa-spin text-amber-300' : 'fa-wand-magic-sparkles text-rose-300'"
        ></i>
        <span>
          Generate Dekorasi
          <template v-if="aiStore.badgeCount > 0">({{ aiStore.badgeCount }})</template>
        </span>
      </button>
    </div>

    <!-- Global Preview & Approval Modal -->
    <AiGenerationPreviewModal />
  </template>
</template>
