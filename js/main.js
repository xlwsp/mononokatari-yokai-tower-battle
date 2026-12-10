// 画面遷移・入力・ループ
import { runTutorial } from './tutorial.js';
import { loadAll, BG_IDS } from './assets.js';
import { prepareDefs, makeChain, chainDef, TIERS, SPAWN_TIERS } from './world.js';
import { Match, VW, TURN_LIMIT, view } from './game.js';
import { Net } from './net.js';
import { sfx, unlockAudio, getVolume, setVolume, bgm } from './sound.js';
import { publishMe, watchBoard, getMyId } from './board.js';
import { setupDev } from './dev.js';
import { getRP, rankOf, matchPlan, unlockTitles, getTitle, getTitles, setTitle, titleName, TITLES, beginRanked, finishRanked, makeBot, emblemSVG, stakesOf, lossFor, leavePenalty, DELTA } from './rank.js';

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
window.__dbg = () => ({ screen, mode: session?.mode, phase: match?.phase, cur: match?.cur, turn: match?.turn, pieces: match?.pieces.length, hang: !!match?.hang, scores: match?.scores, best: match?.best, chain: match?.chain, vis: document.visibilityState });
window.__match = () => match;
window.__net = () => net;

// ---------- ゲームコレクション（mononokatari.com）の広告 ----------
// 広告の部品が読み込まれていて、広告がオンのときだけ広告をはさむ。ふつうに開いたときは すぐ cb を呼ぶ
const adThen = (name, cb) => (window.PortalAds ? window.PortalAds.breakThen('next', name, cb) : cb());
// 広告をはさんでよいのは、相手を待たせない試合 (ひとりで / ふたりで / CPU) の あとだけ。ランク戦・オンラインは入れない
const adOk = () => !!session && !session.ranked && ['solo', 'local', 'cpu'].includes(session.mode);

// ---------- 画面 ----------

// ホーム画面に追加したアプリは 閉じても裏で生きていて 読み直されないことがある。
// 戻ってきたとき・メニューに戻ったときに 新しい版が出ていないか確かめて、対戦中でなければ読み直す
let lastUpdateCheck = 0, newBuild = null;
function reloadIfIdle() {
  if (!newBuild) return;
  if (!['title', 'menu', 'online', 'help', 'profile', 'board'].includes(screen) || !$('#confirm').hidden) return;   // 対戦中・マッチング中は あとで
  const u = new URL(location.href);
  u.searchParams.set('b', newBuild);
  location.replace(u);
}
async function checkUpdate(force = false) {
  if (newBuild) { reloadIfIdle(); return; }
  if (!window.BUILD || (!force && Date.now() - lastUpdateCheck < 60000)) return;
  lastUpdateCheck = Date.now();
  try {
    const v = await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json();
    if (v.b && v.b !== window.BUILD) { newBuild = v.b; reloadIfIdle(); }
  } catch (e) { /* 通信できなければ そのまま */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(true); });
window.addEventListener('pageshow', (e) => { if (e.persisted) checkUpdate(true); });

