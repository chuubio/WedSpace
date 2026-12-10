/**
 * Pengujian Keamanan Frontend Stage 8 Completion:
 * - H-7: Source scan memastikan 0 hardcoded `localhost:3000` di luar `src/config/api.js`
 * - H-8: Source scan memastikan 0 raw session JWT pada query string `?token=`
 * - M-8: Unit test global 401 session interceptor (concurrent 401, login 401, 403/429, safe redirect, anti-loop)
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(__dirname, '..', 'src')

function walkFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else if (/\.(js|mjs|vue)$/.test(entry.name)) out.push(full)
  }
  return out
}

const files = walkFiles(srcDir)
const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} -> ${detail}`)
}

// 1. H-7: Scan hardcoded localhost:3000 (kecuali src/config/api.js dev fallback)
const localhostHits = []
for (const f of files) {
  const rel = path.relative(srcDir, f).replace(/\\/g, '/')
  if (rel === 'config/api.js') continue
  const content = fs.readFileSync(f, 'utf8')
  if (content.includes('localhost:3000')) {
    localhostHits.push(rel)
  }
}
record(
  'H-7: Tidak ada hardcoded localhost:3000 pada seluruh source frontend (di luar config/api.js)',
  localhostHits.length === 0,
  `hits=${localhostHits.length}${localhostHits.length ? ` (${localhostHits.join(', ')})` : ''}`
)

// 2. H-8: Scan runtime ?token= / token=${encodeURIComponent pada seluruh source frontend
const queryTokenHits = []
for (const f of files) {
  const rel = path.relative(srcDir, f).replace(/\\/g, '/')
  const content = fs.readFileSync(f, 'utf8')
  if (/token=\$\{encodeURIComponent/.test(content) || /\?token=\$\{/.test(content)) {
    queryTokenHits.push(rel)
  }
}
record(
  'H-8: Tidak ada penyisipan raw session JWT (?token=...) pada seluruh source frontend',
  queryTokenHits.length === 0,
  `hits=${queryTokenHits.length}${queryTokenHits.length ? ` (${queryTokenHits.join(', ')})` : ''}`
)

// 3. M-8: Unit test sessionInterceptor (dengan mock import.meta.env via pure helper logic)
// Karena Node ESM tidak memiliki import.meta.env Vite, uji helper langsung melalui dynamic mock module:
const interceptorSrc = fs
  .readFileSync(path.join(srcDir, 'utils', 'sessionInterceptor.js'), 'utf8')
  .replace("import { API_URL } from '../config/api'", "const API_URL = 'http://localhost:3000/api'")
const modUrl = `data:text/javascript;base64,${Buffer.from(interceptorSrc).toString('base64')}`
const { installSessionInterceptor, isSafeRedirectPath } = await import(modUrl)

// Safe redirect checks
const safeChecks =
  isSafeRedirectPath('/proyek/12') === true &&
  isSafeRedirectPath('//evil.com') === false &&
  isSafeRedirectPath('/\\evil.com') === false &&
  isSafeRedirectPath('https://evil.com') === false &&
  isSafeRedirectPath('/login') === false
record('M-8: isSafeRedirectPath menolak open redirect & mencegah redirect loop ke /login', safeChecks, `ok=${safeChecks}`)

// Concurrent 401 -> single logout & single redirect
let clearCount = 0
let subClearCount = 0
const redirects = []
const mockAuth = {
  sudahLogin: true,
  bersihkanSesiLokal() {
    clearCount += 1
    this.sudahLogin = false
  },
}
const mockSub = {
  kosongkan() {
    subClearCount += 1
  },
}
const mockRouter = {
  currentRoute: { value: { path: '/proyek', fullPath: '/proyek?tab=aktif' } },
  async replace(target) {
    redirects.push(target)
  },
}
const wrapped401 = installSessionInterceptor({
  authStore: mockAuth,
  subscriptionStore: mockSub,
  router: mockRouter,
  fetchImpl: async () => ({ status: 401 }),
})
await Promise.all([
  wrapped401('http://localhost:3000/api/proyek', { headers: { Authorization: 'Bearer expired.jwt.tok' } }),
  wrapped401('http://localhost:3000/api/dashboard', { headers: { Authorization: 'Bearer expired.jwt.tok' } }),
  wrapped401('http://localhost:3000/api/dekorasi', { headers: { Authorization: 'Bearer expired.jwt.tok' } }),
])
record(
  'M-8: 3 respons 401 bersamaan hanya memicu 1x bersihkanSesiLokal, 1x kosongkan subscription, & 1x redirect aman',
  clearCount === 1 && subClearCount === 1 && redirects.length === 1 && redirects[0].path === '/login' && redirects[0].query?.dari === '/proyek?tab=aktif',
  `clear=${clearCount}, subClear=${subClearCount}, redirects=${redirects.length}`
)

// 401 pada /auth/login dan 403/429 pada /api/proyek TIDAK boleh memicu logout
let nonLogoutClears = 0
const mockAuth2 = {
  sudahLogin: true,
  bersihkanSesiLokal() {
    nonLogoutClears += 1
  },
}
const wrappedMixed = installSessionInterceptor({
  authStore: mockAuth2,
  subscriptionStore: { kosongkan() {} },
  router: mockRouter,
  fetchImpl: async (url) => ({ status: String(url).includes('/login') ? 401 : String(url).includes('forbidden') ? 403 : 429 }),
})
await wrappedMixed('http://localhost:3000/api/auth/login', { method: 'POST', headers: { Authorization: 'Bearer x' } })
await wrappedMixed('http://localhost:3000/api/proyek/forbidden', { headers: { Authorization: 'Bearer x' } })
await wrappedMixed('http://localhost:3000/api/proyek/ratelimit', { headers: { Authorization: 'Bearer x' } })
record(
  'M-8: 401 pada /auth/login serta 403/429 tidak memicu logout otomatis',
  nonLogoutClears === 0,
  `clears=${nonLogoutClears}`
)

const failed = results.filter((r) => !r.pass)
console.log(`\nStage 8 Frontend Security Summary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length > 0) process.exit(1)
