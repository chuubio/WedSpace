<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { API_URL as API } from '../../config/api'
import { resolveDecorationImageUrl } from '../../utils/mediaUrl'
import { normalisasiRotasi } from '../../utils/layoutBounds'
import {
  BULK_MAX_QUANTITY,
  generateBulkArrangement,
} from '../../utils/bulkArrangement'

const props = defineProps({
  designId: { type: [String, Number], required: true },
  proyek: { type: Object, required: true },
  existingItems: { type: Array, default: () => [] },
  existingElements3D: { type: Array, default: () => [] },
  existingStructures2D: { type: Array, default: () => [] },
  mode: { type: String, default: '2d' }, // '2d' | '3d'
  darkMode: { type: Boolean, default: false },
  placementActive: { type: Boolean, default: false },
  cursorPos: { type: Object, default: null }, // { x, y } in venue cm
})

const emit = defineEmits(['preview', 'applied', 'tutup', 'update:placementActive'])

const auth = useAuthStore()

// Authorized catalog
const katalog = ref([])
const memuatKatalog = ref(false)
const kataCari = ref('')
const filterKategori = ref('Semua')
const selectedDecorationId = ref(null)

// Arrangement parameters
const quantity = ref(50)
const isCustomQuantity = ref(false)
const pattern = ref('two_block') // 'theater' | 'two_block' | 'grid'
const columns = ref(8)
const autoColumns = ref(true)
const spacingX = ref(20)
const spacingY = ref(30)
const aisleWidth = ref(120)
const rotation = ref(0)

// Action state
const menerapkan = ref(false)
const error = ref('')
const currentIdempotencyKey = ref('')

const daftarKategori = computed(() => {
  const set = new Set(['Semua'])
  for (const d of katalog.value) {
    if (d.kategori) set.add(d.kategori)
  }
  return [...set]
})

const katalogTersaring = computed(() => {
  const q = kataCari.value.trim().toLowerCase()
  return katalog.value.filter((d) => {
    if (filterKategori.value !== 'Semua' && d.kategori !== filterKategori.value) return false
    if (!q) return true
    return `${d.nama_dekorasi || ''} ${d.kategori || ''}`.toLowerCase().includes(q)
  })
})

const selectedDecoration = computed(() =>
  katalog.value.find((d) => Number(d.id) === Number(selectedDecorationId.value)) || null
)

const autoRows = computed(() => {
  const qty = Math.max(1, Number(quantity.value) || 1)
  const cols = Math.max(1, Number(columns.value) || 1)
  return Math.ceil(qty / cols)
})

const unitLabel = computed(() => {
  const kat = String(selectedDecoration.value?.kategori || '').trim().toLowerCase()
  return kat || 'objek'
})

const unitPriceText = computed(() => {
  const harga = Number(selectedDecoration.value?.harga || 0)
  return harga > 0 ? `Rp${harga.toLocaleString('id-ID')}` : 'Belum ditetapkan'
})

const estimasiTotalText = computed(() => {
  const harga = Number(selectedDecoration.value?.harga || 0)
  if (harga <= 0) return 'Belum ditetapkan'
  const total = harga * Math.max(1, Number(quantity.value) || 1)
  return `Rp${total.toLocaleString('id-ID')}`
})

function computeSuggestedColumns(qty, pat) {
  const n = Math.max(1, Number(qty) || 1)
  if (pat === 'two_block') {
    const base = Math.ceil(Math.sqrt(n))
    const even = base % 2 === 0 ? base : base + 1
    return Math.max(2, Math.min(n, even))
  }
  return Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n))))
}

function selectPresetQuantity(val) {
  isCustomQuantity.value = false
  quantity.value = val
}

function enableCustomQuantity() {
  isCustomQuantity.value = true
}

watch([quantity, pattern], ([q, p]) => {
  if (autoColumns.value) {
    columns.value = computeSuggestedColumns(q, p)
  }
})

