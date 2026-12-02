// Panels: the top bar, the planet panel, the side drawer (empire, fleets,
// research, routes, reports, ranks, help) and the send-fleet / trade-route
// dialogs. The browser only predicts and displays: every button sends an
// order that the server checks and applies.
import {
  PLANET_TYPES, BUILDINGS, BUILDING_KEYS, TECHS, TECH_KEYS, SHIPS, SHIP_KEYS, DEFENCES, DEF_KEYS, HOUR, MIN, FACTIONS, SHIELD_HOURS,
} from '../game/data.js';
import {
  lvl, tech, buildingCost, buildingTime, buildingMax, buildingName, techCost, techTime, techLabNeed, unitTime, fleetSpeed,
  planLegs, refuelMs, fuelCost, cargoCap, fastestPath, dist, isWarship, maxShipsPerMission, countShips, SIZE_NAMES, legMs,
} from '../game/rules.js';
import { esc, num, costHtml, affordInfo, fmtDur, clock, ago, liveRes, RES_LABEL, RES_CLASS } from './format.js';

const $ = (sel, root = document) => root.querySelector(sel);
const shipsText = (ships) => Object.entries(ships || {}).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${(SHIPS[k] || DEFENCES[k] || { name: k }).name}`).join(', ') || 'none';
const pips = (n, max = 5) => '<span class="pips">' + Array.from({ length: max }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('') + '</span>';
const MISSION_NAMES = { attack: 'Attack & capture', colonise: 'Colonise', move: 'Move / reinforce', scout: 'Scout', trade: 'Trade run', return: 'Returning' };

export class UI {
  constructor(app) {
    this.app = app;
    this.tab = null;
    this.ptab = 'build';
    this.dialog = null;
    this.seenReports = new Set(JSON.parse(localStorage.getItem('vr-seen-reports') || '[]'));
    this.pending = [];
    this.top = $('#top');
    this.panel = $('#planet');
    this.drawer = $('#drawer');
    this.top.addEventListener('click', (e) => this.onClick(e));
    this.panel.addEventListener('click', (e) => this.onClick(e));
    this.drawer.addEventListener('click', (e) => this.onClick(e));
    $('#modal').addEventListener('click', (e) => this.onClick(e));
    this.panel.addEventListener('input', (e) => { if (e.target.dataset.count) this.updateAfford(); });
    this.drawer.addEventListener('change', (e) => { if (e.target.id === 'pay-from') { this.payFrom = +e.target.value; this.renderDrawer(true); } });
    this.panel.addEventListener('focusout', () => setTimeout(() => { if (this.panelDirty && !this.panel.contains(document.activeElement)) this.renderPlanet(); }, 50));
  }

  get G() { return this.app.G; }
  get pub() { return this.app.pub; }
  get priv() { return this.app.priv; }
  get me() { return this.app.priv && this.app.priv.me; }
  now() { return this.app.now(); }
  pname(i) { return (this.pub && this.pub.names && this.pub.names[i]) || this.G.planets[i].name; }
  ownerSlot(i) { return this.pub ? this.pub.own[i] : -1; }
  slotPlayer(s) { return this.pub && this.pub.players[s]; }
  isMine(i) { return !!(this.priv && this.priv.planets[i]); }
  myPlanets() { return this.priv ? Object.keys(this.priv.planets).map(Number) : []; }
  res(i) { const pp = this.priv.planets[i]; return liveRes(pp, this.priv.t, this.now()); }

  // ------------------------------------------------------------ refresh
  refresh() {
    this.renderTop();
    if (this.panel.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') this.panelDirty = true;
    else this.renderPlanet(false);
    this.renderDrawer(false);
    if (this.dialog && this.dialog.refresh) this.dialog.refresh();
    this.checkReports();
    if (this.pub) this.pending = this.pending.filter((p) => p.at > this.pub.t - 2000);
    this.tick();
  }

  toast(text, kind = '') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = text;
    $('#toasts').appendChild(el);
    setTimeout(() => el.classList.add('out'), 5200);
    setTimeout(() => el.remove(), 6000);
  }

  checkReports() {
    if (!this.priv) return;
    this.toasted ||= new Set();
    const fresh = this.priv.reports.filter((r) => !this.seenReports.has(r.id) && !this.toasted.has(r.id));
    for (const r of fresh) this.toasted.add(r.id);
    {
      for (const r of fresh.slice(0, 4).reverse()) this.toast(`<b>${esc(r.title)}</b><br>${esc(r.text || '')}`, r.kind === 'error' || r.kind === 'lost' || (r.kind === 'battle' && ((r.result === 'attacker') !== (r.attacker.slot === this.me.slot))) ? 'bad' : 'good');
    }
    this.unread = this.priv.reports.filter((r) => !this.seenReports.has(r.id)).length;
  }
  markReportsSeen() {
    if (!this.priv) return;
    for (const r of this.priv.reports) this.seenReports.add(r.id);
    localStorage.setItem('vr-seen-reports', JSON.stringify([...this.seenReports].slice(-300)));
    this.unread = 0;
    this.renderTop();
  }

  // a line under each cost saying whether this planet can pay, filled in by tick()
  affordSlot(p, cost, unit = '') {
    return `<div class="aff" data-aff="${p}" data-cost="${cost.join(',')}" ${unit ? `data-unit="${unit}"` : ''}></div>`;
  }

  updateAfford() {
    if (!this.priv) return;
    for (const el of document.querySelectorAll('[data-aff]')) {
      const p = +el.dataset.aff, pp = this.priv.planets[p];
      if (!pp) continue;
      const row = el.closest('.row');
      let cost = el.dataset.cost.split(',').map(Number);
      if (el.dataset.unit) {
        // ships and defences: show the total for the number typed in
        const inp = row && row.querySelector('[data-count]');
        const n = Math.max(1, Math.min(1000, parseInt((inp && inp.value) || '1', 10) || 1));
        cost = cost.map((c) => c * n);
        const label = row && row.querySelector('.rc2 .cl');
        if (label) label.textContent = n > 1 ? `Total for ${n}` : 'Each';
      }
      const have = this.res(p);
      const chips = row && row.querySelector('.rc2 .chips');
      if (chips) { const h = costHtml(cost, have); if (chips._h !== h) { chips.innerHTML = h; chips._h = h; } }
      const info = affordInfo(cost, have, pp.rate, pp.cap);
      if (info.ok && row && row.dataset.lock) info.html = '✓ Enough resources, once unlocked';
      if (el._h !== info.html) { el.innerHTML = info.html; el._h = info.html; }
      el.className = `aff ${info.ok ? 'ok' : 'short'}`;
      if (row && !row.dataset.lock) {
        const btn = row.querySelector(':scope > button, .buy button');
        if (btn) btn.disabled = !info.ok;
      }
    }
  }

  // ------------------------------------------------------------ per-second updates
  tick() {
    const now = this.now();
    this.updateAfford();
    for (const el of document.querySelectorAll('[data-end]')) el.textContent = fmtDur(+el.dataset.end - now);
    for (const el of document.querySelectorAll('[data-ps]')) {
      const s = +el.dataset.ps, e = +el.dataset.pe;
      el.style.width = `${Math.max(0, Math.min(100, ((now - s) / (e - s)) * 100)).toFixed(1)}%`;
    }
    if (this.priv) {
      for (const el of document.querySelectorAll('[data-res]')) {
        const [p, i] = el.dataset.res.split(':').map(Number);
        if (this.priv.planets[p]) el.textContent = num(this.res(p)[i]);
      }
    }
    const st = $('#netstate');
    if (st && this.pub) {
      const age = now - this.pub.t;
      st.textContent = this.app.mode === 'solo' ? 'Solo sandbox' : age > 5 * MIN ? `Server quiet ${fmtDur(age)}` : `Live · updated ${fmtDur(age)} ago`;
      st.className = age > 5 * MIN && this.app.mode !== 'solo' ? 'warn' : '';
    }
  }

  // ------------------------------------------------------------ clicks
  async onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const a = b.dataset.act, d = b.dataset;
    const app = this.app;
    switch (a) {
      case 'tab': this.tab = this.tab === d.tab ? null : d.tab; if (this.tab === 'reports') this.markReportsSeen(); this.renderDrawer(); this.renderTop(); break;
      case 'close-drawer': this.tab = null; this.renderDrawer(); this.renderTop(); break;
      case 'close-planet': app.select(null); break;
      case 'ptab': this.ptab = d.tab; this.renderPlanet(); break;
      case 'focus': app.select(+d.p, { focus: true }); if (window.innerWidth < 760) { this.tab = null; this.renderDrawer(); } break;
      case 'focus-fleet': app.focusFleet(d.f); break;
      case 'home': if (this.me) app.select(this.me.home, { focus: true }); break;
      case 'build': this.order('build', { p: +d.p, k: d.k }, `${buildingName(d.k, this.G.planets[+d.p])} ordered`); break;
      case 'unit': {
        const n = Math.max(1, Math.min(1000, parseInt($(`#n-${d.k}`, this.panel)?.value || '1', 10) || 1));
        this.order('unit', { p: +d.p, k: d.k, n }, `${n} × ${(SHIPS[d.k] || DEFENCES[d.k]).name} ordered`);
        break;
      }
      case 'cancel': this.order('cancel', { p: +d.p, q: d.q }, 'Cancel ordered (75% refund)'); break;
      case 'research': {
        const p = +($('#pay-from', this.drawer)?.value ?? this.me.home);
        this.order('research', { k: d.k, p }, `${TECHS[d.k].name} research ordered`);
        break;
      }
      case 'cancel-research': this.order('cancel', { p: this.me.research.p, q: 'r' }, 'Research cancel ordered'); break;
      case 'send': this.openSend(+d.p, d.dest != null ? +d.dest : null); break;
      case 'send-to': this.openSend(this.bestSource(+d.p), +d.p); break;
      case 'route': this.openRoute(+d.p); break;
      case 'unroute': this.order('unroute', { id: d.id }, 'The route will close after the current trip'); break;
      case 'rename': {
        const cur = this.pname(+d.p);
        const name = prompt('Rename this planet (max 24 characters):', cur);
        if (name != null) this.order('rename', { p: +d.p, name }, 'Rename ordered');
        break;
      }
      case 'signout': if (confirm(app.mode === 'solo' ? 'Delete this solo sandbox and start over?' : 'Sign out of Voidreach?')) app.net.signOut(); break;
      case 'dlg-close': this.closeDialog(); break;
      case 'report-toggle': b.closest('.report').classList.toggle('open'); break;
      default: if (this.dialog && this.dialog.onAct) this.dialog.onAct(a, d, b);
    }
  }

  async order(type, data, okText) {
    try {
      const r = await this.app.send(type, data);
      if (r && r.applied) {
        if (r.err) this.toast(`<b>Order refused</b><br>${esc(r.err)}`, 'bad');
        else this.toast(esc(okText), 'good');
      } else {
        this.pending.push({ at: this.now(), text: okText });
        this.toast(`${esc(okText)}<br><small>The server applies it within a minute.</small>`);
        this.renderTop();
      }
    } catch (e) {
      console.error(e);
      this.toast(`<b>Could not send the order</b><br>${esc(e.message)}`, 'bad');
    }
  }

  // ------------------------------------------------------------ top bar
  renderTop() {
    const me = this.me, pub = this.pub;
    if (!me || !pub) { this.top.innerHTML = ''; return; }
    const now = this.now();
    const mine = this.myPlanets();
    const fleets = (this.priv.fleets || []).length;
    const r = me.research;
    const alerts = (this.priv.alerts || []).length;
    const btn = (tab, label, badge) => `<button class="tb ${this.tab === tab ? 'on' : ''}" data-act="tab" data-tab="${tab}">${label}${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
    this.top.innerHTML = `
      <div class="brand" data-act="home" title="Go to your home world">VOIDREACH</div>
      <div class="cmdr"><span class="dot" style="background:${me.color}"></span><b>${esc(me.name)}</b><span class="fac">${esc(me.faction)}</span></div>
      <div class="stats">
        <span title="Planets held">◉ ${mine.length}</span>
        <span title="Fleets in flight">➤ ${fleets}</span>
        ${r ? `<span class="rs" title="Researching">⚗ ${esc(TECHS[r.k].name)} ${r.lvl} · <b data-end="${r.end}"></b></span>` : '<span class="muted" title="No research running">⚗ idle</span>'}
        ${me.shieldUntil > now ? `<span class="shield" title="New-player protection: nobody can attack you, unless you attack a player first">⛨ <b data-end="${me.shieldUntil}"></b></span>` : ''}
        ${alerts ? `<span class="alert" data-act="tab" data-tab="fleets">⚠ ${alerts} inbound</span>` : ''}
        ${this.pending.length ? `<span class="pend" title="Orders on their way to the server">⏳ ${this.pending.length}</span>` : ''}
      </div>
      <nav>
        ${btn('empire', 'Empire')}${btn('fleets', 'Fleets', alerts || '')}${btn('research', 'Research')}${btn('routes', 'Routes')}${btn('reports', 'Reports', this.unread || '')}${btn('ranks', 'Ranks')}${btn('help', '?')}
      </nav>
      <div id="netstate"></div>`;
  }

  // ------------------------------------------------------------ planet panel
  // a fingerprint of what a panel shows, so it only redraws when something changed
  // (live numbers like stockpiles and countdowns update in place every second)
  panelKey(id) {
    const pp = this.priv && this.priv.planets[id];
    const strip = pp ? { ...pp, res: pp.res.map((v, i) => v >= pp.cap) , pop: Math.round(pp.pop * 10) } : null;
    return JSON.stringify([id, this.ptab, strip, this.pub && this.pub.own[id], this.pub && this.pub.names[id], this.priv && this.priv.intel && this.priv.intel[id], this.priv && this.priv.alerts, this.me && this.me.tech, Math.floor(Date.now() / 15000)]);
  }

  renderPlanet(force = true) {
    this.panelDirty = false;
    const id = this.app.selected;
    if (id == null || !this.pub) { this.panel.classList.add('hidden'); this.panel.innerHTML = ''; this.lastPanelKey = null; return; }
    const key = this.panelKey(id);
    if (!force && key === this.lastPanelKey) return;
    this.lastPanelKey = key;
    this.panel.classList.remove('hidden');
    const gp = this.G.planets[id], T = PLANET_TYPES[gp.type];
    const slot = this.ownerSlot(id), owner = this.slotPlayer(slot);
    const mine = this.isMine(id);
    const natives = (this.pub.nat || []).includes(id) && slot < 0;
    const head = `
      <div class="ph">
        <div class="pt"><span class="tdot" style="background:${T.color}"></span><h2>${esc(this.pname(id))}</h2>
          ${mine ? `<button class="ib" data-act="rename" data-p="${id}" title="Rename">✎</button>` : ''}
          <button class="ib close" data-act="close-planet" title="Close">✕</button></div>
        <div class="psub">${T.name} · size ${gp.size.toFixed(2)} · harshness ${pips(T.hab)}</div>
        <div class="owner">${owner ? `<span class="dot" style="background:${owner.color}"></span>${esc(owner.name)} <span class="fac">${esc(owner.faction)}</span>${mine ? ' <span class="you">you</span>' : ''}` : natives ? '<span class="dot nat"></span>Natives (defended)' : '<span class="muted">Unclaimed</span>'}</div>
      </div>
      <div class="pinfo">
        <div><label>Atmosphere</label>${esc(T.atmos)}</div>
        <div><label>Surface</label>${gp.temp}°C</div>
        <div><label>Richness</label>×${gp.rich.toFixed(2)} <span class="muted">(${RES_LABEL.map((n, i) => `${n[0]}${T.bias[i].toFixed(1)}`).join(' ')})</span></div>
        <div><label>Colonising</label>Habitation ${T.hab}${this.me ? ` <span class="${tech(this.me, 'habitation') >= T.hab ? 'ok' : 'bad'}">(you have ${tech(this.me, 'habitation')})</span>` : ''}</div>
      </div>`;
    this.panel.innerHTML = head + (mine ? this.ownPlanetBody(id) : this.otherPlanetBody(id, natives));
    this.tick();
  }

  otherPlanetBody(id, natives) {
    const gp = this.G.planets[id];
    const intel = this.priv && this.priv.intel && this.priv.intel[id];
    const mine = this.myPlanets();
    let travel = '';
    if (mine.length) {
      const near = mine.reduce((a, b) => (dist(this.G.planets[a], gp) < dist(this.G.planets[b], gp) ? a : b));
      travel = `<div class="hint">${fmtDur(legMs(dist(this.G.planets[near], gp), 1 * (1 + 0.1 * tech(this.me, 'propulsion'))))} from ${esc(this.pname(near))} at Freighter speed (direct).</div>`;
    }
    const intelHtml = intel ? `
      <div class="sect"><h4>Scout report · ${ago(this.now() - intel.t)}</h4>
        <div class="kv"><label>Ships</label>${esc(shipsText(intel.ships))}</div>
        <div class="kv"><label>Defences</label>${esc(shipsText(intel.def))}</div>
        <div class="kv"><label>Buildings</label>${esc(Object.entries(intel.b || {}).map(([k, v]) => `${BUILDINGS[k] ? BUILDINGS[k].name : k} ${v}`).join(', ') || 'none')}</div>
        <div class="kv"><label>Population</label>${intel.pop}M</div>
        <div class="kv"><label>Stockpile</label>${costHtml(intel.res)}</div>
      </div>` : `<div class="hint">${natives ? `Natives here (about ${gp.natives || '?'}M people) keep a militia. Defeat it and they join your empire.` : this.ownerSlot(id) >= 0 ? 'Send Scouts to see what defends it.' : 'Empty. A Colony Ship can settle it.'}</div>`;
    return `<div class="pbody">${travel}${intelHtml}
      ${this.me && this.me.alive ? `<div class="actions"><button class="primary" data-act="send-to" data-p="${id}">Send fleet here</button></div>` : ''}</div>`;
  }

  ownPlanetBody(id) {
    const pp = this.priv.planets[id];
    const res = this.res(id);
    const resRows = [0, 1, 2].map((i) => `
      <div class="resrow ${RES_CLASS[i]}"><label>${RES_LABEL[i]}</label><b data-res="${id}:${i}">${num(res[i])}</b><span class="muted">/ ${num(pp.cap)}</span><span class="rate">+${num(pp.rate[i])}/h</span></div>`).join('');
    const tabs = ['build', 'yard', 'dock'].map((t) => `<button class="${this.ptab === t ? 'on' : ''}" data-act="ptab" data-tab="${t}">${{ build: 'Buildings', yard: 'Shipyard', dock: 'Dock & fleets' }[t]}</button>`).join('');
    const body = this.ptab === 'build' ? this.buildTab(id, pp, res) : this.ptab === 'yard' ? this.yardTab(id, pp, res) : this.dockTab(id, pp);
    return `
      <div class="pres">${resRows}
        <div class="resrow pop"><label>People</label><b>${pp.pop.toFixed(2)}M</b><span class="muted">/ ${pp.popCap.toFixed(1)}M</span><span class="rate" title="How fully staffed the extractors are">work ${(pp.wf * 100).toFixed(0)}%</span></div>
      </div>
      <div class="ptabs">${tabs}</div>
      <div class="pbody">${body}</div>`;
  }

  buildQueue(id, pp) {
    if (!pp.q.length) return '';
    let t = null;
    const rows = pp.q.map((q, i) => {
      const start = q.start != null ? q.start : t;
      const end = start != null ? start + q.dur : null;
      t = end;
      return `<div class="qi"><span>${esc(buildingName(q.k, this.G.planets[id]))} ${q.lvl}</span>
        ${i === 0 && end ? `<div class="bar"><i data-ps="${start}" data-pe="${end}"></i></div><b data-end="${end}"></b>` : `<div class="bar dim"></div><span class="muted">${fmtDur(q.dur)}</span>`}</div>`;
    }).join('');
    return `<div class="queue"><h4>Construction <button class="link" data-act="cancel" data-p="${id}" data-q="b" title="Cancel the last item (75% refund)">cancel last</button></h4>${rows}</div>`;
  }

  buildTab(id, pp, res) {
    const gp = this.G.planets[id];
    let html = this.buildQueue(id, pp);
    let group = '';
    for (const k of BUILDING_KEYS) {
      const B = BUILDINGS[k];
      if (B.notOn && B.notOn.includes(gp.type)) continue;
      if (B.group !== group) { group = B.group; html += `<h4 class="grp">${group}</h4>`; }
      const cur = lvl(pp.b, k), queued = pp.q.filter((q) => q.k === k).length;
      const next = cur + queued + 1;
      let why = '';
      if (next > buildingMax(k)) why = 'Highest level';
      for (const [bk, need] of Object.entries((B.req && B.req.b) || {})) if (!why && lvl(pp.b, bk) < need) why = `Needs ${BUILDINGS[bk].name} ${need}`;
      for (const [tk, need] of Object.entries((B.req && B.req.tech) || {})) if (!why && tech(this.me, tk) < need) why = `Needs ${TECHS[tk].name} ${need}`;
      if (!why && pp.q.length >= 4) why = 'Queue full';
      const cost = buildingCost(k, next, gp);
      const top = next > buildingMax(k);
      html += `<div class="row ${why ? 'locked' : ''}" ${why ? 'data-lock="1"' : ''}>
        <div class="rn"><b>${esc(buildingName(k, gp))}</b> <span class="lv">${cur ? `Lv ${cur}` : 'not built'}</span>${queued ? `<span class="qd">→ ${cur + queued}</span>` : ''}
          <div class="rd">${esc(B.desc)}</div></div>
        <div class="rc2">${top ? '' : `<span class="cl">${cur + queued ? `Lv ${next} costs` : 'Costs'}</span><span class="chips">${costHtml(cost, res)}</span><span class="tm">⏱ ${fmtDur(buildingTime(k, next, gp, this.me))}</span>`}${why ? `<span class="why">${esc(why)}</span>` : ''}</div>
        ${top ? '' : this.affordSlot(id, cost)}
        <button data-act="build" data-p="${id}" data-k="${k}" disabled>${cur + queued ? `Lv ${next}` : 'Build'}</button>
      </div>`;
    }
    return html;
  }

  unitQueue(id, pp) {
    if (!pp.uq.length) return '';
    const now = this.now();
    let t = null;
    const rows = pp.uq.map((u, i) => {
      const start = u.start != null ? u.start : t;
      const end = start != null ? start + u.n * u.each : null;
      t = end;
      const done = start != null ? Math.min(u.n, Math.max(u.done, Math.floor((now - start) / u.each))) : 0;
      return `<div class="qi"><span>${u.n} × ${esc((SHIPS[u.k] || DEFENCES[u.k]).name)}${done ? ` <span class="muted">(${done} done)</span>` : ''}</span>
        ${i === 0 && end ? `<div class="bar"><i data-ps="${start}" data-pe="${end}"></i></div><b data-end="${end}"></b>` : `<div class="bar dim"></div><span class="muted">${fmtDur(u.n * u.each)}</span>`}</div>`;
    }).join('');
    return `<div class="queue"><h4>Shipyard queue <button class="link" data-act="cancel" data-p="${id}" data-q="u" title="Cancel the last order (75% refund for unbuilt units)">cancel last</button></h4>${rows}</div>`;
  }

  yardTab(id, pp, res) {
    const gp = this.G.planets[id];
    let html = this.unitQueue(id, pp);
    const row = (k, D, isShip) => {
      let why = '';
      if (isShip && lvl(pp.b, 'shipyard') < D.yard) why = `Needs Shipyard ${D.yard}`;
      if (!why && D.hub && lvl(pp.b, 'hub') < 1) why = 'Needs a Manufacturing Hub';
      for (const [tk, need] of Object.entries(D.req || {})) if (!why && tech(this.me, tk) < need) why = `Needs ${TECHS[tk].name} ${need}`;
      if (!why && pp.uq.length >= 8) why = 'Queue full';
      const have = isShip ? (pp.ships[k] || 0) : (pp.def[k] || 0);
      const stats = `<span title="Attack">⚔${num(D.atk)}</span><span title="Shield">⛨${num(D.sh)}</span><span title="Hull">♥${num(D.hp)}</span>${isShip ? `<span title="Speed">»${D.speed}</span>${D.cargo ? `<span title="Cargo">▣${num(D.cargo)}</span>` : ''}` : ''}`;
      return `<div class="row ${why ? 'locked' : ''}" ${why ? 'data-lock="1"' : ''}>
        <div class="rn"><b>${esc(D.name)}</b> <span class="lv">${have ? `${have} here` : ''}</span><div class="rd">${esc(D.desc)}</div><div class="stats">${stats}</div></div>
        <div class="rc2"><span class="cl">Each</span><span class="chips">${costHtml(D.cost, res)}</span><span class="tm">⏱ ${fmtDur(unitTime(k, pp, this.me, gp))} each</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</div>
        ${this.affordSlot(id, D.cost, k)}
        ${why ? '<button disabled>Build</button>' : `<div class="buy"><input id="n-${k}" type="number" min="1" max="1000" value="1" data-count="${k}"><button data-act="unit" data-p="${id}" data-k="${k}" disabled>Build</button></div>`}
      </div>`;
    };
    html += '<h4 class="grp">Ships</h4>' + SHIP_KEYS.map((k) => row(k, SHIPS[k], true)).join('');
    html += '<h4 class="grp">Defences</h4>' + DEF_KEYS.map((k) => row(k, DEFENCES[k], false)).join('');
    return html;
  }

  dockTab(id, pp) {
    const alerts = (this.priv.alerts || []).filter((a) => a.p === id);
    const list = (units, defs) => Object.entries(units || {}).filter(([, n]) => n > 0).map(([k, n]) => `<div class="unit"><span>${esc(defs[k].name)}</span><b>${num(n)}</b></div>`).join('') || '<div class="muted">none</div>';
    const routes = (this.priv.routes || []).filter((r) => r.a === id || r.b === id);
    return `
      ${alerts.map((a) => `<div class="alertbox">⚠ A hostile ${SIZE_NAMES[a.sz].toLowerCase()} (${esc(this.slotPlayer(a.o)?.name || 'unknown')}) arrives in <b data-end="${a.eta}"></b></div>`).join('')}
      <div class="sect"><h4>Docked ships</h4><div class="units">${list(pp.ships, SHIPS)}</div></div>
      <div class="sect"><h4>Defences${pp.shield ? ` · shield ${num(pp.shield)}/round` : ''}</h4><div class="units">${list(pp.def, DEFENCES)}</div></div>
      <div class="actions">
        <button class="primary" data-act="send" data-p="${id}" ${countShips(pp.ships) ? '' : 'disabled'}>Send fleet…</button>
        <button data-act="route" data-p="${id}" ${(pp.ships.freighter || 0) > 0 && lvl(pp.b, 'spaceport') > 0 ? '' : 'disabled'} title="${lvl(pp.b, 'spaceport') ? 'Needs docked Freighters' : 'Needs a Spaceport'}">New trade route…</button>
      </div>
      <div class="hint">Ships you don't send stay here as the planet's defence.</div>
      ${routes.length ? `<div class="sect"><h4>Trade routes here</h4>${routes.map((r) => `<div class="kv">${esc(this.pname(r.a))} ⇄ ${esc(this.pname(r.b))} · ${r.n} Freighters</div>`).join('')}</div>` : ''}`;
  }

  bestSource(dest) {
    const mine = this.myPlanets().filter((i) => countShips(this.priv.planets[i].ships) > 0);
    if (!mine.length) return this.me.home;
    const gd = this.G.planets[dest];
    return mine.reduce((a, b) => (dist(this.G.planets[a], gd) <= dist(this.G.planets[b], gd) ? a : b));
  }

  // ------------------------------------------------------------ drawer
  renderDrawer(force = true) {
    if (!this.tab || !this.priv) { this.drawer.classList.add('hidden'); this.drawer.innerHTML = ''; this.lastDrawerKey = null; return; }
    if (this.drawer.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
    const key = JSON.stringify([this.tab, this.app.selected, this.priv.fleets, this.priv.routes, this.priv.reports.length && this.priv.reports[0].id, this.priv.me, this.priv.alerts, Object.keys(this.priv.planets), this.pub.players, Math.floor(Date.now() / 15000)]);
    if (!force && key === this.lastDrawerKey) return;
    this.lastDrawerKey = key;
    this.drawer.classList.remove('hidden');
    const title = { empire: 'Empire', fleets: 'Fleets', research: 'Research', routes: 'Trade routes', reports: 'Reports', ranks: 'Ranks', help: 'How to play' }[this.tab];
    const body = this[`tab_${this.tab}`]();
    this.drawer.innerHTML = `<div class="dh"><h3>${title}</h3><button class="ib close" data-act="close-drawer">✕</button></div><div class="db">${body}</div>`;
    this.tick();
  }

  tab_empire() {
    const ids = this.myPlanets();
    const tot = [0, 0, 0];
    const rows = ids.map((i) => {
      const pp = this.priv.planets[i], r = this.res(i);
      for (let k = 0; k < 3; k++) tot[k] += r[k];
      const busy = pp.q.length ? `🔨${pp.q.length}` : '';
      const ub = pp.uq.length ? `🚀${pp.uq.length}` : '';
      return `<tr data-act="focus" data-p="${i}" class="click"><td><span class="tdot" style="background:${PLANET_TYPES[this.G.planets[i].type].color}"></span>${esc(this.pname(i))}${i === this.me.home ? ' ⌂' : ''}</td>
        <td class="ore" data-res="${i}:0">${num(r[0])}</td><td class="cry" data-res="${i}:1">${num(r[1])}</td><td class="gas" data-res="${i}:2">${num(r[2])}</td>
        <td>${pp.pop.toFixed(1)}M</td><td>${num(countShips(pp.ships))}</td><td>${busy} ${ub}</td></tr>`;
    }).join('');
    const rate = [0, 1, 2].map((k) => ids.reduce((a, i) => a + this.priv.planets[i].rate[k], 0));
    return `<div class="hint">Each planet keeps its own stockpile. Use trade routes or fleet cargo to move resources where you build.</div>
      <div class="totals">${[0, 1, 2].map((k) => `<div class="${RES_CLASS[k]}"><label>${RES_LABEL[k]}</label><b>${num(tot[k])}</b><span>+${num(rate[k])}/h</span></div>`).join('')}</div>
      <table class="tbl"><thead><tr><th>Planet</th><th>Ore</th><th>Cry</th><th>Gas</th><th>Pop</th><th>Ships</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <div class="hint">Labs ${this.me.labs} · Manufacturing Hubs ${this.me.hubs} (allowed ${1 + Math.floor(ids.length / 15)}) · Max ${maxShipsPerMission(this.me)} ships per mission</div>`;
  }

  tab_fleets() {
    const now = this.now();
    const alerts = (this.priv.alerts || []).map((a) => `<div class="alertbox click" data-act="focus" data-p="${a.p}">⚠ Hostile ${SIZE_NAMES[a.sz].toLowerCase()} of ${esc(this.slotPlayer(a.o)?.name || 'unknown')} heading for <b>${esc(this.pname(a.p))}</b>, arrives in <b data-end="${a.eta}"></b> (${clock(a.eta)})</div>`).join('');
    const fl = [...(this.priv.fleets || [])].sort((a, b) => a.legs[a.legs.length - 1].arr - b.legs[b.legs.length - 1].arr);
    const rows = fl.map((f) => {
      const eta = f.legs[f.legs.length - 1].arr;
      const dest = f.path[f.path.length - 1];
      const stops = f.path.length - 2;
      return `<div class="fleet click" data-act="focus-fleet" data-f="${f.id}">
        <div><b>${MISSION_NAMES[f.mission] || f.mission}</b> → ${esc(this.pname(dest))}${stops > 0 ? ` <span class="muted">via ${stops} stop${stops > 1 ? 's' : ''}</span>` : ''}</div>
        <div class="muted">${esc(shipsText(f.ships))}${f.cargo && f.cargo.some((v) => v > 0) ? ` · cargo ${costHtml(f.cargo)}` : ''}</div>
        <div>Arrives in <b data-end="${eta}"></b> <span class="muted">(${clock(eta)})</span></div>
        <div class="bar"><i data-ps="${f.legs[0].dep}" data-pe="${eta}"></i></div></div>`;
    }).join('');
    return `${alerts}${rows || '<div class="muted">No fleets in flight. Select one of your planets, open "Dock & fleets", and send one.</div>'}
      <div class="hint">Once launched, a fleet can't be recalled. Rivals see a blip moving along its current leg, never where it is going. Sensor Arrays warn you when hostile fleets close in on your planets.</div>`;
  }

  tab_research() {
    const me = this.me;
    const mine = this.myPlanets();
    const pay = this.payFrom != null && this.isMine(this.payFrom) ? this.payFrom : this.app.selected != null && this.isMine(this.app.selected) ? this.app.selected : me.home;
    const r = me.research;
    const payRes = this.priv.planets[pay] ? this.res(pay) : [0, 0, 0];
    const cur = r ? `<div class="sect current"><h4>Researching ${esc(TECHS[r.k].name)} ${r.lvl}</h4><div class="bar"><i data-ps="${r.start}" data-pe="${r.end}"></i></div><div>Done in <b data-end="${r.end}"></b> (${clock(r.end)}) <button class="link" data-act="cancel-research">cancel</button></div></div>` : '';
    const opts = mine.map((i) => `<option value="${i}" ${i === pay ? 'selected' : ''}>${esc(this.pname(i))}</option>`).join('');
    const rows = TECH_KEYS.map((k) => {
      const T = TECHS[k], L = tech(me, k), next = L + 1;
      const need = techLabNeed(k, next);
      const cost = techCost(k, next);
      let why = r ? 'Busy' : me.labs < need ? `Needs ${need} lab levels` : '';
      return `<div class="row ${why && why !== 'Busy' ? 'locked' : ''}" ${why ? 'data-lock="1"' : ''}><div class="rn"><b>${T.name}</b> <span class="lv">Lv ${L}</span><div class="rd">${esc(T.desc)}</div></div>
        <div class="rc2"><span class="cl">Lv ${next} costs</span><span class="chips">${costHtml(cost, payRes)}</span><span class="tm">⏱ ${fmtDur(techTime(k, next, me.labs))}</span>${why ? `<span class="why">${why === 'Busy' ? 'Another research is running' : why}</span>` : ''}</div>
        ${this.priv.planets[pay] ? this.affordSlot(pay, cost) : ''}
        <button data-act="research" data-k="${k}" disabled>Lv ${next}</button></div>`;
    }).join('');
    return `${cur}<div class="kv"><label>Pay from</label><select id="pay-from">${opts}</select></div>
      <div class="hint">Research covers your whole empire, but it is paid from one planet's stockpile. Research Lab levels across all your planets add up: they unlock techs and speed research (now ${me.labs}).</div>${rows}`;
  }

  tab_routes() {
    const rs = this.priv.routes || [];
    const rows = rs.map((r) => {
      const w = (arr) => arr.map((v, i) => (v > 0 ? RES_LABEL[i] : '')).filter(Boolean).join(' + ') || 'nothing';
      return `<div class="fleet"><div><b>${esc(this.pname(r.a))} ⇄ ${esc(this.pname(r.b))}</b> ${r.stopping ? '<span class="muted">(closing)</span>' : ''}</div>
        <div class="muted">${r.n} Freighters · out: ${w(r.out)} · back: ${w(r.back)} · ${r.trips} trips</div>
        ${r.stopping ? '' : `<button class="link" data-act="unroute" data-id="${r.id}">close route</button>`}</div>`;
    }).join('');
    return `${rows || '<div class="muted">No trade routes yet.</div>'}
      <div class="hint">To start a route, select a planet with a Spaceport and docked Freighters, open "Dock & fleets" and choose "New trade route". Freighters shuttle back and forth for good. Closing a route docks them after their current trip.</div>`;
  }

  reportHtml(r) {
    const when = `<span class="muted">${ago(this.now() - r.t)}</span>`;
    let detail = '';
    if (r.kind === 'battle') {
      const kinds = new Set([...Object.keys(r.attacker.before), ...Object.keys(r.defender.shipsBefore), ...Object.keys(r.defender.defBefore)]);
      const tr = (label, b, a) => Object.keys(b).map((k) => `<tr><td>${label}</td><td>${(SHIPS[k] || DEFENCES[k]).name}</td><td>${num(b[k])}</td><td>${num(a[k] || 0)}</td></tr>`).join('');
      detail = `<table class="tbl"><thead><tr><th></th><th>Unit</th><th>Before</th><th>After</th></tr></thead><tbody>
        ${tr(esc(r.attacker.name), r.attacker.before, r.attacker.after)}${tr(esc(r.defender.name), r.defender.shipsBefore, r.defender.shipsAfter)}${tr(esc(r.defender.name), r.defender.defBefore, r.defender.defAfter)}
        </tbody></table><div class="muted">${r.rounds} round(s)${r.defender.shield ? ` · planetary shield ${num(r.defender.shield)}/round` : ''}. Half of the destroyed defences were patched up for whoever holds the planet.</div>`;
      void kinds;
    }
    const cls = { battle: 'b', captured: 'g', colonised: 'g', research: 'g', lost: 'r', error: 'r', fallen: 'r', bounce: 'y', route: 'y', scout: 'c', arrived: 'c', joined: 'c' }[r.kind] || '';
    return `<div class="report ${cls}">
      <div class="rh" ${detail ? 'data-act="report-toggle"' : ''}><b>${esc(r.title)}</b> ${when}</div>
      <div class="rt">${esc(r.text || '')} ${r.p != null ? `<button class="link" data-act="focus" data-p="${r.p}">show</button>` : ''}</div>
      ${detail ? `<div class="rdetail">${detail}</div>` : ''}</div>`;
  }

  tab_reports() { return (this.priv.reports || []).map((r) => this.reportHtml(r)).join('') || '<div class="muted">Nothing yet.</div>'; }

  tab_ranks() {
    const ps = Object.entries(this.pub.players).sort((a, b) => b[1].score - a[1].score);
    const now = this.now();
    return `<table class="tbl"><thead><tr><th>#</th><th>Commander</th><th>Planets</th><th>Score</th></tr></thead><tbody>
      ${ps.map(([slot, p], i) => `<tr class="${+slot === this.me.slot ? 'me' : ''}"><td>${i + 1}</td><td><span class="dot" style="background:${p.color}"></span>${esc(p.name)} <span class="fac">${esc(p.faction)}</span>${p.shield > now ? ' <span title="New-player protection">⛨</span>' : ''}${p.dormant ? ' <span class="muted">dormant</span>' : ''}</td><td>${p.planets}</td><td>${num(p.score)}</td></tr>`).join('')}
      </tbody></table>
      <div class="hint">Up to 8 commanders share this universe. When it is full, newcomers open the next one. Score counts planets, buildings, research and military strength.</div>`;
  }

  tab_help() {
    return `<div class="help">
      <p><b>Goal:</b> grow from one rim world into an empire. Colonise, harvest, build, research, and take planets from rivals.</p>
      <p><b>Moving around:</b> drag to pan, scroll or pinch to zoom, right-drag (or two fingers) to tilt and turn. Click a planet to select it. Your planets wear your faction's ring.</p>
      <p><b>Harsh worlds pay:</b> worlds grow harsher but richer towards the core. Research <i>Habitation</i> to colonise harsher types, and build Habitat Domes so people can live there. Extractors need workers.</p>
      <p><b>Every planet keeps its own stockpile.</b> Build where the resources are, or ship them with fleet cargo or trade routes (Spaceport plus Freighters).</p>
      <p><b>Fleets travel in real time:</b> about an hour to a near neighbour, days across the universe. Several short hops are faster than one long jump, but you can only hop through your own planets (a short refuelling stop each). The send dialog finds the fastest route for you. Fuel is Gas from the launch planet.</p>
      <p><b>No recalls.</b> Once launched, a fleet flies until it arrives. Ships you leave behind defend the planet.</p>
      <p><b>Battles</b> happen when a fleet arrives at someone else's planet: up to 6 rounds against the docked ships, defences and planetary shield. If every defender falls, the attacker takes the planet with everything built on it. If not, the survivors fly home.</p>
      <p><b>Secrecy:</b> rivals see your fleets only as blips with a rough size, moving along their current leg. They never see the destination or which ships are aboard. Scouts reveal what defends a planet.</p>
      <p><b>Timing:</b> the server settles everything at its exact time, including production, arrivals and battles, even while you are away. It runs every minute, so orders take effect within about a minute.</p>
      <p><b>Protection:</b> new players can't be attacked for ${SHIELD_HOURS} hours, unless they attack another player first. Empires left alone for 14 days go dormant; after 30 days they fall to the natives.</p>
      <p class="muted">${this.app.mode === 'solo' ? 'You are in the solo sandbox: this universe lives only in this browser.' : 'Signed in as ' + esc(this.app.net.user?.email || this.app.net.user?.displayName || '') + '.'} <button class="link" data-act="signout">${this.app.mode === 'solo' ? 'reset sandbox' : 'sign out'}</button></p>
    </div>`;
  }

  // ------------------------------------------------------------ dialogs
  closeDialog() {
    $('#modal').classList.add('hidden');
    $('#modal').innerHTML = '';
    $('#pickbar').classList.add('hidden');
    this.app.pickMode = null;
    this.app.view.setPreviewPath(null);
    this.dialog = null;
  }
  openSend(from, dest) { this.dialog = new SendDialog(this, from, dest); this.dialog.render(); }
  openRoute(from) { this.dialog = new RouteDialog(this, from); this.dialog.render(); }

  pick(prompt, cb) {
    $('#modal').classList.add('hidden');
    const bar = $('#pickbar');
    bar.innerHTML = `<span>${esc(prompt)}</span><button data-act="pick-cancel">Back</button>`;
    bar.classList.remove('hidden');
    bar.onclick = (e) => { if (e.target.dataset.act === 'pick-cancel') done(null); };
    const done = (id) => {
      bar.classList.add('hidden');
      this.app.pickMode = null;
      $('#modal').classList.remove('hidden');
      if (id != null) cb(id); else this.dialog && this.dialog.render();
    };
    this.app.pickMode = done;
  }
}

