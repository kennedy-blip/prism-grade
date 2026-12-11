/**
 * Minimal QR Code (byte mode, versions 1-10, ECC level M) SVG generator.
 * Vendored-style pure JS utility (no deps). Good enough for URLs and share codes.
 *
 * Based on the public QR standard structure. Implements:
 * - byte mode encoding
 * - versions 1-10 auto selection
 * - ECC level M
 * - mask pattern evaluation (0-7)
 * - SVG output
 */

// GF(256) math for Reed-Solomon (primitive polynomial 0x11d)
const GF256_EXP = new Uint8Array(512);
const GF256_LOG = new Uint8Array(256);
(function initGF() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF256_EXP[i] = x;
    GF256_LOG[x] = i;
    x <<= 1;
    if (x & 256) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF256_EXP[i] = GF256_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF256_EXP[GF256_LOG[a] + GF256_LOG[b]];
}

function rsGeneratorPoly(nsym) {
  let g = [1];
  for (let i = 0; i < nsym; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= gfMul(g[j], GF256_EXP[i]);
    }
    g = next;
  }
  return g;
}

function rsEncode(data, nsym) {
  const gen = rsGeneratorPoly(nsym);
  const res = new Array(nsym).fill(0);
  for (const b of data) {
    const factor = b ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < gen.length - 1; i++) {
      res[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return res;
}

// Version/ECC tables for Level M, versions 1-10
// [totalCodewords, eccCodewordsPerBlock, numBlocksG1, dataCodewordsG1, numBlocksG2, dataCodewordsG2]
const VERSIONS = [
  null,
  { ver: 1,  size: 21,  total: 26,  eccPerBlock: 10, groups: [{ blocks: 1, data: 16 }] },
  { ver: 2,  size: 25,  total: 44,  eccPerBlock: 16, groups: [{ blocks: 1, data: 28 }] },
  { ver: 3,  size: 29,  total: 70,  eccPerBlock: 26, groups: [{ blocks: 1, data: 44 }] },
  { ver: 4,  size: 33,  total: 100, eccPerBlock: 18, groups: [{ blocks: 2, data: 32 }] },
  { ver: 5,  size: 37,  total: 134, eccPerBlock: 24, groups: [{ blocks: 2, data: 43 }] },
  { ver: 6,  size: 41,  total: 172, eccPerBlock: 16, groups: [{ blocks: 4, data: 27 }] },
  { ver: 7,  size: 45,  total: 196, eccPerBlock: 18, groups: [{ blocks: 4, data: 31 }] },
  { ver: 8,  size: 49,  total: 242, eccPerBlock: 22, groups: [{ blocks: 2, data: 41 }, { blocks: 2, data: 42 }] },
  { ver: 9,  size: 53,  total: 292, eccPerBlock: 22, groups: [{ blocks: 3, data: 33 }, { blocks: 2, data: 34 }] },
  { ver: 10, size: 57,  total: 346, eccPerBlock: 26, groups: [{ blocks: 4, data: 43 }, { blocks: 1, data: 44 }] },
];

function totalDataCodewords(v) {
  return v.groups.reduce((s, g) => s + g.blocks * g.data, 0);
}

function chooseVersion(byteLen) {
  // Byte mode overhead: 4 (mode) + count bits + data
  for (let ver = 1; ver <= 10; ver++) {
    const v = VERSIONS[ver];
    const countBits = ver <= 9 ? 8 : 16;
    const capacityBits = totalDataCodewords(v) * 8;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= capacityBits) return v;
  }
  return null;
}

function pushBits(arr, value, len) {
  for (let i = len - 1; i >= 0; i--) {
    arr.push((value >>> i) & 1);
  }
}

function encodeData(bytes, version) {
  const v = VERSIONS[version];
  const countBits = version <= 9 ? 8 : 16;
  const totalDataBits = totalDataCodewords(v) * 8;
  const bits = [];
  // Mode: byte = 0100
  pushBits(bits, 0b0100, 4);
  // Character count
  pushBits(bits, bytes.length, countBits);
  // Data
  for (const b of bytes) pushBits(bits, b, 8);
  // Terminator
  const term = Math.min(4, totalDataBits - bits.length);
  pushBits(bits, 0, term);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);
  // Pad bytes 0xEC, 0x11 alternating
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < totalDataBits) {
    pushBits(bits, padBytes[pi % 2], 8);
    pi++;
  }
  // Convert to bytes
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | (bits[i + j] || 0);
    out.push(val);
  }
  return out;
}

