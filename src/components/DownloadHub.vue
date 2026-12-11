<script setup>
import { ref, computed, onMounted } from 'vue';
import { qrToSvg } from '../lib/qr.js';

const props = defineProps({
  version: { type: String, default: '1.0.0-build.58' },
  packageId: { type: String, default: 'com.foliotide.app' },
});
const emit = defineEmits(['close']);

const sha256 = ref('Computing…');
const sizeBytes = ref(null);
const qrSvg = ref('');
const downloadUrl = ref('');
const previewMode = ref('desktop'); // 'desktop' | 'mobile'

const sizeLabel = computed(() => {
  if (sizeBytes.value == null) return '—';
  if (sizeBytes.value < 1024) return sizeBytes.value + ' B';
  if (sizeBytes.value < 1024 * 1024) return (sizeBytes.value / 1024).toFixed(1) + ' KB';
  return (sizeBytes.value / (1024 * 1024)).toFixed(2) + ' MB';
});

const buildDate = new Date().toISOString().slice(0, 10);

async function computeSha256(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function loadInfo() {
  // Prefer the dynamic generator endpoint (never 404). Fall back to static file.
  const primary = new URL('/api/download', window.location.origin).toString();
  const staticUrl = new URL('/foliotide-bootstrap.apk', window.location.origin).toString();
  downloadUrl.value = primary;
  try {
    qrSvg.value = qrToSvg(primary, { cellSize: 3, margin: 4, fg: '#1a1816', bg: '#ffffff' });
  } catch (e) {
    qrSvg.value = '';
  }

  // Try dynamic endpoint first, then static.
  for (const candidate of ['/api/download', '/foliotide-bootstrap.apk']) {
    try {
      const res = await fetch(candidate, { cache: 'no-store' });
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      sizeBytes.value = buf.byteLength;
      sha256.value = await computeSha256(buf);
      if (candidate === '/foliotide-bootstrap.apk') downloadUrl.value = staticUrl;
      return;
    } catch (e) {
      // try next
    }
  }
  sha256.value = 'Unavailable (fetch failed)';
}

onMounted(loadInfo);
</script>

<template>
  <div class="modal-panel glass-strong glass-refract" style="width:min(980px, 100%);">
    <div class="modal-header">
      <div>
        <div class="modal-title">Download Hub</div>
        <div class="modal-sub">FolioTide Android package. One-tap download, QR, checksum, and release telemetry.</div>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <div class="device-toggle" aria-label="Preview mode">
          <button class="toggle-btn" :class="{ active: previewMode === 'desktop' }" @click="previewMode = 'desktop'">Desktop</button>
          <button class="toggle-btn" :class="{ active: previewMode === 'mobile' }" @click="previewMode = 'mobile'">Mobile APK Frame</button>
        </div>
        <button class="icon-btn" @click="emit('close')" aria-label="Close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
    </div>

    <div class="download-card" :style="previewMode === 'mobile' ? { maxWidth: '520px', margin: '0 auto', flexDirection: 'column', alignItems: 'stretch' } : {}">
      <div v-if="previewMode === 'mobile'" style="display:flex; justify-content:center; margin-bottom:8px;">
        <div style="width:120px; height:6px; border-radius:999px; background:rgba(255,255,255,0.18);"></div>
      </div>
      <div class="download-main">
        <div class="pill-btn" style="display:inline-flex; align-self:flex-start; gap:8px; background:rgba(var(--accent-rgb),0.10); border-color:rgba(var(--accent-rgb),0.25); color:var(--accent);">
          <span style="width:8px;height:8px;border-radius:50%;background:var(--accent);"></span>
          Bootstrap Package — install the CI build for the native app
        </div>

        <p style="font-size:14px; color:var(--text-muted); line-height:1.8; max-width: 640px;">
          This download is the FolioTide bootstrap package (<span class="mono">foliotide-bootstrap.apk</span>). For the full installable Android release, run the GitHub Actions workflow <span class="mono">build-and-bundle-apk.yml</span> which produces the signed/CI-built APK artifact.
        </p>

        <div class="download-actions">
          <a class="pill-btn primary" :href="downloadUrl || '/api/download'" download="foliotide-bootstrap.apk">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M5 19h14"/></svg>
            <span>Download APK</span>
          </a>
          <span class="muted" style="font-size:12px;">Never-404: dynamic generator at <span class="mono">/api/download</span> (static fallback <span class="mono">/foliotide-bootstrap.apk</span>).</span>
        </div>

        <div class="download-meta">
          <div class="meta-item">
            <div class="meta-key">Version</div>
            <div class="meta-val mono">{{ version }}</div>
          </div>
          <div class="meta-item">
            <div class="meta-key">Package</div>
            <div class="meta-val mono">{{ packageId }}</div>
          </div>
          <div class="meta-item">
            <div class="meta-key">Build date</div>
            <div class="meta-val">{{ buildDate }}</div>
          </div>
          <div class="meta-item">
            <div class="meta-key">Size</div>
            <div class="meta-val">{{ sizeLabel }}</div>
          </div>
          <div class="meta-item" style="grid-column: 1 / -1;">
            <div class="meta-key">SHA-256</div>
            <div class="meta-val mono" style="font-size:11px; line-height:1.7;">{{ sha256 }}</div>
          </div>
          <div class="meta-item" style="grid-column: 1 / -1;">
            <div class="meta-key">Download URL</div>
            <div class="meta-val mono" style="font-size:11px; line-height:1.7; word-break:break-all;">{{ downloadUrl }}</div>
          </div>
        </div>
      </div>

      <div style="display:flex; flex-direction:column; align-items:center; gap:10px;">
        <div class="qr-box" v-if="qrSvg" v-html="qrSvg" aria-label="QR code for APK download"></div>
        <div v-else class="qr-box" style="color:#666; font-size:12px; text-align:center; padding:16px;">QR unavailable</div>
        <div style="font-size:11px; color:var(--text-faint); text-align:center; max-width:180px;">Scan to download the APK</div>
      </div>
    </div>
  </div>
</template>
