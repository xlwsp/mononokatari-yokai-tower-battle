// 画面遷移・入力・ループ
import { loadAll, BG_IDS } from './assets.js';
import { prepareDefs } from './world.js';
import { Match, VW } from './game.js';
import { Net, normalizeWord } from './net.js';
import { sfx, unlockAudio, isMuted, setMuted } from './sound.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#game');
const ctx = canvas.getContext('2d');
const COLORS = ['#e8583a', '#5aa9ff'];   // 朱 / 藍

let VH = 1280, scale = 1, dpr = 1;
let match = null;
let net = null;
let session = null;        // { mode: 'local'|'cpu'|'host'|'guest', cpuLevel, first, again: {me, them} }
let paused = false;
let screen = 'loading';
window.__dbg = () => ({ screen, mode: session?.mode, phase: match?.phase, cur: match?.cur, turn: match?.turn, pieces: match?.pieces.length, hang: !!match?.hang, vis: document.visibilityState });

// ---------- 画面 ----------

function show(name) {
  screen = name;
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'scr-' + name));
  $('#hud').hidden = name !== 'game';
  $('#pause').hidden = true;
  if (name !== 'game') $('#result').hidden = true;
}

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

function resize() {
  const r = canvas.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  scale = r.width / VW;
  VH = r.height / scale;
}
window.addEventListener('resize', resize);

// ---------- 試合 ----------

const ui = {
  onTurn(m) {
    const p = m.players[m.cur];
    $('#turnLabel').textContent = `${p.name}の番`;
    document.querySelector('.plaque').style.setProperty('--pc', p.color);
    $('#pieceName').textContent = m.hang ? m.hang.def.name : '';
    $('#nextImg').src = m.nextDef ? m.nextDef.img : '';
    const mine = p.kind === 'human';
    $('#btnRotL').classList.toggle('disabled', !mine);
    $('#btnRotR').classList.toggle('disabled', !mine);
    const hint = $('#hint');
    if (mine && m.turn < 2) {
      hint.textContent = 'ドラッグで動かして、指をはなすと落ちる';
      hint.classList.add('show');
    } else if (!mine && p.kind === 'cpu') {
      hint.textContent = 'CPUが考え中…';
      hint.classList.add('show');
    } else {
      hint.classList.remove('show');
    }
    if (mine) sfx.turn();
  },
  onOver(m, loser) {
    const winner = 1 - loser;
    const me = myIndex();
    let title, sub, seal;
    if (me == null) {
      title = `${m.players[winner].name}の勝ち！`;
      sub = `${m.players[loser].name}が落としちゃった`;
      seal = '勝';
    } else if (winner === me) {
      title = 'あなたの勝ち！';
      sub = `${m.players[loser].name}が落としちゃった`;
      seal = '勝';
    } else {
      title = 'あなたの負け…';
      sub = '落としちゃった…';
      seal = '負';
    }
    setSeal(seal);
    (me == null || winner === me) ? sfx.win() : sfx.lose();
    $('#resultTitle').textContent = title;
    $('#resultSub').textContent = sub;
    $('#resultStats').textContent = `積んだ数 ${m.pieces.length}体 ・ 高さ ${m.heightMeters().toFixed(1)}m`;
    $('#btnAgain').disabled = false;
    $('#btnAgain').textContent = 'もういちど';
    $('#result').hidden = false;
    $('#hint').classList.remove('show');
  },
};

function setSeal(ch) {
  const el = $('#resultSeal');
  el.textContent = ch || '';
  el.className = 'seal' + (ch === '負' ? ' lose' : ch ? '' : ' none');
  // アニメーションをやり直す
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
}

function myIndex() {
  if (!session) return null;
  return { local: null, cpu: 0, host: 0, guest: 1 }[session.mode];
}

function playersFor(mode) {
  if (mode === 'local') return [{ name: '1P', kind: 'human', color: COLORS[0] }, { name: '2P', kind: 'human', color: COLORS[1] }];
  if (mode === 'cpu') return [{ name: 'あなた', kind: 'human', color: COLORS[0] }, { name: 'CPU', kind: 'cpu', color: COLORS[1] }];
  if (mode === 'host') return [{ name: 'あなた', kind: 'human', color: COLORS[0] }, { name: 'あいて', kind: 'remote', color: COLORS[1] }];
  return [{ name: 'あいて', kind: 'remote', color: COLORS[1] }, { name: 'あなた', kind: 'human', color: COLORS[0] }];
}

function startMatch(first, bg) {
  match?.destroy();
  paused = false;
  match = new Match({
    role: session.mode,
    players: playersFor(session.mode),
    cpuLevel: session.cpuLevel,
    net: (session.mode === 'host' || session.mode === 'guest') ? net : null,
    ui,
    bg,
    first,
  });
  show('game');
  $('#result').hidden = true;
  resize();
  $('#heightVal').textContent = '0.0';
  $('#turnLabel').textContent = '…';
  setSeal('');
  $('#pieceName').textContent = '';
  match.start();
}

