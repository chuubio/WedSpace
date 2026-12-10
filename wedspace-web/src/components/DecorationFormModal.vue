<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useAuthStore } from '../stores/auth'

const props = defineProps({
  tampil: { type: Boolean, default: false },
  dekorasi: { type: Object, default: null }, // null = Tambah, object = Edit
  isCommunityAdmin: { type: Boolean, default: false },
})

const emit = defineEmits(['tutup', 'berhasil'])

const auth = useAuthStore()
import { API_URL as API } from '../config/api'
import { resolveDecorationImageUrl } from '../utils/mediaUrl'

const form = ref({
  nama_dekorasi: '',
  kategori: '',
  harga: '',
  panjang: '',
  lebar: '',
  tinggi: '',
  deskripsi: '',
})

const fileGambar = ref(null)
const fileModel = ref(null)
const previewGambar = ref('')
const namaGambar = ref('')
const namaModel = ref('')
const errorForm = ref('')
const menyimpan = ref(false)
const inputGambarRef = ref(null)
const inputModelRef = ref(null)
const isDraggingGambar = ref(false)
const isDraggingModel = ref(false)
let objectUrlPreview = ''

function bersihkanObjectUrl() {
  if (objectUrlPreview) {
    URL.revokeObjectURL(objectUrlPreview)
    objectUrlPreview = ''
  }
}

function formatUkuranFile(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

onBeforeUnmount(bersihkanObjectUrl)

const kategoriPilihan = [
  'Pelaminan',
  'Meja',
  'Kursi',
  'Bunga',
  'Backdrop',
  'Lighting',
  'Aksesori',
  'Katering',
  'Panggung',
  'Gate & Foyer',
]

const adalahEdit = computed(() => Boolean(props.dekorasi?.id))

watch(
  () => [props.tampil, props.dekorasi],
  ([terbuka, item]) => {
    if (terbuka) {
      errorForm.value = ''
      bersihkanObjectUrl()
      fileGambar.value = null
      fileModel.value = null
      namaGambar.value = ''
      namaModel.value = ''
      isDraggingGambar.value = false
      isDraggingModel.value = false

      if (item) {
        form.value = {
          nama_dekorasi: item.nama_dekorasi || '',
          kategori: item.kategori || '',
          harga: item.harga !== undefined ? item.harga : '',
          panjang: item.panjang !== undefined ? item.panjang : '',
          lebar: item.lebar !== undefined ? item.lebar : '',
          tinggi: item.tinggi !== undefined ? item.tinggi : '',
          deskripsi: item.deskripsi || '',
        }
        if (item.gambar) {
          previewGambar.value = resolveDecorationImageUrl(item)
        } else {
          previewGambar.value = ''
        }
        if (item.model_3d) {
          namaModel.value = item.model_3d.split('/').pop()
        }
      } else {
        form.value = {
          nama_dekorasi: '',
          kategori: '',
          harga: '',
          panjang: '',
          lebar: '',
          tinggi: '',
          deskripsi: '',
        }
        previewGambar.value = ''
        namaModel.value = ''
      }
    }
  },
  { immediate: true }
)

function prosesFileGambar(file) {
  if (!file) return
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
    errorForm.value = 'File gambar harus berformat PNG, JPG, atau WebP.'
    return
  }
  if (file.size > 50 * 1024 * 1024) {
    errorForm.value = 'Ukuran gambar maksimal 50 MB.'
    return
  }
  errorForm.value = ''
  bersihkanObjectUrl()
  fileGambar.value = file
  namaGambar.value = file.name
  objectUrlPreview = URL.createObjectURL(file)
  previewGambar.value = objectUrlPreview
}

function onPilihGambar(e) {
  const file = e.target.files?.[0]
  prosesFileGambar(file)
  if (e.target) e.target.value = ''
}

function onDragOverGambar() {
  isDraggingGambar.value = true
}

function onDragLeaveGambar(e) {
  if (e.currentTarget && e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) {
    return
  }
  isDraggingGambar.value = false
}

function onDropGambar(e) {
  isDraggingGambar.value = false
  const file = e.dataTransfer?.files?.[0]
  prosesFileGambar(file)
}

function hapusPilihanGambar() {
  bersihkanObjectUrl()
  fileGambar.value = null
  namaGambar.value = ''
  previewGambar.value = props.dekorasi?.gambar ? resolveDecorationImageUrl(props.dekorasi) : ''
  if (inputGambarRef.value) inputGambarRef.value.value = ''
}

