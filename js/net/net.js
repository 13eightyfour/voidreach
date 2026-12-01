// How a browser talks to the universe. Three modes:
//   live  - Google sign-in (Firebase Auth) + the Realtime Database REST API.
//           The browser can read the public map, its own private view and
//           post orders. It can't change anything directly: the server
//           checks and applies every order.
//   mock  - the same REST calls against tools/mockdb.js, no sign-in
//           (?db=http://localhost:9099&as=alice)
//   solo  - a private sandbox: the game engine runs right here in the browser
//           and saves to this browser only.
//
// Database layout under /vr:
//   meta                 { unis: [...], lastTick }
//   lobby/<uid>          { name, at }               a request for a rim world
//   who/<uid>            { uni, slot, alive }       (owner only) where you play
//   u/<uni>/pub/galaxy   JSON string: the map (written once)
//   u/<uni>/pub/view     JSON string: owners, fleet blips, leaderboard
//   u/<uni>/pub/stamp    { t }
//   u/<uni>/priv/<uid>   JSON string: your empire (owner only)
//   u/<uni>/cmd/<uid>/*  { type, d, at }            your orders (owner only, write-once)
//   u/<uni>/seen/<uid>   last visit (server time)
//   u/<uni>/srv          server-only full state
import { VR_DB_URL, FIREBASE } from '../config.js';
import { Engine } from '../game/engine.js';
import { generateGalaxy, unpackGalaxy } from '../game/galaxy.js';

const TS = { '.sv': 'timestamp' };
const FB_VER = '10.14.1';
const params = new URLSearchParams(location.search);

export function chooseMode() {
  if (params.has('solo')) return 'solo';
  const mockUrl = params.get('db') || localStorage.getItem('vr-db');
  if (mockUrl && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(mockUrl)) return 'mock';
  if (VR_DB_URL && FIREBASE.apiKey) return 'live';
  return 'solo';
}

class RestNet {
  constructor(mode) {
    this.mode = mode;
    this.url = (mode === 'mock' ? (params.get('db') || localStorage.getItem('vr-db')) : VR_DB_URL).replace(/\/+$/, '');
    this.offset = 0;
    this.uid = null;
    this.user = null;
    this.stamp = 0;
    this.galaxyCache = {};
  }
  now() { return Date.now() + this.offset; }

  async start() {
    if (this.mode === 'mock') {
      const as = params.get('as') || localStorage.getItem('vr-mock-as') || 'player1';
      this.uid = `mock-${as}`;
      this.user = { displayName: as };
      return true;
    }
    const appM = await import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app.js`);
    this.authM = await import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-auth.js`);
    this.app = appM.initializeApp(FIREBASE);
    this.auth = this.authM.getAuth(this.app);
    try { await this.authM.getRedirectResult(this.auth); } catch (e) { console.warn('redirect sign-in', e.code || e); }
    const user = await new Promise((res) => { const un = this.authM.onAuthStateChanged(this.auth, (u) => { un(); res(u); }); });
    this.user = user;
    this.uid = user ? user.uid : null;
    return !!user;
  }

  async signIn() {
    const provider = new this.authM.GoogleAuthProvider();
    try {
      const cred = await this.authM.signInWithPopup(this.auth, provider);
      this.user = cred.user; this.uid = cred.user.uid;
      return true;
    } catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) {
        await this.authM.signInWithRedirect(this.auth, provider);
        return false;
      }
      throw e;
    }
  }
  async signOut() { if (this.auth) await this.authM.signOut(this.auth); location.reload(); }

  async token() { return this.mode === 'live' && this.auth.currentUser ? this.auth.currentUser.getIdToken() : null; }

  async req(method, path, body) {
    const tok = await this.token();
    const r = await fetch(`${this.url}/vr/${path}.json${tok ? `?auth=${tok}` : ''}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`);
    return r.json();
  }

  async who() { return this.req('GET', `who/${this.uid}`); }
  async join(name) { return this.req('PUT', `lobby/${this.uid}`, { name, at: TS }); }
  async lobbyPending() { return !!(await this.req('GET', `lobby/${this.uid}`).catch(() => null)); }

  async galaxy(uni) {
    if (this.galaxyCache[uni]) return this.galaxyCache[uni];
    const str = await this.req('GET', `u/${uni}/pub/galaxy`);
    if (!str) return null;
    return (this.galaxyCache[uni] = unpackGalaxy(JSON.parse(str)));
  }

  // tells the server we're here, and measures the server clock
  async hello(uni) {
    const t0 = Date.now();
    const t = await this.req('PUT', `u/${uni}/seen/${this.uid}`, TS);
    const t1 = Date.now();
    if (typeof t === 'number') this.offset = t - (t0 + t1) / 2;
  }

  async poll(uni, force = false) {
    const st = await this.req('GET', `u/${uni}/pub/stamp`);
    if (!force && st && st.t === this.stamp) return null;
    const [pubS, privS] = await Promise.all([this.req('GET', `u/${uni}/pub/view`), this.req('GET', `u/${uni}/priv/${this.uid}`)]);
    this.stamp = st ? st.t : 0;
    return { pub: pubS ? JSON.parse(pubS) : null, priv: privS ? JSON.parse(privS) : null };
  }

  async send(uni, type, data) {
    await this.req('POST', `u/${uni}/cmd/${this.uid}`, { type, d: JSON.stringify(data), at: TS });
    return { queued: true };
  }
}

