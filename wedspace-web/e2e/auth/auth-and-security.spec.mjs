import { test, expect } from '@playwright/test'
import { loadE2EEnv, loadFixtures, loginViaUI, attachIsolatedApiProxy } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Authentication, Role Guard & Authorization', () => {
  test('AUTH-01: Unauthenticated user redirected to /login when accessing protected route', async ({ page }) => {
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.locator('form')).toBeVisible()
  })

  test('AUTH-02: Login WO gagal dengan password salah menampilkan pesan error jelas', async ({ page }) => {
    await attachIsolatedApiProxy(page)
    await page.goto('/login')
    await page.locator('input[type="text"], input[type="email"]').first().fill(env.wo.email)
    await page.locator('input[type="password"]').first().fill('PasswordSalah123!')
    await page.locator('button[type="submit"]').click()

    await expect(page).toHaveURL(/\/login/)
    await expect(page.locator('body')).toContainText(/salah|gagal|tidak valid|kredensial/i)
  })

  test('AUTH-03: Login WO valid berhasil, token tersimpan, route guard bekerja setelah reload & logout', async ({ page }) => {
    await loginViaUI(page, env.wo)
    await expect(page).toHaveURL(/\/dashboard/)

    const hasToken = await page.evaluate(() => Boolean(localStorage.getItem('wedspace_token')))
    expect(hasToken).toBe(true)

    // Reload tetap terautentikasi di dashboard
    await page.reload()
    await expect(page).toHaveURL(/\/dashboard/)

    // WO tidak boleh mengakses halaman Admin
    await page.goto('/admin/dekorasi')
    await expect(page).toHaveURL(/\/dashboard/)

    // Logout menghapus sesi dan mengembalikan ke halaman publik / login
    await page.evaluate(() => {
      localStorage.removeItem('wedspace_token')
      localStorage.removeItem('wedspace_user')
    })
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login/)
  })

  test('AUTH-04: Login Admin berhasil, dapat membuka /admin/dekorasi, ditolak dari rute khusus WO', async ({ page }) => {
    await loginViaUI(page, env.admin)
    await expect(page).toHaveURL(/\/dashboard/)

    await page.goto('/admin/dekorasi')
    await expect(page).toHaveURL(/\/admin\/dekorasi/)

    // Admin diarahkan kembali ke dashboard bila membuka rute hanyaWO
    await page.goto('/proyek')
    await expect(page).toHaveURL(/\/dashboard/)
  })

  test('SEC-01: Isolasi WO A vs WO B (proyek, rancangan, estimasi, scene3d, AI, media privat)', async ({ page, request }) => {
    const fixtures = loadFixtures()
    await loginViaUI(page, env.wo)
    const tokenWoA = await page.evaluate(() => localStorage.getItem('wedspace_token'))
    expect(tokenWoA).toBeTruthy()

    const headers = { Authorization: `Bearer ${tokenWoA}` }

    // 1. WO A ditolak akses proyek WO B (403)
    const resProyekB = await request.get(`${env.apiUrl}/proyek/${fixtures.projects.proyekBId}`, { headers })
    expect(resProyekB.status()).toBe(403)

    // 2. WO A ditolak akses rancangan & scene3d WO B (403)
    const resRancanganB = await request.get(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganBId}`, { headers })
    expect(resRancanganB.status()).toBe(403)

    const resScene3dB = await request.get(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganBId}/scene3d`, { headers })
    expect(resScene3dB.status()).toBe(403)

    // 3. WO A ditolak akses estimasi WO B (403)
    const resEstimasiB = await request.get(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganBId}/estimasi`, { headers })
    expect(resEstimasiB.status()).toBe(403)

    // 4. WO A ditolak memodifikasi rancangan WO B via AI endpoint (403)
    const resAiB = await request.post(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganBId}/ai-asset`, {
      headers,
      data: { prompt: 'Tambah tembok' },
    })
    expect(resAiB.status()).toBe(403)

    // 5. Media dekorasi privat WO B ditolak untuk WO A (403)
    const mediaUrl = `${env.apiOrigin}${fixtures.decorations.privatWoBGambar}?token=${encodeURIComponent(tokenWoA)}`
    const resMedia = await request.get(mediaUrl)
    expect([403, 404]).toContain(resMedia.status())
    expect(resMedia.status()).not.toBe(200)

    // 6. UI Workspace 2D menampilkan state 403 saat WO A membuka rancangan WO B
    await page.goto(`/rancangan/${fixtures.projects.rancanganBId}/editor`)
    await expect(page.locator('body')).toContainText(/Tidak Memiliki Akses|tidak punya akses/i)
  })
})
