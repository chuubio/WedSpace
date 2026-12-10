/**
 * Utilitas murni (tanpa dependensi DOM/Vite) untuk menghitung kamera ortografis
 * tampak atas (+Y -> center) dan mendeteksi aset lantai datar (karpet/runner)
 * agar kanvas denah Workspace 2D menampilkan permukaan top-down yang akurat.
 */

export function computeTopDownCameraSpec(size, center, { maxPixels = 384, minPixels = 48, pad = 1.02 } = {}) {
  const worldW = Math.max(Number(size?.x) || 0, 0.05)
  const worldH = Math.max(Number(size?.y) || 0, 0.02)
  const worldD = Math.max(Number(size?.z) || 0, 0.05)

  const aspect = worldW / worldD
  let canvasW = maxPixels
  let canvasH = maxPixels
  if (aspect >= 1) {
    canvasW = maxPixels
    canvasH = Math.max(minPixels, Math.round(maxPixels / aspect))
  } else {
    canvasH = maxPixels
    canvasW = Math.max(minPixels, Math.round(maxPixels * aspect))
  }

  const halfW = (worldW * pad) / 2
  const halfD = (worldD * pad) / 2
  const camY = (Number(center?.y) || 0) + Math.max(worldH, 1) * 2 + 2
  const near = 0.05
  const far = Math.max(worldH * 6 + 20, 50)

  return {
    canvasW,
    canvasH,
    left: -halfW,
    right: halfW,
    top: halfD,
    bottom: -halfD,
    near,
    far,
    position: { x: Number(center?.x) || 0, y: camY, z: Number(center?.z) || 0 },
    up: { x: 0, y: 0, z: -1 },
    lookAt: { x: Number(center?.x) || 0, y: Number(center?.y) || 0, z: Number(center?.z) || 0 },
  }
}

export function isFlatFloorDecoration(dekorasi) {
  if (!dekorasi) return false
  const kat = String(dekorasi.kategori || '').toLowerCase()
  const nama = String(dekorasi.nama_dekorasi || '').toLowerCase()
  if (
    kat.includes('karpet') ||
    kat.includes('carpet') ||
    kat.includes('aisle') ||
    nama.includes('karpet') ||
    nama.includes('carpet') ||
    nama.includes('runner')
  ) {
    return true
  }
  const p = Math.max(1, Number(dekorasi.panjang || 100))
  const l = Math.max(1, Number(dekorasi.lebar || 100))
  const t = Math.max(0, Number(dekorasi.tinggi || 0))
  return t > 0 && (t <= 15 || t < Math.min(p, l) * 0.12)
}
