/**
 * Utilitas perhitungan batas posisi fisik (dalam centimeter) untuk Workspace Layout 2D.
 *
 * Konvensi koordinat:
 * - Origin venue: sudut kiri atas (0, 0)
 * - X: arah horizontal venue (panjang_venue * 100 cm)
 * - Y: arah vertikal canvas (lebar_venue * 100 cm)
 * - Posisi item (posisi_x, posisi_y): sudut kiri atas kotak tak terotasi
 * - Transformasi rotasi: rotate(rotasi deg) dengan transform-origin: center center
 */

/**
 * Normalisasi sudut rotasi ke rentang integer 0..359 derajat.
 */
export function normalisasiRotasi(deg) {
  const n = Number(deg)
  if (!Number.isFinite(n)) return 0
  return ((Math.round(n) % 360) + 360) % 360
}

/**
 * Hitung dimensi Axis-Aligned Bounding Box (AABB) setelah objek diputar sebesar rotasiDeg
 * terhadap titik pusatnya.
 */
export function hitungDimensiRotasi(panjangCm, lebarCm, rotasiDeg = 0) {
  const w = Math.max(1, Number(panjangCm) || 100)
  const h = Math.max(1, Number(lebarCm) || 100)
  const theta = (normalisasiRotasi(rotasiDeg) * Math.PI) / 180

  const cos = Math.abs(Math.cos(theta))
  const sin = Math.abs(Math.sin(theta))

  const rotatedWidth = w * cos + h * sin
  const rotatedHeight = w * sin + h * cos

  return { rotatedWidth, rotatedHeight }
}

/**
 * Normalisasi faktor skala 2D/3D (scaleX / scaleZ) ke rentang aman 0.05..20.
 */
export function normalisasiSkala(val) {
  const n = Math.abs(Number(val))
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.max(0.05, Math.min(20, n))
}

/**
 * Hitung footprint efektif item di Workspace 2D yang sinkron 1:1 dengan Workspace 3D.
 *
 * Di 3D, objek diskalakan terhadap titik pusat kotak tak-terskala:
 *   center = (posisi_x + baseW/2, posisi_y + baseH/2)
 * sehingga sudut kiri-atas visual di 2D sebelum rotasi adalah:
 *   visualLeft = posisi_x + (baseW - effectiveW) / 2
 *   visualTop  = posisi_y + (baseH - effectiveH) / 2
 * Saat scaleX = 1 & scaleZ = 1, visualLeft === posisi_x dan visualTop === posisi_y.
 */
export function hitungFootprintItem(item) {
  const baseW = Math.max(1, Number(item?.Decoration?.panjang || 100))
  const baseH = Math.max(1, Number(item?.Decoration?.lebar || 100))
  const t3 = item?.transform_3d || {}
  const scaleX = normalisasiSkala(t3.scaleX ?? 1)
  const scaleZ = normalisasiSkala(t3.scaleZ ?? 1)
  const effectiveW = baseW * scaleX
  const effectiveH = baseH * scaleZ
  const posisiX = Number(item?.posisi_x || 0)
  const posisiY = Number(item?.posisi_y || 0)
  const centerX = posisiX + baseW / 2
  const centerY = posisiY + baseH / 2
  const visualLeft = centerX - effectiveW / 2
  const visualTop = centerY - effectiveH / 2

  return {
    baseW,
    baseH,
    scaleX,
    scaleZ,
    effectiveW,
    effectiveH,
    centerX,
    centerY,
    visualLeft,
    visualTop,
    mirrorX: Boolean(t3.mirrorX),
    mirrorZ: Boolean(t3.mirrorZ),
  }
}

/**
 * Hitung rentang posisi (minX..maxX, minY..maxY) dalam centimeter agar seluruh
 * bounding box item (termasuk setelah skala 2D/3D dan rotasi) tetap berada di dalam area venue.
 *
 * Jika ukuran item setelah rotasi melebihi ukuran venue pada suatu sumbu,
 * sumbu tersebut dipusatkan ke tengah venue dan flag melebihiVenue = true.
 */
export function hitungBatasPosisi(panjangCm, lebarCm, rotasiDeg, venueWidthCm, venueHeightCm, scaleOpts = null) {
  const w = Math.max(1, Number(panjangCm) || 100)
  const h = Math.max(1, Number(lebarCm) || 100)
  const vW = Math.max(1, Number(venueWidthCm) || 100)
  const vH = Math.max(1, Number(venueHeightCm) || 100)
  const sX = normalisasiSkala(scaleOpts?.scaleX ?? 1)
  const sZ = normalisasiSkala(scaleOpts?.scaleZ ?? 1)

  const { rotatedWidth, rotatedHeight } = hitungDimensiRotasi(w * sX, h * sZ, rotasiDeg)

  // Karena rotasi & skala dilakukan terhadap pusat kotak tak-terskala (x + w/2, y + h/2),
  // tepi kiri AABB adalah x - (rotatedWidth - w)/2,
  // tepi kanan AABB adalah x + w + (rotatedWidth - w)/2.
  const offsetX = (rotatedWidth - w) / 2
  const offsetY = (rotatedHeight - h) / 2
  const EPS = 1e-9

  const rawMinX = Math.ceil(offsetX - EPS) + 0
  const rawMaxX = Math.floor(vW - w - offsetX + EPS) + 0
  const rawMinY = Math.ceil(offsetY - EPS) + 0
  const rawMaxY = Math.floor(vH - h - offsetY + EPS) + 0

  const melebihiX = rotatedWidth > vW || rawMinX > rawMaxX
  const melebihiY = rotatedHeight > vH || rawMinY > rawMaxY
  const melebihiVenue = melebihiX || melebihiY

  const minX = melebihiX ? Math.round((vW - w) / 2) : rawMinX
  const maxX = melebihiX ? minX : rawMaxX
  const minY = melebihiY ? Math.round((vH - h) / 2) : rawMinY
  const maxY = melebihiY ? minY : rawMaxY

  return {
    minX,
    maxX,
    minY,
    maxY,
    rotatedWidth,
    rotatedHeight,
    melebihiX,
    melebihiY,
    melebihiVenue,
  }
}

