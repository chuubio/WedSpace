<script setup>
import { ref } from 'vue'
import { useAuthStore } from '../../stores/auth'

const props = defineProps({
  designId: { type: [String, Number], required: true },
  structures: { type: Array, default: () => [] },
  panjangVenue: { type: Number, default: 15 }, // meter
  lebarVenue: { type: Number, default: 10 },   // meter
})

const emit = defineEmits(['updated', 'tutup'])

const auth = useAuthStore()
import { API_URL as API } from '../../config/api'

const sibuk = ref(false)
const error = ref('')

const presets = [
  { tipe: 'wall', label: 'Tembok (3m)', panjang: 300, tebal: 15, tinggi: 300, warna: '#EFE7DD', icon: 'fa-border-none' },
  { tipe: 'wall', label: 'Tembok Panjang (5m)', panjang: 500, tebal: 15, tinggi: 300, warna: '#EFE7DD', icon: 'fa-grip-lines' },
  { tipe: 'door', label: 'Pintu Masuk (1.2m)', panjang: 120, tebal: 18, tinggi: 220, warna: '#7F1125', icon: 'fa-door-open' },
  { tipe: 'door', label: 'Pintu Ganda (2m)', panjang: 200, tebal: 18, tinggi: 240, warna: '#7F1125', icon: 'fa-dungeon' },
  { tipe: 'window', label: 'Jendela (1.8m)', panjang: 180, tebal: 15, tinggi: 160, warna: '#D4E4F7', icon: 'fa-window-maximize' },
]

