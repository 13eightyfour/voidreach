// Voidreach: start-up, sign-in, joining, and the loop that keeps the view
// in step with the server.
import { makeNet } from './net/net.js';
import { UniverseView, fmtDur } from './render/universe.js';
import { UI } from './ui/ui.js';
import { generateGalaxy } from './game/galaxy.js';
import { PLANET_TYPES } from './game/data.js';
import { SIZE_NAMES } from './game/rules.js';
import { esc } from './ui/format.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const net = makeNet();
const app = {
  net, mode: net.mode, G: null, pub: null, priv: null, uni: null, mySlot: -1, selected: null, view: null, ui: null, pickMode: null,
  now: () => net.now(),
};
window.voidreach = app; // handy for debugging in the console

// ---------------------------------------------------------------- view
function makeView(G) {
  if (app.view) app.view.destroy();
  app.view = new UniverseView($('#view'), G, { onPick, onHover, now: app.now, lowFx: params.has('lowfx') });
  return app.view;
}

function onPick(hit) {
  if (app.pickMode) { if (hit && hit.planet != null) app.pickMode(hit.planet); return; }
  if (!app.ui) return;
  if (hit && hit.planet != null) app.select(hit.planet);
  else if (hit && hit.fleet) {
    if (hit.data && hit.data.mine) { app.ui.tab = 'fleets'; app.ui.renderDrawer(); app.ui.renderTop(); }
  } else app.select(null);
}

function onHover(hit, x, y) {
  const tip = $('#tip');
  if (!hit || !app.pub) { tip.style.display = 'none'; return; }
  let html = '';
  if (hit.planet != null) {
    const gp = app.G.planets[hit.planet];
    const slot = app.pub.own[hit.planet];
    const p = slot >= 0 ? app.pub.players[slot] : null;
    html = `<b>${esc(app.pub.names[hit.planet] || gp.name)}</b><br>${PLANET_TYPES[gp.type].name}${p ? ` · <span style="color:${p.color}">${esc(p.name)}</span>` : (app.pub.nat || []).includes(hit.planet) ? ' · natives' : ''}`;
  } else if (hit.fleet && hit.data) {
    const p = app.pub.players[hit.data.slot];
    if (hit.data.mine) html = `<b>Your fleet</b><br>${hit.data.f.mission}, arrives in ${fmtDur(hit.data.f.legs[hit.data.f.legs.length - 1].arr - app.now())}`;
    else html = `<b>${SIZE_NAMES[hit.data.sz]}</b><br>${p ? `<span style="color:${p.color}">${esc(p.name)}</span>` : 'unknown'} · destination unknown`;
  }
  tip.innerHTML = html;
  tip.style.display = 'block';
  tip.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
}

app.select = (id, { focus = false } = {}) => {
  app.selected = id;
  app.view.select(id);
  if (id != null && focus) app.view.focus(id);
  if (app.ui) { app.ui.renderPlanet(); if (app.ui.tab === 'research') app.ui.renderDrawer(); }
};
app.focusFleet = (fid) => {
  const o = app.view.fleetObjs.get(fid);
  if (o) app.view.focusPoint(o.g.position.x, o.g.position.z, 40);
};
app.send = async (type, data) => {
  const r = await net.send(app.uni, type, data);
  if (r && r.data) apply(r.data);
  return r;
};

function apply(data) {
  if (!data || !data.pub) return;
  app.pub = data.pub;
  if (data.priv) app.priv = data.priv;
  if (!app.priv) return;
  app.mySlot = app.priv.me.slot;
  app.view.setData({ pub: app.pub, priv: app.priv, mySlot: app.mySlot });
  app.ui.refresh();
  if (!app.priv.me.alive) showFallen();
}

// ---------------------------------------------------------------- intro screens
function intro(html) {
  const el = $('#intro');
  el.innerHTML = `<div class="introbox"><h1>VOIDREACH</h1><div class="tag">A shared universe of a thousand worlds. Up to eight empires.</div>${html}</div>`;
  el.classList.remove('hidden');
  return el;
}
const hideIntro = () => $('#intro').classList.add('hidden');
const modeLine = () => ({
  solo: '<div class="mode">Solo sandbox: this universe lives in this browser only.</div>',
  mock: `<div class="mode">Local test universe · playing as <b>${esc(net.user?.displayName)}</b></div>`,
  live: '',
}[net.mode]);

