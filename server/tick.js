// Voidreach's server turn. A Cloud Run job runs this every minute (Cloud
// Scheduler). The server is the only thing that knows the whole truth. Each
// turn it:
//   1. reads players' new orders (each stamped by the database clock),
//   2. replays orders, arrivals and battles in exact time order up to now,
//   3. seats newcomers on free rim worlds (opening a new universe when full),
//   4. writes the public view (everyone) and each player's private view
//      (that player only), then removes the orders it applied.
//
//   VR_DB_URL                 optional override (e.g. http://localhost:9099 for the mock)
//   FIREBASE_SERVICE_ACCOUNT  JSON key, only when running off Google Cloud
//   VR_NOW_OFFSET_H           testing only: pretend it is this many hours later
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Engine } from '../js/game/engine.js';
import { generateGalaxy, packGalaxy, unpackGalaxy } from '../js/game/galaxy.js';
import { VR_DB_URL } from '../js/config.js';

const DB = (process.env.VR_DB_URL || VR_DB_URL || '').replace(/\/+$/, '');
const ROOT = 'vr';
const ON_GCP = !!(process.env.CLOUD_RUN_JOB || process.env.K_SERVICE);
const SCOPES = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const t0 = Date.now();
const offset = (+process.env.VR_NOW_OFFSET_H || 0) * 3600000;
const clock = () => Date.now() + offset;

// ---------------------------------------------------------------- auth (no stored keys on Google Cloud)
const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
async function accessToken() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw && ON_GCP) {
    const r = await fetch(`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=${SCOPES.replace(' ', ',')}`, { headers: { 'Metadata-Flavor': 'Google' } });
    if (!r.ok) throw new Error(`metadata token failed: ${r.status} ${await r.text()}`);
    return (await r.json()).access_token;
  }
  if (!raw) return null;
  const sa = JSON.parse(raw);
  const iat = Math.floor(Date.now() / 1000);
  const claim = { iss: sa.client_email, aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600, scope: SCOPES };
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claim))}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
  });
  if (!r.ok) throw new Error(`token request failed: ${r.status} ${await r.text()}`);
  return (await r.json()).access_token;
}

let TOKEN = null;
async function db(method, p, body) {
  const q = TOKEN ? `?access_token=${TOKEN}` : '';
  const r = await fetch(`${DB}/${ROOT}/${p}.json${q}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${await r.text()}`);
  return r.json();
}
const encode = (obj) => zlib.gzipSync(JSON.stringify(obj), { level: 9 }).toString('base64');
const decode = (str) => JSON.parse(zlib.gunzipSync(Buffer.from(str, 'base64')).toString('utf8'));

// ---------------------------------------------------------------- one universe
async function loadUniverse(uni, now) {
  const srv = await db('GET', `u/${uni}/srv`);
  if (srv) {
    const state = decode(srv);
    const G = generateGalaxy(state.seed);
    return { uni, engine: new Engine(state, G), G, fresh: false };
  }
  const seed = `${uni}-${now}`;
  const G = generateGalaxy(seed);
  // publish the map once; browsers read it from here
  await db('PUT', `u/${uni}/pub/galaxy`, JSON.stringify(packGalaxy(G)));
  console.log(`${uni}: new universe created (seed ${seed})`);
  return { uni, engine: new Engine(Engine.create(uni, seed, now, G), G), G, fresh: true };
}

