<script setup>
import { ref, onMounted, onUnmounted } from 'vue'

const slides = [
  {
    src: '/images/venues/venue-crimson-garden.png',
    alt: 'Resepsi pernikahan elegan di bawah kanopi pohon berlampu hangat dengan rangkaian mawar merah tua dan meja makan berbalut linen burgundy',
    title: 'Crimson Garden Gala',
    subtitle: 'Signature Burgundy Theme',
    position: 'object-[center_60%]',
  },
  {
    src: '/images/venues/venue-crimson-ballroom.png',
    alt: 'Grand ballroom pernikahan mewah dengan tirai beludru burgundy, lampu gantung kristal, dan centerpiece mawar merah tua',
    title: 'Velvet Grand Ballroom',
    subtitle: 'Burgundy Drapery & Chandeliers',
    position: 'object-[center_45%]',
  },
  {
    src: '/images/venues/venue-royal-pelaminan.png',
    alt: 'Pelaminan pernikahan elegan dengan tirai plafon dramatis, ronce melati gantung, rangkaian bunga merah putih, dan lorong bercahaya',
    title: 'Royal Nusantara Pelaminan',
    subtitle: 'Drapery & Floral Stage',
    position: 'object-[center_55%]',
  },
  {
    src: '/images/venues/venue-emerald-ballroom.png',
    alt: 'Ballroom resepsi pernikahan dengan tirai beludru hijau zamrud, bunga gantung wisteria, lampu kristal, dan lorong putih menuju pelaminan',
    title: 'Emerald Velvet Hall',
    subtitle: 'Aisle & Lounge Composition',
    position: 'object-[center_48%]',
  },
  {
    src: '/images/venues/venue-crimson-oriental.png',
    alt: 'Venue pernikahan tematik oriental dengan latar tirai merah tua, instalasi bulan bercahaya, lampion sutra, dan lorong bunga merah',
    title: 'Crimson Oriental Pavilion',
    subtitle: 'Thematic Stage & Lanterns',
    position: 'object-[center_50%]',
  },
  {
    src: '/images/venues/venue-botanical-hall.png',
    alt: 'Aula resepsi pernikahan dengan tirai gading, untaian dedaunan hijau, lampu gantung kristal, dan tata meja bundar tamu',
    title: 'Warm Botanical Hall',
    subtitle: 'Round Table & Lighting Layout',
    position: 'object-[center_55%]',
  },
]

const currentIndex = ref(0)
const isHovered = ref(false)
const isFocused = ref(false)
const prefersReducedMotion = ref(false)

let timer = null
let mediaQuery = null
let touchStartX = 0
let touchStartY = 0

const startAutoSlide = () => {
  stopAutoSlide()
  if (isHovered.value || isFocused.value || prefersReducedMotion.value) {
    return
  }
  timer = setInterval(() => {
    nextSlide()
  }, 5000)
}

const stopAutoSlide = () => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

const nextSlide = () => {
  currentIndex.value = (currentIndex.value + 1) % slides.length
}

const prevSlide = () => {
  currentIndex.value = (currentIndex.value - 1 + slides.length) % slides.length
}

const goToSlide = (index) => {
  currentIndex.value = index
  resetTimer()
}

const resetTimer = () => {
  stopAutoSlide()
  if (!isHovered.value && !isFocused.value && !prefersReducedMotion.value) {
    startAutoSlide()
  }
}

const onMouseEnter = () => {
  isHovered.value = true
  stopAutoSlide()
}

const onMouseLeave = () => {
  isHovered.value = false
  if (!isFocused.value) {
    startAutoSlide()
  }
}

const onFocusIn = () => {
  isFocused.value = true
  stopAutoSlide()
}

const onFocusOut = (e) => {
  if (!e.currentTarget.contains(e.relatedTarget)) {
    isFocused.value = false
    if (!isHovered.value) {
      startAutoSlide()
    }
  }
}

const handleTouchStart = (e) => {
  if (e.touches && e.touches.length > 0) {
    touchStartX = e.touches[0].clientX
    touchStartY = e.touches[0].clientY
  }
}

const handleTouchEnd = (e) => {
  if (!e.changedTouches || e.changedTouches.length === 0) return
  const touchEndX = e.changedTouches[0].clientX
  const touchEndY = e.changedTouches[0].clientY
  const diffX = touchEndX - touchStartX
  const diffY = touchEndY - touchStartY

  if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 40) {
    if (diffX < 0) {
      nextSlide()
    } else {
      prevSlide()
    }
    resetTimer()
  }
}

const handleMotionPreference = (e) => {
  prefersReducedMotion.value = e.matches
  if (e.matches) {
    stopAutoSlide()
  } else if (!isHovered.value && !isFocused.value) {
    startAutoSlide()
  }
}

onMounted(() => {
  if (typeof window !== 'undefined' && window.matchMedia) {
    mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    prefersReducedMotion.value = mediaQuery.matches
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleMotionPreference)
    } else if (mediaQuery.addListener) {
      mediaQuery.addListener(handleMotionPreference)
    }
  }

  if (!prefersReducedMotion.value) {
    startAutoSlide()
  }
})

onUnmounted(() => {
  stopAutoSlide()
  if (mediaQuery) {
    if (mediaQuery.removeEventListener) {
      mediaQuery.removeEventListener('change', handleMotionPreference)
    } else if (mediaQuery.removeListener) {
      mediaQuery.removeListener(handleMotionPreference)
    }
  }
})
</script>

