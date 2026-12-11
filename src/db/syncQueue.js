/**
 * syncQueue.js — outbox with exponential backoff.
 *
 * Backoff: 0.5s → 30s cap, jittered.
 * The queue is local-first. "Sync" in this build means share-pack delivery /
 * import resolution; there is no remote server to push to by default.
 * The queue still tracks pending operations visibly and retries with backoff.
 */

import { getOutboxItems, updateOutboxItem, deleteOutboxItem, enqueueOutbox, getOutboxDepth } from './vault.js';

const BASE_MS = 500;
const CAP_MS = 30000;

export function backoffMs(retryCount) {
  const exp = Math.min(CAP_MS, BASE_MS * Math.pow(2, Math.max(0, retryCount)));
  // Jitter: 0.5x to 1.5x
  const jitter = 0.5 + Math.random();
  return Math.round(exp * jitter);
}

export function nextAttemptAt(retryCount, now = Date.now()) {
  return now + backoffMs(retryCount);
}

/**
 * Enqueue a share-pack or sync op.
 */
export async function queueOp({ kind, payload }) {
  return enqueueOutbox({ kind, payload });
}

/**
 * Process due outbox items with a handler.
 * handler(item) => { ok: boolean, error?: string }
 */
export async function processOutbox(handler) {
  const items = await getOutboxItems();
  const now = Date.now();
  const due = items.filter((i) => i.status === 'pending' && (i.nextAttemptAt || 0) <= now);
  const results = [];

  for (const item of due) {
    try {
      const res = await handler(item);
      if (res && res.ok) {
        item.status = 'done';
        item.completedAt = Date.now();
        item.lastError = null;
        await updateOutboxItem(item);
        // Optionally prune done items to keep store small.
        await deleteOutboxItem(item.seq);
        results.push({ seq: item.seq, ok: true });
      } else {
        item.retryCount = (item.retryCount || 0) + 1;
        item.nextAttemptAt = nextAttemptAt(item.retryCount, Date.now());
        item.lastError = (res && res.error) || 'unknown error';
        await updateOutboxItem(item);
        results.push({ seq: item.seq, ok: false, error: item.lastError, nextAttemptAt: item.nextAttemptAt });
      }
    } catch (e) {
      item.retryCount = (item.retryCount || 0) + 1;
      item.nextAttemptAt = nextAttemptAt(item.retryCount, Date.now());
      item.lastError = e?.message || String(e);
      await updateOutboxItem(item);
      results.push({ seq: item.seq, ok: false, error: item.lastError, nextAttemptAt: item.nextAttemptAt });
    }
  }

  return results;
}

export async function outboxDepth() {
  return getOutboxDepth();
}

export async function listOutbox() {
  const items = await getOutboxItems();
  return items.sort((a, b) => (a.seq || 0) - (b.seq || 0));
}
