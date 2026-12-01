// Builds a universe: 1000 planets in a spiralling disc. Planets grow harsher
// (and richer) towards the core. The 8 rim starts each get an identical,
// rotated copy of one neighbourhood, so no start is luckier than another.
// The server builds it once and publishes it; browsers read the published copy.
import { rng } from './rng.js';
import { PLANET_TYPES, TYPE_KEYS, PLANET_COUNT, RADIUS, GAP, MAX_PLAYERS } from './data.js';

const SYL_A = ['ka', 'vo', 'ri', 'tha', 'el', 'zan', 'mor', 'qui', 'sel', 'dra', 'nu', 'ox', 'pha', 'ly', 'ter', 'cor', 'ves', 'ara', 'in', 'gal', 'xe', 'hel', 'ul', 'bra', 'syn', 'ko', 'mi', 'ta', 'ze', 'rho'];
const SYL_B = ['ra', 'lon', 'dis', 'mir', 'vax', 'tos', 'nia', 'ber', 'ix', 'ka', 'phe', 'dor', 'nu', 'rel', 'sa', 'thys', 'gar', 'on', 'lia', 'ven', 'ta', 'mos', 'cia', 'quar', 'ys'];
const SUFFIX = ['', '', '', '', ' Prime', ' II', ' III', ' IV', ' Minor', ' Major', ' VII'];

function makeName(r, used) {
  for (let i = 0; i < 50; i++) {
    let n = r.pick(SYL_A) + r.pick(SYL_B);
    if (r() < 0.35) n += r.pick(SYL_B);
    n = n[0].toUpperCase() + n.slice(1) + r.pick(SUFFIX);
    if (!used.has(n)) { used.add(n); return n; }
  }
  const n = `Kepler-${used.size}`; used.add(n); return n;
}

// harshness 0..1 → a planet type
function typeFor(r, harsh) {
  const lvl = Math.max(0, Math.min(5, Math.floor(harsh * 6)));
  const tables = [
    [['terran', 4], ['ocean', 3], ['jungle', 3]],
    [['ocean', 3], ['jungle', 3], ['desert', 2], ['arctic', 2], ['terran', 1]],
    [['desert', 3], ['arctic', 3], ['barren', 3], ['gasgiant', 1]],
    [['barren', 3], ['gasgiant', 3], ['toxic', 2], ['arctic', 1]],
    [['toxic', 3], ['volcanic', 3], ['gasgiant', 2], ['barren', 1]],
    [['molten', 4], ['volcanic', 2], ['toxic', 2]],
  ];
  return r.weighted(tables[lvl]);
}

function makePlanet(r, id, x, y, type, harsh, used, opts = {}) {
  const T = PLANET_TYPES[type];
  const size = type === 'gasgiant' ? r.range(1.8, 2.6) : r.range(0.6, 1.6);
  const p = {
    id, x: +x.toFixed(2), y: +y.toFixed(2), h: +r.range(-3, 3).toFixed(2),
    type, size: +size.toFixed(2),
    rich: +(T.rich * r.range(0.85, 1.15)).toFixed(2),
    temp: Math.round(r.range(T.temp[0], T.temp[1])),
    name: makeName(r, used),
    harsh: +harsh.toFixed(3),
  };
  const nativeOk = ['terran', 'ocean', 'jungle', 'desert'].includes(type);
  const nativeChance = opts.natives ?? (nativeOk ? 0.1 + 0.25 * harsh : 0);
  if (nativeOk && r() < nativeChance) {
    p.natives = +(T.pop * p.size * r.range(0.25, 0.6)).toFixed(2);
    p.militia = { laser: 3 + Math.round(25 * harsh + r.range(0, 4)) };
    if (harsh > 0.35) p.militia.missile = Math.round(12 * harsh);
  }
  return p;
}

