// Zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level L, Versions 1-6)
// Built for crisp vector rendering on CR80 card backs, mobile Share modals, and 600 DPI print exports.

const VERSION_SPECS = [
  null,
  { size: 21, dataBytes: 19, ecBytes: 7, blocks: 1, align: [] },
  { size: 25, dataBytes: 34, ecBytes: 10, blocks: 1, align: [6, 18] },
  { size: 29, dataBytes: 55, ecBytes: 15, blocks: 1, align: [6, 22] },
  { size: 33, dataBytes: 80, ecBytes: 20, blocks: 1, align: [6, 26] },
  { size: 37, dataBytes: 108, ecBytes: 26, blocks: 1, align: [6, 30] },
  { size: 41, dataBytes: 136, ecBytes: 18, blocks: 2, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const lead = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], lead);
    }
    rem[ecLen - 1] = gfMul(gen[ecLen], lead);
  }
  return rem;
}

function encodeCodewords(text) {
  const utf8 = new TextEncoder().encode(text);
  let ver = 1;
  while (ver <= 6 && utf8.length + 2 > VERSION_SPECS[ver].dataBytes) {
    ver++;
  }
  if (ver > 6) {
    return encodeCodewords(text.slice(0, 130));
  }
  const spec = VERSION_SPECS[ver];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  // Byte mode indicator (0100) + 8-bit character count (for V1-9)
  pushBits(0b0100, 4);
  pushBits(utf8.length, 8);
  for (const b of utf8) pushBits(b, 8);

  const maxBits = spec.dataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    data[i] = byte;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataBytes; i++, p++) {
    data[i] = pads[p & 1];
  }

  if (spec.blocks === 1) {
    const ec = rsRemainder(data, spec.ecBytes);
    const out = new Uint8Array(data.length + ec.length);
    out.set(data, 0);
    out.set(ec, data.length);
    return { ver, spec, codewords: out };
  }

  // 2 equal blocks for Version 6 Level L (68 data + 18 ec each)
  const blockLen = spec.dataBytes / 2;
  const b0 = data.slice(0, blockLen);
  const b1 = data.slice(blockLen);
  const e0 = rsRemainder(b0, spec.ecBytes);
  const e1 = rsRemainder(b1, spec.ecBytes);
  const out = new Uint8Array(spec.dataBytes + spec.ecBytes * 2);
  let idx = 0;
  for (let i = 0; i < blockLen; i++) {
    out[idx++] = b0[i];
    out[idx++] = b1[i];
  }
  for (let i = 0; i < spec.ecBytes; i++) {
    out[idx++] = e0[i];
    out[idx++] = e1[i];
  }
  return { ver, spec, codewords: out };
}

function formatBits(ecIndicators, mask) {
  const data = (ecIndicators << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function buildBaseMatrix(spec) {
  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Uint8Array(n));
  const reserved = Array.from({ length: n }, () => new Uint8Array(n));

  const setModule = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inOuter && (onBorder || inCore));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const coords = spec.align;
  for (const r of coords) {
    for (const c of coords) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info zones + dark module
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][n - 1 - i] = 1;
    reserved[n - 1 - i][8] = 1;
  }
  setModule(n - 8, 8, true);

  return { grid, reserved };
}

function writeFormatInfo(grid, n, mask) {
  // ECC Level L indicator = 0b01
  const fmt = formatBits(0b01, mask);
  const bit = (i) => (fmt >> i) & 1;

  const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let idx = 0; idx < 8; idx++) {
    grid[8][tlCols[idx]] = bit(14 - idx);
  }
  const tlRows = [7, 5, 4, 3, 2, 1, 0];
  for (let idx = 0; idx < 7; idx++) {
    grid[tlRows[idx]][8] = bit(6 - idx);
  }
  for (let idx = 0; idx < 7; idx++) {
    grid[n - 1 - idx][8] = bit(14 - idx);
  }
  for (let idx = 0; idx < 8; idx++) {
    grid[8][n - 8 + idx] = bit(7 - idx);
  }
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function scorePenalty(grid, n) {
  let score = 0;
  for (let r = 0; r < n; r++) {
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < n; c++) {
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runLen = 1;
      }
    }
  }
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  return score;
}

export function generateQrMatrix(text) {
  const { spec, codewords } = encodeCodewords(text || "https://dbcard.page");
  const n = spec.size;
  const { grid: base, reserved } = buildBaseMatrix(spec);

  // Place data bits in 2-column upward/downward zig-zag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (reserved[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        base[r][c] = bit;
      }
    }
    upward = !upward;
  }

  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => Uint8Array.from(row));
    const fn = MASK_FNS[mask];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!reserved[r][c] && fn(r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, n, mask);
    const s = scorePenalty(candidate, n);
    if (s < bestScore) {
      bestScore = s;
      bestGrid = candidate;
    }
  }

  return bestGrid;
}

export function renderQrSvg(text, { dark = "#111111", light = "transparent", margin = 2 } = {}) {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const total = n + margin * 2;
  let path = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        path += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  const bg = light && light !== "transparent" ? `<rect width="${total}" height="${total}" fill="${light}" rx="2"/>` : "";
  return `<svg viewBox="0 0 ${total} ${total}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="QR Code">${bg}<path fill="${dark}" d="${path}"/></svg>`;
}
