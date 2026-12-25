// Four ways to die: sends the game page and passes messages between players in the same room.
// Build command: npm install      Start command: npm start
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_IN_ROOM = 4;
const MAX_PLAYERS = 300;
const NAME = /^ftd3-[a-z]{4}$/;
// use index.html, or any other .html file here if the download was renamed
const files = fs.readdirSync(__dirname).filter(f => f.toLowerCase().endsWith('.html'));
const file = files.includes('index.html') ? 'index.html' : files[0];
if (!file) { console.error('No .html file found next to server.js'); process.exit(1); }
const PAGE = fs.readFileSync(path.join(__dirname, file));

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (url !== '/' && url !== '/index.html') { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(PAGE);
});

const rooms = new Map(); // room name -> Map(player id -> { ws, state })
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
const send = (ws, m) => { if (ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };

function tell(room, from, msg) {
  const text = JSON.stringify(msg);
  // skip a player who is far behind; the next update replaces this one anyway
  for (const [id, p] of room) if (id !== from && (msg.t === 'l' || p.ws.bufferedAmount < 256 * 1024)) send(p.ws, text);
}

wss.on('connection', ws => {
  if (wss.clients.size > MAX_PLAYERS) return ws.close(1013, 'Server is full');
  const id = crypto.randomBytes(8).toString('hex');
  let name = null, budget = 120;
  const refill = setInterval(() => { budget = Math.min(120, budget + 60); }, 1000);
  const leave = () => {
    const room = name && rooms.get(name);
    if (room && room.delete(id)) { tell(room, id, { t: 'l', p: id }); if (!room.size) rooms.delete(name); }
    name = null;
  };
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', data => {
    if (budget-- <= 0) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m) return;
    if (m.t === 'j' && typeof m.r === 'string' && NAME.test(m.r)) {
      leave();
      const room = rooms.get(m.r) || new Map();
      if (room.size >= MAX_IN_ROOM) return send(ws, { t: 'full' });
      send(ws, { t: 'j', me: id, ps: [...room].map(([k, p]) => [k, p.state]) });
      rooms.set(m.r, room); room.set(id, { ws, state: {} }); name = m.r;
      tell(room, id, { t: 'p', p: id, d: {} });
    } else if (m.t === 'p' && name && m.d && typeof m.d === 'object' && !Array.isArray(m.d)) {
      rooms.get(name).get(id).state = m.d;
      tell(rooms.get(name), id, { t: 'p', p: id, d: m.d });
    } else if (m.t === 'l') leave();
  });
  ws.on('error', () => {});
  ws.on('close', () => { clearInterval(refill); leave(); });
});

// drop players whose device vanished without saying goodbye
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 10000);

server.listen(PORT, '0.0.0.0', () => console.log('Four ways to die is running on port ' + PORT));
