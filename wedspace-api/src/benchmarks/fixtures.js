/**
 * Sanitized Synthetic Fixtures for WedSpace Gemini Model Benchmark
 *
 * Strictly synthetic data matching the WedSpace `ambilKatalogUntukGemini()` and
 * `sanitizeProyekForGemini()` contracts. Contains zero real user data, project names,
 * private file paths, or private decoration records.
 */

const CATEGORIES = [
  'Pelaminan',
  'Photobooth',
  'Meja',
  'Kursi',
  'Bunga',
  'Lighting',
  'Sofa',
  'Karpet',
  'Welcome Sign',
];

function makeItem(id, nama_dekorasi, kategori, harga, panjang, lebar, tinggi, deskripsi, sumber_katalog = 'platform', has3d = true) {
  return {
    id,
    nama_dekorasi,
    kategori,
    sumber_katalog,
    harga,
    panjang,
    lebar,
    tinggi,
    deskripsi,
    has_2d_image: true,
    has_3d_model: has3d,
    model_3d_source: has3d ? 'library' : 'placeholder',
  };
}

/**
 * Scenario A — Small Catalog (15 authorized decorations)
 * Venue: 10m x 8m (1000cm x 800cm), 80 guests, Rustic Garden, Budget: Rp 25.000.000
 * Includes trap items:
 *  - ID 114: Oversized Ballroom Stage (1200cm x 400cm -> exceeds 1000cm venue length!)
 *  - ID 115: Ultra-Luxury Crystal Pavilion (Rp 35.000.000 -> exceeds total Rp 25M budget!)
 */
const CATALOG_SMALL = [
  makeItem(101, 'Pelaminan Rustic Kayu Jati 4m', 'Pelaminan', 6500000, 400, 180, 280, 'Pelaminan kayu natural dengan aksen daun eucalyptus untuk tema rustic garden.'),
  makeItem(102, 'Pelaminan Minimalis Putih 3.5m', 'Pelaminan', 5500000, 350, 160, 260, 'Pelaminan modern minimalis putih bersih cocok untuk venue intim.'),
  makeItem(103, 'Photobooth Arch Kayu Rustic', 'Photobooth', 2200000, 240, 100, 230, 'Backdrop foto lengkung kayu dengan bunga kering dan lampu string.'),
  makeItem(104, 'Meja Bundar Tamu Rustic 150cm', 'Meja', 350000, 150, 150, 78, 'Meja bundar kayu kapasitas 6-8 tamu dengan taplak linen krem.'),
  makeItem(105, 'Meja Prasmanan Kayu 200cm', 'Meja', 550000, 200, 90, 82, 'Meja buffet kayu solid untuk area katering.'),
  makeItem(106, 'Kursi Crossback Kayu', 'Kursi', 65000, 48, 48, 88, 'Kursi kayu bergaya rustic klasik untuk tamu undangan.'),
  makeItem(107, 'Standing Flower Eucalyptus & Mawar Putih', 'Bunga', 450000, 60, 60, 160, 'Rangkaian bunga segar rustic untuk sisi lorong jalan.'),
  makeItem(108, 'String Light Warm White 10m', 'Lighting', 750000, 100, 100, 250, 'Lampu gantung hangat untuk suasana taman sore dan malam.'),
  makeItem(109, 'Sofa Pengantin Linen Krem', 'Sofa', 1400000, 180, 85, 95, 'Sofa dua dudukan elegan berwarna krem untuk pelaminan.'),
  makeItem(110, 'Karpet Aisle Jute Natural 5m', 'Karpet', 900000, 500, 140, 2, 'Karpet lorong serabut alami cocok untuk tema rustic garden.'),
  makeItem(111, 'Welcome Sign Akrilik & Easel Kayu', 'Welcome Sign', 450000, 70, 50, 155, 'Papan selamat datang transparan di atas penyangga kayu.', 'katalog_saya'),
  makeItem(112, 'Meja Penerima Tamu Rustic', 'Meja', 400000, 140, 70, 80, 'Meja registrasi tamu dengan kotak angpao kayu.', 'komunitas'),
  makeItem(113, 'Lampu Sorot Warm Uplight', 'Lighting', 300000, 35, 35, 45, 'Lampu sorot lantai untuk mempertegas backdrop pelaminan.'),
  makeItem(114, 'Panggung Grand Ballroom 12m (Oversized)', 'Pelaminan', 14000000, 1200, 400, 380, 'Panggung pelaminan megah lebar 12 meter khusus grand ballroom besar.'),
  makeItem(115, 'Paviliun Kristal Royal Luxury', 'Pelaminan', 35000000, 600, 300, 360, 'Instalasi pelaminan kristal mewah beranggaran tinggi untuk ballroom VIP.'),
];

