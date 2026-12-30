// Netzwerk-Rallye – Browser-Teil
const sock = io();
const $ = id => document.getElementById(id);
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };

let C = null;            // Inhalte vom Server: { network, missions, glossary }
let st = null;           // aktueller Spielstand
let mode = store.get('nr-lang') || 'de';
let lexFilter = 'all';
const startMission = new URLSearchParams(location.search).get('mission') || undefined;   // z. B. ?mission=dns von einer Seite in Heft
let joined = null;       // für automatisches Wieder-Beitreten nach Verbindungsabbruch

// ---------- Sprache ----------
const langs = () => ({ de: ['de'], en: ['en'], 'de-uk': ['de', 'uk'], 'de-tr': ['de', 'tr'] }[mode] || ['de']);
// Text aus Inhalten (String oder {de,en,uk,tr}) – Hauptsprache + Übersetzung darunter
function T(o) {
  if (o == null) return '';
  if (typeof o === 'string') return esc(o);
  const [a, b] = langs(), main = o[a] ?? o.de;
  return esc(main) + (b && o[b] && o[b] !== main ? '<span class="tr">' + esc(o[b]) + '</span>' : '');
}
// Text aus der Oberfläche (i18n.js)
function U(key, ...args) {
  const get = l => { const v = UI[l][key]; return typeof v === 'function' ? v(...args) : v; };
  const [a, b] = langs(), main = get(a);
  return esc(main) + (b && get(b) !== main ? '<span class="tr">' + esc(get(b)) + '</span>' : '');
}
// nur Hauptsprache (für kurze Beschriftungen und Platzhalter)
const U1 = (key, ...args) => { const v = UI[langs()[0]][key]; return typeof v === 'function' ? v(...args) : v; };

$('lang').value = mode;
$('lang').onchange = () => { mode = $('lang').value; store.set('nr-lang', mode); refresh(); };

// ---------- Kopfzeile, Chat-Beschriftung ----------
function chrome() {
  $('btnHelp').textContent = U1('help'); $('btnLex').textContent = U1('lexicon');
  $('chatTitle').innerHTML = U('chat'); $('chatin').placeholder = U1('chatPh'); $('chatsend').textContent = U1('send');
  document.documentElement.lang = langs()[0];
}
function refresh() { chrome(); if (st) render(); else login(); if (!$('modal').hidden) modalRender(); }

// ---------- Anleitung ----------
function howHTML() {
  const [a, b] = langs();
  const list = k => '<ol>' + UI[a][k].map((s, i) => '<li>' + esc(s) + (b ? '<span class="tr">' + esc(UI[b][k][i]) + '</span>' : '') + '</li>').join('') + '</ol>';
  return '<div class="how"><h2>' + U('howTitle') + '</h2><h3>' + U('howTeamT') + '</h3>' + list('how') +
    '<h3>' + U('howCompT') + '</h3>' + list('howComp') + '</div>';
}

// ---------- Startseite ----------
function login() {
  $('layout').classList.remove('ingame'); $('chatbox').hidden = true;
  $('game').innerHTML = '<div class="card">' + howHTML() + '</div>' +
    '<div class="card"><input id="nm" maxlength="20"><input id="room" maxlength="12">' +
    '<p class="err" id="joinErr" role="alert" hidden></p><button class="big" id="joinBtn">' + U('join') + '</button></div>';
  $('nm').placeholder = U1('name'); $('room').placeholder = U1('room');
  $('nm').value = store.get('nr-name') || ''; $('room').value = store.get('nr-room') || '';
  const go = () => {
    const name = $('nm').value.trim(), room = $('room').value.trim(); if (!name || !room) return;
    store.set('nr-name', name); store.set('nr-room', room);
    joined = { room, name, mission: startMission }; sock.emit('join', joined);
  };
  $('joinBtn').onclick = go;
  $('room').onkeydown = $('nm').onkeydown = e => { if (e.key === 'Enter') go(); };
}

