// The authoritative game engine. Only the server runs it on the real
// universe (the browser runs it only in the solo sandbox). Everything is
// timestamped: orders, arrivals, finished research. `advance(now)` replays
// them in exact time order, so outcomes never depend on when the server
// happens to run.
//
// State is plain JSON. New fields must only ever be added with defaults in
// `migrate()`, so live universes keep loading.
import {
  HOUR, MIN, DAY, PLANET_TYPES, BUILDINGS, TECHS, SHIPS, DEFENCES, FACTIONS, MAX_PLAYERS,
  SHIELD_HOURS, DORMANT_DAYS, ABANDON_DAYS, RES,
} from './data.js';
import {
  lvl, tech, buildingCost, buildingTime, buildingMax, techCost, techLabNeed, techTime, unitTime,
  storageCap, popCap, rates, growPop, fleetSpeed, planLegs, refuelMs, fuelCost, cargoCap, fastestPath,
  canPay, isWarship, maxShipsPerMission, countShips, sizeClass, militaryValue, dist, workforce, buildingName,
} from './rules.js';
import { resolveBattle } from './combat.js';
import { rng, hashStr } from './rng.js';

export const STATE_VERSION = 1;
const MAX_REPORTS = 40;
const MAX_INTEL = 200;
const MAX_TECH = 20;
const MISSIONS = ['attack', 'colonise', 'move', 'scout'];

const emptyPlanet = (gp, t) => ({
  owner: null, res: [0, 0, 0], pop: gp.natives || 0, t, b: gp.natives ? { mine: 1, habitat: 1 } : {},
  q: [], uq: [], ships: {}, def: gp.militia ? { ...gp.militia } : {},
});
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const clean = (o) => { for (const k of Object.keys(o)) if (!(o[k] > 0)) delete o[k]; return o; };
const addUnits = (a, b) => { for (const [k, n] of Object.entries(b || {})) a[k] = (a[k] || 0) + n; return clean(a); };

export class Engine {
  constructor(state, galaxy) {
    this.s = Engine.migrate(state);
    this.G = galaxy;
  }

  static create(uni, seed, now, galaxy) {
    return {
      v: STATE_VERSION, uni, seed, created: now, t: now, nextId: 1,
      players: {}, planets: galaxy.planets.map((gp) => emptyPlanet(gp, now)), fleets: {}, routes: {},
    };
  }

  static migrate(s) {
    s.v ||= 1;
    s.players ||= {}; s.fleets ||= {}; s.routes ||= {};
    for (const p of Object.values(s.players)) { p.tech ||= {}; p.reports ||= []; p.intel ||= {}; }
    for (const ps of s.planets) { ps.b ||= {}; ps.q ||= []; ps.uq ||= []; ps.ships ||= {}; ps.def ||= {}; ps.res ||= [0, 0, 0]; }
    for (const f of Object.values(s.fleets)) { f.cargo ||= [0, 0, 0]; }
    return s;
  }

  id(prefix) { return prefix + (this.s.nextId++).toString(36); }
  P(id) { return this.s.planets[id]; }
  owned(uid) { const out = []; this.s.planets.forEach((ps, i) => { if (ps.owner === uid) out.push(i); }); return out; }
  bySlot(slot) { return Object.values(this.s.players).find((p) => p.slot === slot && p.alive); }

  report(uid, rep) {
    const pl = this.s.players[uid];
    if (!pl) return;
    pl.reports.unshift({ id: this.id('r'), ...rep });
    if (pl.reports.length > MAX_REPORTS) pl.reports.length = MAX_REPORTS;
  }

  // ------------------------------------------------------------ settling a planet up to time t
  settle(id, t) {
    const ps = this.P(id);
    if (ps.t >= t) return;
    if (!ps.owner) { ps.t = t; return; }
    const gp = this.G.planets[id];
    const pl = this.s.players[ps.owner];
    while (ps.t < t) {
      let next = Math.min(t, ps.t + 15 * MIN);
      const head = ps.q[0];
      if (head) {
        if (head.start == null) head.start = ps.t;
        next = Math.min(next, Math.max(ps.t, head.start + head.dur));
      }
      const dtH = (next - ps.t) / HOUR;
      const cap = storageCap(ps), r = rates(gp, ps, pl);
      for (let i = 0; i < 3; i++) if (ps.res[i] < cap) ps.res[i] = Math.min(cap, ps.res[i] + r[i] * dtH);
      ps.pop = growPop(ps.pop, popCap(gp, ps), dtH, pl && pl.dormant);
      ps.t = next;
      if (head && head.start + head.dur <= ps.t) {
        ps.b[head.k] = head.lvl;
        ps.q.shift();
        if (ps.q[0]) ps.q[0].start = ps.t;
      }
    }
    this.settleUnits(ps, t);
  }