// ---------------------------------------------------------------- the solo sandbox
const SOLO_KEY = 'vr-solo-v1';
class SoloNet {
  constructor() {
    this.mode = 'solo';
    this.uid = 'solo';
    this.user = { displayName: 'You' };
    this.speed = Math.max(1, Math.min(3600, +params.get('speed') || 1));
    this.pending = [];
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(SOLO_KEY) || 'null'); } catch { saved = null; }
    if (saved && saved.state) {
      this.G = generateGalaxy(saved.state.seed);
      this.engine = new Engine(saved.state, this.G);
      // resume the sandbox clock where the save left it, plus the real time spent away
      this.vBase = (saved.vAt || Date.now()) + Math.max(0, Date.now() - (saved.rAt || Date.now()));
      this.rBase = Date.now();
    } else {
      const now = Date.now();
      this.G = generateGalaxy(`solo-${now}`);
      this.engine = new Engine(Engine.create('solo', `solo-${now}`, now, this.G), this.G);
      this.vBase = now; this.rBase = Date.now();
    }
  }
  now() { return this.vBase + (Date.now() - this.rBase) * this.speed; }
  async start() { return true; }
  async signIn() { return true; }
  async signOut() { localStorage.removeItem(SOLO_KEY); location.reload(); }
  save() {
    try { localStorage.setItem(SOLO_KEY, JSON.stringify({ state: this.engine.s, vAt: this.now(), rAt: Date.now() })); } catch (e) { console.warn('solo save failed', e); }
  }
  async who() { const p = this.engine.s.players.solo; return p ? { uni: 'solo', slot: p.slot, alive: p.alive } : null; }
  async join(name) { this.engine.join('solo', name, this.now()); this.save(); }
  async lobbyPending() { return false; }
  async galaxy() { return this.G; }
  async hello() {}
  async poll() {
    const now = this.now();
    const cmds = this.pending.splice(0);
    const res = this.engine.advance(now, cmds);
    this.save();
    return { pub: this.engine.publicView(now), priv: this.engine.privateView('solo', now), results: res };
  }
  async send(uni, type, data) {
    this.pending.push({ ...data, uid: 'solo', type, at: this.now() });
    const out = await this.poll();
    const r = out.results && out.results[out.results.length - 1];
    return { applied: true, err: r ? r.err : null, data: out };
  }
}

export function makeNet() {
  const mode = chooseMode();
  return mode === 'solo' ? new SoloNet() : new RestNet(mode);
}
