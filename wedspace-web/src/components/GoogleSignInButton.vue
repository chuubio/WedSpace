<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'

const props = defineProps({
  text: { type: String, default: 'continue_with' }, // 'continue_with' | 'signup_with' | 'signin_with'
  disabled: { type: Boolean, default: false },
})

const emit = defineEmits(['credential', 'error'])

const clientId = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
const btnContainer = ref(null)
const gsiReady = ref(false)
const gsiError = ref('')
let unmounted = false

function loadGsiScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google)
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]')
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google), { once: true })
      existing.addEventListener('error', () => reject(new Error('Gagal memuat Google Identity Services.')), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => resolve(window.google)
    script.onerror = () => reject(new Error('Gagal memuat Google Identity Services.'))
    document.head.appendChild(script)
  })
}

onBeforeUnmount(() => {
  unmounted = true
})

onMounted(async () => {
  if (!clientId) return
  try {
    await loadGsiScript()
    if (unmounted || !window.google?.accounts?.id || !btnContainer.value) return
    window.google.accounts.id.initialize({
      client_id: clientId,
      ux_mode: 'popup',
      callback: (response) => {
        if (response?.credential) {
          emit('credential', response.credential)
        } else {
          emit('error', 'Kredensial Google tidak diterima. Silakan coba lagi.')
        }
      },
      error_callback: (err) => {
        const type = String(err?.type || '')
        if (type === 'popup_closed') {
          emit('error', 'Proses masuk dengan Google dibatalkan. Silakan coba lagi jika ingin melanjutkan.')
        } else if (type === 'popup_failed_to_open') {
          emit('error', 'Popup Google gagal dibuka. Pastikan pemblokir popup browser tidak menghalangi halaman ini.')
        } else {
          emit('error', 'Autentikasi Google gagal diproses. Silakan coba lagi.')
        }
      },
    })
    window.google.accounts.id.renderButton(btnContainer.value, {
      theme: 'outline',
      size: 'large',
      text: props.text,
      shape: 'rectangular',
      width: Math.min(360, btnContainer.value.offsetWidth || 320),
    })
    gsiReady.value = true
  } catch (err) {
    if (unmounted) return
    gsiError.value = err.message || 'Layanan Google tidak dapat dimuat saat ini.'
    emit('error', gsiError.value)
  }
})
</script>

<template>
  <div class="w-full">
    <div
      v-if="!clientId"
      data-testid="google-signin-unconfigured"
      class="rounded-[3px] border border-burgundy/15 bg-champagne/60 px-4 py-3 text-xs text-muted"
    >
      <i class="fa-brands fa-google mr-1.5 text-burgundy"></i>
      Login dengan Google belum dikonfigurasi pada environment ini (<code class="font-mono text-[0.7rem]">VITE_GOOGLE_CLIENT_ID</code> belum diisi).
    </div>

    <div v-else class="flex flex-col items-center">
      <div
        ref="btnContainer"
        data-testid="google-signin-container"
        class="flex min-h-[44px] w-full items-center justify-center transition-opacity"
        :class="disabled ? 'pointer-events-none opacity-60' : ''"
      ></div>
      <p v-if="!gsiReady && !gsiError" class="mt-2 text-xs text-muted">Memuat tombol Google…</p>
      <p v-if="gsiError" class="mt-2 text-xs text-crimson">{{ gsiError }}</p>
    </div>
  </div>
</template>