async function tambahStruktur(preset) {
  sibuk.value = true
  error.value = ''
  try {
    const venueW = Math.max(200, props.panjangVenue * 100)
    const venueH = Math.max(200, props.lebarVenue * 100)
    const offset = (props.structures.length % 5) * 30
    const payload = {
      tipe: preset.tipe,
      label: preset.label,
      panjang: Math.min(preset.panjang, venueW),
      tebal: preset.tebal,
      tinggi: preset.tinggi,
      warna: preset.warna,
      posisi_x: Math.max(0, Math.round((venueW - Math.min(preset.panjang, venueW)) / 2)),
      posisi_y: preset.tipe === 'door' ? 0 : Math.min(Math.max(0, venueH - 40), Math.round(venueH * 0.25) + offset),
      rotasi: 0,
    }

    const res = await fetch(`${API}/rancangan/${props.designId}/struktur`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(payload),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal menambahkan struktur.')
    emit('updated', [...props.structures, body.data])
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function ubahStruktur(item, patch) {
  error.value = ''
  try {
    const res = await fetch(`${API}/rancangan/${props.designId}/struktur/${item.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(patch),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal memperbarui struktur.')
    emit(
      'updated',
      props.structures.map((s) => (s.id === item.id ? body.data : s))
    )
  } catch (err) {
    error.value = err.message
  }
}

async function hapusStruktur(item) {
  error.value = ''
  try {
    const res = await fetch(`${API}/rancangan/${props.designId}/struktur/${item.id}`, {
      method: 'DELETE',
      headers: auth.authHeader(),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.pesan || 'Gagal menghapus struktur.')
    }
    emit('updated', props.structures.filter((s) => s.id !== item.id))
  } catch (err) {
    error.value = err.message
  }
}

function labelTipe(tipe) {
  if (tipe === 'door') return 'Pintu'
  if (tipe === 'window') return 'Jendela'
  return 'Tembok'
}
</script>

<template>
  <aside class="flex h-full flex-col overflow-hidden bg-ivory text-ink">
    <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-4 py-2.5 text-ivory">
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-trowel-bricks text-xs text-ivory/80"></i>
        <span class="text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-ivory">Tembok &amp; Pintu</span>
      </div>
      <button
        type="button"
        class="flex h-6 w-6 items-center justify-center rounded-[2px] border border-ivory/25 text-xs text-ivory hover:bg-burgundy-soft"
        title="Tutup Panel"
        @click="$emit('tutup')"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
      <p v-if="error" class="rounded-[2px] bg-crimson/10 px-3 py-2 text-[11px] font-medium text-crimson">
        {{ error }}
      </p>

      <!-- Tambah Cepat -->
      <div class="space-y-2">
        <p class="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">Tambah Elemen Ruangan</p>
        <div class="grid grid-cols-1 gap-1.5">
          <button
            v-for="p in presets"
            :key="p.label"
            type="button"
            :disabled="sibuk"
            class="ws-btn-paper flex items-center justify-between px-3 py-2 text-left text-xs disabled:opacity-50"
            @click="tambahStruktur(p)"
          >
            <span class="flex items-center gap-2">
              <i :class="['fa-solid text-crimson', p.icon]"></i>
              <span>{{ p.label }}</span>
            </span>
            <i class="fa-solid fa-plus text-[10px] text-crimson"></i>
          </button>
        </div>
      </div>

      <!-- Daftar Struktur Terpasang -->
      <div class="space-y-2.5 border-t border-burgundy/15 pt-3">
        <div class="flex items-center justify-between">
          <p class="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">
            Struktur di Venue ({{ structures.length }})
          </p>
        </div>

        <div v-if="structures.length === 0" class="rounded-[3px] bg-champagne/40 p-4 text-center text-[11px] text-muted">
          Belum ada tembok atau pintu tambahan. Pilih preset di atas untuk membentuk ruangan venue.
        </div>

        <div
          v-for="s in structures"
          :key="s.id"
          class="space-y-2 rounded-[3px] bg-champagne/50 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-1.5">
              <span class="rounded-[2px] bg-ivory px-1.5 py-0.5 text-[9px] font-semibold uppercase text-burgundy">
                {{ labelTipe(s.tipe) }}
              </span>
              <span class="font-heading truncate font-bold text-burgundy">{{ s.label }}</span>
            </div>
            <button
              type="button"
              class="text-crimson transition-transform hover:scale-110"
              title="Hapus struktur"
              @click="hapusStruktur(s)"
            >
              <i class="fa-solid fa-trash-can text-xs"></i>
            </button>
          </div>

          <div class="grid grid-cols-2 gap-1.5 text-[10px]">
            <label class="block">
              <span class="font-medium text-muted">X (cm)</span>
              <input
                type="number"
                step="10"
                :value="Math.round(s.posisi_x)"
                class="ws-input mt-0.5 py-1 text-[11px] font-semibold"
                @change="ubahStruktur(s, { posisi_x: Number($event.target.value) })"
              />
            </label>
            <label class="block">
              <span class="font-medium text-muted">Y (cm)</span>
              <input
                type="number"
                step="10"
                :value="Math.round(s.posisi_y)"
                class="ws-input mt-0.5 py-1 text-[11px] font-semibold"
                @change="ubahStruktur(s, { posisi_y: Number($event.target.value) })"
              />
            </label>
            <label class="block">
              <span class="font-medium text-muted">Panjang (cm)</span>
              <input
                type="number"
                min="40"
                step="10"
                :value="Math.round(s.panjang)"
                class="ws-input mt-0.5 py-1 text-[11px] font-semibold"
                @change="ubahStruktur(s, { panjang: Math.max(40, Number($event.target.value)) })"
              />
            </label>
            <label class="block">
              <span class="font-medium text-muted">Tinggi (cm)</span>
              <input
                type="number"
                min="50"
                step="10"
                :value="Math.round(s.tinggi)"
                class="ws-input mt-0.5 py-1 text-[11px] font-semibold"
                @change="ubahStruktur(s, { tinggi: Math.max(50, Number($event.target.value)) })"
              />
            </label>
          </div>

          <div class="flex items-center justify-between gap-2 pt-1">
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="ws-btn-paper px-2 py-0.5 text-[10px]"
                @click="ubahStruktur(s, { rotasi: (Number(s.rotasi || 0) + 90) % 360 })"
              >
                <i class="fa-solid fa-rotate-right mr-1 text-crimson"></i>{{ Math.round(s.rotasi || 0) }}°
              </button>
            </div>
            <label class="flex items-center gap-1 text-[10px] font-medium text-muted">
              <span>Warna</span>
              <input
                type="color"
                :value="s.warna || '#EFE7DD'"
                class="h-6 w-7 cursor-pointer rounded-[2px] border border-burgundy/25 bg-ivory"
                @change="ubahStruktur(s, { warna: $event.target.value })"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>