function refreshIdempotencyKey() {
  currentIdempotencyKey.value = `bulk_${props.designId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

const effectiveAnchor = computed(() => {
  if (props.placementActive && props.cursorPos && Number.isFinite(props.cursorPos.x) && Number.isFinite(props.cursorPos.y)) {
    return { anchor: 'custom', startX: Math.round(props.cursorPos.x), startY: Math.round(props.cursorPos.y) }
  }
  return { anchor: 'center', startX: null, startY: null }
})

const previewResult = computed(() => {
  if (!selectedDecoration.value || !props.proyek) return null
  return generateBulkArrangement({
    decoration: selectedDecoration.value,
    quantity: quantity.value,
    pattern: pattern.value,
    columns: columns.value,
    spacingX: spacingX.value,
    spacingY: spacingY.value,
    aisleWidth: aisleWidth.value,
    rotation: rotation.value,
    anchor: effectiveAnchor.value.anchor,
    startX: effectiveAnchor.value.startX,
    startY: effectiveAnchor.value.startY,
    proyek: props.proyek,
    existingItems: props.existingItems,
    existingElements3D: props.existingElements3D,
    existingStructures2D: props.existingStructures2D,
  })
})

watch(
  [previewResult, () => props.placementActive],
  ([res, active]) => {
    refreshIdempotencyKey()
    error.value = ''
    if (active && res && selectedDecoration.value) {
      emit('preview', {
        decoration: selectedDecoration.value,
        placementActive: true,
        layoutParams: {
          quantity: Number(quantity.value),
          pattern: pattern.value,
          columns: Number(columns.value),
          spacingX: Number(spacingX.value),
          spacingY: Number(spacingY.value),
          aisleWidth: Number(aisleWidth.value),
          rotation: normalisasiRotasi(rotation.value),
        },
        ...res,
      })
    } else {
      emit('preview', null)
    }
  },
  { immediate: true }
)

function imgUrl(dek) {
  return resolveDecorationImageUrl(dek)
}

function rotateBy(deltaDeg) {
  rotation.value = normalisasiRotasi(Number(rotation.value || 0) + Number(deltaDeg || 0))
}

function mulaiPratinjau() {
  if (!selectedDecoration.value) return
  error.value = ''
  emit('update:placementActive', true)
}

function hentikanPratinjau() {
  emit('update:placementActive', false)
  emit('preview', null)
}

function batal() {
  emit('update:placementActive', false)
  emit('preview', null)
  emit('tutup')
}

async function muatKatalog() {
  memuatKatalog.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/dekorasi`, { headers: auth.authHeader() })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal memuat katalog dekorasi.')
    const list = Array.isArray(body.data) ? body.data : []
    katalog.value = list
    if (!selectedDecorationId.value && list.length > 0) {
      const kursi = list.find((d) => String(d.kategori || '').toLowerCase() === 'kursi')
      selectedDecorationId.value = (kursi || list[0]).id
    }
    if (props.mode === '3d' && selectedDecorationId.value && !props.placementActive) {
      emit('update:placementActive', true)
    }
  } catch (err) {
    error.value = err.message
  } finally {
    memuatKatalog.value = false
  }
}

