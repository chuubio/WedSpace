<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { API_URL as API } from '../config/api'
import ConfirmModal from '../components/ConfirmModal.vue'

const route = useRoute()
const auth = useAuthStore()

const detail = ref(null)
const sibuk = ref(false)
const prosesAksi = ref(false)
const error = ref('')
const pesanSukses = ref('')

// Action Forms
const grantMode = ref('monthly') // 'monthly' | 'yearly' | 'custom'
const grantCustomDate = ref('')
const grantReason = ref('')

const extendCycle = ref('monthly')
const extendReason = ref('')

const modifyDate = ref('')
const modifyReason = ref('')

const revokeReason = ref('')

const pendingAction = ref(null) // { type, title, message, label, danger, execute }

const isPremiumActive = computed(() => detail.value?.subscription?.plan === 'premium')

function formatTanggalJam(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return String(iso)
  }
}

function rupiah(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID')
}

function labelSumber(source) {
  if (source === 'admin_manual') return 'Grant Manual Admin (Non-Midtrans)'
  if (source === 'midtrans') return 'Pembayaran Midtrans'
  if (source === 'system') return 'Sistem'
  return 'Paket Free'
}

function labelAksiAudit(actionType) {
  if (actionType === 'grant_premium') return 'Berikan Premium Manual'
  if (actionType === 'extend_premium') return 'Perpanjang Premium'
  if (actionType === 'modify_expiration') return 'Ubah Tanggal Kedaluwarsa'
  if (actionType === 'revoke_premium') return 'Cabut Premium (Ke Free)'
  return actionType
}

function addMonthsPreview(baseDate, months) {
  const d = new Date(baseDate)
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()))
  return target
}

const previewExtendDate = computed(() => {
  const exp = detail.value?.subscription?.expires_at ? new Date(detail.value.subscription.expires_at) : new Date()
  const base = exp.getTime() > Date.now() ? exp : new Date()
  return addMonthsPreview(base, extendCycle.value === 'yearly' ? 12 : 1)
})

const previewGrantDate = computed(() => {
  if (grantMode.value === 'custom') {
    return grantCustomDate.value ? new Date(grantCustomDate.value) : null
  }
  return addMonthsPreview(new Date(), grantMode.value === 'yearly' ? 12 : 1)
})

async function muat() {
  sibuk.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/admin/subscriptions/${route.params.userId}`, {
      headers: auth.authHeader(),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal memuat detail langganan WO.')
    detail.value = body.data
    if (body.data?.subscription?.expires_at) {
      const d = new Date(body.data.subscription.expires_at)
      if (!Number.isNaN(d.getTime())) {
        modifyDate.value = d.toISOString().slice(0, 16)
      }
    }
  } catch (err) {
    error.value = err.message
  } finally {
    sibuk.value = false
  }
}

async function jalankanMutasi(endpoint, method, payload) {
  prosesAksi.value = true
  error.value = ''
  pesanSukses.value = ''
  try {
    const res = await fetch(`${API}/admin/subscriptions/${route.params.userId}${endpoint}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(payload),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Operasi administratif gagal.')
    detail.value = body.data
    pesanSukses.value = body.pesan || 'Perubahan langganan berhasil diterapkan.'
    grantReason.value = ''
    extendReason.value = ''
    modifyReason.value = ''
    revokeReason.value = ''
    if (body.data?.subscription?.expires_at) {
      modifyDate.value = new Date(body.data.subscription.expires_at).toISOString().slice(0, 16)
    }
  } catch (err) {
    error.value = err.message
  } finally {
    prosesAksi.value = false
  }
}

function mintaGrant() {
  if (grantReason.value.trim().length < 5) {
    error.value = 'Alasan administratif minimal 5 karakter.'
    return
  }
  if (grantMode.value === 'custom' && !grantCustomDate.value) {
    error.value = 'Pilih tanggal kedaluwarsa kustom terlebih dahulu.'
    return
  }
  const payload =
    grantMode.value === 'custom'
      ? { expires_at: new Date(grantCustomDate.value).toISOString(), reason: grantReason.value.trim() }
      : { billing_cycle: grantMode.value, reason: grantReason.value.trim() }
  pendingAction.value = {
    title: 'Berikan Akses Premium Manual?',
    message: `Akun "${detail.value.account.nama}" akan diaktifkan sebagai Premium (Grant Manual Admin, tanpa transaksi Midtrans) hingga ${formatTanggalJam(previewGrantDate.value)}.`,
    label: 'Ya, Berikan Premium',
    danger: false,
    execute: () => jalankanMutasi('/grant', 'POST', payload),
  }
}

