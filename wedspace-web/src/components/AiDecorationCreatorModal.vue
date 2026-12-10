<script setup>
import { ref, computed, watch } from 'vue'
import { useAiGenerationStore } from '../stores/aiGeneration'

const props = defineProps({
  tampil: { type: Boolean, default: false },
})

const emit = defineEmits(['tutup', 'submitted'])

const aiStore = useAiGenerationStore()

const prompt = ref('')
const namaDekorasi = ref('')
const kategori = ref('')
const panjang = ref('')
const lebar = ref('')
const tinggi = ref('')
const warnaUtama = ref('')
const material = ref('')
const gaya = ref('')
const requestedMethod = ref('auto') // 'auto' | 'parametric' | 'text_to_3d'

const submitting = ref(false)
const error = ref('')

const KATEGORI_OPTIONS = [
  '',
  'Pelaminan',
  'Backdrop',
  'Photobooth',
  'Meja',
  'Kursi',
  'Sofa',
  'Bunga',
  'Lighting',
  'Karpet',
  'Welcome Sign',
  'Aksesoris',
]

const textTo3dConfigured = computed(() => Boolean(aiStore.providerInfo?.text_to_3d?.configured))

const methodDescription = computed(() => {
  if (requestedMethod.value === 'parametric') {
    return 'Menggunakan generator 3D parametrik lokal (cepat, dimensi akurat, cocok untuk kursi, meja, sofa, pelaminan, backdrop, photobooth, karpet, bunga, lampu).'
  }
  if (requestedMethod.value === 'text_to_3d') {
    return textTo3dConfigured.value
      ? 'Menggunakan layanan AI Text-to-3D untuk bentuk organik/ukiran khusus. Proses berjalan di latar belakang.'
      : 'Text-to-3D eksternal belum dikonfigurasi di server. Gunakan Otomatis atau Parametrik untuk hasil cepat.'
  }
  return 'Otomatis memilih Parametrik 3D Lokal untuk dekorasi standar dan Text-to-3D hanya jika bentuk membutuhkan geometri organik/ukiran khusus.'
})

watch(
  () => props.tampil,
  (open) => {
    if (open) {
      error.value = ''
      aiStore.fetchProviderInfo()
    }
  }
)

function tutup() {
  if (submitting.value) return
  emit('tutup')
}

