// Formulas: costs, build times, production, population, travel and fuel.
// Pure functions shared by the server and the browser.
import {
  HOUR, MIN, PLANET_TYPES, BUILDINGS, TECHS, SHIPS, DEFENCES, GAP, TRAVEL_EXP, FUEL_K, MAX_LEVEL, RES, unitDef,
} from './data.js';

export const lvl = (obj, k) => (obj && obj[k]) || 0;
export const tech = (player, k) => lvl(player && player.tech, k);
const harshMul = (gp) => 1 + 0.1 * PLANET_TYPES[gp.type].hab;

// ---------------------------------------------------------------- buildings
export function buildingCost(k, level, gp) {
  const B = BUILDINGS[k];
  const m = Math.pow(B.grow, level - 1) * (gp ? harshMul(gp) : 1);
  return B.cost.map((c) => Math.round(c * m));
}
export function buildingTime(k, level, gp, player) {
  const B = BUILDINGS[k];
  return Math.round(B.min * MIN * Math.pow(1.5, level - 1) * Math.pow(0.92, tech(player, 'construction')) * (gp ? 1 + 0.12 * PLANET_TYPES[gp.type].hab : 1));
}
export const buildingMax = (k) => BUILDINGS[k].max || MAX_LEVEL;
export function buildingName(k, gp) {
  if (k === 'refinery' && gp && gp.type === 'gasgiant') return 'Orbital Skimmer';
  return BUILDINGS[k].name;
}

// ---------------------------------------------------------------- research
export function techCost(k, level) {
  return TECHS[k].cost.map((c) => Math.round(c * Math.pow(1.8, level - 1)));
}
export function techLabNeed(k, level) { return TECHS[k].lab + Math.floor((level - 1) / 2); }
export function techTime(k, level, labTotal) {
  return Math.round(TECHS[k].min * MIN * Math.pow(1.6, level - 1) / (1 + 0.15 * labTotal));
}

// ---------------------------------------------------------------- units
export function unitTime(k, ps, player, gp) {
  const D = unitDef(k);
  const b = ps.b || {};
  let t = D.min * MIN * (gp ? 1 + 0.08 * PLANET_TYPES[gp.type].hab : 1);
  if (SHIPS[k]) t /= (1 + 0.15 * lvl(b, 'shipyard')) * (1 + 0.5 * lvl(b, 'hub'));
  else t *= Math.pow(0.92, tech(player, 'construction'));
  return Math.max(10000, Math.round(t));
}

export const ATK = (k, player) => unitDef(k).atk * (1 + 0.1 * tech(player, 'weapons'));
export const SH = (k, player) => unitDef(k).sh * (1 + 0.1 * tech(player, 'shields'));
export const HP = (k, player) => unitDef(k).hp * (1 + 0.1 * tech(player, 'armour'));
export const isWarship = (k) => SHIPS[k] && !SHIPS[k].civ;
export const maxShipsPerMission = (player) => 150 + 150 * tech(player, 'command');

// ---------------------------------------------------------------- planet economy
export function storageCap(ps) { return Math.round(25000 * Math.pow(1.7, lvl(ps.b, 'storage'))); }

export function popCap(gp, ps) {
  const T = PLANET_TYPES[gp.type];
  const h = lvl(ps.b, 'habitat');
  return +(T.pop * gp.size * (1 + 0.6 * h) * (1 + 0.5 * lvl(ps.b, 'terraformer')) + 0.25 * h).toFixed(3);
}
export function workforce(ps) {
  const need = 0.12 * (lvl(ps.b, 'mine') + lvl(ps.b, 'crystal') + lvl(ps.b, 'refinery'));
  if (need <= 0) return 1;
  return Math.max(0.3, Math.min(1, (ps.pop || 0) / need));
}

// production per hour, [ore, crystal, gas]
export function rates(gp, ps, player) {
  if (!ps.owner || (player && player.dormant)) return [0, 0, 0];
  const T = PLANET_TYPES[gp.type];
  const wf = workforce(ps);
  const ext = 1 + 0.08 * tech(player, 'extraction');
  const f = (L) => L * Math.pow(1.1, L);
  const out = [
    120 * f(lvl(ps.b, 'mine')) * T.bias[0],
    80 * f(lvl(ps.b, 'crystal')) * T.bias[1],
    55 * f(lvl(ps.b, 'refinery')) * T.bias[2],
  ].map((v) => v * gp.rich * wf * ext);
  const base = (ps.pop || 0) > 0.05 ? [60, 30, 25] : [0, 0, 0];
  return out.map((v, i) => Math.round((v + base[i]) * 10) / 10);
}

