import { test, expect } from '@playwright/test'
import { loadE2EEnv, loadFixtures, loginViaUI } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Home, Dashboards, Bundle Lazy-Loading & Responsiveness', () => {
  test('HOME-01: Landing page dimuat bersih tanpa error JS, tanpa gambar rusak, tanpa memuat Three.js', async ({ page }) => {
    const consoleErrors = []
    const pageErrors = []
    const threeRequests = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('request', (req) => {
      const u = req.url().toLowerCase()
      if (u.includes('three') || u.includes('visualisasi3d')) threeRequests.push(u)
    })

    const start = Date.now()
    await page.goto('/', { waitUntil: 'networkidle' })
    const homeLoadMs = Date.now() - start

    // Pastikan konten utama tampil
    await expect(page.locator('body')).toContainText(/WedSpace/i)

    // Pastikan tidak ada gambar rusak (naturalWidth === 0)
    const brokenImages = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('img'))
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.src)
    })
    expect(brokenImages).toEqual([])
    expect(pageErrors).toEqual([])
    expect(consoleErrors).toEqual([])
    // Pastikan halaman Home TIDAK memuat Three.js / Workspace 3D
    expect(threeRequests).toEqual([])

    console.log(`[PERF] Landing Page load time: ${homeLoadMs} ms (Three.js requests: 0)`)
  })

  test('HOME-02: Responsivitas Desktop (1440x900, 1366x768) & Mobile (390x844) tanpa horizontal overflow berlebih', async ({ page }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp)
      await page.goto('/', { waitUntil: 'networkidle' })
      const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflowPx).toBeLessThanOrEqual(4)
    }
  })

  test('DASH-01: Dashboard WO menampilkan proyek uji & navigasi ke detail proyek tanpa memuat Three.js', async ({ page }) => {
    const fixtures = loadFixtures()
    const threeRequests = []
    page.on('request', (req) => {
      const u = req.url().toLowerCase()
      if (u.includes('vendor-three') || u.includes('/three/')) threeRequests.push(u)
    })

    await loginViaUI(page, env.wo)
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.locator('body')).toContainText(/E2E WO Alpha|Dashboard|Proyek/i)

    await page.goto('/proyek')
    await expect(page.locator('body')).toContainText('E2E_TEST_Proyek_Utama_WO_A')

    await page.goto(`/proyek/${fixtures.projects.proyekAId}`)
    await expect(page.locator('body')).toContainText('Ballroom E2E Utama')
    expect(threeRequests).toEqual([])
  })

  test('DASH-02: Dashboard Admin & halaman Kelola Dekorasi dapat diakses dengan benar', async ({ page }) => {
    await loginViaUI(page, env.admin)
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.locator('body')).toContainText(/Admin|Dekorasi|Pengguna|Dashboard/i)

    await page.goto('/admin/dekorasi')
    await expect(page).toHaveURL(/\/admin\/dekorasi/)
    await expect(page.locator('body')).toContainText(/Dekorasi/i)
  })
})
