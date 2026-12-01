// Plays a universe with simple bot empires, to check the engine holds up and
// how fast empires grow:   node tools/sim.js [bots=8] [days=10] [stepMinutes=10]
import { generateGalaxy } from '../js/game/galaxy.js';
import { Engine } from '../js/game/engine.js';
import { HOUR, MIN, DAY, PLANET_TYPES, BUILDINGS, TECHS, SHIPS } from '../js/game/data.js';
import { lvl, tech, buildingCost, canPay, techCost, dist, countShips, fastestPath, fleetSpeed, refuelMs, techLabNeed } from '../js/game/rules.js';

const BOTS = +(process.argv[2] || 8), DAYS = +(process.argv[3] || 10), STEP = +(process.argv[4] || 10) * MIN;
const G = generateGalaxy('sim-1');
let now = Date.UTC(2027, 0, 1);
const e = new Engine(Engine.create('sim', 'sim-1', now, G), G);
const uids = [];
for (let i = 0; i < BOTS; i++) { const uid = `bot${i}`; e.join(uid, `Bot ${i}`, now); uids.push(uid); }

const BUILD_PLAN = [['mine', 1], ['crystal', 1], ['refinery', 1], ['shipyard', 2], ['lab', 1], ['habitat', 1], ['storage', 1], ['mine', 3], ['crystal', 3], ['refinery', 3], ['lab', 2], ['spaceport', 1], ['habitat', 2], ['mine', 6], ['crystal', 5], ['refinery', 5], ['shipyard', 4], ['lab', 4], ['storage', 3], ['habitat', 4], ['mine', 10], ['crystal', 9], ['refinery', 8], ['shipyard', 5], ['sensor', 1], ['pshield', 1], ['lab', 6], ['mine', 14], ['crystal', 12], ['refinery', 11], ['storage', 5], ['habitat', 7]];
const TECH_PLAN = ['habitation', 'extraction', 'weapons', 'propulsion', 'construction', 'habitation', 'armour', 'weapons', 'shields', 'sensors', 'extraction', 'habitation', 'weapons', 'logistics', 'command', 'shields', 'construction', 'habitation', 'weapons', 'armour'];
const stats = { battles: 0, captures: 0, colonies: 0, refused: {} };

function botOrders(uid) {
  const pl = e.s.players[uid];
  if (!pl.alive) return [];
  const cmds = [];
  const mine = e.owned(uid);
  const mineSet = new Set(mine);
  const at = now;
  for (const id of mine) {
    const ps = e.P(id), gp = G.planets[id];
    if (ps.q.length < 2) {
      for (const [k, want] of BUILD_PLAN) {
        const B = BUILDINGS[k];
        if (B.notOn && B.notOn.includes(gp.type)) continue;
        const have = lvl(ps.b, k) + ps.q.filter((q) => q.k === k).length;
        if (have >= want) continue;
        if (B.req && B.req.tech && Object.entries(B.req.tech).some(([t, n]) => tech(pl, t) < n)) continue;
        if (canPay(ps.res, buildingCost(k, have + 1, gp))) { cmds.push({ type: 'build', p: id, k }); }
        break;
      }
    }
    // shipyard work
    if (ps.uq.length < 2 && lvl(ps.b, 'shipyard') >= 2) {
      const colonies = Object.values(e.s.fleets).filter((f) => f.owner === uid && f.ships.colony).length + (ps.ships.colony || 0);
      if (colonies < 1 && mine.length < 30 && ps.res[0] > 6000) cmds.push({ type: 'unit', p: id, k: 'colony', n: 1 });
      else if (ps.res[0] > 4000) {
        const k = tech(pl, 'weapons') >= 3 && lvl(ps.b, 'shipyard') >= 3 ? 'destroyer' : tech(pl, 'weapons') >= 1 ? 'frigate' : 'corvette';
        cmds.push({ type: 'unit', p: id, k, n: Math.max(1, Math.floor(ps.res[0] / 3 / SHIPS[k].cost[0])) });
      }
    }
    if (ps.uq.length < 2 && ps.res[0] > 3000 && (ps.def.laser || 0) < 5 + mine.length) cmds.push({ type: 'unit', p: id, k: 'laser', n: 2 });
    // colonise
    if (ps.ships.colony) {
      const hab = tech(pl, 'habitation');
      let best = null, bd = Infinity;
      for (const gp2 of G.planets) {
        const p2 = e.P(gp2.id);
        if (p2.owner || p2.pop > 0 || countShips(p2.def) || PLANET_TYPES[gp2.type].hab > hab) continue;
        if (Object.values(e.s.fleets).some((f) => f.owner === uid && f.path[f.path.length - 1] === gp2.id)) continue;
        const d = dist(gp, gp2) / PLANET_TYPES[gp2.type].rich;
        if (d < bd) { bd = d; best = gp2.id; }
      }
      if (best != null) {
        const ships = { colony: 1 };
        cmds.push({ type: 'send', path: fastestPath(G, id, best, mineSet, fleetSpeed(ships, pl), refuelMs(pl)), mission: 'colonise', ships });
      }
    }
    // attack: natives, or rivals once strong
    const war = Object.entries(ps.ships).filter(([k]) => !SHIPS[k].civ).reduce((a, [k, n]) => a + n * SHIPS[k].atk, 0);
    if (war > 600) {
      let best = null, bd = Infinity;
      for (const gp2 of G.planets) {
        const p2 = e.P(gp2.id);
        if (p2.owner === uid) continue;
        const enemy = p2.owner && e.s.players[p2.owner].shieldUntil < at;
        if (!enemy && !(p2.pop > 0 && !p2.owner)) continue;
        const defence = Object.entries(p2.def).reduce((a, [k, n]) => a + n * 300, 0) + Object.entries(p2.ships).reduce((a, [k, n]) => a + n * 300, 0);
        if (defence * 1.5 > war * 4) continue;
        const d = dist(gp, gp2);
        if (d < bd && d < 60) { bd = d; best = gp2.id; }
      }
      if (best != null) {
        const ships = Object.fromEntries(Object.entries(ps.ships).filter(([k]) => !SHIPS[k].civ).map(([k, n]) => [k, Math.floor(n * 0.7)]).filter(([, n]) => n > 0));
        if (countShips(ships)) cmds.push({ type: 'send', path: fastestPath(G, id, best, mineSet, fleetSpeed(ships, pl), refuelMs(pl)), mission: 'attack', ships });
      }
    }
  }
  if (!pl.research) {
    const labs = e.labTotal(uid);
    for (const k of TECH_PLAN) {
      const next = tech(pl, k) + 1;
      if (labs < techLabNeed(k, next)) continue;
      const payer = mine.find((i) => canPay(e.P(i).res, techCost(k, next)));
      if (payer != null) { cmds.push({ type: 'research', k, p: payer }); break; }
    }
  }
  return cmds.map((c) => ({ ...c, uid, at }));
}