function makeBlocks(dataCodewords, version) {
  const v = VERSIONS[version];
  const blocks = [];
  let offset = 0;
  for (const g of v.groups) {
    for (let i = 0; i < g.blocks; i++) {
      const d = dataCodewords.slice(offset, offset + g.data);
      offset += g.data;
      blocks.push({ data: d, ecc: rsEncode(d, v.eccPerBlock) });
    }
  }
  return { blocks, eccPerBlock: v.eccPerBlock };
}

function interleave(blocksInfo) {
  const { blocks, eccPerBlock } = blocksInfo;
  const result = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) {
      if (i < b.data.length) result.push(b.data[i]);
    }
  }
  for (let i = 0; i < eccPerBlock; i++) {
    for (const b of blocks) {
      if (i < b.ecc.length) result.push(b.ecc[i]);
    }
  }
  return result;
}

// ---------- Matrix ----------

function createMatrix(size) {
  const m = [];
  for (let y = 0; y < size; y++) {
    m.push(new Array(size).fill(null)); // null = unset
  }
  return m;
}

function setModule(m, y, x, val, reserved = false) {
  const size = m.length;
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  m[y][x] = { val: !!val, reserved };
}

function placeFinder(m, y, x) {
  for (let dy = -1; dy <= 7; dy++) {
    for (let dx = -1; dx <= 7; dx++) {
      const yy = y + dy;
      const xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= m.length || xx >= m.length) continue;
      let on = false;
      const inOuter = dy === -1 || dy === 7 || dx === -1 || dx === 7;
      const inBorder = dy === 0 || dy === 6 || dx === 0 || dx === 6;
      const inInner = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
      if (inOuter) on = false; // separator
      else if (inBorder || inInner) on = true;
      else on = false;
      setModule(m, yy, xx, on, true);
    }
  }
}

function placeTiming(m) {
  const size = m.length;
  for (let i = 8; i < size - 8; i++) {
    const on = i % 2 === 0;
    if (m[6][i] === null) setModule(m, 6, i, on, true);
    if (m[i][6] === null) setModule(m, i, 6, on, true);
  }
}

function placeAlignment(m, version) {
  if (version < 2) return;
  const table = {
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
  };
  const coords = table[version] || [];
  for (const cy of coords) {
    for (const cx of coords) {
      // Skip if overlaps finder
      if (cy <= 8 && cx <= 8) continue;
      if (cy <= 8 && cx >= m.length - 8) continue;
      if (cy >= m.length - 8 && cx <= 8) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const on = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
          setModule(m, cy + dy, cx + dx, on, true);
        }
      }
    }
  }
}

function reserveFormatInfo(m) {
  const size = m.length;
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      if (m[8][i] === null) setModule(m, 8, i, false, true);
      if (m[i][8] === null) setModule(m, i, 8, false, true);
    }
  }
  for (let i = 0; i < 8; i++) {
    const x = size - 1 - i;
    if (m[8][x] === null) setModule(m, 8, x, false, true);
    const y = size - 1 - i;
    if (m[y][8] === null) setModule(m, y, 8, false, true);
  }
  // Dark module
  setModule(m, size - 8, 8, true, true);
}

function placeData(m, codewords) {
  const size = m.length;
  let bitIndex = 0;
  let dir = -1;
  let col = size - 1;
  // Skip timing column
  const getBit = () => {
    const byteIndex = Math.floor(bitIndex / 8);
    const bitInByte = 7 - (bitIndex % 8);
    bitIndex++;
    if (byteIndex >= codewords.length) return 0;
    return (codewords[byteIndex] >>> bitInByte) & 1;
  };

  while (col > 0) {
    if (col === 6) col--; // skip timing column
    for (let i = 0; i < size; i++) {
      const row = dir === -1 ? (size - 1 - i) : i;
      for (let dx = 0; dx < 2; dx++) {
        const x = col - dx;
        if (x < 0) continue;
        if (m[row][x] !== null) continue;
        const bit = getBit();
        m[row][x] = { val: !!bit, reserved: false };
      }
    }
    col -= 2;
    dir *= -1;
  }
}

function maskFn(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return false;
  }
}

function applyMask(m, mask) {
  const size = m.length;
  const out = m.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = out[y][x];
      if (!cell || cell.reserved) continue;
      if (maskFn(mask, y, x)) cell.val = !cell.val;
    }
  }
  return out;
}

