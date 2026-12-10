import { test, expect } from '@playwright/test'
import { loadE2EEnv, loginViaUI, attachIsolatedApiProxy } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Pendaftaran WO, Verifikasi Email Status & MFA Admin UI', () => {
  test('REG-01: Pendaftaran akun WO melalui /daftar berhasil & langsung masuk ke Dashboard WO', async ({ page }) => {
    await attachIsolatedApiProxy(page)
    const uniqueEmail = `e2e_test_reg_${Date.now()}@wedspace.test`

    await page.goto('/daftar')
    await expect(page.locator('h1')).toContainText(/Buat Akun WedSpace/i)

    // Tidak ada pilihan role Admin pada halaman pendaftaran
    await expect(page.locator('select[name="role"], input[name="role"]')).toHaveCount(0)

    await page.locator('#reg-nama').fill('E2E_TEST_Studio_Baru')
    await page.locator('#reg-email').fill(uniqueEmail)
    await page.locator('#reg-password').fill('PasswordBaru!2026')
    await page.locator('#reg-confirm').fill('PasswordBaru!2026')
    await page.locator('button[type="submit"]').click()

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 })

    // Buka Pengaturan Akun -> pastikan status Verifikasi Email (Belum Diverifikasi) & kartu Akun Google tampil
    await page.goto('/akun')
    await expect(page.locator('body')).toContainText(/Belum Diverifikasi/i)
    await expect(page.locator('body')).toContainText(/Akun Google/i)
    // Pastikan WO tidak melihat kartu MFA Admin
    await expect(page.locator('body')).not.toContainText(/MFA TOTP Admin/i)
  })

  test('REG-02: Halaman Login menampilkan link Daftar, Lupa Password & status/komponen Google Sign-In sesuai konfigurasi Client ID', async ({ page }) => {
    await attachIsolatedApiProxy(page)

    // Mock Google Identity Services agar pengujian deterministik tanpa bergantung jaringan/iframe eksternal Google
    await page.addInitScript(() => {
      window.__mockGsi = {
        initialized: false,
        rendered: false,
        initConfig: null,
        renderOptions: null,
      }
      window.google = {
        accounts: {
          id: {
            initialize(config) {
              window.__mockGsi.initialized = true
              window.__mockGsi.initConfig = {
                client_id: config?.client_id || '',
                ux_mode: config?.ux_mode || '',
                hasCallback: typeof config?.callback === 'function',
              }
            },
            renderButton(container, options) {
              window.__mockGsi.rendered = true
              window.__mockGsi.renderOptions = options || {}
              if (container) {
                const btn = document.createElement('button')
                btn.type = 'button'
                btn.setAttribute('data-testid', 'mock-gsi-button')
                btn.textContent = 'Continue with Google'
                container.appendChild(btn)
              }
            },
          },
        },
      }
    })

    await page.goto('/login')
    await expect(page.locator('a[href="/daftar"]')).toBeVisible()
    await expect(page.locator('a[href="/lupa-password"]')).toBeVisible()

    const unconfiguredBanner = page.getByTestId('google-signin-unconfigured')
    const gsiContainer = page.getByTestId('google-signin-container')

    const isUnconfigured = await unconfiguredBanner.isVisible()
    if (isUnconfigured) {
      // Skenario A: VITE_GOOGLE_CLIENT_ID kosong -> tampil pesan konfigurasi Google
      await expect(unconfiguredBanner).toContainText(/Login dengan Google belum dikonfigurasi/i)
      await expect(unconfiguredBanner).toContainText(/VITE_GOOGLE_CLIENT_ID/i)
      await expect(gsiContainer).toHaveCount(0)
    } else {
      // Skenario B: VITE_GOOGLE_CLIENT_ID tersedia -> komponen GSI terinisialisasi dan tombol dirender
      await expect(gsiContainer).toBeVisible()
      await expect(page.getByTestId('mock-gsi-button')).toBeVisible()
      await expect(unconfiguredBanner).toHaveCount(0)

      const gsiState = await page.evaluate(() => window.__mockGsi)
      expect(gsiState.initialized).toBe(true)
      expect(gsiState.rendered).toBe(true)
      expect(gsiState.initConfig.client_id.length).toBeGreaterThan(0)
      expect(gsiState.initConfig.ux_mode).toBe('popup')
      expect(gsiState.initConfig.hasCallback).toBe(true)
      expect(gsiState.renderOptions.text).toBe('continue_with')
    }
  })

  test('MFA-01: Admin membuka /akun dan dapat memulai setup MFA TOTP (QR Code & kunci manual tampil)', async ({ page }) => {
    await loginViaUI(page, env.admin)
    await page.goto('/akun')

    await expect(page.locator('body')).toContainText(/MFA TOTP Admin/i)
    const setupBtn = page.getByRole('button', { name: /Aktifkan MFA TOTP/i })
    await expect(setupBtn).toBeVisible()
    await setupBtn.click()

    await expect(page.locator('img[alt="QR Code MFA TOTP"]')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('#mfa-confirm-code')).toBeVisible()
  })
})