function mintaExtend() {
  if (extendReason.value.trim().length < 5) {
    error.value = 'Alasan administratif minimal 5 karakter.'
    return
  }
  pendingAction.value = {
    title: 'Perpanjang Masa Berlaku Premium?',
    message: `Masa berlaku Premium akun "${detail.value.account.nama}" akan diperpanjang (${extendCycle.value === 'yearly' ? '+1 Tahun' : '+1 Bulan'}) hingga sekitar ${formatTanggalJam(previewExtendDate.value)}.`,
    label: 'Ya, Perpanjang',
    danger: false,
    execute: () => jalankanMutasi('/extend', 'POST', { billing_cycle: extendCycle.value, reason: extendReason.value.trim() }),
  }
}

function mintaModifyExpiration() {
  if (modifyReason.value.trim().length < 5) {
    error.value = 'Alasan administratif minimal 5 karakter.'
    return
  }
  if (!modifyDate.value) {
    error.value = 'Tanggal kedaluwarsa baru wajib diisi.'
    return
  }
  const targetIso = new Date(modifyDate.value).toISOString()
  pendingAction.value = {
    title: 'Ubah Tanggal Kedaluwarsa Langganan?',
    message: `Tanggal kedaluwarsa akun "${detail.value.account.nama}" akan diubah dari ${formatTanggalJam(detail.value.subscription.expires_at)} menjadi ${formatTanggalJam(targetIso)}.`,
    label: 'Ya, Simpan Tanggal Baru',
    danger: false,
    execute: () => jalankanMutasi('/expiration', 'PATCH', { expires_at: targetIso, reason: modifyReason.value.trim() }),
  }
}

function mintaRevoke() {
  if (revokeReason.value.trim().length < 5) {
    error.value = 'Alasan pencabutan wajib diisi minimal 5 karakter.'
    return
  }
  pendingAction.value = {
    title: 'Cabut Akses Premium & Kembalikan ke Free?',
    message: `Peringatan: Akses Premium akun "${detail.value.account.nama}" akan segera dihentikan dan batas paket Free (maks. 2 proyek aktif, 3 AI/minggu, tanpa ekspor PDF) langsung berlaku. Proyek, desain, dan riwayat pembayaran lama tidak akan dihapus.`,
    label: 'Ya, Cabut Premium',
    danger: true,
    execute: () => jalankanMutasi('/revoke', 'POST', { reason: revokeReason.value.trim() }),
  }
}

async function konfirmasiAksi() {
  const act = pendingAction.value
  pendingAction.value = null
  if (act?.execute) await act.execute()
}

onMounted(muat)
</script>

