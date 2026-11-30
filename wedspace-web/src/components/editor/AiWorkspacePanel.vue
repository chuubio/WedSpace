<script setup>
import { ref } from 'vue'
import { useAuthStore } from '../../stores/auth'

const props = defineProps({
  designId: { type: [String, Number], required: true },
  mode: { type: String, default: '2d' }, // '2d' | '3d'
})

const emit = defineEmits(['applied', 'tutup'])

const auth = useAuthStore()
const API = 'http://localhost:3000/api'

const promptText = ref('')
const allowCustom = ref(true)
const sibuk = ref(false)
const error = ref('')
const riwayat = ref([])

const contohPrompt = [
  'Tambahkan photobooth floral di pojok kanan depan',
  'Tambahkan 4 meja bundar tamu di area tengah',
  'Buatkan pintu masuk utama di bagian depan',
  'Tambahkan tembok partisi di sisi kiri ruangan',
  'Tambahkan welcome sign kayu di dekat pintu masuk',
]

async function kirimPrompt(teksOpsional = null) {
  const prompt = (teksOpsional ?? promptText.value).trim()
  if (!prompt) {
    error.value = 'Tuliskan permintaan aset untuk AI terlebih dahulu.'
    return
  }

  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/rancangan/${props.designId}/ai-asset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify({
        prompt,
        allow_custom: allowCustom.value,
        mode: props.mode,
      }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'AI gagal memproses permintaan.')

    riwayat.value.unshift({
      id: Date.now(),
      prompt,
      ringkasan: body.data?.ringkasan || 'Permintaan berhasil diterapkan.',
      aksi: body.data?.aksi_diterapkan || [],
      sumber: body.data?.sumber_ai || 'ai',
    })
    promptText.value = ''
    emit('applied', body.data?.rancangan)
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}
</script>

<template>
  <aside class="flex h-full flex-col overflow-hidden bg-ivory text-ink">
    <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-4 py-2.5 text-ivory">
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-wand-magic-sparkles text-xs text-ivory/80"></i>
        <span class="text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-ivory">AI Workspace {{ mode.toUpperCase() }}</span>
      </div>
      <button
        type="button"
        class="flex h-6 w-6 items-center justify-center rounded-[2px] border border-ivory/25 text-xs text-ivory hover:bg-burgundy-soft"
        title="Tutup AI Assistant"
        @click="$emit('tutup')"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
      <div class="rounded-[3px] bg-champagne/60 p-3 text-xs leading-relaxed text-ink">
        <strong class="font-semibold text-crimson">AI Penambah Aset &amp; Struktur:</strong> Ketik kebutuhan dekorasi, tembok, atau pintu. AI akan memilih dari katalog WedSpace atau membuat aset custom baru ke <em>Katalog Saya</em> lalu menempatkannya ke denah.
      </div>

      <form class="space-y-2.5" @submit.prevent="kirimPrompt()">
        <p v-if="error" class="rounded-[2px] bg-crimson/10 px-2.5 py-1.5 text-xs font-medium text-crimson">
          {{ error }}
        </p>

        <textarea
          v-model="promptText"
          rows="3"
          placeholder="Contoh: Tambahkan 2 meja prasmanan di sisi kanan dan 1 photobooth bunga rustic..."
          class="ws-input text-xs"
          :disabled="sibuk"
        ></textarea>

        <label class="flex cursor-pointer items-center gap-2 text-xs font-medium text-burgundy">
          <input v-model="allowCustom" type="checkbox" class="accent-crimson" />
          <span>Izinkan AI membuat aset custom ke Katalog Saya jika belum ada</span>
        </label>

        <button
          type="submit"
          :disabled="sibuk"
          class="ws-btn-cherry w-full py-2 text-xs uppercase tracking-[0.08em] disabled:opacity-60"
        >
          <i v-if="sibuk" class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>
          <i v-else class="fa-solid fa-sparkles mr-1.5"></i>
          <span>{{ sibuk ? 'AI Sedang Menata…' : 'Tambahkan dengan AI' }}</span>
        </button>
      </form>

      <!-- Prompt Cepat -->
      <div class="space-y-1.5">
        <p class="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">Contoh Perintah Cepat</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="c in contohPrompt"
            :key="c"
            type="button"
            :disabled="sibuk"
            class="rounded-[2px] bg-champagne/55 px-2.5 py-1 text-left text-[0.6875rem] font-medium text-burgundy transition-colors hover:bg-champagne disabled:opacity-50"
            @click="kirimPrompt(c)"
          >
            {{ c }}
          </button>
        </div>
      </div>

      <!-- Riwayat Aksi AI -->
      <div v-if="riwayat.length > 0" class="space-y-2 border-t border-burgundy/15 pt-3">
        <p class="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">Aksi AI Terbaru</p>
        <div
          v-for="r in riwayat"
          :key="r.id"
          class="space-y-1.5 rounded-[3px] bg-champagne/50 p-3"
        >
          <p class="font-semibold text-burgundy">“{{ r.prompt }}”</p>
          <p class="text-xs text-muted">{{ r.ringkasan }}</p>
          <ul v-if="r.aksi.length" class="space-y-1 pt-1">
            <li
              v-for="(a, idx) in r.aksi"
              :key="idx"
              class="rounded-[2px] bg-ivory px-2 py-1 text-[0.6875rem]"
            >
              <span class="font-semibold text-crimson">
                {{
                  a.jenis === 'create_and_add'
                    ? '[Custom Baru]'
                    : a.jenis === 'add_structure'
                    ? '[Struktur]'
                    : '[Katalog]'
                }}
              </span>
              <span class="ml-1 font-semibold text-burgundy">{{ a.nama }}</span>
              <span v-if="a.jumlah > 1" class="text-muted"> (×{{ a.jumlah }})</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </aside>
</template>