/**
 * Clamp koordinat (x, y) dalam centimeter agar tidak menembus batas venue.
 */
export function clampPosisiItem(x, y, panjangCm, lebarCm, rotasiDeg, venueWidthCm, venueHeightCm, scaleOpts = null) {
  const bounds = hitungBatasPosisi(panjangCm, lebarCm, rotasiDeg, venueWidthCm, venueHeightCm, scaleOpts)
  const numX = Number.isFinite(Number(x)) ? Number(x) : bounds.minX
  const numY = Number.isFinite(Number(y)) ? Number(y) : bounds.minY

  const posisi_x = Math.round(Math.max(bounds.minX, Math.min(numX, bounds.maxX)))
  const posisi_y = Math.round(Math.max(bounds.minY, Math.min(numY, bounds.maxY)))

  return { posisi_x, posisi_y, bounds }
}

/**
 * Sesuaikan (re-clamp) daftar item 2D ketika dimensi venue berubah.
 *
 * Perilaku:
 * - Item yang sudah valid di dalam batas venue baru TIDAK dipindahkan.
 * - Item yang keluar batas tetapi masih dapat muat digeser seminimal mungkin ke dalam batas baru
 *   dengan mempertahankan id, rotasi, jumlah, Decoration, dan snapshot harga.
 * - Item yang secara fisik melebihi ukuran venue baru (setelah rotasi) TIDAK dihapus dan TIDAK
 *   diubah skalanya, melainkan dicatat di `oversizedItems` agar UI dapat menolak/memberi peringatan.
 */
export function reclampItemsUntukVenue(items = [], venueWidthCm, venueHeightCm) {
  const vW = Number(venueWidthCm)
  const vH = Number(venueHeightCm)
  if (!Number.isFinite(vW) || !Number.isFinite(vH) || vW <= 0 || vH <= 0) {
    return { items: [...items], clampedItems: [], oversizedItems: [], hasChanges: false }
  }

  const nextItems = []
  const clampedItems = []
  const oversizedItems = []

  for (const item of items) {
    const fp = hitungFootprintItem(item)
    const itemW = fp.baseW
    const itemH = fp.baseH
    const scaleOpts = { scaleX: fp.scaleX, scaleZ: fp.scaleZ }
    const rotasi = normalisasiRotasi(item.rotasi || 0)
    const nama = item.Decoration?.nama_dekorasi || `Dekorasi #${item.decoration_id}`
    const bounds = hitungBatasPosisi(itemW, itemH, rotasi, vW, vH, scaleOpts)

    if (bounds.melebihiVenue) {
      oversizedItems.push({
        id: item.id,
        nama,
        itemW,
        itemH,
        rotasi,
        rotatedWidth: bounds.rotatedWidth,
        rotatedHeight: bounds.rotatedHeight,
      })
      nextItems.push(item)
      continue
    }

    const curX = Number.isFinite(Number(item.posisi_x)) ? Number(item.posisi_x) : bounds.minX
    const curY = Number.isFinite(Number(item.posisi_y)) ? Number(item.posisi_y) : bounds.minY
    const sudahValid =
      curX >= bounds.minX &&
      curX <= bounds.maxX &&
      curY >= bounds.minY &&
      curY <= bounds.maxY

    if (sudahValid) {
      nextItems.push(item)
      continue
    }

    const clamped = clampPosisiItem(curX, curY, itemW, itemH, rotasi, vW, vH, scaleOpts)
    const updatedItem = {
      ...item,
      posisi_x: clamped.posisi_x,
      posisi_y: clamped.posisi_y,
    }
    nextItems.push(updatedItem)
    clampedItems.push({
      id: item.id,
      nama,
      from: { posisi_x: curX, posisi_y: curY },
      to: { posisi_x: clamped.posisi_x, posisi_y: clamped.posisi_y },
    })
  }

  return {
    items: nextItems,
    clampedItems,
    oversizedItems,
    hasChanges: clampedItems.length > 0,
  }
}

/**
 * Hitung posisi label nama dekorasi pada Workspace 2D dalam piksel relatif terhadap
 * sudut kiri-atas lantai venue agar label selalu tegak (0°) dan berada tepat di bawah
 * bounding box visual objek setelah rotasi maupun skala non-uniform.
 */
export function computeItemLabelLayout(item, pxPerCm = 1, gapPx = 6) {
  const scale = Number.isFinite(Number(pxPerCm)) && Number(pxPerCm) > 0 ? Number(pxPerCm) : 1
  const gap = Number.isFinite(Number(gapPx)) ? Number(gapPx) : 6
  const fp = hitungFootprintItem(item)
  const { rotatedHeight } = hitungDimensiRotasi(fp.effectiveW, fp.effectiveH, item?.rotasi || 0)

  return {
    leftPx: fp.centerX * scale,
    topPx: (fp.centerY + rotatedHeight / 2) * scale + gap,
    rotationDeg: 0,
  }
}
