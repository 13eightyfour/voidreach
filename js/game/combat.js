// Battles: an arriving fleet against a planet's docked ships, defences and
// shield. Up to 6 rounds. Every round both sides fire at once; shots spread
// over the enemy's groups (with a little seeded luck), class bonuses apply,
// and shields blunt each shot. The defender holds unless every defending
// unit is destroyed.
import { rng } from './rng.js';
import { SHIPS, DEFENCES, MAX_ROUNDS } from './data.js';
import { ATK, SH, HP } from './rules.js';

function groups(units, player, side) {
  const out = [];
  for (const [k, n] of Object.entries(units || {})) {
    if (!(n > 0)) continue;
    const D = SHIPS[k] || DEFENCES[k];
    if (!D) continue;
    out.push({ side, k, kind: SHIPS[k] ? 'ship' : 'def', n, n0: n, atk: ATK(k, player), sh: SH(k, player), hp: HP(k, player), carry: 0, D });
  }
  return out;
}

function bonus(g, h) {
  let m = 1;
  if (g.D.bonus && g.D.bonus[h.k]) m *= g.D.bonus[h.k];
  if (h.kind === 'def' && g.D.vsDef) m *= g.D.vsDef;
  if (h.kind === 'ship' && g.D.vsShip) m *= g.D.vsShip;
  return m;
}

function fire(shooters, targets, r) {
  const dmg = new Array(targets.length).fill(0);
  const alive = targets.map((t, i) => (t.n > 0 ? i : -1)).filter((i) => i >= 0);
  if (!alive.length) return dmg;
  for (const g of shooters) {
    if (g.n <= 0 || g.atk <= 0) continue;
    const w = alive.map((i) => targets[i].n * (0.85 + 0.3 * r()));
    const tot = w.reduce((a, b) => a + b, 0);
    alive.forEach((i, j) => {
      const h = targets[i];
      const a = g.atk * bonus(g, h);
      const eff = g.D.ion ? a : (a * a) / (a + h.sh);
      dmg[i] += g.n * (w[j] / tot) * eff;
    });
  }
  return dmg;
}

function apply(gs, dmg) {
  gs.forEach((g, i) => {
    if (g.n <= 0 || !dmg[i]) return;
    const total = g.carry + dmg[i];
    const kills = Math.min(g.n, Math.floor(total / g.hp));
    g.n -= kills;
    g.carry = g.n > 0 ? Math.min(total - kills * g.hp, g.hp * 0.999) : 0;
  });
}

const left = (gs) => gs.reduce((a, g) => a + g.n, 0);
const toUnits = (gs, kind, field = 'n') => Object.fromEntries(gs.filter((g) => !kind || g.kind === kind).map((g) => [g.k, g[field]]).filter(([, n]) => n > 0));

// attacker: { ships, player }; defender: { ships, def, player, shield }
export function resolveBattle(attacker, defender, seed) {
  const r = rng(seed);
  const A = groups(attacker.ships, attacker.player, 'A');
  const D = [...groups(defender.ships, defender.player, 'D'), ...groups(defender.def, defender.player, 'D')];
  let rounds = 0;
  while (rounds < MAX_ROUNDS && left(A) > 0 && left(D) > 0) {
    rounds++;
    const toD = fire(A, D, r);
    const toA = fire(D, A, r);
    // the planetary shield soaks damage aimed at the planet's side first
    if (defender.shield > 0) {
      const tot = toD.reduce((a, b) => a + b, 0);
      if (tot > 0) { const keep = Math.max(0, tot - defender.shield) / tot; for (let i = 0; i < toD.length; i++) toD[i] *= keep; }
    }
    apply(D, toD);
    apply(A, toA);
  }
  const winner = left(D) === 0 && left(A) > 0 ? 'attacker' : 'defender';
  return {
    rounds, winner,
    attacker: { before: toUnits(A, null, 'n0'), after: toUnits(A) },
    defender: {
      shipsBefore: toUnits(D, 'ship', 'n0'), shipsAfter: toUnits(D, 'ship'),
      defBefore: toUnits(D, 'def', 'n0'), defAfter: toUnits(D, 'def'),
      shield: defender.shield || 0,
    },
  };
}