function randomBg() { return BG_IDS[Math.floor(Math.random() * BG_IDS.length)]; }

function startOffline(mode, cpuLevel) {
  leaveOnline();
  session = { mode, cpuLevel, first: Math.random() < 0.5 ? 0 : 1 };
  if (mode === 'cpu') session.first = 0;
  startMatch(session.first, randomBg());
}

function hostStartsGame() {
  session.first = session.first == null ? (Math.random() < 0.5 ? 0 : 1) : 1 - session.first;
  session.again = { me: false, them: false };
  const bg = randomBg();
  net.send({ t: 'start', first: session.first, bg });
  startMatch(session.first, bg);
}

function onSessionMsg(m) {
  if (!session) return;
  if (m.t === 'start' && session.mode === 'guest') {
    session.again = { me: false, them: false };
    startMatch(m.first, m.bg);
  } else if (m.t === 'again') {
    session.again.them = true;
    if (session.again.me && session.mode === 'host') hostStartsGame();
    else if (!$('#result').hidden) toast('あいては もういちど あそびたいみたい！');
  } else if (m.t === 'bye') {
    onDisconnect();
  }
}

function onDisconnect() {
  if (!session || (session.mode !== 'host' && session.mode !== 'guest')) return;
  const over = !match || match.phase === 'over';
  net?.close();
  net = null;
  if (screen !== 'game') { show('online'); toast('接続が切れました'); return; }
  if (!over) {
    match.phase = 'over';
    match.hang = null;
    setSeal('');
    $('#resultTitle').textContent = '接続が切れました';
    $('#resultSub').textContent = 'あいてが いなくなりました';
    $('#resultStats').textContent = '';
    $('#result').hidden = false;
  } else {
    toast('あいてが部屋を出ました');
  }
  $('#btnAgain').disabled = true;
}

function setupOnline(n, mode) {
  net = n;
  session = { mode, first: null, again: { me: false, them: false } };
  net.listen(onSessionMsg);
  net.onClose = onDisconnect;
  if (mode === 'host') hostStartsGame();
  // guest は 'start' を待つ
  else { $('#waitTitle').textContent = 'まもなく はじまります'; $('#waitStatus').textContent = 'あいてと つながりました！'; }
}

function leaveOnline() {
  if (net) {
    net.send({ t: 'bye' });
    const n = net;
    net = null;
    setTimeout(() => n.close(), 200);
  }
}

function backToMenu() {
  match?.destroy();
  match = null;
  leaveOnline();
  session = null;
  show('menu');
}

// ---------- オンライン画面 ----------

async function doRandomMatch() {
  const n = new Net();
  waitScreen('あいてを さがしています', '辻で まちあわせ中…', () => n.cancel());
  try {
    const role = await n.randomMatch((s) => ($('#waitStatus').textContent = s));
    if (!role || n.cancelled) return;
    setupOnline(n, role);
  } catch (e) {
    n.cancel();
    show('online');
    toast('つながりませんでした: ' + e.message, 3500);
  }
}

async function doCreateRoom() {
  const n = new Net();
  waitScreen('部屋をつくっています', '', () => n.cancel());
  try {
    const code = await n.createRoom(() => setupOnline(n, 'host'));
    if (n.cancelled) return;
    $('#waitTitle').textContent = '部屋番号';
    $('#roomCode').textContent = code;
    $('#waitStatus').innerHTML = 'この番号を あいてに おしえてね<br>あいてを まっています…';
  } catch (e) {
    n.cancel();
    show('online');
    toast('部屋をつくれませんでした: ' + e.message, 3500);
  }
}

async function doJoin() {
  const code = $('#codeInput').value.replace(/\D/g, '');
  if (code.length !== 4) { $('#joinError').textContent = '4けたの 番号を いれてね'; return; }
  $('#codeInput').blur();
  const n = new Net();
  waitScreen('部屋にはいっています', '', () => n.cancel());
  try {
    await n.joinRoom(code);
    if (n.cancelled) return;
    setupOnline(n, 'guest');
  } catch (e) {
    n.cancel();
    show('join');
    $('#joinError').textContent = '部屋が見つかりません';
  }
}

async function doPassword() {
  const raw = $('#passInput').value;
  const word = normalizeWord(raw);
  if (word.length < 2) { $('#passError').textContent = '2文字以上 いれてね'; return; }
  localStorage.setItem('lastPass', raw);
  $('#passInput').blur();
  const n = new Net();
  waitScreen('合言葉「' + raw.trim() + '」', 'あいてを さがしています…', () => n.cancel());
  try {
    const role = await n.passwordMatch(word, (st) => ($('#waitStatus').textContent = st));
    if (!role || n.cancelled) return;
    setupOnline(n, role);
  } catch (e) {
    n.cancel();
    show('pass');
    $('#passError').textContent = e.message;
  }
}

let cancelWait = null;
function waitScreen(title, status, onCancel) {
  $('#waitTitle').textContent = title;
  $('#roomCode').textContent = '';
  $('#waitStatus').textContent = status;
  cancelWait = onCancel;
  show('wait');
}

