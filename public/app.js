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
  return '<div class="how"><h2>' + U('howTitle') + '</h2><ol>' +
    UI[a].how.map((s, i) => '<li>' + esc(s) + (b ? '<span class="tr">' + esc(UI[b].how[i]) + '</span>' : '') + '</li>').join('') + '</ol></div>';
}

// ---------- Startseite ----------
function login() {
  $('layout').classList.remove('ingame'); $('chatbox').hidden = true;
  $('game').innerHTML = '<div class="card">' + howHTML() + '</div>' +
    '<div class="card"><input id="nm" maxlength="20"><input id="room" maxlength="12">' +
    '<button class="big" id="joinBtn">' + U('join') + '</button></div>';
  $('nm').placeholder = U1('name'); $('room').placeholder = U1('room');
  $('nm').value = store.get('nr-name') || ''; $('room').value = store.get('nr-room') || '';
  const go = () => {
    const name = $('nm').value.trim(), room = $('room').value.trim(); if (!name || !room) return;
    store.set('nr-name', name); store.set('nr-room', room);
    joined = { room, name }; sock.emit('join', joined);
  };
  $('joinBtn').onclick = go;
  $('room').onkeydown = $('nm').onkeydown = e => { if (e.key === 'Enter') go(); };
}

// ---------- Spiel ----------
function logLine(e) {
  switch (e.k) {
    case 'start': return U('logStart');
    case 'ok': return U('logOk', e.n, e.p);
    case 'bad': return U('logBad', e.n);
    case 'reveal': return U('logReveal', e.n);
    case 'mission': { const t = C.missions[e.mi].title; return U('logMission', t[langs()[0]] || t.de); }
  }
  return '';
}

function render() {
  const x = st;
  $('layout').classList.add('ingame'); $('chatbox').hidden = false;
  let h = '<div class="card bar"><span>' + esc(U1('roomL')) + ': <b>' + esc(x.code) + '</b></span><span>' + esc(U1('points')) + ': <b>' + x.score + '</b></span>' +
    '<span>' + esc(U1('players')) + ': ' + x.players.map(p => p === x.me ? '<span class="me">' + esc(p) + '</span>' : esc(p)).join(', ') + '</span></div>';

  if (x.phase === 'lobby') {
    h += '<div class="card">' + howHTML() + '</div><div class="card">' +
      (x.host === x.me ? '<button class="big" id="startBtn">' + U('start') + '</button>' : '<p class="muted">' + U('waitHost', x.host) + '</p>') + '</div>';
  } else if (x.phase === 'done') {
    h += '<div class="card"><h2>' + U('done') + '</h2><p>' + U('points') + ': <b>' + x.score + '</b></p>' +
      (x.host === x.me ? '<button class="big" id="againBtn">' + U('again') + '</button>' : '') + '</div>';
  } else {
    const m = C.missions[x.mi], s = m.steps[x.si];
    h += '<div class="card"><div class="muted">' + esc(U1('mission', x.mi + 1, x.total) + ' · ' + U1('step', x.si + 1, m.steps.length)) + '</div>' +
      '<h2>' + T(m.title) + '</h2><div class="story">' + T(m.story) + '</div>' +
      '<div class="net">🌐 ' + T(C.network) + '</div>' +
      '<button class="minibtn" id="lexMission">' + esc(U1('lexicon')) + '</button></div>';

    h += '<div class="card"><span class="role">' + T(s.role) + '</span><div class="q">' + T(s.q) + '</div>';
    if (!x.fb) h += '<div class="turn' + (x.isActive ? ' mine' : '') + '">' + (x.isActive ? U('yourTurn') : U('turnOf', x.who)) +
      (x.tried.length ? ' · ' + U('tries', 2 - x.tried.length) : '') + '</div>';
    else h += '<div class="result ' + (x.fb.res === 'ok' ? 'ok' : 'rev') + '">' + (x.fb.res === 'ok' ? '✔ ' + U('correct') : '💡 ' + U('revealed')) + '</div>';

    // Antworten – alle Spieler sehen sie, nur die aktive Person kann klicken
    h += x.order.map(i => {
      const o = s.opts[i], tried = x.tried.includes(i);
      let cls = 'opt', tag = '', why = '';
      if (x.fb) {
        if (i === 0) { cls += ' right'; tag = U('rightAnswer'); }
        else if (tried) { cls += ' wrong'; tag = U('chosen'); }
        else { cls += ' rest'; tag = U('other'); }
        why = '<span class="why">' + T(o.why) + '</span>';
      } else if (tried) { cls += ' tried'; tag = U('tried'); }
      else if (!x.isActive) cls += ' view';
      const dis = x.fb || tried || !x.isActive;
      return '<button class="' + cls + '" data-i="' + i + '"' + (dis ? ' disabled' : '') + '>' +
        (tag ? '<span class="tag">' + tag + '</span><br>' : '') + T(o.t) + why + '</button>';
    }).join('');

    if (x.fb) h += x.canNext ? '<button class="big" id="nextBtn">' + U('next') + '</button>' : '<p class="muted">' + U('waitNext', x.who) + '</p>';
    h += '</div>';
  }
  if (x.log.length) h += '<div class="card log">' + x.log.slice().reverse().map(e => '<div>' + logLine(e) + '</div>').join('') + '</div>';

  $('game').innerHTML = h;
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('startBtn', () => sock.emit('start'));
  on('againBtn', () => sock.emit('restart'));
  on('nextBtn', () => sock.emit('next'));
  on('lexMission', () => { lexFilter = C.missions[x.mi].id; openModal('lex'); });
  $('game').querySelectorAll('.opt[data-i]:not(:disabled)').forEach(b => b.onclick = () => sock.emit('answer', Number(b.dataset.i)));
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
sock.on('err', k => alert(UI[langs()[0]][k] || k));
sock.on('state', s => { st = s; render(); });
sock.on('disconnect', () => { st = null; if (C) login(); });
sock.on('connect', () => { if (joined) sock.emit('join', joined); });

fetch('/content.json').then(r => r.json()).then(c => { C = c; chrome(); login(); });
