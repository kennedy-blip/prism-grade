<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import focusFrag from '../shaders/focus-vignette.frag?raw';

const props = defineProps({
  sentences: { type: Array, default: () => [] },
  index: { type: Number, default: 0 },
  bookTitle: { type: String, default: '' },
  chapterTitle: { type: String, default: '' },
  theme: { type: String, default: 'obsidian' },
});
const emit = defineEmits(['close', 'advance', 'back', 'jump']);

const wrapRef = ref(null);
const canvasRef = ref(null);
let gl = null;
let program = null;
let raf = null;
let startTime = 0;
let uniforms = {};

const VERT = `#version 300 es
precision highp float;
void main() {
  vec2 pos;
  if (gl_VertexID == 0) pos = vec2(-1.0, -1.0);
  else if (gl_VertexID == 1) pos = vec2(3.0, -1.0);
  else pos = vec2(-1.0, 3.0);
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

function themeIndex() {
  return ({ obsidian: 0, daylight: 1, nightlamp: 2, eco: 0 })[props.theme] ?? 0;
}

function compile(glCtx, type, source) {
  const sh = glCtx.createShader(type);
  glCtx.shaderSource(sh, source);
  glCtx.compileShader(sh);
  if (!glCtx.getShaderParameter(sh, glCtx.COMPILE_STATUS)) {
    const info = glCtx.getShaderInfoLog(sh);
    glCtx.deleteShader(sh);
    throw new Error(info || 'shader compile failed');
  }
  return sh;
}

function init() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false });
  if (!gl) return;
  try {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, focusFrag);
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link failed');
  } catch (e) {
    console.warn('Focus shader init failed', e);
    gl = null;
    return;
  }
  uniforms = {
    resolution: gl.getUniformLocation(program, 'u_resolution'),
    time: gl.getUniformLocation(program, 'u_time'),
    focusCenter: gl.getUniformLocation(program, 'u_focusCenter'),
    focusSize: gl.getUniformLocation(program, 'u_focusSize'),
    theme: gl.getUniformLocation(program, 'u_theme'),
    intensity: gl.getUniformLocation(program, 'u_intensity'),
  };
  startTime = performance.now();
  loop(startTime);
}

function resize() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.floor(canvas.clientWidth * dpr);
  const h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function loop(ts) {
  raf = requestAnimationFrame(loop);
  if (!gl || !program) return;
  resize();
  const canvas = canvasRef.value;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(program);
  gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
  gl.uniform1f(uniforms.time, (ts - startTime) / 1000);
  gl.uniform2f(uniforms.focusCenter, 0.5, 0.48);
  gl.uniform2f(uniforms.focusSize, 0.42, 0.18);
  gl.uniform1i(uniforms.theme, themeIndex());
  gl.uniform1f(uniforms.intensity, 1.0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function destroy() {
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  if (gl && program) { try { gl.deleteProgram(program); } catch {} }
  gl = null;
  program = null;
}

onMounted(async () => {
  await nextTick();
  init();
  scrollActiveIntoView();
});

onBeforeUnmount(destroy);

watch(() => props.index, async () => {
  await nextTick();
  scrollActiveIntoView();
});

function scrollActiveIntoView() {
  const el = wrapRef.value?.querySelector?.('.focus-sentence.active');
  if (el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

const progress = computed(() => {
  if (props.sentences.length === 0) return 0;
  return ((props.index + 1) / props.sentences.length) * 100;
});

function onStageClick(e) {
  // Click/tap advances
  if (e.target.closest('button')) return;
  emit('advance');
}
</script>

<template>
  <div class="focus-view">
    <div class="reader-chrome" style="position:relative;">
      <div class="reader-chrome-left">
        <button class="icon-btn" @click="emit('close')" aria-label="Exit Focus-Reader">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
      </div>
      <div class="reader-chrome-center">
        <div class="reader-book-title">{{ bookTitle }}</div>
        <div class="reader-chapter-title">{{ chapterTitle }} · FOCUS-READER</div>
      </div>
      <div class="reader-chrome-right">
        <span class="muted" style="font-size:12px;">{{ index + 1 }} / {{ sentences.length }}</span>
      </div>
    </div>

    <div class="focus-stage" @click="onStageClick">
      <div class="focus-canvas-wrap" aria-hidden="true">
        <canvas ref="canvasRef" style="width:100%;height:100%;display:block;"></canvas>
      </div>

      <div class="focus-text-wrap" ref="wrapRef">
        <p
          v-for="(s, i) in sentences"
          :key="i"
          class="focus-sentence"
          :class="{ active: i === index, past: i < index, future: i > index }"
          @click.stop="emit('jump', i)"
        >
          {{ s }}
        </p>
      </div>
    </div>

    <div class="focus-controls">
      <div class="focus-progress-line" aria-hidden="true">
        <div class="fill" :style="{ width: progress + '%' }"></div>
      </div>
      <button class="pill-btn" @click="emit('back')" aria-label="Previous sentence">Back</button>
      <button class="pill-btn primary" @click="emit('advance')" aria-label="Next sentence">
        <span>Next thought</span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button>
      <span class="muted" style="font-size:12px;">Space / tap / gamepad A to advance</span>
    </div>
  </div>
</template>