<template>
  <section class="relative overflow-hidden bg-burgundy text-ivory">
    <div class="grid w-full lg:min-h-[610px] lg:max-h-[710px] lg:grid-cols-12">
      <!-- Left Editorial Column: Damask Burgundy Pattern Backdrop + Crisp Typography -->
      <div class="relative flex flex-col justify-center overflow-hidden px-6 py-10 sm:px-10 md:px-14 lg:col-span-6 lg:py-12 xl:px-16">
        <!-- Damask Burgundy Wallpaper (sebelah kiri halaman home bagian paling atas) -->
        <div
          class="pointer-events-none absolute inset-0 bg-cover bg-center"
          style="background-image: url('/images/hero/hero-damask-backdrop.png');"
          aria-hidden="true"
        ></div>
        <!-- Subtle vignette to keep damask visible while ensuring crisp ivory text legibility -->
        <div
          class="pointer-events-none absolute inset-0 bg-gradient-to-br from-burgundy-deep/65 via-burgundy/40 to-burgundy-deep/70"
          aria-hidden="true"
        ></div>

        <div class="mr-animate-in relative z-10 max-w-lg">
          <p class="text-[0.7rem] font-medium uppercase tracking-[0.22em] text-ivory/80">
            WedSpace &middot; Venue Planning Workspace
          </p>

          <h1 class="font-heading mt-3 text-3xl font-black leading-[1.06] tracking-[-0.03em] text-ivory sm:text-4xl lg:text-[44px] xl:text-[48px]">
            Rancang Venue Pernikahan dalam Satu Workspace
          </h1>

          <p class="mt-3.5 max-w-md text-sm leading-relaxed text-ivory/85 sm:text-[0.95rem]">
            Bantu Wedding Organizer menyusun tata letak 2D, memvisualisasikan dekorasi dalam ruang 3D, dan memperkirakan biaya secara terstruktur.
          </p>

          <div class="mt-6 flex flex-wrap items-center gap-3.5">
            <RouterLink to="/login" class="mr-btn-ivory">
              Mulai Merancang
            </RouterLink>
            <RouterLink to="/#cara-kerja" class="mr-btn-outline-ivory">
              Lihat Cara Kerja
            </RouterLink>
          </div>
        </div>
      </div>

      <!-- Right Visual Column: Balanced Editorial Photograph Carousel -->
      <div
        class="relative min-h-[340px] sm:min-h-[420px] lg:col-span-6 lg:min-h-[610px] lg:max-h-[710px]"
        role="region"
        aria-roledescription="carousel"
        aria-label="Inspirasi Venue Slideshow"
        @mouseenter="onMouseEnter"
        @mouseleave="onMouseLeave"
        @focusin="onFocusIn"
        @focusout="onFocusOut"
      >
        <div
          class="relative h-full w-full overflow-hidden bg-burgundy-deep"
          @touchstart.passive="handleTouchStart"
          @touchend.passive="handleTouchEnd"
        >
          <div
            class="flex h-full w-full transition-transform duration-700 ease-out"
            :style="{
              transform: `translateX(-${currentIndex * 100}%)`,
              transitionDuration: prefersReducedMotion ? '0ms' : '700ms',
            }"
          >
            <div
              v-for="(slide, index) in slides"
              :key="slide.src"
              :id="`venue-slide-${index}`"
              role="group"
              aria-roledescription="slide"
              :aria-label="`Slide ${index + 1} dari ${slides.length}: ${slide.title}`"
              :aria-hidden="currentIndex !== index"
              class="relative h-full min-h-[340px] w-full flex-shrink-0 sm:min-h-[420px] lg:min-h-[610px] lg:max-h-[710px]"
            >
              <img
                :src="slide.src"
                :alt="slide.alt"
                class="h-full w-full object-cover"
                :class="slide.position"
                loading="eager"
              />
              <!-- Subtle burgundy vignette for seamless editorial blend -->
              <div
                class="pointer-events-none absolute inset-0 bg-gradient-to-t from-burgundy-deep/85 via-burgundy-deep/15 to-burgundy-deep/20"
                aria-hidden="true"
              ></div>
            </div>
          </div>

          <!-- Minimal Editorial Caption & Slide Controls -->
          <div class="absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-4 px-6 pb-6 pt-12 sm:px-8 sm:pb-8">
            <div>
              <p class="text-[0.65rem] font-medium uppercase tracking-[0.2em] text-ivory/70">
                0{{ currentIndex + 1 }} / 0{{ slides.length }} &mdash; {{ slides[currentIndex].subtitle }}
              </p>
              <p class="font-heading mt-1 text-2xl font-medium text-ivory">
                {{ slides[currentIndex].title }}
              </p>
            </div>

            <div class="flex items-center gap-3">
              <div
                class="flex items-center gap-1.5"
                role="tablist"
                aria-label="Pilih gambar inspirasi venue"
              >
                <button
                  v-for="(slide, index) in slides"
                  :key="slide.src"
                  type="button"
                  role="tab"
                  :id="`venue-indicator-${index}`"
                  :aria-selected="currentIndex === index"
                  :aria-controls="`venue-slide-${index}`"
                  :aria-label="`Pilih slide ${index + 1}: ${slide.title}`"
                  @click="goToSlide(index)"
                  class="flex h-6 items-center justify-center px-0.5 focus:outline-none focus-visible:ring-1 focus-visible:ring-ivory"
                >
                  <span
                    class="block h-[2px] transition-all duration-300"
                    :class="currentIndex === index ? 'w-7 bg-ivory' : 'w-3 bg-ivory/35 hover:bg-ivory/70'"
                  ></span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Screen Reader Live Status -->
        <span class="sr-only" aria-live="polite">
          Slide {{ currentIndex + 1 }} dari {{ slides.length }}: {{ slides[currentIndex].title }}
        </span>
      </div>
    </div>
  </section>
</template>