  settleUnits(ps, t) {
    while (ps.uq.length) {
      const u = ps.uq[0];
      if (u.start == null) u.start = t;
      const doneBy = Math.min(u.n, Math.floor((t - u.start) / u.each));
      if (doneBy > u.done) {
        const box = SHIPS[u.k] ? ps.ships : ps.def;
        box[u.k] = (box[u.k] || 0) + (doneBy - u.done);
        u.done = doneBy;
      }
      if (u.done < u.n) break;
      ps.uq.shift();
      if (ps.uq[0]) ps.uq[0].start = u.start + u.n * u.each;
    }
  }

  settleAll(t) { this.s.planets.forEach((ps, i) => { if (ps.owner) this.settle(i, t); }); }

  // ------------------------------------------------------------ joining
  freeSlots() {
    const out = [];
    for (let s = 0; s < MAX_PLAYERS; s++) {
      const home = this.G.starts[s];
      if (this.P(home).owner) continue;
      if (this.bySlot(s)) continue;
      out.push(s);
    }
    return out;
  }

  join(uid, name, now) {
    const existing = this.s.players[uid];
    if (existing && existing.alive) return existing.slot;
    const free = this.freeSlots();
    if (!free.length) return null;
    const r = rng(`${this.s.seed}-${uid}-${now}`);
    const slot = r.pick(free);
    const home = this.G.starts[slot];
    const ps = this.P(home);
    Object.assign(ps, {
      owner: uid, res: [5000, 3000, 2000], pop: 3, t: now,
      b: { mine: 2, crystal: 2, refinery: 1, habitat: 1, storage: 1, shipyard: 1 },
      q: [], uq: [], ships: { corvette: 5, scout: 2, colony: 1, freighter: 2 }, def: { laser: 4 },
    });
    delete ps.name;
    this.s.players[uid] = {
      uid, slot, name: String(name || 'Commander').slice(0, 24), color: FACTIONS[slot].color, faction: FACTIONS[slot].name,
      joined: now, lastSeen: now, shieldUntil: now + SHIELD_HOURS * HOUR, home,
      tech: {}, research: null, alive: true, dormant: false, reports: existing ? existing.reports : [], intel: {},
    };
    this.report(uid, { t: now, kind: 'joined', title: 'Your empire begins', text: `You hold ${this.G.planets[home].name} on the outer rim. No one can attack you for ${SHIELD_HOURS} hours, unless you attack another player first.` });
    return slot;
  }

  // ------------------------------------------------------------ orders
  command(uid, c, at) {
    const pl = this.s.players[uid];
    if (!pl || !pl.alive) return 'not in this universe';
    pl.lastSeen = Math.max(pl.lastSeen, at);
    if (pl.dormant) pl.dormant = false;
    const own = (p) => isInt(p, 0, this.s.planets.length - 1) && this.P(p).owner === uid;
    const fn = {
      build: () => this.cmdBuild(uid, pl, c, at, own),
      unit: () => this.cmdUnit(uid, pl, c, at, own),
      research: () => this.cmdResearch(uid, pl, c, at, own),
      send: () => this.cmdSend(uid, pl, c, at, own),
      route: () => this.cmdRoute(uid, pl, c, at, own),
      unroute: () => { const r = this.s.routes[c.id]; if (!r || r.owner !== uid) return 'no such route'; r.stopping = true; return null; },
      cancel: () => this.cmdCancel(uid, pl, c, at, own),
      rename: () => {
        if (!own(c.p)) return 'not your planet';
        const n = String(c.name || '').replace(/[<>]/g, '').trim().slice(0, 24);
        if (n) this.P(c.p).name = n; else delete this.P(c.p).name;
        return null;
      },
      name: () => { const n = String(c.name || '').replace(/[<>]/g, '').trim().slice(0, 24); if (n) pl.name = n; return null; },
      ping: () => null,
    }[c.type];
    if (!fn) return 'unknown order';
    return fn();
  }

  cmdBuild(uid, pl, c, at, own) {
    const B = BUILDINGS[c.k];
    if (!B || !own(c.p)) return 'cannot build that here';
    this.settle(c.p, at);
    const ps = this.P(c.p), gp = this.G.planets[c.p];
    if (B.notOn && B.notOn.includes(gp.type)) return `${B.name} cannot be built on a ${PLANET_TYPES[gp.type].name}`;
    if (ps.q.length >= 4) return 'the build queue is full (4)';
    const next = lvl(ps.b, c.k) + ps.q.filter((q) => q.k === c.k).length + 1;
    if (next > buildingMax(c.k)) return `${B.name} is at its highest level`;
    for (const [bk, need] of Object.entries((B.req && B.req.b) || {})) if (lvl(ps.b, bk) < need) return `needs ${BUILDINGS[bk].name} ${need}`;
    for (const [tk, need] of Object.entries((B.req && B.req.tech) || {})) if (tech(pl, tk) < need) return `needs ${TECHS[tk].name} ${need}`;
    if (c.k === 'hub' && next === 1) {
      const mine = this.owned(uid);
      const hubs = mine.filter((i) => lvl(this.P(i).b, 'hub') > 0 || this.P(i).q.some((q) => q.k === 'hub')).length;
      if (hubs >= 1 + Math.floor(mine.length / 15)) return 'you already have as many Manufacturing Hubs as your empire allows';
    }
    const cost = buildingCost(c.k, next, gp);
    if (!canPay(ps.res, cost)) return `not enough resources for ${buildingName(c.k, gp)} ${next}`;
    for (let i = 0; i < 3; i++) ps.res[i] -= cost[i];
    ps.q.push({ k: c.k, lvl: next, dur: buildingTime(c.k, next, gp, pl), start: ps.q.length ? null : at, cost });
    return null;
  }