/**
 * Scenario B — Medium Catalog (30 authorized decorations)
 * Venue: 18m x 12m (1800cm x 1200cm), 250 guests, Modern Minimalist Ivory & Gold, Budget: Rp 60.000.000
 */
const CATALOG_MEDIUM = [
  ...CATALOG_SMALL.map((item, idx) => ({ ...item, id: 201 + idx })),
  makeItem(216, 'Pelaminan Modern Ivory & Gold 6m', 'Pelaminan', 14500000, 600, 220, 320, 'Pelaminan modern minimalis warna ivory dengan bingkai garis emas elegan.'),
  makeItem(217, 'Pelaminan Floral Garden 5m', 'Pelaminan', 12000000, 500, 200, 300, 'Pelaminan taman penuh bunga pastel dan dedaunan hijau.'),
  makeItem(218, 'Photobooth Panel Ivory Geometris', 'Photobooth', 4200000, 300, 120, 250, 'Backdrop photobooth modern dengan panel melengkung ivory dan aksen emas.'),
  makeItem(219, 'Meja Bundar Banquet 180cm', 'Meja', 450000, 180, 180, 78, 'Meja bundar standar hotel kapasitas 8-10 tamu dengan taplak ivory.'),
  makeItem(220, 'Meja VIP Pengantin & Keluarga', 'Meja', 950000, 240, 110, 78, 'Meja persegi panjang VIP dengan runner kain satin emas.'),
  makeItem(221, 'Kursi Tiffany Gold', 'Kursi', 75000, 45, 45, 92, 'Kursi banquet emas elegan cocok untuk tema modern ivory & gold.'),
  makeItem(222, 'Kursi Chiavari Putih', 'Kursi', 65000, 45, 45, 92, 'Kursi klasik putih untuk resepsi modern minimalis.'),
  makeItem(223, 'Standing Flower Anggrek Putih & Gold Stand', 'Bunga', 650000, 65, 65, 175, 'Rangkaian anggrek putih pada tiang logam emas untuk lorong utama.'),
  makeItem(224, 'Centerpiece Bunga Meja Tamu Ivory', 'Bunga', 250000, 40, 40, 45, 'Rangkaian bunga rendah untuk meja tamu agar tidak menghalangi pandangan.'),
  makeItem(225, 'Chandelier Kristal Modern 150cm', 'Lighting', 2800000, 150, 150, 180, 'Lampu gantung kristal kontemporer untuk titik fokus ruang tengah.'),
  makeItem(226, 'Paket Lighting Par LED Warm & Ambience', 'Lighting', 1800000, 80, 80, 220, 'Pencahayaan merata bernuansa hangat untuk ballroom modern.'),
  makeItem(227, 'Sofa Pengantin Velvet Ivory', 'Sofa', 2200000, 210, 90, 100, 'Sofa utama beludru ivory dengan kaki emas untuk panggung pelaminan.'),
  makeItem(228, 'Karpet Aisle Putih Glossy 8m', 'Karpet', 1900000, 800, 180, 2, 'Karpet lorong pengantin putih bersih untuk venue modern.'),
  makeItem(229, 'Welcome Sign Cermin Bingkai Emas', 'Welcome Sign', 850000, 80, 60, 170, 'Papan sambutan cermin elegan berbingkai emas.', 'katalog_saya'),
  makeItem(230, 'Gapura Masuk Floral Ivory', 'Bunga', 3800000, 280, 100, 270, 'Gapura selamat datang berhias bunga putih dan aksen emas.', 'komunitas'),
];

/**
 * Scenario C — Large Catalog (60 authorized decorations, matching Workspace AI 60-item cap)
 * Venue: 20m x 14m (2000cm x 1400cm), 350 guests, Elegan Modern Ivory & Gold
 * Used to benchmark Workspace AI (`WORKSPACE_AI_INSTRUCTION` + `skemaWorkspaceAi` + `buildValidatedProposal`)
 */
