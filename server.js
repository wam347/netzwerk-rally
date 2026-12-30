const express = require('express'), http = require('http'), { Server } = require('socket.io');
const { network, missions } = require('./missions');
const glossary = require('./glossary');

const app = express(), srv = http.createServer(app), io = new Server(srv);
app.use(express.static('public'));
// Inhalte (Missionen, Lexikon) holt sich der Browser einmal beim Laden.
app.get('/content.json', (req, res) => res.json({ network, missions, glossary }));

const rooms = {};
const shuffle = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
const MAX_TRIES = 2;            // nach 2 falschen Antworten: Lösung (Team) bzw. raus für diese Frage (Wettbewerb)
const POINTS = [10, 5];         // Team: richtig im 1. bzw. 2. Versuch
const RANK_POINTS = [10, 8, 6]; // Wettbewerb: Platz 1, 2, 3 – danach 5 Punkte
const RANK_MIN = 5;
const WRONG = -3;               // Wettbewerb: Minuspunkte pro falscher Antwort
const TIMES = [20, 30, 60];     // wählbare Zeit pro Frage (Sekunden)

// Missionen eines Raums: alle oder nur die aus der Adresse (?mission=dns oder ?mission=arp,dns)
function chosen(m) {
  const ids = String(m || '').toLowerCase().split(',').map(x => x.trim());
  const list = missions.map((x, i) => i).filter(i => ids.includes(missions[i].id));
  return list.length ? list : missions.map((x, i) => i);
}

function active(r) { const n = r.players.length; return n ? r.players[r.turn % n] : null; }
function log(r, entry) { r.log.push(entry); if (r.log.length > 30) r.log.shift(); }
function addScore(r, name, p) { r.scores[name] = (r.scores[name] || 0) + p; }

function newStep(r, code) {
  const n = missions[r.mi].steps[r.si].opts.length;
  r.order = shuffle([...Array(n).keys()]);   // Reihenfolge der Antworten (Index 0 = richtig)
  r.tried = []; r.fb = null;
  if (r.mode === 'comp') {
    clearTimeout(r.timer);
    const now = Date.now();
    r.cq = { start: now, deadline: now + r.time * 1000, ans: {} };
    r.timer = setTimeout(() => { if (rooms[code] === r && r.cq && !r.fb) { log(r, { k: 'timeUp' }); endComp(r); send(code); } }, r.time * 1000 + 300);
  }
}

// ---------- Wettbewerb ----------
const ansOf = (r, name) => r.cq.ans[name] = r.cq.ans[name] || { tried: [], ok: false, ms: null, pts: 0, rank: null };
const isDone = a => a && (a.ok || a.tried.length >= MAX_TRIES);
function compAllDone(r) { return r.players.every(p => isDone(r.cq.ans[p.name])); }
function endComp(r) {
  clearTimeout(r.timer);
  const results = Object.entries(r.cq.ans).map(([n, a]) => ({ n, ok: a.ok, ms: a.ms, pts: a.pts, rank: a.rank, tried: a.tried }));
  // Wer gar nicht geantwortet hat, steht auch in der Liste
  r.players.forEach(p => { if (!r.cq.ans[p.name]) results.push({ n: p.name, ok: false, ms: null, pts: 0, rank: null, tried: [] }); });
  results.sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.pts - a.pts);
  r.fb = { res: 'comp', results };
  r.hist.push({ mi: r.mi, si: r.si, comp: true, results });
}

function send(code) {
  const r = rooms[code]; if (!r) return;
  const a = active(r), host = r.players[0], comp = r.mode === 'comp';
  const scores = r.players.map(p => ({ n: p.name, s: r.scores[p.name] || 0 })).sort((x, y) => y.s - x.s);
  r.players.forEach(p => {
    const mine = comp && r.cq ? r.cq.ans[p.name] || { tried: [], ok: false } : null;
    io.to(p.id).emit('state', {
      code, phase: r.phase, me: p.name, mode: r.mode, time: r.time,
      players: r.players.map(x => x.name), host: host && host.name, isHost: !!host && host.id === p.id,
      score: r.score, scores, log: r.log.slice(-10),
      mi: r.mi, si: r.si, list: r.list, total: r.list.length,
      order: r.order, fb: r.fb, hist: r.hist,
      // Team: Versuche der aktiven Person sind für alle sichtbar
      tried: comp ? (mine ? mine.tried : []) : r.tried,
      who: a && a.name,
      isActive: comp ? (r.phase === 'play' && !r.fb && !isDone(mine)) : (!!a && a.id === p.id),
      mine: comp ? mine : null,
      answered: comp && r.cq ? r.players.filter(x => isDone(r.cq.ans[x.name])).length : 0,
      deadline: comp && r.cq ? r.cq.deadline : null, now: Date.now(),
      canNext: !!r.fb && (comp ? (host && host.id === p.id) : ((a && a.id === p.id) || (host && host.id === p.id)))
    });
  });
}

