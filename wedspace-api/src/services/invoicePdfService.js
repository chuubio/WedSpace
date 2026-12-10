/**
 * Layanan Pembuatan Invoice PDF Langganan WedSpace (In-Memory PDF 1.4).
 *
 * Prinsip keamanan & integritas:
 * - Menghasilkan dokumen PDF valid langsung di memori tanpa menulis file ke folder publik.
 * - Seluruh data bersumber ketat dari record otoritatif `SubscriptionOrder` & `PaymentTransaction`.
 * - Tidak pernah mengarang transaction ID, tanggal settlement, atau periode langganan.
 * - Desain editorial bersih sesuai referensi docs/design-references/invoice-wedspace.png (aksen maroon WedSpace).
 */
const { BILLING_CYCLES } = require('../config/subscription');
const { deriveDisplayStatus } = require('./subscriptionOrderService');

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 42;
const CONTENT_W = PAGE_W - MARGIN * 2;

const COLORS = Object.freeze({
  maroon: '0.510 0.071 0.141', // #821224
  ink: '0.094 0.094 0.106', // #18181B
  muted: '0.420 0.447 0.502', // #6B7280
  border: '0.898 0.906 0.922', // #E5E7EB
  tableHeader: '0.957 0.961 0.969', // #F4F5F7
  white: '1.000 1.000 1.000',
});

const PAYMENT_METHOD_LABELS = Object.freeze({
  other_qris: 'QRIS',
  bca_va: 'BCA Virtual Account',
  bni_va: 'BNI Virtual Account',
  bri_va: 'BRI Virtual Account',
  permata_va: 'Permata Virtual Account',
  cimb_va: 'CIMB Niaga Virtual Account',
  echannel: 'Mandiri Bill Payment',
  gopay: 'GoPay',
  shopeepay: 'ShopeePay',
  credit_card: 'Kartu Kredit / Debit',
  alfamart: 'Alfamart',
  indomaret: 'Indomaret',
});

const STATUS_META = Object.freeze({
  success: {
    label: 'BERHASIL',
    displayLabel: 'Berhasil',
    bgRgb: '0.902 0.961 0.925', // #E6F5EC
    borderRgb: '0.737 0.890 0.800', // #BCE3CC
    textRgb: '0.078 0.478 0.294', // #147A4B
    note: null,
  },
  verifying: {
    label: 'MENUNGGU VERIFIKASI',
    displayLabel: 'Menunggu Verifikasi',
    bgRgb: '0.996 0.953 0.780', // #FEF3C7
    borderRgb: '0.992 0.902 0.541', // #FDE68A
    textRgb: '0.573 0.251 0.055', // #92400E
    note: 'Pembayaran sedang dalam proses verifikasi penyedia pembayaran. Status akan diperbarui setelah verifikasi selesai.',
  },
  pending: {
    label: 'MENUNGGU PEMBAYARAN',
    displayLabel: 'Menunggu Pembayaran',
    bgRgb: '0.996 0.953 0.780', // #FEF3C7
    borderRgb: '0.992 0.902 0.541', // #FDE68A
    textRgb: '0.573 0.251 0.055', // #92400E
    note: 'Pembayaran belum diselesaikan. Dokumen ini merupakan ringkasan tagihan pesanan dan bukan bukti pelunasan.',
  },
  cancelled: {
    label: 'DIBATALKAN',
    displayLabel: 'Dibatalkan',
    bgRgb: '0.988 0.910 0.925', // #FCE8EC
    borderRgb: '0.961 0.761 0.800', // #F5C2CC
    textRgb: '0.624 0.071 0.224', // #9F1239
    note: 'Pesanan ini telah dibatalkan dan tidak dapat digunakan untuk pembayaran.',
  },
  expired: {
    label: 'KEDALUWARSA',
    displayLabel: 'Kedaluwarsa',
    bgRgb: '0.953 0.957 0.965', // #F3F4F6
    borderRgb: '0.820 0.835 0.859', // #D1D5DB
    textRgb: '0.294 0.333 0.388', // #4B5563
    note: 'Batas waktu pembayaran untuk pesanan ini telah berakhir (kedaluwarsa).',
  },
  failed: {
    label: 'GAGAL',
    displayLabel: 'Gagal',
    bgRgb: '0.988 0.910 0.925', // #FCE8EC
    borderRgb: '0.961 0.761 0.800', // #F5C2CC
    textRgb: '0.624 0.071 0.224', // #9F1239
    note: 'Transaksi pembayaran tidak berhasil diselesaikan atau telah dibalikkan.',
  },
});

