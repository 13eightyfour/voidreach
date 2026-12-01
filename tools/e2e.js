// End to end through the real server code and the local mock database:
// players join, post orders, the server applies them over (simulated) hours,
// a 9th player opens a second universe, and the public view never reveals
// where fleets are going.        node tools/e2e.js
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpackGalaxy } from '../js/game/galaxy.js';
import { dist } from '../js/game/rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 9187, DB = `http://localhost:${PORT}`;
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? '  ok ' : 'FAIL '} ${msg}`); if (!cond) fails++; };
const req = async (method, p, body) => (await fetch(`${DB}/vr/${p}.json`, { method, body: body === undefined ? undefined : JSON.stringify(body) })).json();
const TS = { '.sv': 'timestamp' };
const order = (uni, uid, type, d) => req('POST', `u/${uni}/cmd/${uid}`, { type, d: JSON.stringify(d), at: TS });
let offsetH = 0;
const tick = (h = 0) => {
  offsetH += h;
  const out = execFileSync('node', ['server/tick.js'], { cwd: root, env: { ...process.env, VR_DB_URL: DB, VR_NOW_OFFSET_H: String(offsetH) } }).toString();
  return out;
};

const db = spawn('node', ['tools/mockdb.js', String(PORT)], { cwd: root, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
try {
  for (const u of ['alice', 'bob', 'carol']) await req('PUT', `lobby/${u}`, { name: u[0].toUpperCase() + u.slice(1), at: TS });
  let log = tick();
  ok(/joined at slot/.test(log), 'server seats newcomers');
  const who = { alice: await req('GET', 'who/alice'), bob: await req('GET', 'who/bob'), carol: await req('GET', 'who/carol') };
  ok(who.alice && who.bob && who.carol && who.alice.uni === 'u1', 'all three are in universe u1');
  ok(new Set(Object.values(who).map((w) => w.slot)).size === 3, 'each has a different start');
  ok(!(await req('GET', 'lobby')), 'lobby emptied');
  const G = unpackGalaxy(JSON.parse(await req('GET', 'u/u1/pub/galaxy')));
  ok(G.planets.length === 1000 && G.starts.length === 8, 'galaxy published: 1000 planets, 8 starts');
  let priv = JSON.parse(await req('GET', 'u/u1/priv/alice'));
  const home = priv.me.home;
  ok(priv.planets[home] && priv.planets[home].ships.colony === 1, 'alice sees her home and her Colony Ship');

  // alice: build a mine, colonise the nearest empty terran world
  const target = G.planets.filter((p) => p.type === 'terran' && !p.natives && p.id !== home).sort((a, b) => dist(a, G.planets[home]) - dist(b, G.planets[home]))[0];
  await order('u1', 'alice', 'build', { p: home, k: 'mine' });
  await order('u1', 'alice', 'send', { path: [home, target.id], mission: 'colonise', ships: { colony: 1, corvette: 2 } });
  // bob tries to cheat: build on alice's planet and send ships he doesn't have
  await order('u1', 'bob', 'build', { p: home, k: 'mine' });
  await order('u1', 'bob', 'send', { path: [G.starts[who.bob.slot], home], mission: 'attack', ships: { battleship: 50 } });
  log = tick();
  ok(/refused: cannot build that here/.test(log) && /refused: only 0 Battleship docked/.test(log), "bob's forged orders are refused");
  ok(!(await req('GET', 'u/u1/cmd')), 'applied orders are removed');
  priv = JSON.parse(await req('GET', 'u/u1/priv/alice'));
  ok(priv.fleets.length === 1 && priv.fleets[0].path[1] === target.id, 'alice sees her own fleet and its destination');
  ok(priv.planets[home].q.length === 1, 'alice sees her build queue');
  const pubS = await req('GET', 'u/u1/pub/view');
  const pub = JSON.parse(pubS);
  ok(pub.fleets.length === 1 && pub.fleets[0].o === who.alice.slot, 'everyone sees one blip of alice\'s colour');
  ok(!/path|legs|mission|"ships"|cargo|alice|bob/.test(pubS), 'the public view holds no destination, route, ship list or account id');
  const bobPriv = await req('GET', 'u/u1/priv/bob');
  ok(!bobPriv.includes(`"${target.id}"`) && !/"fleets":\[\{/.test(bobPriv), "bob's private view does not include alice's fleet");
  const eta = priv.fleets[0].legs[0].arr;
  ok(eta - priv.t > 30 * 60000 && eta - priv.t < 3 * 3600000, `colony fleet takes ${((eta - priv.t) / 60000).toFixed(0)} minutes`);

  // once the fleet has had time to arrive, the colony exists and the mine is built
  tick((eta - priv.t) / 3600000 + 0.05);
  priv = JSON.parse(await req('GET', 'u/u1/priv/alice'));
  ok(Object.keys(priv.planets).length === 2 && priv.planets[target.id], 'colony founded after the real travel time');
  ok(priv.planets[home].b.mine === 3, 'mine upgrade finished');
  ok(priv.reports.some((r) => r.kind === 'colonised'), 'alice got a colonised report');
  const pub2 = JSON.parse(await req('GET', 'u/u1/pub/view'));
  ok(pub2.own[target.id] === who.alice.slot, 'everyone now sees alice\'s ring on the colony');

  // carol attacks bob while he is protected: refused
  await order('u1', 'carol', 'send', { path: [G.starts[who.carol.slot], G.starts[who.bob.slot]], mission: 'attack', ships: { corvette: 5 } });
  log = tick(0.01);
  ok(/new-player protection/.test(log), 'attacks on protected newcomers are refused');

  // after protection ends: carol attacks alice's home and loses to the lasers
  tick(72);
  await order('u1', 'carol', 'send', { path: [G.starts[who.carol.slot], home], mission: 'attack', ships: { corvette: 5 } });
  tick(0.01);
  const carolPriv = JSON.parse(await req('GET', 'u/u1/priv/carol'));
  const cf = carolPriv.fleets.find((f) => f.mission === 'attack');
  ok(!!cf, 'carol\'s attack is under way');
  tick((cf.legs[cf.legs.length - 1].arr - carolPriv.t) / 3600000 + 0.05);
  priv = JSON.parse(await req('GET', 'u/u1/priv/alice'));
  const battle = priv.reports.find((r) => r.kind === 'battle');
  ok(battle && battle.result === 'defender', `battle at alice's home: ${battle ? battle.result : 'none'} won`);
  const cp = JSON.parse(await req('GET', 'u/u1/priv/carol'));
  ok(cp.reports.some((r) => r.kind === 'battle'), 'carol got the battle report too');

  // fill u1 and overflow into u2
  for (let i = 0; i < 6; i++) await req('PUT', `lobby/extra${i}`, { name: `Extra ${i}`, at: TS });
  log = tick(0.01);
  const w5 = await req('GET', 'who/extra4'), w6 = await req('GET', 'who/extra5');
  ok(w5 && w5.uni === 'u1', 'the 8th player joins u1');
  ok(w6 && w6.uni === 'u2', 'the 9th player opens universe u2');
  ok((await req('GET', 'meta')).unis.length === 2, 'meta lists both universes');
} catch (e) {
  console.error(e);
  fails++;
} finally {
  db.kill();
}
console.log(fails ? `\n${fails} check(s) FAILED` : '\nall checks passed');
process.exit(fails ? 1 : 0);
