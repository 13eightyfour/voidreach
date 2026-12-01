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
export function costHtml(cost, have) {
  return cost.map((c, i) => (c > 0 ? `<span class="rc ${RES_CLASS[i]}${have && (have[i] || 0) + 1e-6 < c ? ' short' : ''}" title="${RES_LABEL[i]}">${num(c)}</span>` : '')).join('');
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
