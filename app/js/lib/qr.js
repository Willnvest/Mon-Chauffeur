// Générateur de QR Code autonome (mode octet, correction M, versions 1 à 10).
// Aucun service externe : le code est calculé sur le téléphone.

const EC_M = { // version: [codewords EC par bloc, [[nb blocs, octets de données], ...]]
  1: [10, [[1, 16]]], 2: [16, [[1, 28]]], 3: [26, [[1, 44]]], 4: [18, [[2, 32]]],
  5: [24, [[2, 43]]], 6: [16, [[4, 27]]], 7: [18, [[4, 31]]], 8: [22, [[2, 38], [2, 39]]],
  9: [22, [[3, 36], [2, 37]]], 10: [26, [[4, 43], [1, 44]]],
};
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

// --- Reed-Solomon sur GF(256), polynôme 0x11D ---
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsGenerator(n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]); }
    g = next;
  }
  return g;
}
function rsRemainder(data, n) {
  const gen = rsGenerator(n), res = new Array(n).fill(0);
  for (const b of data) {
    const f = b ^ res.shift(); res.push(0);
    for (let i = 0; i < n; i++) res[i] ^= mul(gen[i + 1], f);
  }
  return res;
}

function utf8(str) { return Array.from(new TextEncoder().encode(str)); }

function chooseVersion(len) {
  for (let v = 1; v <= 10; v++) {
    const [, groups] = EC_M[v];
    const cap = groups.reduce((s, [n, d]) => s + n * d, 0);
    const bits = 4 + (v < 10 ? 8 : 16) + len * 8;
    if (bits <= cap * 8) return v;
  }
  throw new Error('Texte trop long pour le QR code');
}

function buildCodewords(bytes, v) {
  const [ecLen, groups] = EC_M[v];
  const dataCap = groups.reduce((s, [n, d]) => s + n * d, 0);
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(0b0100, 4); push(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach((b) => push(b, 8));
  push(0, Math.min(4, dataCap * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < dataCap; pad ^= 0xec ^ 0x11) data.push(pad);
  // découpage en blocs + correction d'erreurs, puis entrelacement
  const blocks = []; let k = 0;
  for (const [n, d] of groups) for (let i = 0; i < n; i++) { const blk = data.slice(k, k + d); k += d; blocks.push({ d: blk, e: rsRemainder(blk, ecLen) }); }
  const out = [];
  const maxD = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.e[i]);
  return out;
}

function bch(value, poly, polyLen) {
  let v = value << (polyLen - 1);
  const top = 1 << (polyLen - 1);
  for (let i = 31; i >= polyLen - 1; i--) if (v & (1 << i)) v ^= poly << (i - (polyLen - 1));
  return (value << (polyLen - 1)) | v;
  // note : top conservé pour lisibilité
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(m) {
  const n = m.length; let p = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      let run = 1;
      for (let j = 1; j < n; j++) {
        const a = pass ? m[j][i] : m[i][j], b = pass ? m[j - 1][i] : m[i][j - 1];
        if (a === b) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
      }
      const line = [];
      for (let j = 0; j < n; j++) line.push(pass ? m[j][i] : m[i][j]);
      const s = line.map((x) => (x ? 1 : 0)).join('');
      p += 40 * ((s.match(/(?=10111010000)/g) || []).length + (s.match(/(?=00001011101)/g) || []).length);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
    const c = m[i][j]; if (c === m[i + 1][j] && c === m[i][j + 1] && c === m[i + 1][j + 1]) p += 3;
  }
  let dark = 0; m.forEach((row) => row.forEach((x) => { if (x) dark++; }));
  p += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  return p;
}

export function qrMatrix(text) {
  const bytes = utf8(text);
  const v = chooseVersion(bytes.length);
  const n = 17 + 4 * v;
  const base = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (r, c, val) => { base[r][c] = val; fixed[r][c] = true; };

  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const rr = r0 + r, cc = c0 + c;
      if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
      const inRing = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6);
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      set(rr, cc, inRing || inCore);
    }
  };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const al = ALIGN[v];
  for (const r of al) for (const c of al) {
    if ((r === 6 && c === 6) || (r === 6 && c === al[al.length - 1]) || (r === al[al.length - 1] && c === 6)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++)
      set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  // zones réservées (format + version), module sombre
  for (let i = 0; i < 9; i++) { if (!fixed[8][i]) set(8, i, false); if (!fixed[i][8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { set(8, n - 1 - i, false); set(n - 1 - i, 8, false); }
  set(n - 8, 8, true);
  if (v >= 7) {
    const vi = bch(v, 0x1f25, 13);
    for (let i = 0; i < 18; i++) {
      const bit = ((vi >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = (i % 3) + n - 11;
      set(a, b, bit); set(b, a, bit);
    }
  }
  // placement des données en zigzag
  const cw = buildCodewords(bytes, v);
  const bits = []; cw.forEach((b) => { for (let i = 7; i >= 0; i--) bits.push((b >>> i) & 1); });
  let idx = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const c = right - j;
      const upward = ((right + 1) & 2) === 0;
      const r = upward ? n - 1 - vert : vert;
      if (!fixed[r][c]) { base[r][c] = idx < bits.length ? bits[idx] === 1 : false; idx++; }
    }
  }
  // choix du meilleur masque
  let best = null, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = base.map((row, r) => row.map((val, c) => (fixed[r][c] ? val : val !== MASKS[mask](r, c))));
    const fmt = bch((0b00 << 3) | mask, 0x537, 11) ^ 0x5412; // niveau M = 00
    for (let i = 0; i < 15; i++) {
      const bit = ((fmt >>> i) & 1) === 1;
      // première copie (autour du repère haut-gauche)
      if (i < 6) m[i][8] = bit; else if (i === 6) m[7][8] = bit; else if (i === 7) m[8][8] = bit;
      else if (i === 8) m[8][7] = bit; else m[8][14 - i] = bit;
      // seconde copie (bas-gauche et haut-droite)
      if (i < 8) m[8][n - 1 - i] = bit; else m[n - 15 + i][8] = bit;
    }
    m[n - 8][8] = true;
    const score = penalty(m);
    if (score < bestScore) { bestScore = score; best = m; }
  }
  return best;
}

export function qrSvg(text, { size = 256, margin = 4, dark = '#0f1729', light = '#ffffff' } = {}) {
  const m = qrMatrix(text);
  const n = m.length + margin * 2;
  let path = '';
  m.forEach((row, r) => row.forEach((on, c) => { if (on) path += `M${c + margin} ${r + margin}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}
