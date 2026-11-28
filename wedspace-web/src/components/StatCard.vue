<script setup>
defineProps({
  judul: { type: String, required: true },
  nilai: { type: [String, Number], required: true },
  ikon: { type: String, default: 'fa-star' },
})
</script>

<template>
  <div class="ws-paper-card p-5">
    <div class="flex items-center justify-between border-b border-burgundy/12 pb-3">
      <p class="ws-eyebrow !text-muted">{{ judul }}</p>
      <span class="flex h-8 w-8 items-center justify-center rounded-[2px] bg-burgundy text-ivory">
        <i :class="['fa-solid text-xs', ikon]"></i>
      </span>
    </div>
    <div class="mt-3.5 flex items-baseline justify-between">
      <p class="font-heading text-4xl font-black leading-none tracking-tight text-burgundy">{{ nilai }}</p>
      <span class="text-[0.65rem] font-medium uppercase tracking-[0.14em] text-muted">
        Tercatat
      </span>
    </div>
  </div>
</template>
