// A tiny in-memory stand-in for the Firebase Realtime Database REST API, for
// testing the shared universe locally:  node tools/mockdb.js [port]
// Then in the browser console:  localStorage.setItem('vr-db', 'http://localhost:9099')
import http from 'node:http';

const port = +(process.env.PORT || process.argv[2] || 9099);
let root = {};

const resolveTs = (v) => {
  if (v && typeof v === 'object') {
    if (v['.sv'] === 'timestamp') return Date.now();
    for (const k of Object.keys(v)) v[k] = resolveTs(v[k]);
  }
  return v;
};
const parts = (p) => p.replace(/\.json$/, '').split('/').filter(Boolean);
function get(ps) { let n = root; for (const p of ps) { if (n == null || typeof n !== 'object') return null; n = n[p]; } return n ?? null; }
function set(ps, v) {
  if (!ps.length) { root = v ?? {}; return; }
  let n = root;
  for (const p of ps.slice(0, -1)) { if (typeof n[p] !== 'object' || n[p] === null) n[p] = {}; n = n[p]; }
  if (v === null || v === undefined) delete n[ps[ps.length - 1]]; else n[ps[ps.length - 1]] = v;
  // like Firebase: empty parents disappear
  for (let i = ps.length - 1; i > 0; i--) {
    const parent = get(ps.slice(0, i));
    if (parent && typeof parent === 'object' && !Object.keys(parent).length) set(ps.slice(0, i), null); else break;
  }
}
let counter = 0;

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,PATCH,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const ps = parts(new URL(req.url, 'http://x').pathname);
    const data = body ? resolveTs(JSON.parse(body)) : undefined;
    let out = null;
    if (req.method === 'GET') out = get(ps);
    else if (req.method === 'PUT') { set(ps, data); out = data; }
    else if (req.method === 'PATCH') { for (const [k, v] of Object.entries(data || {})) set([...ps, ...k.split('/').filter(Boolean)], v); out = data; }
    else if (req.method === 'POST') { const id = '-M' + Date.now().toString(36) + (counter++).toString(36); set([...ps, id], data); out = { name: id }; }
    else if (req.method === 'DELETE') { set(ps, null); out = null; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out));
  });
}).listen(port, () => console.log(`mock Voidreach DB on http://localhost:${port}`));
