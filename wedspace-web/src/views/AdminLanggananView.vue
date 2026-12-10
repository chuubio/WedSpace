<script setup>
import { ref, watch, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { API_URL as API } from '../config/api'

const auth = useAuthStore()

const items = ref([])
const summary = ref({
  total_wo: 0,
  total_premium_active: 0,
  total_free: 0,
  total_admin_manual: 0,
  total_expired_or_cancelled: 0,
})
const pagination = ref({ page: 1, limit: 15, total: 0, total_pages: 1 })
const sibuk = ref(false)
const error = ref('')

const cari = ref('')
const filterPlan = ref('')
const filterStatus = ref('')
const sortBy = ref('updated_desc')
let searchTimer = null

function formatTanggal(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return String(iso)
  }
}

function labelSumber(source) {
  if (source === 'admin_manual') return 'Grant Manual Admin'
  if (source === 'midtrans') return 'Pembayaran Midtrans'
  if (source === 'system') return 'Sistem'
  return 'Paket Free'
}

function labelStatus(status) {
  if (status === 'active') return 'Aktif'
  if (status === 'expired') return 'Kedaluwarsa'
  if (status === 'cancelled') return 'Dibatalkan'
  return status || '—'
}

async function muat(targetPage = pagination.value.page) {
  sibuk.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (cari.value.trim()) params.set('q', cari.value.trim())
    if (filterPlan.value) params.set('plan', filterPlan.value)
    if (filterStatus.value) params.set('status', filterStatus.value)
    if (sortBy.value) params.set('sort', sortBy.value)
    params.set('page', String(targetPage))
    params.set('limit', String(pagination.value.limit))

    const res = await fetch(`${API}/admin/subscriptions?${params}`, {
      headers: auth.authHeader(),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal memuat daftar langganan WO.')

    const d = body.data || {}
    items.value = Array.isArray(d.items) ? d.items : []
    if (d.summary) summary.value = d.summary
    if (d.pagination) pagination.value = d.pagination
  } catch (err) {
    error.value = err.message || 'Terjadi kesalahan saat memuat data langganan.'
  } finally {
    sibuk.value = false
  }
}

watch(cari, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => muat(1), 280)
})

watch([filterPlan, filterStatus, sortBy], () => {
  muat(1)
})

onMounted(() => muat(1))
</script>