function show(name) {
  screen = name;
  if (name === 'menu' || name === 'title') checkUpdate();
  if (name === 'menu') updateRankBadges();
  // 画面ごとの BGM: 最初の画面 / 相手さがし / 対戦 / それ以外 (メニュー・ランキング・遊び方 など)
  bgm.play(name === 'game' ? 'battle' : name === 'title' || name === 'loading' ? 'title' : name === 'wait' ? 'wait' : 'menu');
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
    $('#turnLabel').textContent = m.solo ? `${m.turn + 1}手目` : `${p.name}の番`;
    document.querySelector('.plaque').style.setProperty('--pc', p.color);
    $('#pieceName').textContent = m.hang ? m.hang.def.name : '';
    $('#nextImg').src = m.nextDef ? m.nextDef.img : '';
    const mine = p.kind === 'human';
    for (const b of ['#btnRotL', '#btnRotR', '#btnDrop']) $(b).classList.toggle('disabled', !mine);
    const hint = $('#hint');
    if (mine && m.turn < 2) {
      hint.textContent = 'ドラッグで うごかして「おとす」で落とす';
      hint.classList.add('show');
    } else if (!mine && p.kind === 'cpu') {
      hint.textContent = `${p.name}が考え中…`;
      hint.classList.add('show');
    } else {
      hint.classList.remove('show');
    }
    renderScores(m);
    if (mine) sfx.turn();
  },
  onScore(m) { renderScores(m, true); },
  onEvolve(m, def) {
    const el = document.querySelector(`#chain .ch[data-tier="${def.tier}"]`);
    if (!el) return;
    el.classList.add('seen', 'pop');
    setTimeout(() => el.classList.remove('pop'), 350);
  },
  onOver(m, r) {
    const me = myIndex();
    let title, sub, seal, stats;
    const bestName = chainDef(m.chain, r.best).name;
    if (r.solo) {
      const hi = Math.max(r.score, +(localStorage.getItem('soloBest') || 0));
      const isNew = r.score > +(localStorage.getItem('soloBest') || 0);
      localStorage.setItem('soloBest', hi);
      title = `${r.score}点`;
      sub = `「${bestName}」まで 進化させた！`;
      seal = r.best >= TIERS - 1 ? '極' : isNew ? '新' : '';
      stats = isNew ? 'ハイスコア 更新！' : `ハイスコア ${hi}点`;
      bgm.jingle(r.fell ? 'lose' : 'win');
    } else {
      const [a, b] = r.scores;
      stats = `${m.players[0].name} ${a}点 ・ ${m.players[1].name} ${b}点`;
      sub = r.fell ? `${m.players[r.loser].name}が 落としちゃった` : `いちばんの進化は「${bestName}」`;
      if (r.winner < 0) { title = '引き分け'; seal = '分'; bgm.jingle('draw'); }
      else if (me == null) { title = `${m.players[r.winner].name}の勝ち！`; seal = '勝'; bgm.jingle('win'); }
      else if (r.winner === me) { title = 'あなたの勝ち！'; seal = '勝'; bgm.jingle('win'); }
      else { title = 'あなたの負け…'; seal = '負'; bgm.jingle('lose'); }
    }
    $('#rankGauge').hidden = true;
    if (session?.ranked) {
      const outcome = r.winner < 0 ? 'draw' : r.winner === me ? 'win' : 'lose';
      showRankChange(finishRanked(outcome));
    }
    setSeal(seal);
    $('#resultTitle').textContent = title;
    $('#resultSub').textContent = sub;
    $('#resultStats').textContent = stats;
    $('#btnAgain').disabled = false;
    $('#btnAgain').textContent = session?.ranked ? 'つぎの対戦へ' : 'もういちど';
    $('#result').hidden = false;
    $('#hint').classList.remove('show');
  },
};

function renderScores(m, bump) {
  for (let i = 0; i < 2; i++) {
    const card = $('#sc' + i);
    const p = m.players[i];
    card.style.visibility = p ? '' : 'hidden';
    if (!p) continue;
    card.style.setProperty('--pc', p.color);
    card.querySelector('.sc-name').textContent = p.name;
    card.querySelector('.sc-rank').innerHTML = p.rp != null ? rankIcon(p.rp, 20) : '';
    card.querySelector('.sc-title').textContent = p.title != null ? titleName(p.title) : '';
    const v = card.querySelector('.sc-val');
    const val = String(m.scores[i]);
    if (bump && v.textContent !== val) { v.classList.remove('bump'); void v.offsetWidth; v.classList.add('bump'); }
    v.textContent = val;
    card.classList.toggle('active', !m.solo && m.cur === i && m.phase !== 'over');
    card.classList.toggle('dim', !m.solo && m.cur !== i);
  }
  if (m.solo) {
    $('#movesLabel').textContent = '最高';
    $('#movesVal').textContent = localStorage.getItem('soloBest') || 0;
    $('#movesUnit').textContent = '点';
  } else {
    $('#movesLabel').textContent = 'のこり';
    $('#movesVal').textContent = m.movesLeft();
    $('#movesUnit').textContent = '手';
  }
}

function buildChainStrip(chain) {
  const box = $('#chain');
  box.innerHTML = '';
  for (let t = 0; t < TIERS; t++) {
    const d = chainDef(chain, t);
    const el = document.createElement('div');
    el.className = 'ch' + (t < SPAWN_TIERS ? ' seen' : '');
    el.dataset.tier = t;
    el.title = `${d.name} (${d.value}点)`;
    const im = document.createElement('img');
    im.src = d.img;
    const sz = Math.round(17 + t * 1.9);
    im.style.setProperty('--sz', sz + 'px');
    el.appendChild(im);
    box.appendChild(el);
  }
}