async function main() {
  if (!DB) { console.log('No database configured (js/config.js VR_DB_URL): nothing to do.'); return; }
  if (!process.env.FIREBASE_SERVICE_ACCOUNT && !process.env.VR_DB_URL && !ON_GCP) { console.log('No credentials: nothing to do.'); return; }
  TOKEN = await accessToken();
  // never let two turns overlap (the scheduler starts one every minute)
  const lock = await db('GET', 'meta/lock');
  if (lock && lock > Date.now()) { console.log('another turn is still running; skipping'); return; }
  await db('PUT', 'meta/lock', Date.now() + 50000);
  try { await turn(); } finally { await db('PUT', 'meta/lock', null); }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

async function turn() {
  const meta = (await db('GET', 'meta')) || {};
  const unis = Array.isArray(meta.unis) && meta.unis.length ? [...meta.unis] : ['u1'];
  const lobby = (await db('GET', 'lobby')) || {};
  const who = (await db('GET', 'who')) || {};
  const worlds = [];
  for (const uni of unis) {
    const now = clock();
    const w = await loadUniverse(uni, now);
    const rawCmds = (await db('GET', `u/${uni}/cmd`)) || {};
    const seen = (await db('GET', `u/${uni}/seen`)) || {};
    const readAt = clock();
    const cmds = [];
    const consumed = [];
    for (const [uid, list] of Object.entries(rawCmds)) {
      for (const [id, c] of Object.entries(list || {})) {
        consumed.push(`cmd/${uid}/${id}`);
        let d = {};
        try { d = JSON.parse(c.d || '{}'); } catch { continue; }
        if (!d || typeof d !== 'object') continue;
        cmds.push({ ...d, uid, type: c.type, at: (+c.at || readAt) + offset });
      }
    }
    const results = w.engine.advance(readAt, cmds, Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, +v + offset])));
    for (const r of results) if (r.err) console.log(`${uni}: ${r.uid.slice(0, 6)} ${r.type} refused: ${r.err}`);
    w.consumed = consumed;
    w.now = readAt;
    worlds.push(w);
  }

  // seat newcomers (and fallen players starting again)
  const seated = {};
  const waiting = Object.entries(lobby).sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
  for (const [uid, req] of waiting) {
    const prev = who[uid];
    const order = [...worlds].sort((a, b) => (prev && a.uni === prev.uni ? -1 : 0) - (prev && b.uni === prev.uni ? -1 : 0));
    let placed = null;
    for (const w of order) {
      const pl = w.engine.s.players[uid];
      if (pl && pl.alive) { placed = { uni: w.uni, slot: pl.slot }; break; }
      const slot = w.engine.join(uid, req.name, w.now);
      if (slot !== null) { placed = { uni: w.uni, slot }; console.log(`${w.uni}: ${String(req.name).slice(0, 24)} joined at slot ${slot}`); break; }
    }
    if (!placed) {
      const uni = `u${worlds.length + 1}`;
      const w = await loadUniverse(uni, clock());
      w.consumed = []; w.now = clock();
      worlds.push(w); unis.push(uni);
      const slot = w.engine.join(uid, req.name, w.now);
      placed = { uni, slot };
      console.log(`${uni}: ${String(req.name).slice(0, 24)} joined at slot ${slot}`);
    }
    seated[uid] = placed;
  }

  // save and publish
  const top = { 'meta/unis': unis, 'meta/lastTick': clock() };
  for (const w of worlds) {
    const e = w.engine, now = w.now;
    const patch = {
      srv: encode(e.s),
      'pub/view': JSON.stringify(e.publicView(now)),
      'pub/stamp': { t: now },
    };
    for (const uid of Object.keys(e.s.players)) {
      const pl = e.s.players[uid];
      patch[`priv/${uid}`] = JSON.stringify(e.privateView(uid, now));
      const cur = { uni: w.uni, slot: pl.slot, alive: !!pl.alive };
      const old = who[uid];
      if (!seated[uid] && (!old || old.uni !== cur.uni || old.slot !== cur.slot || old.alive !== cur.alive)) top[`who/${uid}`] = cur;
    }
    for (const p of w.consumed) patch[p] = null;
    await db('PATCH', `u/${w.uni}`, patch);
    const alive = Object.values(e.s.players).filter((p) => p.alive).length;
    console.log(`${w.uni}: ${alive} player(s), ${Object.keys(e.s.fleets).length} fleet(s) in flight, ${w.consumed.length} order(s), state ${(patch.srv.length / 1024).toFixed(0)}KB`);
  }
  for (const [uid, pl] of Object.entries(seated)) { top[`who/${uid}`] = { ...pl, alive: true }; top[`lobby/${uid}`] = null; }
  await db('PATCH', '', top);
}

main().catch((e) => { console.error(e); process.exit(1); });
