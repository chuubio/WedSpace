const env = import.meta.env || {}
const defaultApiUrl = env.DEV ? 'http://localhost:3000/api' : '/api'
const rawApiUrl = String(env.VITE_API_URL || defaultApiUrl).trim()

export const API_URL = rawApiUrl.replace(/\/+$/, '')
export const API_BASE = API_URL.replace(/\/api$/i, '')
