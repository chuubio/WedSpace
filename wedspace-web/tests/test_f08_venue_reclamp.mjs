import assert from 'node:assert/strict'
import { hitungBatasPosisi, reclampItemsUntukVenue } from '../src/utils/layoutBounds.js'

const results = []
function test(name, fn) {
  try {
    fn()
    results.push({ name, pass: true })
    console.log(`[PASS] ${name}`)
  } catch (err) {
    results.push({ name, pass: false, err })
    console.error(`[FAIL] ${name} -> ${err.message}`)
  }
}

const makeItem = ({ id, nama = 'Dekor', w = 200, h = 100, x = 0, y = 0, rotasi = 0, jumlah = 1, snapshot = 500000 }) => ({
  id,
  decoration_id: id,
  posisi_x: x,
  posisi_y: y,
  rotasi,
  jumlah,
  harga_satuan_snapshot: snapshot,
  Decoration: { id, nama_dekorasi: nama, panjang: w, lebar: h, tinggi: 100, harga: snapshot },
})

test('F08-01: Memperbesar venue tidak memindahkan item yang sudah valid', () => {
  const items = [makeItem({ id: 1, x: 150, y: 200, w: 200, h: 100 })]
  const res = reclampItemsUntukVenue(items, 2000, 1500)
  assert.equal(res.hasChanges, false)
  assert.equal(res.clampedItems.length, 0)
  assert.equal(res.oversizedItems.length, 0)
  assert.equal(res.items[0].posisi_x, 150)
  assert.equal(res.items[0].posisi_y, 200)
})

test('F08-02: Memperkecil venue tanpa item keluar batas tidak memindahkan item', () => {
  const items = [makeItem({ id: 1, x: 100, y: 100, w: 200, h: 100 })]
  const res = reclampItemsUntukVenue(items, 800, 600)
  assert.equal(res.hasChanges, false)
  assert.equal(res.items[0].posisi_x, 100)
  assert.equal(res.items[0].posisi_y, 100)
})

test('F08-03: Memperkecil venue sehingga item keluar batas kanan -> geser minimal ke maxX', () => {
  const items = [makeItem({ id: 1, x: 800, y: 150, w: 200, h: 100 })]
  // Venue diperkecil ke 700 x 600 -> maxX = 500
  const res = reclampItemsUntukVenue(items, 700, 600)
  assert.equal(res.hasChanges, true)
  assert.equal(res.clampedItems.length, 1)
  assert.equal(res.oversizedItems.length, 0)
  assert.equal(res.items[0].posisi_x, 500)
  assert.equal(res.items[0].posisi_y, 150) // Y tidak berubah karena masih valid
})

test('F08-04: Memperkecil venue sehingga item keluar batas bawah -> geser minimal ke maxY', () => {
  const items = [makeItem({ id: 2, x: 120, y: 700, w: 200, h: 100 })]
  // Venue diperkecil ke 800 x 500 -> maxY = 400
  const res = reclampItemsUntukVenue(items, 800, 500)
  assert.equal(res.hasChanges, true)
  assert.equal(res.items[0].posisi_x, 120)
  assert.equal(res.items[0].posisi_y, 400)
})

test('F08-05: Objek rotasi 0, 45, dan 90 derajat di-clamp sesuai AABB rotasi', () => {
  const items = [
    makeItem({ id: 1, w: 200, h: 100, x: 900, y: 700, rotasi: 0 }),
    makeItem({ id: 2, w: 200, h: 100, x: 900, y: 700, rotasi: 45 }),
    makeItem({ id: 3, w: 200, h: 100, x: 900, y: 700, rotasi: 90 }),
  ]
  const res = reclampItemsUntukVenue(items, 600, 500)
  assert.equal(res.oversizedItems.length, 0)
  assert.equal(res.clampedItems.length, 3)

  for (const item of res.items) {
    const b = hitungBatasPosisi(200, 100, item.rotasi, 600, 500)
    assert.ok(item.posisi_x >= b.minX && item.posisi_x <= b.maxX, `X out of bounds for rot ${item.rotasi}`)
    assert.ok(item.posisi_y >= b.minY && item.posisi_y <= b.maxY, `Y out of bounds for rot ${item.rotasi}`)
  }
  // Khusus rotasi 90° untuk 200x100 di venue 600x500: rotatedWidth=100, rotatedHeight=200
  // offsetX = -50 -> maxX = 600 - 200 - (-50) = 450; offsetY = 50 -> maxY = 500 - 100 - 50 = 350
  assert.equal(res.items[2].posisi_x, 450)
  assert.equal(res.items[2].posisi_y, 350)
})

test('F08-06: Objek terlalu besar untuk venue baru ditandai oversized, tidak dihapus & tidak diubah skalanya', () => {
  const items = [
    makeItem({ id: 10, nama: 'Pelaminan 4m', w: 400, h: 200, x: 100, y: 100, rotasi: 0, jumlah: 1, snapshot: 5000000 }),
    makeItem({ id: 11, nama: 'Kursi 1m', w: 100, h: 100, x: 250, y: 100, rotasi: 0, jumlah: 4, snapshot: 50000 }),
  ]
  // Venue baru 300cm x 300cm (3m x 3m) -> Pelaminan 4m tidak mungkin muat!
  const res = reclampItemsUntukVenue(items, 300, 300)
  assert.equal(res.items.length, 2, 'Objek tidak boleh dihapus')
  assert.equal(res.oversizedItems.length, 1)
  assert.equal(res.oversizedItems[0].id, 10)
  assert.equal(res.oversizedItems[0].nama, 'Pelaminan 4m')
  // Ukuran dekorasi & posisi objek oversized tidak diubah diam-diam
  assert.equal(res.items[0].Decoration.panjang, 400)
  assert.equal(res.items[0].Decoration.lebar, 200)
  assert.equal(res.items[0].posisi_x, 100)
  assert.equal(res.items[0].harga_satuan_snapshot, 5000000)
})

test('F08-07: Mempertahankan ID, rotasi, jumlah, harga snapshot, dan item valid tidak tergeser', () => {
  const items = [
    makeItem({ id: 21, w: 100, h: 100, x: 50, y: 50, rotasi: 30, jumlah: 3, snapshot: 125000 }),
    makeItem({ id: 22, w: 150, h: 100, x: 850, y: 650, rotasi: 90, jumlah: 2, snapshot: 750000 }),
  ]
  const res = reclampItemsUntukVenue(items, 600, 500)
  assert.equal(res.clampedItems.length, 1)
  assert.equal(res.clampedItems[0].id, 22)

  // Item 21 tetap di posisi asli
  assert.equal(res.items[0].posisi_x, 50)
  assert.equal(res.items[0].posisi_y, 50)

  // Item 22 tergeser, namun metadata utuh
  assert.equal(res.items[1].id, 22)
  assert.equal(res.items[1].rotasi, 90)
  assert.equal(res.items[1].jumlah, 2)
  assert.equal(res.items[1].harga_satuan_snapshot, 750000)
})

const failed = results.filter((r) => !r.pass)
console.log(`\nF-08 Summary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length > 0) process.exit(1)