async function terapkanKeDenah() {
  if (!selectedDecoration.value || menerapkan.value) return false
  if (!previewResult.value?.valid) {
    error.value = previewResult.value?.warnings?.[0] || 'Posisi susunan tidak valid. Geser ke area lantai yang kosong.'
    return false
  }
  menerapkan.value = true
  error.value = ''
  try {
    const anch = effectiveAnchor.value
    const res = await fetch(`${API}/rancangan/${props.designId}/bulk-arrange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify({
        decoration_id: Number(selectedDecoration.value.id),
        quantity: Number(quantity.value),
        pattern: pattern.value,
        columns: Number(columns.value),
        spacing_x: Number(spacingX.value),
        spacing_y: Number(spacingY.value),
        aisle_width: Number(aisleWidth.value),
        rotation: normalisasiRotasi(rotation.value),
        anchor: anch.anchor,
        start_x: anch.startX,
        start_y: anch.startY,
        idempotency_key: currentIdempotencyKey.value,
      }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(body.pesan || 'Gagal menerapkan Susun Massal ke denah.')
    }
    emit('update:placementActive', false)
    emit('preview', null)
    emit('applied', body)
    emit('tutup')
    return true
  } catch (err) {
    error.value = err.message
    return false
  } finally {
    menerapkan.value = false
  }
}

defineExpose({
  confirmPlacement: terapkanKeDenah,
  rotateBy,
  cancelPreview: hentikanPratinjau,
  getLastError: () => error.value,
})

onMounted(() => {
  columns.value = computeSuggestedColumns(quantity.value, pattern.value)
  muatKatalog()
})

onUnmounted(() => {
  emit('update:placementActive', false)
  emit('preview', null)
})
</script>

<template>
  <aside class="ws-bulk-panel" :class="{ 'is-dark': darkMode }">
    <!-- Header -->
    <div class="ws-bulk-header">
      <div class="ws-bulk-brand-icon" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round">
          <rect x="4" y="4" width="6" height="6" rx="1"></rect>
          <rect x="14" y="4" width="6" height="6" rx="1"></rect>
          <rect x="4" y="14" width="6" height="6" rx="1"></rect>
          <rect x="14" y="14" width="6" height="6" rx="1"></rect>
        </svg>
      </div>
      <div class="min-w-0 flex-1">
        <div class="truncate text-[14px] font-bold leading-tight text-[var(--bp-text)]">Susun Massal</div>
        <div class="truncate text-[11px] text-[var(--bp-muted)]">
          {{ placementActive ? 'Mode penempatan aktif' : `Penataan cepat (${mode.toUpperCase()})` }}
        </div>
      </div>
      <button
        type="button"
        aria-label="Tutup"
        title="Tutup Susun Massal"
        class="ws-bulk-close"
        @click="batal"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
          <path d="M5 5l14 14M19 5L5 19"></path>
        </svg>
      </button>
    </div>

    <!-- Scrollable Body -->
    <div class="ws-bulk-body">
      <!-- Placement Instruction Banner -->
      <div v-if="placementActive" class="ws-bulk-hint">
        <svg class="flex-shrink-0" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8"></circle>
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4"></path>
        </svg>
        <div class="text-[11.5px] leading-[1.45] text-[var(--bp-hint-text)]">
          <b class="text-[var(--bp-accent-text)]">Arahkan kursor ke lantai</b>, lalu klik kiri untuk menempatkan. Esc untuk batal.
        </div>
      </div>

      <!-- Error Banner -->
      <div v-if="error" class="ws-bulk-error">
        <i class="fa-solid fa-circle-exclamation mr-1"></i>{{ error }}
      </div>

      <!-- Putar Pratinjau -->
      <section class="ws-bulk-sec">
        <div class="flex items-center justify-between">
          <div class="ws-bulk-hd">Putar pratinjau</div>
          <div class="ws-bulk-deg-pill">{{ rotation }}°</div>
        </div>
        <div class="grid grid-cols-4 gap-1.5">
          <button
            v-for="deg in [-90, -15, 15, 90]"
            :key="deg"
            type="button"
            class="ws-bulk-rot"
            @click="rotateBy(deg)"
          >
            {{ deg < 0 ? `−${Math.abs(deg)}°` : `+${deg}°` }}
          </button>
        </div>
      </section>

      <!-- 1. Dekorasi Katalog -->
      <section class="ws-bulk-sec">
        <div class="ws-bulk-hd">
          <span class="ws-bulk-num">1</span>
          Dekorasi katalog
        </div>

        <div class="flex gap-1.5">
          <div class="ws-bulk-inp flex-1">
            <svg class="flex-shrink-0 text-[var(--bp-unit)]" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7"></circle>
              <path d="M20 20l-4-4"></path>
            </svg>
            <input
              v-model="kataCari"
              type="text"
              aria-label="Cari"
              placeholder="Cari kursi, meja…"
            />
          </div>
          <div class="ws-bulk-inp w-[86px] flex-shrink-0 !px-2">
            <select v-model="filterKategori" aria-label="Kategori" class="ws-bulk-select">
              <option v-for="kat in daftarKategori" :key="kat" :value="kat">{{ kat }}</option>
            </select>
          </div>
        </div>

        <div v-if="memuatKatalog" class="py-2 text-center text-[11px] text-[var(--bp-muted)]">
          <i class="fa-solid fa-spinner fa-spin mr-1 text-[var(--bp-accent-text)]"></i>Memuat katalog…
        </div>
        <div v-else class="ws-bulk-inp !h-[36px]">
          <select v-model="selectedDecorationId" aria-label="Pilih dekorasi" class="ws-bulk-select">
            <option v-for="d in katalogTersaring" :key="d.id" :value="d.id">
              {{ d.nama_dekorasi }} ({{ d.panjang }}×{{ d.lebar }} cm)
            </option>
          </select>
        </div>

        <div v-if="selectedDecoration" class="ws-bulk-card">
          <div class="ws-bulk-thumb">
            <img
              v-if="imgUrl(selectedDecoration)"
              :src="imgUrl(selectedDecoration)"
              :alt="selectedDecoration.nama_dekorasi"
              class="h-full w-full rounded-[9px] object-cover"
            />
            <svg v-else width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M7 3v9M17 3v9M7 6h10M7 12h10v3H7zM8 15v6M16 15v6"></path>
            </svg>
          </div>
          <div class="min-w-0 flex-1">
            <div class="truncate text-[13px] font-bold text-[var(--bp-text)]">{{ selectedDecoration.nama_dekorasi }}</div>
            <div class="mt-0.5 text-[11px] text-[var(--bp-muted)]">
              {{ selectedDecoration.panjang }}×{{ selectedDecoration.lebar }}×{{ selectedDecoration.tinggi }} cm
            </div>
          </div>
          <div class="flex-shrink-0 text-right text-[11.5px] font-bold text-[var(--bp-accent-text)]">
            {{ unitPriceText }}
          </div>
        </div>
      </section>

      <!-- 2. Jumlah & Pola -->
      <section class="ws-bulk-sec">
        <div class="ws-bulk-hd">
          <span class="ws-bulk-num">2</span>
          Jumlah &amp; pola
        </div>

        <div class="ws-bulk-seg">
          <button
            v-for="preset in [10, 50, 100]"
            :key="preset"
            type="button"
            :class="{ on: !isCustomQuantity && Number(quantity) === preset }"
            @click="selectPresetQuantity(preset)"
          >
            {{ preset }}
          </button>
          <button
            type="button"
            :class="{ on: isCustomQuantity || ![10, 50, 100].includes(Number(quantity)) }"
            @click="enableCustomQuantity"
          >
            Kustom
          </button>
        </div>

        <label v-if="isCustomQuantity || ![10, 50, 100].includes(Number(quantity))" class="ws-bulk-fld">
          Jumlah objek kustom
          <div class="ws-bulk-inp">
            <input
              v-model.number="quantity"
              type="number"
              min="1"
              :max="BULK_MAX_QUANTITY"
            />
            <span>unit</span>
          </div>
        </label>

        <div class="ws-bulk-seg">
          <button
            v-for="opt in [
              { id: 'theater', label: 'Theater' },
              { id: 'two_block', label: 'Dua blok' },
              { id: 'grid', label: 'Grid' },
            ]"
            :key="opt.id"
            type="button"
            :class="{ on: pattern === opt.id }"
            @click="pattern = opt.id"
          >
            {{ opt.label }}
          </button>
        </div>
      </section>

      <!-- 3. Dimensi, Jarak & Sudut -->
      <section class="ws-bulk-sec">
        <div class="ws-bulk-hd">
          <span class="ws-bulk-num">3</span>
          Dimensi, jarak &amp; sudut
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <label class="ws-bulk-fld">
            Objek per baris
            <div class="ws-bulk-inp">
              <input
                v-model.number="columns"
                type="number"
                min="1"
                :max="quantity"
                @input="autoColumns = false"
              />
            </div>
          </label>
          <label class="ws-bulk-fld">
            Jumlah baris (otomatis)
            <div class="ws-bulk-inp ro">
              <input :value="autoRows" type="text" readonly />
            </div>
          </label>
          <label class="ws-bulk-fld">
            Jarak samping
            <div class="ws-bulk-inp">
              <input v-model.number="spacingX" type="number" min="0" max="500" />
              <span>cm</span>
            </div>
          </label>
          <label class="ws-bulk-fld">
            Jarak baris
            <div class="ws-bulk-inp">
              <input v-model.number="spacingY" type="number" min="0" max="500" />
              <span>cm</span>
            </div>
          </label>
          <label v-if="pattern === 'two_block'" class="ws-bulk-fld">
            Lorong tengah
            <div class="ws-bulk-inp">
              <input v-model.number="aisleWidth" type="number" min="40" max="600" />
              <span>cm</span>
            </div>
          </label>
          <label class="ws-bulk-fld">
            Rotasi
            <div class="ws-bulk-inp">
              <input v-model.number="rotation" type="number" min="0" max="359" />
              <span>°</span>
            </div>
          </label>
        </div>
      </section>
    </div>

    <!-- Sticky Footer -->
    <div class="ws-bulk-footer">
      <div class="flex items-center justify-between gap-2 text-[11.5px] text-[var(--bp-muted)]">
        <span class="truncate">
          <b class="text-[var(--bp-text)]">{{ quantity }} {{ unitLabel }}</b> · {{ autoRows }} baris × {{ columns }}
        </span>
        <span class="flex-shrink-0">
          Estimasi <b class="text-[var(--bp-accent-text)]">{{ estimasiTotalText }}</b>
        </span>
      </div>

      <div class="flex gap-2">
        <button
          type="button"
          class="ws-bulk-btn-cancel"
          @click="placementActive ? hentikanPratinjau() : batal()"
        >
          {{ placementActive ? 'Batalkan' : 'Batal' }}
        </button>

        <button
          v-if="!placementActive"
          type="button"
          :disabled="!selectedDecoration"
          class="ws-bulk-btn-primary"
          @click="mulaiPratinjau"
        >
          Pratinjau & Tempatkan
        </button>
        <button
          v-else
          type="button"
          :disabled="menerapkan || !previewResult?.valid"
          class="ws-bulk-btn-primary"
          @click="terapkanKeDenah"
        >
          <i v-if="menerapkan" class="fa-solid fa-spinner fa-spin mr-1"></i>
          Terapkan ke Denah
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
/* Light Mode (Default — Maison Rouge Ivory & Champagne) */
.ws-bulk-panel {
  --bp-bg: #faf6f0;
  --bp-border: #e2cfd3;
  --bp-divider: #ebd9dd;
  --bp-surface: #f4ebe4;
  --bp-surface-border: #dec6cb;
  --bp-surface-hover: #ecdfd6;
  --bp-input-bg: #ffffff;
  --bp-input-border: #dec9ce;
  --bp-footer-bg: #f4ece5;
  --bp-text: #2c0206;
  --bp-heading: #591c25;
  --bp-label: #6d474f;
  --bp-muted: #7a565e;
  --bp-unit: #8e6971;
  --bp-hint-text: #4c1d25;
  --bp-hint-icon: #8f1626;
  --bp-accent-text: #8f1626;
  --bp-seg-bg: #efe4dc;
  --bp-seg-border: #dec6cb;
  --bp-seg-text: #653c44;
  --bp-cancel-bg: #ffffff;
  --bp-cancel-border: #d9bcc2;
  --bp-cancel-text: #4a141d;
  --bp-cancel-hover: #f5e9e4;
  --bp-error-bg: #fef2f2;
  --bp-error-border: #fca5a5;
  --bp-error-text: #991b1b;
  --bp-scroll: rgba(143, 22, 38, 0.22);

  height: 100%;
  width: 100%;
  box-sizing: border-box;
  background: var(--bp-bg);
  border: 1px solid var(--bp-border);
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--bp-text);
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
}

/* Dark Mode (Obsidian Burgundy — Panel Susun Massal reference) */
.ws-bulk-panel.is-dark {
  --bp-bg: #1e0e12;
  --bp-border: #4a1b24;
  --bp-divider: #3a171f;
  --bp-surface: #2a1117;
  --bp-surface-border: #5c1d29;
  --bp-surface-hover: #381720;
  --bp-input-bg: #160a0d;
  --bp-input-border: #432029;
  --bp-footer-bg: #190b0f;
  --bp-text: #fbeff1;
  --bp-heading: #e8c9ce;
  --bp-label: #d2aeb4;
  --bp-muted: #c9a3aa;
  --bp-unit: #b98c94;
  --bp-hint-text: #f6d5da;
  --bp-hint-icon: #ff8d9a;
  --bp-accent-text: #ff9aa6;
  --bp-seg-bg: #160a0d;
  --bp-seg-border: #3c1820;
  --bp-seg-text: #d9b6bc;
  --bp-cancel-bg: #2a1117;
  --bp-cancel-border: #5c1d29;
  --bp-cancel-text: #f6d5da;
  --bp-cancel-hover: #381720;
  --bp-error-bg: rgba(127, 29, 29, 0.45);
  --bp-error-border: rgba(239, 68, 68, 0.45);
  --bp-error-text: #fecdd3;
  --bp-scroll: rgba(255, 154, 166, 0.25);
}

.ws-bulk-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 15px;
  border-bottom: 1px solid var(--bp-divider);
  flex-shrink: 0;
}

.ws-bulk-brand-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #8f1626;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ws-bulk-close {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--bp-input-border);
  background: var(--bp-input-bg);
  color: var(--bp-heading);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.ws-bulk-close:hover {
  background: var(--bp-surface-hover);
  border-color: #8f1626;
}

.ws-bulk-body {
  flex: 1;
  padding: 14px 15px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  overflow-x: hidden;
}

.ws-bulk-body::-webkit-scrollbar {
  width: 5px;
}

.ws-bulk-body::-webkit-scrollbar-thumb {
  background: var(--bp-scroll);
  border-radius: 99px;
}

.ws-bulk-hint {
  display: flex;
  gap: 9px;
  align-items: center;
  background: var(--bp-surface);
  border: 1px solid var(--bp-surface-border);
  border-radius: 12px;
  padding: 10px 11px;
  color: var(--bp-hint-icon);
}

.ws-bulk-error {
  border-radius: 10px;
  border: 1px solid var(--bp-error-border);
  background: var(--bp-error-bg);
  padding: 8px 10px;
  font-size: 11px;
  color: var(--bp-error-text);
}

.ws-bulk-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ws-bulk-hd {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--bp-heading);
  text-transform: uppercase;
}

.ws-bulk-num {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #8f1626;
  color: #fff;
  font-size: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  letter-spacing: 0;
  flex-shrink: 0;
}

.ws-bulk-deg-pill {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--bp-accent-text);
  background: var(--bp-surface);
  border: 1px solid var(--bp-surface-border);
  border-radius: 99px;
  padding: 2px 9px;
}

.ws-bulk-rot {
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--bp-input-border);
  background: var(--bp-input-bg);
  color: var(--bp-text);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.ws-bulk-rot:hover {
  background: var(--bp-surface-hover);
  border-color: #8f1626;
}

.ws-bulk-seg {
  display: flex;
  gap: 4px;
  background: var(--bp-seg-bg);
  border: 1px solid var(--bp-seg-border);
  border-radius: 10px;
  padding: 4px;
}

.ws-bulk-seg button {
  flex: 1;
  height: 32px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--bp-seg-text);
  font-size: 11.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  white-space: nowrap;
  padding: 0 4px;
  transition: background-color 140ms ease, color 140ms ease;
}

.ws-bulk-seg button:hover:not(.on) {
  color: var(--bp-text);
}

.ws-bulk-seg button.on {
  background: #b3192c;
  color: #fff;
}

.ws-bulk-fld {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--bp-label);
  min-width: 0;
}

.ws-bulk-inp {
  display: flex;
  align-items: center;
  height: 36px;
  background: var(--bp-input-bg);
  border: 1px solid var(--bp-input-border);
  border-radius: 9px;
  padding: 0 10px;
  gap: 6px;
  min-width: 0;
  transition: border-color 140ms ease;
}

.ws-bulk-inp:focus-within {
  border-color: #8f1626;
}

.ws-bulk-inp input {
  flex: 1;
  min-width: 0;
  width: 100%;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--bp-text);
  font-size: 13px;
  font-weight: 600;
}

.ws-bulk-inp input::placeholder {
  color: var(--bp-unit);
  font-weight: 400;
}

.ws-bulk-inp span {
  font-size: 10.5px;
  color: var(--bp-unit);
  flex-shrink: 0;
}

.ws-bulk-inp.ro {
  opacity: 0.7;
  border-style: dashed;
}

.ws-bulk-select {
  flex: 1;
  min-width: 0;
  width: 100%;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--bp-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.ws-bulk-select option {
  background: var(--bp-bg);
  color: var(--bp-text);
}

.ws-bulk-card {
  display: flex;
  gap: 10px;
  align-items: center;
  background: var(--bp-surface);
  border: 1px solid var(--bp-surface-border);
  border-radius: 12px;
  padding: 9px 10px;
}

.ws-bulk-thumb {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: var(--bp-input-bg);
  border: 1px solid var(--bp-input-border);
  color: var(--bp-heading);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.ws-bulk-footer {
  padding: 12px 15px 14px;
  border-top: 1px solid var(--bp-divider);
  background: var(--bp-footer-bg);
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex-shrink: 0;
}

.ws-bulk-btn-cancel {
  flex: 1;
  height: 42px;
  border-radius: 11px;
  border: 1px solid var(--bp-cancel-border);
  background: var(--bp-cancel-bg);
  color: var(--bp-cancel-text);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.ws-bulk-btn-cancel:hover {
  background: var(--bp-cancel-hover);
  border-color: #8f1626;
}

.ws-bulk-btn-primary {
  flex: 1.5;
  height: 42px;
  border-radius: 11px;
  border: 0;
  background: #b3192c;
  color: #fff;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 140ms ease, opacity 140ms ease;
}

.ws-bulk-btn-primary:hover:not(:disabled) {
  background: #c91d32;
}

.ws-bulk-btn-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
