/**
 * useSpringPhysics.js — Hooke's-law second-order ODE spring.
 *
 * ẍ = −(k/m)(x − target) − (c/m)ẋ
 * Integrated with semi-implicit Euler:
 *   v += a * dt
 *   x += v * dt
 * on requestAnimationFrame with clamped dt ≤ 32 ms.
 *
 * Drives drawer slides, shelf reflow, page-settle, and micro-interactions.
 */

import { ref, reactive, onBeforeUnmount } from 'vue';

const DEFAULTS = {
  k: 180,   // stiffness
  c: 26,    // damping
  m: 1,     // mass
  restVelocity: 0.01,
  restDelta: 0.01,
};

/**
 * Single-scalar spring.
 */
export function useSpring(initial = 0, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const value = ref(initial);
  const target = ref(initial);
  const velocity = ref(0);
  const animating = ref(false);

  let rafId = null;
  let lastTime = null;

  function step(ts) {
    if (lastTime == null) lastTime = ts;
    const dtMs = Math.min(32, Math.max(0, ts - lastTime));
    const dt = dtMs / 1000; // seconds
    lastTime = ts;

    const x = value.value;
    const v = velocity.value;
    const t = target.value;
    const a = -(cfg.k / cfg.m) * (x - t) - (cfg.c / cfg.m) * v;

    // Semi-implicit Euler: v += a*dt; x += v*dt
    const vNext = v + a * dt;
    const xNext = x + vNext * dt;

    velocity.value = vNext;
    value.value = xNext;

    const atRest = Math.abs(vNext) < cfg.restVelocity && Math.abs(xNext - t) < cfg.restDelta;
    if (atRest) {
      value.value = t;
      velocity.value = 0;
      animating.value = false;
      rafId = null;
      lastTime = null;
      return;
    }

    rafId = requestAnimationFrame(step);
  }

  function start() {
    if (rafId != null) return;
    animating.value = true;
    lastTime = null;
    rafId = requestAnimationFrame(step);
  }

  function stop() {
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    animating.value = false;
    lastTime = null;
  }

  function set(nextTarget) {
    target.value = nextTarget;
    start();
  }

  function snap(nextValue) {
    stop();
    value.value = nextValue;
    target.value = nextValue;
    velocity.value = 0;
  }

  function impulse(v) {
    velocity.value += v;
    start();
  }

  onBeforeUnmount(stop);

  return {
    value,
    target,
    velocity,
    animating,
    set,
    snap,
    stop,
    impulse,
    config: cfg,
  };
}

/**
 * Multi-channel spring (object of numeric values).
 * Useful for {x, y, scale, opacity} style animations.
 */
export function useSpringGroup(initialValues, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const keys = Object.keys(initialValues);
  const values = reactive({ ...initialValues });
  const targets = reactive({ ...initialValues });
  const velocities = reactive(Object.fromEntries(keys.map((k) => [k, 0])));
  const animating = ref(false);

  let rafId = null;
  let lastTime = null;

  function step(ts) {
    if (lastTime == null) lastTime = ts;
    const dtMs = Math.min(32, Math.max(0, ts - lastTime));
    const dt = dtMs / 1000;
    lastTime = ts;

    let allAtRest = true;
    for (const k of keys) {
      const x = values[k];
      const v = velocities[k];
      const t = targets[k];
      const a = -(cfg.k / cfg.m) * (x - t) - (cfg.c / cfg.m) * v;
      const vNext = v + a * dt;
      const xNext = x + vNext * dt;
      velocities[k] = vNext;
      values[k] = xNext;
      if (!(Math.abs(vNext) < cfg.restVelocity && Math.abs(xNext - t) < cfg.restDelta)) {
        allAtRest = false;
      }
    }

    if (allAtRest) {
      for (const k of keys) {
        values[k] = targets[k];
        velocities[k] = 0;
      }
      animating.value = false;
      rafId = null;
      lastTime = null;
      return;
    }

    rafId = requestAnimationFrame(step);
  }

  function start() {
    if (rafId != null) return;
    animating.value = true;
    lastTime = null;
    rafId = requestAnimationFrame(step);
  }

  function stop() {
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    animating.value = false;
    lastTime = null;
  }

  function set(partial) {
    for (const [k, v] of Object.entries(partial)) {
      if (k in targets) targets[k] = v;
    }
    start();
  }

  function snap(partial) {
    stop();
    for (const [k, v] of Object.entries(partial)) {
      if (k in values) {
        values[k] = v;
        targets[k] = v;
        velocities[k] = 0;
      }
    }
  }

  onBeforeUnmount(stop);

  return { values, targets, velocities, animating, set, snap, stop };
}

/**
 * Convenience: create a page-turn spring controller.
 * Handles drag offset + commit/cancel based on velocity/position thresholds.
 */
export function usePageTurnSpring(options = {}) {
  const thresholdRatio = options.thresholdRatio ?? 0.3;
  const velocityThreshold = options.velocityThreshold ?? 700; // px/s
  const spring = useSpring(0, { k: 220, c: 28, m: 1, ...options.spring });

  function dragTo(px) {
    // During drag we follow the finger directly.
    spring.snap(px);
  }

  /**
   * Release the drag.
   * @param {number} offsetPx - current drag offset (negative = next page)
   * @param {number} velocityPxPerSec - release velocity in px/s (negative = toward next)
   * @param {number} pageWidthPx
   * @returns {'next'|'prev'|'cancel'}
   */
  function release(offsetPx, velocityPxPerSec, pageWidthPx) {
    const absOffset = Math.abs(offsetPx);
    const absV = Math.abs(velocityPxPerSec);
    const direction = offsetPx < 0 ? 'next' : 'prev';
    const velocityDirection = velocityPxPerSec < 0 ? 'next' : 'prev';

    const commitByVelocity = absV > velocityThreshold && velocityDirection === direction;
    const commitByDistance = absOffset > pageWidthPx * thresholdRatio;

    if (commitByVelocity || commitByDistance) {
      const targetPx = direction === 'next' ? -pageWidthPx : pageWidthPx;
      spring.value.value = offsetPx;
      spring.velocity.value = velocityPxPerSec / 1000 * 16; // seed velocity roughly (per-frame-ish)
      spring.set(targetPx);
      return direction;
    }

    // Cancel: spring back.
    spring.value.value = offsetPx;
    spring.velocity.value = velocityPxPerSec / 1000 * 16;
    spring.set(0);
    return 'cancel';
  }

  return { ...spring, dragTo, release, thresholdRatio, velocityThreshold };
}

/**
 * Spring presets used across the UI.
 */
export const SPRING_PRESETS = Object.freeze({
  drawer: { k: 220, c: 28, m: 1 },
  pageSettle: { k: 260, c: 30, m: 1 },
  card: { k: 320, c: 26, m: 1 },
  pop: { k: 380, c: 22, m: 1 },
  gentle: { k: 140, c: 24, m: 1 },
});
