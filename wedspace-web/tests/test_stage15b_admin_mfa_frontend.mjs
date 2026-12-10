/**
 * Stage 15B HIGH-02 Frontend Admin MFA Enrollment Tests (DB-free, mocked fetch & Pinia).
 * Covers all 11 required scenarios for Admin MFA enrollment and existing login preservation.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const WEB_SRC = path.resolve(__dirname, '..', 'src')

// Mock localStorage & sessionStorage in Node
function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)) },
    removeItem: (k) => { map.delete(String(k)) },
    clear: () => { map.clear() },
    keys: () => Array.from(map.keys()),
  }
}

globalThis.localStorage = createMemoryStorage()
globalThis.sessionStorage = createMemoryStorage()

const { useAuthStore } = await import('../src/stores/auth.js')

let passed = 0
let failed = 0

async function test(name, fn) {
  globalThis.localStorage.clear()
  globalThis.sessionStorage.clear()
  setActivePinia(createPinia())
  try {
    await fn()
    passed += 1
    console.log(`[PASS] ${name}`)
  } catch (err) {
    failed += 1
    console.error(`[FAIL] ${name}: ${err.message}`)
  }
}

function mockFetchJson(handler) {
  globalThis.fetch = async (url, options = {}) => {
    const out = await handler(String(url), options)
    return {
      ok: out.status >= 200 && out.status < 300,
      status: out.status,
      async json() { return out.body },
    }
  }
}

await test('1. Email/password Admin login requiring enrollment returns mfa_enrollment_required & does NOT store session token', async () => {
  mockFetchJson(() => ({
    status: 200,
    body: {
      mfa_enrollment_required: true,
      mfa_enrollment_token: 'enroll.jwt.token',
      pesan: 'Akun Admin wajib mengaktifkan MFA TOTP.',
    },
  }))
  const auth = useAuthStore()
  const res = await auth.login('admin@wedspace.id', 'AdminPass123!')
  assert.equal(res.mfa_enrollment_required, true)
  assert.equal(res.mfa_enrollment_token, 'enroll.jwt.token')
  assert.equal(auth.sudahLogin, false)
  assert.equal(auth.token, '')
  assert.equal(globalThis.localStorage.getItem('wedspace_token'), null)
  assert.equal(globalThis.localStorage.getItem('wedspace_user'), null)
})

await test('2. Google Admin login requiring enrollment returns mfa_enrollment_required & does NOT create normal session', async () => {
  mockFetchJson(() => ({
    status: 200,
    body: {
      mfa_enrollment_required: true,
      mfa_enrollment_token: 'google.enroll.token',
      pesan: 'Akun Admin wajib mengaktifkan MFA TOTP.',
    },
  }))
  const auth = useAuthStore()
  const res = await auth.loginWithGoogle('mock-google-id-token')
  assert.equal(res.mfa_enrollment_required, true)
  assert.equal(res.mfa_enrollment_token, 'google.enroll.token')
  assert.equal(auth.sudahLogin, false)
  assert.equal(globalThis.localStorage.getItem('wedspace_token'), null)
})

await test('3. Normal MFA-enabled Admin login (mfa_required -> verifyMfaLogin) continues working', async () => {
  mockFetchJson((url) => {
    if (url.endsWith('/auth/login')) {
      return { status: 200, body: { mfa_required: true, mfa_token: 'mfa.challenge.tok', pesan: 'Masukkan 6 digit.' } }
    }
    if (url.endsWith('/auth/mfa/verify-login')) {
      return { status: 200, body: { token: 'verified.admin.jwt', user: { id: 1, role: 'admin', mfa_enabled: true } } }
    }
    return { status: 404, body: {} }
  })
  const auth = useAuthStore()
  const step1 = await auth.login('admin@wedspace.id', 'AdminPass123!')
  assert.equal(step1.mfa_required, true)
  assert.equal(auth.sudahLogin, false)

  await auth.verifyMfaLogin(step1.mfa_token, '123456')
  assert.equal(auth.sudahLogin, true)
  assert.equal(auth.adalahAdmin, true)
  assert.equal(auth.token, 'verified.admin.jwt')
})

await test('4 & 5. Enrollment token is scoped strictly to /mfa/setup & /mfa/confirm and never populates authHeader() for /api/admin/*', async () => {
  let seenAuthHeader = ''
  let seenBody = null
  mockFetchJson((url, opts) => {
    seenAuthHeader = opts.headers?.Authorization || ''
    seenBody = JSON.parse(opts.body || '{}')
    return { status: 200, body: { qr_data_url: 'data:image/png;base64,AAA', secret_manual: 'MOCKSECRET' } }
  })
  const auth = useAuthStore()
  const setup = await auth.startAdminMfaSetup({
    current_password: 'AdminPass123!',
    enrollmentToken: 'enroll.jwt.token',
  })
  assert.equal(seenAuthHeader, 'Bearer enroll.jwt.token')
  assert.equal(seenBody.current_password, 'AdminPass123!')
  assert.equal(setup.qr_data_url, 'data:image/png;base64,AAA')
  // Regular store authHeader remains empty so /api/admin/* cannot be called
  assert.deepEqual(auth.authHeader(), {})
  assert.equal(auth.sudahLogin, false)
})

await test('6. LoginView & PengaturanAkunView require current_password input & never persist recovery codes or log secrets', () => {
  const loginVue = fs.readFileSync(path.join(WEB_SRC, 'views', 'LoginView.vue'), 'utf8')
  const akunVue = fs.readFileSync(path.join(WEB_SRC, 'views', 'PengaturanAkunView.vue'), 'utf8')

  assert.match(loginVue, /mfaEnrollmentPending/, 'LoginView must handle mfaEnrollmentPending state')
  assert.match(loginVue, /mfa-enroll-password/, 'LoginView must prompt for current_password on setup')
  assert.match(loginVue, /mfa-enroll-confirm-password/, 'LoginView must prompt for current_password on confirm')
  assert.match(loginVue, /mfaEnrollmentRecoveryCodes/, 'LoginView must display one-time recovery codes')
  assert.doesNotMatch(loginVue, /localStorage\.setItem|sessionStorage\.setItem/, 'LoginView must not persist tokens/recovery codes in web storage')
  assert.doesNotMatch(loginVue, /console\.log.*secret/i, 'LoginView must not log TOTP secrets')

  assert.match(akunVue, /mfa-current-password/, 'PengaturanAkunView must prompt for current_password before MFA setup')
  assert.match(akunVue, /mfa-confirm-password/, 'PengaturanAkunView must prompt for current_password before MFA confirm')
  assert.doesNotMatch(akunVue, /localStorage\.setItem|sessionStorage\.setItem/, 'PengaturanAkunView must not persist recovery codes')
})

await test('7 & 8. Invalid TOTP and expired enrollment challenge propagate status & code cleanly', async () => {
  mockFetchJson(() => ({
    status: 401,
    body: { code: 'MFA_INVALID', pesan: 'Kode authenticator tidak cocok.' },
  }))
  const auth = useAuthStore()
  await assert.rejects(
    () => auth.confirmAdminMfaEnrollment({
      code: '000000',
      current_password: 'AdminPass123!',
      enrollmentToken: 'enroll.jwt.token',
      commitSession: false,
    }),
    (err) => err.status === 401 && err.code === 'MFA_INVALID'
  )

  mockFetchJson(() => ({
    status: 401,
    body: { pesan: 'Token pendaftaran MFA tidak valid atau kedaluwarsa.' },
  }))
  await assert.rejects(
    () => auth.startAdminMfaSetup({
      current_password: 'AdminPass123!',
      enrollmentToken: 'expired.enroll.token',
    }),
    (err) => err.status === 401
  )
})

await test('9 & 10. Successful enrollment returns one-time recovery codes without persisting them in localStorage/sessionStorage', async () => {
  mockFetchJson(() => ({
    status: 200,
    body: {
      pesan: 'MFA TOTP berhasil diaktifkan!',
      token: 'full.verified.admin.jwt',
      recovery_codes: ['AAAAA-11111', 'BBBBB-22222'],
      user: { id: 1, role: 'admin', mfa_enabled: true },
    },
  }))
  const auth = useAuthStore()
  const res = await auth.confirmAdminMfaEnrollment({
    code: '654321',
    current_password: 'AdminPass123!',
    enrollmentToken: 'enroll.jwt.token',
    commitSession: false,
  })
  assert.deepEqual(res.recovery_codes, ['AAAAA-11111', 'BBBBB-22222'])
  // Not yet committed until user acknowledges recovery codes
  assert.equal(auth.sudahLogin, false)

  auth.selesaikanSesiMfa(res.token, res.user)
  assert.equal(auth.sudahLogin, true)
  assert.equal(auth.token, 'full.verified.admin.jwt')

  // Verify recovery codes are NEVER in localStorage or sessionStorage
  const allStored = [
    ...globalThis.localStorage.keys().map((k) => globalThis.localStorage.getItem(k)),
    ...globalThis.sessionStorage.keys().map((k) => globalThis.sessionStorage.getItem(k)),
  ].join(' ')
  assert.equal(allStored.includes('AAAAA-11111'), false)
  assert.equal(allStored.includes('BBBBB-22222'), false)
})

await test('11. Normal WO login flow remains unchanged', async () => {
  mockFetchJson(() => ({
    status: 200,
    body: {
      token: 'wo.session.jwt',
      user: { id: 25, role: 'wo', nama: 'WO Test', mfa_enabled: false },
    },
  }))
  const auth = useAuthStore()
  const user = await auth.login('wo@wedspace.id', 'WoPass123!')
  assert.equal(user.role, 'wo')
  assert.equal(auth.sudahLogin, true)
  assert.equal(auth.adalahAdmin, false)
  assert.equal(auth.token, 'wo.session.jwt')
})

console.log(`\n========================================`)
console.log(`STAGE 15B FRONTEND ADMIN MFA TESTS: ${passed}/${passed + failed} PASSED`)
console.log(`========================================`)
if (failed > 0) process.exit(1)