// ランクの増減をゲージでアニメーション表示 (段をまたぐときは 満タン→昇格 / 空→降格 の演出)
function showRankChange(res) {
  shareMe();
  const g = $('#rankGauge');
  if (!res) { g.hidden = true; return; }
  g.hidden = false;
  const q = (s) => g.querySelector(s);
  const up = res.delta > 0, down = res.delta < 0;
  g.className = 'rank-gauge' + (up ? ' up' : down ? ' down' : '');
  q('.rg-delta').textContent = (up ? '+' : '') + res.delta + 'p';
  q('.rg-msg').textContent = '';
  q('.rg-title').textContent = '';
  const startDiv = Math.floor(res.before / 100);
  const paint = (v) => {
    const r = rankOf(Math.round(v));
    const pct = r.tier >= 6 ? Math.min(100, r.pts) : r.pts;
    g.style.setProperty('--rc', r.color);
    if (q('.rg-emblem').dataset.l !== r.label) { q('.rg-emblem').innerHTML = emblemSVG(r.tier, r.div, 56); q('.rg-emblem').dataset.l = r.label; }
    q('.rg-pts').textContent = r.pts;
    q('.rg-fill').style.width = pct + '%';
    // ghost: 増えた (or 減った) ぶんを別の色で見せる。段が変わったら新しい段の中だけ
    const sameDiv = Math.floor(v / 100) === startDiv;
    const from = sameDiv ? rankOf(res.before).pts : (up ? 0 : 100);
    const lo = Math.min(from, pct), hi = Math.max(from, pct);
    q('.rg-ghost').style.left = lo + '%';
    q('.rg-ghost').style.width = (hi - lo) + '%';
    return r;
  };
  let last = paint(res.before);
  cancelAnimationFrame(showRankChange.raf);
  const t0 = performance.now() + 900;     // 結果パネルが開いてから動かす
  const dur = 1100;
  const step = (now) => {
    const k = Math.max(0, Math.min(1, (now - t0) / dur));
    const e = 1 - (1 - k) ** 3;
    const r = paint(res.before + (res.after - res.before) * e);
    if (r.label !== last.label) {
      const promo = res.after > res.before;
      q('.rg-msg').textContent = promo ? '昇格！' : '降格…';
      g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash', promo ? 'rg-promo' : 'rg-demo');
      if (promo) {
        const big = r.tier !== last.tier;
        const got = big && res.title != null && res.title === r.tier ? res.title : null;
        if (got != null) q('.rg-title').textContent = `称号「${titleName(got)}」`;
        setTimeout(() => showPromo(r, big, got), 350);
      }
      else sfx.lose();
    }
    last = r;
    if (k < 1) showRankChange.raf = requestAnimationFrame(step);
  };
  showRankChange.raf = requestAnimationFrame(step);
}

// 昇格の演出。ランクの色が変わる (ブロンズ→シルバー など) ときは さらに派手に
function showPromo(r, big, title = null) {
  const el = $('#promo');
  el.style.setProperty('--rc', r.color);
  el.classList.toggle('big', big);
  el.querySelector('.promo-emblem').innerHTML = emblemSVG(r.tier, r.div, big ? 200 : 170);
  el.querySelector('.promo-title').textContent = big ? 'ランク アップ' : '昇 格';
  el.querySelector('.promo-name').textContent = '';
  el.querySelector('.promo-get').textContent = title != null ? `称号「${titleName(title)}」を 手に入れた！` : '';
  const sp = el.querySelector('.promo-sparks');
  sp.innerHTML = '';
  const n = big ? 46 : 26;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i');
    const a = Math.random() * Math.PI * 2, d = 120 + Math.random() * (big ? 260 : 170);
    s.style.setProperty('--x', Math.cos(a) * d + 'px');
    s.style.setProperty('--y', Math.sin(a) * d + 'px');
    s.style.setProperty('--d', (0.15 + Math.random() * 0.5).toFixed(2) + 's');
    s.style.setProperty('--s', (4 + Math.random() * 8).toFixed(1) + 'px');
    sp.appendChild(s);
  }
  el.hidden = false;
  el.classList.remove('play'); void el.offsetWidth; el.classList.add('play');
  sfx.promo(big);
  clearTimeout(showPromo.t);
  showPromo.t = setTimeout(() => (el.hidden = true), title != null ? 5200 : big ? 4200 : 3000);
}

// ランクは 文字ではなく「バッジの絵 + 段の数字」で見せる
function rankIcon(rp, size = 24) {
  const r = rankOf(rp);
  return `<span class="rk" style="--rc:${r.color}">${emblemSVG(r.tier, r.div, size)}</span>`;
}

function myName() { return localStorage.getItem('name') || ''; }

function updateRankBadges() {
  const rp = getRP();
  const r = rankOf(rp);
  const card = $('#profileCard');
  card.style.setProperty('--rc', r.color);
  card.querySelector('.pc-rank').innerHTML = rankIcon(rp, 52);
  card.querySelector('.pc-name').textContent = myName() || 'なまえを きめる';
  card.querySelector('.pc-title').textContent = titleName(getTitle());
  card.querySelector('.pc-pts').textContent = r.pts + 'p';
  card.querySelector('.pc-bar').style.width = (r.tier >= 6 ? 100 : r.pts) + '%';
}