io.on('connection', sock => {
  let code = null, lastChat = 0;

  sock.on('join', ({ room, name, mission } = {}) => {
    const c = String(room || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12);
    name = String(name || '').trim().slice(0, 20);
    if (!c || !name) return;
    const r = rooms[c] = rooms[c] || { players: [], phase: 'lobby', mode: 'team', time: 30, list: chosen(mission), mi: 0, si: 0, turn: 0, score: 0, scores: {}, log: [], chat: [], order: [], tried: [], fb: null, hist: [], cq: null, timer: null };
    if (r.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return sock.emit('err', 'nameTaken');
    code = c;
    r.players.push({ id: sock.id, name }); sock.join(code);   // Punkte bleiben beim Wieder-Beitreten (gleicher Name) erhalten
    sock.emit('chatlog', r.chat);
    send(code);
  });

  // Spielleitung wählt in der Lobby Modus und Zeit
  sock.on('settings', ({ mode, time } = {}) => {
    const r = rooms[code]; if (!r || r.players[0].id !== sock.id || r.phase !== 'lobby') return;
    if (mode === 'team' || mode === 'comp') r.mode = mode;
    if (TIMES.includes(Number(time))) r.time = Number(time);
    send(code);
  });

  sock.on('start', () => {
    const r = rooms[code]; if (!r || r.players[0].id !== sock.id || r.phase === 'play') return;
    Object.assign(r, { phase: 'play', mi: r.list[0], si: 0, turn: 0, score: 0, scores: {}, log: [{ k: 'start', mode: r.mode }], hist: [] });
    newStep(r, code); send(code);
  });

  sock.on('answer', idx => {
    const r = rooms[code]; if (!r || r.phase !== 'play' || r.fb) return;
    const step = missions[r.mi].steps[r.si];
    if (!Number.isInteger(idx) || idx < 0 || idx >= step.opts.length) return;

    if (r.mode === 'comp') {
      const p = r.players.find(x => x.id === sock.id); if (!p) return;
      if (Date.now() > r.cq.deadline) return;
      const a = ansOf(r, p.name);
      if (isDone(a) || a.tried.includes(idx)) return;
      if (idx === 0) {
        const rank = Object.values(r.cq.ans).filter(x => x.ok).length + 1;
        const pts = RANK_POINTS[rank - 1] || RANK_MIN;
        Object.assign(a, { ok: true, ms: Date.now() - r.cq.start, rank });
        a.pts += pts; addScore(r, p.name, pts);
        log(r, { k: 'cOk', n: p.name, rank, p: pts });
      } else {
        a.tried.push(idx); a.pts += WRONG; addScore(r, p.name, WRONG);
        log(r, { k: a.tried.length >= MAX_TRIES ? 'cOut' : 'cBad', n: p.name, p: WRONG });
      }
      if (compAllDone(r)) endComp(r);
      return send(code);
    }

    // ---------- Team ----------
    const a = active(r); if (!a || a.id !== sock.id || r.tried.includes(idx)) return;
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
    const allowed = r.mode === 'comp' ? host && host.id === sock.id : (a && a.id === sock.id) || (host && host.id === sock.id);
    if (!allowed) return;
    r.turn++;
    if (++r.si >= missions[r.mi].steps.length) { log(r, { k: 'mission', mi: r.mi }); r.si = 0; r.mi = r.list[r.list.indexOf(r.mi) + 1] ?? missions.length; }
    if (r.mi >= missions.length) { r.phase = 'done'; r.fb = null; r.cq = null; clearTimeout(r.timer); } else newStep(r, code);
    send(code);
  });

  sock.on('restart', () => {
    const r = rooms[code]; if (!r || r.players[0].id !== sock.id || r.phase !== 'done') return;
    clearTimeout(r.timer);
    Object.assign(r, { phase: 'lobby', mi: 0, si: 0, turn: 0, score: 0, scores: {}, log: [], fb: null, tried: [], order: [], hist: [], cq: null });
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
    if (!r.players.length) { clearTimeout(r.timer); delete rooms[code]; return; }
    // Damit die Reihenfolge stabil bleibt: wer nach dem Gehenden kam, rückt nach.
    if (i < r.turn % (r.players.length + 1)) r.turn = Math.max(0, r.turn - 1);
    if (wasActive) r.turn = r.turn % r.players.length;
    // Wettbewerb: Wenn jetzt alle Übrigen fertig sind, Frage auflösen
    if (r.mode === 'comp' && r.phase === 'play' && r.cq && !r.fb && compAllDone(r)) endComp(r);
    send(code);
  });
});

srv.listen(3000, () => console.log('Netzwerk-Rallye auf Port 3000'));