function formatBits(mask) {
  // ECC level M = 00, mask = 3 bits
  const data = (0b00 << 3) | (mask & 0b111); // 5 bits
  // BCH(15,5)
  let bits = data << 10;
  const gen = 0x537; // 10100110111
  let b = bits;
  for (let i = 14; i >= 10; i--) {
    if ((b >>> i) & 1) b ^= gen << (i - 10);
  }
  const rem = b & ((1 << 10) - 1);
  let format = ((data << 10) | rem) ^ 0x5412;
  return format;
}

function placeFormat(m, mask) {
  const size = m.length;
  const fmt = formatBits(mask);
  const get = (i) => ((fmt >>> i) & 1) === 1;
  // Around top-left finder
  const positionsA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [y, x] = positionsA[i];
    setModule(m, y, x, get(14 - i), true);
  }
  // Other two edges
  const positionsB = [
    [8, size - 1], [8, size - 2], [8, size - 3], [8, size - 4], [8, size - 5], [8, size - 6], [8, size - 7],
    [size - 7, 8], [size - 6, 8], [size - 5, 8], [size - 4, 8], [size - 3, 8], [size - 2, 8], [size - 1, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [y, x] = positionsB[i];
    setModule(m, y, x, get(14 - i), true);
  }
}

function penalty(m) {
  const size = m.length;
  let score = 0;
  // Rule 1: runs
  for (let y = 0; y < size; y++) {
    let run = 1;
    for (let x = 1; x < size; x++) {
      if (m[y][x].val === m[y][x - 1].val) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let x = 0; x < size; x++) {
    let run = 1;
    for (let y = 1; y < size; y++) {
      if (m[y][x].val === m[y - 1][x].val) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = m[y][x].val;
      if (m[y][x + 1].val === v && m[y + 1][x].val === v && m[y + 1][x + 1].val === v) score += 3;
    }
  }
  // Rule 3: finder-like patterns
  const pat1 = [true, false, true, true, true, false, true, false, false, false, false];
  const pat2 = [false, false, false, false, true, false, true, true, true, false, true];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x <= size - 11; x++) {
      let ok1 = true; let ok2 = true;
      for (let k = 0; k < 11; k++) {
        if (m[y][x + k].val !== pat1[k]) ok1 = false;
        if (m[y][x + k].val !== pat2[k]) ok2 = false;
      }
      if (ok1) score += 40;
      if (ok2) score += 40;
    }
  }
  for (let x = 0; x < size; x++) {
    for (let y = 0; y <= size - 11; y++) {
      let ok1 = true; let ok2 = true;
      for (let k = 0; k < 11; k++) {
        if (m[y + k][x].val !== pat1[k]) ok1 = false;
        if (m[y + k][x].val !== pat2[k]) ok2 = false;
      }
      if (ok1) score += 40;
      if (ok2) score += 40;
    }
  }
  // Rule 4: dark ratio
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (m[y][x].val) dark++;
  const total = size * size;
  const pct = (dark * 100) / total;
  const k = Math.floor(Math.abs(pct - 50) / 5);
  score += k * 10;
  return score;
}

function buildMatrix(codewords, version) {
  const size = VERSIONS[version].size;
  const base = createMatrix(size);
  placeFinder(base, 0, 0);
  placeFinder(base, 0, size - 7);
  placeFinder(base, size - 7, 0);
  placeTiming(base);
  placeAlignment(base, version);
  reserveFormatInfo(base);
  placeData(base, codewords);

  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const masked = applyMask(base, mask);
    placeFormat(masked, mask);
    const s = penalty(masked);
    if (s < bestScore) {
      bestScore = s;
      best = masked;
    }
  }
  return best;
}

export function makeQrMatrix(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  const version = chooseVersion(bytes.length);
  if (!version) {
    throw new Error('QR: input too long for supported versions (1-10, ECC M)');
  }
  const data = encodeData(bytes, version.ver);
  const blocks = makeBlocks(data, version.ver);
  const codewords = interleave(blocks);
  return buildMatrix(codewords, version.ver);
}

export function qrToSvg(text, options = {}) {
  const matrix = makeQrMatrix(text);
  const size = matrix.length;
  const cell = options.cellSize || 4;
  const margin = options.margin ?? 4;
  const fg = options.fg || '#1a1816';
  const bg = options.bg || '#ffffff';
  const dim = (size + margin * 2) * cell;

  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (matrix[y][x] && matrix[y][x].val) {
        path += `M${(x + margin) * cell},${(y + margin) * cell}h${cell}v${cell}h-${cell}z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" shape-rendering="crispEdges">
  <rect width="${dim}" height="${dim}" fill="${bg}"/>
  <path d="${path}" fill="${fg}"/>
</svg>`;
}

export function qrToDataUrl(text, options = {}) {
  const svg = qrToSvg(text, options);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