// logistic growth over dt hours
export function growPop(pop, cap, dtH, dormant) {
  if (dormant || cap <= 0) return Math.min(pop, cap);
  if (pop <= 0) return 0;
  const r = 0.04;
  if (pop >= cap) return Math.max(cap, pop - pop * 0.02 * dtH); // over-full planets shrink slowly
  return cap / (1 + ((cap - pop) / pop) * Math.exp(-r * dtH));
}

// ---------------------------------------------------------------- travel
export const dist = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
export function fleetSpeed(ships, player) {
  let s = Infinity;
  for (const [k, n] of Object.entries(ships)) if (n > 0 && SHIPS[k]) s = Math.min(s, SHIPS[k].speed);
  if (s === Infinity) s = 1;
  return s * (1 + 0.1 * tech(player, 'propulsion'));
}
export function legMs(d, speed) {
  return Math.max(5 * MIN, Math.round(Math.pow(d / GAP, TRAVEL_EXP) / speed * HOUR));
}
export function refuelMs(player) { return Math.round(Math.max(5, 15 - 1.5 * tech(player, 'logistics')) * MIN); }

// legs for a path of planet ids, departing at t0
export function planLegs(G, path, t0, speed, refuel) {
  const legs = [];
  let t = t0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = G.planets[path[i]], b = G.planets[path[i + 1]];
    const dur = legMs(dist(a, b), speed);
    legs.push({ from: path[i], to: path[i + 1], dep: t, arr: t + dur });
    t += dur + (i < path.length - 2 ? refuel : 0);
  }
  return legs;
}
export function pathLength(G, path) {
  let d = 0;
  for (let i = 0; i < path.length - 1; i++) d += dist(G.planets[path[i]], G.planets[path[i + 1]]);
  return d;
}
export function fuelCost(G, path, ships) {
  let per = 0;
  for (const [k, n] of Object.entries(ships)) if (SHIPS[k]) per += n * SHIPS[k].fuel;
  return Math.ceil(per * FUEL_K * pathLength(G, path) / GAP);
}
export function cargoCap(ships, player, spaceport = 0) {
  let c = 0;
  for (const [k, n] of Object.entries(ships)) if (SHIPS[k]) c += n * SHIPS[k].cargo;
  return Math.floor(c * (1 + 0.1 * tech(player, 'logistics')) * (1 + 0.1 * spaceport));
}

// fastest route from a to b hopping only through planets in `via` (a Set of ids)
export function fastestPath(G, a, b, via, speed, refuel) {
  const nodes = [a, ...[...via].filter((v) => v !== a && v !== b), b];
  const n = nodes.length;
  const best = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
  best[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && best[i] < Infinity && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0 || u === n - 1) break;
    done[u] = true;
    const pu = G.planets[nodes[u]];
    for (let v = 1; v < n; v++) {
      if (done[v]) continue;
      const t = best[u] + legMs(dist(pu, G.planets[nodes[v]]), speed) + (u === 0 ? 0 : refuel);
      if (t < best[v]) { best[v] = t; prev[v] = u; }
    }
  }
  const path = [];
  for (let i = n - 1; i >= 0; i = prev[i]) { path.unshift(nodes[i]); if (i === 0) break; if (prev[i] < 0) return [a, b]; }
  return path;
}

// ---------------------------------------------------------------- helpers
export const addRes = (a, b, m = 1) => { for (let i = 0; i < 3; i++) a[i] += b[i] * m; return a; };
export const canPay = (res, cost) => cost.every((c, i) => (res[i] || 0) + 1e-6 >= c);
export const resObj = (arr) => Object.fromEntries(RES.map((k, i) => [k, Math.floor(arr[i])]));
export function sizeClass(n) { return n <= 10 ? 1 : n <= 50 ? 2 : n <= 200 ? 3 : 4; }
export const SIZE_NAMES = ['', 'Patrol', 'Squadron', 'Fleet', 'Armada'];
export function countShips(ships) { let n = 0; for (const v of Object.values(ships || {})) n += v; return n; }
export function militaryValue(units) {
  let v = 0;
  for (const [k, n] of Object.entries(units || {})) { const D = unitDef(k); if (D) v += n * (D.cost[0] + D.cost[1] + D.cost[2]); }
  return v;
}
export { DEFENCES, SHIPS };