function prosesFileModel(file) {
  if (!file) return
  const ext = file.name.split('.').pop().toLowerCase()
  if (!['glb', 'gltf', 'obj', 'dae'].includes(ext)) {
    errorForm.value = ext === 'skp'
      ? 'File .skp perlu diekspor dulu dari SketchUp (File → Export → 3D Model) ke format .dae, .obj, atau .glb.'
      : 'File model 3D harus berformat GLB, glTF, OBJ, atau DAE (ekspor SketchUp).'
    return
  }
  if (file.size > 50 * 1024 * 1024) {
    errorForm.value = 'Ukuran model 3D maksimal 50 MB.'
    return
  }
  errorForm.value = ''
  fileModel.value = file
  namaModel.value = file.name
}

function onPilihModel(e) {
  const file = e.target.files?.[0]
  prosesFileModel(file)
  if (e.target) e.target.value = ''
}

function onDragOverModel() {
  isDraggingModel.value = true
}

function onDragLeaveModel(e) {
  if (e.currentTarget && e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) {
    return
  }
  isDraggingModel.value = false
}

function onDropModel(e) {
  isDraggingModel.value = false
  const file = e.dataTransfer?.files?.[0]
  prosesFileModel(file)
}

function hapusPilihanModel() {
  fileModel.value = null
  namaModel.value = props.dekorasi?.model_3d ? props.dekorasi.model_3d.split('/').pop() : ''
  if (inputModelRef.value) inputModelRef.value.value = ''
}