// ---------------------------------------------------------------- send a fleet
class SendDialog {
  constructor(ui, from, dest) {
    this.ui = ui;
    this.from = from;
    this.dest = dest;
    this.ships = {};
    this.cargo = [0, 0, 0];
    this.routeMode = 'fast';
    this.mission = null;
  }
  get pp() { return this.ui.priv.planets[this.from]; }

  missions() {
    const ui = this.ui, d = this.dest;
    if (d == null) return [];
    const ships = this.ships;
    const has = (k) => (ships[k] || 0) > 0;
    const war = Object.keys(ships).some((k) => ships[k] > 0 && isWarship(k));
    const onlyScouts = Object.keys(ships).every((k) => !(ships[k] > 0) || k === 'scout') && has('scout');
    const slot = ui.ownerSlot(d);
    if (slot === ui.me.slot) return ['move'];
    const out = [];
    const natives = (ui.pub.nat || []).includes(d);
    if (slot >= 0 || natives) { if (war) out.push('attack'); }
    else if (has('colony')) out.push('colonise');
    if (onlyScouts) out.push('scout');
    return out;
  }

  plan() {
    const ui = this.ui, me = ui.me;
    if (this.dest == null || this.dest === this.from) return null;
    const ships = Object.fromEntries(Object.entries(this.ships).filter(([, n]) => n > 0));
    const speed = fleetSpeed(Object.keys(ships).length ? ships : { freighter: 1 }, me);
    const ref = refuelMs(me);
    const via = new Set(ui.myPlanets());
    const fast = fastestPath(ui.G, this.from, this.dest, via, speed, ref);
    const direct = [this.from, this.dest];
    const path = this.routeMode === 'fast' ? fast : direct;
    const now = ui.now();
    const legs = planLegs(ui.G, path, now, speed, ref);
    const dLegs = planLegs(ui.G, direct, now, speed, ref), fLegs = planLegs(ui.G, fast, now, speed, ref);
    return { ships, speed, path, legs, eta: legs[legs.length - 1].arr, directEta: dLegs[0].arr, fastEta: fLegs[fLegs.length - 1].arr, fast, fuel: fuelCost(ui.G, path, ships), cap: cargoCap(ships, me) };
  }