async function submit() {
  error.value = ''
  if (prompt.value.trim().length < 5) {
    error.value = 'Tuliskan deskripsi dekorasi minimal 5 karakter.'
    return
  }
  submitting.value = true
  try {
    const res = await aiStore.submitJob({
      prompt: prompt.value.trim(),
      requested_method: requestedMethod.value,
      nama_dekorasi: namaDekorasi.value.trim() || undefined,
      kategori: kategori.value || undefined,
      panjang: panjang.value ? Number(panjang.value) : undefined,
      lebar: lebar.value ? Number(lebar.value) : undefined,
      tinggi: tinggi.value ? Number(tinggi.value) : undefined,
      warna_utama: warnaUtama.value.trim() || undefined,
      material: material.value.trim() || undefined,
      gaya: gaya.value.trim() || undefined,
    })
    prompt.value = ''
    namaDekorasi.value = ''
    emit('submitted', res)
    emit('tutup')
  } catch (err) {
    error.value = err.message || 'Gagal memulai generasi dekorasi.'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="tampil"
      class="fixed inset-0 z-50 flex items-center justify-center bg-burgundy-deep/65 p-4 backdrop-blur-xs"
      @click.self="tutup"
    >
      <div class="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-burgundy/20 bg-ivory shadow-2xl">
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-5 py-4 text-ivory">
          <div class="flex items-center gap-3">
            <span class="flex h-9 w-9 items-center justify-center rounded-md bg-crimson text-ivory">
              <i class="fa-solid fa-wand-magic-sparkles"></i>
            </span>
            <div>
              <h2 class="font-heading text-base font-bold">Buat Dekorasi dengan AI</h2>
              <p class="text-[11px] text-ivory/75">
                Berjalan di latar belakang — Anda tetap bebas bekerja di halaman lain.
              </p>
            </div>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-md text-ivory/80 hover:bg-white/10 hover:text-ivory transition"
            aria-label="Tutup"
            @click="tutup"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <!-- Form Body -->
        <form class="flex-1 space-y-4 overflow-y-auto p-5 text-xs" @submit.prevent="submit">
          <div
            v-if="error"
            class="rounded-md border border-crimson/30 bg-crimson/10 px-3 py-2 text-xs text-crimson"
          >
            <i class="fa-solid fa-circle-exclamation mr-1"></i>{{ error }}
          </div>

          <div>
            <label class="mb-1 block font-semibold text-burgundy">
              Deskripsi Dekorasi <span class="text-crimson">*</span>
            </label>
            <textarea
              v-model="prompt"
              rows="3"
              required
              placeholder="Contoh: Kursi Tiffany warna putih gading dengan aksen emas untuk resepsi klasik, atau Pelaminan minimalis krem dan burgundy lebar 6 meter..."
              class="w-full rounded-md border border-burgundy/20 bg-white px-3 py-2 text-xs text-ink focus:border-crimson focus:outline-none"
            ></textarea>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Nama Dekorasi (Opsional)</label>
              <input
                v-model="namaDekorasi"
                type="text"
                placeholder="Otomatis dari deskripsi"
                class="w-full rounded-md border border-burgundy/20 bg-white px-3 py-2 text-xs text-ink focus:border-crimson focus:outline-none"
              />
            </div>
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Kategori (Opsional)</label>
              <select
                v-model="kategori"
                class="w-full rounded-md border border-burgundy/20 bg-white px-3 py-2 text-xs text-ink focus:border-crimson focus:outline-none"
              >
                <option value="">Deteksi Otomatis</option>
                <option v-for="k in KATEGORI_OPTIONS.filter(Boolean)" :key="k" :value="k">{{ k }}</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2.5">
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Panjang (cm)</label>
              <input v-model="panjang" type="number" min="20" max="2000" placeholder="Auto" class="w-full rounded-md border border-burgundy/20 bg-white px-2.5 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Lebar (cm)</label>
              <input v-model="lebar" type="number" min="20" max="2000" placeholder="Auto" class="w-full rounded-md border border-burgundy/20 bg-white px-2.5 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Tinggi (cm)</label>
              <input v-model="tinggi" type="number" min="2" max="600" placeholder="Auto" class="w-full rounded-md border border-burgundy/20 bg-white px-2.5 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Warna Utama</label>
              <input v-model="warnaUtama" type="text" placeholder="Contoh: #FAF6F0 / Emas" class="w-full rounded-md border border-burgundy/20 bg-white px-2.5 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Material</label>
              <input v-model="material" type="text" placeholder="Kayu, beludru, akrilik" class="w-full rounded-md border border-burgundy/20 bg-white px-2.5 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Gaya</label>
              <input v-model="gaya" type="text" placeholder="Minimalis, klasik, rustic" class="w-full rounded-md border border-burgundy/20 bg-white px-2.5 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
          </div>

          <!-- Method Selector -->
          <div class="space-y-2 rounded-md border border-burgundy/15 bg-champagne/40 p-3">
            <label class="block font-semibold text-burgundy">Metode Generasi</label>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="m in [
                  { id: 'auto', label: 'Otomatis' },
                  { id: 'parametric', label: 'Parametrik' },
                  { id: 'text_to_3d', label: 'Text-to-3D' },
                ]"
                :key="m.id"
                type="button"
                class="rounded-md border px-2 py-2 text-xs font-semibold transition"
                :class="requestedMethod === m.id
                  ? 'border-crimson bg-crimson text-ivory'
                  : 'border-burgundy/20 bg-white text-burgundy hover:bg-champagne'"
                @click="requestedMethod = m.id"
              >
                {{ m.label }}
              </button>
            </div>
            <p class="text-[11px] leading-relaxed text-muted">
              {{ methodDescription }}
            </p>
            <p
              v-if="requestedMethod === 'text_to_3d' && !textTo3dConfigured"
              class="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900"
            >
              <i class="fa-solid fa-triangle-exclamation mr-1"></i>
              Provider Text-to-3D eksternal belum diaktifkan pada server ini. Pilih <strong>Otomatis</strong> atau <strong>Parametrik</strong> agar generasi berhasil diproses.
            </p>
          </div>

          <div class="flex items-center justify-end gap-2 border-t border-burgundy/15 pt-3">
            <button
              type="button"
              class="rounded-md border border-burgundy/20 bg-white px-4 py-2 text-xs font-semibold text-burgundy hover:bg-champagne transition"
              @click="tutup"
            >
              Batal
            </button>
            <button
              type="submit"
              :disabled="submitting"
              class="flex items-center gap-2 rounded-md bg-crimson px-4 py-2 text-xs font-semibold text-ivory hover:bg-crimson-dark transition disabled:opacity-55"
            >
              <i v-if="submitting" class="fa-solid fa-circle-notch fa-spin"></i>
              <i v-else class="fa-solid fa-wand-magic-sparkles"></i>
              Mulai Generasi di Latar Belakang
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