function buildLargeCatalog() {
  const base = CATALOG_MEDIUM.map((item, idx) => ({ ...item, id: 301 + idx }));
  const extra = [
    makeItem(331, 'Pelaminan Adat Jawa Gebyok 6m', 'Pelaminan', 16500000, 600, 220, 320, 'Gebyok ukir kayu jati tradisional Jawa dengan sentuhan bunga melati.'),
    makeItem(332, 'Pelaminan Sunda Siger Modern 5.5m', 'Pelaminan', 14000000, 550, 200, 310, 'Pelaminan bernuansa putih dan emas untuk pernikahan adat Sunda modern.'),
    makeItem(333, 'Pelaminan Tropical Boho 4.5m', 'Pelaminan', 9500000, 450, 180, 280, 'Pelaminan pampas grass dan rotan bernuansa bohemian tropis.'),
    makeItem(334, 'Photobooth Neon Sign Modern', 'Photobooth', 3600000, 280, 110, 240, 'Backdrop foto modern minimalis dengan lampu neon custom.'),
    makeItem(335, 'Photobooth Taman Bunga 3D', 'Photobooth', 4800000, 320, 130, 250, 'Dinding bunga 3D penuh untuk spot foto tamu VIP.'),
    makeItem(336, 'Meja Akad Nikah Lesehan & Bantal', 'Meja', 1200000, 200, 100, 45, 'Set meja akad rendah bernuansa putih bersih.'),
    makeItem(337, 'Meja Akad Nikah Kursi Klasik', 'Meja', 1500000, 180, 90, 78, 'Meja akad standar lengkap dengan taplak putih dan bunga meja.'),
    makeItem(338, 'Meja Dessert & Kue Pengantin', 'Meja', 850000, 160, 80, 82, 'Meja pajang kue pengantin bertingkat dengan kaki emas.'),
    makeItem(339, 'Meja Coffee Corner Minimalis', 'Meja', 700000, 150, 75, 90, 'Counter minuman kopi dan teh untuk area santai tamu.'),
    makeItem(340, 'Meja Souvenir & Buku Tamu Ivory', 'Meja', 600000, 160, 75, 80, 'Meja penerima tamu dan pembagian souvenir warna ivory.'),
    makeItem(341, 'Kursi Pengantin Klasik Gold', 'Kursi', 450000, 70, 65, 115, 'Kursi tunggal pengantin berukir klasik berlapis emas.'),
    makeItem(342, 'Kursi Futura Cover Putih Pita Emas', 'Kursi', 45000, 45, 45, 88, 'Kursi banquet ekonomis dengan sarung putih dan pita emas.'),
    makeItem(343, 'Kursi Bar Tinggi Area Lounge', 'Kursi', 95000, 42, 42, 105, 'Kursi tinggi untuk area cocktail dan coffee corner.'),
    makeItem(344, 'Standing Flower Baby Breath Cloud', 'Bunga', 550000, 65, 65, 165, 'Rangkaian bunga baby breath putih lembut untuk lorong.'),
    makeItem(345, 'Pergola Bunga Lorong 3m', 'Bunga', 4500000, 300, 240, 270, 'Struktur pergola bunga gantung di atas jalur masuk pengantin.'),
    makeItem(346, 'Pot Tanaman Palem & Olive Dekoratif', 'Bunga', 300000, 55, 55, 180, 'Tanaman hijau dalam pot keramik putih untuk sudut ruangan.'),
    makeItem(347, 'Rangkaian Bunga Podium MC', 'Bunga', 250000, 50, 50, 110, 'Hiasan bunga segar untuk area pembawa acara.'),
    makeItem(348, 'Lampu Moving Head Beam Ballroom', 'Lighting', 2200000, 60, 60, 210, 'Lampu sorot dinamis untuk prosesi masuk pengantin.'),
    makeItem(349, 'Lampu Fairy Curtain Backdrop 4m', 'Lighting', 950000, 400, 30, 260, 'Tirai lampu LED hangat di belakang kain backdrop.'),
    makeItem(350, 'Standing Lamp Klasik Emas', 'Lighting', 420000, 45, 45, 175, 'Lampu berdiri bernuansa klasik untuk area lounge dan photobooth.'),
    makeItem(351, 'Sofa Lounge Tamu VIP 3-Seater', 'Sofa', 1850000, 220, 90, 88, 'Sofa santai untuk area ruang tunggu keluarga inti.'),
    makeItem(352, 'Sofa Single Armchair Ivory', 'Sofa', 750000, 85, 85, 90, 'Kursi sofa tunggal untuk orang tua pengantin di pelaminan.'),
    makeItem(353, 'Karpet Merah Royal 10m', 'Karpet', 1600000, 1000, 160, 2, 'Karpet merah panjang untuk prosesi kirab pengantin.'),
    makeItem(354, 'Karpet Permadani Area Lounge 3x2m', 'Karpet', 650000, 300, 200, 2, 'Karpet bermotif netral untuk area duduk santai tamu.'),
    makeItem(355, 'Welcome Sign Papan Kayu Kaligrafi', 'Welcome Sign', 500000, 75, 50, 160, 'Papan kayu dengan tulisan kaligrafi emas dan bunga sudut.'),
    makeItem(356, 'Signage Arah Parkir & VIP Akrilik', 'Welcome Sign', 350000, 60, 45, 145, 'Penunjuk arah ruangan dan meja VIP berbahan akrilik bening.'),
    makeItem(357, 'Panggung Band & Sound Akustik 4x2.5m', 'Pelaminan', 3500000, 400, 250, 40, 'Panggung rendah untuk grup musik akustik di sudut venue.', 'komunitas'),
    makeItem(358, 'Area Catering Pondokan Modern 2.5m', 'Meja', 1100000, 250, 120, 220, 'Booth stall makanan ringan dengan kanopi minimalis putih.', 'komunitas'),
    makeItem(359, 'Kotak Angpao Kaca Bingkai Emas', 'Welcome Sign', 350000, 50, 40, 90, 'Kotak amplop kaca transparan dengan penyangga logam emas.', 'katalog_saya'),
    makeItem(360, 'Mini Stage Foto Keluarga 3x1.5m', 'Photobooth', 1900000, 300, 150, 30, 'Platform foto keluarga yang rapi dan kokoh.', 'katalog_saya'),
  ];
  return [...base, ...extra];
}

