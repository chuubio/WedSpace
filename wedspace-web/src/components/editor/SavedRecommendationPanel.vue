<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '../../stores/auth'
import { API_URL as API } from '../../config/api'
import DecorationThumbnail from '../DecorationThumbnail.vue'

const props = defineProps({
  projectId: { type: [String, Number], required: true },
  designId: { type: [String, Number], required: true },
  mode: { type: String, default: '2d' }, // '2d' | '3d'
  darkMode: { type: Boolean, default: false },
})

const emit = defineEmits(['applied', 'tutup'])

const auth = useAuthStore()

const sessions = ref([])
const activeSessionId = ref(null)
const selectedDecIds = ref([])
const memuat = ref(false)
const menerapkan = ref(false)
const error = ref('')
const infoPesan = ref('')

const activeSession = computed(() => {
  if (!sessions.value.length) return null
  return sessions.value.find((s) => Number(s.id) === Number(activeSessionId.value)) || sessions.value[0]
})

const selectableItems = computed(() =>
  (activeSession.value?.rekomendasi || []).filter((it) => it.can_add && !it.applied_via_recommendation)
)

const semuaTerpilih = computed(() =>
  selectableItems.value.length > 0 &&
  selectableItems.value.every((it) => selectedDecIds.value.includes(Number(it.decoration_id)))
)

function formatTanggal(iso) {
  if (!iso) return '-'
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return String(iso)
  }
}

function statusBadge(status) {
  if (status === 'sudah_ditambahkan') {
    return {
      label: 'Sudah ditambahkan',
      cls: props.darkMode
        ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/50'
        : 'bg-emerald-100 text-emerald-800 border border-emerald-300',
    }
  }
  if (status === 'ditambahkan_sebagian') {
    return {
      label: 'Ditambahkan sebagian',
      cls: props.darkMode
        ? 'bg-amber-950/70 text-amber-300 border border-amber-700/50'
        : 'bg-amber-100 text-amber-800 border border-amber-300',
    }
  }
  return {
    label: 'Belum ditambahkan',
    cls: props.darkMode
      ? 'bg-[#352028] text-[#E6D6D9] border border-[#5B3140]'
      : 'bg-champagne text-burgundy border border-burgundy/20',
  }
}

function toThumbnailDekorasi(item) {
  if (!item) return null
  return {
    ...item,
    id: item.decoration_id ?? item.id,
    visibility: item.gambar_signed_url ? 'private' : 'public',
  }
}

function sinkronkanPilihanDefault() {
  const s = activeSession.value
  if (!s) {
    selectedDecIds.value = []
    return
  }
  selectedDecIds.value = (s.rekomendasi || [])
    .filter((it) => it.can_add && !it.applied_via_recommendation)
    .map((it) => Number(it.decoration_id))
}

function pilihSesi(sessionId) {
  activeSessionId.value = sessionId
  infoPesan.value = ''
  error.value = ''
  sinkronkanPilihanDefault()
}

function toggleItem(decId) {
  const id = Number(decId)
  if (selectedDecIds.value.includes(id)) {
    selectedDecIds.value = selectedDecIds.value.filter((x) => x !== id)
  } else {
    selectedDecIds.value = [...selectedDecIds.value, id]
  }
}

function togglePilihSemua() {
  if (semuaTerpilih.value) {
    selectedDecIds.value = []
  } else {
    selectedDecIds.value = selectableItems.value.map((it) => Number(it.decoration_id))
  }
}

