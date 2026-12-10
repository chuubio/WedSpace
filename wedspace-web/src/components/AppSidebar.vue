<script setup>
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'
import { useNotificationStore } from '../stores/notifications'
import { useAiGenerationStore } from '../stores/aiGeneration'
import LogoutModal from './LogoutModal.vue'

defineProps({ terbuka: Boolean })
defineEmits(['tutup'])

const router = useRouter()
const auth = useAuthStore()
const subStore = useSubscriptionStore()
const notifStore = useNotificationStore()
const aiGenStore = useAiGenerationStore()
const modalLogout = ref(false)

import { API_BASE } from '../config/api'

const menuUtama = [
  { nama: 'Dashboard', ke: '/dashboard', ikon: 'fa-gauge' },
  { nama: 'Proyek Saya', ke: '/proyek', ikon: 'fa-folder-open' },
  { nama: 'Katalog Saya', ke: '/katalog/saya', ikon: 'fa-box-open' },
  { nama: 'Katalog Komunitas', ke: '/katalog/komunitas', ikon: 'fa-users-viewfinder' },
  { nama: 'Langganan', ke: '/langganan', ikon: 'fa-crown' },
]

// Admin tidak memakai menu WO (proyek & katalog) — hanya dashboard dan kelola data dekorasi
const menuAdmin = [
  { nama: 'Dashboard', ke: '/dashboard', ikon: 'fa-gauge' },
  { nama: 'Data Dekorasi', ke: '/admin/dekorasi', ikon: 'fa-box-archive' },
  { nama: 'Manajemen Langganan', ke: '/admin/langganan', ikon: 'fa-crown' },
]

const avatarUrl = computed(() => {
  const foto = auth.user?.foto_profil
  if (!foto) return ''
  if (/^https?:\/\//.test(foto)) return foto
  return `${API_BASE}${foto.startsWith('/') ? foto : `/${foto}`}`
})

const inisial = computed(() => (auth.user?.nama || '?').trim().charAt(0).toUpperCase())

function konfirmasiLogout() {
  auth.logout()
  subStore.kosongkan()
  notifStore.reset()
  aiGenStore.reset()
  modalLogout.value = false
  router.push('/login')
}
</script>

<template>
  <aside
    id="app-sidebar"
    :class="[
      'ws-app-sidebar fixed inset-y-0 left-0 z-40 flex w-56 shrink-0 flex-col border-r border-ivory/12 bg-burgundy-deep text-ivory transition-transform duration-200',
      'md:z-auto md:translate-x-0',
      terbuka ? 'translate-x-0' : '-translate-x-full',
    ]"
  >
    <!-- Header Sidebar Deep Maroon -->
    <div class="shrink-0 border-b border-ivory/12 px-4 py-3 pt-16 md:py-3">
      <div class="flex items-center justify-between gap-2">
        <div>
          <p class="text-[0.6rem] font-medium uppercase tracking-[0.2em] text-ivory/55">
            {{ auth.adalahAdmin ? 'Administrator' : 'Wedding Organizer' }}
          </p>
          <p class="font-heading mt-0.5 text-base font-bold leading-tight text-ivory">
            {{ auth.adalahAdmin ? 'Panel Admin' : 'Buku Rancangan' }}
          </p>
        </div>
        <button
          type="button"
          class="flex h-7 w-7 items-center justify-center rounded-[3px] border border-ivory/25 text-ivory hover:bg-burgundy-soft md:hidden"
          aria-label="Tutup menu navigasi"
          @click="$emit('tutup')"
        >
          <i class="fa-solid fa-xmark text-xs"></i>
        </button>
      </div>
    </div>

    <nav class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 py-2.5">
      <template v-if="auth.adalahAdmin">
        <p class="px-3 pb-1 text-[0.62rem] font-medium uppercase tracking-[0.18em] text-ivory/45">Menu Admin</p>
        <RouterLink
          v-for="m in menuAdmin"
          :key="m.ke"
          :to="m.ke"
          class="flex items-center gap-2.5 rounded-[3px] border-l-2 border-transparent px-3 py-1.5 text-sm font-medium text-ivory/75 transition-colors hover:bg-burgundy/70 hover:text-ivory"
          active-class="!border-ivory !bg-crimson !font-semibold !text-ivory"
          @click="$emit('tutup')"
        >
          <i :class="['fa-solid w-4 text-center text-xs', m.ikon]"></i>
          <span>{{ m.nama }}</span>
        </RouterLink>
      </template>

      <template v-else>
        <p class="px-3 pb-1 text-[0.62rem] font-medium uppercase tracking-[0.18em] text-ivory/45">Menu Utama</p>
        <RouterLink
          v-for="m in menuUtama"
          :key="m.ke"
          :to="m.ke"
          class="flex items-center gap-2.5 rounded-[3px] border-l-2 border-transparent px-3 py-1.5 text-sm font-medium text-ivory/75 transition-colors hover:bg-burgundy/70 hover:text-ivory"
          active-class="!border-ivory !bg-crimson !font-semibold !text-ivory"
          @click="$emit('tutup')"
        >
          <i :class="['fa-solid w-4 text-center text-xs', m.ikon]"></i>
          <span>{{ m.nama }}</span>
        </RouterLink>
      </template>
    </nav>

    <div class="mt-auto shrink-0 space-y-2 border-t border-ivory/12 bg-burgundy-deep p-2.5">
      <RouterLink
        to="/akun"
        class="flex items-center gap-2.5 rounded-[3px] bg-burgundy/60 px-3 py-2 text-ivory transition-colors hover:bg-burgundy"
        active-class="!bg-burgundy-soft"
        @click="$emit('tutup')"
      >
        <span class="flex h-8 w-8 flex-none items-center justify-center overflow-hidden rounded-[2px] bg-ivory font-heading text-sm font-bold text-burgundy">
          <img v-if="avatarUrl" :src="avatarUrl" alt="Foto profil" class="h-full w-full object-cover" />
          <span v-else>{{ inisial }}</span>
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-xs font-semibold tracking-wide text-ivory">{{ auth.user?.nama || 'Akun' }}</span>
          <span class="block text-[0.7rem] text-ivory/60">Pengaturan akun</span>
        </span>
      </RouterLink>
      <button
        type="button"
        class="ws-btn-outline-cream flex w-full items-center justify-center gap-2 py-2 text-xs uppercase tracking-[0.1em]"
        @click="modalLogout = true"
      >
        <i class="fa-solid fa-right-from-bracket text-xs"></i>Logout
      </button>
    </div>

    <LogoutModal
      :tampil="modalLogout" :nama="auth.user?.nama || ''"
      @batal="modalLogout = false" @konfirmasi="konfirmasiLogout"
    />
  </aside>
</template>

<style scoped>
.ws-app-sidebar {
  height: 100vh;
  height: 100dvh;
}

@media (min-width: 768px) {
  .ws-app-sidebar {
    position: sticky;
    top: 3.3125rem;
    height: calc(100vh - 3.3125rem);
    height: calc(100dvh - 3.3125rem);
    align-self: flex-start;
  }
}
</style>
