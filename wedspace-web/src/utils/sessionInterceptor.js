import { API_URL } from '../config/api'

const PUBLIC_AUTH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/google',
  '/auth/mfa/verify-login',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/logout',
  '/auth/change-password',
  '/auth/google/link',
  '/auth/mfa/confirm',
]

const NON_REDIRECT_ROUTES = new Set([
  '/login',
  '/daftar',
  '/lupa-password',
  '/reset-password',
  '/verifikasi-email',
])

export function isSafeRedirectPath(path) {
  const s = String(path || '').trim()
  return Boolean(s && s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') && !NON_REDIRECT_ROUTES.has(s.split('?')[0]))
}

export function isPublicOrReauthEndpoint(urlStr) {
  const s = String(urlStr || '')
  return PUBLIC_AUTH_PATHS.some((p) => s.includes(p))
}

export function hasBearerAuthorization(init, input) {
  const headers = init?.headers || (input && typeof input === 'object' ? input.headers : null)
  if (!headers) return false
  if (typeof headers.get === 'function') {
    const auth = headers.get('Authorization') || headers.get('authorization') || ''
    return auth.startsWith('Bearer ')
  }
  const auth = headers.Authorization || headers.authorization || ''
  return String(auth).startsWith('Bearer ')
}

/**
 * Menginstal global fetch interceptor untuk menangani sesi kedaluwarsa / dicabut (HTTP 401)
 * secara terpusat dengan single-flight guard agar banyak 401 bersamaan tidak memicu logout/redirect berulang.
 */
export function installSessionInterceptor({ authStore, subscriptionStore, router, fetchImpl = null } = {}) {
  const targetWindow = typeof window !== 'undefined' ? window : null
  const origFetch = fetchImpl || (targetWindow ? targetWindow.fetch.bind(targetWindow) : null)
  if (!origFetch) return null

  let handling401 = false

  const wrappedFetch = async function interceptedFetch(input, init) {
    const urlStr = typeof input === 'string' ? input : input?.url || ''
    const isApiCall = urlStr.startsWith(API_URL) || urlStr.startsWith('/api/')
    const sentBearer = hasBearerAuthorization(init, input)

    const response = await origFetch(input, init)

    if (
      response.status === 401 &&
      isApiCall &&
      sentBearer &&
      !isPublicOrReauthEndpoint(urlStr) &&
      authStore?.sudahLogin &&
      !handling401
    ) {
      handling401 = true
      try {
        authStore.bersihkanSesiLokal()
        if (subscriptionStore && typeof subscriptionStore.kosongkan === 'function') {
          subscriptionStore.kosongkan()
        }
        const currentFullPath = router?.currentRoute?.value?.fullPath || ''
        if (router && router.currentRoute?.value?.path !== '/login') {
          const query = isSafeRedirectPath(currentFullPath) ? { dari: currentFullPath } : {}
          await router.replace({ path: '/login', query })
        }
      } finally {
        setTimeout(() => {
          handling401 = false
        }, 300)
      }
    }

    return response
  }

  if (targetWindow && !fetchImpl) {
    targetWindow.fetch = wrappedFetch
  }
  return wrappedFetch
}
