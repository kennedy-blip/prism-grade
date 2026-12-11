/**
 * crdt.js — HLC + LWW registers for FolioTide.
 *
 * HLC (Hybrid Logical Clock): { wall, logical, node }
 * Comparison: wall, then logical, then node (lexicographic).
 *
 * LWW register: { value, hlc } — last writer wins per field.
 * Merge is deterministic across replicas.
 */

function nowMs() {
  return Date.now();
}

function randomNodeId() {
  // Stable-enough random node id for a single browser profile.
  // Persisted by the caller (settings store) so it stays stable across sessions.
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function createNodeId() {
  return randomNodeId();
}

/**
 * Create a new HLC state.
 * @param {string} nodeId
 */
export function createHlc(nodeId) {
  return { wall: 0, logical: 0, node: nodeId || createNodeId() };
}

/**
 * Tick the local HLC for a local event.
 * @param {{wall:number,logical:number,node:string}} hlc
 * @returns {{wall:number,logical:number,node:string}}
 */
export function tick(hlc) {
  const wall = nowMs();
  if (wall > hlc.wall) {
    return { wall, logical: 0, node: hlc.node };
  }
  return { wall: hlc.wall, logical: hlc.logical + 1, node: hlc.node };
}

/**
 * Receive/merge a remote HLC timestamp into local state.
 * @param {{wall:number,logical:number,node:string}} local
 * @param {{wall:number,logical:number,node:string}} remote
 * @returns {{wall:number,logical:number,node:string}}
 */
export function receive(local, remote) {
  const wall = nowMs();
  const maxWall = Math.max(wall, local.wall, remote.wall);
  let logical;
  if (maxWall === local.wall && maxWall === remote.wall) {
    logical = Math.max(local.logical, remote.logical) + 1;
  } else if (maxWall === local.wall) {
    logical = local.logical + 1;
  } else if (maxWall === remote.wall) {
    logical = remote.logical + 1;
  } else {
    logical = 0;
  }
  return { wall: maxWall, logical, node: local.node };
}

/**
 * Compare two HLC timestamps. Returns -1, 0, or 1.
 */
export function compareHlc(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.wall !== b.wall) return a.wall < b.wall ? -1 : 1;
  if (a.logical !== b.logical) return a.logical < b.logical ? -1 : 1;
  if (a.node === b.node) return 0;
  return a.node < b.node ? -1 : 1;
}

export function hlcIsNewer(a, b) {
  return compareHlc(a, b) > 0;
}

/**
 * Pack an HLC to a compact string for storage/debugging.
 */
export function packHlc(hlc) {
  return `${hlc.wall.toString(16).padStart(12, '0')}-${hlc.logical.toString(16).padStart(4, '0')}-${hlc.node}`;
}

/**
 * Unpack an HLC string.
 */
export function unpackHlc(str) {
  const parts = String(str || '').split('-');
  if (parts.length < 3) return null;
  const node = parts.slice(2).join('-');
  return {
    wall: parseInt(parts[0], 16) || 0,
    logical: parseInt(parts[1], 16) || 0,
    node,
  };
}

// ---------- LWW Register ----------

/**
 * Create an LWW register.
 */
export function lww(value, hlc) {
  return { value, hlc: { ...hlc } };
}

/**
 * Set an LWW register value (local write). Returns { register, hlc }.
 */
export function lwwSet(currentHlc, value) {
  const next = tick(currentHlc);
  return { register: lww(value, next), hlc: next };
}

/**
 * Merge two LWW registers. Returns the winner.
 */
export function lwwMerge(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return compareHlc(a.hlc, b.hlc) >= 0 ? a : b;
}

/**
 * Merge two objects with LWW registers per field.
 * fields: array of field names that are LWW registers.
 * Non-register fields are shallow-merged preferring `remote` when present.
 */
export function mergeLwwRecord(local, remote, registerFields) {
  if (!local) return remote ? { ...remote } : null;
  if (!remote) return { ...local };
  const out = { ...local, ...remote };
  for (const field of registerFields) {
    out[field] = lwwMerge(local[field], remote[field]);
  }
  return out;
}

/**
 * Get the plain value from an LWW register (or null).
 */
export function lwwValue(reg) {
  if (!reg) return null;
  return reg.value;
}

/**
 * Create an empty per-field LWW map for a record.
 */
export function lwwFields(fieldNames, hlc, values = {}) {
  const out = {};
  for (const name of fieldNames) {
    out[name] = lww(values[name] ?? null, hlc);
  }
  return out;
}
