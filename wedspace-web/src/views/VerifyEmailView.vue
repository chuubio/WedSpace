<script setup>
import { ref, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { API_URL as API } from '../config/api'

const route = useRoute()
const auth = useAuthStore()

const status = ref('loading') // 'loading' | 'success' | 'error'
const pesan = ref('Memverifikasi alamat email Anda…')

onMounted(async () => {
  const token = String(route.query.token || '').trim()
  if (!token) {
    status.value = 'error'
    pesan.value = 'Tautan verifikasi tidak lengkap atau token tidak ditemukan.'
    return
  }

  try {
    const res = await fetch(`${API}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Verifikasi email gagal.')
    if (auth.sudahLogin && data.user) {
      auth.perbaruiUser(data.user)
    }
    status.value = 'success'
    pesan.value = data.pesan || 'Email Anda berhasil diverifikasi!'
  } catch (err) {
    status.value = 'error'
    pesan.value = err.message || 'Gagal memverifikasi email.'
  }
})
</script>

<template>
  <section class="flex min-h-[calc(100vh-140px)] items-center justify-center bg-burgundy px-6 py-16">
    <div class="w-full max-w-md rounded-[3px] bg-paper p-8 text-center shadow-2xl">
      <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-[3px] bg-champagne text-2xl text-burgundy">
        <i
          :class="[
            'fa-solid',
            status === 'loading' ? 'fa-circle-notch fa-spin' : status === 'success' ? 'fa-circle-check text-emerald-700' : 'fa-circle-exclamation text-crimson',
          ]"
        ></i>
      </div>
      <h1 class="font-heading mt-5 text-2xl font-black text-burgundy">
        {{ status === 'loading' ? 'Memverifikasi Email' : status === 'success' ? 'Email Terverifikasi' : 'Verifikasi Gagal' }}
      </h1>
      <p class="mt-2 text-sm text-muted">{{ pesan }}</p>
      <div class="mt-6 flex justify-center gap-3">
        <RouterLink v-if="auth.sudahLogin" to="/dashboard" class="mr-btn-burgundy px-5 py-2.5 text-sm">
          Ke Dashboard
        </RouterLink>
        <RouterLink v-else to="/login" class="mr-btn-burgundy px-5 py-2.5 text-sm">
          Masuk ke Akun
        </RouterLink>
      </div>
    </div>
  </section>
</template>