  cmdUnit(uid, pl, c, at, own) {
    const D = SHIPS[c.k] || DEFENCES[c.k];
    if (!D || !own(c.p) || !isInt(c.n, 1, 1000)) return 'cannot build that here';
    this.settle(c.p, at);
    const ps = this.P(c.p), gp = this.G.planets[c.p];
    if (ps.uq.length >= 8) return 'the shipyard queue is full (8)';
    if (SHIPS[c.k]) {
      if (lvl(ps.b, 'shipyard') < D.yard) return `${D.name} needs Shipyard ${D.yard}`;
      if (D.hub && lvl(ps.b, 'hub') < 1) return `${D.name} needs a Manufacturing Hub`;
    }
    for (const [tk, need] of Object.entries(D.req || {})) if (tech(pl, tk) < need) return `${D.name} needs ${TECHS[tk].name} ${need}`;
    if (D.max) {
      const have = (ps.def[c.k] || 0) + ps.uq.filter((u) => u.k === c.k).reduce((a, u) => a + u.n - u.done, 0);
      if (have + c.n > D.max) return `only ${D.max} ${D.name} per planet`;
    }
    const cost = D.cost.map((x) => x * c.n);
    if (!canPay(ps.res, cost)) return `not enough resources for ${c.n} × ${D.name}`;
    for (let i = 0; i < 3; i++) ps.res[i] -= cost[i];
    ps.uq.push({ k: c.k, n: c.n, done: 0, each: unitTime(c.k, ps, pl, gp), start: ps.uq.length ? null : at });
    return null;
  }

  labTotal(uid) { return this.owned(uid).reduce((a, i) => a + lvl(this.P(i).b, 'lab'), 0); }

  cmdResearch(uid, pl, c, at, own) {
    const T = TECHS[c.k];
    if (!T || !own(c.p)) return 'cannot research that';
    if (pl.research) return 'already researching';
    const next = tech(pl, c.k) + 1;
    if (next > MAX_TECH) return `${T.name} is fully researched`;
    const labs = this.labTotal(uid);
    if (labs < techLabNeed(c.k, next)) return `${T.name} ${next} needs ${techLabNeed(c.k, next)} Research Lab levels across your empire`;
    this.settle(c.p, at);
    const ps = this.P(c.p);
    const cost = techCost(c.k, next);
    if (!canPay(ps.res, cost)) return `not enough resources at ${this.planetName(c.p)} for ${T.name} ${next}`;
    for (let i = 0; i < 3; i++) ps.res[i] -= cost[i];
    pl.research = { k: c.k, lvl: next, start: at, end: at + techTime(c.k, next, labs), cost, p: c.p };
    return null;
  }

  cmdCancel(uid, pl, c, at, own) {
    if (!own(c.p)) return 'not your planet';
    this.settle(c.p, at);
    const ps = this.P(c.p);
    if (c.q === 'b') {
      const it = ps.q.pop();
      if (!it) return 'nothing to cancel';
      for (let i = 0; i < 3; i++) ps.res[i] += it.cost[i] * 0.75;
      return null;
    }
    if (c.q === 'u') {
      const it = ps.uq[ps.uq.length - 1];
      if (!it) return 'nothing to cancel';
      ps.uq.pop();
      const D = SHIPS[it.k] || DEFENCES[it.k];
      for (let i = 0; i < 3; i++) ps.res[i] += D.cost[i] * (it.n - it.done) * 0.75;
      return null;
    }
    if (c.q === 'r' && pl.research) {
      const ps2 = this.P(own(pl.research.p) ? pl.research.p : c.p);
      for (let i = 0; i < 3; i++) ps2.res[i] += pl.research.cost[i] * 0.75;
      pl.research = null;
      return null;
    }
    return 'nothing to cancel';
  }

  validPath(uid, path, own) {
    if (!Array.isArray(path) || path.length < 2 || path.length > 12) return 'a route needs 2 to 12 planets';
    if (!path.every((p) => isInt(p, 0, this.s.planets.length - 1))) return 'bad route';
    for (let i = 1; i < path.length; i++) if (path[i] === path[i - 1]) return 'bad route';
    if (!own(path[0])) return 'fleets can only leave your own planets';
    for (let i = 1; i < path.length - 1; i++) if (!own(path[i])) return 'fleets can only stop to refuel at your own planets';
    return null;
  }