async function simpan() {
  errorForm.value = ''

  if (!form.value.nama_dekorasi.trim()) {
    errorForm.value = 'Nama dekorasi wajib diisi.'
    return
  }
  if (!form.value.kategori.trim()) {
    errorForm.value = 'Kategori dekorasi wajib diisi.'
    return
  }
  const harga = Number(form.value.harga)
  if (isNaN(harga) || harga < 0) {
    errorForm.value = 'Harga harus berupa angka dan tidak boleh negatif.'
    return
  }
  const p = Number(form.value.panjang)
  const l = Number(form.value.lebar)
  const t = Number(form.value.tinggi)
  if (isNaN(p) || p <= 0 || isNaN(l) || l <= 0 || isNaN(t) || t <= 0) {
    errorForm.value = 'Dimensi panjang, lebar, dan tinggi harus lebih dari 0 cm.'
    return
  }

  menyimpan.value = true

  try {
    const formData = new FormData()
    formData.append('nama_dekorasi', form.value.nama_dekorasi.trim())
    formData.append('kategori', form.value.kategori.trim())
    formData.append('harga', harga)
    formData.append('panjang', p)
    formData.append('lebar', l)
    formData.append('tinggi', t)
    formData.append('deskripsi', form.value.deskripsi ? form.value.deskripsi.trim() : '')

    if (fileGambar.value) {
      formData.append('gambar', fileGambar.value)
    }
    if (fileModel.value) {
      formData.append('model_3d', fileModel.value)
    }

    const url = adalahEdit.value ? `${API}/dekorasi/${props.dekorasi.id}` : `${API}/dekorasi`
    const method = adalahEdit.value ? 'PUT' : 'POST'

    const res = await fetch(url, {
      method,
      headers: auth.authHeader(),
      body: formData,
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.pesan || 'Gagal menyimpan dekorasi.')
    }

    emit('berhasil', {
      aksi: adalahEdit.value ? 'edit' : 'tambah',
      data: data.data,
      pesan: data.pesan || (adalahEdit.value ? 'Dekorasi berhasil diperbarui.' : 'Dekorasi berhasil ditambahkan ke Katalog Saya.'),
    })
    emit('tutup')
  } catch (err) {
    errorForm.value = err.message || 'Terjadi kesalahan saat menyimpan.'
  } finally {
    menyimpan.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="tampil"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      @click.self="$emit('tutup')"
    >
      <div class="ws-paper-card max-h-[92vh] w-full max-w-xl overflow-y-auto">
        <!-- Modal Header -->
        <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-6 py-4 text-ivory">
          <div>
            <h2 class="font-heading text-xl font-bold text-ivory sm:text-2xl">
              {{
                adalahEdit
                  ? (isCommunityAdmin ? 'Edit Dekorasi Komunitas' : 'Edit Dekorasi')
                  : (isCommunityAdmin ? 'Tambah Dekorasi Komunitas' : 'Tambah Dekorasi Baru')
              }}
            </h2>
            <p class="mt-0.5 text-xs text-ivory/70">
              {{
                adalahEdit
                  ? (isCommunityAdmin
                    ? 'Perubahan akan langsung diperbarui di Katalog Komunitas (Public)'
                    : 'Perbarui informasi dekorasi pribadi Anda')
                  : (isCommunityAdmin
                    ? 'Akan dipublikasikan ke Katalog Komunitas (Public) dan dapat digunakan seluruh WO'
                    : 'Otomatis berstatus Private di Katalog Saya')
              }}
            </p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-[3px] border border-ivory/25 text-ivory hover:bg-burgundy-soft"
            aria-label="Tutup modal"
            @click="$emit('tutup')"
          >
            <i class="fa-solid fa-xmark text-xs"></i>
          </button>
        </div>

        <form class="space-y-4 p-6" @submit.prevent="simpan">
          <p
            v-if="errorForm"
            class="rounded-[3px] bg-crimson/10 px-4 py-2.5 text-xs font-medium text-crimson"
          >
            <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ errorForm }}
          </p>

          <div>
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
              Nama Dekorasi <span class="text-crimson">*</span>
            </label>
            <input
              v-model="form.nama_dekorasi"
              type="text"
              required
              placeholder="Contoh: Pelaminan Gebyok Rustic 4M"
              class="ws-input"
            />
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
                Kategori <span class="text-crimson">*</span>
              </label>
              <div class="relative">
                <input
                  v-model="form.kategori"
                  type="text"
                  required
                  list="daftar-kategori-dekorasi"
                  placeholder="Pilih atau ketik kategori"
                  class="ws-input"
                />
                <datalist id="daftar-kategori-dekorasi">
                  <option v-for="kat in kategoriPilihan" :key="kat" :value="kat" />
                </datalist>
              </div>
            </div>

            <div>
              <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
                Harga Estimasi (Rp) <span class="text-crimson">*</span>
              </label>
              <input
                v-model="form.harga"
                type="number"
                min="0"
                step="1"
                required
                placeholder="0"
                class="ws-input"
              />
            </div>
          </div>

          <div>
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
              Ukuran / Dimensi (cm) <span class="text-crimson">*</span>
            </label>
            <div class="grid grid-cols-3 gap-2.5">
              <div>
                <input
                  v-model="form.panjang"
                  type="number"
                  min="0.1"
                  step="any"
                  required
                  placeholder="Panjang (cm)"
                  class="ws-input text-center text-xs"
                />
                <span class="mt-1 block text-center text-[0.68rem] font-medium text-muted">Panjang</span>
              </div>
              <div>
                <input
                  v-model="form.lebar"
                  type="number"
                  min="0.1"
                  step="any"
                  required
                  placeholder="Lebar (cm)"
                  class="ws-input text-center text-xs"
                />
                <span class="mt-1 block text-center text-[0.68rem] font-medium text-muted">Lebar</span>
              </div>
              <div>
                <input
                  v-model="form.tinggi"
                  type="number"
                  min="0.1"
                  step="any"
                  required
                  placeholder="Tinggi (cm)"
                  class="ws-input text-center text-xs"
                />
                <span class="mt-1 block text-center text-[0.68rem] font-medium text-muted">Tinggi</span>
              </div>
            </div>
          </div>

          <div>
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
              Foto / Gambar Dekorasi
            </label>
            <div
              role="button"
              tabindex="0"
              class="cursor-pointer rounded-[3px] border-2 border-dashed p-3.5 transition"
              :class="isDraggingGambar
                ? 'border-crimson bg-crimson/8'
                : 'border-burgundy/25 bg-champagne/40 hover:border-burgundy/50 hover:bg-champagne/70'"
              @click="inputGambarRef?.click()"
              @keydown.enter.prevent="inputGambarRef?.click()"
              @keydown.space.prevent="inputGambarRef?.click()"
              @dragenter.prevent="onDragOverGambar"
              @dragover.prevent="onDragOverGambar"
              @dragleave.prevent="onDragLeaveGambar"
              @drop.prevent="onDropGambar"
            >
              <input
                ref="inputGambarRef"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                class="sr-only"
                @change="onPilihGambar"
              />
              <div class="flex items-center gap-3.5">
                <div
                  v-if="previewGambar"
                  class="relative h-18 w-18 flex-shrink-0 overflow-hidden rounded-[3px] border border-burgundy/15 bg-champagne"
                >
                  <img :src="previewGambar" alt="Preview" class="h-full w-full object-cover" />
                </div>
                <div
                  v-else
                  class="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-[3px] border border-burgundy/15 bg-ivory text-burgundy/70"
                >
                  <i class="fa-solid fa-cloud-arrow-up text-lg"></i>
                </div>
                <div class="min-w-0 flex-1">
                  <p class="text-xs font-semibold text-burgundy">
                    {{
                      isDraggingGambar
                        ? 'Lepaskan file gambar di sini'
                        : 'Seret & lepas gambar ke sini, atau klik untuk memilih file'
                    }}
                  </p>
                  <div class="mt-1.5 flex flex-wrap items-center gap-2">
                    <span class="inline-flex items-center gap-1.5 rounded-[3px] border border-burgundy/30 bg-ivory px-2.5 py-1 text-[0.7rem] font-semibold text-burgundy">
                      <i class="fa-solid fa-folder-open text-[0.65rem]"></i>
                      Pilih File
                    </span>
                    <button
                      v-if="fileGambar"
                      type="button"
                      class="rounded-[3px] px-2 py-1 text-[0.7rem] font-semibold text-crimson hover:bg-crimson/10"
                      @click.stop="hapusPilihanGambar"
                    >
                      Batalkan Pilihan
                    </button>
                  </div>
                  <p v-if="fileGambar" class="mt-1.5 truncate text-xs font-semibold text-burgundy">
                    <i class="fa-solid fa-circle-check mr-1 text-crimson"></i>{{ namaGambar }}
                    <span class="font-normal text-muted">({{ formatUkuranFile(fileGambar.size) }})</span>
                  </p>
                  <p class="mt-1 text-[0.7rem] text-muted">Format: PNG, JPG, WebP. Maksimal 50 MB.</p>
                </div>
              </div>
            </div>
          </div>

          <div>
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
              File Model 3D (Opsional)
            </label>
            <div
              role="button"
              tabindex="0"
              class="cursor-pointer rounded-[3px] border-2 border-dashed p-3.5 text-xs transition"
              :class="isDraggingModel
                ? 'border-crimson bg-crimson/8'
                : 'border-burgundy/25 bg-champagne/55 hover:border-burgundy/50 hover:bg-champagne/80'"
              @click="inputModelRef?.click()"
              @keydown.enter.prevent="inputModelRef?.click()"
              @keydown.space.prevent="inputModelRef?.click()"
              @dragenter.prevent="onDragOverModel"
              @dragover.prevent="onDragOverModel"
              @dragleave.prevent="onDragLeaveModel"
              @drop.prevent="onDropModel"
            >
              <input
                ref="inputModelRef"
                type="file"
                accept=".glb,.gltf,.obj,.dae,.skp"
                class="sr-only"
                @change="onPilihModel"
              />
              <div class="flex items-center gap-3.5">
                <div
                  class="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-[3px] border border-burgundy/15 bg-ivory text-crimson"
                >
                  <i class="fa-solid fa-cube text-lg"></i>
                </div>
                <div class="min-w-0 flex-1">
                  <p class="text-xs font-semibold text-burgundy">
                    {{
                      isDraggingModel
                        ? 'Lepaskan file model 3D di sini'
                        : 'Seret & lepas file 3D ke sini, atau klik untuk memilih file'
                    }}
                  </p>
                  <div class="mt-1.5 flex flex-wrap items-center gap-2">
                    <span class="inline-flex items-center gap-1.5 rounded-[3px] border border-burgundy/30 bg-ivory px-2.5 py-1 text-[0.7rem] font-semibold text-burgundy">
                      <i class="fa-solid fa-folder-open text-[0.65rem]"></i>
                      Pilih File
                    </span>
                    <button
                      v-if="fileModel"
                      type="button"
                      class="rounded-[3px] px-2 py-1 text-[0.7rem] font-semibold text-crimson hover:bg-crimson/10"
                      @click.stop="hapusPilihanModel"
                    >
                      Batalkan Pilihan
                    </button>
                  </div>
                  <p v-if="namaModel" class="mt-1.5 truncate font-semibold text-burgundy">
                    <i class="fa-solid fa-circle-check mr-1 text-crimson"></i>File: {{ namaModel }}
                    <span v-if="fileModel" class="font-normal text-muted">({{ formatUkuranFile(fileModel.size) }})</span>
                  </p>
                  <p class="mt-1 text-[0.7rem] text-muted">Format: .glb, .gltf, .obj, atau .dae (ekspor SketchUp). Maksimal 50 MB.</p>
                </div>
              </div>
            </div>
          </div>

          <div>
            <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">
              Deskripsi Dekorasi (Opsional)
            </label>
            <textarea
              v-model="form.deskripsi"
              rows="3"
              placeholder="Jelaskan karakteristik, warna dominan, bahan, atau rekomendasi peletakan venue..."
              class="ws-input text-xs"
            ></textarea>
          </div>

          <div class="mt-6 flex items-center justify-end gap-2.5 border-t border-burgundy/12 pt-4">
            <button
              type="button"
              class="ws-btn-paper px-5 py-2.5 text-xs uppercase tracking-[0.08em]"
              @click="$emit('tutup')"
            >
              Batal
            </button>
            <button
              type="submit"
              :disabled="menyimpan"
              class="ws-btn-cherry px-6 py-2.5 text-xs uppercase tracking-[0.08em] disabled:opacity-60"
            >
              <i v-if="menyimpan" class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>
              <i v-else class="fa-solid fa-floppy-disk mr-1.5"></i>
              {{
                menyimpan
                  ? 'Menyimpan…'
                  : (adalahEdit ? 'Simpan Perubahan' : (isCommunityAdmin ? 'Tambah ke Katalog Komunitas' : 'Tambah Dekorasi'))
              }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
