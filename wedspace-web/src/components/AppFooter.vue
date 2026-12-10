<script setup>
</script>

<template>
  <footer class="border-t border-ivory/12 bg-burgundy-deep text-ivory">
    <div class="mx-auto max-w-6xl px-6 py-12 md:px-10 lg:py-14">
      <div class="grid gap-10 sm:grid-cols-2 lg:grid-cols-12">
        <!-- Brand Column -->
        <div class="lg:col-span-5">
          <RouterLink to="/" class="font-heading text-2xl font-black tracking-tight text-ivory">
            WedSpace
          </RouterLink>
          <p class="mt-3 max-w-sm text-sm leading-relaxed text-rose-mist">
            Workspace digital untuk Wedding Organizer merancang tata letak venue 2D, memvisualisasikan ruang 3D, dan menghitung estimasi biaya dekorasi secara terstruktur.
          </p>
        </div>

        <!-- Navigation Column -->
        <div class="lg:col-span-3 lg:col-start-7">
          <p class="text-[0.68rem] font-medium uppercase tracking-[0.2em] text-ivory/55">Navigasi</p>
          <ul class="mt-3 space-y-2 text-sm text-rose-mist">
            <li><RouterLink to="/" class="transition-colors hover:text-ivory">Home</RouterLink></li>
            <li><RouterLink to="/#tentang" class="transition-colors hover:text-ivory">Tentang</RouterLink></li>
            <li><RouterLink to="/#fitur" class="transition-colors hover:text-ivory">Fitur</RouterLink></li>
            <li><RouterLink to="/#cara-kerja" class="transition-colors hover:text-ivory">Cara Kerja</RouterLink></li>
            <li><RouterLink to="/login" class="transition-colors hover:text-ivory">Login</RouterLink></li>
          </ul>
        </div>

        <!-- Legal & Info Column -->
        <div class="lg:col-span-3">
          <p class="text-[0.68rem] font-medium uppercase tracking-[0.2em] text-ivory/55">Privasi &amp; Dukungan</p>
          <ul class="mt-3 space-y-2 text-sm text-rose-mist">
            <li><RouterLink to="/kebijakan-privasi" class="transition-colors hover:text-ivory">Kebijakan Privasi</RouterLink></li>
            <li><RouterLink to="/syarat-ketentuan" class="transition-colors hover:text-ivory">Syarat &amp; Ketentuan</RouterLink></li>
            <li><RouterLink to="/pengungkapan-ai" class="transition-colors hover:text-ivory">Pengungkapan AI</RouterLink></li>
            <li><RouterLink to="/penghapusan-data" class="transition-colors hover:text-ivory">Penghapusan Data</RouterLink></li>
            <li><RouterLink to="/kontak-dukungan" class="transition-colors hover:text-ivory">Kontak Dukungan</RouterLink></li>
          </ul>
        </div>
      </div>

      <div class="mt-10 flex flex-col items-center justify-between gap-2.5 border-t border-ivory/10 pt-6 text-xs text-ivory/50 sm:flex-row">
        <p>© 2026 WedSpace. Hak cipta dilindungi.</p>
        <p class="tracking-wide">Perancangan Venue Pernikahan</p>
      </div>
    </div>
  </footer>
</template>
