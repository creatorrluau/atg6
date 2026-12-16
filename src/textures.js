// All textures are generated procedurally on canvases — no image assets needed.
import * as THREE from 'three';
import { mulberry32 } from './util.js';

function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function toTex(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
const c255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

// Tileable value noise (fbm), returns Float32Array in [0,1].
export function tileNoise(size, baseFreq, octaves, seed, persistence = 0.5) {
  const rng = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1, total = 0, freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    const lat = new Float32Array(freq * freq);
    for (let i = 0; i < lat.length; i++) lat[i] = rng();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * freq, y0 = Math.floor(fy), ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const ya = y0 % freq, yb = (y0 + 1) % freq;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * freq, x0 = Math.floor(fx), tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const xa = x0 % freq, xb = (x0 + 1) % freq;
        const a = lat[ya * freq + xa], b = lat[ya * freq + xb];
        const c = lat[yb * freq + xa], d = lat[yb * freq + xb];
        out[y * size + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
    total += amp; amp *= persistence; freq *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function noiseTexture(size, base, amp, seed, freq = 8, oct = 4, speckle = 0) {
  const c = makeCanvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size), d = img.data;
  const n = tileNoise(size, freq, oct, seed);
  const rng = mulberry32(seed + 7);
  for (let i = 0; i < size * size; i++) {
    const v = (n[i] - 0.5) * amp + (rng() - 0.5) * speckle;
    d[i * 4] = c255(base[0] + v); d[i * 4 + 1] = c255(base[1] + v); d[i * 4 + 2] = c255(base[2] + v); d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- Roads ----------
export function roadTexture() {
  // u: across road (16 m) ; v: along road (one tile = 16 m)
  const S = 512;
  const c = noiseTexture(S, [62, 64, 68], 26, 11, 16, 5, 22);
  const ctx = c.getContext('2d');
  const px = S / 16; // px per metre
  // tyre wear darker strips
  ctx.fillStyle = 'rgba(20,20,22,0.18)';
  for (const lane of [1.75, 5.25]) for (const s of [-1, 1]) for (const w of [-0.8, 0.8]) {
    ctx.fillRect((8 + s * lane + w) * px - 10, 0, 20, S);
  }
  // edge lines
  ctx.fillStyle = '#d8d8d0';
  ctx.fillRect(0.5 * px, 0, 0.15 * px, S);
  ctx.fillRect((16 - 0.65) * px, 0, 0.15 * px, S);
  // double yellow centre
  ctx.fillStyle = '#d9a920';
  ctx.fillRect((8 - 0.22) * px, 0, 0.13 * px, S);
  ctx.fillRect((8 + 0.09) * px, 0, 0.13 * px, S);
  // dashed lane dividers
  ctx.fillStyle = '#e0e0da';
  for (const x of [4.5, 11.5]) {
    for (let v = 0; v < 16; v += 8) ctx.fillRect((x - 0.07) * px, v * px, 0.14 * px, 3.5 * px);
  }
  // cracks / patches
  const rng = mulberry32(5);
  ctx.strokeStyle = 'rgba(25,25,25,0.5)'; ctx.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    let x = rng() * S, y = rng() * S; ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (rng() - 0.5) * 30; y += (rng() - 0.5) * 30; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  return toTex(c);
}

export function intersectionTexture() {
  const S = 512;
  const c = noiseTexture(S, [60, 62, 66], 26, 12, 16, 5, 22);
  const ctx = c.getContext('2d');
  const px = S / 16;
  ctx.fillStyle = '#e4e4de';
  // zebra crosswalks on all four sides, 2.6 m deep
  for (let k = 0.6; k < 15.4; k += 1.2) {
    ctx.fillRect(k * px, 0.2 * px, 0.6 * px, 2.6 * px);
    ctx.fillRect(k * px, (16 - 2.8) * px, 0.6 * px, 2.6 * px);
    ctx.fillRect(0.2 * px, k * px, 2.6 * px, 0.6 * px);
    ctx.fillRect((16 - 2.8) * px, k * px, 2.6 * px, 0.6 * px);
  }
  const t = toTex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function sidewalkTexture() {
  const S = 256;
  const c = noiseTexture(S, [176, 172, 164], 22, 21, 8, 4, 14);
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(90,88,84,0.55)'; ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * S / 4, 0); ctx.lineTo(i * S / 4, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * S / 4); ctx.lineTo(S, i * S / 4); ctx.stroke();
  }
  return toTex(c);
}

export function grassTexture() {
  const S = 256;
  const c = noiseTexture(S, [86, 122, 58], 60, 31, 8, 5, 30);
  return toTex(c);
}

export function groundDetailTexture() {
  // grayscale detail, multiplied by terrain vertex colours
  const S = 256;
  const c = noiseTexture(S, [205, 205, 205], 70, 41, 8, 5, 26);
  return toTex(c);
}

export function concreteTexture() {
  const S = 256;
  const c = noiseTexture(S, [150, 150, 148], 40, 51, 8, 5, 18);
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(60,60,60,0.35)'; ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, S - 2, S - 2);
  return toTex(c);
}

export function plazaTexture() {
  const S = 256;
  const c = noiseTexture(S, [196, 170, 140], 24, 61, 8, 4, 16);
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(120,96,70,0.6)'; ctx.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath(); ctx.moveTo(i * S / 8, 0); ctx.lineTo(i * S / 8, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * S / 8); ctx.lineTo(S, i * S / 8); ctx.stroke();
  }
  return toTex(c);
}

// ---------- Building facades ----------
// Each facade texture tile = 8 windows wide x 8 floors high.
export function facadeTextures(style, seed) {
  const S = 512, cell = S / 8;
  const rng = mulberry32(seed);
  const map = makeCanvas(S, S), em = makeCanvas(S, S);
  const m = map.getContext('2d'), e = em.getContext('2d');
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);

  const warm = ['#ffd9a0', '#ffe7b8', '#ffcf8a', '#fff1d6'];
  const cool = ['#d6ecff', '#c4e0ff', '#eaf4ff'];

  if (style === 'tower') {
    m.fillStyle = '#b8bec4'; m.fillRect(0, 0, S, S);
    for (let fy = 0; fy < 8; fy++) for (let fx = 0; fx < 8; fx++) {
      const x = fx * cell, y = fy * cell;
      const b = 0.75 + rng() * 0.4;
      const g = m.createLinearGradient(x, y, x + cell, y + cell);
      g.addColorStop(0, `rgb(${c255(48 * b)},${c255(72 * b)},${c255(92 * b)})`);
      g.addColorStop(0.55, `rgb(${c255(70 * b)},${c255(102 * b)},${c255(126 * b)})`);
      g.addColorStop(1, `rgb(${c255(36 * b)},${c255(54 * b)},${c255(72 * b)})`);
      m.fillStyle = g; m.fillRect(x + 3, y + 7, cell - 6, cell - 10);
      if (rng() < 0.33) {
        e.fillStyle = rng() < 0.7 ? warm[(rng() * 4) | 0] : cool[(rng() * 3) | 0];
        e.globalAlpha = 0.55 + rng() * 0.45;
        e.fillRect(x + 3, y + 7, cell - 6, cell - 10);
        if (rng() < 0.4) { e.fillStyle = '#000'; e.globalAlpha = 0.7; e.fillRect(x + 3, y + 7, cell - 6, (cell - 10) * rng() * 0.7); }
        e.globalAlpha = 1;
      }
    }
    // floor slabs
    m.fillStyle = 'rgba(70,74,80,0.85)';
    for (let fy = 0; fy < 8; fy++) m.fillRect(0, fy * cell, S, 6);
  } else if (style === 'deco' || style === 'house') {
    const base = makeNoiseBase(m, S, [236, 232, 224], 14, seed);
    void base;
    const ww = style === 'house' ? 0.5 : 0.46, wh = style === 'house' ? 0.5 : 0.58;
    for (let fy = 0; fy < 8; fy++) for (let fx = 0; fx < 8; fx++) {
      const x = fx * cell, y = fy * cell;
      const w = cell * ww, h = cell * wh, ox = x + (cell - w) / 2, oy = y + cell * 0.2;
      m.fillStyle = '#f6f4ef'; m.fillRect(ox - 4, oy - 4, w + 8, h + 8);
      const b = 0.8 + rng() * 0.35;
      m.fillStyle = `rgb(${c255(40 * b)},${c255(58 * b)},${c255(70 * b)})`;
      m.fillRect(ox, oy, w, h);
      m.fillStyle = 'rgba(255,255,255,0.15)'; m.fillRect(ox, oy, w, h * 0.35);
      m.fillStyle = '#f2f0ea'; m.fillRect(ox + w / 2 - 1.5, oy, 3, h);
      if (style === 'deco') { m.fillStyle = 'rgba(0,0,0,0.12)'; m.fillRect(x, y + cell * 0.86, cell, 4); }
      if (rng() < 0.36) {
        e.fillStyle = warm[(rng() * 4) | 0]; e.globalAlpha = 0.6 + rng() * 0.4;
        e.fillRect(ox, oy, w, h); e.globalAlpha = 1;
      }
    }
  } else if (style === 'warehouse') {
    const S2 = S;
    m.fillStyle = '#c9c9c4'; m.fillRect(0, 0, S2, S2);
    for (let x = 0; x < S2; x += 8) {
      const g = m.createLinearGradient(x, 0, x + 8, 0);
      g.addColorStop(0, '#a9aaa6'); g.addColorStop(0.5, '#e2e2de'); g.addColorStop(1, '#a3a4a0');
      m.fillStyle = g; m.fillRect(x, 0, 8, S2);
    }
    m.fillStyle = 'rgba(80,60,40,0.18)';
    for (let i = 0; i < 40; i++) m.fillRect(rng() * S2, rng() * S2, 2 + rng() * 6, 20 + rng() * 80);
    m.fillStyle = 'rgba(0,0,0,0.25)'; m.fillRect(0, S2 - 10, S2, 10);
  }
  const mapT = toTex(map), emT = toTex(em);
  return { map: mapT, emissive: emT };
}

function makeNoiseBase(ctx, S, base, amp, seed) {
  const img = ctx.createImageData(S, S), d = img.data;
  const n = tileNoise(S, 16, 3, seed);
  for (let i = 0; i < S * S; i++) {
    const v = (n[i] - 0.5) * amp;
    d[i * 4] = c255(base[0] + v); d[i * 4 + 1] = c255(base[1] + v); d[i * 4 + 2] = c255(base[2] + v); d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

// ---------- FX ----------
export function glowTexture(inner = 'rgba(255,240,200,1)', outer = 'rgba(255,200,120,0)') {
  const S = 128, c = makeCanvas(S, S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  return toTex(c, true, false);
}

export function waterNormalTexture() {
  const S = 256;
  const h = tileNoise(S, 8, 5, 77, 0.55);
  const c = makeCanvas(S, S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S), d = img.data;
  const k = 6.0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const l = h[y * S + ((x - 1 + S) % S)], r = h[y * S + ((x + 1) % S)];
    const u = h[((y - 1 + S) % S) * S + x], dn = h[((y + 1) % S) * S + x];
    let nx = (l - r) * k, ny = (u - dn) * k, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const i = (y * S + x) * 4;
    d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return toTex(c, false);
}

export function cloudTexture() {
  const S = 512;
  const n = tileNoise(S, 4, 6, 99, 0.55);
  const c = makeCanvas(S, S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S), d = img.data;
  for (let i = 0; i < S * S; i++) { const v = n[i] * 255; d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return toTex(c, false);
}

// Neon / signage text textures
export function signTexture(text, opts = {}) {
  const { color = '#ff4fa3', bg = null, font = 'bold 72px "Trebuchet MS", Arial', w = 512, h = 128, glow = true, border = false } = opts;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  if (border) { ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.strokeRect(8, 8, w - 16, h - 16); }
  ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 18; }
  ctx.fillStyle = color; ctx.fillText(text, w / 2, h / 2 + 4);
  if (glow) { ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.fillText(text, w / 2, h / 2 + 4); }
  return toTex(c, true, false);
}

// Billboard adverts for fictional brands
export function billboardTexture(kind) {
  const w = 1024, h = 512, c = makeCanvas(w, h), ctx = c.getContext('2d');
  const ads = {
    fizz: () => {
      const g = ctx.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#ff6a3d'); g.addColorStop(1, '#ffb347');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 170px Impact, Arial Black'; ctx.textAlign = 'left'; ctx.fillText('FIZZ!', 60, 250);
      ctx.font = 'bold 50px Arial'; ctx.fillText('Sunshine in a can.', 66, 330);
      ctx.fillStyle = '#2a9df4'; ctx.beginPath(); ctx.roundRect(720, 80, 180, 360, 40); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 46px Arial'; ctx.save(); ctx.translate(820, 270); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText('FIZZ!', 0, 16); ctx.restore();
    },
    lumen: () => {
      ctx.fillStyle = '#0d0f1a'; ctx.fillRect(0, 0, w, h);
      const g = ctx.createRadialGradient(780, 256, 10, 780, 256, 300); g.addColorStop(0, '#7b5cff'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff'; ctx.font = '300 120px Arial'; ctx.fillText('lumen', 60, 230);
      ctx.font = '40px Arial'; ctx.fillStyle = '#b9b3ff'; ctx.fillText('The phone that sees in the dark.', 64, 310);
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.roundRect(700, 60, 170, 390, 30); ctx.fill();
      ctx.fillStyle = '#5a46d9'; ctx.beginPath(); ctx.roundRect(712, 76, 146, 358, 22); ctx.fill();
    },
    coco: () => {
      const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#1ec8c8'); g.addColorStop(1, '#0a6f8c');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffe9b0'; ctx.font = 'italic bold 110px Georgia'; ctx.fillText('Capt. Coco', 50, 210);
      ctx.font = 'bold 60px Georgia'; ctx.fillText('Island Rum', 60, 300);
      ctx.font = '30px Arial'; ctx.fillStyle = '#e0fff8'; ctx.fillText('Drink responsibly. Port Solano, est. 1921', 64, 420);
    },
    savings: () => {
      ctx.fillStyle = '#f3efe6'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1b3a5c'; ctx.font = 'bold 96px Georgia'; ctx.fillText('SOLANO SAVINGS', 50, 200);
      ctx.fillStyle = '#c28a2c'; ctx.font = 'italic 54px Georgia'; ctx.fillText('Your money. Our sunshine.', 56, 300);
      ctx.fillStyle = '#1b3a5c'; ctx.fillRect(50, 360, 924, 10);
    },
    radio: () => {
      const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#ff2e88'); g.addColorStop(1, '#6a2cff');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 150px Impact, Arial Black'; ctx.fillText('NEON 88.1', 60, 260);
      ctx.font = 'bold 48px Arial'; ctx.fillText('Synth all night. Port Solano.', 66, 350);
    },
  };
  (ads[kind] || ads.fizz)();
  return toTex(c, true, false);
}