// ---------- Spiel ----------
function logLine(e) {
  switch (e.k) {
    case 'start': return U(e.mode === 'comp' ? 'logStartComp' : 'logStart');
    case 'cOk': return U('logCOk', e.n, e.rank, e.p);
    case 'cBad': return U('logCBad', e.n, e.p);
    case 'cOut': return U('logCOut', e.n, e.p);
    case 'timeUp': return U('logTimeUp');
    case 'ok': return U('logOk', e.n, e.p);
    case 'bad': return U('logBad', e.n);
    case 'reveal': return U('logReveal', e.n);
    case 'mission': { const t = C.missions[e.mi].title; return U('logMission', t[langs()[0]] || t.de); }
  }
  return '';
}

let viewMi = null;        // null = aktuelle Frage, sonst Index einer abgeschlossenen Mission (Rückblick)
let lastKey = '';

// Eine Antwort als Kasten; mode: 'live' | 'result'
function optHTML(s, i, x, mode, tried, by) {
  const o = s.opts[i]; let cls = 'opt', tag = '', why = '';
  const isTried = tried.includes(i);
  if (mode === 'result') {
    if (i === 0) { cls += ' right'; tag = U('rightAnswer'); }
    else if (isTried) { cls += ' wrong'; tag = U('chosen'); }
    else { cls += ' rest'; tag = U('other'); }
    why = '<span class="why">' + T(o.why) + '</span>';
    if (by && by[i] && by[i].length) why += '<span class="by">👤 ' + U('chosenBy', by[i].join(', ')) + '</span>';
  } else if (isTried) { cls += ' tried'; tag = U('tried'); }
  else if (!x.isActive) cls += ' view';
  const dis = mode === 'result' || isTried || !x.isActive;
  const el = mode === 'result' ? 'div' : 'button';
  return '<' + el + ' class="' + cls + '"' + (el === 'button' ? ' data-i="' + i + '"' + (dis ? ' disabled' : '') : '') + '>' +
    (tag ? '<span class="tag">' + tag + '</span><br>' : '') + T(o.t) + why + '</' + el + '>';
}

// Eine bereits beantwortete Frage im Verlauf
// Wettbewerb: wer hat welche Antwort gewählt? (richtige Antwort in Reihenfolge der Plätze)
function compBy(results) {
  const by = {}, add = (i, n) => (by[i] = by[i] || []).push(n);
  results.filter(r => r.ok).sort((a, b) => a.rank - b.rank).forEach(r => add(0, r.n));
  results.forEach(r => r.tried.forEach(i => add(i, r.n)));
  return by;
}
function resultTable(results) {
  return '<table class="res"><tr><th>' + esc(U1('colRank')) + '</th><th>' + esc(U1('colName')) + '</th><th>' + esc(U1('colTime')) + '</th><th>' + esc(U1('colPts')) + '</th></tr>' +
    results.map(r => '<tr class="' + (r.n === st.me ? 'meRow' : '') + '"><td>' + (r.ok ? r.rank + '.' : '–') + '</td><td>' + esc(r.n) + '</td><td>' +
      (r.ok ? (r.ms / 1000).toFixed(1) + ' s' : (r.tried.length >= 2 ? '✘✘' : r.tried.length ? '✘' : '⏱')) + '</td><td class="' + (r.pts < 0 ? 'neg' : r.pts > 0 ? 'pos' : '') + '">' +
      (r.pts > 0 ? '+' : '') + r.pts + '</td></tr>').join('') + '</table>';
}
function compHistHTML(e) {
  const s = C.missions[e.mi].steps[e.si], by = compBy(e.results);
  const tried = [...new Set(e.results.flatMap(r => r.tried))];
  const shown = [0, ...tried], rest = s.opts.map((_, i) => i).filter(i => !shown.includes(i));
  return '<div class="card hist"><div class="muted">' + esc(U1('step', e.si + 1, C.missions[e.mi].steps.length)) + '</div>' +
    '<span class="role">' + T(s.role) + '</span><div class="q">' + T(s.q) + '</div>' + resultTable(e.results) +
    shown.map(i => optHTML(s, i, st, 'result', tried, by)).join('') +
    (rest.length ? '<details><summary>' + U('otherAnswers') + '</summary>' + rest.map(i => optHTML(s, i, st, 'result', tried, by)).join('') + '</details>' : '') +
    '</div>';
}
function histHTML(e) {
  if (e.comp) return compHistHTML(e);
  const s = C.missions[e.mi].steps[e.si];
  const res = e.res === 'reveal' ? U('revealedBy', e.n) : e.tried.length ? U('secondTry', e.n, e.p) : U('firstTry', e.n, e.p);
  const shown = [0, ...e.tried], rest = s.opts.map((_, i) => i).filter(i => !shown.includes(i));
  return '<div class="card hist"><div class="muted">' + esc(U1('step', e.si + 1, C.missions[e.mi].steps.length)) + '</div>' +
    '<span class="role">' + T(s.role) + '</span><div class="q">' + T(s.q) + '</div>' +
    '<div class="result ' + (e.res === 'ok' ? 'ok' : 'rev') + '">' + res + '</div>' +
    shown.map(i => optHTML(s, i, st, 'result', e.tried)).join('') +
    (rest.length ? '<details><summary>' + U('otherAnswers') + '</summary>' + rest.map(i => optHTML(s, i, st, 'result', e.tried)).join('') + '</details>' : '') +
    '</div>';
}