  render() {
    const ui = this.ui;
    const pp = this.pp;
    if (!pp) return ui.closeDialog();
    const mine = ui.myPlanets().filter((i) => countShips(ui.priv.planets[i].ships) > 0 || i === this.from);
    const shipRows = Object.entries(pp.ships).filter(([, n]) => n > 0).map(([k, n]) => `
      <tr><td>${esc(SHIPS[k].name)}</td><td class="muted">${num(n)} docked</td>
        <td><input type="number" min="0" max="${n}" value="${this.ships[k] || 0}" data-ship="${k}"></td>
        <td><button class="link" data-act="ship-all" data-k="${k}" data-n="${n}">all</button> <button class="link" data-act="ship-none" data-k="${k}">none</button></td></tr>`).join('');
    const m = $('#modal');
    m.innerHTML = `<div class="dialog">
      <div class="dh"><h3>Send a fleet</h3><button class="ib close" data-act="dlg-close">✕</button></div>
      <div class="db">
        <div class="kv"><label>From</label><select id="send-from">${mine.map((i) => `<option value="${i}" ${i === this.from ? 'selected' : ''}>${esc(ui.pname(i))}</option>`).join('')}</select></div>
        <table class="tbl ships"><tbody>${shipRows || '<tr><td class="muted">No ships docked here.</td></tr>'}</tbody></table>
        <div class="kv"><label>Destination</label>${this.dest != null ? `<b>${esc(ui.pname(this.dest))}</b> <span class="muted">${PLANET_TYPES[ui.G.planets[this.dest].type].name}${ui.ownerSlot(this.dest) >= 0 ? ` · ${esc(ui.slotPlayer(ui.ownerSlot(this.dest))?.name || '')}` : (ui.pub.nat || []).includes(this.dest) ? ' · natives' : ' · unclaimed'}</span>` : '<span class="muted">none yet</span>'}
          <button data-act="pick-dest">${this.dest != null ? 'Change' : 'Pick on the map'}</button></div>
        <div id="send-sum"></div>
      </div>
      <div class="df"><span class="warn">Once launched, a fleet can't be recalled.</span><button data-act="dlg-close">Cancel</button><button class="primary" data-act="launch" id="launch">Launch</button></div>
    </div>`;
    m.classList.remove('hidden');
    $('#send-from').onchange = (e) => { this.from = +e.target.value; this.ships = {}; this.render(); };
    for (const inp of m.querySelectorAll('[data-ship]')) inp.oninput = () => { this.ships[inp.dataset.ship] = Math.max(0, Math.min(+inp.max, parseInt(inp.value || '0', 10) || 0)); this.summary(); };
    this.summary();
  }

