<script setup>
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { downloadBlob } from '../lib/utils.js';

const props = defineProps({
  book: { type: Object, default: null },
  defaultText: { type: String, default: '' },
});
const emit = defineEmits(['close']);

const quoteText = ref(props.defaultText || '');
const attribution = ref('');
const theme = ref('obsidian'); // obsidian | daylight | nightlamp | sepia
const canvasRef = ref(null);

const bookTitle = computed(() => props.book?.title || '');
const bookAuthor = computed(() => props.book?.metadata?.creator || props.book?.author || '');

watch(() => props.book, () => {
  if (!attribution.value) {
    attribution.value = [bookTitle.value, bookAuthor.value].filter(Boolean).join(' — ');
  }
}, { immediate: true });

onMounted(() => {
  if (!quoteText.value) {
    quoteText.value = 'Reading was not an escape but a kind of arrival.';
  }
  if (!attribution.value) {
    attribution.value = bookTitle.value ? `${bookTitle.value}${bookAuthor.value ? ' — ' + bookAuthor.value : ''}` : 'FolioTide';
  }
  renderCard();
});

watch([quoteText, attribution, theme], async () => {
  await nextTick();
  renderCard();
});

function getThemeColors(t) {
  switch (t) {
    case 'daylight':
      return { bg1: '#f6f2ea', bg2: '#ebe4d6', text: '#2a2520', muted: '#6a6258', accent: '#b07a3a', card: 'rgba(255,255,255,0.55)' };
    case 'nightlamp':
      return { bg1: '#1a100a', bg2: '#120b07', text: '#f2dcc8', muted: '#c9a88a', accent: '#ff5b00', card: 'rgba(60,30,14,0.45)' };
    case 'sepia':
      return { bg1: '#efe3c8', bg2: '#e4d3ad', text: '#3a2f22', muted: '#6f604c', accent: '#7a4a1e', card: 'rgba(255,248,230,0.45)' };
    case 'obsidian':
    default:
      return { bg1: '#1a1816', bg2: '#100f0e', text: '#f3ede3', muted: '#b8aea0', accent: '#e6c07a', card: 'rgba(60,55,50,0.45)' };
  }
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 8) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + ' ' + words[i] : words[i];
    const w = ctx.measureText(test).width;
    if (w > maxWidth && line) {
      lines.push(line);
      line = words[i];
      if (lines.length >= maxLines - 1) {
        // truncate rest
        const rest = [line, ...words.slice(i + 1)].join(' ');
        lines.push(truncateToWidth(ctx, rest, maxWidth));
        return { lines, endY: y + lines.length * lineHeight };
      }
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return { lines: lines.slice(0, maxLines), endY: y + Math.min(lines.length, maxLines) * lineHeight };
}

function truncateToWidth(ctx, text, maxWidth) {
  let s = String(text || '');
  while (s.length > 0 && ctx.measureText(s + '…').width > maxWidth) {
    s = s.slice(0, -1).trimEnd();
  }
  return s + '…';
}

