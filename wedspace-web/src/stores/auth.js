import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { API_URL as API } from '../config/api.js'

function bacaUserTersimpan() {
  try {
    return JSON.parse(localStorage.getItem('wedspace_user') || 'null')
  } catch {
    localStorage.removeItem('wedspace_user')
    return null
  }
}

export function isJwtExpired(jwtStr) {
  if (!jwtStr || typeof jwtStr !== 'string') return true
  const parts = jwtStr.split('.')
  if (parts.length !== 3) return false // non-JWT test token
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64))
    if (typeof payload?.exp === 'number') {
      return payload.exp * 1000 <= Date.now()
    }
    return false
  } catch {
    return false
  }
}

function bacaTokenTersimpan() {
  const raw = localStorage.getItem('wedspace_token') || ''
  if (raw && isJwtExpired(raw)) {
    localStorage.removeItem('wedspace_token')
    localStorage.removeItem('wedspace_user')
    return ''
  }
  return raw
}

export const useAuthStore = defineStore('auth', () => {
  const token = ref(bacaTokenTersimpan())
  const user = ref(token.value ? bacaUserTersimpan() : null)
  const logoutCleanups = new Set()

  const sudahLogin = computed(() => !!token.value)
  const adalahAdmin = computed(() => user.value?.role === 'admin')

  function simpanUser(data) {
    user.value = data
    if (data) {
      localStorage.setItem('wedspace_user', JSON.stringify(data))
    } else {
      localStorage.removeItem('wedspace_user')
    }
  }

  function simpanSesi(newToken, newUser) {
    token.value = newToken
    simpanUser(newUser)
    localStorage.setItem('wedspace_token', newToken)
  }

  async function register({ nama, username_email, password }) {
    const res = await fetch(`${API}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nama, username_email, password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Pendaftaran gagal.')
    simpanSesi(data.token, data.user)
    return data
  }

  async function login(username_email, password) {
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username_email, password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Login gagal.')
    if (data.mfa_required) {
      return {
        mfa_required: true,
        mfa_token: data.mfa_token,
        pesan: data.pesan,
      }
    }
    if (data.mfa_enrollment_required) {
      return {
        mfa_enrollment_required: true,
        mfa_enrollment_token: data.mfa_enrollment_token,
        pesan: data.pesan,
      }
    }
    simpanSesi(data.token, data.user)
    return data.user
  }

  async function verifyMfaLogin(mfa_token, code) {
    const res = await fetch(`${API}/auth/mfa/verify-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mfa_token, code }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.pesan || 'Verifikasi MFA gagal.')
    simpanSesi(data.token, data.user)
    return data
  }

  async function loginWithGoogle(credential) {
    const res = await fetch(`${API}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(data.pesan || 'Autentikasi Google gagal.')
      err.code = data.code || ''
      throw err
    }
    if (data.mfa_required) {
      return {
        mfa_required: true,
        mfa_token: data.mfa_token,
        pesan: data.pesan,
      }
    }
    if (data.mfa_enrollment_required) {
      return {
        mfa_enrollment_required: true,
        mfa_enrollment_token: data.mfa_enrollment_token,
        pesan: data.pesan,
      }
    }
    simpanSesi(data.token, data.user)
    return data.user
  }

  async function linkGoogleAccount({ credential, current_password, mfa_code }) {
    const payload = { credential, current_password }
    if (mfa_code) payload.mfa_code = mfa_code
    const res = await fetch(`${API}/auth/google/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(data.pesan || 'Gagal menghubungkan akun Google.')
      err.code = data.code || ''
      throw err
    }
    if (data.user) perbaruiUser(data.user)
    return data
  }

  async function startAdminMfaSetup({ current_password, enrollmentToken = null }) {
    const bearer = enrollmentToken || token.value
    const res = await fetch(`${API}/auth/mfa/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ current_password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(data.pesan || 'Gagal menyiapkan MFA Admin.')
      err.status = res.status
      err.code = data.code || ''
      throw err
    }
    return data
  }

  async function confirmAdminMfaEnrollment({ code, current_password, enrollmentToken = null, commitSession = true }) {
    const bearer = enrollmentToken || token.value
    const res = await fetch(`${API}/auth/mfa/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ code, current_password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(data.pesan || 'Gagal mengonfirmasi aktivasi MFA Admin.')
      err.status = res.status
      err.code = data.code || ''
      throw err
    }
    if (commitSession) {
      if (data.token && data.user) {
        simpanSesi(data.token, data.user)
      } else if (data.user) {
        perbaruiUser(data.user)
      }
    }
    return data
  }

  function selesaikanSesiMfa(newToken, newUser) {
    if (!newToken || !newUser) return
    simpanSesi(newToken, newUser)
  }

  function perbaruiUser(data) {
    if (!data) return
    simpanUser({ ...(user.value || {}), ...data })
  }

  function registerLogoutCleanup(fn) {
    if (typeof fn === 'function') logoutCleanups.add(fn)
    return () => logoutCleanups.delete(fn)
  }

  function bersihkanSesiLokal() {
    token.value = ''
    simpanUser(null)
    localStorage.removeItem('wedspace_token')
    for (const cleanup of logoutCleanups) {
      try {
        cleanup()
      } catch {}
    }
  }

  function logout() {
    const activeToken = token.value
    bersihkanSesiLokal()
    if (activeToken) {
      fetch(`${API}/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
      }).catch(() => {})
    }
  }

  function authHeader() {
    return token.value ? { Authorization: `Bearer ${token.value}` } : {}
  }

  return {
    token,
    user,
    sudahLogin,
    adalahAdmin,
    register,
    login,
    verifyMfaLogin,
    loginWithGoogle,
    linkGoogleAccount,
    startAdminMfaSetup,
    confirmAdminMfaEnrollment,
    selesaikanSesiMfa,
    perbaruiUser,
    registerLogoutCleanup,
    bersihkanSesiLokal,
    logout,
    authHeader,
  }
})