  summary() {
    const ui = this.ui, el = $('#send-sum');
    if (!el) return;
    const p = this.plan();
    const total = countShips(this.ships);
    const ms = this.missions();
    if (!ms.includes(this.mission)) this.mission = ms[0] || null;
    let err = '';
    if (!total) err = 'Choose some ships.';
    else if (this.dest == null) err = 'Pick a destination.';
    else if (this.dest === this.from) err = 'That is the launch planet.';
    else if (!ms.length) err = ui.ownerSlot(this.dest) >= 0 || (ui.pub.nat || []).includes(this.dest) ? 'Attacking needs at least one warship (or send only Scouts to scout).' : 'Settling an empty planet needs a Colony Ship (or send only Scouts to scout it).';
    else if (total > maxShipsPerMission(ui.me)) err = `At most ${maxShipsPerMission(ui.me)} ships per mission. Research Command for more.`;
    else if (this.mission === 'colonise' && tech(ui.me, 'habitation') < PLANET_TYPES[ui.G.planets[this.dest].type].hab) err = `${PLANET_TYPES[ui.G.planets[this.dest].type].name} worlds need Habitation ${PLANET_TYPES[ui.G.planets[this.dest].type].hab}.`;
    else if (this.mission === 'attack') {
      const o = ui.slotPlayer(ui.ownerSlot(this.dest));
      if (o && o.shield > ui.now()) err = `${o.name} is under new-player protection for ${fmtDur(o.shield - ui.now())}.`;
    }
    const res = ui.res(this.from);
    let html = '';
    if (p && total) {
      const cargoMax = p.cap;
      this.cargo = this.cargo.map((v) => Math.min(v, cargoMax));
      if (!err && (this.cargo[0] > res[0] || this.cargo[1] > res[1] || this.cargo[2] + p.fuel > res[2])) err = `Not enough at ${ui.pname(this.from)} for fuel (${num(p.fuel)} Gas) and cargo.`;
      const hops = p.fast.length - 2;
      html += `<div class="kv"><label>Mission</label><select id="send-mission">${ms.map((x) => `<option value="${x}" ${x === this.mission ? 'selected' : ''}>${MISSION_NAMES[x]}</option>`).join('') || '<option>-</option>'}</select></div>
        <div class="kv route"><label>Route</label>
          <label class="radio"><input type="radio" name="rm" value="fast" ${this.routeMode === 'fast' ? 'checked' : ''}> Fastest${hops > 0 ? ` via ${hops} of your planets` : ' (direct)'}: <b>${fmtDur(p.fastEta - ui.now())}</b></label>
          <label class="radio"><input type="radio" name="rm" value="direct" ${this.routeMode === 'direct' ? 'checked' : ''}> Direct: <b>${fmtDur(p.directEta - ui.now())}</b></label></div>
        <div class="legs">${p.legs.map((l) => `<span>${esc(ui.pname(l.from))} → ${esc(ui.pname(l.to))} <i>${fmtDur(l.arr - l.dep)}</i></span>`).join('')}</div>
        <div class="kv"><label>Cargo</label>${[0, 1, 2].map((i) => `<span class="cg ${RES_CLASS[i]}">${RES_LABEL[i]} <input type="number" min="0" value="${this.cargo[i]}" data-cargo="${i}"></span>`).join('')}<span class="muted">room ${num(cargoMax)}</span></div>
        <div class="kv"><label>Fuel</label><span class="rc gas">${num(p.fuel)}</span> <span class="muted">Gas from ${esc(ui.pname(this.from))} (has ${num(res[2])})</span></div>
        <div class="kv"><label>Arrives</label><b>${clock(p.eta)}</b> <span class="muted">in ${fmtDur(p.eta - ui.now())}</span></div>`;
    }
    if (err) html += `<div class="err">${esc(err)}</div>`;
    el.innerHTML = html;
    $('#launch').disabled = !!err || !p;
    ui.app.view.setPreviewPath(p ? p.path : null);
    const ms2 = $('#send-mission');
    if (ms2) ms2.onchange = (e) => { this.mission = e.target.value; this.summary(); };
    for (const r of el.querySelectorAll('input[name=rm]')) r.onchange = () => { this.routeMode = r.value; this.summary(); };
    for (const inp of el.querySelectorAll('[data-cargo]')) inp.onchange = () => { this.cargo[+inp.dataset.cargo] = Math.max(0, parseInt(inp.value || '0', 10) || 0); this.summary(); };
  }