// ---------- なまえ・称号 ----------
let profileSel = 0;
function openProfile(first = false) {
  $('#profileNote').textContent = first ? 'はじめに なまえを きめてね' : '対戦のとき あいてに 表示されるよ';
  $('#nameInput').value = myName();
  $('#nameError').textContent = '';
  profileSel = getTitle();
  renderTitleList();
  show('profile');
}
function renderTitleList() {
  const have = getTitles();
  const box = $('#titleList');
  box.innerHTML = '';
  TITLES.forEach((t, i) => {
    const b = document.createElement('button');
    const ok = have.includes(i);
    b.className = 'title-item' + (ok ? '' : ' locked') + (i === profileSel ? ' sel' : '');
    b.innerHTML = emblemSVG(i, 0, 28);
    const sp = document.createElement('span');
    sp.textContent = ok ? t.name : `？？？（${i < 6 ? ['ブロンズ', 'シルバー', 'ゴールド', 'プラチナ', 'ダイヤ', 'マスター'][i] : '仙人'}で解放）`;
    b.appendChild(sp);
    b.disabled = !ok;
    b.addEventListener('click', () => { profileSel = i; sfx.click(); renderTitleList(); });
    box.appendChild(b);
  });
}
function saveProfile() {
  const name = $('#nameInput').value.normalize('NFKC').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 8);
  if (!name) { $('#nameError').textContent = 'なまえを いれてね'; return; }
  localStorage.setItem('name', name);
  setTitle(profileSel);
  shareMe();
  sfx.click();
  show('menu');
}

// ---------- 全国ランキング ----------
function shareMe() { publishMe(myName(), getTitle()); }
let boardStop = null;
function openBoard() {
  const box = $('#boardList');
  const me = $('#boardMe');
  box.innerHTML = '';
  me.textContent = 'よみこみ中…';
  boardStop?.();
  shareMe();
  let got = false;
  const myId = getMyId();
  const slow = setTimeout(() => { if (!got) me.textContent = 'まだ だれも のっていないか、つながりにくいみたい。すこし待ってね'; }, 6000);
  boardStop = watchBoard((list) => {
    got = true;
    clearTimeout(slow);
    box.innerHTML = '';
    let mine = -1;
    list.forEach((e, i) => {
      const r = rankOf(e.rp);
      const row = document.createElement('div');
      row.className = 'bd-row' + (e.id === myId ? ' me' : '') + (i < 3 ? ' top' + (i + 1) : '');
      row.style.setProperty('--rc', r.color);
      if (e.id === myId) mine = i;
      row.innerHTML = `<span class="bd-pos">${i + 1}</span>${rankIcon(e.rp, 34)}<span class="bd-info"><b class="bd-name"></b><small class="bd-title"></small></span><span class="bd-rank"><b>${r.label}</b><small>${r.pts}p</small></span>`;
      row.querySelector('.bd-name').textContent = e.n;
      row.querySelector('.bd-title').textContent = titleName(e.ti);
      box.appendChild(row);
    });
    me.textContent = `${list.length}人が ランクマッチで あそんでいるよ` + (mine >= 0 ? ` ／ あなたは ${mine + 1}位` : '');
  });
  show('board');
}
function closeBoard() { boardStop?.(); boardStop = null; }

function escapeHTML(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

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
  return { local: null, solo: 0, cpu: 0, host: 0, guest: 1 }[session.mode];
}

function playersFor(mode) {
  const ps = basePlayers(mode);
  const me = myIndex();
  if (me != null && myName()) { ps[me].name = myName(); }
  const online = mode === 'host' || mode === 'guest';
  if (online || session?.ranked) {
    ps[me].title = getTitle();
    const op = ps[1 - me];
    if (session.opp) {
      if (session.opp.name) op.name = session.opp.name;
      if (session.opp.title != null) op.title = session.opp.title;
    }
    if (session.bot) { op.name = session.bot.name; op.title = session.bot.title; }
  }
  if (session?.ranked) {
    ps[me].rp = session.myRp ?? getRP();
    if (session.oppRp != null) ps[1 - me].rp = session.oppRp;
  }
  return ps;
}
function basePlayers(mode) {
  if (mode === 'solo') return [{ name: 'あなた', kind: 'human', color: COLORS[0] }];
  if (mode === 'local') return [{ name: '1P', kind: 'human', color: COLORS[0] }, { name: '2P', kind: 'human', color: COLORS[1] }];
  if (mode === 'cpu') return [{ name: 'あなた', kind: 'human', color: COLORS[0] }, { name: 'CPU', kind: 'cpu', color: COLORS[1] }];
  if (mode === 'host') return [{ name: 'あなた', kind: 'human', color: COLORS[0] }, { name: 'あいて', kind: 'remote', color: COLORS[1] }];
  return [{ name: 'あいて', kind: 'remote', color: COLORS[1] }, { name: 'あなた', kind: 'human', color: COLORS[0] }];
}

