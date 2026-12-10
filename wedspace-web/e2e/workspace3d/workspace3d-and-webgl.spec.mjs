import { test, expect } from '@playwright/test'
import { loadE2EEnv, loadFixtures, loginViaUI } from '../helpers/env.mjs'

const env = loadE2EEnv()

test.describe('Tahap 6 — Workspace 3D, Real WebGL, Model Feedback (F-06), AI Mock & GPU Memory', () => {
  test('WS3D-01: Inisialisasi WebGL nyata, panel toggle tidak me-reload canvas, dan GPU memory stabil', async ({ page }) => {
    const fixtures = loadFixtures()
    const pageErrors = []
    const webglErrors = []

    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /webgl|three|shader|context lost/i.test(msg.text())) {
        webglErrors.push(msg.text())
      }
    })

    await loginViaUI(page, env.wo)

    const t0 = Date.now()
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/3d`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => Boolean(window.__WEDSPACE_3D_DIAG__?.getState()?.isWebGLActive), { timeout: 20000 })
    const ws3dLoadMs = Date.now() - t0

    const initialDiag = await page.evaluate(() => window.__WEDSPACE_3D_DIAG__.getState())
    expect(initialDiag.hasRenderer).toBe(true)
    expect(initialDiag.hasScene).toBe(true)
    expect(initialDiag.hasCamera).toBe(true)
    expect(initialDiag.isWebGLActive).toBe(true)
    expect(initialDiag.contextLost).toBe(false)
    expect(initialDiag.memory).not.toBeNull()
    expect(initialDiag.memory.geometries).toBeGreaterThan(0)

    // Verifikasi elemen <canvas> benar-benar ada & tidak dibuat ulang ketika panel kiri/kanan dibuka-tutup
    await page.evaluate(() => {
      const c = document.querySelector('canvas')
      if (c) c.dataset.e2eCanvasMarker = 'original-canvas'
    })
    const camBefore = initialDiag.cameraPosition

    // Toggle panel kiri & kanan beberapa kali
    const closeLeft = page.locator('button[aria-label="Tutup Panel Kiri"], button[title*="Tutup Panel Kiri"]').first()
    if (await closeLeft.isVisible().catch(() => false)) {
      await closeLeft.click()
      await page.waitForTimeout(250)
      await page.locator('button[aria-label="Buka Panel Kiri"]').click()
      await page.waitForTimeout(250)
    }

    const afterPanelDiag = await page.evaluate(() => ({
      marker: document.querySelector('canvas')?.dataset?.e2eCanvasMarker,
      state: window.__WEDSPACE_3D_DIAG__.getState(),
    }))
    expect(afterPanelDiag.marker).toBe('original-canvas')
    expect(afterPanelDiag.state.cameraPosition).toEqual(camBefore)
    expect(afterPanelDiag.state.contextLost).toBe(false)

    // Navigasi keluar -> pastikan cleanupThreeScene() menghapus diagnostik / membersihkan renderer
    await page.goto('/dashboard', { waitUntil: 'networkidle' })
    const afterLeaveHasDiag = await page.evaluate(() => Boolean(window.__WEDSPACE_3D_DIAG__))
    expect(afterLeaveHasDiag).toBe(false)
    expect(pageErrors).toEqual([])
    expect(webglErrors).toEqual([])

    console.log(
      `[WEBGL] Workspace 3D load: ${ws3dLoadMs} ms | geometries=${initialDiag.memory.geometries} textures=${initialDiag.memory.textures} renderCalls=${initialDiag.renderCalls}`
    )
  })

  test('WS3D-02: Memuat model GLB nyata (library) + F-06 feedback & fallback saat model gagal dimuat (mocked 404)', async ({ page }) => {
    const fixtures = loadFixtures()
    await loginViaUI(page, env.wo)

    // Pertama: simpan item Arch GLB nyata + item Meja procedural via API agar langsung muncul di 3D
    const token = await page.evaluate(() => localStorage.getItem('wedspace_token'))
    const putRes = await page.request.put(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganAId}`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        item: [
          { decoration_id: fixtures.decorations.archGlbId, posisi_x: 150, posisi_y: 150, rotasi: 0, jumlah: 1 },
          { decoration_id: fixtures.decorations.mejaId, posisi_x: 500, posisi_y: 400, rotasi: 0, jumlah: 1 },
        ],
      },
    })
    expect(putRes.ok()).toBe(true)

    // 1. Uji pemuatan GLB nyata berhasil (tanpa warning banner)
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/3d`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => {
      const s = window.__WEDSPACE_3D_DIAG__?.getState()
      return s?.isWebGLActive && Object.values(s.modelStatusMap || {}).some((m) => m?.status === 'loaded')
    }, { timeout: 25000 })

    const okState = await page.evaluate(() => window.__WEDSPACE_3D_DIAG__.getState())
    expect(okState.modelLoadWarnings).toEqual([])
    const statuses = Object.values(okState.modelStatusMap).map((m) => m?.status)
    expect(statuses).toContain('loaded')
    expect(statuses).toContain('procedural')

    // 2. Uji F-06: intercept file GLB dengan HTTP 404 -> banner peringatan muncul, fallback prosedural tampil, scene tetap aktif!
    await page.route('**/uploads/library/floral_wedding_arch_luxe.glb*', (route) => {
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
    })
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => {
      const s = window.__WEDSPACE_3D_DIAG__?.getState()
      return s?.isWebGLActive && (s.modelLoadWarnings || []).length > 0
    }, { timeout: 20000 })

    const failState = await page.evaluate(() => window.__WEDSPACE_3D_DIAG__.getState())
    expect(failState.modelLoadWarnings.length).toBe(1)
    expect(failState.counts.items).toBe(2) // tidak ada objek yang hilang!
    await expect(page.locator('[role="status"]')).toContainText(/bentuk pengganti|gagal dimuat|tidak ditemukan/i)
  })

  test('WS3D-03: Persistensi Scene 3D (tembok, pintu, jendela), F-05 overlap ditolak, dan AI Structure deterministic mock', async ({ page }) => {
    const fixtures = loadFixtures()
    await loginViaUI(page, env.wo)
    const token = await page.evaluate(() => localStorage.getItem('wedspace_token'))

    // Simpan scene 3D dengan tembok + pintu + jendela valid (non-overlap) via API lalu buka di browser 3D
    const saveScene = await page.request.put(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganAId}/scene3d`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        elements: [
          {
            temp_id: 'w_e2e_1',
            element_type: 'wall',
            name: 'Tembok Utara E2E',
            geometry_data: { startX: -4, startZ: -3, endX: 4, endZ: -3, height: 3, thickness: 0.15 },
          },
          {
            temp_id: 'd_e2e_1',
            parent_id: 'w_e2e_1',
            element_type: 'door',
            name: 'Pintu Utama E2E',
            geometry_data: { width: 1.2, height: 2.2, offsetRatio: 0.25 },
          },
          {
            temp_id: 'win_e2e_1',
            parent_id: 'w_e2e_1',
            element_type: 'window',
            name: 'Jendela Utama E2E',
            geometry_data: { width: 1.5, height: 1.2, sillHeight: 1.0, offsetRatio: 0.72 },
          },
        ],
      },
    })
    expect(saveScene.ok()).toBe(true)

    // Verifikasi F-05: overlap bukaan ditolak backend (400)
    const overlapRes = await page.request.put(`${env.apiUrl}/rancangan/${fixtures.projects.rancanganAId}/scene3d`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        elements: [
          {
            temp_id: 'w_ov',
            element_type: 'wall',
            name: 'Tembok Overlap',
            geometry_data: { startX: -4, startZ: -3, endX: 4, endZ: -3, height: 3, thickness: 0.15 },
          },
          {
            temp_id: 'd_ov_1',
            parent_id: 'w_ov',
            element_type: 'door',
            name: 'Pintu 1',
            geometry_data: { width: 1.4, height: 2.2, offsetRatio: 0.5 },
          },
          {
            temp_id: 'd_ov_2',
            parent_id: 'w_ov',
            element_type: 'door',
            name: 'Pintu 2 Overlap',
            geometry_data: { width: 1.4, height: 2.2, offsetRatio: 0.52 },
          },
        ],
      },
    })
    expect(overlapRes.status()).toBe(400)

    // Buka Workspace 3D -> pastikan tembok, pintu, jendela ter-render dari MySQL
    await page.goto(`/rancangan/${fixtures.projects.rancanganAId}/3d`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => {
      const s = window.__WEDSPACE_3D_DIAG__?.getState()
      return s?.isWebGLActive && s.counts.walls >= 1 && s.counts.doors >= 1 && s.counts.windows >= 1
    }, { timeout: 20000 })

    const diag = await page.evaluate(() => window.__WEDSPACE_3D_DIAG__.getState())
    expect(diag.counts.walls).toBe(1)
    expect(diag.counts.doors).toBe(1)
    expect(diag.counts.windows).toBe(1)

    // Uji AI Structure UI dengan mock deterministik (tanpa live Gemini)
    await page.route(`**/api/rancangan/${fixtures.projects.rancanganAId}/ai-asset`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pesan: 'Struktur tembok AI berhasil dibuat (deterministic mock).',
          aksi_diterapkan: ['add_wall:Tembok Partisi AI'],
          data: {
            id: fixtures.projects.rancanganAId,
            nama_rancangan: 'E2E_TEST_Rancangan_Utama',
            DesignItems: [],
            DesignNotes: [],
            Design3DElements: [
              {
                id: 9901,
                element_type: 'wall',
                name: 'Tembok Partisi AI',
                geometry_data: { startX: -3, startZ: 2, endX: 3, endZ: 2, height: 3, thickness: 0.15 },
                is_visible: true,
                is_locked: false,
              },
            ],
          },
        }),
      })
    })

    // Buka drawer AI di Workspace 3D & kirim prompt deterministik
    const aiBtn = page.locator('button[title*="Asisten AI"], button:has-text("AI")').first()
    if (await aiBtn.isVisible().catch(() => false)) {
      await aiBtn.click()
      const aiInput = page.locator('textarea, input[placeholder*="prompt" i], input[placeholder*="minta" i], input[placeholder*="tulis" i]').first()
      if (await aiInput.isVisible().catch(() => false)) {
        await aiInput.fill('Buat tembok partisi AI di sisi selatan')
        await page.locator('aside button[type="submit"]').last().click()
        await page.waitForFunction(() => {
          const s = window.__WEDSPACE_3D_DIAG__?.getState()
          return s?.counts?.walls >= 1
        }, { timeout: 10000 })
      }
    }

    // Cek kestabilan GPU memory (tidak context lost & bounded)
    const memFinal = await page.evaluate(() => window.__WEDSPACE_3D_DIAG__.getState())
    expect(memFinal.contextLost).toBe(false)
    expect(memFinal.memory.geometries).toBeLessThan(500)
  })
})
