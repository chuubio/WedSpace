import { test, expect } from '@playwright/test'
import { loadE2EEnv, loadFixtures, loginViaUI } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Tahap 5 — Estimasi Biaya & Snapshot Harga', () => {
  test('EST-01: Estimasi Biaya menampilkan dekorasi, snapshot harga awal (Rp 400.000 x 3 = Rp 1.200.000), dan status anggaran', async ({ page }) => {
    const fixtures = loadFixtures()
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await loginViaUI(page, env.wo)
    await page.goto(`/rancangan/${fixtures.projects.rancanganEstimasiId}/estimasi`, { waitUntil: 'networkidle' })

    // Pastikan nama dekorasi, snapshot harga 400.000 (bukan harga katalog 500.000), jumlah 3, dan total 1.200.000 tampil
    const bodyText = await page.locator('body').innerText()
    expect(bodyText).toContain(fixtures.decorations.mejaNama)
    expect(bodyText).toMatch(/400\.000/)
    expect(bodyText).toMatch(/1\.200\.000/)
    expect(bodyText).toMatch(/Rp/i)
    expect(bodyText).toMatch(/dalam anggaran|sisa anggaran|anggaran/i)
    expect(pageErrors).toEqual([])
  })

  test('EST-02: Estimasi Biaya pada rancangan kosong tampil rapi tanpa error JS', async ({ page }) => {
    const fixtures = loadFixtures()
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await loginViaUI(page, env.wo)
    await page.goto(`/rancangan/${fixtures.projects.rancanganKosongId}/estimasi`, { waitUntil: 'networkidle' })

    const bodyText = await page.locator('body').innerText()
    expect(bodyText).toMatch(/Rp\s*0|belum ada dekorasi|kosong/i)
    expect(pageErrors).toEqual([])
  })
})
