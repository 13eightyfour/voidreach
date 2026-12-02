// Small display helpers.
import { HOUR } from '../game/data.js';
export { fmtDur } from '../render/universe.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function num(v) {
  v = Math.floor(v || 0);
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'k';
  return String(v);
}
export const RES_LABEL = ['Ore', 'Crystal', 'Gas'];
export const RES_CLASS = ['ore', 'cry', 'gas'];
// labelled cost chips; red where this planet doesn't have enough
export function costHtml(cost, have) {
  return cost.map((c, i) => (c > 0 ? `<span class="rc ${RES_CLASS[i]}${have && (have[i] || 0) + 1e-6 < c ? ' short' : ''}" title="${RES_LABEL[i]}${have ? `: you have ${num(have[i] || 0)}` : ''}"><i>${RES_LABEL[i]}</i> ${num(c)}</span>` : '')).join('');
}
// "✓ Affordable" or what's missing and when this planet's production covers it
export function affordInfo(cost, have, rate, cap) {
  const short = cost.map((c, i) => Math.max(0, Math.ceil(c - (have[i] || 0))));
  if (short.every((v) => v <= 0)) return { ok: true, html: '✓ Affordable now' };
  const parts = short.map((v, i) => (v > 0 ? `${num(v)} ${RES_LABEL[i]}` : '')).filter(Boolean).join(', ');
  if (cap && cost.some((c) => c > cap)) return { ok: false, html: `Short ${parts} · needs a bigger Storage Depot (holds ${num(cap)})` };
  let hours = 0;
  for (let i = 0; i < 3; i++) if (short[i] > 0) hours = Math.max(hours, rate && rate[i] > 0 ? short[i] / rate[i] : Infinity);
  const when = hours === Infinity ? 'not produced here, so ship some in' : `affordable in ${fmtDurH(hours)}`;
  return { ok: false, html: `Short ${parts} · ${when}` };
}
function fmtDurH(h) {
  const m = Math.ceil(h * 60);
  if (m < 60) return `${m}m`;
  if (m < 48 * 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.round(m / 1440)}d`;
}
export function clock(t) {
  const d = new Date(t);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? hm : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${hm}`;
}
export function ago(ms) {
  if (ms < 60000) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / 60000)}m ago`;
  if (ms < 24 * HOUR) return `${Math.floor(ms / HOUR)}h ago`;
  return `${Math.floor(ms / (24 * HOUR))}d ago`;
}
// a planet's stockpile right now, predicted from the last server view
export function liveRes(pp, viewT, now) {
  const dtH = Math.max(0, now - viewT) / HOUR;
  return pp.res.map((v, i) => (v >= pp.cap ? v : Math.min(pp.cap, v + pp.rate[i] * dtH)));
}