function missionHead(mi, sub) {
  const m = C.missions[mi];
  return '<div class="card"><div class="muted">' + esc(sub) + '</div>' +
    '<h2>' + T(m.title) + '</h2><div class="story">' + T(m.story) + '</div>' +
    '<div class="net">🌐 ' + T(C.network) + '</div>' +
    '<button class="minibtn lexM" data-mi="' + mi + '">' + esc(U1('lexicon')) + '</button></div>';
}

// Missions-Leiste: abgeschlossene Missionen sind anklickbar
function missionNav(x) {
  const cur = x.phase === 'done' ? C.missions.length : x.mi;
  return '<div class="card mnav"><span class="muted">' + esc(U1('missionsL')) + ':</span>' + x.list.map((i, nr) => {
    const m = C.missions[i], done = i < cur, live = i === cur && x.phase === 'play';
    const sel = viewMi === i || (viewMi === null && live);
    return '<button class="mbtn' + (done ? ' done' : live ? ' live' : ' locked') + (sel ? ' sel' : '') + '" data-mi="' + i + '"' +
      (done || live ? '' : ' disabled') + ' title="' + esc(m.title[langs()[0]] || m.title.de) + '">' +
      (done ? '✔ ' : live ? '▶ ' : '🔒 ') + (nr + 1) + ' ' + esc(m.id.toUpperCase()) + '</button>';
  }).join('') + '</div>';
}

const myScore = x => { const m = (x.scores || []).find(p => p.n === x.me); return m ? m.s : 0; };
function rankingHTML(x) {
  return '<ol class="rank">' + x.scores.map((p, i) => '<li class="' + (p.n === x.me ? 'meRow' : '') + '">' + (['🥇', '🥈', '🥉'][i] || '') + ' ' +
    esc(p.n) + ' <b>' + p.s + '</b></li>').join('') + '</ol>';
}
// Countdown: Server-Zeit gegen Uhrabweichung des Geräts abgleichen
let clockOff = 0;
function tickTimer() {
  const el = $('timer'); if (!el || !st || !st.deadline) return;
  const left = Math.max(0, Math.ceil((st.deadline - (Date.now() + clockOff)) / 1000));
  el.textContent = left > 0 ? '⏱ ' + left + ' s' : U1('timeOver');
  el.classList.toggle('low', left <= 5);
}
setInterval(tickTimer, 250);

