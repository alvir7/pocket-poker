// Poker server. No packages to install: run `node server.js`.
// The server owns the deck; each phone is only ever sent the cards it may see.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { Room } = require('./public/engine.js');

const PORT = process.env.PORT || 3000;
const MAX_ROOMS = 500, IDLE_MS = 6 * 3600e3;
const rooms = new Map(); // code -> { room, tokens: Map(token -> playerId), clients: Set({res, id}), seen }

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/engine.js': ['engine.js', 'text/javascript; charset=utf-8'],
  '/qrcode.js': ['qrcode.js', 'text/javascript; charset=utf-8'],
};

function lanUrl() {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
  const ip = ips.find(a => a.startsWith('192.168.')) || ips.find(a => a.startsWith('10.')) || ips[0];
  return ip ? `http://${ip}:${PORT}` : '';
}
const json = (res, status, o) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const oops = (m, status = 400) => Object.assign(new Error(m), { status });

function body(req) {
  return new Promise((ok, no) => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 4096) { no(oops('Request too large.', 413)); req.destroy(); } });
    req.on('end', () => { try { const o = JSON.parse(s || '{}'); ok(o && typeof o === 'object' ? o : {}); } catch { no(oops('Bad request.')); } });
    req.on('error', no);
  });
}
function newCode() {
  const L = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += L[crypto.randomInt(L.length)]; if (!rooms.has(c)) return c; }
}
function find(code) {
  const r = rooms.get(String(code || '').toUpperCase());
  if (!r) throw oops('No table with that code. Check the four letters.', 404);
  r.seen = Date.now(); return r;
}
function send(r, c) { c.res.write(`data: ${JSON.stringify({ code: r.code, ...r.room.view(c.id) })}\n\n`); }
function seat(r, name) {
  const token = crypto.randomBytes(18).toString('base64url'), id = crypto.randomBytes(6).toString('hex');
  r.room.join(id, name); r.tokens.set(token, id);
  return { code: r.code, token };
}

const api = {
  info: () => ({ lan: lanUrl() }),
  create(b) {
    if (rooms.size >= MAX_ROOMS) throw oops('The server is full. Try again later.', 503);
    const r = { code: newCode(), tokens: new Map(), clients: new Set(), seen: Date.now() };
    r.room = new Room(b.settings || {}, () => { for (const c of r.clients) send(r, c); });
    rooms.set(r.code, r);
    return seat(r, b.name);
  },
  join: b => seat(find(b.code), b.name),
  act(b) {
    const r = find(b.code), id = r.tokens.get(b.token);
    if (!id) throw oops('You are not at this table.', 403);
    r.room.command(id, b); return { ok: true };
  },
};

function events(req, res, q) {
  const r = find(q.get('code')), token = q.get('token');
  const id = token ? r.tokens.get(token) : null; // no token = shared table screen, sees public cards only
  if (token && (!id || !r.room.table.get(id))) throw oops('You have left this table.', 403);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  const c = { res, id }; r.clients.add(c);
  const refresh = () => { r.room.online = new Set([...r.clients].map(c => c.id).filter(Boolean)); for (const c of r.clients) send(r, c); };
  refresh();
  req.on('close', () => { r.clients.delete(c); refresh(); });
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET' && u.pathname === '/api/events') return events(req, res, u.searchParams);
    const name = u.pathname.startsWith('/api/') && u.pathname.slice(5);
    if (name && Object.hasOwn(api, name)) return json(res, 200, api[name](req.method === 'POST' ? await body(req) : {}));
    const f = Object.hasOwn(FILES, u.pathname) && FILES[u.pathname];
    if (!f) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': f[1], 'Cache-Control': 'no-cache' });
    fs.createReadStream(path.join(__dirname, 'public', f[0])).pipe(res);
  } catch (e) { if (!res.headersSent) json(res, e.status || 400, { error: e.message }); else res.end(); }
});

setInterval(() => {
  for (const [code, r] of rooms) {
    if (r.clients.size) r.seen = Date.now();
    for (const c of r.clients) c.res.write(': keep-alive\n\n');
    if (Date.now() - r.seen > IDLE_MS) { r.room.close(); rooms.delete(code); }
  }
}, 20000).unref();

server.listen(PORT, () => {
  console.log(`\n  Poker is running.\n\n  On this device:         http://localhost:${PORT}`);
  if (lanUrl()) console.log(`  Phones on same Wi-Fi:   ${lanUrl()}`);
  console.log('');
});