const BULAN_PANJANG = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const BULAN_SINGKAT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

function asciiAman(teks) {
  return String(teks ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00B7/g, ' - ')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, '');
}

function escapePdf(teks) {
  return asciiAman(teks).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function num(n) {
  return Number(n).toFixed(2);
}

/**
 * Estimasi lebar teks mendekati metrik Adobe Type 1 Helvetica / Courier
 * agar teks rata kanan dan badge sejajar presisi.
 */
function measureTextWidth(teks, size, { isBold = false, isMono = false, charSpacing = 0 } = {}) {
  const clean = asciiAman(teks);
  if (!clean) return 0;

  if (isMono) {
    return clean.length * size * 0.6 + Math.max(0, clean.length - 1) * charSpacing;
  }

  let units = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if ('ilI|!.,:;\'`'.includes(ch)) {
      units += isBold ? 0.29 : 0.27;
    } else if ('fjrt()- '.includes(ch)) {
      units += isBold ? 0.36 : 0.33;
    } else if ('mwMW@'.includes(ch)) {
      units += isBold ? 0.92 : 0.87;
    } else if (ch >= 'A' && ch <= 'Z') {
      units += isBold ? 0.72 : 0.69;
    } else if (ch >= '0' && ch <= '9') {
      units += isBold ? 0.57 : 0.56;
    } else {
      units += isBold ? 0.57 : 0.54;
    }
  }
  return units * size + Math.max(0, clean.length - 1) * charSpacing;
}

