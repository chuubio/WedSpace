import './assets/main.css'
import '@fortawesome/fontawesome-free/css/all.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router'
import { useAuthStore } from './stores/auth'
import { useSubscriptionStore } from './stores/subscription'
import { useNotificationStore } from './stores/notifications'
import { useAiGenerationStore } from './stores/aiGeneration'
import { installSessionInterceptor } from './utils/sessionInterceptor'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// Pasang pembersihan state sesi terpusat (saat logout maupun sesi 401 berakhir)
const authStore = useAuthStore(pinia)
const subscriptionStore = useSubscriptionStore(pinia)
const notificationStore = useNotificationStore(pinia)
const aiGenerationStore = useAiGenerationStore(pinia)
authStore.registerLogoutCleanup(() => {
  subscriptionStore.kosongkan()
  notificationStore.reset()
  aiGenerationStore.reset()
})

// Pasang interceptor global untuk sesi kedaluwarsa/dicabut (HTTP 401)
installSessionInterceptor({ authStore, subscriptionStore, router })

app.mount('#app')
