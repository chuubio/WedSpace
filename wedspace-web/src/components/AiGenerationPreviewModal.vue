<script setup>
import { ref, watch, onUnmounted, nextTick } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createCompatibleGLTFLoader } from '../utils/workspace3d/GltfCompatibility'
import { normalizeLoadedModel } from '../utils/workspace3d/ModelNormalize'
import { disposeObject3D } from '../utils/workspace3d/ResourceManager'
import { useAiGenerationStore, resolveApiMediaUrl } from '../stores/aiGeneration'

const aiStore = useAiGenerationStore()

const viewportRef = ref(null)
const editNama = ref('')
const editKategori = ref('')
const busy = ref(false)
const actionError = ref('')
const modelError = ref('')

let renderer = null
let scene = null
let camera = null
let controls = null
let rafId = null

function cleanup3D() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  controls?.dispose?.()
  controls = null
  if (scene) {
    disposeObject3D(scene)
    scene = null
  }
  if (renderer) {
    renderer.dispose()
    renderer.domElement?.parentElement?.removeChild(renderer.domElement)
    renderer = null
  }
  camera = null
}

async function init3DPreview(data) {
  cleanup3D()
  modelError.value = ''
  await nextTick()
  const el = viewportRef.value
  const glbPath = data?.preview_urls?.glb
  if (!el || !glbPath) return

  const w = el.clientWidth || 320
  const h = el.clientHeight || 240

  scene = new THREE.Scene()
  scene.background = new THREE.Color(0xf6f1ea)

  camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100)
  camera.position.set(2.2, 1.8, 2.6)

  renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setSize(w, h)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  el.appendChild(renderer.domElement)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true

  scene.add(new THREE.AmbientLight(0xffffff, 0.85))
  const dir = new THREE.DirectionalLight(0xfffaf0, 1.1)
  dir.position.set(4, 6, 4)
  scene.add(dir)

  const grid = new THREE.GridHelper(4, 8, 0x8f1626, 0xd8cfc7)
  scene.add(grid)

  const spec = data.resolved_spec || {}
  const wM = Math.max(0.2, Number(spec.panjang || 120) / 100)
  const hM = Math.max(0.1, Number(spec.tinggi || 120) / 100)
  const dM = Math.max(0.2, Number(spec.lebar || 100) / 100)

  try {
    const loader = createCompatibleGLTFLoader()
    const url = resolveApiMediaUrl(glbPath)
    const gltf = await new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject))
    if (!scene) return
    const norm = normalizeLoadedModel(gltf.scene || gltf.scenes[0], wM, hM, dM)
    scene.add(norm)
    const maxDim = Math.max(wM, hM, dM, 1)
    camera.position.set(maxDim * 1.4, maxDim * 1.1, maxDim * 1.5)
    controls.target.set(0, hM / 2, 0)
    controls.update()
  } catch {
    modelError.value = 'Gagal merender pratinjau 3D GLB pada browser.'
  }

  const animate = () => {
    rafId = requestAnimationFrame(animate)
    controls?.update()
    if (renderer && scene && camera) renderer.render(scene, camera)
  }
  animate()
}

watch(
  () => aiStore.previewData,
  (data) => {
    actionError.value = ''
    if (data) {
      editNama.value = data.resolved_spec?.nama_dekorasi || ''
      editKategori.value = data.resolved_spec?.kategori || 'Aksesoris'
      init3DPreview(data)
    } else {
      cleanup3D()
    }
  }
)

async function approveAndSave() {
  if (!aiStore.previewJobId || busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    await aiStore.savePreview(aiStore.previewJobId, {
      nama_dekorasi: editNama.value.trim() || undefined,
      kategori: editKategori.value.trim() || undefined,
    })
  } catch (err) {
    actionError.value = err.message || 'Gagal menyimpan dekorasi.'
  } finally {
    busy.value = false
  }
}

async function rejectAndDelete() {
  if (!aiStore.previewJobId || busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    await aiStore.rejectPreview(aiStore.previewJobId)
  } catch (err) {
    actionError.value = err.message || 'Gagal menolak pratinjau.'
  } finally {
    busy.value = false
  }
}