  cmdSend(uid, pl, c, at, own) {
    const path = c.path;
    const bad = this.validPath(uid, path, own);
    if (bad) return bad;
    const from = path[0], dest = path[path.length - 1];
    if (!MISSIONS.includes(c.mission)) return 'unknown mission';
    this.settle(from, at);
    const ps = this.P(from), pd = this.P(dest), gd = this.G.planets[dest];
    const ships = {};
    let total = 0;
    for (const [k, n] of Object.entries(c.ships || {})) {
      if (!SHIPS[k] || !isInt(n, 0, 1e6)) return 'bad ship counts';
      if (n === 0) continue;
      if ((ps.ships[k] || 0) < n) return `only ${ps.ships[k] || 0} ${SHIPS[k].name} docked`;
      ships[k] = n; total += n;
    }
    if (!total) return 'no ships chosen';
    if (total > maxShipsPerMission(pl)) return `at most ${maxShipsPerMission(pl)} ships per mission (research Command for more)`;
    const warships = Object.keys(ships).some(isWarship);
    if (c.mission === 'move' && pd.owner !== uid) return 'move missions go to your own planets';
    if (c.mission === 'colonise') {
      if (!ships.colony) return 'colonising needs a Colony Ship';
      if (pd.owner) return 'that planet is already held';
      if (pd.pop > 0 || countShips(pd.def) > 0) return 'that planet is defended: attack it instead';
      if (tech(pl, 'habitation') < PLANET_TYPES[gd.type].hab) return `${PLANET_TYPES[gd.type].name} worlds need Habitation ${PLANET_TYPES[gd.type].hab}`;
    }
    if (c.mission === 'attack') {
      if (!warships) return 'attacks need at least one warship';
      if (pd.owner === uid) return 'that is your own planet';
      if (!pd.owner && !(pd.pop > 0) && !countShips(pd.def) && !countShips(pd.ships)) return 'nobody holds that planet: colonise it instead';
      const target = pd.owner && this.s.players[pd.owner];
      if (target && target.shieldUntil > at) return `${target.name} is under new-player protection`;
    }
    if (c.mission === 'scout' && Object.keys(ships).some((k) => k !== 'scout')) return 'scout missions take only Scouts';
    const cargo = Array.isArray(c.cargo) ? c.cargo.map((v) => Math.max(0, Math.floor(+v || 0))) : [0, 0, 0];
    if (cargo.reduce((a, b) => a + b, 0) > cargoCap(ships, pl)) return 'too much cargo for those ships';
    const fuel = fuelCost(this.G, path, ships);
    const need = [cargo[0], cargo[1], cargo[2] + fuel];
    if (!canPay(ps.res, need)) return `not enough at ${this.planetName(from)} (fuel ${fuel} gas plus cargo)`;
    // all checks passed
    if (c.mission === 'attack' && pd.owner && pl.shieldUntil > at) pl.shieldUntil = at;
    for (let i = 0; i < 3; i++) ps.res[i] -= need[i];
    for (const [k, n] of Object.entries(ships)) ps.ships[k] -= n;
    clean(ps.ships);
    const f = {
      id: this.id('f'), owner: uid, ships, cargo, path: [...path], mission: c.mission, origin: from, leg: 0, launched: at,
      legs: planLegs(this.G, path, at, fleetSpeed(ships, pl), refuelMs(pl)),
    };
    this.s.fleets[f.id] = f;
    return null;
  }

  cmdRoute(uid, pl, c, at, own) {
    const bad = this.validPath(uid, c.path, own);
    if (bad) return bad;
    const a = c.path[0], b = c.path[c.path.length - 1];
    if (!own(b)) return 'trade routes link two of your own planets';
    if (Object.values(this.s.routes).filter((r) => r.owner === uid).length >= 24) return 'at most 24 trade routes';
    this.settle(a, at);
    const ps = this.P(a);
    if (lvl(ps.b, 'spaceport') < 1) return `${this.planetName(a)} needs a Spaceport to start a trade route`;
    if (!isInt(c.n, 1, 10000) || (ps.ships.freighter || 0) < c.n) return `not enough Freighters docked at ${this.planetName(a)}`;
    const w = (v) => (Array.isArray(v) && v.length === 3 ? v.map((x) => Math.max(0, +x || 0)) : [0, 0, 0]);
    const out = w(c.out), back = w(c.back);
    if (out.every((x) => !x) && back.every((x) => !x)) return 'choose something to carry';
    ps.ships.freighter -= c.n;
    clean(ps.ships);
    const keep = isInt(c.keep, 0, 1e9) ? c.keep : 0;
    const r = { id: this.id('t'), owner: uid, a, b, path: [...c.path], n: c.n, out, back, keep, stopping: false, trips: 0 };
    this.s.routes[r.id] = r;
    this.launchTrade(r, a, at);
    return null;
  }

