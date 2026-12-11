/**
 * paceStats.js — PACE-LINE analytics + finish prediction (JS mirror of go_folio/pace.go).
 *
 * Buckets: 5-minute buckets; bucketWPM = wordsRead / 5.
 * EWMA: ema = 0.25*bucket + 0.75*ema_prev, seeded with the first bucket.
 * Drift: least-squares slope over the last 6 buckets; sessionWPM = max(50, ema + 2*slope).
 * ETA: minutesLeft = remainingWords / sessionWPM;
 *      finish-date = now + ceil(minutesLeft / avgDailyMinutes) days.
 *      avgDailyMinutes comes from 14-day history (default 30).
 */

export const DEFAULT_AVG_DAILY_MINUTES = 30;
export const BUCKET_MINUTES = 5;
export const SLOPE_WINDOW = 6;

/**
 * Compute EWMA over a series of bucket WPM values.
 * ema = 0.25*bucket + 0.75*ema_prev, seeded with the first bucket.
 * @param {number[]} buckets
 * @returns {number} final EWMA value
 */
export function ewma(buckets) {
  if (!buckets || buckets.length === 0) return 0;
  let ema = buckets[0];
  for (let i = 1; i < buckets.length; i++) {
    ema = 0.25 * buckets[i] + 0.75 * ema;
  }
  return ema;
}

/**
 * Least-squares slope over the given values (y) against indices 0..n-1 (x).
 * @param {number[]} values
 * @returns {number} slope
 */
export function leastSquaresSlope(values) {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let i = 0; i < n; i++) {
    const x = i;
    const y = values[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumX2 += x * x;
  }
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return 0;
  return (n * sumXY - sumX * sumY) / denom;
}

/**
 * Compute session WPM from buckets.
 * Uses the last SLOPE_WINDOW (6) buckets for slope (or all if fewer).
 * @param {number[]} buckets
 * @returns {{ ema: number, slope: number, sessionWpm: number }}
 */
export function sessionStats(buckets) {
  if (!buckets || buckets.length === 0) {
    return { ema: 0, slope: 0, sessionWpm: 50 };
  }
  const emaVal = ewma(buckets);
  const window = buckets.slice(-SLOPE_WINDOW);
  const slopeVal = leastSquaresSlope(window);
  const sessionWpm = Math.max(50, emaVal + 2 * slopeVal);
  return { ema: emaVal, slope: slopeVal, sessionWpm };
}

/**
 * Minutes left to finish remainingWords at sessionWpm.
 * @param {number} remainingWords
 * @param {number} sessionWpm
 * @returns {number}
 */
export function minutesLeft(remainingWords, sessionWpm) {
  if (sessionWpm <= 0) return Infinity;
  return remainingWords / sessionWpm;
}

/**
 * Format minutes as "X h Y min" or "Y min".
 * @param {number} mins
 * @returns {string}
 */
export function formatMinutes(mins) {
  if (!Number.isFinite(mins) || mins < 0) return '—';
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h <= 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}

/**
 * Predict finish date.
 * finish-date = now + ceil(minutesLeft / avgDailyMinutes) days
 * @param {number} remainingWords
 * @param {number} sessionWpm
 * @param {number} avgDailyMinutes - 14-day history average (default 30)
 * @param {Date|string} now - reference date
 * @returns {{ minutesLeft: number, daysLeft: number, finishDate: string, finishDateIso: string }}
 */
export function finishPrediction(remainingWords, sessionWpm, avgDailyMinutes = DEFAULT_AVG_DAILY_MINUTES, now = new Date()) {
  const mins = minutesLeft(remainingWords, sessionWpm);
  const daily = avgDailyMinutes > 0 ? avgDailyMinutes : DEFAULT_AVG_DAILY_MINUTES;
  const days = Math.ceil(mins / daily);
  const base = new Date(now);
  // Use UTC date arithmetic for determinism in the golden vector.
  const finish = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + days, base.getUTCHours(), base.getUTCMinutes(), 0, 0));
  const finishDateIso = finish.toISOString().slice(0, 10); // YYYY-MM-DD
  return {
    minutesLeft: mins,
    daysLeft: days,
    finishDate: finishDateIso,
    finishDateIso,
  };
}

/**
 * Convenience: full pace report.
 * @param {number[]} buckets - 5-min bucket WPM values
 * @param {number} remainingWords
 * @param {{ avgDailyMinutes?: number, now?: Date|string }} [opts]
 */
export function paceReport(buckets, remainingWords, opts = {}) {
  const stats = sessionStats(buckets);
  const pred = finishPrediction(
    remainingWords,
    stats.sessionWpm,
    opts.avgDailyMinutes ?? DEFAULT_AVG_DAILY_MINUTES,
    opts.now ?? new Date(),
  );
  return {
    buckets: [...buckets],
    ema: stats.ema,
    slope: stats.slope,
    sessionWpm: stats.sessionWpm,
    remainingWords,
    minutesLeft: pred.minutesLeft,
    minutesLeftFormatted: formatMinutes(pred.minutesLeft),
    avgDailyMinutes: opts.avgDailyMinutes ?? DEFAULT_AVG_DAILY_MINUTES,
    daysLeft: pred.daysLeft,
    finishDate: pred.finishDate,
  };
}

/**
 * Golden vector from the spec.
 */
export const GOLDEN_PACE_BUCKETS = Object.freeze([180, 200, 190, 220, 210, 230]);
export const GOLDEN_PACE_REMAINING_WORDS = 48000;
export const GOLDEN_PACE_AVG_DAILY_MINUTES = 45;
export const GOLDEN_PACE_NOW = '2025-01-06T20:00:00Z';

export function paceGolden() {
  return paceReport(GOLDEN_PACE_BUCKETS, GOLDEN_PACE_REMAINING_WORDS, {
    avgDailyMinutes: GOLDEN_PACE_AVG_DAILY_MINUTES,
    now: new Date(GOLDEN_PACE_NOW),
  });
}
