<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'
import { useNotificationStore } from '../stores/notifications'
import { useAiGenerationStore } from '../stores/aiGeneration'
import LogoutModal from './LogoutModal.vue'
import logoIvory from '../assets/brand/wedspace-logo-ivory.svg'

defineProps({
  mode: { type: String, default: 'public' },
  sidebarTerbuka: { type: Boolean, default: false },
})
defineEmits(['toggle-sidebar'])

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const subStore = useSubscriptionStore()
const notifStore = useNotificationStore()
const aiGenStore = useAiGenerationStore()
const menuTerbuka = ref(false)
const modalLogout = ref(false)
const notifTerbuka = ref(false)

const daftarNotifikasi = computed(() => notifStore.items)
const jumlahBelumDibaca = computed(() => notifStore.unreadCount)

function toggleNotifikasi() {
  notifTerbuka.value = !notifTerbuka.value
  if (notifTerbuka.value) {
    notifStore.markAllAsRead()
  }
}

function formatWaktuNotif(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function jalankanAksiNotif(item) {
  notifStore.markAsRead(item.id)
  notifTerbuka.value = false
  if (item.actionType === 'ai_preview' && item.jobId) {
    aiGenStore.openPreview(item.jobId)
  } else if (item.actionType === 'route' && item.routePath) {
    router.push(item.routePath)
  }
}

onMounted(() => {
  if (auth.user?.id) {
    notifStore.loadForCurrentUser()
  }
})

watch(
  () => auth.user?.id,
  (uid) => {
    if (uid) notifStore.loadForCurrentUser()
    else notifStore.reset()
  }
)

import { API_BASE } from '../config/api'

const menuPublik = [
  { nama: 'Home', ke: '/' },
  { nama: 'Tentang', ke: '/#tentang' },
  { nama: 'Fitur', ke: '/#fitur' },
  { nama: 'Cara Kerja', ke: '/#cara-kerja' },
]

const avatarUrl = computed(() => {
  const foto = auth.user?.foto_profil
  if (!foto) return ''
  if (/^https?:\/\//.test(foto)) return foto
  return `${API_BASE}${foto.startsWith('/') ? foto : `/${foto}`}`
})

const inisial = computed(() => (auth.user?.nama || '?').trim().charAt(0).toUpperCase())

function tutupMenuPublik() {
  menuTerbuka.value = false
}

function konfirmasiLogout() {
  auth.logout()
  subStore.kosongkan()
  notifStore.reset()
  aiGenStore.reset()
  modalLogout.value = false
  menuTerbuka.value = false
  router.push('/login')
}

function kePengaturanAkun() {
  notifTerbuka.value = false
  router.push('/akun')
}

watch(
  () => route.fullPath,
  () => {
    menuTerbuka.value = false
    notifTerbuka.value = false
  },
)
</script>

<template>
  <header
    class="sticky top-0 z-50 border-b border-ivory/12 bg-burgundy-deep/95 text-ivory backdrop-blur-md transition-colors"
  >
    <!-- Topbar mode aplikasi: deep maroon editorial, bentuk tegas -->
    <nav v-if="mode === 'app'" class="flex items-center justify-between gap-3 px-4 py-2.5 md:px-7">
      <div class="flex items-center gap-3">
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-[3px] border border-ivory/25 bg-burgundy text-ivory transition-colors hover:bg-burgundy-soft md:hidden"
          :aria-label="sidebarTerbuka ? 'Tutup navigasi' : 'Buka navigasi'"
          :aria-expanded="sidebarTerbuka ? 'true' : 'false'"
          aria-controls="app-sidebar"
          @click="$emit('toggle-sidebar')"
        >
          <i :class="['fa-solid text-xs', sidebarTerbuka ? 'fa-xmark' : 'fa-bars']"></i>
        </button>
        <RouterLink to="/dashboard" class="group flex items-center gap-2.5">
          <img
            :src="logoIvory"
            alt="Logo WedSpace"
            class="h-7 w-7 shrink-0 object-contain transition-transform duration-200 group-hover:scale-105 md:h-8 md:w-8"
          />
          <span class="flex items-baseline gap-2">
            <span class="font-heading text-2xl font-black tracking-tight text-ivory">WedSpace</span>
            <span class="hidden text-[0.625rem] font-medium uppercase tracking-[0.2em] text-ivory/55 sm:inline-block">
              {{ auth.adalahAdmin ? 'Admin' : 'Workspace' }}
            </span>
          </span>
        </RouterLink>
      </div>

      <div class="flex items-center gap-2.5">
        <div class="relative">
          <button
            type="button"
            class="relative flex h-8 w-8 items-center justify-center rounded-[3px] bg-burgundy/70 text-ivory transition-colors hover:bg-burgundy-soft"
            aria-label="Notifikasi"
            :aria-expanded="notifTerbuka ? 'true' : 'false'"
            @click="toggleNotifikasi"
          >
            <i class="fa-regular fa-bell text-xs"></i>
            <span
              v-if="jumlahBelumDibaca > 0"
              data-testid="navbar-notif-dot"
              aria-hidden="true"
              class="pointer-events-none absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-ivory ring-1 ring-burgundy-deep"
            ></span>
          </button>
          <div
            v-if="notifTerbuka"
            class="ws-paper-card absolute right-0 z-50 mt-2.5 w-80 max-w-[calc(100vw-2rem)] overflow-hidden"
          >
            <div class="flex items-center justify-between border-b border-burgundy/15 bg-champagne px-4 py-2.5">
              <p class="ws-eyebrow !text-burgundy">Notifikasi</p>
              <button
                v-if="daftarNotifikasi.length > 0"
                type="button"
                class="rounded-[2px] bg-crimson px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-wider text-ivory transition-colors hover:bg-burgundy"
                @click="notifStore.clearAll()"
              >
                Bersihkan
              </button>
            </div>
            <div v-if="daftarNotifikasi.length > 0" class="max-h-80 divide-y divide-burgundy/10 overflow-y-auto">
              <div
                v-for="item in daftarNotifikasi"
                :key="item.id"
                class="flex items-start gap-2.5 px-4 py-3 transition-colors hover:bg-champagne/40"
              >
                <span
                  class="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[11px]"
                  :class="item.category === 'payment'
                    ? 'bg-emerald-100 text-emerald-700'
                    : item.type === 'error'
                      ? 'bg-rose-100 text-crimson'
                      : 'bg-champagne text-crimson'"
                >
                  <i
                    class="fa-solid"
                    :class="item.category === 'payment'
                      ? 'fa-circle-check'
                      : item.category === 'ai_decoration'
                        ? 'fa-wand-magic-sparkles'
                        : 'fa-bell'"
                  ></i>
                </span>
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline justify-between gap-2">
                    <p class="truncate text-xs font-bold text-burgundy">{{ item.title }}</p>
                    <span class="flex-shrink-0 text-[10px] text-muted">{{ formatWaktuNotif(item.createdAt) }}</span>
                  </div>
                  <p class="mt-0.5 text-[11.5px] leading-snug text-muted">
                    {{ item.message }}
                  </p>
                  <button
                    v-if="item.actionLabel && (item.actionType === 'route' || (item.actionType === 'ai_preview' && aiGenStore.reviewReadyJobs.some((j) => j.job_id === item.jobId)))"
                    type="button"
                    class="mt-1.5 rounded-[2px] bg-crimson px-2.5 py-1 text-[10.5px] font-semibold text-ivory transition-colors hover:bg-burgundy"
                    @click="jalankanAksiNotif(item)"
                  >
                    {{ item.actionLabel }}
                  </button>
                </div>
              </div>
            </div>
            <div v-else class="px-4 py-5 text-center">
              <p class="text-xs italic text-muted">Belum ada notifikasi.</p>
            </div>
          </div>
        </div>

        <button
          type="button"
          class="flex items-center gap-2.5 rounded-[3px] bg-burgundy/70 py-1 pl-1 pr-3 text-ivory transition-colors hover:bg-burgundy-soft"
          aria-label="Pengaturan akun"
          title="Pengaturan akun"
          @click="kePengaturanAkun"
        >
          <span class="flex h-6 w-6 items-center justify-center overflow-hidden rounded-[2px] bg-ivory font-heading text-xs font-bold text-burgundy">
            <img v-if="avatarUrl" :src="avatarUrl" alt="Foto profil" class="h-full w-full object-cover" />
            <span v-else>{{ inisial }}</span>
          </span>
          <span class="hidden max-w-32 truncate text-xs font-medium tracking-wide text-ivory sm:block">
            {{ auth.user?.nama || 'Akun' }}
          </span>
          <i class="fa-solid fa-chevron-down hidden text-[0.6rem] text-ivory/60 sm:block"></i>
        </button>
      </div>
    </nav>

    <!-- Navbar publik: minimalis, elegan, compact ala Maison Rouge -->
    <nav v-else class="mx-auto max-w-6xl px-6 py-3 md:px-10" aria-label="Navigasi utama">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <!-- Brand Identity WedSpace -->
        <RouterLink to="/" class="group inline-flex items-center gap-2.5" @click="tutupMenuPublik">
          <img
            :src="logoIvory"
            alt="Logo WedSpace"
            class="h-7 w-7 shrink-0 object-contain transition-transform duration-200 group-hover:scale-105 md:h-8 md:w-8"
          />
          <span class="font-heading text-xl font-black tracking-tight text-ivory md:text-2xl">
            WedSpace
          </span>
        </RouterLink>

        <!-- Tombol Hamburger (Hanya muncul di mobile) -->
        <button
          type="button"
          class="flex h-9 w-9 items-center justify-center rounded-full border border-ivory/25 text-ivory transition-colors hover:bg-ivory/10 md:hidden"
          :aria-label="menuTerbuka ? 'Tutup menu navigasi' : 'Buka menu navigasi'"
          :aria-expanded="menuTerbuka ? 'true' : 'false'"
          aria-controls="nav-menu-publik"
          @click="menuTerbuka = !menuTerbuka"
        >
          <i :class="['fa-solid text-sm', menuTerbuka ? 'fa-xmark' : 'fa-bars']"></i>
        </button>

        <!-- Daftar Navigasi Utama (CAPSLOCK semua untuk navigasi navbar) -->
        <ul
          id="nav-menu-publik"
          :class="[
            menuTerbuka ? 'flex' : 'hidden md:flex',
            'mt-3 w-full flex-col gap-1 border-t border-ivory/15 pt-3 md:mt-0 md:w-auto md:flex-row md:items-center md:gap-6 md:border-0 md:pt-0',
          ]"
        >
          <li v-for="m in menuPublik" :key="m.ke">
            <RouterLink
              :to="m.ke"
              class="block py-2 text-xs font-medium uppercase tracking-[0.12em] text-ivory/82 transition-colors hover:text-ivory md:py-1"
              @click="tutupMenuPublik"
            >
              {{ m.nama }}
            </RouterLink>
          </li>

          <template v-if="!auth.sudahLogin">
            <li class="mt-2 border-t border-ivory/15 pt-3 md:mt-0 md:border-0 md:pt-0">
              <RouterLink
                to="/login"
                class="block py-2 text-xs font-medium uppercase tracking-[0.12em] text-ivory/88 transition-colors hover:text-ivory md:py-1"
                @click="tutupMenuPublik"
              >
                Login
              </RouterLink>
            </li>
            <li class="pt-1 md:pt-0">
              <RouterLink
                to="/login"
                class="mr-btn-ivory w-full !px-5 !py-2 text-center !text-xs uppercase tracking-[0.08em] md:w-auto"
                @click="tutupMenuPublik"
              >
                Mulai Merancang
              </RouterLink>
            </li>
          </template>
          <template v-else>
            <li class="mt-2 border-t border-ivory/15 pt-3 md:mt-0 md:border-0 md:pt-0">
              <RouterLink
                to="/dashboard"
                class="mr-btn-ivory w-full !px-5 !py-2 text-center !text-xs uppercase tracking-[0.08em] md:w-auto"
                @click="tutupMenuPublik"
              >
                Workspace
              </RouterLink>
            </li>
            <li>
              <button
                type="button"
                class="block w-full py-2 text-left text-xs font-medium uppercase tracking-[0.12em] text-ivory/82 transition-colors hover:text-ivory md:w-auto md:py-1"
                @click="modalLogout = true; tutupMenuPublik()"
              >
                Logout
              </button>
            </li>
          </template>
        </ul>
      </div>
    </nav>

    <button
      v-if="mode === 'app' && notifTerbuka"
      class="fixed inset-0 z-40 cursor-default"
      aria-hidden="true"
      tabindex="-1"
      @click="notifTerbuka = false"
    ></button>

    <LogoutModal
      :tampil="modalLogout" :nama="auth.user?.nama || ''"
      @batal="modalLogout = false" @konfirmasi="konfirmasiLogout"
    />
  </header>
</template>
