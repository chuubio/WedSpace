<script setup>
defineProps({
  proyek: { type: Object, required: true },
})

defineEmits(['hapus'])

function ukuran(p) {
  return `${p.panjang_venue} × ${p.lebar_venue} m`
}

function tanggal(t) {
  return new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}
</script>

<template>
  <article class="ws-paper-card ws-paper-card-hover flex flex-col justify-between overflow-hidden">
    <div class="flex items-center justify-between border-b border-burgundy/12 bg-champagne/70 px-5 py-2.5">
      <span class="text-[0.65rem] font-medium uppercase tracking-[0.16em] text-burgundy">
        Proyek Venue
      </span>
      <span class="text-xs font-medium text-muted">
        {{ proyek.jumlah_rancangan ?? 0 }} rancangan
      </span>
    </div>

    <div class="flex flex-1 flex-col justify-between p-5">
      <div>
        <h2 class="font-heading text-xl font-bold leading-snug text-burgundy">{{ proyek.nama_proyek }}</h2>
        <p class="mt-1 text-xs font-normal text-muted">
          <i class="fa-solid fa-location-dot mr-1.5 text-crimson"></i>{{ proyek.nama_venue }}
        </p>

        <div class="mt-3.5 flex flex-wrap gap-1.5 text-xs">
          <span
            v-if="proyek.tema"
            class="rounded-[2px] bg-champagne px-2 py-0.5 text-xs font-medium text-burgundy"
          >
            {{ proyek.tema }}
          </span>
          <span class="rounded-[2px] bg-champagne/60 px-2 py-0.5 text-xs font-normal text-ink/80">
            {{ ukuran(proyek) }}
          </span>
          <span
            v-if="proyek.jumlah_tamu"
            class="rounded-[2px] bg-champagne/60 px-2 py-0.5 text-xs font-normal text-ink/80"
          >
            {{ proyek.jumlah_tamu }} tamu
          </span>
        </div>
      </div>

      <div>
        <p class="mt-4 border-t border-burgundy/10 pt-2.5 text-xs text-muted">
          Dibuat {{ tanggal(proyek.createdAt) }}
        </p>

        <div class="mt-3.5 flex gap-2">
          <RouterLink
            :to="`/proyek/${proyek.id}`"
            class="ws-btn-cherry flex-1 py-2 text-center"
          >
            Buka
          </RouterLink>
          <RouterLink
            :to="`/proyek/${proyek.id}/edit`"
            class="ws-btn-paper px-3 py-2"
            aria-label="Ubah proyek"
          >
            <i class="fa-solid fa-pen text-xs"></i>
          </RouterLink>
          <button
            class="ws-btn-paper !border-crimson/40 !text-crimson hover:!bg-crimson hover:!text-ivory px-3 py-2"
            aria-label="Hapus proyek"
            @click="$emit('hapus', proyek)"
          >
            <i class="fa-solid fa-trash text-xs"></i>
          </button>
        </div>
      </div>
    </div>
  </article>
</template>
