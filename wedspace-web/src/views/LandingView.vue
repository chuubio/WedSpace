<script setup>
import HeroSection from '../components/HeroSection.vue'

const pilar = [
  'Workspace 2D',
  'Workspace 3D',
  'Katalog Dekorasi',
  'Estimasi Biaya',
  'Rekomendasi AI',
]

const fiturPendukung = [
  {
    kategori: 'Aset & Kurasi',
    judul: 'Katalog Dekorasi',
    isi: 'Kelola aset dekorasi pribadi di Katalog Saya dan eksplorasi aset dekorasi publik di Katalog Komunitas untuk langsung digunakan pada rancangan.',
  },
  {
    kategori: 'Anggaran Proyek',
    judul: 'Estimasi Biaya',
    isi: 'Dapatkan perkiraan biaya dekorasi secara otomatis berdasarkan item dan harga yang tersimpan di rancangan, lengkap dengan pembandingan terhadap anggaran proyek.',
  },
  {
    kategori: 'Asisten Rancangan',
    judul: 'Rekomendasi AI',
    isi: 'Temukan rekomendasi dekorasi yang selaras dengan kebutuhan proyek serta gunakan asisten AI langsung di dalam workspace saat menyusun ruangan.',
  },
]

const tahapan = [
  {
    nomor: '01',
    judul: 'Buat Proyek Venue',
    isi: 'Buat proyek pernikahan baru dan tentukan informasi dasar, ukuran venue, serta target anggaran.',
  },
  {
    nomor: '02',
    judul: 'Rancang Venue',
    isi: 'Susun tata letak pada Workspace 2D atau bangun elemen ruang seperti tembok, pintu, dan jendela di Workspace 3D.',
  },
  {
    nomor: '03',
    judul: 'Visualisasikan & Atur Dekorasi',
    isi: 'Tambahkan aset dari katalog, atur komposisi dekorasi, dan tinjau hasil rancangan ruang secara menyeluruh.',
  },
  {
    nomor: '04',
    judul: 'Lihat Estimasi Biaya',
    isi: 'Peroleh rincian estimasi biaya berdasarkan item dan harga yang tercatat dalam rancangan Anda.',
  },
]
</script>