  loadCargo(ps, weights, cap, keep = 0) {
    const tot = weights.reduce((x, y) => x + y, 0);
    const cargo = [0, 0, 0];
    if (!tot) return cargo;
    for (let i = 0; i < 3; i++) {
      const amt = Math.floor(Math.max(0, Math.min(ps.res[i] - keep, (cap * weights[i]) / tot)));
      cargo[i] = amt; ps.res[i] -= amt;
    }
    return cargo;
  }

  launchTrade(r, at, t) {
    const pl = this.s.players[r.owner];
    const ps = this.P(at);
    const atA = at === r.a;
    const cap = cargoCap({ freighter: r.n }, pl, lvl(ps.b, 'spaceport'));
    const cargo = this.loadCargo(ps, atA ? r.out : r.back, cap, r.keep || 0);
    const path = atA ? [...r.path] : [...r.path].reverse();
    const f = {
      id: this.id('f'), owner: r.owner, ships: { freighter: r.n }, cargo, path, mission: 'trade', route: r.id, origin: at, leg: 0, launched: t,
      legs: planLegs(this.G, path, t, fleetSpeed({ freighter: 1 }, pl), refuelMs(pl)),
    };
    this.s.fleets[f.id] = f;
    r.fleet = f.id;
  }

  // ------------------------------------------------------------ fleet events
  nextEvent() {
    let best = null;
    for (const f of Object.values(this.s.fleets)) {
      const t = f.legs[f.leg].arr;
      if (!best || t < best.t) best = { t, kind: 'fleet', f };
    }
    for (const p of Object.values(this.s.players)) {
      if (p.research && (!best || p.research.end < best.t)) best = { t: p.research.end, kind: 'research', p };
    }
    return best;
  }

  fleetLegArrive(f, t) {
    const leg = f.legs[f.leg];
    if (f.leg < f.legs.length - 1) {
      // a refuelling stop; if it was lost meanwhile the fleet presses on without refuelling
      if (this.P(leg.to).owner !== f.owner) {
        const skip = f.legs[f.leg + 1].dep - leg.arr;
        for (let i = f.leg + 1; i < f.legs.length; i++) { f.legs[i].dep -= skip; f.legs[i].arr -= skip; }
      }
      f.leg++;
      return;
    }
    this.arrive(f, t);
  }

  planetName(id) { return this.P(id).name || this.G.planets[id].name; }
  ownerLabel(uid) { const p = uid && this.s.players[uid]; return p ? `${p.name} (${p.faction})` : 'natives'; }