onUnmounted(() => {
  cleanup3D()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="aiStore.previewJobId"
      class="fixed inset-0 z-50 flex items-center justify-center bg-burgundy-deep/70 p-4 backdrop-blur-xs"
      @click.self="aiStore.closePreview()"
    >
      <div class="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-burgundy/20 bg-ivory shadow-2xl">
        <div class="flex items-center justify-between border-b border-burgundy/15 bg-burgundy-deep px-5 py-3.5 text-ivory">
          <div>
            <h2 class="font-heading text-base font-bold">Pratinjau &amp; Persetujuan Dekorasi AI</h2>
            <p class="text-[11px] text-ivory/75">Periksa model 3D dan tampak atas 2D sebelum menyimpan ke Katalog Saya (Privat).</p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-md text-ivory/80 hover:bg-white/10"
            aria-label="Tutup pratinjau"
            @click="aiStore.closePreview()"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div v-if="aiStore.loadingPreview" class="flex h-64 items-center justify-center text-xs text-burgundy">
          <i class="fa-solid fa-circle-notch fa-spin mr-2 text-crimson"></i>Memuat pratinjau model 3D…
        </div>

        <div v-else-if="aiStore.previewData" class="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div v-if="actionError" class="rounded-md border border-crimson/30 bg-crimson/10 px-3 py-2 text-crimson">
            {{ actionError }}
          </div>

          <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
            <!-- Interactive 3D Preview -->
            <div class="md:col-span-2">
              <p class="mb-1 font-semibold text-burgundy">Pratinjau 3D Interaktif (GLB)</p>
              <div ref="viewportRef" class="relative h-64 w-full overflow-hidden rounded-md border border-burgundy/15 bg-[#f6f1ea]">
                <div v-if="modelError" class="flex h-full items-center justify-center p-4 text-center text-crimson">
                  {{ modelError }}
                </div>
              </div>
            </div>

            <!-- Dedicated 2D Top-Down & Thumbnail -->
            <div class="space-y-3">
              <div>
                <p class="mb-1 font-semibold text-burgundy">Tampak Atas 2D (Denah)</p>
                <div class="flex h-28 items-center justify-center rounded-md border border-burgundy/15 bg-white p-2">
                  <img
                    v-if="aiStore.previewData.preview_urls?.topdown"
                    :src="resolveApiMediaUrl(aiStore.previewData.preview_urls.topdown)"
                    alt="Pratinjau 2D Tampak Atas"
                    class="max-h-full max-w-full object-contain"
                  />
                </div>
              </div>
              <div>
                <p class="mb-1 font-semibold text-burgundy">Thumbnail Katalog</p>
                <div class="flex h-28 items-center justify-center rounded-md border border-burgundy/15 bg-white p-2">
                  <img
                    v-if="aiStore.previewData.preview_urls?.thumbnail"
                    :src="resolveApiMediaUrl(aiStore.previewData.preview_urls.thumbnail)"
                    alt="Thumbnail Katalog"
                    class="max-h-full max-w-full rounded object-contain"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- Editable Name & Metadata -->
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Nama di Katalog Saya</label>
              <input v-model="editNama" type="text" class="w-full rounded-md border border-burgundy/20 bg-white px-3 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
            <div>
              <label class="mb-1 block font-semibold text-burgundy">Kategori</label>
              <input v-model="editKategori" type="text" class="w-full rounded-md border border-burgundy/20 bg-white px-3 py-2 text-xs text-ink focus:border-crimson focus:outline-none" />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 rounded-md border border-burgundy/15 bg-champagne/40 p-3 sm:grid-cols-4">
            <div>
              <span class="block text-[10px] uppercase text-muted">Dimensi</span>
              <strong class="text-burgundy">
                {{ aiStore.previewData.resolved_spec?.panjang }}×{{ aiStore.previewData.resolved_spec?.lebar }}×{{ aiStore.previewData.resolved_spec?.tinggi }} cm
              </strong>
            </div>
            <div>
              <span class="block text-[10px] uppercase text-muted">Metode</span>
              <strong class="text-burgundy">
                {{ aiStore.previewData.resolved_method === 'text_to_3d' ? 'Text-to-3D' : 'Parametrik 3D' }}
              </strong>
            </div>
            <div>
              <span class="block text-[10px] uppercase text-muted">Poligon / Ukuran</span>
              <strong class="text-burgundy">
                {{ aiStore.previewData.validation_report?.glb?.triangleCount || 0 }} tri ·
                {{ Math.max(1, Math.round((aiStore.previewData.validation_report?.glb?.bytes || 0) / 1024)) }} KB
              </strong>
            </div>
            <div>
              <span class="block text-[10px] uppercase text-muted">Harga / Visibilitas</span>
              <strong class="text-burgundy">Belum ditetapkan · Privat</strong>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-burgundy/15 pt-3">
            <button
              type="button"
              :disabled="busy"
              class="rounded-md border border-crimson/35 bg-white px-4 py-2 text-xs font-semibold text-crimson hover:bg-crimson/10 transition disabled:opacity-50"
              @click="rejectAndDelete"
            >
              Tolak &amp; Hapus Pratinjau
            </button>
            <div class="flex gap-2">
              <button
                type="button"
                class="rounded-md border border-burgundy/20 bg-white px-4 py-2 text-xs font-semibold text-burgundy hover:bg-champagne transition"
                @click="aiStore.closePreview()"
              >
                Periksa Nanti
              </button>
              <button
                type="button"
                :disabled="busy"
                class="flex items-center gap-1.5 rounded-md bg-crimson px-4 py-2 text-xs font-semibold text-ivory hover:bg-crimson-dark transition disabled:opacity-50"
                @click="approveAndSave"
              >
                <i v-if="busy" class="fa-solid fa-circle-notch fa-spin"></i>
                <i v-else class="fa-solid fa-check"></i>
                Simpan ke Katalog Saya
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
