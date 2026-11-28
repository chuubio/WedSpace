<script setup>
import { ref, computed, onMounted } from 'vue'
import { useSubscriptionStore } from '../stores/subscription'
import ConfirmModal from '../components/ConfirmModal.vue'

const sub = useSubscriptionStore()

const pesan = ref('')
const galat = ref('')
const modalUpgrade = ref(false)
const modalBatal = ref(false)
const memproses = ref(false)

const maksProyek = computed(() => sub.maksProyek)
const kuotaAi = computed(() => sub.batas.kuota_rekomendasi_per_minggu)
const proyekAktif = computed(() => sub.proyekAktif)

const persenProyek = computed(() => {
  if (maksProyek.value === null) return 100
  if (!maksProyek.value) return 0
  return Math.min(100, Math.round((proyekAktif.value / maksProyek.value) * 100))
})

const labelMaksProyek = computed(() => (maksProyek.value === null ? 'tanpa batas' : `${maksProyek.value} proyek`))
const labelKuotaAi = computed(() => (kuotaAi.value === null ? 'tanpa batas' : `${kuotaAi.value} rekomendasi/minggu/proyek`))
const jendelaKuota = computed(() => sub.batas.jendela_kuota_hari || 7)

// Batas tiap paket dari backend (agar angka Free/Premium tidak di-hard-code di frontend).
const paketFree = computed(() => sub.ringkasan?.paket?.free || {})
const paketPremium = computed(() => sub.ringkasan?.paket?.premium || {})

const ringkasanPaket = computed(() => {
  if (sub.adalahAdmin) {
    return [
      { label: 'Proyek aktif', nilai: 'Tanpa batas' },
      { label: 'AI rekomendasi', nilai: 'Tanpa batas kuota' },
      { label: 'Ekspor rancangan ke PDF', nilai: 'Tersedia' },
    ]
  }
  if (sub.adalahPremium) {
    return [
      { label: 'Proyek aktif', nilai: 'Proyek lebih banyak (tanpa batas 2)' },
      { label: 'AI rekomendasi', nilai: `AI: ${labelKuotaAi.value}` },
      { label: 'Ekspor rancangan ke PDF', nilai: 'Tersedia' },
    ]
  }
  return [
    { label: 'Proyek aktif', nilai: `${maksProyek.value} proyek aktif maksimal` },
    { label: 'AI rekomendasi', nilai: `AI: ${labelKuotaAi.value}` },
    { label: 'Ekspor rancangan ke PDF', nilai: 'Belum tersedia' },
  ]
})

// Perbandingan fitur Free vs Premium (angka diambil dari konfigurasi backend).
const perbandingan = computed(() => [
  { fitur: 'Layout 2D', free: 'Tersedia', premium: 'Tersedia' },
  { fitur: 'Visualisasi 3D', free: 'Tersedia', premium: 'Tersedia' },
  { fitur: 'Estimasi biaya', free: 'Tersedia', premium: 'Tersedia' },
  { fitur: 'Katalog dekorasi', free: 'Tersedia', premium: 'Tersedia' },
  {
    fitur: 'Proyek aktif',
    free: `${paketFree.value.maks_proyek_aktif ?? '-'} proyek`,
    premium: paketPremium.value.maks_proyek_aktif ? `${paketPremium.value.maks_proyek_aktif} proyek` : 'Lebih banyak / tanpa batas',
  },
  {
    fitur: 'AI rekomendasi',
    free: `${paketFree.value.kuota_rekomendasi_per_minggu ?? '-'}/minggu/proyek`,
    premium: `${paketPremium.value.kuota_rekomendasi_per_minggu ?? '-'}/minggu/proyek`,
  },
  {
    fitur: 'Ekspor rancangan ke PDF',
    free: paketFree.value.ekspor_pdf ? 'Tersedia' : 'Belum tersedia',
    premium: paketPremium.value.ekspor_pdf ? 'Tersedia' : 'Belum tersedia',
  },
])

const berlakuSampai = computed(() => {
  if (!sub.ringkasan?.expires_at) return '-'
  return new Date(sub.ringkasan.expires_at).toLocaleDateString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric',
  })
})

async function muat() {
  try {
    await sub.muat(true)
  } catch (err) {
    galat.value = err.message
  }
}

async function upgrade() {
  modalUpgrade.value = false
  memproses.value = true
  pesan.value = ''
  galat.value = ''
  try {
    const data = await sub.aktifkanPremium()
    pesan.value = data.pesan || 'Paket Premium berhasil diaktifkan.'
  } catch (err) {
    galat.value = err.message
  } finally {
    memproses.value = false
  }
}

