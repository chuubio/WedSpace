<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useSubscriptionStore } from '../stores/subscription'
import ProjectForm from '../components/ProjectForm.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const sub = useSubscriptionStore()
import { API_URL as API } from '../config/api'

const modeEdit = computed(() => !!route.params.id)
const awal = ref({})
const sibuk = ref(false)
const error = ref('')

const dilarangMembuat = computed(() => !modeEdit.value && sub.proyekPenuh && !sub.adalahAdmin && !sub.adalahPremium)

async function muatLama() {
  if (!modeEdit.value) return
  sibuk.value = true
  try {
    const res = await fetch(`${API}/proyek/${route.params.id}`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat proyek.')
    awal.value = data.data
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function simpan(payload) {
  error.value = ''
  sibuk.value = true
  try {
    const url = modeEdit.value ? `${API}/proyek/${route.params.id}` : `${API}/proyek`
    const res = await fetch(url, {
      method: modeEdit.value ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(payload),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal menyimpan proyek.')
    router.push(`/proyek/${data.data.id}`)
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

onMounted(() => {
  muatLama()
  sub.muat().catch(() => {})
})
</script>

<template>
  <section class="mx-auto max-w-2xl space-y-5">
    <div class="border-b border-ivory/15 pb-4">
      <p class="mr-rule-label text-ivory/65">
        {{ modeEdit ? 'Mode Sunting' : 'Proyek Baru' }}
      </p>
      <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
        {{ modeEdit ? 'Ubah Proyek' : 'Buat Proyek Baru' }}
      </h1>
      <p class="mt-1.5 text-sm text-ivory/75">
        {{ modeEdit ? 'Perbarui informasi proyek venue.' : 'Isi detail proyek — Rancangan 1 otomatis dibuat untuk Anda.' }}
      </p>
    </div>

    <p
      v-if="!modeEdit && dilarangMembuat"
      class="rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory"
    >
      <i class="fa-solid fa-crown mr-1.5 text-ivory/75"></i>
      Anda telah mencapai batas {{ sub.maksProyek }} proyek aktif pada paket Free. Upgrade ke Premium untuk membuat lebih banyak proyek.
    </p>

    <div>
      <ProjectForm :awal="awal" :sibuk="sibuk" :error="error" :dilarang="dilarangMembuat" @simpan="simpan" @batal="router.back()" />
    </div>
  </section>
</template>