async function muatRiwayat() {
  if (!props.projectId) return
  memuat.value = true
  error.value = ''
  try {
    const query = props.designId ? `?design_id=${encodeURIComponent(props.designId)}` : ''
    const res = await fetch(`${API}/rekomendasi/${props.projectId}/riwayat${query}`, {
      headers: auth.authHeader(),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal memuat rekomendasi tersimpan.')
    sessions.value = Array.isArray(body.data) ? body.data : []
    if (sessions.value.length > 0 && !sessions.value.some((s) => Number(s.id) === Number(activeSessionId.value))) {
      activeSessionId.value = sessions.value[0].id
    }
    sinkronkanPilihanDefault()
  } catch (err) {
    error.value = err.message
  } finally {
    memuat.value = false
  }
}

async function terapkanItem(decorationIds, allowDuplicate = false) {
  if (!activeSession.value || !props.designId || menerapkan.value) return
  if (!Array.isArray(decorationIds) || decorationIds.length === 0) {
    error.value = 'Pilih minimal satu dekorasi untuk ditambahkan ke denah.'
    return
  }

  menerapkan.value = true
  error.value = ''
  infoPesan.value = ''
  try {
    const res = await fetch(
      `${API}/rekomendasi/${props.projectId}/riwayat/${activeSession.value.id}/terapkan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
        body: JSON.stringify({
          design_id: Number(props.designId),
          decoration_ids: decorationIds.map(Number),
          allow_duplicate: allowDuplicate,
        }),
      }
    )
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal menambahkan dekorasi dari rekomendasi.')

    const data = body.data || {}
    if (data.session) {
      sessions.value = sessions.value.map((s) =>
        Number(s.id) === Number(data.session.id) ? data.session : s
      )
      sinkronkanPilihanDefault()
    }

    const addedCount = data.added_items?.length || 0
    const dupCount = data.skipped_duplicates?.length || 0
    if (addedCount > 0) {
      infoPesan.value = `${addedCount} dekorasi ditambahkan ke denah${dupCount > 0 ? ` (${dupCount} sudah ada sebelumnya)` : ''}.`
      emit('applied', data)
    } else if (data.already_applied || dupCount > 0) {
      infoPesan.value = 'Dekorasi yang dipilih sudah pernah ditambahkan ke rancangan ini.'
    } else if (data.skipped_unavailable?.length > 0) {
      error.value = data.skipped_unavailable[0]?.alasan || 'Dekorasi tidak dapat ditambahkan ke venue ini.'
    }
  } catch (err) {
    error.value = err.message
  } finally {
    menerapkan.value = false
  }
}

function terapkanTerpilih() {
  terapkanItem(selectedDecIds.value, false)
}

function terapkanSemua() {
  const ids = selectableItems.value.map((it) => Number(it.decoration_id))
  terapkanItem(ids, false)
}

watch(() => [props.projectId, props.designId], muatRiwayat)
onMounted(muatRiwayat)
</script>

<template>
  <aside
    class="flex h-full flex-col text-xs"
    :class="darkMode ? 'bg-[#21151B] text-[#F5EBE8]' : 'bg-ivory text-ink'"
  >
    <!-- Header Drawer -->
    <div
      class="flex items-center justify-between gap-2 border-b px-3.5 py-2.5"
      :class="darkMode ? 'border-[#4D2A37] bg-[#2A1920]' : 'border-burgundy/15 bg-burgundy-deep text-ivory'"
    >
      <div class="flex min-w-0 items-center gap-2">
        <span class="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[2px] bg-[#7E131D] text-ivory">
          <i class="fa-solid fa-bookmark text-[0.6875rem]"></i>
        </span>
        <div class="min-w-0">
          <h3 class="truncate font-heading text-xs font-bold tracking-wide text-ivory">
            Rekomendasi Tersimpan
          </h3>
          <p class="truncate text-[0.625rem] text-ivory/75">
            Riwayat rekomendasi proyek ({{ mode.toUpperCase() }})
          </p>
        </div>
      </div>

      <div class="flex items-center gap-1">
        <button
          type="button"
          class="flex h-6 w-6 items-center justify-center rounded-[2px] text-ivory/80 hover:bg-white/10 hover:text-ivory transition"
          title="Muat ulang riwayat"
          :disabled="memuat"
          @click="muatRiwayat"
        >
          <i class="fa-solid fa-rotate text-[0.625rem]" :class="memuat ? 'fa-spin' : ''"></i>
        </button>
        <button
          type="button"
          class="flex h-6 w-6 items-center justify-center rounded-[2px] text-ivory/80 hover:bg-white/10 hover:text-ivory transition"
          title="Tutup panel"
          @click="$emit('tutup')"
        >
          <i class="fa-solid fa-xmark text-xs"></i>
        </button>
      </div>
    </div>

    <!-- Body -->
    <div class="flex-1 overflow-y-auto p-3 space-y-3">
      <!-- Feedback -->
      <div
        v-if="error"
        class="rounded-[3px] border px-2.5 py-2 text-[0.6875rem]"
        :class="darkMode ? 'border-rose-500/40 bg-rose-950/60 text-rose-200' : 'border-crimson/30 bg-crimson/10 text-crimson'"
      >
        <i class="fa-solid fa-circle-exclamation mr-1"></i>{{ error }}
      </div>

      <div
        v-if="infoPesan"
        class="rounded-[3px] border px-2.5 py-2 text-[0.6875rem]"
        :class="darkMode ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200' : 'border-emerald-300 bg-emerald-50 text-emerald-800'"
      >
        <i class="fa-solid fa-circle-check mr-1"></i>{{ infoPesan }}
      </div>

      <!-- Loading -->
      <div v-if="memuat" class="py-8 text-center text-xs opacity-75">
        <i class="fa-solid fa-spinner fa-spin mr-1.5 text-[#7E131D]"></i>Memuat rekomendasi tersimpan…
      </div>

      <!-- Empty State -->
      <div
        v-else-if="sessions.length === 0"
        class="rounded-[3px] border p-4 text-center space-y-2.5"
        :class="darkMode ? 'border-[#4D2A37] bg-[#2B1B22]' : 'border-burgundy/15 bg-champagne/40'"
      >
        <i class="fa-regular fa-bookmark text-lg text-[#7E131D]"></i>
        <p class="text-xs font-semibold">Belum ada rekomendasi tersimpan</p>
        <p class="text-[0.6875rem] leading-relaxed opacity-75">
          Buat rekomendasi dekorasi AI terlebih dahulu pada halaman Detail Proyek, lalu tambahkan dekorasi yang diinginkan ke denah dari sini.
        </p>
        <RouterLink
          :to="`/proyek/${projectId}`"
          class="inline-flex items-center gap-1.5 rounded-[3px] bg-[#7E131D] px-3 py-1.5 text-[0.6875rem] font-semibold text-ivory hover:bg-[#9A1825] transition"
        >
          <i class="fa-solid fa-wand-magic-sparkles"></i>
          Buka Detail Proyek
        </RouterLink>
      </div>

      <!-- Sessions & Active Session Detail -->
      <template v-else-if="activeSession">
        <!-- Session Selector (if multiple) -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-[0.625rem] font-semibold uppercase tracking-[0.12em] opacity-70">
              Sesi Rekomendasi ({{ sessions.length }})
            </span>
            <span
              class="rounded-[2px] px-1.5 py-0.5 text-[0.6rem] font-semibold"
              :class="statusBadge(activeSession.application_status).cls"
            >
              {{ statusBadge(activeSession.application_status).label }}
            </span>
          </div>

          <select
            :value="activeSession.id"
            class="w-full rounded-[3px] border px-2 py-1.5 text-[0.6875rem] font-medium focus:outline-none"
            :class="darkMode ? 'border-[#5B3140] bg-[#2D1C23] text-[#F5EBE8]' : 'border-burgundy/20 bg-white text-burgundy'"
            @change="pilihSesi(Number($event.target.value))"
          >
            <option v-for="(s, idx) in sessions" :key="s.id" :value="s.id">
              #{{ sessions.length - idx }} • {{ formatTanggal(s.created_at) }} ({{ s.applied_count }}/{{ s.total_items }})
            </option>
          </select>
        </div>

        <!-- Summary -->
        <div
          v-if="activeSession.ringkasan"
          class="rounded-[3px] border px-2.5 py-2 text-[0.6875rem] leading-relaxed"
          :class="darkMode ? 'border-[#4D2A37] bg-[#2B1B22] text-[#E6D6D9]' : 'border-burgundy/12 bg-champagne/50 text-ink'"
        >
          {{ activeSession.ringkasan }}
        </div>

        <!-- Select All Toggle -->
        <div v-if="selectableItems.length > 0" class="flex items-center justify-between pt-0.5">
          <label class="flex cursor-pointer items-center gap-1.5 text-[0.6875rem] font-semibold">
            <input
              type="checkbox"
              :checked="semuaTerpilih"
              class="accent-[#7E131D]"
              @change="togglePilihSemua"
            />
            <span>Pilih semua ({{ selectableItems.length }})</span>
          </label>
          <span class="text-[0.625rem] opacity-70">
            {{ selectedDecIds.length }} dipilih
          </span>
        </div>

        <!-- Decoration List -->
        <ul class="space-y-2">
          <li
            v-for="item in activeSession.rekomendasi"
            :key="item.decoration_id"
            class="rounded-[3px] border p-2.5 transition"
            :class="darkMode
              ? 'border-[#4D2A37] bg-[#2B1B22]'
              : 'border-burgundy/15 bg-white/90'"
          >
            <div class="flex items-start gap-2">
              <input
                v-if="item.can_add && !item.applied_via_recommendation"
                type="checkbox"
                :checked="selectedDecIds.includes(Number(item.decoration_id))"
                class="mt-1 flex-shrink-0 accent-[#7E131D]"
                @change="toggleItem(item.decoration_id)"
              />
              <span
                v-else-if="item.applied_via_recommendation"
                class="mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-[2px] bg-emerald-600 text-[0.5625rem] text-white"
                title="Sudah ditambahkan dari rekomendasi ini"
              >
                <i class="fa-solid fa-check"></i>
              </span>
              <span
                v-else
                class="mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-[2px] bg-neutral-400 text-[0.5625rem] text-white"
                title="Dekorasi tidak lagi tersedia"
              >
                <i class="fa-solid fa-ban"></i>
              </span>

              <!-- Thumbnail -->
              <div
                class="h-10 w-10 flex-shrink-0 overflow-hidden rounded-[2px] border"
                :class="darkMode ? 'border-[#5B3140] bg-[#1E1317]' : 'border-burgundy/15 bg-champagne/40'"
              >
                <DecorationThumbnail :dekorasi="toThumbnailDekorasi(item)" :compact="true" />
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-1">
                  <span class="rounded-[2px] bg-burgundy px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-ivory">
                    {{ item.kategori }}
                  </span>
                  <span class="text-[0.625rem] font-semibold opacity-80">
                    {{ item.jumlah_disarankan }} unit
                  </span>
                </div>

                <p class="mt-1 font-semibold leading-snug">
                  {{ item.nama_dekorasi }}
                </p>

                <p class="mt-0.5 text-[0.625rem] font-medium text-[#7E131D]" :class="darkMode ? '!text-rose-300' : ''">
                  {{ item.harga_belum_ditentukan ? 'Belum ditetapkan' : `Rp${Number(item.harga).toLocaleString('id-ID')}` }}
                </p>

                <p v-if="item.alasan" class="mt-1 text-[0.625rem] leading-relaxed opacity-75">
                  {{ item.alasan }}
                </p>

                <div class="mt-1.5 flex flex-wrap items-center justify-between gap-1">
                  <span
                    v-if="item.applied_via_recommendation"
                    class="text-[0.6rem] font-semibold text-emerald-600"
                    :class="darkMode ? '!text-emerald-400' : ''"
                  >
                    Sudah di denah ({{ item.in_design_count }}×)
                  </span>
                  <span
                    v-else-if="item.in_design_count > 0"
                    class="text-[0.6rem] opacity-70"
                  >
                    Ada {{ item.in_design_count }}× di denah
                  </span>
                  <span v-else class="text-[0.6rem] opacity-65">
                    Belum di denah
                  </span>

                  <button
                    v-if="item.can_add && item.applied_via_recommendation"
                    type="button"
                    :disabled="menerapkan"
                    class="rounded-[2px] border px-1.5 py-0.5 text-[0.6rem] font-semibold transition disabled:opacity-50"
                    :class="darkMode
                      ? 'border-[#5B3140] text-[#F5EBE8] hover:bg-[#3A222B]'
                      : 'border-burgundy/25 text-burgundy hover:bg-champagne'"
                    title="Tambahkan lagi sebagai item baru di denah"
                    @click="terapkanItem([item.decoration_id], true)"
                  >
                    + Tambah Lagi
                  </button>
                  <button
                    v-else-if="item.can_add"
                    type="button"
                    :disabled="menerapkan"
                    class="rounded-[2px] bg-[#7E131D] px-2 py-0.5 text-[0.6rem] font-semibold text-ivory hover:bg-[#9A1825] transition disabled:opacity-50"
                    @click="terapkanItem([item.decoration_id], false)"
                  >
                    Tambahkan ke Denah
                  </button>
                </div>
              </div>
            </div>
          </li>
        </ul>
      </template>
    </div>

    <!-- Footer Actions -->
    <div
      v-if="activeSession && selectableItems.length > 0"
      class="border-t p-3 space-y-1.5"
      :class="darkMode ? 'border-[#4D2A37] bg-[#2A1920]' : 'border-burgundy/15 bg-champagne/40'"
    >
      <button
        type="button"
        :disabled="menerapkan || selectedDecIds.length === 0"
        class="w-full rounded-[3px] bg-[#7E131D] px-3 py-2 text-[0.6875rem] font-semibold text-ivory hover:bg-[#9A1825] transition disabled:opacity-50"
        @click="terapkanTerpilih"
      >
        <i v-if="menerapkan" class="fa-solid fa-spinner fa-spin mr-1.5"></i>
        <i v-else class="fa-solid fa-plus mr-1.5"></i>
        Tambahkan Item Terpilih ({{ selectedDecIds.length }})
      </button>
      <button
        type="button"
        :disabled="menerapkan"
        class="w-full rounded-[3px] border px-3 py-1.5 text-[0.6875rem] font-semibold transition disabled:opacity-50"
        :class="darkMode
          ? 'border-[#5B3140] text-[#F5EBE8] hover:bg-[#3A222B]'
          : 'border-burgundy/25 bg-white text-burgundy hover:bg-champagne'"
        @click="terapkanSemua"
      >
        Tambahkan Semua Dekorasi ({{ selectableItems.length }})
      </button>
    </div>
  </aside>
</template>
