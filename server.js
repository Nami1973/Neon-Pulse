const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const rooms = new Map();

function getRoom(name) {
  const key = (name || 'neon-room').trim() || 'neon-room';
  if (!rooms.has(key)) {
    rooms.set(key, { members: new Map(), queues: new Map() });
  }
  return rooms.get(key);
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 15 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  if (req.method === 'GET' && (parsed.pathname === '/' || parsed.pathname === '/index.html')) {
    const htmlPath = path.join(__dirname, 'index.html');
    fs.readFile(htmlPath, 'utf8', (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('index.html not found');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(content);
    });
    return;
  }

  if (req.method === 'POST' && parsed.pathname === '/api/join') {
    try {
      const body = await readBody(req);
      const room = getRoom(body.room);
      const id = String(body.clientId || '').trim();
      if (!id) return sendJson(res, 400, { error: 'clientId required' });

      room.members.set(id, {
        id,
        name: String(body.name || 'مستخدم').slice(0, 80),
        phone: String(body.phone || '').slice(0, 40),
        email: String(body.email || '').slice(0, 100),
        handle: String(body.handle || '').slice(0, 100),
        lastSeen: Date.now()
      });
      if (!room.queues.has(id)) room.queues.set(id, []);

      const members = Array.from(room.members.values());
      return sendJson(res, 200, { ok: true, members });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && parsed.pathname === '/api/send') {
    try {
      const body = await readBody(req);
      const room = getRoom(body.room);
      const senderId = String(body.clientId || '').trim();
      const ev = body.event || {};
      if (senderId && room.members.has(senderId)) {
        room.members.get(senderId).lastSeen = Date.now();
      }

      const targets = Array.isArray(body.targetIds) && body.targetIds.length > 0
        ? body.targetIds.map(String)
        : Array.from(room.members.keys()).filter(id => id !== senderId);

      for (const tid of targets) {
        if (!room.queues.has(tid)) room.queues.set(tid, []);
        room.queues.get(tid).push(ev);
      }
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && parsed.pathname === '/api/poll') {
    const room = getRoom(parsed.searchParams.get('room'));
    const id = String(parsed.searchParams.get('clientId') || '').trim();
    if (!id) return sendJson(res, 400, { error: 'clientId required' });

    if (room.members.has(id)) {
      room.members.get(id).lastSeen = Date.now();
    }
    const events = room.queues.get(id) || [];
    room.queues.set(id, []);
    const members = Array.from(room.members.values());
    return sendJson(res, 200, { ok: true, members, events });
  }

  sendJson(res, 404, { error: 'Not found' });
});

setInterval(() => {
  const now = Date.now();
  for (const [, room] of rooms.entries()) {
    for (const [id, m] of room.members.entries()) {
      if (now - m.lastSeen > 60000) {
        room.members.delete(id);
        room.queues.delete(id);
      }
    }
  }
}, 20000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Neon Pulse server running on http://0.0.0.0:${PORT}`);
});
