// A procedural surface for the selected planet, drawn once per planet:
// continents and seas, bands on gas giants, lava cracks on volcanic worlds.
import * as THREE from 'three';
import { rng } from '../game/rng.js';

function noise3(seed) {
  const r = rng(seed);
  const perm = new Uint8Array(512), grad = new Float32Array(256);
  for (let i = 0; i < 256; i++) { perm[i] = i; grad[i] = r() * 2 - 1; }
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const fade = (t) => t * t * (3 - 2 * t);
  const h = (x, y, z) => grad[perm[perm[perm[x & 255] + (y & 255)] + (z & 255)]];
  const n = (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const fx = fade(x - X), fy = fade(y - Y), fz = fade(z - Z);
    const l = (a, b, t) => a + (b - a) * t;
    return l(
      l(l(h(X, Y, Z), h(X + 1, Y, Z), fx), l(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), fx), fy),
      l(l(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), fx), l(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), fx), fy), fz);
  };
  return (x, y, z, oct = 5) => { let a = 0, f = 1, amp = 0.5; for (let i = 0; i < oct; i++) { a += amp * n(x * f, y * f, z * f); f *= 2.03; amp *= 0.5; } return a; };
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
function ramp(stops, v) {
  if (v <= stops[0][0]) return hex(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) { const t = (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]); return mix(hex(stops[i - 1][1]), hex(stops[i][1]), t); }
  }
  return hex(stops[stops.length - 1][1]);
}

const PALETTES = {
  terran: [[-1, 0x0b2a66], [-0.02, 0x1d5fb8], [0.02, 0xd8c690], [0.08, 0x3d8a3a], [0.22, 0x5d6b35], [0.32, 0x8a8a8a], [0.4, 0xffffff]],
  ocean: [[-1, 0x06204d], [0.12, 0x1a5bbf], [0.16, 0xe2d4a0], [0.22, 0x3c9a4a], [1, 0x2f6a35]],
  jungle: [[-1, 0x123d22], [-0.1, 0x1f6b31], [0.05, 0x2f8f3c], [0.2, 0x5aa83c], [0.35, 0x8a7d43]],
  desert: [[-1, 0x8a5a2b], [-0.1, 0xc28a4a], [0.1, 0xe2b26c], [0.25, 0xf2d39a], [0.4, 0xa86a3a]],
  arctic: [[-1, 0x7ea7c8], [-0.05, 0xbcd8ea], [0.1, 0xf2f8ff], [0.3, 0xffffff]],
  barren: [[-1, 0x3c3a38], [-0.1, 0x6a6662], [0.1, 0x8f8a84], [0.3, 0xb0aaa2]],
  gasgiant: [[-1, 0x8a5a33], [-0.3, 0xc8925a], [0, 0xf0d2a2], [0.3, 0xb87a48], [1, 0xfff0d0]],
  toxic: [[-1, 0x3d4a10], [-0.1, 0x7a9a1a], [0.1, 0xc8e03a], [0.3, 0xeef7a0]],
  volcanic: [[-1, 0x140b08], [0.1, 0x2a1a14], [0.3, 0x4a2a1a]],
  molten: [[-1, 0x2a0830], [0, 0x6a1a6a], [0.2, 0xff4df0], [0.35, 0xffd0ff]],
};

export function planetTexture(gp) {
  const W = 256, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const n = noise3(`tex-${gp.id}-${gp.name}`);
  const pal = PALETTES[gp.type] || PALETTES.barren;
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI;
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * Math.PI * 2;
      const px = Math.cos(lat) * Math.cos(lon) * 1.6, py = Math.sin(lat) * 1.6, pz = Math.cos(lat) * Math.sin(lon) * 1.6;
      let v;
      let col;
      if (gp.type === 'gasgiant') {
        v = Math.sin(lat * 9 + n(px, py * 0.3, pz, 3) * 3) * 0.6 + n(px * 2, py * 6, pz * 2, 3) * 0.5;
        col = ramp(pal, v);
      } else if (gp.type === 'volcanic' || gp.type === 'molten') {
        v = n(px, py, pz);
        const crack = 1 - Math.min(1, Math.abs(n(px * 2.2, py * 2.2, pz * 2.2, 4)) * 9);
        col = ramp(pal, v);
        const hot = gp.type === 'volcanic' ? [255, 110, 30] : [255, 120, 250];
        col = mix(col, hot, Math.max(0, crack) * 0.9);
      } else {
        v = n(px, py, pz);
        if (gp.type === 'terran' || gp.type === 'arctic') v += Math.max(0, Math.abs(lat) - 1.15) * (gp.type === 'arctic' ? 0.4 : 1.6);
        col = ramp(pal, v);
      }
      const i = (y * W + x) * 4;
      img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