  onAct(a, d) {
    if (a === 'ship-all') { this.ships[d.k] = +d.n; this.render(); }
    if (a === 'ship-none') { this.ships[d.k] = 0; this.render(); }
    if (a === 'pick-dest') this.ui.pick('Click the destination planet', (id) => { this.dest = id; this.render(); });
    if (a === 'launch') {
      const p = this.plan();
      if (!p) return;
      this.ui.order('send', { path: p.path, mission: this.mission, ships: p.ships, cargo: this.cargo }, `Fleet launched for ${this.ui.pname(this.dest)}`);
      this.ui.closeDialog();
    }
  }
  refresh() { if (!this.ui.priv.planets[this.from]) this.ui.closeDialog(); }
}

// ---------------------------------------------------------------- open a trade route
class RouteDialog {
  constructor(ui, from) {
    this.ui = ui; this.from = from; this.to = null; this.n = 1;
    this.out = [1, 0, 0]; this.back = [0, 0, 0]; this.keep = 2000;
  }
  render() {
    const ui = this.ui, pp = ui.priv.planets[this.from];
    if (!pp) return ui.closeDialog();
    const gf = ui.G.planets[this.from];
    const others = ui.myPlanets().filter((i) => i !== this.from).sort((a, b) => dist(ui.G.planets[a], gf) - dist(ui.G.planets[b], gf));
    if (this.to == null && others.length) this.to = others[0];
    const fr = pp.ships.freighter || 0;
    this.n = Math.min(Math.max(1, this.n), fr);
    const wsel = (name, arr) => [0, 1, 2].map((i) => `<label class="chk ${RES_CLASS[i]}"><input type="checkbox" data-w="${name}" data-i="${i}" ${arr[i] ? 'checked' : ''}> ${RES_LABEL[i]}</label>`).join('');
    let info = '';
    if (this.to != null) {
      const me = ui.me, speed = fleetSpeed({ freighter: 1 }, me), ref = refuelMs(me);
      const path = fastestPath(ui.G, this.from, this.to, new Set(ui.myPlanets()), speed, ref);
      const legs = planLegs(ui.G, path, 0, speed, ref);
      this.path = path;
      const trip = legs[legs.length - 1].arr;
      const cap = cargoCap({ freighter: this.n }, me, lvl(pp.b, 'spaceport'));
      info = `<div class="kv"><label>Trip</label>${fmtDur(trip)} each way${path.length > 2 ? ` via ${path.length - 2} stop(s)` : ''} · ${num(cap)} cargo per trip · about ${num(cap / (2 * trip / HOUR))}/h each way</div>`;
      ui.app.view.setPreviewPath(path);
    }
    const m = $('#modal');
    m.innerHTML = `<div class="dialog">
      <div class="dh"><h3>New trade route from ${esc(ui.pname(this.from))}</h3><button class="ib close" data-act="dlg-close">✕</button></div>
      <div class="db">
        ${others.length ? `<div class="kv"><label>To</label><select id="rt-to">${others.map((i) => `<option value="${i}" ${i === this.to ? 'selected' : ''}>${esc(ui.pname(i))}</option>`).join('')}</select></div>
        <div class="kv"><label>Freighters</label><input id="rt-n" type="number" min="1" max="${fr}" value="${this.n}"> <span class="muted">of ${fr} docked</span></div>
        <div class="kv"><label>Carry there</label>${wsel('out', this.out)}</div>
        <div class="kv"><label>Carry back</label>${wsel('back', this.back)}</div>
        <div class="kv"><label>Leave behind</label><input id="rt-keep" type="number" min="0" step="500" value="${this.keep}"> <span class="muted">of each resource at both ends</span></div>
        ${info}
        <div class="hint">Freighters load as much as they can of the ticked resources (split evenly, above what you leave behind) and shuttle back and forth until you close the route.</div>` : '<div class="err">You need a second planet first.</div>'}
      </div>
      <div class="df"><button data-act="dlg-close">Cancel</button><button class="primary" data-act="rt-create" ${others.length && fr ? '' : 'disabled'}>Open route</button></div></div>`;
    m.classList.remove('hidden');
    const to = $('#rt-to');
    if (to) to.onchange = (e) => { this.to = +e.target.value; this.render(); };
    const n = $('#rt-n');
    if (n) n.onchange = (e) => { this.n = parseInt(e.target.value || '1', 10) || 1; this.render(); };
    const kp = $('#rt-keep');
    if (kp) kp.onchange = (e) => { this.keep = Math.max(0, parseInt(e.target.value || '0', 10) || 0); };
    for (const c of m.querySelectorAll('[data-w]')) c.onchange = () => { this[c.dataset.w][+c.dataset.i] = c.checked ? 1 : 0; };
  }
  onAct(a) {
    if (a === 'rt-create' && this.to != null) {
      this.ui.order('route', { path: this.path, n: this.n, out: this.out, back: this.back, keep: this.keep }, `Trade route ${this.ui.pname(this.from)} ⇄ ${this.ui.pname(this.to)} opened`);
      this.ui.closeDialog();
    }
  }
}
