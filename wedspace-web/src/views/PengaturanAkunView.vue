<script setup>
import { ref, computed, onMounted } from 'vue'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const API = 'http://localhost:3000/api'
const API_BASE = 'http://localhost:3000'

const nama = ref('')
const fotoPratinjau = ref('')
const fileFoto = ref(null)
const inputFile = ref(null)
const sibuk = ref(false)
const menyimpan = ref(false)
const error = ref('')
const pesan = ref('')

const avatarUrl = computed(() => {
  if (fotoPratinjau.value) return fotoPratinjau.value
  const foto = auth.user?.foto_profil
  if (!foto) return ''
  if (/^https?:\/\//.test(foto)) return foto
  return `${API_BASE}${foto.startsWith('/') ? foto : `/${foto}`}`
})

const inisial = computed(() => (nama.value || auth.user?.nama || '?').trim().charAt(0).toUpperCase())

function segarkanDariStore() {
  nama.value = auth.user?.nama || ''
  fotoPratinjau.value = ''
  fileFoto.value = null
}

function pilihFoto(e) {
  const f = e.target.files?.[0]
  if (!f) return
  if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) {
    error.value = 'Foto profil harus PNG, JPG, atau WebP.'
    return
  }
  if (f.size > 5 * 1024 * 1024) {
    error.value = 'Ukuran foto maksimal 5 MB.'
    return
  }
  error.value = ''
  fileFoto.value = f
  fotoPratinjau.value = URL.createObjectURL(f)
}

function hapusPilihanFoto() {
  fileFoto.value = null
  if (fotoPratinjau.value) URL.revokeObjectURL(fotoPratinjau.value)
  fotoPratinjau.value = ''
  if (inputFile.value) inputFile.value.value = ''
}

async function muatProfil() {
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/auth/me`, { headers: auth.authHeader() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal memuat profil.')
    auth.perbaruiUser(data.user)
    segarkanDariStore()
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function simpan() {
  pesan.value = ''
  error.value = ''
  if (!nama.value.trim()) {
    error.value = 'Nama tidak boleh kosong.'
    return
  }
  menyimpan.value = true
  try {
    const fd = new FormData()
    fd.append('nama', nama.value.trim())
    if (fileFoto.value) fd.append('foto_profil', fileFoto.value)
    const res = await fetch(`${API}/auth/profil`, {
      method: 'PUT',
      headers: auth.authHeader(),
      body: fd,
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.pesan || 'Gagal menyimpan pengaturan akun.')
    auth.perbaruiUser(data.user)
    if (fotoPratinjau.value) URL.revokeObjectURL(fotoPratinjau.value)
    fotoPratinjau.value = ''
    fileFoto.value = null
    if (inputFile.value) inputFile.value.value = ''
    pesan.value = 'Pengaturan akun berhasil disimpan.'
  } catch (err) {
    error.value = err.message
  } finally {
    menyimpan.value = false
  }
}

onMounted(muatProfil)
</script>

<template>
  <section class="mx-auto max-w-2xl space-y-5">
    <div class="border-b border-ivory/15 pb-4">
      <p class="mr-rule-label text-ivory/65">Identitas Akun</p>
      <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">Pengaturan Akun</h1>
      <p class="mt-1.5 text-sm text-ivory/75">Kelola nama dan foto profil akun WedSpace Anda.</p>
    </div>

    <p v-if="pesan" class="rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-check mr-1.5"></i>{{ pesan }}
    </p>
    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <div v-if="sibuk && !nama" class="ws-paper-card p-8 text-center text-muted">Memuat profil…</div>

    <form v-else class="ws-paper-card overflow-hidden" @submit.prevent="simpan">
      <div class="flex items-center justify-between border-b border-burgundy/12 bg-champagne/70 px-6 py-3">
        <span class="ws-eyebrow !text-burgundy">Profil Pengguna</span>
        <span class="text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted">
          {{ auth.user?.role === 'admin' ? 'Administrator' : 'Wedding Organizer' }}
        </span>
      </div>

      <div class="p-6 sm:p-7">
        <div class="flex flex-wrap items-center gap-4 rounded-[3px] bg-champagne/55 p-4">
          <span class="flex h-16 w-16 flex-none items-center justify-center overflow-hidden rounded-[3px] bg-burgundy font-heading text-2xl font-black text-ivory">
            <img v-if="avatarUrl" :src="avatarUrl" alt="Foto profil" class="h-full w-full object-cover" />
            <span v-else>{{ inisial }}</span>
          </span>
          <div>
            <p class="font-heading text-xl font-bold text-burgundy">{{ auth.user?.nama || 'Akun' }}</p>
            <p class="text-sm text-muted">{{ auth.user?.username_email || '' }}</p>
            <span class="mt-1.5 inline-block rounded-[2px] bg-burgundy px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-[0.14em] text-ivory">
              {{ auth.user?.role === 'admin' ? 'Admin' : 'Wedding Organizer' }}
            </span>
          </div>
        </div>

        <div class="mt-6">
          <label class="ws-eyebrow mb-2 block !text-burgundy/80">Foto profil</label>
          <div class="flex flex-wrap items-center gap-2.5">
            <input ref="inputFile" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" @change="pilihFoto" />
            <button type="button" class="ws-btn-paper px-4 py-2" @click="inputFile?.click()">
              <i class="fa-solid fa-image mr-2 text-crimson"></i>Pilih foto
            </button>
            <button
              v-if="fileFoto"
              type="button"
              class="ws-btn-paper !border-crimson/40 !text-crimson px-4 py-2"
              @click="hapusPilihanFoto"
            >
              Batalkan pilihan
            </button>
          </div>
          <p class="mt-1.5 text-xs text-muted">PNG, JPG, atau WebP, maksimal 5 MB.</p>
        </div>

        <div class="mt-5">
          <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">Nama</label>
          <input
            v-model="nama"
            placeholder="Nama lengkap"
            class="ws-input"
          />
        </div>

        <div class="mt-4">
          <label class="ws-eyebrow mb-1.5 block !text-burgundy/80">Email</label>
          <input
            :value="auth.user?.username_email || ''"
            disabled
            class="ws-input cursor-not-allowed !bg-champagne/60 opacity-75"
          />
          <p class="mt-1.5 text-xs text-muted">Email dipakai untuk login dan tidak bisa diubah di sini.</p>
        </div>

        <div class="mt-6 flex gap-3 border-t border-burgundy/12 pt-5">
          <button
            type="button"
            class="ws-btn-paper flex-1 py-2.5"
            @click="segarkanDariStore"
          >
            Atur Ulang
          </button>
          <button
            type="submit"
            :disabled="menyimpan"
            class="ws-btn-cherry flex-1 py-2.5 disabled:opacity-60"
          >
            {{ menyimpan ? 'Menyimpan…' : 'Simpan Perubahan' }}
          </button>
        </div>
      </div>
    </form>
  </section>
</template>