  arrive(f, t) {
    const id = f.path[f.path.length - 1];
    this.settle(id, t);
    const ps = this.P(id), gp = this.G.planets[id];
    const pl = this.s.players[f.owner];
    const pname = this.planetName(id);
    if (f.mission === 'trade') return this.tradeArrive(f, t);
    if (ps.owner === f.owner) {
      addUnits(ps.ships, f.ships);
      for (let i = 0; i < 3; i++) ps.res[i] += f.cargo[i];
      delete this.s.fleets[f.id];
      if (f.mission !== 'return') this.report(f.owner, { t, kind: 'arrived', title: `Fleet arrived at ${pname}`, text: `${countShips(f.ships)} ships joined the garrison.`, p: id });
      return;
    }
    if (f.mission === 'scout') {
      const intel = { t, owner: ps.owner ? this.s.players[ps.owner]?.slot ?? -1 : -1, ships: { ...ps.ships }, def: { ...ps.def }, b: { ...ps.b }, pop: +ps.pop.toFixed(2), res: ps.res.map(Math.floor) };
      pl.intel[id] = intel;
      const keys = Object.keys(pl.intel);
      if (keys.length > MAX_INTEL) { keys.sort((a, b) => pl.intel[a].t - pl.intel[b].t); delete pl.intel[keys[0]]; }
      this.report(f.owner, { t, kind: 'scout', title: `Scout report: ${pname}`, text: `Held by ${ps.owner ? this.ownerLabel(ps.owner) : (ps.pop > 0 ? 'natives' : 'no one')}. ${countShips(ps.ships)} ships, ${countShips(ps.def)} defences docked.`, p: id });
      return this.sendHome(f, t, id);
    }
    const target = ps.owner && this.s.players[ps.owner];
    if (target && target.shieldUntil > t) {
      this.report(f.owner, { t, kind: 'bounce', title: `Turned back at ${pname}`, text: `${target.name} is under new-player protection. Your fleet is returning.`, p: id });
      return this.sendHome(f, t, id);
    }
    const defenders = countShips(ps.ships) + countShips(ps.def);
    const hostile = !!ps.owner || ps.pop > 0 || defenders > 0;
    if (!hostile) {
      if ((f.ships.colony || 0) > 0 && tech(pl, 'habitation') >= PLANET_TYPES[gp.type].hab) return this.colonise(f, id, t);
      this.report(f.owner, { t, kind: 'bounce', title: `Nothing to do at ${pname}`, text: 'The fleet carried no usable Colony Ship and is returning.', p: id });
      return this.sendHome(f, t, id);
    }
    let won;
    if (defenders > 0) {
      const res = resolveBattle(
        { ships: f.ships, player: pl },
        { ships: ps.ships, def: ps.def, player: target || null, shield: target ? Math.round(3000 * Math.pow(lvl(ps.b, 'pshield'), 1.4) * (1 + 0.1 * tech(target, 'shields'))) : 0 },
        hashStr(`${f.id}-${t}`),
      );
      won = res.winner === 'attacker';
      f.ships = { ...res.attacker.after };
      ps.ships = { ...res.defender.shipsAfter };
      // half of the destroyed defences are patched up for whoever holds the planet
      const def = { ...res.defender.defAfter };
      for (const [k, n0] of Object.entries(res.defender.defBefore)) {
        const lost = n0 - (def[k] || 0);
        if (lost > 0) def[k] = (def[k] || 0) + Math.floor(lost * 0.5);
      }
      ps.def = clean(def);
      const rep = {
        t, kind: 'battle', p: id, rounds: res.rounds,
        attacker: { slot: pl.slot, name: pl.name, before: res.attacker.before, after: res.attacker.after },
        defender: { slot: target ? target.slot : -1, name: target ? target.name : 'Natives', shipsBefore: res.defender.shipsBefore, shipsAfter: res.defender.shipsAfter, defBefore: res.defender.defBefore, defAfter: res.defender.defAfter, shield: res.defender.shield },
        result: won ? 'attacker' : 'defender',
      };
      this.report(f.owner, { ...rep, title: won ? `Victory at ${pname}` : `Defeat at ${pname}`, text: won ? `You destroyed the defenders of ${pname} in ${res.rounds} round(s).` : `${pname} held after ${res.rounds} round(s).` });
      if (target) this.report(ps.owner, { ...rep, title: won ? `${pname} has fallen` : `${pname} held`, text: won ? `${pl.name} destroyed your defenders in ${res.rounds} round(s).` : `You beat off an attack by ${pl.name}.` });
    } else won = Object.keys(f.ships).some(isWarship);
    if (won && countShips(f.ships) > 0) return this.capture(f, id, t);
    if (countShips(f.ships) > 0) {
      if (defenders === 0) this.report(f.owner, { t, kind: 'bounce', title: `Could not take ${pname}`, text: 'Taking a planet needs warships. The fleet is returning.', p: id });
      return this.sendHome(f, t, id);
    }
    delete this.s.fleets[f.id];
  }

  colonise(f, id, t) {
    const ps = this.P(id);
    f.ships.colony -= 1;
    clean(f.ships);
    Object.assign(ps, { owner: f.owner, t, pop: Math.max(ps.pop, 0.2), q: [], uq: [] });
    addUnits(ps.ships, f.ships);
    ps.res = [ps.res[0] + f.cargo[0] + 500, ps.res[1] + f.cargo[1] + 300, ps.res[2] + f.cargo[2] + 200];
    delete this.s.fleets[f.id];
    this.report(f.owner, { t, kind: 'colonised', title: `${this.planetName(id)} colonised`, text: `A new colony is founded on ${this.planetName(id)} (${PLANET_TYPES[this.G.planets[id].type].name}).`, p: id });
  }

  capture(f, id, t) {
    const ps = this.P(id);
    const prev = ps.owner;
    Object.assign(ps, { owner: f.owner, t, q: [], uq: [] });
    ps.ships = addUnits({ ...ps.ships }, f.ships);
    for (let i = 0; i < 3; i++) ps.res[i] += f.cargo[i];
    if (ps.pop <= 0) ps.pop = 0.1;
    delete this.s.fleets[f.id];
    const name = this.planetName(id);
    this.report(f.owner, { t, kind: 'captured', title: `${name} captured`, text: prev ? `You took ${name} from ${this.ownerLabel(prev)}, with everything built on it.` : `The natives of ${name} now answer to you.`, p: id });
    if (prev) {
      this.report(prev, { t, kind: 'lost', title: `${name} lost`, text: `${this.ownerLabel(f.owner)} captured ${name}.`, p: id });
      this.checkFallen(prev, t);
    }
  }

  // survivors (and scouts) go back to their launch planet, or the nearest planet still held
  sendHome(f, t, here) {
    const pl = this.s.players[f.owner];
    const mine = this.owned(f.owner);
    if (!mine.length || !pl) { delete this.s.fleets[f.id]; return; }
    let dest = mine.includes(f.origin) ? f.origin : mine.reduce((a, b) => (dist(this.G.planets[a], this.G.planets[here]) <= dist(this.G.planets[b], this.G.planets[here]) ? a : b));
    if (dest === here) { addUnits(this.P(here).ships, f.ships); delete this.s.fleets[f.id]; return; }
    const speed = fleetSpeed(f.ships, pl), ref = refuelMs(pl);
    const path = fastestPath(this.G, here, dest, new Set(mine), speed, ref);
    Object.assign(f, { path, legs: planLegs(this.G, path, t, speed, ref), leg: 0, mission: 'return', origin: dest });
  }