// ---------- 入力 ----------

function worldX(e) {
  const r = canvas.getBoundingClientRect();
  return (e.clientX - r.left) / scale - VW / 2;
}
canvas.addEventListener('pointerdown', (e) => {
  if (!match || paused) return;
  unlockAudio();
  canvas.setPointerCapture?.(e.pointerId);
  match.pointerDown(e.pointerId, worldX(e));
  if (match.input.id === e.pointerId) $('#hint').classList.remove('show');
});
canvas.addEventListener('pointermove', (e) => match && !paused && match.pointerMove(e.pointerId, worldX(e)));
canvas.addEventListener('pointerup', (e) => match && !paused && match.pointerUp(e.pointerId));
canvas.addEventListener('pointercancel', (e) => match?.pointerCancel(e.pointerId));
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());

function onBtn(sel, fn) {
  $(sel).addEventListener('click', (e) => { e.stopPropagation(); unlockAudio(); fn(e); });
}
// 回転ボタンは反応を速くするため pointerdown で
for (const [sel, dir] of [['#btnRotL', -1], ['#btnRotR', 1]]) {
  $(sel).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (!paused) match?.rotate(dir); });
}

document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
  unlockAudio();
  sfx.click();
  const go = b.dataset.go;
  if (go === 'local') startOffline('local');
  else {
    if (go === 'join') { $('#codeInput').value = ''; $('#joinError').textContent = ''; }
    if (go === 'pass') { $('#passInput').value = localStorage.getItem('lastPass') || ''; $('#passError').textContent = ''; }
    show(go);
  }
}));
document.querySelectorAll('[data-cpu]').forEach((b) => b.addEventListener('click', () => {
  sfx.click();
  startOffline('cpu', b.dataset.cpu);
}));
document.querySelectorAll('[data-online]').forEach((b) => b.addEventListener('click', () => {
  sfx.click();
  if (b.dataset.online === 'random') doRandomMatch();
  else doCreateRoom();
}));
onBtn('#btnJoin', doJoin);
onBtn('#btnPass', doPassword);
$('#passInput').addEventListener('keydown', (e) => e.key === 'Enter' && doPassword());
$('#codeInput').addEventListener('keydown', (e) => e.key === 'Enter' && doJoin());
onBtn('#btnCancelWait', () => { cancelWait?.(); cancelWait = null; show('online'); });

onBtn('#btnPause', () => {
  if (!match) return;
  sfx.click();
  const online = session && (session.mode === 'host' || session.mode === 'guest');
  paused = !online;                 // オンライン中は止められない
  $('#btnQuit').textContent = online ? '対戦をやめる' : 'メニューにもどる';
  $('#pause').hidden = false;
});
onBtn('#btnResume', () => { paused = false; $('#pause').hidden = true; });
onBtn('#btnQuit', backToMenu);
onBtn('#btnToMenu', backToMenu);
onBtn('#btnAgain', () => {
  sfx.click();
  if (!session) return;
  if (session.mode === 'local' || session.mode === 'cpu') {
    session.first = session.mode === 'cpu' ? 1 - session.first : 1 - session.first;
    startMatch(session.first, randomBg());
    return;
  }
  if (!net) return;
  session.again.me = true;
  net.send({ t: 'again' });
  $('#btnAgain').disabled = true;
  $('#btnAgain').textContent = 'あいてを まっています…';
  if (session.mode === 'host' && session.again.them) hostStartsGame();
});

const muteBtn = $('#btnMute');
muteBtn.classList.toggle('off', isMuted());
onBtn('#btnMute', () => { setMuted(!isMuted()); muteBtn.classList.toggle('off', isMuted()); sfx.click(); });

$('#scr-title').addEventListener('click', () => { unlockAudio(); sfx.click(); show('menu'); });

// ---------- ループ ----------

let last = performance.now();
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!match || screen !== 'game') return;
  if (!paused) {
    acc += dt;
    let n = 0;
    while (acc >= 1 / 60 && n < 5) { match.tick(); acc -= 1 / 60; n++; }
    if (n === 5) acc = 0;
  }
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
  match.render(ctx, VH);
  $('#heightVal').textContent = match.heightMeters().toFixed(1);
}

// オンラインのホストは物理計算を担当しているので、タブが裏に回っても進め続ける
// (requestAnimationFrame は裏で止まるため)
let lastBg = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(1, (now - lastBg) / 1000);
  lastBg = now;
  if (!document.hidden || !match || session?.mode !== 'host') return;
  last = now;
  acc += dt;
  let n = 0;
  while (acc >= 1 / 60 && n < 70) { match.tick(); acc -= 1 / 60; n++; }
}, 100);

// ---------- 起動 ----------

(async function boot() {
  resize();
  await loadAll((p) => ($('#loadBar').style.width = Math.round(p * 100) + '%'));
  prepareDefs();
  show('title');
  requestAnimationFrame(frame);
})();
