import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import { useAuthStore } from './auth'
import { useNotificationStore } from './notifications'
import { API_URL as API, API_BASE } from '../config/api'

const POLL_INTERVAL_MS = 3000

export function resolveApiMediaUrl(relativePath) {
  if (!relativePath) return ''
  if (/^https?:\/\//i.test(relativePath)) return relativePath
  return `${API_BASE}${relativePath}`
}

export const useAiGenerationStore = defineStore('aiGeneration', () => {
  const auth = useAuthStore()
  const notifStore = useNotificationStore()

  const jobs = ref([])
  const providerInfo = ref(null)
  const loading = ref(false)
  const drawerOpen = ref(false)
  const previewJobId = ref(null)
  const previewData = ref(null)
  const loadingPreview = ref(false)
  const notifications = ref([]) // [{ id, jobId, title, message, type }]
  const lastSavedDecoration = ref(null)

  let pollTimer = null
  const knownStatuses = new Map()

  const activeJobs = computed(() =>
    jobs.value.filter((j) => ['queued', 'processing', 'validating', 'cancel_requested'].includes(j.status))
  )
  const reviewReadyJobs = computed(() =>
    jobs.value.filter((j) => j.status === 'completed_review')
  )
  const activeCount = computed(() => activeJobs.value.length)
  const reviewReadyCount = computed(() => reviewReadyJobs.value.length)
  const badgeCount = computed(() => activeCount.value + reviewReadyCount.value)

  function pushNotification({
    dedupeKey = null,
    jobId = null,
    title,
    message,
    type = 'info',
    actionType = null,
    actionLabel = null,
    routePath = null,
  }) {
    notifStore.addNotification({
      dedupeKey,
      category: 'ai_decoration',
      type,
      title,
      message,
      jobId,
      actionType,
      actionLabel,
      routePath,
    })
  }

  function dismissNotification(id) {
    notifications.value = notifications.value.filter((n) => n.id !== id)
  }

  function syncPolling() {
    if (!auth.sudahLogin || auth.user?.role !== 'wo') {
      stopPolling()
      return
    }
    if (activeCount.value > 0 && !pollTimer) {
      pollTimer = setInterval(() => {
        fetchJobs({ silent: true })
      }, POLL_INTERVAL_MS)
    } else if (activeCount.value === 0 && pollTimer) {
      stopPolling()
    }
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  async function fetchProviderInfo() {
    if (!auth.sudahLogin || auth.user?.role !== 'wo') return null
    try {
      const res = await fetch(`${API}/katalog/ai-generation/provider-info`, {
        headers: auth.authHeader(),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.data) {
        providerInfo.value = body.data
      }
      return providerInfo.value
    } catch {
      return null
    }
  }

  async function fetchJobs({ silent = false } = {}) {
    if (!auth.sudahLogin || auth.user?.role !== 'wo') {
      jobs.value = []
      stopPolling()
      return []
    }
    if (!silent) loading.value = true
    try {
      const res = await fetch(`${API}/katalog/ai-generation?limit=20`, {
        headers: auth.authHeader(),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) return jobs.value

      const list = Array.isArray(body.data) ? body.data : []
      for (const item of list) {
        const prev = knownStatuses.get(item.job_id)
        const nama = item.resolved_spec?.nama_dekorasi || item.prompt?.slice(0, 40) || 'Dekorasi AI'
        if (item.status === 'completed_review' && prev !== 'completed_review') {
          pushNotification({
            dedupeKey: `ai_gen_ready_${item.job_id}`,
            jobId: item.job_id,
            title: 'Dekorasi AI Siap Diperiksa',
            message: `"${nama}" selesai dibuat. Periksa pratinjau sebelum menyimpan ke Katalog Saya.`,
            type: 'success',
            actionType: 'ai_preview',
            actionLabel: 'Periksa Pratinjau',
          })
        } else if (prev && prev !== 'failed' && item.status === 'failed') {
          pushNotification({
            dedupeKey: `ai_gen_failed_${item.job_id}`,
            jobId: item.job_id,
            title: 'Generasi Dekorasi Gagal',
            message: item.error_message || 'Terjadi kendala saat membuat dekorasi.',
            type: 'error',
          })
        }
        knownStatuses.set(item.job_id, item.status)
      }

      jobs.value = list
      syncPolling()
      return list
    } catch {
      return jobs.value
    } finally {
      if (!silent) loading.value = false
    }
  }

  async function submitJob(payload) {
    const idempotencyKey = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const res = await fetch(`${API}/katalog/ai-generation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify({ ...payload, idempotency_key: idempotencyKey }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(body.pesan || 'Gagal memulai generasi dekorasi AI.')
    }
    if (body.data) {
      knownStatuses.set(body.data.job_id, body.data.status)
      jobs.value = [body.data, ...jobs.value.filter((j) => j.job_id !== body.data.job_id)]
    }
    pushNotification({
      dedupeKey: `ai_gen_started_${body.job_id}`,
      jobId: body.job_id,
      title: 'Generasi Dekorasi Dimulai',
      message: body.message || 'Berjalan di latar belakang — Anda dapat melanjutkan pekerjaan di halaman lain.',
      type: 'info',
    })
    syncPolling()
    return body
  }

  async function cancelJob(jobId) {
    const res = await fetch(`${API}/katalog/ai-generation/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      headers: auth.authHeader(),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(body.pesan || 'Gagal membatalkan tugas generasi.')
    }
    await fetchJobs({ silent: true })
    return body
  }

  async function openPreview(jobId) {
    previewJobId.value = jobId
    previewData.value = null
    loadingPreview.value = true
    try {
      const res = await fetch(`${API}/katalog/ai-generation/${encodeURIComponent(jobId)}/preview`, {
        headers: auth.authHeader(),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body.pesan || 'Gagal memuat pratinjau dekorasi.')
      }
      previewData.value = body.data
      return body.data
    } finally {
      loadingPreview.value = false
    }
  }

  function closePreview() {
    previewJobId.value = null
    previewData.value = null
  }

  async function savePreview(jobId, overrides = {}) {
    const res = await fetch(`${API}/katalog/ai-generation/${encodeURIComponent(jobId)}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(overrides),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(body.pesan || 'Gagal menyimpan dekorasi ke Katalog Saya.')
    }
    lastSavedDecoration.value = body.data || null
    closePreview()
    await fetchJobs({ silent: true })
    pushNotification({
      dedupeKey: `ai_gen_saved_${jobId}`,
      jobId,
      title: 'Dekorasi Tersimpan di Katalog Saya',
      message: body.pesan || 'Dekorasi berhasil disimpan sebagai aset privat Anda.',
      type: 'success',
      actionType: 'route',
      actionLabel: 'Buka Katalog Saya',
      routePath: '/katalog/saya',
    })
    return body
  }

  async function rejectPreview(jobId) {
    const res = await fetch(`${API}/katalog/ai-generation/${encodeURIComponent(jobId)}/reject`, {
      method: 'POST',
      headers: auth.authHeader(),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(body.pesan || 'Gagal menolak pratinjau dekorasi.')
    }
    closePreview()
    await fetchJobs({ silent: true })
    return body
  }

  async function retryJob(job) {
    if (!job) return null
    return submitJob({
      prompt: job.prompt,
      requested_method: job.requested_method || 'auto',
      ...(job.input_params || {}),
    })
  }

  function reset() {
    stopPolling()
    jobs.value = []
    notifications.value = []
    previewJobId.value = null
    previewData.value = null
    drawerOpen.value = false
    knownStatuses.clear()
  }

  return {
    jobs,
    providerInfo,
    loading,
    drawerOpen,
    previewJobId,
    previewData,
    loadingPreview,
    notifications,
    lastSavedDecoration,
    activeJobs,
    reviewReadyJobs,
    activeCount,
    reviewReadyCount,
    badgeCount,
    fetchProviderInfo,
    fetchJobs,
    submitJob,
    cancelJob,
    openPreview,
    closePreview,
    savePreview,
    rejectPreview,
    retryJob,
    dismissNotification,
    stopPolling,
    reset,
  }
})