function startMatch(first, bg, chain = makeChain()) {
  match?.destroy();
  if (session.ranked) { session.myRp = getRP(); beginRanked(); }
  paused = false;
  match = new Match({
    role: session.mode === 'solo' ? 'local' : session.mode,
    solo: session.mode === 'solo',
    chain,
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
  buildChainStrip(chain);
  $('#turnLabel').textContent = '…';
  setSeal('');
  $('#pieceName').textContent = '';
  showStakes();
  match.start();
  maybeTutorial();
}

// はじめての対戦（ひとりで・ふたりで・CPU）では、10秒くらいの遊び方を見せる。そのあいだは止めておく
// （オンライン対戦は止められないので出さない。遊び方の画面の「画面で見る」でいつでも見られる）
let tutForce = false;
function maybeTutorial() {
  const offline = ['solo', 'local', 'cpu'].includes(session?.mode);
  let seen = false;
  try { seen = localStorage.getItem('tutSeen') === '1'; } catch (e) { /* 無視 */ }
  if (!offline || (seen && !tutForce)) return;
  tutForce = false;
  paused = true;
  const solo = session.mode === 'solo';
  runTutorial([
    { el: null, drag: true, text: '指で左右にドラッグして、落とす場所をきめる' },
    { el: '#btnRotR', text: '回すボタンで、45°ずつ向きを変える' },
    { el: '#btnDrop', text: '「おとす」をタップで落とす！' },
    { el: '#chain', text: 'おなじ妖怪がくっつくと進化！ 進化の順番はこの絵巻' },
    { el: '#movesBox', text: solo ? '台から落としたらおしまい。高い点をめざそう！' : '台から落としたら負け！ 手がなくなったら点の多いほうが勝ち' },
  ]).then(() => {
    try { localStorage.setItem('tutSeen', '1'); } catch (e) { /* 無視 */ }
    if (screen === 'game' && $('#pause').hidden) paused = false;
  });
}

// 昇格戦・降格戦なら 看板の下に出す
function showStakes() {
  const el = $('#stakes');
  const st = session?.ranked ? stakesOf(session.myRp ?? getRP()) : null;
  el.hidden = !st;
  if (!st) return;
  const big = st.to.tier !== rankOf(session.myRp ?? getRP()).tier;   // ランク帯がかわる
  el.className = (st.kind === 'up' ? 'up' : 'down') + (big ? ' big' : '');
  el.querySelector('.st-kind').textContent = st.kind === 'up' ? '昇格戦' : '降格戦';
  el.querySelector('.st-to').innerHTML = (st.kind === 'up' ? '勝てば ' : '負けると ') + `<span class="rk" style="--rc:${st.to.color}">${emblemSVG(st.to.tier, st.to.div, 18)}</span>` + escapeHTML(st.to.name + (st.to.div ? ' ' + ['', 'I', 'II'][st.to.div] : ''));
}

function randomBg() { return BG_IDS[Math.floor(Math.random() * BG_IDS.length)]; }

function startOffline(mode, cpuLevel) {
  leaveOnline();
  session = { mode, cpuLevel, first: Math.random() < 0.5 ? 0 : 1 };
  if (mode === 'cpu' || mode === 'solo') session.first = 0;
  startMatch(session.first, randomBg());
}

function hostStartsGame() {
  session.startTimer = null;
  session.first = session.first == null ? (Math.random() < 0.5 ? 0 : 1) : 1 - session.first;
  session.again = { me: false, them: false };
  const bg = randomBg();
  const chain = makeChain();
  net.send({ t: 'start', first: session.first, bg, chain });
  startMatch(session.first, bg, chain);
}

function onSessionMsg(m) {
  if (!session) return;
  if (m.t === 'profile') {
    session.oppRp = Math.max(0, +m.rp || 0);
    const t = Math.round(+m.title);
    session.opp = {
      name: String(m.name || '').replace(/[\u0000-\u001f]/g, '').slice(0, 8) || null,
      title: t >= 0 && t < TITLES.length ? t : null,
    };
    if (!$('#found').hidden) $('#foundSub').innerHTML = (session.ranked ? rankIcon(session.oppRp, 22) : '') + escapeHTML(session.opp.name || 'あいて');
    if (session.startTimer) { clearTimeout(session.startTimer); session.startTimer = null; hostStartsGame(); }
    else if (match) { match.players = playersFor(session.mode); renderScores(match); }
    return;
  }
  if (m.t === 'start' && session.mode === 'guest') {
    session.again = { me: false, them: false };
    startMatch(m.first, m.bg, m.chain);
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
  if (screen !== 'game') { show(session?.ranked ? 'menu' : 'online'); toast('接続が切れました'); return; }
  if (!over) {
    match.phase = 'over';
    match.hang = null;
    setSeal(session.ranked ? '勝' : '');
    $('#resultTitle').textContent = session.ranked ? 'あなたの勝ち！' : '接続が切れました';
    $('#resultSub').textContent = 'あいてが いなくなりました';
    $('#resultStats').textContent = '';
    $('#rankGauge').hidden = true;
    if (session.ranked) showRankChange(finishRanked('win'));
    $('#result').hidden = false;
  } else {
    toast('あいてが部屋を出ました');
  }
  $('#btnAgain').disabled = !session.ranked;
  if (session.ranked) $('#btnAgain').textContent = 'つぎの対戦へ';
}

// マッチングしたときの お知らせ
function showFound(sub = '') {
  const el = $('#found');
  $('#foundSub').innerHTML = sub;
  el.hidden = false;
  el.classList.remove('play'); void el.offsetWidth; el.classList.add('play');
  sfx.found(false);
  clearTimeout(showFound.t);
  showFound.t = setTimeout(() => (el.hidden = true), 2000);
}

function setupOnline(n, mode, ranked = false) {
  showFound('');
  net = n;
  session = { mode, ranked, first: null, again: { me: false, them: false } };
  net.listen(onSessionMsg);
  net.onClose = onDisconnect;
  // なまえ・称号・ランクを おたがいに送る。ホストは あいての分が届いてから始める (届かなくても2秒で始める)
  net.send({ t: 'profile', rp: getRP(), name: myName(), title: getTitle() });
  if (mode === 'host') { session.startTimer = setTimeout(() => hostStartsGame(), 2000); return; }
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

// 確認の巻物。はい → true / いいえ → false
function askConfirm({ title, body, ok, no = 'やめる', danger = false }) {
  return new Promise((resolve) => {
    $('#cfTitle').textContent = title;
    $('#cfBody').innerHTML = body;
    $('#cfOk').textContent = ok;
    $('#cfOk').classList.toggle('btn-danger', danger);
    $('#cfNo').textContent = no;
    $('#confirm').hidden = false;
    askConfirm.done = (v) => { $('#confirm').hidden = true; askConfirm.done = null; resolve(v); };
  });
}
onBtn('#cfOk', () => { sfx.click(); askConfirm.done?.(true); });
onBtn('#cfNo', () => { sfx.click(); askConfirm.done?.(false); });

// ランクマッチを始める前の確認
async function confirmRankMatch() {
  const rp = getRP(), r = rankOf(rp);
  const ok = await askConfirm({
    title: 'ランクマッチ',
    body: `<div class="cf-rank">${rankIcon(rp, 40)}<span>${escapeHTML(r.name)}${r.div ? ' ' + ['', 'I', 'II'][r.div] : ''} <small>${r.pts}p</small></span></div>`
      + `<div class="cf-pts"><span>勝ち <b class="plus">+${DELTA}p</b></span><span>負け <b class="minus">-${lossFor(rp)}p</b></span><span>途中退室 <b class="minus">-${leavePenalty(rp)}p</b></span></div>`
      + `<div>マッチングを 開始しますか？</div>`,
    ok: 'マッチング開始',
  });
  if (ok) doRankMatch();
}

function rankInProgress() { return !!(session?.ranked && match && match.phase !== 'over'); }

async function quitMatch() {
  if (rankInProgress()) {
    const rp = session.myRp ?? getRP();
    const ok = await askConfirm({
      title: '対戦をやめますか？',
      body: `ランクマッチの 途中で抜けると<br><span class="warn">負け</span>になり、ポイントが <span class="warn">-${leavePenalty(rp)}p</span><br>下がります。本当に やめますか？`,
      ok: `やめる（-${leavePenalty(rp)}p）`,
      no: 'つづける',
      danger: true,
    });
    if (!ok) return;
  }
  backToMenu();
}

function backToMenu() {
  if (rankInProgress()) finishRanked('leave');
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

// ランクマッチ: まずは人どうしのマッチングを待つ。BOT_WAIT 秒たっても だれも来なければ bot と対戦
const BOT_WAIT = 10;
async function doRankMatch() {
  match?.destroy();
  match = null;
  leaveOnline();
  session = null;
  const n = new Net();
  const rp = getRP();
  const r = rankOf(rp);
  let botTimer = null, tick = null, status = 'あいてを さがしています…';
  const t0 = performance.now();
  const wait = BOT_WAIT;
  const paint = () => {
    const sec = Math.floor((performance.now() - t0) / 1000);
    $('#waitStatus').textContent = `${status}（${sec}秒）`;
  };
  const stop = () => { clearTimeout(botTimer); clearInterval(tick); };
  const startBot = () => {
    if (n.conn || session) return;
    // ちょうど人がつながろうとしている最中なら、人を優先して少し待つ
    const pending = Object.values(n.peer?.connections || {}).some((a) => a.length);
    if (pending && !n.cancelled) { botTimer = setTimeout(startBot, 3000); return; }
    stop();
    n.cancel();
    const bot = makeBot(rp);
    session = { mode: 'cpu', ranked: true, bot, oppRp: bot.rp, cpuLevel: bot.level, first: Math.random() < 0.5 ? 0 : 1 };
    $('#waitStatus').textContent = '対戦相手が 見つかりました！';
    showFound(rankIcon(bot.rp, 22) + escapeHTML(bot.name));
    setTimeout(() => screen === 'wait' && startMatch(session.first, randomBg()), 900);
  };
  waitScreen('ランクマッチ', '', () => { stop(); n.cancel(); }, 'menu');
  $('#roomCode').innerHTML = rankIcon(rp, 240);
  $('#roomCode').classList.add('rank');   // 部屋番号用の字間をやめて、バッジを大きく真ん中に
  paint();
  tick = setInterval(paint, 1000);
  botTimer = setTimeout(startBot, wait * 1000);
  try {
    const role = await n.rankMatch(matchPlan(rp), (st) => { status = st; paint(); });
    if (!role || n.cancelled || session) return;
    stop();
    setupOnline(n, role, true);
  } catch (e) {
    // 通信がうまくいかないときも bot と遊べるように
    if (n.cancelled || session) return;
    clearTimeout(botTimer);
    botTimer = setTimeout(startBot, Math.max(0, wait * 1000 - (performance.now() - t0)));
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

let cancelWait = null;
let waitBack = 'online';
function waitScreen(title, status, onCancel, back = 'online') {
  waitBack = back;
  $('#waitTitle').textContent = title;
  $('#roomCode').textContent = '';
  $('#roomCode').classList.remove('rank');
  $('#waitStatus').textContent = status;
  cancelWait = onCancel;
  show('wait');
}

// ---------- 入力 ----------

function worldX(e) {
  const r = canvas.getBoundingClientRect();
  return (e.clientX - r.left) / scale - VW / 2;
}
// 画面のどこを触っても (ゲーム画面の外の黒い余白でも) 操作できるよう、window で受ける。
// 指やマウスが外に出ても pointerup を取りこぼさないので、操作が固まらない
function playing() { return match && !paused && screen === 'game' && $('#result').hidden && $('#pause').hidden; }
window.addEventListener('pointerdown', (e) => {
  if (!playing() || e.target.closest('button, .overlay, input')) return;
  unlockAudio();
  if (match.input.id !== null) match.pointerCancel(match.input.id);   // 取りこぼした前の指は捨てる
  match.pointerDown(e.pointerId, worldX(e));
  if (match.input.id === e.pointerId) $('#hint').classList.remove('show');
});
window.addEventListener('pointermove', (e) => playing() && match.pointerMove(e.pointerId, worldX(e)));
window.addEventListener('pointerup', (e) => match && (playing() ? match.pointerUp(e.pointerId) : match.pointerCancel(e.pointerId)));
window.addEventListener('pointercancel', (e) => match?.pointerCancel(e.pointerId));
window.addEventListener('blur', () => match && match.input.id !== null && match.pointerCancel(match.input.id));
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());

function onBtn(sel, fn) {
  $(sel).addEventListener('click', (e) => { e.stopPropagation(); unlockAudio(); fn(e); });
}

document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
  unlockAudio();
  sfx.click();
  const go = b.dataset.go;
  if (screen === 'board') closeBoard();
  if (go === 'board') { openBoard(); return; }
  if (go === 'local' || go === 'solo') startOffline(go);
  else {
    if (go === 'join') { $('#codeInput').value = ''; $('#joinError').textContent = ''; }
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
  else if (b.dataset.online === 'rank') confirmRankMatch();
  else doCreateRoom();
}));
for (const [sel, dir] of [['#btnRotL', -1], ['#btnRotR', 1]]) {
  $(sel).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); unlockAudio(); if (!paused) match?.rotate(dir); });
}
$('#btnDrop').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); unlockAudio(); if (!paused) match?.requestDrop(); });
onBtn('#profileCard', () => { sfx.click(); openProfile(); });
onBtn('#btnProfileOk', saveProfile);
$('#nameInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('#nameInput').blur());
onBtn('#btnJoin', doJoin);
$('#codeInput').addEventListener('keydown', (e) => e.key === 'Enter' && doJoin());
onBtn('#btnTutorial', () => { sfx.click(); tutForce = true; startOffline('solo'); });
onBtn('#btnCancelWait', () => { cancelWait?.(); cancelWait = null; show(waitBack); });

onBtn('#btnPause', () => {
  if (!match) return;
  sfx.click();
  const online = session && (session.mode === 'host' || session.mode === 'guest');
  paused = !online;                 // オンライン中は止められない
  $('#btnQuit').textContent = online ? '対戦をやめる' : 'メニューにもどる';
  $('#pause').hidden = false;
});
onBtn('#btnResume', () => { paused = false; $('#pause').hidden = true; });
onBtn('#btnQuit', quitMatch);
onBtn('#btnToMenu', () => (adOk() ? adThen('tower-to-menu', backToMenu) : backToMenu()));
onBtn('#btnAgain', () => {
  sfx.click();
  if (!session) return;
  if (session.ranked) { doRankMatch(); return; }
  if (session.mode === 'local' || session.mode === 'cpu' || session.mode === 'solo') {
    if (session.mode !== 'solo') session.first = 1 - session.first;
    const s = session;
    adThen('tower-again', () => { if (session === s) startMatch(s.first, randomBg()); });
    return;
  }
  if (!net) return;
  session.again.me = true;
  net.send({ t: 'again' });
  $('#btnAgain').disabled = true;
  $('#btnAgain').textContent = 'あいてを まっています…';
  if (session.mode === 'host' && session.again.them) hostStartsGame();
});

// 音量: BGM と 効果音 を別々に
const muteBtn = $('#btnMute');
const paintMute = () => muteBtn.classList.toggle('off', getVolume('bgm') <= 0 && getVolume('sfx') <= 0);
paintMute();
function openVolume() {
  for (const [id, kind] of [['#volBgm', 'bgm'], ['#volSfx', 'sfx']]) {
    const el = $(id), v = Math.round(getVolume(kind) * 100);
    el.value = v;
    el.style.setProperty('--p', v + '%');
    $(id + 'Num').textContent = v;
  }
  $('#volume').hidden = false;
}
for (const [id, kind] of [['#volBgm', 'bgm'], ['#volSfx', 'sfx']]) {
  const el = $(id);
  el.addEventListener('input', () => {
    unlockAudio();
    setVolume(kind, el.value / 100);
    el.style.setProperty('--p', el.value + '%');
    $(id + 'Num').textContent = el.value;
    paintMute();
  });
  if (kind === 'sfx') el.addEventListener('change', () => sfx.click());   // 指をはなしたら 試しに鳴らす
}
onBtn('#btnMute', () => { sfx.click(); openVolume(); });
onBtn('#btnPauseVol', () => { sfx.click(); openVolume(); });
onBtn('#btnVolOk', () => { sfx.click(); $('#volume').hidden = true; });

$('#promo').addEventListener('click', () => { $('#promo').hidden = true; });
$('#scr-title').addEventListener('click', () => { unlockAudio(); sfx.click(); if (myName()) show('menu'); else openProfile(true); });

// ---------- ループ ----------

let last = performance.now();
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!match || screen !== 'game') return;
  if (!paused && !window.PortalAds?.active) { // 広告の間は止める
    acc += dt;
    let n = 0;
    while (acc >= 1 / 60 && n < 5) { match.tick(); acc -= 1 / 60; n++; }
    if (n === 5) acc = 0;
  }
  fitGround();
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
  match.render(ctx, VH);
  drawTimer();
}