<template>
  <section class="space-y-6">
    <!-- Top Header -->
    <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ivory/15 pb-5">
      <div>
        <RouterLink to="/admin/langganan" class="text-xs font-medium text-ivory/75 hover:text-ivory">
          <i class="fa-solid fa-arrow-left mr-1.5"></i>Kembali ke Manajemen Langganan
        </RouterLink>
        <h1 class="font-heading mt-2 text-3xl font-black tracking-tight text-ivory md:text-4xl">
          {{ detail?.account?.nama || 'Detail Langganan WO' }}
        </h1>
        <p v-if="detail?.account" class="mt-1 text-sm text-ivory/75">
          {{ detail.account.email }} · Terdaftar {{ formatTanggalJam(detail.account.registered_at) }}
        </p>
      </div>
    </div>

    <div
      v-if="pesanSukses"
      class="flex items-center justify-between rounded-[3px] bg-burgundy-deep px-4 py-3 text-sm font-medium text-ivory"
    >
      <span><i class="fa-solid fa-circle-check mr-1.5 text-emerald-300"></i>{{ pesanSukses }}</span>
      <button type="button" class="text-ivory/65 hover:text-ivory" @click="pesanSukses = ''">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <p v-if="error" class="rounded-[3px] bg-crimson/90 px-4 py-3 text-sm font-medium text-ivory">
      <i class="fa-solid fa-circle-exclamation mr-1.5"></i>{{ error }}
    </p>

    <div v-if="sibuk && !detail" class="ws-paper-card p-10 text-center text-muted">
      <i class="fa-solid fa-circle-notch fa-spin text-xl text-crimson"></i>
      <p class="mt-2 text-sm">Memuat detail langganan…</p>
    </div>

    <template v-else-if="detail">
      <!-- Subscription & Entitlements Overview -->
      <div class="grid gap-4 lg:grid-cols-2">
        <div class="ws-paper-card space-y-3 p-5">
          <p class="ws-eyebrow !text-crimson">Status Langganan Saat Ini</p>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="rounded-[2px] px-2.5 py-1 text-xs font-bold uppercase tracking-[0.08em]"
              :class="isPremiumActive ? 'bg-crimson text-ivory' : 'bg-champagne text-burgundy'"
            >
              <i v-if="isPremiumActive" class="fa-solid fa-crown mr-1"></i>
              {{ isPremiumActive ? 'Premium' : 'Free' }}
            </span>
            <span class="rounded-[2px] bg-champagne px-2.5 py-1 text-xs font-semibold uppercase text-burgundy">
              {{ detail.subscription.status }}
            </span>
            <span class="rounded-[2px] bg-burgundy/10 px-2.5 py-1 text-xs font-medium text-burgundy">
              {{ labelSumber(detail.subscription.source) }}
            </span>
          </div>
          <dl class="grid grid-cols-2 gap-3 border-t border-burgundy/12 pt-3 text-xs">
            <div>
              <dt class="text-muted">Tanggal Mulai</dt>
              <dd class="mt-0.5 font-semibold text-burgundy">{{ formatTanggalJam(detail.subscription.started_at) }}</dd>
            </div>
            <div>
              <dt class="text-muted">Tanggal Kedaluwarsa</dt>
              <dd class="mt-0.5 font-semibold text-burgundy">{{ formatTanggalJam(detail.subscription.expires_at) }}</dd>
            </div>
            <div>
              <dt class="text-muted">Sisa Durasi</dt>
              <dd class="mt-0.5 font-semibold text-burgundy">
                {{ detail.subscription.remaining_days !== null ? `${detail.subscription.remaining_days} hari` : '—' }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">Siklus Terakhir</dt>
              <dd class="mt-0.5 font-semibold uppercase text-burgundy">{{ detail.subscription.billing_cycle || '—' }}</dd>
            </div>
          </dl>
        </div>

        <div class="ws-paper-card space-y-3 p-5">
          <p class="ws-eyebrow !text-crimson">Hak Akses &amp; Pemakaian Aktif</p>
          <dl class="grid grid-cols-2 gap-3 text-xs">
            <div class="rounded-[3px] bg-champagne/60 p-3">
              <dt class="text-muted">Proyek Aktif</dt>
              <dd class="font-heading mt-1 text-xl font-black text-burgundy">
                {{ detail.entitlements.active_projects }} / {{ detail.entitlements.active_project_limit ?? '∞' }}
              </dd>
            </div>
            <div class="rounded-[3px] bg-champagne/60 p-3">
              <dt class="text-muted">AI Rekomendasi (Minggu Ini)</dt>
              <dd class="font-heading mt-1 text-xl font-black text-burgundy">
                {{ detail.entitlements.ai_recommendations_this_week }} / {{ detail.entitlements.ai_recommendation_limit ?? '∞' }}
              </dd>
            </div>
            <div class="rounded-[3px] bg-champagne/60 p-3">
              <dt class="text-muted">Ekspor PDF Rancangan</dt>
              <dd class="mt-1 font-bold" :class="detail.entitlements.pdf_export_enabled ? 'text-emerald-700' : 'text-muted'">
                {{ detail.entitlements.pdf_export_enabled ? 'Aktif' : 'Terkunci (Free)' }}
              </dd>
            </div>
            <div class="rounded-[3px] bg-champagne/60 p-3">
              <dt class="text-muted">Status Akun</dt>
              <dd class="mt-1 font-bold text-burgundy">
                {{ detail.account.is_active ? 'Aktif' : 'Nonaktif' }}
                · {{ detail.account.email_verified ? 'Terverifikasi' : 'Belum Verifikasi' }}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <!-- Administrative Subscription Actions -->
      <div class="ws-paper-card space-y-5 p-6">
        <div>
          <p class="ws-eyebrow !text-crimson">Tindakan Administratif</p>
          <h2 class="font-heading mt-1 text-2xl font-bold text-burgundy">Kelola Entitlement Premium</h2>
          <p class="mt-1 text-xs text-muted">
            Setiap perubahan dicatat otomatis pada log audit administratif dan tidak memodifikasi maupun membuat catatan pembayaran Midtrans palsu.
          </p>
        </div>

        <!-- If NOT active Premium: Grant Premium Manually -->
        <div v-if="!isPremiumActive" class="rounded-[3px] border border-burgundy/15 bg-champagne/40 p-4 space-y-3">
          <h3 class="font-heading text-lg font-bold text-burgundy">Berikan Akses Premium Secara Manual</h3>
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label class="ws-eyebrow mb-1 block">Durasi Pemberian</label>
              <select v-model="grantMode" class="ws-input">
                <option value="monthly">1 Bulan (Bulanan)</option>
                <option value="yearly">1 Tahun (Tahunan)</option>
                <option value="custom">Tanggal Kedaluwarsa Kustom</option>
              </select>
            </div>
            <div v-if="grantMode === 'custom'">
              <label class="ws-eyebrow mb-1 block">Tanggal Kedaluwarsa</label>
              <input v-model="grantCustomDate" type="datetime-local" class="ws-input" />
            </div>
          </div>
          <p v-if="previewGrantDate" class="text-xs text-burgundy">
            Estimasi berakhir: <strong>{{ formatTanggalJam(previewGrantDate) }}</strong>
          </p>
          <div>
            <label class="ws-eyebrow mb-1 block">Alasan Administratif <span class="text-crimson">*</span></label>
            <textarea v-model="grantReason" rows="2" class="ws-input text-xs" placeholder="Contoh: Kompensasi kendala teknis / kemitraan resmi WedSpace"></textarea>
          </div>
          <button
            type="button"
            class="ws-btn-cherry px-5 py-2 text-xs uppercase tracking-[0.08em]"
            :disabled="prosesAksi"
            @click="mintaGrant"
          >
            <i class="fa-solid fa-crown mr-1.5"></i>Berikan Premium Manual
          </button>
        </div>

        <!-- If Active Premium: Extend, Modify Expiration, Revoke -->
        <div v-else class="grid gap-4 lg:grid-cols-3">
          <!-- Extend -->
          <div class="rounded-[3px] border border-burgundy/15 bg-champagne/40 p-4 space-y-3">
            <h3 class="font-heading text-base font-bold text-burgundy">Perpanjang Premium</h3>
            <select v-model="extendCycle" class="ws-input text-xs">
              <option value="monthly">+1 Bulan Kalender</option>
              <option value="yearly">+1 Tahun Kalender</option>
            </select>
            <p class="text-[0.7rem] text-muted">
              Kedaluwarsa baru: <strong class="text-burgundy">{{ formatTanggalJam(previewExtendDate) }}</strong>
            </p>
            <textarea v-model="extendReason" rows="2" class="ws-input text-xs" placeholder="Alasan perpanjangan (wajib)…"></textarea>
            <button
              type="button"
              class="ws-btn-cherry w-full py-2 text-xs uppercase tracking-[0.08em]"
              :disabled="prosesAksi"
              @click="mintaExtend"
            >
              Perpanjang
            </button>
          </div>

          <!-- Modify Expiration -->
          <div class="rounded-[3px] border border-burgundy/15 bg-champagne/40 p-4 space-y-3">
            <h3 class="font-heading text-base font-bold text-burgundy">Ubah Tanggal Kedaluwarsa</h3>
            <input v-model="modifyDate" type="datetime-local" class="ws-input text-xs" />
            <p class="text-[0.7rem] text-muted">
              Saat ini: <strong class="text-burgundy">{{ formatTanggalJam(detail.subscription.expires_at) }}</strong>
            </p>
            <textarea v-model="modifyReason" rows="2" class="ws-input text-xs" placeholder="Alasan perubahan tanggal (wajib)…"></textarea>
            <button
              type="button"
              class="ws-btn-paper w-full py-2 text-xs uppercase tracking-[0.08em]"
              :disabled="prosesAksi"
              @click="mintaModifyExpiration"
            >
              Simpan Tanggal Baru
            </button>
          </div>

          <!-- Revoke -->
          <div class="rounded-[3px] border border-crimson/35 bg-crimson/5 p-4 space-y-3">
            <h3 class="font-heading text-base font-bold text-crimson">Cabut Premium (Ke Free)</h3>
            <p class="text-[0.7rem] leading-relaxed text-ink/80">
              Menghentikan akses Premium secara langsung. Proyek, desain, dekorasi, dan riwayat order tetap aman.
            </p>
            <textarea v-model="revokeReason" rows="2" class="ws-input text-xs" placeholder="Alasan pencabutan akses (wajib)…"></textarea>
            <button
              type="button"
              class="w-full rounded-[3px] bg-crimson py-2 text-xs font-bold uppercase tracking-[0.08em] text-ivory hover:bg-crimson/90 disabled:opacity-50"
              :disabled="prosesAksi"
              @click="mintaRevoke"
            >
              <i class="fa-solid fa-ban mr-1.5"></i>Cabut Premium
            </button>
          </div>
        </div>
      </div>

      <!-- Payment History (Read-Only from Midtrans/Orders) -->
      <div class="ws-paper-card space-y-3 p-6">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="ws-eyebrow !text-crimson">Sumber Data Transaksi Asli</p>
            <h2 class="font-heading text-xl font-bold text-burgundy">Riwayat Pembayaran Midtrans</h2>
          </div>
          <span class="text-xs text-muted">{{ detail.payment_history.length }} catatan</span>
        </div>

        <p v-if="!detail.payment_history.length" class="rounded-[3px] bg-champagne/40 p-4 text-xs text-muted">
          Belum ada riwayat pesanan atau transaksi pembayaran Midtrans untuk akun ini.
        </p>

        <div v-else class="overflow-x-auto">
          <table class="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr class="border-b border-burgundy/15 text-[0.65rem] uppercase tracking-[0.1em] text-muted">
                <th class="py-2 pr-3">Order / Invoice</th>
                <th class="py-2 pr-3">Siklus</th>
                <th class="py-2 pr-3">Nominal</th>
                <th class="py-2 pr-3">Metode</th>
                <th class="py-2 pr-3">Status</th>
                <th class="py-2 pr-3">Tanggal Order</th>
                <th class="py-2">Dibayar</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-burgundy/10">
              <tr v-for="ord in detail.payment_history" :key="ord.id">
                <td class="py-2.5 pr-3 font-medium text-burgundy">
                  <p>{{ ord.order_number }}</p>
                  <p class="text-[0.68rem] text-muted">{{ ord.invoice_number }}</p>
                </td>
                <td class="py-2.5 pr-3 uppercase">{{ ord.billing_cycle }}</td>
                <td class="py-2.5 pr-3 font-semibold text-burgundy">{{ rupiah(ord.amount) }}</td>
                <td class="py-2.5 pr-3 uppercase text-muted">{{ ord.payment_method || '—' }}</td>
                <td class="py-2.5 pr-3 font-semibold uppercase">{{ ord.status }}</td>
                <td class="py-2.5 pr-3 text-muted">{{ formatTanggalJam(ord.issued_at) }}</td>
                <td class="py-2.5 text-muted">{{ formatTanggalJam(ord.paid_at) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Admin Audit Log -->
      <div class="ws-paper-card space-y-3 p-6">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="ws-eyebrow !text-crimson">Jejak Audit</p>
            <h2 class="font-heading text-xl font-bold text-burgundy">Riwayat Perubahan Administratif</h2>
          </div>
          <span class="text-xs text-muted">{{ detail.audit_logs.length }} log</span>
        </div>

        <p v-if="!detail.audit_logs.length" class="rounded-[3px] bg-champagne/40 p-4 text-xs text-muted">
          Belum ada perubahan langganan administratif yang tercatat untuk akun ini.
        </p>

        <ul v-else class="space-y-3">
          <li
            v-for="log in detail.audit_logs"
            :key="log.id"
            class="rounded-[3px] border border-burgundy/15 bg-champagne/35 p-4 text-xs"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-bold text-burgundy">{{ labelAksiAudit(log.action_type) }}</span>
              <span class="text-muted">{{ formatTanggalJam(log.created_at) }}</span>
            </div>
            <p class="mt-1.5 text-ink">
              Paket: <strong class="uppercase">{{ log.previous_plan }}</strong> → <strong class="uppercase text-crimson">{{ log.new_plan }}</strong>
              · Kedaluwarsa: <strong>{{ formatTanggalJam(log.previous_expires_at) }}</strong> → <strong>{{ formatTanggalJam(log.new_expires_at) }}</strong>
            </p>
            <p class="mt-1 text-ink/85"><span class="font-semibold text-burgundy">Alasan:</span> {{ log.reason }}</p>
            <p class="mt-1 text-[0.7rem] text-muted">Oleh Admin: {{ log.admin?.nama }} ({{ log.admin?.email || '—' }})</p>
          </li>
        </ul>
      </div>
    </template>

    <ConfirmModal
      :tampil="!!pendingAction"
      :judul="pendingAction?.title || ''"
      :pesan="pendingAction?.message || ''"
      :label-konfirmasi="pendingAction?.label || 'Konfirmasi'"
      :bahaya="Boolean(pendingAction?.danger)"
      @batal="pendingAction = null"
      @konfirmasi="konfirmasiAksi"
    />
  </section>
</template>