<template>
  <section class="space-y-6">
    <!-- Editorial Admin Header -->
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <p class="mr-rule-label text-ivory/65">Administrator · Hak Akses WO</p>
        <h1 class="font-heading mt-3 text-3xl font-black tracking-tight text-ivory md:text-4xl">
          Manajemen Langganan
        </h1>
        <p class="mt-1.5 max-w-2xl text-sm text-ivory/75">
          Pantau status paket Free &amp; Premium seluruh akun Wedding Organizer, kelola pemberian akses manual, dan tinjau riwayat audit administratif.
        </p>
      </div>
      <button
        type="button"
        class="ws-btn-cream px-4 py-2 text-xs uppercase tracking-[0.08em]"
        :disabled="sibuk"
        @click="muat(pagination.page)"
      >
        <i class="fa-solid fa-rotate mr-1.5 text-crimson" :class="{ 'fa-spin': sibuk }"></i>Muat Ulang
      </button>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <!-- Summary Stats -->
    <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ summary.total_wo }}</p>
        <p class="ws-eyebrow mt-1">Total Akun WO</p>
      </div>
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-crimson">{{ summary.total_premium_active }}</p>
        <p class="ws-eyebrow mt-1">Premium Aktif</p>
      </div>
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ summary.total_free }}</p>
        <p class="ws-eyebrow mt-1">Paket Free</p>
      </div>
      <div class="ws-paper-card p-4 text-center">
        <p class="font-heading text-3xl font-black text-burgundy">{{ summary.total_admin_manual }}</p>
        <p class="ws-eyebrow mt-1">Grant Manual Admin</p>
      </div>
    </div>

    <!-- Search, Filter & Sort Bar -->
    <div class="ws-paper-card flex flex-col gap-3 p-4 lg:flex-row">
      <div class="relative flex-1">
        <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-muted"></i>
        <input
          v-model="cari"
          type="search"
          placeholder="Cari nama atau email WO…"
          class="ws-input pl-10"
        />
      </div>
      <select v-model="filterPlan" class="ws-input lg:w-44">
        <option value="">Semua Paket</option>
        <option value="premium">Premium</option>
        <option value="free">Free</option>
      </select>
      <select v-model="filterStatus" class="ws-input lg:w-44">
        <option value="">Semua Status</option>
        <option value="active">Aktif</option>
        <option value="expired">Kedaluwarsa</option>
        <option value="cancelled">Dibatalkan</option>
      </select>
      <select v-model="sortBy" class="ws-input lg:w-52">
        <option value="updated_desc">Pembaruan Terbaru</option>
        <option value="expires_asc">Kedaluwarsa Terdekat</option>
        <option value="expires_desc">Kedaluwarsa Terlama</option>
        <option value="name_asc">Nama WO (A–Z)</option>
      </select>
    </div>

    <!-- Loading State -->
    <div v-if="sibuk && !items.length" class="ws-paper-card p-10 text-center text-muted">
      <i class="fa-solid fa-circle-notch fa-spin text-xl text-crimson"></i>
      <p class="mt-2 text-sm">Memuat data langganan WO…</p>
    </div>

    <!-- Empty State -->
    <div v-else-if="!items.length" class="ws-paper-card p-10 text-center">
      <p class="font-heading text-xl font-bold text-burgundy">Tidak Ada Akun WO Ditemukan</p>
      <p class="mt-1 text-sm text-muted">Coba ubah kata kunci pencarian atau filter status langganan.</p>
    </div>

    <!-- Subscription Table -->
    <div v-else class="ws-paper-card overflow-x-auto">
      <table class="w-full min-w-[820px] border-collapse text-left text-sm">
        <thead>
          <tr class="border-b border-burgundy/15 bg-champagne/60 text-[0.68rem] uppercase tracking-[0.12em] text-burgundy/80">
            <th class="px-4 py-3 font-semibold">Akun WO</th>
            <th class="px-4 py-3 font-semibold">Paket</th>
            <th class="px-4 py-3 font-semibold">Status</th>
            <th class="px-4 py-3 font-semibold">Sumber</th>
            <th class="px-4 py-3 font-semibold">Masa Berlaku</th>
            <th class="px-4 py-3 font-semibold">Sisa Durasi</th>
            <th class="px-4 py-3 text-right font-semibold">Aksi</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-burgundy/10">
          <tr
            v-for="row in items"
            :key="row.user_id"
            class="transition-colors hover:bg-champagne/35"
          >
            <td class="px-4 py-3.5">
              <p class="font-semibold text-burgundy">{{ row.nama }}</p>
              <p class="text-xs text-muted">{{ row.email }}</p>
            </td>
            <td class="px-4 py-3.5">
              <span
                class="inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-[0.68rem] font-bold uppercase tracking-[0.08em]"
                :class="row.plan === 'premium' ? 'bg-crimson text-ivory' : 'bg-champagne text-burgundy'"
              >
                <i v-if="row.plan === 'premium'" class="fa-solid fa-crown text-[0.6rem]"></i>
                {{ row.plan === 'premium' ? 'Premium' : 'Free' }}
              </span>
            </td>
            <td class="px-4 py-3.5">
              <span
                class="rounded-[2px] px-2 py-0.5 text-[0.68rem] font-semibold"
                :class="
                  row.status === 'active'
                    ? 'bg-emerald-100 text-emerald-800'
                    : row.status === 'expired'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-rose-100 text-rose-800'
                "
              >
                {{ labelStatus(row.status) }}
              </span>
            </td>
            <td class="px-4 py-3.5">
              <span
                class="rounded-[2px] px-2 py-0.5 text-[0.68rem] font-medium"
                :class="
                  row.source === 'admin_manual'
                    ? 'bg-burgundy/10 text-burgundy font-semibold'
                    : row.source === 'midtrans'
                      ? 'bg-sky-100 text-sky-900'
                      : 'text-muted'
                "
              >
                {{ labelSumber(row.source) }}
              </span>
            </td>
            <td class="px-4 py-3.5 text-xs text-ink">
              <p><span class="text-muted">Mulai:</span> {{ formatTanggal(row.started_at) }}</p>
              <p><span class="text-muted">Berakhir:</span> <strong>{{ formatTanggal(row.expires_at) }}</strong></p>
            </td>
            <td class="px-4 py-3.5 text-xs font-semibold text-burgundy">
              {{ row.remaining_days !== null ? `${row.remaining_days} hari` : '—' }}
            </td>
            <td class="px-4 py-3.5 text-right">
              <RouterLink
                :to="`/admin/langganan/${row.user_id}`"
                class="ws-btn-paper inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                Kelola <i class="fa-solid fa-arrow-right text-[0.65rem]"></i>
              </RouterLink>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- Pagination -->
      <div
        v-if="pagination.total_pages > 1"
        class="flex items-center justify-between border-t border-burgundy/12 px-4 py-3 text-xs text-muted"
      >
        <span>Halaman {{ pagination.page }} dari {{ pagination.total_pages }} ({{ pagination.total }} akun WO)</span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="ws-btn-paper px-3 py-1 text-xs disabled:opacity-50"
            :disabled="pagination.page <= 1 || sibuk"
            @click="muat(pagination.page - 1)"
          >
            Sebelumnya
          </button>
          <button
            type="button"
            class="ws-btn-paper px-3 py-1 text-xs disabled:opacity-50"
            :disabled="pagination.page >= pagination.total_pages || sibuk"
            @click="muat(pagination.page + 1)"
          >
            Berikutnya
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
