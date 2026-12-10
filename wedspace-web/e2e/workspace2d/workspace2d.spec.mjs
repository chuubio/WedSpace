import { test, expect } from '@playwright/test'
import { loadE2EEnv, loadFixtures, loginViaUI } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Tahap 4 — Workspace 2D (Canvas, F-07 Hidden/Locked Sync, F-08 Resize Re-clamp, Persistence)', () => {
  test('WS2D-01: Tambah dekorasi, F-07 hidden/locked tetap sinkron setelah Simpan, dan persisten setelah reload', async ({ page }) => {
    const fixtures = loadFixtures()
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await loginViaUI(page, env.wo)
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/editor`, { waitUntil: 'networkidle' })

    // Pastikan Workspace 2D & ukuran venue 10m x 8m tampil
    await expect(page.locator('body')).toContainText('10m × 8m')

    // Cari & tambahkan dekorasi E2E_TEST_Meja_Tamu_200x100 dari panel katalog kiri
    const searchInput = page.locator('aside').first().locator('input[type="search"], input[type="text"]').first()
    await searchInput.fill(fixtures.decorations.mejaNama)
    const itemBtn = page.locator('aside').first().getByText(fixtures.decorations.mejaNama).first()
    await expect(itemBtn).toBeVisible({ timeout: 10000 })
    await itemBtn.click()

    // Pastikan muncul di panel Lapisan kanan & tombol sembunyikan/kunci tersedia
    const hideBtn = page.locator('button[title="Sembunyikan objek"]').first()
    const lockBtn = page.locator('button[title="Kunci posisi objek"]').first()
    await expect(hideBtn).toBeVisible()
    await expect(lockBtn).toBeVisible()

    // F-07: Sembunyikan dan kunci item baru (masih temporary ID)
    await hideBtn.click()
    await lockBtn.click()
    await expect(page.locator('button[title="Tampilkan objek"]').first()).toBeVisible()
    await expect(page.locator('button[title="Buka kunci posisi"]').first()).toBeVisible()

    // Klik Simpan (Ctrl+S / tombol Simpan)
    const saveBtn = page.locator('button[title*="Simpan Rancangan 2D"]')
    await saveBtn.click()
    await expect(page.locator('body')).toContainText(/berhasil disimpan/i)

    // F-07 Verification: setelah ID sementara berubah jadi DB ID, status hidden & locked TETAP aktif!
    await expect(page.locator('button[title="Tampilkan objek"]').first()).toBeVisible()
    await expect(page.locator('button[title="Buka kunci posisi"]').first()).toBeVisible()

    // Reload halaman & pastikan item benar-benar tersimpan di MySQL
    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.locator('body')).toContainText(fixtures.decorations.mejaNama)
    expect(pageErrors).toEqual([])
  })

  test('WS2D-02: F-08 Resize venue mengecil me-reclamp item & menolak ukuran terlalu kecil (oversized) tanpa menghapus item', async ({ page }) => {
    const fixtures = loadFixtures()
    await loginViaUI(page, env.wo)
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/editor`, { waitUntil: 'networkidle' })

    // Cari & tambahkan dekorasi Pelaminan Besar 400x200 (4m x 2m)
    const searchInput = page.locator('aside').first().locator('input[type="search"], input[type="text"]').first()
    await searchInput.fill(fixtures.decorations.pelaminanNama)
    const pelaminanBtn = page.locator('aside').first().getByText(fixtures.decorations.pelaminanNama).first()
    await expect(pelaminanBtn).toBeVisible({ timeout: 10000 })
    await pelaminanBtn.click()

    // Buka accordion "Dimensi Venue" di panel kanan
    await page.getByText('Dimensi Venue').click()

    // 1. Coba perkecil venue menjadi 3m x 3m -> Pelaminan 4m terlalu besar -> harus muncul peringatan & tidak dihapus
    const panjangInput = page.locator('label:has-text("Panjang (m)") input')
    const lebarInput = page.locator('label:has-text("Lebar (m)") input')
    await panjangInput.fill('3')
    await lebarInput.fill('3')
    await page.locator('form button[type="submit"]').first().click()

    await expect(page.locator('body')).toContainText(/terlalu kecil/i)
    // Venue tetap 10m x 8m (tidak tersimpan invalid) & pelaminan masih ada
    await expect(page.locator('body')).toContainText('10m × 8m')
    await expect(page.locator('body')).toContainText(fixtures.decorations.pelaminanNama)

    // 2. Perkecil venue menjadi 6m x 5m (masih muat untuk 4m x 2m & 2m x 1m) -> re-clamp & simpan
    await panjangInput.fill('6')
    await lebarInput.fill('5')
    await page.locator('form button[type="submit"]').first().click()
    await expect(page.locator('body')).toContainText(/6m × 5m/i)

    // Simpan rancangan (harus diterima backend validasiItem2D tanpa 400!)
    await page.locator('button[title*="Simpan Rancangan 2D"]').click()
    await expect(page.locator('body')).toContainText(/berhasil disimpan/i)

    // Kembalikan ukuran venue ke 10m x 8m agar proyek siap dipakai test berikutnya
    await panjangInput.fill('10')
    await lebarInput.fill('8')
    await page.locator('form button[type="submit"]').first().click()
    await expect(page.locator('body')).toContainText(/10m × 8m/i)
  })
})
