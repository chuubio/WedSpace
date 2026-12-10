import { test, expect } from '@playwright/test'
import { loadE2EEnv, loadFixtures, loginViaUI } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Integrasi End-to-End: Workspace 2D -> Estimasi Biaya -> Workspace 3D -> Estimasi Biaya', () => {
  test('INT-01: Alur lengkap sinkronisasi DesignItem 2D-3D & kestabilan biaya terhadap perubahan visual 3D', async ({ page }) => {
    const fixtures = loadFixtures()
    await loginViaUI(page, env.wo)
    const token = await page.evaluate(() => localStorage.getItem('wedspace_token'))

    // 1. Buka Workspace 2D proyek utama -> set 1 dekorasi meja (harga 500.000 x 2 = 1.000.000)
    const resetRes = await page.request.put(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganAId}`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        item: [
          { decoration_id: fixtures.decorations.mejaId, posisi_x: 200, posisi_y: 200, rotasi: 0, jumlah: 2 },
        ],
      },
    })
    expect(resetRes.ok()).toBe(true)

    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/editor`, { waitUntil: 'networkidle' })
    await expect(page.locator('body')).toContainText(fixtures.decorations.mejaNama)

    // 2. Buka Estimasi Biaya -> verifikasi total Rp 1.000.000
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/estimasi`, { waitUntil: 'networkidle' })
    await expect(page.locator('body')).toContainText(fixtures.decorations.mejaNama)
    await expect(page.locator('body')).toContainText(/1\.000\.000/)

    // 3. Buka Workspace 3D -> verifikasi item tersinkron + ubah visual lantai/tembok (non-dekorasi) & simpan
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/3d`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => {
      const s = window.__WEDSPACE_3D_DIAG__?.getState()
      return s?.isWebGLActive && s.counts.items === 1
    }, { timeout: 20000 })

    // Simpan perubahan visual murni (warna lantai & lighting) melalui endpoint scene3d
    const visualOnlySave = await page.request.put(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganAId}/scene3d`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        scene_3d_settings: {
          floor: { color: '#D8C8B8', roughness: 0.5, texturePreset: 'marble', textureScale: 1, textureRotation: 0 },
          lighting: { preset: 'evening', ambientIntensity: 0.75, directionalIntensity: 1.0, shadowsEnabled: true },
          quality: 'high',
        },
      },
    })
    expect(visualOnlySave.ok()).toBe(true)

    // 4. Kembali ke Workspace 2D -> dekorasi tetap tersinkron
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/editor`, { waitUntil: 'networkidle' })
    await expect(page.locator('body')).toContainText(fixtures.decorations.mejaNama)

    // 5. Kembali ke Estimasi Biaya -> total TETAP Rp 1.000.000 (perubahan visual 3D tidak mengubah biaya!)
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/estimasi`, { waitUntil: 'networkidle' })
    await expect(page.locator('body')).toContainText(/1\.000\.000/)
  })
})