async function kembaliKeFree() {
  modalBatal.value = false
  memproses.value = true
  pesan.value = ''
  galat.value = ''
  try {
    const data = await sub.kembalikanKeFree()
    pesan.value = data.pesan || 'Langganan Premium dibatalkan.'
  } catch (err) {
    galat.value = err.message
  } finally {
    memproses.value = false
  }
}

onMounted(muat)
</script>

<template>
  <section class="mx-auto max-w-4xl space-y-6">
    <!-- Editorial Header on Deep Maroon -->
    <div class="border-b border-ivory/15 pb-5">
      <p class="mr-rule-label text-ivory/65">Keanggotaan WedSpace</p>
      <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Paket Langganan</h1>
      <p class="mt-1.5 text-sm text-ivory/75">
        Paket menentukan batas penggunaan fitur WedSpace. Paket berbeda dari role akun (WO/Admin).
      </p>
    </div>

    <p v-if="pesan" class="rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-check mr-1.5"></i>{{ pesan }}
    </p>
    <p v-if="galat" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ galat }}
    </p>

    <p v-if="sub.sibuk && !sub.ringkasan" class="ws-paper-card p-8 text-center text-muted">
      Memuat paket langganan…
    </p>

    <template v-else-if="sub.ringkasan">
      <!-- Kartu Paket Aktif -->
      <div class="ws-paper-card overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-burgundy/15 bg-burgundy-deep px-6 py-3.5 text-ivory">
          <span class="text-[0.68rem] font-medium uppercase tracking-[0.18em] text-ivory/75">Status Keanggotaan Aktif</span>
          <span class="rounded-[2px] bg-crimson px-2.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-ivory">
            Plan: {{ sub.namaPaket }}
          </span>
        </div>

        <div class="flex flex-wrap items-start justify-between gap-6 p-6 md:p-7">
          <div>
            <p class="ws-eyebrow !text-muted">Paket Anda Saat Ini</p>
            <div class="mt-2 flex flex-wrap items-center gap-3">
              <span class="font-heading text-4xl font-black tracking-tight text-burgundy">{{ sub.namaPaket }}</span>
              <span
                v-if="sub.adalahPremium"
                class="rounded-[2px] bg-crimson px-2.5 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wider text-ivory"
              >
                <i class="fa-solid fa-crown mr-1"></i>Aktif
              </span>
              <span
                v-else-if="sub.adalahAdmin"
                class="rounded-[2px] bg-champagne px-2.5 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wider text-burgundy"
              >
                Tanpa Batasan
              </span>
            </div>
            <p class="mt-2.5 max-w-md text-sm leading-relaxed text-muted">
              <template v-if="sub.adalahAdmin">
                Admin tidak dibatasi paket Free/Premium.
              </template>
              <template v-else-if="sub.adalahPremium">
                Semua fitur terbuka dengan kuota AI yang lebih besar.
              </template>
              <template v-else>
                Paket dasar: layout 2D, visualisasi 3D, estimasi biaya, dan katalog tetap bisa dipakai.
              </template>
            </p>
          </div>

          <div class="flex flex-col items-stretch gap-2">
            <button
              v-if="!sub.adalahPremium && !sub.adalahAdmin"
              type="button"
              class="ws-btn-cherry px-6 py-2.5 disabled:opacity-60"
              :disabled="memproses"
              @click="modalUpgrade = true"
            >
              <i class="fa-solid fa-crown mr-2 text-xs"></i>Upgrade ke Premium
            </button>
            <button
              v-else-if="sub.adalahPremium"
              type="button"
              class="ws-btn-paper px-6 py-2.5 disabled:opacity-60"
              :disabled="memproses"
              @click="modalBatal = true"
            >
              Kembalikan ke Free
            </button>
            <RouterLink
              v-if="!sub.adalahAdmin"
              to="/proyek"
              class="ws-btn-violet px-6 py-2 text-center"
            >
              Ke Proyek Saya
            </RouterLink>
          </div>
        </div>

        <dl class="divide-y divide-burgundy/10 border-t border-burgundy/12 bg-champagne/45">
          <div v-for="baris in ringkasanPaket" :key="baris.label" class="flex items-center justify-between gap-3 px-6 py-3.5">
            <dt class="text-sm font-medium text-muted">{{ baris.label }}</dt>
            <dd class="text-right text-sm font-bold text-burgundy">{{ baris.nilai }}</dd>
          </div>
          <div v-if="sub.adalahPremium" class="flex items-center justify-between gap-3 bg-champagne px-6 py-3.5">
            <dt class="text-sm font-medium text-muted">Berlaku sampai</dt>
            <dd class="text-right text-sm font-bold text-crimson">{{ berlakuSampai }}</dd>
          </div>
        </dl>
      </div>

      <!-- Pemakaian -->
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="ws-paper-card p-5">
          <div class="flex items-center justify-between border-b border-burgundy/12 pb-3">
            <p class="ws-eyebrow !text-muted">Proyek Aktif</p>
            <span class="flex h-8 w-8 items-center justify-center rounded-[2px] bg-burgundy text-ivory">
              <i class="fa-solid fa-folder-open text-xs"></i>
            </span>
          </div>
          <p class="font-heading mt-3.5 text-4xl font-black leading-none text-burgundy">
            {{ proyekAktif }}
            <span class="font-sans text-sm font-medium text-muted">/ {{ labelMaksProyek }}</span>
          </p>
          <div class="mt-3.5 h-2 overflow-hidden rounded-[2px] bg-champagne">
            <div
              :class="['h-full transition-all duration-300', sub.proyekPenuh ? 'bg-crimson' : 'bg-burgundy']"
              :style="{ width: `${persenProyek}%` }"
            ></div>
          </div>
          <p v-if="sub.proyekPenuh" class="mt-2 text-xs font-semibold text-crimson">
            Batas proyek paket Free sudah tercapai.
          </p>
          <p v-else-if="maksProyek !== null" class="mt-2 text-xs text-muted">
            Sisa {{ sub.proyekTersisa }} proyek pada paket ini.
          </p>
        </div>

        <div class="ws-paper-card p-5">
          <div class="flex items-center justify-between border-b border-burgundy/12 pb-3">
            <p class="ws-eyebrow !text-muted">AI Rekomendasi ({{ jendelaKuota }} hari terakhir)</p>
            <span class="flex h-8 w-8 items-center justify-center rounded-[2px] bg-burgundy text-ivory">
              <i class="fa-solid fa-wand-magic-sparkles text-xs"></i>
            </span>
          </div>
          <p class="font-heading mt-3.5 text-4xl font-black leading-none text-burgundy">
            {{ sub.ringkasan.pemakaian?.rekomendasi_minggu_ini ?? 0 }}
            <span class="font-sans text-sm font-medium text-muted">pemakaian</span>
          </p>
          <p class="mt-3 text-xs text-muted">
            Kuota: {{ labelKuotaAi }} untuk setiap proyek.
          </p>
        </div>
      </div>

      <!-- Perbandingan Paket -->
      <div class="ws-paper-card overflow-hidden">
        <div class="border-b border-burgundy/15 bg-champagne/75 px-6 py-4">
          <h2 class="font-heading text-xl font-bold text-burgundy">Perbandingan Paket</h2>
          <p class="mt-0.5 text-xs text-muted">Fitur dasar tetap tersedia di kedua paket.</p>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-burgundy/15 bg-burgundy-deep text-left text-xs uppercase tracking-[0.12em] text-ivory">
                <th class="px-6 py-3.5 font-semibold">Fitur</th>
                <th class="px-4 py-3.5 font-semibold text-ivory/80">Free</th>
                <th class="bg-crimson px-4 py-3.5 font-semibold text-ivory">
                  <i class="fa-solid fa-crown mr-1.5 text-[0.7rem]"></i>Premium
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-burgundy/10">
              <tr v-for="baris in perbandingan" :key="baris.fitur" class="transition-colors hover:bg-champagne/40">
                <td class="px-6 py-3.5 font-semibold text-burgundy">{{ baris.fitur }}</td>
                <td class="px-4 py-3.5 text-muted">{{ baris.free }}</td>
                <td class="bg-champagne/55 px-4 py-3.5 font-semibold text-burgundy">{{ baris.premium }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Panel Simulasi -->
      <div class="ws-surface-maroon p-5">
        <p class="text-sm font-semibold text-ivory">
          <i class="fa-solid fa-flask mr-2 text-ivory/75"></i>Mode simulasi (tanpa pembayaran)
        </p>
        <p class="mt-1 text-xs leading-relaxed text-ivory/75">
          Payment gateway belum terintegrasi. Tombol di atas hanya mengubah status langganan di database
          untuk pengujian lokal, memakai durasi dari konfigurasi backend.
        </p>
      </div>
    </template>

    <ConfirmModal
      :tampil="modalUpgrade"
      judul="Aktifkan Premium?"
      pesan="Ini simulasi lokal tanpa pembayaran. Paket Premium langsung aktif dan batas proyek Free dilepas."
      label-konfirmasi="Ya, Aktifkan"
      @batal="modalUpgrade = false"
      @konfirmasi="upgrade"
    />
    <ConfirmModal
      :tampil="modalBatal"
      judul="Kembalikan ke Free?"
      pesan="Paket Premium akan dibatalkan dan akun kembali memakai batas paket Free."
      label-konfirmasi="Ya, Batalkan"
      @batal="modalBatal = false"
      @konfirmasi="kembaliKeFree"
    />
  </section>
</template>