function render() {
  const x = st;
  $('layout').classList.add('ingame'); $('chatbox').hidden = false;
  const cur = x.phase === 'done' ? C.missions.length : x.mi;
  if (x.phase === 'lobby' || (viewMi !== null && viewMi >= cur)) viewMi = null;

  let h = '<div class="card bar"><span>' + esc(U1('roomL')) + ': <b>' + esc(x.code) + '</b></span><span>' + (x.mode === 'comp' ? esc(U1('myScore')) + ': <b>' + myScore(x) + '</b>' : esc(U1('points')) + ': <b>' + x.score + '</b>') + '</span>' +
    '<span>' + esc(U1('players')) + ': ' + x.players.map(p => p === x.me ? '<span class="me">' + esc(p) + '</span>' : esc(p)).join(', ') + '</span></div>';

  if (x.phase !== 'lobby') h += missionNav(x);

  if (x.phase === 'lobby') {
    const choice = (val, cur, label, attr) => x.isHost
      ? '<button class="choice' + (val === cur ? ' on' : '') + '" data-' + attr + '="' + val + '">' + label + '</button>'
      : '<div class="choice ro' + (val === cur ? ' on' : '') + '">' + label + '</div>';
    h += '<div class="card"><h3>' + U('missionsL') + '</h3><ul class="mlist">' + x.list.map(i => '<li>' + T(C.missions[i].title) + '</li>').join('') + '</ul></div>' +
      '<div class="card"><h3>' + U('modeL') + '</h3>' + choice('team', x.mode, U('modeTeam'), 'mode') + choice('comp', x.mode, U('modeComp'), 'mode') +
      (x.mode === 'comp' ? '<h3 style="margin-top:12px">' + U('timeL') + '</h3><div class="times">' + [20, 30, 60].map(t => choice(t, x.time, esc(U1('sec', t)), 'time')).join('') + '</div>' : '') +
      (x.isHost ? '<button class="big" id="startBtn">' + U('start') + '</button>' : '<p class="muted">' + U('waitHost', x.host) + '</p>') + '</div>' +
      '<div class="card">' + howHTML() + '</div>';
  } else if (viewMi !== null) {
    // Rückblick auf eine abgeschlossene Mission
    if (x.phase === 'play') h += '<button class="big" id="liveBtn">' + U('backLive') + '</button>';
    h += '<p class="muted" style="margin:0 2px 10px">' + U('reviewHint') + '</p>';
    h += missionHead(viewMi, U1('viewing') + ' · ' + U1('mission', x.list.indexOf(viewMi) + 1, x.total));
    h += x.hist.filter(e => e.mi === viewMi).map(histHTML).join('');
  } else if (x.phase === 'done') {
    h += '<div class="card"><h2>' + (x.mode === 'comp' ? U('winner', x.scores[0] ? x.scores[0].n : '–') : U('done')) + '</h2>' +
      (x.mode === 'comp' ? rankingHTML(x) : '<p>' + esc(U1('points')) + ': <b>' + x.score + '</b></p>') +
      '<p class="muted">' + U('reviewHint') + '</p>' +
      (x.host === x.me ? '<button class="big" id="againBtn">' + U('again') + '</button>' : '') + '</div>';
  } else {
    const m = C.missions[x.mi], s = m.steps[x.si];
    h += missionHead(x.mi, U1('mission', x.list.indexOf(x.mi) + 1, x.total) + ' · ' + U1('step', x.si + 1, m.steps.length));
    // Verlauf: bereits beantwortete Fragen dieser Mission bleiben stehen
    const past = x.hist.filter(e => e.mi === x.mi && e.si < x.si);
    if (past.length) h += '<h3 class="sect">📜 ' + U('history') + '</h3>' + past.map(histHTML).join('');

    h += '<div class="card current" id="current"><div class="muted">' + esc(U1('step', x.si + 1, m.steps.length)) + '</div>' +
      '<span class="role">' + T(s.role) + '</span><div class="q">' + T(s.q) + '</div>';
    if (x.mode === 'comp') {
      const me = x.mine || { tried: [], ok: false };
      if (!x.fb) {
        h += '<div class="cbar"><span id="timer" class="timer"></span><span class="muted">' + U('answered', x.answered, x.players.length) + '</span></div>';
        const msg = me.ok ? ['ok', U('youOk', me.rank, me.pts)] : me.tried.length >= 2 ? ['out', U('youOut')] : me.tried.length ? ['bad', U('youBad', -3)] : ['go', U('compGo')];
        h += '<div class="cstat ' + msg[0] + '">' + msg[1] + '</div>';
        h += x.order.map(i => optHTML(s, i, x, 'live', x.tried)).join('');
      } else {
        const by = compBy(x.fb.results), tried = [...new Set(x.fb.results.flatMap(r => r.tried))];
        h += '<div class="result rev">💡 ' + U('results') + '</div>' + resultTable(x.fb.results);
        h += x.order.map(i => optHTML(s, i, x, 'result', tried, by)).join('');
        h += x.canNext ? '<button class="big" id="nextBtn">' + U('next') + '</button>' : '<p class="muted">' + U('nextHost', x.host) + '</p>';
      }
      h += '</div>' + '<div class="card"><h3>🏆 ' + U('ranking') + '</h3>' + rankingHTML(x) + '</div>';
    } else {
    if (!x.fb) h += '<div class="turn' + (x.isActive ? ' mine' : '') + '">' + (x.isActive ? U('yourTurn') : U('turnOf', x.who)) +
      (x.tried.length ? ' · ' + U('tries', 2 - x.tried.length) : '') + '</div>';
    else h += '<div class="result ' + (x.fb.res === 'ok' ? 'ok' : 'rev') + '">' + (x.fb.res === 'ok' ? '✔ ' + U('correct') : '💡 ' + U('revealed')) + '</div>';
    // Antworten – alle sehen sie, nur die aktive Person kann klicken
    h += x.order.map(i => optHTML(s, i, x, x.fb ? 'result' : 'live', x.tried)).join('');
    if (x.fb) h += x.canNext ? '<button class="big" id="nextBtn">' + U('next') + '</button>' : '<p class="muted">' + U('waitNext', x.who) + '</p>';
    h += '</div>';
    }
  }
  if (x.log.length) h += '<div class="card log">' + x.log.slice().reverse().map(e => '<div>' + logLine(e) + '</div>').join('') + '</div>';

  $('game').innerHTML = h;
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('startBtn', () => sock.emit('start'));
  $('game').querySelectorAll('button[data-mode]').forEach(b => b.onclick = () => sock.emit('settings', { mode: b.dataset.mode }));
  $('game').querySelectorAll('button[data-time]').forEach(b => b.onclick = () => sock.emit('settings', { time: Number(b.dataset.time) }));
  tickTimer();
  on('againBtn', () => sock.emit('restart'));
  on('nextBtn', () => sock.emit('next'));
  on('liveBtn', () => { viewMi = null; lastKey = ''; render(); });
  $('game').querySelectorAll('.lexM').forEach(b => b.onclick = () => { lexFilter = C.missions[b.dataset.mi].id; openModal('lex'); });
  $('game').querySelectorAll('.mbtn:not(:disabled)').forEach(b => b.onclick = () => {
    const i = Number(b.dataset.mi); viewMi = (x.phase === 'play' && i === x.mi) ? null : i; lastKey = ''; render(); window.scrollTo(0, 0);
  });
  $('game').querySelectorAll('.opt[data-i]:not(:disabled)').forEach(b => b.onclick = () => sock.emit('answer', Number(b.dataset.i)));

  // Bei neuer Frage zur aktuellen Frage scrollen (Verlauf steht darüber)
  const key = x.phase + ':' + x.mi + ':' + x.si;
  if (viewMi === null && x.phase === 'play' && key !== lastKey && x.si > 0 && $('current')) $('current').scrollIntoView({ behavior: 'smooth', block: 'start' });
  lastKey = key;
}

