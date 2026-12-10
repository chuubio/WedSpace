import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import { useAuthStore } from './auth'

const MAX_NOTIFICATIONS = 40

export const useNotificationStore = defineStore('notifications', () => {
  const auth = useAuthStore()
  const items = ref([])
  const loadedUserId = ref(null)

  function storageKey(userId) {
    return `wedspace_notifications_v1_${userId}`
  }

  function persist() {
    const uid = auth.user?.id
    if (!uid || typeof window === 'undefined') return
    try {
      window.localStorage.setItem(storageKey(uid), JSON.stringify(items.value.slice(0, MAX_NOTIFICATIONS)))
    } catch {
      // Ignore storage quota errors
    }
  }

  function loadForCurrentUser() {
    const uid = auth.user?.id
    if (!uid) {
      items.value = []
      loadedUserId.value = null
      return
    }
    if (loadedUserId.value === uid) return
    loadedUserId.value = uid
    if (typeof window === 'undefined') {
      items.value = []
      return
    }
    try {
      const raw = window.localStorage.getItem(storageKey(uid))
      const parsed = raw ? JSON.parse(raw) : []
      items.value = Array.isArray(parsed) ? parsed.slice(0, MAX_NOTIFICATIONS) : []
    } catch {
      items.value = []
    }
  }

  const unreadCount = computed(() => items.value.filter((n) => !n.read).length)

  function addNotification({
    dedupeKey = null,
    category = 'system', // 'ai_decoration' | 'payment' | 'system'
    type = 'info', // 'success' | 'error' | 'info'
    title,
    message,
    jobId = null,
    actionType = null, // 'ai_preview' | 'route' | null
    actionLabel = null,
    routePath = null,
  }) {
    loadForCurrentUser()
    if (!auth.user?.id) return null
    if (dedupeKey && items.value.some((n) => n.dedupeKey === dedupeKey)) {
      return null
    }

    const entry = {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dedupeKey: dedupeKey || null,
      category,
      type,
      title: String(title || 'Notifikasi'),
      message: String(message || ''),
      jobId: jobId || null,
      actionType: actionType || null,
      actionLabel: actionLabel || null,
      routePath: routePath || null,
      read: false,
      createdAt: new Date().toISOString(),
    }

    items.value = [entry, ...items.value].slice(0, MAX_NOTIFICATIONS)
    persist()

    if (
      type === 'success' &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      try {
        new window.Notification(entry.title, { body: entry.message })
      } catch {
        // Ignore optional browser notification error
      }
    }

    return entry
  }

  function markAllAsRead() {
    let changed = false
    for (const item of items.value) {
      if (!item.read) {
        item.read = true
        changed = true
      }
    }
    if (changed) persist()
  }

  function markAsRead(id) {
    const target = items.value.find((n) => n.id === id)
    if (target && !target.read) {
      target.read = true
      persist()
    }
  }

  function removeNotification(id) {
    items.value = items.value.filter((n) => n.id !== id)
    persist()
  }

  function clearAll() {
    items.value = []
    persist()
  }

  function reset() {
    items.value = []
    loadedUserId.value = null
  }

  return {
    items,
    unreadCount,
    loadForCurrentUser,
    addNotification,
    markAllAsRead,
    markAsRead,
    removeNotification,
    clearAll,
    reset,
  }
})
