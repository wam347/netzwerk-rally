const express = require('express'), http = require('http'), { Server } = require('socket.io');
const { network, missions } = require('./missions');
const glossary = require('./glossary');

const app = express(), srv = http.createServer(app), io = new Server(srv);
app.use(express.static('public'));
// Inhalte (Missionen, Lexikon) holt sich der Browser einmal beim Laden.
app.get('/content.json', (req, res) => res.json({ network, missions, glossary }));

const rooms = {};
const shuffle = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
const MAX_TRIES = 2;          // nach 2 falschen Antworten wird die Lösung erklärt
const POINTS = [10, 5];       // Punkte für richtig im 1. bzw. 2. Versuch

function active(r) { const n = r.players.length; return n ? r.players[r.turn % n] : null; }
function newStep(r) {
  const n = missions[r.mi].steps[r.si].opts.length;
  r.order = shuffle([...Array(n).keys()]);   // Reihenfolge der Antworten (Index 0 = richtig)
  r.tried = []; r.fb = null;
}
function log(r, entry) { r.log.push(entry); if (r.log.length > 30) r.log.shift(); }

function send(code) {
  const r = rooms[code]; if (!r) return;
  const a = active(r), host = r.players[0];
  r.players.forEach(p => io.to(p.id).emit('state', {
    code, phase: r.phase, me: p.name,
    players: r.players.map(x => x.name), host: host && host.name,
    score: r.score, log: r.log.slice(-10),
    mi: r.mi, si: r.si, total: missions.length,
    order: r.order, tried: r.tried, fb: r.fb, hist: r.hist,
    who: a && a.name, isActive: !!a && a.id === p.id,
    canNext: !!r.fb && ((a && a.id === p.id) || (host && host.id === p.id))
  }));
}

io.on('connection', sock => {
  let code = null, lastChat = 0;

  sock.on('join', ({ room, name } = {}) => {
    const c = String(room || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12);
    name = String(name || '').trim().slice(0, 20);
    if (!c || !name) return;
    const r = rooms[c] = rooms[c] || { players: [], phase: 'lobby', mi: 0, si: 0, turn: 0, score: 0, log: [], chat: [], order: [], tried: [], fb: null, hist: [] };
    if (r.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return sock.emit('err', 'nameTaken');
    code = c;
    r.players.push({ id: sock.id, name }); sock.join(code);
    sock.emit('chatlog', r.chat);
    send(code);
  });

  sock.on('start', () => {
    const r = rooms[code]; if (!r || r.players[0].id !== sock.id || r.phase === 'play') return;
    Object.assign(r, { phase: 'play', mi: 0, si: 0, turn: 0, score: 0, log: [{ k: 'start' }], hist: [] });
    newStep(r); send(code);
  });

  sock.on('answer', idx => {
    const r = rooms[code]; if (!r || r.phase !== 'play' || r.fb) return;
    const a = active(r); if (!a || a.id !== sock.id) return;
    const step = missions[r.mi].steps[r.si];
    if (!Number.isInteger(idx) || idx < 0 || idx >= step.opts.length || r.tried.includes(idx)) return;
    if (idx === 0) {
      const pts = POINTS[r.tried.length] || 0;
      r.score += pts; r.fb = { res: 'ok' };
      r.hist.push({ mi: r.mi, si: r.si, res: 'ok', n: a.name, p: pts, tried: r.tried.slice() });
      log(r, { k: 'ok', n: a.name, p: pts });
    } else {
      r.tried.push(idx);
      if (r.tried.length >= MAX_TRIES) {
        r.fb = { res: 'reveal' }; log(r, { k: 'reveal', n: a.name });
        r.hist.push({ mi: r.mi, si: r.si, res: 'reveal', n: a.name, p: 0, tried: r.tried.slice() });
      }
      else log(r, { k: 'bad', n: a.name });
    }
    send(code);
  });

  sock.on('next', () => {
    const r = rooms[code]; if (!r || r.phase !== 'play' || !r.fb) return;
    const a = active(r), host = r.players[0];
    if (!((a && a.id === sock.id) || (host && host.id === sock.id))) return;
    r.turn++;
    if (++r.si >= missions[r.mi].steps.length) { log(r, { k: 'mission', mi: r.mi }); r.si = 0; r.mi++; }
    if (r.mi >= missions.length) { r.phase = 'done'; r.fb = null; } else newStep(r);
    send(code);
  });

  sock.on('restart', () => {
    const r = rooms[code]; if (!r || r.players[0].id !== sock.id || r.phase !== 'done') return;
    Object.assign(r, { phase: 'lobby', mi: 0, si: 0, turn: 0, score: 0, log: [], fb: null, tried: [], order: [], hist: [] });
    send(code);
  });

  sock.on('chat', text => {
    const r = rooms[code]; if (!r) return;
    const now = Date.now(); if (now - lastChat < 400) return; lastChat = now;
    const t = String(text || '').trim().slice(0, 300); if (!t) return;
    const p = r.players.find(x => x.id === sock.id); if (!p) return;
    const msg = { n: p.name, t, ts: now };
    r.chat.push(msg); if (r.chat.length > 80) r.chat.shift();
    io.to(code).emit('chat', msg);
  });

  sock.on('disconnect', () => {
    const r = rooms[code]; if (!r) return;
    const i = r.players.findIndex(p => p.id === sock.id); if (i < 0) return;
    const wasActive = active(r) && active(r).id === sock.id;
    r.players.splice(i, 1);
    if (!r.players.length) { delete rooms[code]; return; }
    // Damit die Reihenfolge stabil bleibt: wer nach dem Gehenden kam, rückt nach.
    if (i < r.turn % (r.players.length + 1)) r.turn = Math.max(0, r.turn - 1);
    if (wasActive) r.turn = r.turn % r.players.length;
    send(code);
  });
});

srv.listen(3000, () => console.log('Netzwerk-Rallye auf Port 3000'));