<template>
  <!-- 1. HERO SECTION -->
  <HeroSection />

  <!-- =========================================================================
       2. PENGENALAN WEDSPACE (#tentang) — Fluted Glass & Crimson Roses Backdrop
       ========================================================================= -->
  <section id="tentang" class="relative overflow-hidden border-t border-ivory/10 bg-burgundy-deep text-ivory">
    <!-- Full-Bleed Roses & Glass Grid Background (halaman tentang wedspace.png) -->
    <img
      src="/images/sections/about-roses-glass.png"
      alt=""
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
      loading="lazy"
    />
    <!-- Balanced dark burgundy scrim for effortless text readability -->
    <div
      class="pointer-events-none absolute inset-0 bg-gradient-to-r from-burgundy-deep/70 via-burgundy-deep/55 to-burgundy-deep/75"
      aria-hidden="true"
    ></div>

    <div class="relative z-10 mx-auto max-w-6xl px-6 py-16 md:px-10 lg:py-20">
      <div class="grid items-start gap-10 lg:grid-cols-12 lg:gap-14">
        <!-- Left Title Block (aligns over the fluted glass half) -->
        <div class="lg:col-span-5">
          <p class="mr-rule-label text-ivory/80">Tentang WedSpace</p>
          <h2 class="font-heading mt-4 text-3xl font-black leading-[1.08] tracking-[-0.03em] text-ivory sm:text-4xl">
            Perancangan Venue yang Terstruktur dan Visual
          </h2>
          <div class="mt-7">
            <RouterLink to="/#fitur" class="mr-btn-outline-ivory">
              Pelajari Fitur
            </RouterLink>
          </div>
        </div>

        <!-- Right Editorial Statement & Description (aligns over the velvet roses half) -->
        <div class="lg:col-span-6 lg:col-start-7 lg:pt-8">
          <p class="font-heading text-lg font-medium italic leading-snug text-ivory sm:text-xl">
            &ldquo;Setiap perayaan yang berkesan dimulai dari rancangan ruang yang terukur sebelum hari acara tiba.&rdquo;
          </p>
          <p class="mt-4 text-sm font-normal leading-[1.75] text-ivory/85 sm:text-[0.95rem]">
            WedSpace adalah workspace digital bagi Wedding Organizer untuk menyatukan seluruh proses perancangan venue pernikahan. Mulai dari penyusunan denah 2D, visualisasi ruang 3D, pengelolaan katalog dekorasi, hingga perhitungan estimasi biaya—semuanya terhubung dalam satu alur kerja yang rapi.
          </p>
        </div>
      </div>
    </div>
  </section>

  <!-- Subtle Editorial Ribbon Divider -->
  <div class="border-y border-ivory/12 bg-burgundy-deep py-3 text-ivory/75">
    <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-8 gap-y-1.5 px-6 md:justify-between md:px-10">
      <span
        v-for="item in pilar"
        :key="item"
        class="text-xs font-medium uppercase tracking-[0.14em]"
      >
        {{ item }}
      </span>
    </div>
  </div>

  <!-- =========================================================================
       3. FITUR UTAMA (#fitur) — Editorial Asymmetric Showcase on Warm Ivory
       ========================================================================= -->
  <section id="fitur" class="bg-ivory text-ink">
    <div class="mx-auto max-w-6xl px-6 py-16 md:px-10 lg:py-20">
      <!-- Section Heading -->
      <div class="max-w-xl">
        <p class="mr-rule-label text-muted">Fitur Utama</p>
        <h2 class="font-heading mt-4 text-3xl font-black leading-[1.08] tracking-[-0.03em] text-burgundy sm:text-4xl">
          Dirancang untuk Alur Kerja Wedding Organizer
        </h2>
      </div>

      <!-- Feature 1: Workspace 2D (Photo Left, Editorial Copy Right) -->
      <div class="mt-12 grid items-center gap-8 border-t border-burgundy/15 pt-10 lg:grid-cols-12 lg:gap-12">
        <div class="lg:col-span-6">
          <div class="overflow-hidden bg-champagne">
            <img
              src="/images/venues/venue-botanical-hall.png"
              alt="Penataan meja bundar tamu, kursi Chiavari, tirai gading, dan pencahayaan hangat pada aula resepsi pernikahan"
              class="aspect-[4/3] w-full object-cover object-[center_62%] transition-transform duration-700 hover:scale-[1.02]"
              loading="lazy"
            />
          </div>
        </div>
        <div class="lg:col-span-5 lg:col-start-8">
          <p class="text-[0.7rem] font-medium uppercase tracking-[0.2em] text-muted">
            Tata Letak &amp; Denah
          </p>
          <h3 class="font-heading mt-2.5 text-2xl font-bold leading-tight text-burgundy sm:text-3xl">
            Workspace 2D
          </h3>
          <p class="mt-3 text-sm font-normal leading-[1.75] text-muted sm:text-[0.95rem]">
            Susun tata letak venue secara presisi di atas kanvas 2D. Atur ukuran ruangan, letakkan dan rotasi item dekorasi, kelola jumlah kebutuhan, serta manfaatkan grid, lapisan (layers), dan catatan langsung di dalam rancangan.
          </p>
        </div>
      </div>

      <!-- Feature 2: Workspace 3D (Editorial Copy Left, Photo Right) -->
      <div class="mt-14 grid items-center gap-8 border-t border-burgundy/15 pt-10 lg:grid-cols-12 lg:gap-12">
        <div class="order-2 lg:order-1 lg:col-span-5">
          <p class="text-[0.7rem] font-medium uppercase tracking-[0.2em] text-muted">
            Visualisasi Ruang
          </p>
          <h3 class="font-heading mt-2.5 text-2xl font-bold leading-tight text-burgundy sm:text-3xl">
            Workspace 3D
          </h3>
          <p class="mt-3 text-sm font-normal leading-[1.75] text-muted sm:text-[0.95rem]">
            Bangun dan visualisasikan venue dalam ruang tiga dimensi. Tambahkan elemen arsitektur seperti tembok, pintu, jendela, plafon, material lantai, serta pencahayaan, lalu tata dekorasi 3D agar klien dapat melihat gambaran ruang secara nyata.
          </p>
        </div>
        <div class="order-1 lg:order-2 lg:col-span-6 lg:col-start-7">
          <div class="overflow-hidden bg-champagne">
            <img
              src="/images/venues/venue-emerald-ballroom.png"
              alt="Visualisasi ruang ballroom pernikahan dengan tirai beludru hijau zamrud, bunga gantung, lampu kristal, dan lorong pelaminan"
              class="aspect-[4/3] w-full object-cover object-[center_48%] transition-transform duration-700 hover:scale-[1.02]"
              loading="lazy"
            />
          </div>
        </div>
      </div>

      <!-- Features 3, 4, 5: Clean Editorial 3-Column Index -->
      <div class="mt-14 grid gap-8 border-t border-burgundy/15 pt-10 md:grid-cols-3 lg:gap-10">
        <article
          v-for="item in fiturPendukung"
          :key="item.judul"
          class="flex flex-col justify-between"
        >
          <div>
            <p class="text-[0.68rem] font-medium uppercase tracking-[0.2em] text-muted">
              {{ item.kategori }}
            </p>
            <h3 class="font-heading mt-2.5 text-xl font-bold text-burgundy sm:text-2xl">
              {{ item.judul }}
            </h3>
            <p class="mt-2.5 text-sm font-normal leading-[1.7] text-muted">
              {{ item.isi }}
            </p>
          </div>
        </article>
      </div>
    </div>
  </section>

  <!-- =========================================================================
       4. CARA KERJA WEDSPACE (#cara-kerja) — 4-Step Editorial Sequence
       ========================================================================= -->
  <section id="cara-kerja" class="bg-burgundy text-ivory">
    <div class="mx-auto max-w-6xl px-6 py-16 md:px-10 lg:py-20">
      <div class="flex flex-col justify-between gap-5 md:flex-row md:items-end">
        <div class="max-w-lg">
          <p class="mr-rule-label text-rose-mist">Cara Kerja</p>
          <h2 class="font-heading mt-4 text-3xl font-black leading-[1.08] tracking-[-0.03em] text-ivory sm:text-4xl">
            Empat Tahap Merancang Venue
          </h2>
        </div>
        <p class="max-w-sm text-sm font-normal leading-relaxed text-rose-mist">
          Alur perancangan yang ringkas agar tim Wedding Organizer dapat bergerak dari konsep awal hingga estimasi biaya tanpa hambatan.
        </p>
      </div>

      <ol class="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-7">
        <li
          v-for="step in tahapan"
          :key="step.nomor"
          class="ws-cara-kerja-step -mx-3 rounded-[3px] border-t border-ivory/22 px-3 pb-4 pt-5"
        >
          <span class="ws-cara-kerja-num font-heading text-3xl font-light text-ivory/45">
            {{ step.nomor }}
          </span>
          <h3 class="font-heading mt-3 text-lg font-bold leading-snug text-ivory sm:text-xl">
            {{ step.judul }}
          </h3>
          <p class="mt-2.5 text-sm font-normal leading-[1.7] text-rose-mist">
            {{ step.isi }}
          </p>
        </li>
      </ol>
    </div>
  </section>

  <!-- =========================================================================
       5. VISUAL SHOWCASE — Maison Rouge Asymmetric 3-Panel Editorial Triptych
       ========================================================================= -->
  <section class="border-t border-ivory/10 bg-burgundy-deep text-ivory">
    <div class="mx-auto max-w-6xl px-6 py-16 md:px-10 lg:py-20">
      <div class="max-w-xl">
        <p class="mr-rule-label text-rose-mist">Inspirasi Ruang</p>
        <h2 class="font-heading mt-4 text-3xl font-black leading-[1.08] tracking-[-0.03em] text-ivory sm:text-4xl">
          Ragam Konsep Venue yang Dapat Dirancang
        </h2>
      </div>

      <!-- Asymmetric 12-Col Triptych (All from new foto inspirasi venue) -->
      <div class="mt-10 grid gap-5 lg:grid-cols-12">
        <!-- Wide Focal Frame -->
        <figure class="group lg:col-span-6">
          <div class="overflow-hidden bg-burgundy">
            <img
              src="/images/venues/venue-royal-pelaminan.png"
              alt="Pelaminan pernikahan Royal Nusantara dengan tirai plafon dramatis, ronce melati gantung, dan rangkaian bunga merah putih"
              class="aspect-[4/3] w-full object-cover object-[center_52%] transition-transform duration-700 group-hover:scale-[1.03] lg:h-[370px] lg:aspect-auto"
              loading="lazy"
            />
          </div>
          <figcaption class="mt-3 flex items-baseline justify-between gap-4 border-t border-ivory/15 pt-2.5">
            <div>
              <p class="text-[0.65rem] font-medium uppercase tracking-[0.18em] text-ivory/55">Royal Nusantara</p>
              <p class="font-heading mt-0.5 text-lg font-bold text-ivory">Pelaminan &amp; Tata Cahaya</p>
            </div>
            <span class="text-xs font-normal text-rose-mist">Drapery &amp; Floral Stage</span>
          </figcaption>
        </figure>

        <!-- Tall Frame 2 -->
        <figure class="group lg:col-span-3">
          <div class="overflow-hidden bg-burgundy">
            <img
              src="/images/venues/venue-crimson-oriental.png"
              alt="Dekorasi pernikahan tematik Crimson Oriental dengan latar tirai merah tua, bulan bercahaya, dan lampion sutra"
              class="aspect-[4/5] w-full object-cover object-center transition-transform duration-700 group-hover:scale-[1.03] lg:h-[370px] lg:aspect-auto"
              loading="lazy"
            />
          </div>
          <figcaption class="mt-3 border-t border-ivory/15 pt-2.5">
            <p class="text-[0.65rem] font-medium uppercase tracking-[0.18em] text-ivory/55">Thematic Pavilion</p>
            <p class="font-heading mt-0.5 text-lg font-bold text-ivory">Crimson Oriental</p>
          </figcaption>
        </figure>

        <!-- Tall Frame 3 -->
        <figure class="group lg:col-span-3">
          <div class="overflow-hidden bg-burgundy">
            <img
              src="/images/venues/venue-crimson-garden.png"
              alt="Resepsi pernikahan bertema burgundy di bawah kanopi pohon berlampu hangat dan rangkaian mawar merah tua"
              class="aspect-[4/5] w-full object-cover object-[center_62%] transition-transform duration-700 group-hover:scale-[1.03] lg:h-[370px] lg:aspect-auto"
              loading="lazy"
            />
          </div>
          <figcaption class="mt-3 border-t border-ivory/15 pt-2.5">
            <p class="text-[0.65rem] font-medium uppercase tracking-[0.18em] text-ivory/55">Signature Burgundy</p>
            <p class="font-heading mt-0.5 text-lg font-bold text-ivory">Crimson Garden Gala</p>
          </figcaption>
        </figure>
      </div>
    </div>
  </section>

  <!-- =========================================================================
       6. FINAL CALL TO ACTION — Full-Bleed Editorial Banner (Maison Rouge Finale)
       ========================================================================= -->
  <section class="relative overflow-hidden bg-burgundy-deep py-20 md:py-28">
    <!-- Full-Bleed Bunch of Rose Background Photograph (tanpa efek merah tambahan) -->
    <img
      src="/images/sections/cta-red-roses-bouquet.png"
      alt=""
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
      loading="lazy"
    />

    <!-- Centered Transparent Frosted Glass CTA Card (ala Maison Rouge) -->
    <div class="relative z-10 mx-auto max-w-xl px-6 text-center">
      <div class="bg-black/20 px-7 py-10 backdrop-blur-md sm:px-12 sm:py-12">
        <p class="text-[0.68rem] font-medium uppercase tracking-[0.22em] text-ivory/85">
          WedSpace Workspace
        </p>
        <h2 class="font-heading mt-3 text-3xl font-black leading-[1.1] tracking-[-0.03em] text-ivory sm:text-4xl">
          Mulai Rancang Venue Pernikahan Anda
        </h2>
        <p class="mx-auto mt-3 max-w-md text-sm font-normal leading-relaxed text-ivory/90">
          Susun layout 2D, visualisasikan ruang dalam 3D, dan siapkan estimasi biaya dekorasi dalam satu platform.
        </p>
        <div class="mt-7">
          <RouterLink to="/login" class="mr-btn-ivory">
            Mulai Merancang
          </RouterLink>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ws-cara-kerja-step {
  transition:
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 220ms ease,
    background-color 220ms ease,
    box-shadow 220ms ease;
}

.ws-cara-kerja-num {
  transition: color 220ms ease;
}

@media (hover: hover) and (pointer: fine) {
  .ws-cara-kerja-step:hover {
    transform: translateY(-3px) scale(1.01);
    border-top-color: rgba(255, 245, 225, 0.72);
    background-color: rgba(255, 245, 225, 0.05);
    box-shadow: 0 10px 24px -10px rgba(0, 0, 0, 0.38);
  }

  .ws-cara-kerja-step:hover .ws-cara-kerja-num {
    color: rgba(255, 245, 225, 0.9);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ws-cara-kerja-step,
  .ws-cara-kerja-num {
    transition: none;
  }

  @media (hover: hover) and (pointer: fine) {
    .ws-cara-kerja-step:hover {
      transform: none;
    }
  }
}
</style>