function renderCard() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const W = 1200;
  const H = 630;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const c = getThemeColors(theme.value);

  // Background
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, c.bg1);
  grad.addColorStop(1, c.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Soft accent glow
  const glow = ctx.createRadialGradient(W * 0.25, H * 0.25, 20, W * 0.25, H * 0.25, 420);
  glow.addColorStop(0, hexToRgba(c.accent, 0.18));
  glow.addColorStop(1, hexToRgba(c.accent, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Glass card
  roundRect(ctx, 70, 70, W - 140, H - 140, 28);
  ctx.fillStyle = c.card;
  ctx.fill();
  ctx.strokeStyle = hexToRgba(c.accent, 0.28);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Inner highlight line
  roundRect(ctx, 71, 71, W - 142, H - 142, 27);
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Quote mark
  ctx.fillStyle = hexToRgba(c.accent, 0.35);
  ctx.font = 'bold 120px Georgia, serif';
  ctx.fillText('“', 110, 175);

  // Quote text
  ctx.fillStyle = c.text;
  ctx.font = '500 42px Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'top';
  const text = String(quoteText.value || '').trim() || '…';
  const { lines, endY } = wrapText(ctx, text, 130, 190, W - 260, 58, 6);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 130, 190 + i * 58);
  }

  // Attribution
  ctx.fillStyle = c.muted;
  ctx.font = '500 22px "Instrument Sans", Arial, sans-serif';
  const attr = String(attribution.value || '').trim();
  if (attr) {
    ctx.fillText(attr, 130, Math.min(endY + 36, H - 150));
  }

  // Wordmark
  ctx.fillStyle = hexToRgba(c.accent, 0.9);
  ctx.font = '700 22px Georgia, serif';
  ctx.fillText('FolioTide', W - 210, H - 120);
  ctx.fillStyle = c.muted;
  ctx.font = '400 14px Arial, sans-serif';
  ctx.fillText('Read. Sprint. Focus.', W - 210, H - 96);

  // Small accent rule
  ctx.fillStyle = c.accent;
  ctx.fillRect(130, 150, 48, 3);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexToRgba(hex, a) {
  const h = String(hex || '').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

async function downloadPng() {
  renderCard();
  const canvas = canvasRef.value;
  if (!canvas) return;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  downloadBlob(blob, 'foliotide-quote.png');
}

async function sharePng() {
  renderCard();
  const canvas = canvasRef.value;
  if (!canvas) return;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;

  // Native Capacitor share plugin (Android)
  try {
    const C = window.Capacitor;
    const FolioShare = C?.Plugins?.FolioShare || (C?.registerPlugin ? C.registerPlugin('FolioShare') : null);
    if (FolioShare && typeof FolioShare.shareCard === 'function') {
      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl.split(',')[1] || dataUrl;
      await FolioShare.shareCard({
        base64,
        filename: 'foliotide-quote.png',
        title: 'FolioTide Quote',
        text: attribution.value || 'A quote from FolioTide',
      });
      return;
    }
  } catch (e) {
    // fall through to web share
  }

  const file = new File([blob], 'foliotide-quote.png', { type: 'image/png' });
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'FolioTide Quote', text: attribution.value || 'A quote from FolioTide' });
      return;
    } catch (e) {
      // fall back to download
    }
  }
  downloadBlob(blob, 'foliotide-quote.png');
}
</script>

<template>
  <div class="drawer-panel glass-strong glass-refract" style="width:min(1120px, calc(100% - 32px)); height:min(86vh, 860px); border-radius:24px 24px 0 0;">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">Quote Cards</div>
        <div class="drawer-sub">Turn a highlight into a 1200×630 glass-styled PNG card. Theme-aware, with attribution and wordmark.</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="quote-studio">
      <div class="quote-controls">
        <div class="drawer-section">
          <label class="field-label" for="quote-text">Quote</label>
          <textarea id="quote-text" class="text-input" v-model="quoteText" rows="6" style="min-height:140px; resize:vertical; line-height:1.6;" placeholder="Paste or type a quote…"></textarea>
        </div>
        <div class="drawer-section">
          <label class="field-label" for="quote-attr">Attribution</label>
          <input id="quote-attr" class="text-input" v-model="attribution" placeholder="Book — Author" />
        </div>
        <div class="drawer-section">
          <label class="field-label" for="quote-theme">Card theme</label>
          <select id="quote-theme" class="select-input" v-model="theme">
            <option value="obsidian">Dark Obsidian</option>
            <option value="daylight">Daylight Frost</option>
            <option value="nightlamp">Night Lamp</option>
            <option value="sepia">Sepia</option>
          </select>
        </div>
        <p style="font-size:12px; color:var(--text-faint); line-height:1.7;">
          Tip: select text in the reader, copy it, then paste here. The card exports as a 1200×630 PNG (social-ready).
        </p>
      </div>

      <div class="quote-preview-wrap">
        <div class="quote-preview">
          <canvas ref="canvasRef" style="width:100%;height:100%;display:block;"></canvas>
        </div>
        <div class="quote-actions">
          <button class="pill-btn primary" @click="downloadPng">Download PNG</button>
          <button class="pill-btn" @click="sharePng">Share</button>
        </div>
      </div>
    </div>
  </div>
</template>