  tradeArrive(f, t) {
    const r = this.s.routes[f.route];
    const id = f.path[f.path.length - 1];
    const ps = this.P(id);
    if (ps.owner !== f.owner) {
      if (r) { delete this.s.routes[r.id]; this.report(f.owner, { t, kind: 'route', title: 'Trade route broken', text: `${this.planetName(id)} is no longer yours. The freighters are heading home.`, p: id }); }
      f.mission = 'return'; delete f.route;
      return this.sendHome(f, t, id);
    }
    for (let i = 0; i < 3; i++) ps.res[i] += f.cargo[i];
    delete this.s.fleets[f.id];
    if (!r || r.stopping) {
      addUnits(ps.ships, f.ships);
      if (r) { delete this.s.routes[r.id]; this.report(f.owner, { t, kind: 'route', title: 'Trade route closed', text: `${r.n} Freighters docked at ${this.planetName(id)}.`, p: id }); }
      return;
    }
    r.trips++;
    this.launchTrade(r, id, t);
  }

  checkFallen(uid, t) {
    const pl = this.s.players[uid];
    if (!pl || !pl.alive) return;
    if (this.owned(uid).length) return;
    if (Object.values(this.s.fleets).some((f) => f.owner === uid)) return;
    pl.alive = false;
    pl.research = null;
    for (const r of Object.values(this.s.routes)) if (r.owner === uid) delete this.s.routes[r.id];
    this.report(uid, { t, kind: 'fallen', title: 'Your empire has fallen', text: 'You hold no planets and no fleets. You may start again on a free rim world.' });
  }

  // ------------------------------------------------------------ advancing time
  // cmds: [{uid, at, type, ...}] ; seen: {uid: lastSeenTime}
  advance(now, cmds = [], seen = {}) {
    const s = this.s;
    const results = [];
    for (const [uid, ts] of Object.entries(seen)) if (s.players[uid]) s.players[uid].lastSeen = Math.max(s.players[uid].lastSeen, Math.min(ts, now));
    const queue = cmds.map((c) => ({ ...c, at: Math.max(s.t, Math.min(now, c.at || now)) })).sort((a, b) => a.at - b.at);
    let ci = 0;
    for (let guard = 0; guard < 200000; guard++) {
      const ev = this.nextEvent();
      const cmd = queue[ci];
      const evT = ev && ev.t <= now ? ev.t : Infinity;
      const cT = cmd ? cmd.at : Infinity;
      if (evT === Infinity && cT === Infinity) break;
      if (evT <= cT) {
        if (ev.kind === 'fleet') this.fleetLegArrive(ev.f, ev.t);
        else if (ev.kind === 'research') {
          const p = ev.p, r = p.research;
          for (const i of this.owned(p.uid)) this.settle(i, r.end);
          p.tech[r.k] = r.lvl;
          p.research = null;
          this.report(p.uid, { t: r.end, kind: 'research', title: `${TECHS[r.k].name} ${r.lvl} researched`, text: TECHS[r.k].desc });
        }
      } else {
        ci++;
        const err = this.command(cmd.uid, cmd, cmd.at);
        results.push({ uid: cmd.uid, type: cmd.type, err });
        if (err) this.report(cmd.uid, { t: cmd.at, kind: 'error', title: 'Order refused', text: err });
      }
    }
    // inactivity
    for (const p of Object.values(s.players)) {
      if (!p.alive) continue;
      const idle = now - p.lastSeen;
      p.dormant = idle > DORMANT_DAYS * DAY;
      if (idle > ABANDON_DAYS * DAY) this.abandon(p, now);
    }
    this.settleAll(now);
    for (const p of Object.values(s.players)) this.checkFallen(p.uid, now);
    s.t = now;
    return results;
  }

  abandon(p, now) {
    for (const i of this.owned(p.uid)) {
      this.settle(i, now);
      const ps = this.P(i);
      ps.owner = null; ps.q = []; ps.uq = [];
      if (ps.pop <= 0) ps.pop = 0.1; // the people left behind become natives
    }
    for (const f of Object.values(this.s.fleets)) if (f.owner === p.uid) delete this.s.fleets[f.id];
    for (const r of Object.values(this.s.routes)) if (r.owner === p.uid) delete this.s.routes[r.id];
    p.alive = false;
    p.abandoned = now;
  }