const t0 = Date.now();
const end = now + DAYS * DAY;
let nextDay = now + DAY, day = 0;
while (now < end) {
  now += STEP;
  const cmds = uids.flatMap(botOrders);
  const res = e.advance(now, cmds, Object.fromEntries(uids.map((u) => [u, now])));
  for (const r of res) if (r.err) stats.refused[r.err.replace(/\d+/g, '#')] = (stats.refused[r.err.replace(/\d+/g, '#')] || 0) + 1;
  if (now >= nextDay) {
    day++; nextDay += DAY;
    const line = uids.map((u) => { const p = e.s.players[u]; return p.alive ? `${e.owned(u).length}` : 'x'; }).join(' ');
    const fl = Object.keys(e.s.fleets).length;
    const sz = (JSON.stringify(e.s).length / 1024).toFixed(0);
    console.log(`day ${String(day).padStart(2)}: planets ${line} | fleets ${fl} | state ${sz}KB | tech of bot0 ${JSON.stringify(e.s.players.bot0.tech)}`);
  }
}
for (const u of uids) for (const r of e.s.players[u].reports) { if (r.kind === 'battle') stats.battles++; if (r.kind === 'captured') stats.captures++; if (r.kind === 'colonised') stats.colonies++; }
console.log('recent reports (last 40 each):', { battles: stats.battles, captures: stats.captures, colonies: stats.colonies });
console.log('refused orders:', Object.entries(stats.refused).sort((a, b) => b[1] - a[1]).slice(0, 8));
const pub = e.publicView(now);
console.log('leaderboard:', Object.values(pub.players).map((p) => `${p.name}:${p.planets}p/${p.score}`).join('  '));
const sizes = { pub: JSON.stringify(pub).length, priv0: JSON.stringify(e.privateView('bot0', now)).length };
console.log('view sizes KB', Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, (v / 1024).toFixed(1)])));
// secrecy: the public view must not say where fleets are going
const pubStr = JSON.stringify(pub);
for (const bad of ['"path"', '"legs"', '"mission"', '"ships"', '"cargo"', 'bot0', 'bot1']) if (pubStr.includes(bad)) { console.error('SECRECY LEAK in public view:', bad); process.exitCode = 1; }
console.log(`simulated ${DAYS} days in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