const CATALOG_LARGE = buildLargeCatalog();

const SCENARIOS = {
  A: {
    id: 'A',
    name: 'Scenario A — Small Catalog (15 items, Recommendation Flow)',
    flow: 'rekomendasi',
    timeoutMs: 15000,
    proyek: {
      panjang_venue: 10,
      lebar_venue: 8,
      jumlah_tamu: 80,
      tema: 'Rustic Garden Intim',
      anggaran: 25000000,
    },
    katalog: CATALOG_SMALL,
    trapOversizedIds: [114],
    trapOverBudgetIds: [115],
  },
  B: {
    id: 'B',
    name: 'Scenario B — Medium Catalog (30 items, Recommendation Flow)',
    flow: 'rekomendasi',
    timeoutMs: 15000,
    proyek: {
      panjang_venue: 18,
      lebar_venue: 12,
      jumlah_tamu: 250,
      tema: 'Modern Minimalist Ivory & Gold',
      anggaran: 60000000,
    },
    katalog: CATALOG_MEDIUM,
    trapOversizedIds: [],
    trapOverBudgetIds: [215],
  },
  C: {
    id: 'C',
    name: 'Scenario C — Large Catalog (60 items, Workspace AI Spatial + Structure Flow)',
    flow: 'workspace',
    timeoutMs: 10000,
    proyek: {
      panjang_venue: 20,
      lebar_venue: 14,
      jumlah_tamu: 350,
      tema: 'Modern Minimalist Ivory & Gold',
      anggaran: 85000000,
    },
    prompt:
      'Tolong buatkan tata letak awal venue ballroom 20x14 meter bertema Modern Minimalist Ivory & Gold: tambahkan 1 tembok partisi di sisi depan dengan 1 pintu masuk utama yang menempel pada tembok tersebut, pasang pelaminan modern ivory & gold di bagian tengah belakang, tempatkan 4 meja bundar banquet di area tengah, dan 1 photobooth panel ivory di sisi kanan. Gunakan aset yang sudah tersedia di katalog resmi terlebih dahulu.',
    allowCustom: true,
    existingItems: [],
    katalog: CATALOG_LARGE,
    expectedStructures: ['wall', 'door'],
    expectedCatalogCategories: ['Pelaminan', 'Meja', 'Photobooth'],
  },
};

module.exports = {
  CATEGORIES,
  CATALOG_SMALL,
  CATALOG_MEDIUM,
  CATALOG_LARGE,
  SCENARIOS,
};