export function generateGalaxy(seed) {
  const r = rng(`voidreach-${seed}`);
  const used = new Set();
  const planets = [];
  const grid = new Map();
  const CELL = 8;
  const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  const tooClose = (x, y, min) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const q of grid.get(`${cx + i},${cy + j}`) || []) if ((q.x - x) ** 2 + (q.y - y) ** 2 < min * min) return true;
    }
    return false;
  };
  const add = (p) => { planets.push(p); const k = key(p.x, p.y); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); };

  // ---- one neighbourhood template, copied (rotated) to every start
  const template = [{ dx: 0, dy: 0, type: 'terran', home: true }];
  // each neighbour type sits in a set distance band (in gaps), so the first colony is always close
  const tplTypes = [['terran', 1.0, 1.35], ['ocean', 1.2, 2.0], ['jungle', 1.3, 2.2], ['desert', 1.4, 2.4], ['arctic', 1.4, 2.4], ['barren', 1.0, 2.2], ['gasgiant', 2.0, 3.0]];
  let guard = 0;
  while (template.length < 8 && guard++ < 20000) {
    const [type, lo, hi] = tplTypes[template.length - 1];
    const ang = r.range(0, Math.PI * 2), dist = r.range(GAP * lo, GAP * hi);
    const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist;
    if (dx > GAP * 1.2) continue; // keep the neighbourhood on the inward side or alongside, not off the rim
    if (template.some((t) => (t.dx - dx) ** 2 + (t.dy - dy) ** 2 < (GAP * 0.8) ** 2)) continue;
    template.push({ dx, dy, type });
  }
  // template x axis points outward (away from the core)
  const startR = RADIUS * 0.93;
  const base = r.range(0, Math.PI * 2);
  const tplRand = template.map(() => ({ size: r.range(0.8, 1.3), rich: r.range(0.95, 1.05), temp: r(), h: r.range(-2, 2) }));
  const natIdx = 2; // the jungle neighbour holds natives, at every start
  const starts = [];
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const a = base + (s * Math.PI * 2) / MAX_PLAYERS;
    const ux = Math.cos(a), uy = Math.sin(a), vx = -uy, vy = ux;
    const cx = ux * startR, cy = uy * startR;
    template.forEach((t, i) => {
      const x = cx + ux * t.dx + vx * t.dy, y = cy + uy * t.dx + vy * t.dy;
      const T = PLANET_TYPES[t.type];
      const tr = tplRand[i];
      const p = {
        id: planets.length, x: +x.toFixed(2), y: +y.toFixed(2), h: +tr.h.toFixed(2), type: t.type,
        size: +(t.type === 'gasgiant' ? 2.1 : t.home ? 1.15 : tr.size).toFixed(2),
        rich: +(T.rich * (t.home ? 1 : tr.rich)).toFixed(2),
        temp: Math.round(T.temp[0] + (T.temp[1] - T.temp[0]) * tr.temp),
        name: makeName(r, used), harsh: 0.05,
      };
      if (t.home) p.start = s;
      if (i === natIdx) { p.natives = +(T.pop * p.size * 0.35).toFixed(2); p.militia = { laser: 4 }; }
      add(p);
      if (t.home) starts.push(p.id);
    });
  }

  // ---- everything else: a spiral disc with a dense core
  const ARMS = 4, TWIST = 5.2;
  guard = 0;
  while (planets.length < PLANET_COUNT && guard++ < 400000) {
    const u = r();
    const rad = RADIUS * Math.pow(u, 0.62) * 0.985 + 4;
    const ang = r.range(0, Math.PI * 2);
    const armPhase = ang * ARMS / 2 - TWIST * (rad / RADIUS) * ARMS / 2;
    const arm = Math.cos(armPhase) ** 2;
    if (r() > 0.28 + 0.72 * arm ** 3) continue;
    const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad;
    if (tooClose(x, y, 4.6)) continue;
    // keep start neighbourhoods identical: nothing else within reach of a start's template
    if (starts.some((sid) => { const sp = planets[sid]; return (sp.x - x) ** 2 + (sp.y - y) ** 2 < (GAP * 4.2) ** 2; })) continue;
    const harsh = Math.max(0, Math.min(0.999, 1 - rad / RADIUS + r.range(-0.18, 0.18)));
    add(makePlanet(r, planets.length, x, y, typeFor(r, harsh), harsh, used));
  }
  return { seed, radius: RADIUS, gap: GAP, planets, starts, typeKeys: TYPE_KEYS };
}

// compact form for publishing (about 60 KB for 1000 planets)
export function packGalaxy(g) {
  return {
    seed: g.seed, radius: g.radius, gap: g.gap, starts: g.starts,
    p: g.planets.map((p) => [p.x, p.y, p.h, TYPE_KEYS.indexOf(p.type), p.size, p.rich, p.temp, p.name, p.harsh, p.natives || 0, p.militia ? (p.militia.laser || 0) : 0, p.militia ? (p.militia.missile || 0) : 0, p.start ?? -1]),
  };
}

export function unpackGalaxy(pk) {
  const planets = pk.p.map((a, id) => {
    const p = { id, x: a[0], y: a[1], h: a[2], type: TYPE_KEYS[a[3]], size: a[4], rich: a[5], temp: a[6], name: a[7], harsh: a[8] };
    if (a[9]) { p.natives = a[9]; p.militia = { laser: a[10] }; if (a[11]) p.militia.missile = a[11]; }
    if (a[12] >= 0) p.start = a[12];
    return p;
  });
  return { seed: pk.seed, radius: pk.radius, gap: pk.gap, starts: pk.starts, planets };
}
