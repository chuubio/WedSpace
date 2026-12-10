<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { API_BASE } from '../config/api'
import { resolveDecorationImageUrl } from '../utils/mediaUrl'
import {
  hasGlbModel,
  hasProceduralGeometry,
  getCachedAsset3DThumbnail,
  loadAsset3DThumbnail,
  renderAssetThumbnail,
} from '../utils/workspace3d/AssetThumbnail'

const props = defineProps({
  dekorasi: { type: Object, required: true },
  alt: { type: String, default: '' },
  imgClass: { type: String, default: '' },
  lazy: { type: Boolean, default: true },
  compact: { type: Boolean, default: false },
  showMissingBadge: { type: Boolean, default: false },
})

const rootRef = ref(null)
const isVisible = ref(!props.lazy)
const imgFailed = ref(false)
const libThumbFailed = ref(false)
const glbThumbUrl = ref('')
const glbLoading = ref(false)
const glbFailed = ref(false)
const procThumbUrl = ref('')

let activeSeq = 0
let observer = null

const primaryImageUrl = computed(() => {
  if (imgFailed.value) return ''
  return resolveDecorationImageUrl(props.dekorasi)
})

const libraryThumbUrl = computed(() => {
  if (libThumbFailed.value) return ''
  const tp = props.dekorasi?.Model3DLibrary?.thumbnail_path
  if (!tp) return ''
  const s = String(tp).trim()
  if (!s) return ''
  return s.startsWith('http') ? s : `${API_BASE}${s}`
})

const hasRenderableGlb = computed(() => hasGlbModel(props.dekorasi))

const resolvedSrc = computed(() => {
  if (primaryImageUrl.value) return primaryImageUrl.value
  if (libraryThumbUrl.value) return libraryThumbUrl.value
  if (glbThumbUrl.value) return glbThumbUrl.value
  if (procThumbUrl.value) return procThumbUrl.value
  return ''
})

const isUploadedPhoto = computed(() => Boolean(primaryImageUrl.value || libraryThumbUrl.value))

const altText = computed(() => props.alt || props.dekorasi?.nama_dekorasi || 'Pratinjau dekorasi')

function triggerModelOrProceduralPreview() {
  const dek = props.dekorasi
  if (!dek) return
  if (primaryImageUrl.value || libraryThumbUrl.value) return

  const seq = ++activeSeq

  if (hasRenderableGlb.value && !glbFailed.value) {
    const cached = getCachedAsset3DThumbnail(dek)
    if (cached) {
      glbThumbUrl.value = cached
      glbLoading.value = false
      return
    }
    if (!isVisible.value) return

    glbLoading.value = true
    loadAsset3DThumbnail(dek).then((url) => {
      if (seq !== activeSeq) return
      glbLoading.value = false
      if (url) {
        glbThumbUrl.value = url
      } else {
        glbFailed.value = true
        if (hasProceduralGeometry(dek)) {
          procThumbUrl.value = renderAssetThumbnail(dek)
        }
      }
    })
    return
  }

  if (hasProceduralGeometry(dek)) {
    if (!isVisible.value) return
    procThumbUrl.value = renderAssetThumbnail(dek)
  }
}

function resetAndResolve() {
  activeSeq += 1
  imgFailed.value = false
  libThumbFailed.value = false
  glbThumbUrl.value = ''
  glbLoading.value = false
  glbFailed.value = false
  procThumbUrl.value = ''
  triggerModelOrProceduralPreview()
}

function onImgError() {
  if (primaryImageUrl.value) {
    imgFailed.value = true
    triggerModelOrProceduralPreview()
    return
  }
  if (libraryThumbUrl.value) {
    libThumbFailed.value = true
    triggerModelOrProceduralPreview()
  }
}

watch(
  () => [
    props.dekorasi?.id,
    props.dekorasi?.gambar,
    props.dekorasi?.gambar_signed_url,
    props.dekorasi?.model_3d,
    props.dekorasi?.model_3d_signed_url,
    props.dekorasi?.model_3d_source,
    props.dekorasi?.Model3DLibrary?.file_path,
    props.dekorasi?.Model3DLibrary?.thumbnail_path,
    props.dekorasi?.updated_at,
    props.dekorasi?.updatedAt,
  ],
  resetAndResolve,
  { immediate: true }
)

watch(isVisible, (visible) => {
  if (visible && !resolvedSrc.value && !glbLoading.value) {
    triggerModelOrProceduralPreview()
  }
})

onMounted(() => {
  if (!props.lazy || typeof IntersectionObserver === 'undefined') {
    isVisible.value = true
    return
  }
  if (!rootRef.value) {
    isVisible.value = true
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        isVisible.value = true
        observer?.disconnect()
        observer = null
      }
    },
    { rootMargin: '240px' }
  )
  observer.observe(rootRef.value)
})

onUnmounted(() => {
  activeSeq += 1
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div
    ref="rootRef"
    class="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#F7F1E8]"
  >
    <img
      v-if="resolvedSrc"
      :src="resolvedSrc"
      :alt="altText"
      :class="[
        'h-full w-full transition-transform duration-300',
        isUploadedPhoto ? 'object-contain p-1' : 'object-contain p-1.5',
        imgClass,
      ]"
      @error="onImgError"
    />

    <div
      v-else-if="glbLoading || (hasRenderableGlb && !glbFailed && !isVisible)"
      class="flex flex-col items-center justify-center gap-1.5 px-2 text-center text-burgundy/65"
    >
      <i class="fa-solid fa-circle-notch fa-spin text-sm text-crimson"></i>
      <span v-if="!compact" class="text-[0.65rem] font-medium tracking-wide">
        Memuat pratinjau…
      </span>
    </div>

    <div
      v-else
      class="flex flex-col items-center justify-center gap-1 px-3 text-center text-muted"
      title="Dekorasi ini belum memiliki gambar atau model 3D yang dapat dirender"
    >
      <i class="fa-regular fa-image text-lg text-burgundy/40"></i>
      <span v-if="!compact" class="text-[0.65rem] font-medium text-burgundy/65">
        Pratinjau belum tersedia
      </span>
      <span
        v-if="showMissingBadge && !compact"
        class="rounded-[2px] bg-crimson/10 px-1.5 py-0.5 text-[0.58rem] font-semibold uppercase tracking-wider text-crimson"
      >
        Perlu aset visual
      </span>
    </div>
  </div>
</template>