// ---------- Lexikon / Anleitung (Fenster) ----------
let modalType = null;
function openModal(type) { modalType = type; $('modal').hidden = false; modalRender(); }
$('mclose').onclick = () => { $('modal').hidden = true; };
$('modal').onclick = e => { if (e.target.id === 'modal') $('modal').hidden = true; };
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('modal').hidden = true; });
$('btnHelp').onclick = () => openModal('help');
$('btnLex').onclick = () => { if (st && st.phase === 'play') lexFilter = C.missions[st.mi].id; openModal('lex'); };

function modalRender() {
  if (modalType === 'help') { $('mcontent').innerHTML = howHTML(); return; }
  const q = ($('lexq') && $('lexq').value) || '';
  $('mcontent').innerHTML = '<h2>' + U('lexicon') + '</h2><div class="lexbar"><select id="lexsel"><option value="all">' + esc(U1('allTopics')) + '</option>' +
    C.missions.map(m => '<option value="' + m.id + '"' + (lexFilter === m.id ? ' selected' : '') + '>' + esc(m.title[langs()[0]] || m.title.de) + '</option>').join('') +
    '</select><input id="lexq"></div><div id="lexlist"></div>';
  $('lexq').placeholder = U1('search'); $('lexq').value = q;
  $('lexsel').onchange = () => { lexFilter = $('lexsel').value; lexList(); };
  $('lexq').oninput = lexList;
  lexList();
}
function lexList() {
  const q = $('lexq').value.trim().toLowerCase();
  const m = C.missions.find(x => x.id === lexFilter);
  let items = C.glossary;
  if (m) items = m.lex.map(id => C.glossary.find(g => g.id === id)).filter(Boolean);
  if (q) items = C.glossary.filter(g => (g.term + ' ' + Object.values(g.text).join(' ')).toLowerCase().includes(q));
  $('lexlist').innerHTML = items.map(g => '<dl class="lex"><dt>' + esc(g.term) + '</dt><dd>' + T(g.text) + '</dd></dl>').join('') || '<p class="muted">–</p>';
}