function wrapText(teks, size, maxWidth, opts = {}) {
  const clean = asciiAman(teks).trim();
  if (!clean) return ['-'];

  const words = clean.split(/\s+/);
  const lines = [];
  let current = '';

  const pushOversizedWord = (word) => {
    let chunk = '';
    for (let i = 0; i < word.length; i += 1) {
      const next = chunk + word[i];
      if (measureTextWidth(next, size, opts) > maxWidth && chunk) {
        lines.push(chunk);
        chunk = word[i];
      } else {
        chunk = next;
      }
    }
    return chunk;
  };

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureTextWidth(candidate, size, opts) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (measureTextWidth(word, size, opts) > maxWidth) {
        current = pushOversizedWord(word);
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : ['-'];
}

function formatRupiah(amount) {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return 'Rp 0';
  const rounded = Math.round(n);
  const formatted = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${rounded < 0 ? '-' : ''}Rp ${formatted}`;
}

function getJakartaDateParts(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;

  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = {};
  for (const part of formatter.formatToParts(d)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return {
    day: Number(parts.day),
    monthIndex: Number(parts.month) - 1,
    year: Number(parts.year),
    hour: String(parts.hour).padStart(2, '0'),
    minute: String(parts.minute).padStart(2, '0'),
  };
}

function formatTanggalSaja(value) {
  const p = getJakartaDateParts(value);
  if (!p) return null;
  return `${p.day} ${BULAN_PANJANG[p.monthIndex] || ''} ${p.year}`.trim();
}

function formatTanggalWaktuSingkat(value) {
  const p = getJakartaDateParts(value);
  if (!p) return null;
  return `${p.day} ${BULAN_SINGKAT[p.monthIndex] || ''} ${p.year}, ${p.hour}.${p.minute} WIB`;
}

function resolvePaymentMethodLabel(latestTx) {
  if (!latestTx) return 'Belum dipilih';
  const code = String(latestTx.payment_method || '').trim().toLowerCase();
  if (code && PAYMENT_METHOD_LABELS[code]) return PAYMENT_METHOD_LABELS[code];
  const bank = String(latestTx.virtual_account_bank || '').trim().toUpperCase();
  if (bank) return `${bank} Virtual Account`;
  const providerType = String(latestTx.provider_payment_type || '').trim();
  if (providerType) return providerType;
  return 'Belum dipilih';
}

function sanitizeInvoiceFilename(invoiceNumber, orderNumber = 'invoice') {
  const base = String(invoiceNumber || orderNumber || 'invoice')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_');
  const clean = base || 'wedspace-invoice';
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

function buildPdfDocument(contentStream) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [7 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_W)} ${num(PAGE_H)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents 8 0 R >>`,
    `<< /Length ${Buffer.byteLength(contentStream, 'latin1')} >>\nstream\n${contentStream}\nendstream`,
  ];

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

function buildRoundedRectPath(x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const k = r * 0.5522847498;
  const x0 = x;
  const y0 = y;
  const x1 = x + w;
  const y1 = y + h;

  return [
    `${num(x0 + r)} ${num(y0)} m`,
    `${num(x1 - r)} ${num(y0)} l`,
    `${num(x1 - r + k)} ${num(y0)} ${num(x1)} ${num(y0 + r - k)} ${num(x1)} ${num(y0 + r)} c`,
    `${num(x1)} ${num(y1 - r)} l`,
    `${num(x1)} ${num(y1 - r + k)} ${num(x1 - r + k)} ${num(y1)} ${num(x1 - r)} ${num(y1)} c`,
    `${num(x0 + r)} ${num(y1)} l`,
    `${num(x0 + r - k)} ${num(y1)} ${num(x0)} ${num(y1 - r + k)} ${num(x0)} ${num(y1 - r)} c`,
    `${num(x0)} ${num(y0 + r)} l`,
    `${num(x0)} ${num(y0 + r - k)} ${num(x0 + r - k)} ${num(y0)} ${num(x0 + r)} ${num(y0)} c`,
    'h',
  ].join(' ');
}

function buildSubscriptionInvoicePdf(orderInput, latestTxInput = null) {
  const order = typeof orderInput?.toJSON === 'function' ? orderInput.toJSON() : (orderInput || {});
  const tx = typeof latestTxInput?.toJSON === 'function' ? latestTxInput.toJSON() : (latestTxInput || null);

  const displayStatus = deriveDisplayStatus(order.status, tx);
  const statusInfo = STATUS_META[displayStatus] || STATUS_META.pending;
  const isYearly = String(order.billing_cycle || '').toLowerCase() === BILLING_CYCLES.YEARLY;
  const packageName = isYearly ? 'WedSpace Premium - Tahunan' : 'WedSpace Premium - Bulanan';
  const cycleShort = isYearly ? 'Tahunan' : 'Bulanan';
  const cycleDurationLabel = isYearly ? '1 tahun kalender' : '1 bulan kalender';
  const currency = String(order.currency || 'IDR').toUpperCase();
  const amountFormatted = formatRupiah(order.amount);
  const invoiceNumber = String(order.invoice_number || '-');
  const orderNumber = String(order.order_number || '-');
  const issuedDateRaw = order.issued_at || order.created_at || order.createdAt;
  const invoiceDateLong = formatTanggalSaja(issuedDateRaw) || '-';
  const orderDateShort = formatTanggalWaktuSingkat(issuedDateRaw) || '-';
  const methodLabel = resolvePaymentMethodLabel(tx);

  // Settlement time hanya untuk status berhasil terverifikasi
  const settlementDateLabel =
    displayStatus === 'success'
      ? formatTanggalWaktuSingkat(tx?.settlement_time || order.paid_at)
      : null;

  // Referensi transaksi penyedia hanya jika benar-benar tersimpan
  const providerTxRef = tx?.provider_transaction_id || tx?.provider_order_id || null;

  // Periode langganan hanya jika aktivasi Premium terverifikasi dan tidak dibalikkan
  const hasVerifiedActivation = Boolean(
    displayStatus === 'success' &&
    order.entitlement_applied_at &&
    order.entitlement_period_start &&
    order.entitlement_period_end &&
    !order.entitlement_reversed_at
  );
  const subStartLabel = hasVerifiedActivation ? formatTanggalWaktuSingkat(order.entitlement_period_start) : null;
  const subEndLabel = hasVerifiedActivation ? formatTanggalWaktuSingkat(order.entitlement_period_end) : null;

  const ops = [];

  const drawRect = (x, y, w, h, rgb) => {
    ops.push(`${rgb} rg ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
  };

  const drawRoundedRect = (x, y, w, h, r, { fillRgb = null, strokeRgb = null, lineWidth = 0.85 } = {}) => {
    const pathOps = buildRoundedRectPath(x, y, w, h, r);
    const cmds = ['q'];
    if (fillRgb) cmds.push(`${fillRgb} rg`);
    if (strokeRgb) cmds.push(`${strokeRgb} RG ${num(lineWidth)} w`);
    cmds.push(pathOps);
    if (fillRgb && strokeRgb) cmds.push('B');
    else if (fillRgb) cmds.push('f');
    else if (strokeRgb) cmds.push('S');
    cmds.push('Q');
    ops.push(cmds.join(' '));
  };

  const drawText = ({
    x,
    y,
    size = 10,
    font = '/F1',
    rgb = COLORS.ink,
    text = '',
    charSpacing = 0,
  }) => {
    const tc = charSpacing ? `${num(charSpacing)} Tc ` : '';
    ops.push(`${rgb} rg BT ${font} ${num(size)} Tf ${tc}${num(x)} ${num(y)} Td (${escapePdf(text)}) Tj ET`);
  };

  const drawRightText = ({
    rightX,
    y,
    size = 10,
    font = '/F1',
    rgb = COLORS.ink,
    text = '',
    charSpacing = 0,
  }) => {
    const isBold = font === '/F2' || font === '/F4';
    const isMono = font === '/F3' || font === '/F4';
    const w = measureTextWidth(text, size, { isBold, isMono, charSpacing });
    drawText({ x: rightX - w, y, size, font, rgb, text, charSpacing });
  };

  const drawDivider = (y, rgb = COLORS.border, height = 0.75) => {
    drawRect(MARGIN, y, CONTENT_W, height, rgb);
  };

  // =========================================================================
  // 1. TOP MAROON ACCENT STRIP
  // =========================================================================
  drawRect(0, PAGE_H - 5, PAGE_W, 5, COLORS.maroon);

  // =========================================================================
  // 2. HEADER (Brand Mark + Title + Status Pill)
  // =========================================================================
  const logoSize = 32;
  const logoX = MARGIN;
  const logoY = PAGE_H - 72;
  drawRoundedRect(logoX, logoY, logoSize, logoSize, 6.5, { fillRgb: COLORS.maroon });

  // 2x2 white outlined squares inside the brand badge
  const sq = 5.4;
  const sqGap = 3.2;
  const gridTotal = sq * 2 + sqGap;
  const gridStartX = logoX + (logoSize - gridTotal) / 2;
  const gridStartY = logoY + (logoSize - gridTotal) / 2;
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 2; col += 1) {
      drawRoundedRect(
        gridStartX + col * (sq + sqGap),
        gridStartY + row * (sq + sqGap),
        sq,
        sq,
        1.1,
        { strokeRgb: COLORS.white, lineWidth: 1.25 }
      );
    }
  }

  drawText({
    x: logoX + logoSize + 10,
    y: PAGE_H - 54.5,
    size: 15.5,
    font: '/F2',
    rgb: COLORS.ink,
    text: 'WedSpace',
  });
  drawText({
    x: logoX + logoSize + 10,
    y: PAGE_H - 68.5,
    size: 8.5,
    font: '/F1',
    rgb: COLORS.muted,
    text: 'Perancangan Venue Pernikahan',
  });

  // Right side: INVOICE + Invoice Number + Status Pill
  drawRightText({
    rightX: PAGE_W - MARGIN,
    y: PAGE_H - 62,
    size: 22.5,
    font: '/F2',
    rgb: COLORS.ink,
    text: 'INVOICE',
    charSpacing: 0.6,
  });
  drawRightText({
    rightX: PAGE_W - MARGIN,
    y: PAGE_H - 81.5,
    size: 9,
    font: '/F1',
    rgb: COLORS.muted,
    text: invoiceNumber,
  });

  const pillText = statusInfo.label;
  const pillFontSize = 7.8;
  const pillTextW = measureTextWidth(pillText, pillFontSize, { isBold: true, charSpacing: 0.4 });
  const pillW = Math.max(66, pillTextW + 20);
  const pillH = 20;
  const pillX = PAGE_W - MARGIN - pillW;
  const pillY = PAGE_H - 111;
  drawRoundedRect(pillX, pillY, pillW, pillH, pillH / 2, {
    fillRgb: statusInfo.bgRgb,
    strokeRgb: statusInfo.borderRgb,
    lineWidth: 0.75,
  });
  drawText({
    x: pillX + (pillW - pillTextW) / 2,
    y: pillY + 7.2,
    size: pillFontSize,
    font: '/F2',
    rgb: statusInfo.textRgb,
    text: pillText,
    charSpacing: 0.4,
  });

  drawDivider(PAGE_H - 134, COLORS.border, 0.75);

  // =========================================================================
  // 3. DITAGIHKAN KEPADA & RINCIAN INVOICE (Two Columns)
  // =========================================================================
  const metaTopY = PAGE_H - 163;

  // Left column
  drawText({
    x: MARGIN,
    y: metaTopY,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'DITAGIHKAN KEPADA',
    charSpacing: 0.65,
  });
  const billingNameLines = wrapText(order.billing_name || '-', 10, 235, { isBold: true });
  let leftY = metaTopY - 19;
  for (const line of billingNameLines) {
    drawText({ x: MARGIN, y: leftY, size: 10, font: '/F2', rgb: COLORS.ink, text: line });
    leftY -= 14;
  }
  if (order.billing_email) {
    const emailLines = wrapText(order.billing_email, 9.5, 235);
    for (const line of emailLines) {
      drawText({ x: MARGIN, y: leftY, size: 9.5, font: '/F1', rgb: COLORS.muted, text: line });
      leftY -= 13;
    }
  }

  // Right column
  const rightColX = 312;
  drawText({
    x: rightColX,
    y: metaTopY,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'RINCIAN INVOICE',
    charSpacing: 0.65,
  });

  const metaRows = [
    ['Tanggal invoice', invoiceDateLong],
    ['Nomor pesanan', orderNumber],
    ['Tanggal pesanan', orderDateShort],
  ];
  let rightY = metaTopY - 20;
  for (const [label, value] of metaRows) {
    drawText({ x: rightColX, y: rightY, size: 9.2, font: '/F1', rgb: COLORS.muted, text: label });
    drawRightText({
      rightX: PAGE_W - MARGIN,
      y: rightY,
      size: 9.2,
      font: '/F2',
      rgb: COLORS.ink,
      text: value,
    });
    rightY -= 18;
  }

  // =========================================================================
  // 4. LINE ITEM TABLE
  // =========================================================================
  const tableHeaderTopY = Math.min(leftY, rightY) - 14;
  const tableHeaderH = 26;
  const tableHeaderY = tableHeaderTopY - tableHeaderH;

  drawRect(MARGIN, tableHeaderY, CONTENT_W, tableHeaderH, COLORS.tableHeader);
  drawDivider(tableHeaderTopY, COLORS.border, 0.75);
  drawDivider(tableHeaderY, COLORS.border, 0.75);

  const colDescX = MARGIN + 10;
  const colCycleX = 338;
  const colAmountRightX = PAGE_W - MARGIN - 10;

  drawText({
    x: colDescX,
    y: tableHeaderY + 10,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'DESKRIPSI',
    charSpacing: 0.65,
  });
  drawText({
    x: colCycleX,
    y: tableHeaderY + 10,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'SIKLUS TAGIHAN',
    charSpacing: 0.65,
  });
  drawRightText({
    rightX: colAmountRightX,
    y: tableHeaderY + 10,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'JUMLAH',
    charSpacing: 0.65,
  });

  const rowPrimaryY = tableHeaderY - 22;
  const rowSecondaryY = rowPrimaryY - 14;

  drawText({ x: colDescX, y: rowPrimaryY, size: 10, font: '/F2', rgb: COLORS.ink, text: packageName });
  drawText({
    x: colDescX,
    y: rowSecondaryY,
    size: 8.6,
    font: '/F1',
    rgb: COLORS.muted,
    text: 'Langganan perancangan venue pernikahan',
  });

  drawText({ x: colCycleX, y: rowPrimaryY, size: 9.5, font: '/F1', rgb: COLORS.ink, text: cycleShort });
  drawText({ x: colCycleX, y: rowSecondaryY, size: 8.6, font: '/F1', rgb: COLORS.muted, text: cycleDurationLabel });

  drawRightText({
    rightX: colAmountRightX,
    y: rowPrimaryY,
    size: 10,
    font: '/F2',
    rgb: COLORS.ink,
    text: amountFormatted,
  });

  const tableBottomY = rowSecondaryY - 16;
  drawDivider(tableBottomY, COLORS.border, 0.75);

  // =========================================================================
  // 5. SUBTOTAL & TOTAL DIBAYAR / TAGIHAN CALLOUT
  // =========================================================================
  const totalBoxW = 217;
  const totalBoxX = PAGE_W - MARGIN - totalBoxW;

  const subtotalY = tableBottomY - 26;
  drawText({ x: totalBoxX, y: subtotalY, size: 9.2, font: '/F1', rgb: COLORS.muted, text: 'Subtotal' });
  drawRightText({
    rightX: PAGE_W - MARGIN,
    y: subtotalY,
    size: 9.2,
    font: '/F2',
    rgb: COLORS.ink,
    text: amountFormatted,
  });

  const totalBoxH = 44;
  const totalBoxY = subtotalY - 14 - totalBoxH;
  drawRoundedRect(totalBoxX, totalBoxY, totalBoxW, totalBoxH, 8, { fillRgb: COLORS.maroon });

  const totalLabel = displayStatus === 'success'
    ? `TOTAL DIBAYAR (${currency})`
    : `TOTAL TAGIHAN (${currency})`;

  drawText({
    x: totalBoxX + 14,
    y: totalBoxY + 19,
    size: 7.8,
    font: '/F2',
    rgb: COLORS.white,
    text: totalLabel,
    charSpacing: 0.35,
  });
  drawRightText({
    rightX: totalBoxX + totalBoxW - 14,
    y: totalBoxY + 16.5,
    size: 15,
    font: '/F2',
    rgb: COLORS.white,
    text: amountFormatted,
  });

  // =========================================================================
  // 6. TWO SIDE-BY-SIDE CARDS: INFORMASI PEMBAYARAN & LANGGANAN PREMIUM
  // =========================================================================
  const cardGap = 28;
  const cardW = (CONTENT_W - cardGap) / 2;
  const cardPadX = 16;
  const cardPadTop = 19;
  const cardPadBottom = 18;
  const leftCardX = MARGIN;
  const rightCardX = MARGIN + cardW + cardGap;

  // Prepare Left Card rows
  const paymentRows = [
    { label: 'Metode', value: methodLabel, valueRgb: COLORS.ink },
    { label: 'Status', value: statusInfo.displayLabel, valueRgb: statusInfo.textRgb },
    { label: 'Mata uang', value: currency, valueRgb: COLORS.ink },
  ];
  if (settlementDateLabel) {
    paymentRows.push({ label: 'Settlement', value: settlementDateLabel, valueRgb: COLORS.ink });
  }
  const refLines = providerTxRef
    ? wrapText(providerTxRef, 8.2, cardW - cardPadX * 2, { isMono: true })
    : [];

  // Calculate Left Card needed height
  let leftContentH = 22 + paymentRows.length * 18;
  if (refLines.length > 0) {
    leftContentH += 10 + 13 + refLines.length * 12;
  }

  // Prepare Right Card content
  const rightRows = [];
  let noteLines = [];
  if (hasVerifiedActivation && subStartLabel && subEndLabel) {
    rightRows.push({ label: 'Status aktivasi', value: 'Aktif (terverifikasi)', valueRgb: STATUS_META.success.textRgb });
    rightRows.push({ label: 'Mulai', value: subStartLabel, valueRgb: COLORS.ink });
    rightRows.push({ label: 'Berakhir', value: subEndLabel, valueRgb: COLORS.ink });
  } else {
    rightRows.push({ label: 'Status aktivasi', value: 'Belum aktif', valueRgb: COLORS.muted });
    if (statusInfo.note) {
      noteLines = wrapText(statusInfo.note, 8.4, cardW - cardPadX * 2);
    }
  }

  let rightContentH = 22 + rightRows.length * 18;
  if (noteLines.length > 0) {
    rightContentH += 8 + noteLines.length * 12.5;
  }

  const cardH = Math.max(146, Math.max(leftContentH, rightContentH) + cardPadTop + cardPadBottom);
  const cardTopY = totalBoxY - 26;
  const cardY = cardTopY - cardH;

  // Draw both card frames
  drawRoundedRect(leftCardX, cardY, cardW, cardH, 8, {
    fillRgb: COLORS.white,
    strokeRgb: COLORS.border,
    lineWidth: 0.85,
  });
  drawRoundedRect(rightCardX, cardY, cardW, cardH, 8, {
    fillRgb: COLORS.white,
    strokeRgb: COLORS.border,
    lineWidth: 0.85,
  });

  // Render Left Card — INFORMASI PEMBAYARAN
  let ly = cardTopY - cardPadTop;
  drawText({
    x: leftCardX + cardPadX,
    y: ly,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'INFORMASI PEMBAYARAN',
    charSpacing: 0.6,
  });
  ly -= 22;

  for (const row of paymentRows) {
    drawText({ x: leftCardX + cardPadX, y: ly, size: 9, font: '/F1', rgb: COLORS.muted, text: row.label });
    drawRightText({
      rightX: leftCardX + cardW - cardPadX,
      y: ly,
      size: 9,
      font: '/F2',
      rgb: row.valueRgb,
      text: row.value,
    });
    ly -= 18;
  }

  if (refLines.length > 0) {
    ly -= 6;
    drawText({
      x: leftCardX + cardPadX,
      y: ly,
      size: 7.2,
      font: '/F2',
      rgb: COLORS.muted,
      text: 'REFERENSI TRANSAKSI',
      charSpacing: 0.55,
    });
    ly -= 13;
    for (const line of refLines) {
      drawText({
        x: leftCardX + cardPadX,
        y: ly,
        size: 8.2,
        font: '/F3',
        rgb: COLORS.ink,
        text: line,
      });
      ly -= 12;
    }
  }

  // Render Right Card — LANGGANAN PREMIUM
  let ry = cardTopY - cardPadTop;
  drawText({
    x: rightCardX + cardPadX,
    y: ry,
    size: 7.5,
    font: '/F2',
    rgb: COLORS.muted,
    text: 'LANGGANAN PREMIUM',
    charSpacing: 0.6,
  });
  ry -= 22;

  for (const row of rightRows) {
    drawText({ x: rightCardX + cardPadX, y: ry, size: 9, font: '/F1', rgb: COLORS.muted, text: row.label });
    drawRightText({
      rightX: rightCardX + cardW - cardPadX,
      y: ry,
      size: 9,
      font: '/F2',
      rgb: row.valueRgb,
      text: row.value,
    });
    ry -= 18;
  }

  if (noteLines.length > 0) {
    ry -= 4;
    for (const line of noteLines) {
      drawText({
        x: rightCardX + cardPadX,
        y: ry,
        size: 8.4,
        font: '/F1',
        rgb: COLORS.muted,
        text: line,
      });
      ry -= 12.5;
    }
  }

  // =========================================================================
  // 7. FOOTER
  // =========================================================================
  const footerDividerY = 66;
  drawDivider(footerDividerY, COLORS.border, 0.75);

  drawText({
    x: MARGIN,
    y: footerDividerY - 17,
    size: 8,
    font: '/F1',
    rgb: COLORS.muted,
    text: 'Dokumen ini dibuat oleh WedSpace sebagai catatan resmi pesanan langganan dan status',
  });
  drawText({
    x: MARGIN,
    y: footerDividerY - 28,
    size: 8,
    font: '/F1',
    rgb: COLORS.muted,
    text: 'pembayarannya.',
  });

  const footerRightX = PAGE_W - MARGIN - 118;
  drawText({
    x: footerRightX,
    y: footerDividerY - 17,
    size: 8,
    font: '/F1',
    rgb: COLORS.muted,
    text: 'Simpan sebagai arsip',
  });
  drawText({
    x: footerRightX,
    y: footerDividerY - 28,
    size: 8,
    font: '/F1',
    rgb: COLORS.muted,
    text: 'transaksi.',
  });

  const stream = ops.join('\n');
  const buffer = buildPdfDocument(stream);

  return {
    buffer,
    filename: sanitizeInvoiceFilename(order.invoice_number, order.order_number),
    displayStatus,
    statusLabel: statusInfo.displayLabel,
  };
}

module.exports = {
  buildSubscriptionInvoicePdf,
  sanitizeInvoiceFilename,
};
