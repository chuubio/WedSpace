import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..', '..')
const envPath = path.join(webRoot, '.env.e2e')
const fixturesPath = path.join(webRoot, 'e2e', '.e2e-fixtures.json')

export function loadE2EEnv() {
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
    for (const raw of lines) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq === -1) continue
      const key = line.slice(0, eq).trim()
      const val = line.slice(eq + 1).trim()
      if (key && !(key in process.env)) {
        process.env[key] = val
      }
    }
  }
  return {
    dbName: process.env.E2E_DB_NAME || 'wedspace_e2e_test',
    baseUrl: process.env.E2E_BASE_URL || 'http://localhost:5174',
    apiUrl: process.env.E2E_API_URL || 'http://localhost:3010/api',
    apiOrigin: (process.env.E2E_API_URL || 'http://localhost:3010/api').replace(/\/api\/?$/, ''),
    wo: {
      email: process.env.E2E_WO_EMAIL || '',
      password: process.env.E2E_WO_PASSWORD || '',
    },
    wo2: {
      email: process.env.E2E_WO2_EMAIL || '',
      password: process.env.E2E_WO2_PASSWORD || '',
    },
    admin: {
      email: process.env.E2E_ADMIN_EMAIL || '',
      password: process.env.E2E_ADMIN_PASSWORD || '',
    },
  }
}

export function loadFixtures() {
  if (!fs.existsSync(fixturesPath)) {
    throw new Error(`Fixture file not found at ${fixturesPath}. Run global setup first.`)
  }
  return JSON.parse(fs.readFileSync(fixturesPath, 'utf8'))
}

/**
 * Arahkan seluruh request browser menuju localhost:3000 ke backend E2E terisolasi (localhost:3010)
 * agar tidak bertabrakan dengan server development utama yang mungkin sedang berjalan.
 */
export async function attachIsolatedApiProxy(page) {
  const apiOrigin = (process.env.E2E_API_URL || 'http://localhost:3010/api').replace(/\/api\/?$/, '')
  if (apiOrigin === 'http://localhost:3000') return
  await page.route('http://localhost:3000/**', async (route) => {
    const req = route.request()
    const targetUrl = req.url().replace('http://localhost:3000', apiOrigin)
    await route.continue({ url: targetUrl })
  })
}

/**
 * Helper login melalui UI halaman /login agar token & Pinia auth store terisi sebagaimana pengguna nyata.
 */
export async function loginViaUI(page, { email, password }) {
  await attachIsolatedApiProxy(page)
  await page.goto('/login')
  await page.locator('input[type="text"], input[type="email"]').first().fill(email)
  await page.locator('input[type="password"]').first().fill(password)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 })
}