function waitClick(sel) { return new Promise((res) => { $(sel).onclick = res; }); }

async function signInScreen() {
  intro(`<p>Sign in so your empire follows you to any device. Voidreach never shows your email to other players. You choose a commander name next.</p>
    <button class="primary big" id="signin">Sign in with Google</button><div class="err" id="err"></div>`);
  for (;;) {
    await waitClick('#signin');
    try { if (await net.signIn()) return; } catch (e) { $('#err').textContent = e.message || String(e); }
  }
}

async function nameScreen(fallen) {
  const suggested = (net.user && net.user.displayName ? net.user.displayName.split(' ')[0] : '') || 'Commander';
  intro(`${modeLine()}${fallen ? '<p class="err">Your empire has fallen. Start again on a free rim world.</p>' : `<p>You begin on a temperate world at the outer rim, with a few ships and one Colony Ship. Harsher, richer worlds wait towards the core, and so do seven rivals.</p>`}
    <label class="field">Commander name<input id="cname" maxlength="24" value="${esc(suggested)}"></label>
    <button class="primary big" id="join">Claim a rim world</button><div class="err" id="err"></div>`);
  $('#cname').focus();
  for (;;) {
    await waitClick('#join');
    const name = $('#cname').value.trim().slice(0, 24);
    if (!name) { $('#err').textContent = 'Choose a name.'; continue; }
    try { await net.join(name); return; } catch (e) { $('#err').textContent = e.message || String(e); }
  }
}

async function waitSeat() {
  intro(`${modeLine()}<p>Your request is in. The server seats new commanders on its next turn, which is at most a minute away…</p><div class="spinner"></div>`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 4000));
    const who = await net.who().catch(() => null);
    if (who && who.alive) return who;
  }
}

let fallenShown = false;
async function showFallen() {
  if (fallenShown) return;
  fallenShown = true;
  await nameScreen(true);
  location.reload();
}

// ---------------------------------------------------------------- start
async function enter(who) {
  app.uni = who.uni;
  intro(`${modeLine()}<p>Charting the universe…</p><div class="spinner"></div>`);
  let G = null;
  for (let i = 0; i < 30 && !G; i++) { G = await net.galaxy(app.uni).catch(() => null); if (!G) await new Promise((r) => setTimeout(r, 3000)); }
  if (!G) { intro('<p class="err">The universe map could not be loaded. Please try again shortly.</p>'); return; }
  app.G = G;
  makeView(G);
  app.ui = new UI(app);
  await net.hello(app.uni).catch(() => {});
  const data = await net.poll(app.uni, true);
  apply(data);
  hideIntro();
  if (app.priv) app.select(app.priv.me.home, { focus: true });
  setTimeout(() => { if (app.priv) app.view.focus(app.priv.me.home, 70); }, 50);
  // keep in step
  const every = net.mode === 'solo' ? 2000 : 8000;
  setInterval(async () => {
    try { const d = await net.poll(app.uni); if (d) apply(d); } catch (e) { console.warn('poll', e); }
  }, every);
  setInterval(() => app.ui.tick(), 1000);
  if (net.mode !== 'solo') setInterval(() => net.hello(app.uni).catch(() => {}), 5 * 60000);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') { const d = await net.poll(app.uni, true).catch(() => null); if (d) apply(d); }
  });
}

async function main() {
  makeView(generateGalaxy('preview'));
  app.view.controls.autoRotate = true;
  app.view.controls.autoRotateSpeed = 0.25;
  intro(`<div class="spinner"></div>`);
  try {
    const signed = await net.start();
    if (!signed) await signInScreen();
    let who = await net.who().catch(() => null);
    if (!who || !who.alive) {
      if (!(await net.lobbyPending())) await nameScreen(who && who.alive === false);
      who = await net.who().catch(() => null);
      if (!who || !who.alive) who = await waitSeat();
    }
    await enter(who);
  } catch (e) {
    console.error(e);
    intro(`<p class="err">Something went wrong: ${esc(e.message || String(e))}</p><button class="primary" onclick="location.reload()">Try again</button>`);
  }
}
main();