  // ------------------------------------------------------------ views
  fleetPos(f, now) {
    let leg = f.legs[f.leg];
    const A = this.G.planets[leg.from], B = this.G.planets[leg.to];
    if (now <= leg.dep) return { x: A.x, y: A.y, vx: 0, vy: 0 };
    const span = leg.arr - leg.dep;
    const k = Math.min(1, (now - leg.dep) / span);
    return { x: A.x + (B.x - A.x) * k, y: A.y + (B.y - A.y) * k, vx: (B.x - A.x) / span, vy: (B.y - A.y) / span };
  }

  score(uid) {
    const pl = this.s.players[uid];
    let sc = 0, units = {};
    for (const i of this.owned(uid)) {
      const ps = this.P(i);
      sc += 100;
      for (const v of Object.values(ps.b)) sc += 10 * v;
      addUnits(units, ps.ships); addUnits(units, ps.def);
    }
    for (const f of Object.values(this.s.fleets)) if (f.owner === uid) addUnits(units, f.ships);
    for (const v of Object.values(pl.tech)) sc += 25 * v;
    return Math.round(sc + militaryValue(units) / 2000);
  }

  // what everyone may see
  publicView(now) {
    const s = this.s;
    const players = {};
    const count = {};
    s.planets.forEach((ps) => { if (ps.owner) count[ps.owner] = (count[ps.owner] || 0) + 1; });
    for (const p of Object.values(s.players)) {
      if (!p.alive) continue;
      players[p.slot] = { name: p.name, color: p.color, faction: p.faction, planets: count[p.uid] || 0, score: this.score(p.uid), dormant: !!p.dormant, shield: p.shieldUntil > now ? p.shieldUntil : 0, joined: p.joined };
    }
    const own = s.planets.map((ps) => (ps.owner && s.players[ps.owner] ? s.players[ps.owner].slot : -1));
    const nat = [], names = {};
    s.planets.forEach((ps, i) => {
      if (!ps.owner && (ps.pop > 0 || countShips(ps.def) > 0 || countShips(ps.ships) > 0)) nat.push(i);
      if (ps.name) names[i] = ps.name;
    });
    const fleets = Object.values(s.fleets).map((f) => {
      const pos = this.fleetPos(f, now);
      return { id: f.id, o: s.players[f.owner]?.slot ?? -1, x: +pos.x.toFixed(3), y: +pos.y.toFixed(3), vx: +(pos.vx * HOUR).toFixed(5), vy: +(pos.vy * HOUR).toFixed(5), sz: sizeClass(countShips(f.ships)) };
    });
    return { v: 1, t: now, uni: s.uni, players, own, nat, names, fleets };
  }

  // what one player may see about their own empire
  privateView(uid, now) {
    const s = this.s, pl = s.players[uid];
    if (!pl) return null;
    const planets = {};
    const mine = this.owned(uid);
    for (const i of mine) {
      const ps = this.P(i), gp = this.G.planets[i];
      planets[i] = {
        res: ps.res.map((v) => Math.floor(v)), rate: rates(gp, ps, pl), cap: storageCap(ps), pop: +ps.pop.toFixed(3), popCap: popCap(gp, ps), wf: +workforce(ps).toFixed(2),
        b: ps.b, q: ps.q, uq: ps.uq, ships: ps.ships, def: ps.def, name: ps.name || null, shield: Math.round(3000 * Math.pow(lvl(ps.b, 'pshield'), 1.4) * (1 + 0.1 * tech(pl, 'shields'))),
      };
    }
    const fleets = Object.values(s.fleets).filter((f) => f.owner === uid);
    const routes = Object.values(s.routes).filter((r) => r.owner === uid);
    // sensor warnings: hostile fleets inbound to my planets, once inside a Sensor Array's range
    const alerts = [];
    for (const f of Object.values(s.fleets)) {
      if (f.owner === uid) continue;
      const dest = f.path[f.path.length - 1];
      if (this.P(dest).owner !== uid) continue;
      const sl = lvl(this.P(dest).b, 'sensor');
      if (!sl) continue;
      const range = this.G.gap * 2.5 * sl * (1 + 0.15 * tech(pl, 'sensors'));
      const pos = this.fleetPos(f, now);
      const gp = this.G.planets[dest];
      if (Math.sqrt((pos.x - gp.x) ** 2 + (pos.y - gp.y) ** 2) > range) continue;
      alerts.push({ p: dest, eta: f.legs[f.legs.length - 1].arr, sz: sizeClass(countShips(f.ships)), o: s.players[f.owner]?.slot ?? -1, fid: f.id });
    }
    return {
      v: 1, t: now,
      me: { slot: pl.slot, name: pl.name, color: pl.color, faction: pl.faction, tech: pl.tech, research: pl.research, shieldUntil: pl.shieldUntil, joined: pl.joined, home: pl.home, alive: pl.alive, dormant: !!pl.dormant, labs: this.labTotal(uid), hubs: mine.filter((i) => lvl(this.P(i).b, 'hub') > 0).length },
      planets, fleets, routes, reports: pl.reports, intel: pl.intel, alerts,
    };
  }
}