// ---------- Chat ----------
function addMsg(m) {
  const own = st && m.n === st.me, d = document.createElement('div');
  d.className = 'msg' + (own ? ' own' : '');
  d.innerHTML = '<b>' + esc(m.n) + ' · ' + new Date(m.ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + '</b>' + esc(m.t);
  const list = $('chatlist'), atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.appendChild(d);
  if (atBottom || own) list.scrollTop = list.scrollHeight;
}
$('chatform').onsubmit = e => { e.preventDefault(); const t = $('chatin').value.trim(); if (!t) return; sock.emit('chat', t); $('chatin').value = ''; };
sock.on('chatlog', msgs => { $('chatlist').innerHTML = ''; msgs.forEach(addMsg); });
sock.on('chat', addMsg);

// ---------- Verbindung ----------
// Kein alert(): Im Rahmen (Heft) zeigt der Browser solche Fenster nicht an.
sock.on('err', k => { const el = $('joinErr'); if (!el) return; el.innerHTML = UI.de[k] ? U(k) : esc(k); el.hidden = false; });
sock.on('state', s => { st = s; clockOff = s.now - Date.now(); render(); });
sock.on('disconnect', () => { st = null; if (C) login(); });
sock.on('connect', () => { if (joined) sock.emit('join', joined); });

fetch('/content.json').then(r => r.json()).then(c => { C = c; chrome(); login(); });