// 小さい画面 (高さ820px以下) では、下のボタン類のすぐ上 (画面の4%ぶん上) に地面が来るようにする
const SMALL_H = 820;
function fitGround() {
  if ($('#hud').hidden) return;
  const r = canvas.getBoundingClientRect();
  if (window.innerHeight > SMALL_H || !r.height) { view.ground = 0.62; return; }
  const top = $('.hud-bottom').getBoundingClientRect().top;
  const g = (top - r.top) / r.height - 0.04;
  view.ground = Math.min(0.74, Math.max(0.62, g));
}

// 制限時間の表示 (看板の下の ゲージ + 秒数)
function drawTimer() {
  const el = $('#timer');
  const left = match.timeLeft();
  if (left == null) { if (!el.hidden) el.hidden = true; return; }
  el.hidden = false;
  const k = left / TURN_LIMIT;
  el.querySelector('.tm-fill').style.width = (k * 100).toFixed(1) + '%';
  const sec = Math.ceil(left);
  const num = el.querySelector('.tm-num');
  if (num.textContent !== String(sec)) num.textContent = sec;
  el.classList.toggle('hurry', left <= 5);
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
  finishRanked('leave');         // 前回ランク戦の途中で閉じていたら 途中退室で確定
  unlockTitles(getRP());         // 今のランクまでの称号を そろえる
  setTimeout(shareMe, 3000);     // ランキングの自分の札を 今のランクに (起動が落ち着いてから)
  show('title');
  requestAnimationFrame(frame);
})();

setupDev(); // 開発者モード（作った人のパソコンだけ。js/dev.js）
