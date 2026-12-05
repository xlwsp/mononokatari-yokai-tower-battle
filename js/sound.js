// 効果音 (WebAudio で合成) と BGM (音声ファイル)。音量は「BGM」「効果音」の2つを別々に調整できる
let ac = null;
let sfxBus = null, bgmBus = null;

// 音量 (0〜1)。前の「音を消す」設定が残っていたら 両方0から始める
const VOL_KEY = 'vol';
const vol = (() => {
  try { const v = JSON.parse(localStorage.getItem(VOL_KEY)); if (v && typeof v.bgm === 'number') return v; } catch (e) { /* 無視 */ }
  const off = localStorage.getItem('mute') === '1';
  return { bgm: off ? 0 : 0.8, sfx: off ? 0 : 0.8 };
})();
export function getVolume(kind) { return vol[kind]; }
export function setVolume(kind, v) {
  vol[kind] = Math.max(0, Math.min(1, v));
  localStorage.setItem(VOL_KEY, JSON.stringify(vol));
  applyBus();
  if (kind === 'bgm') bgmSync();
}
// 耳で感じる大きさに近づけるため 2乗にする
function applyBus() {
  if (sfxBus) sfxBus.gain.value = vol.sfx ** 2;
  if (bgmBus) bgmBus.gain.value = vol.bgm ** 2;
}

export function unlockAudio() {
  try {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      sfxBus = ac.createGain(); sfxBus.connect(ac.destination);
      bgmBus = ac.createGain(); bgmBus.connect(ac.destination);
      applyBus();
    }
    if (ac.state !== 'running') ac.resume();
  } catch (e) { /* 音が出なくてもゲームは続ける */ }
  bgm.unlock();
}

// ---------- 効果音 (和の音: 木・鈴・太鼓・風) ----------
// ピコピコした電子音にならないように、ざらっとした音 (ノイズ) と ずれた倍音・残響を混ぜて
// 「木がぶつかる」「鈴が鳴る」「太鼓をたたく」音に近づけている。
// 同じ音でも毎回すこし高さと大きさを変えて、機械っぽく聞こえないようにする。
let noiseBuf = null, verbIn = null;
const rnd = (k) => 1 + (Math.random() * 2 - 1) * k;          // 1 ± k のゆらぎ
const ok = () => ac && sfxBus && vol.sfx > 0;

function setupFx() {
  if (noiseBuf) return;
  const n = ac.sampleRate;
  noiseBuf = ac.createBuffer(1, n, n);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  // 小さなお堂くらいの響き (残響)。うっすら混ぜるだけで、音がその場で鳴っている感じになる
  const len = Math.floor(n * 1.4);
  const ir = ac.createBuffer(2, len, n);
  for (let c = 0; c < 2; c++) {
    const ch = ir.getChannelData(c);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3.2;
  }
  const verb = ac.createConvolver();
  verb.buffer = ir;
  const wet = ac.createGain(); wet.gain.value = 0.22;
  verbIn = ac.createGain();
  verbIn.connect(verb).connect(wet).connect(sfxBus);
}

function env(g, t, peak, attack, dur) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}
function out(node, verbAmt = 1) {
  node.connect(sfxBus);
  if (verbAmt > 0) { const s = ac.createGain(); s.gain.value = verbAmt; node.connect(s).connect(verbIn); }
}

// ざらっとした音 (風・こすれ・打撃のアタック)
function noise(t, dur, { type = 'bandpass', freq = 1000, q = 1, peak = 0.2, attack = 0.004, sweep = 0, verb = 0.6 } = {}) {
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  const f = ac.createBiquadFilter();
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + dur);
  const g = ac.createGain();
  env(g, t, peak, attack, dur);
  src.connect(f).connect(g);
  out(g, verb);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

// 1つの響き (sine)。木や鈴の「芯」の音
function partial(t, freq, dur, peak, { attack = 0.003, slide = 0, verb = 1 } = {}) {
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
  const g = ac.createGain();
  env(g, t, peak, attack, dur);
  o.connect(g);
  out(g, verb);
  o.start(t);
  o.stop(t + dur + 0.05);
}

// 木がぶつかる音 (拍子木・木魚のような「コッ」)
function wood(t, freq, peak = 0.25, len = 0.09) {
  freq *= rnd(0.04); peak *= rnd(0.12);
  partial(t, freq, len, peak, { slide: 0.92, verb: 0.5 });
  partial(t, freq * 2.57, len * 0.55, peak * 0.35, { verb: 0.4 });
  noise(t, 0.025, { freq: freq * 3, q: 3, peak: peak * 0.6, attack: 0.001, verb: 0.3 });
}

// 鈴・りんの音。倍音がきれいな整数倍にならないので、電子音っぽくならない
function bell(t, freq, peak = 0.12, len = 1.2) {
  freq *= rnd(0.006); peak *= rnd(0.1);
  [[1, 1], [2.76, 0.45], [5.4, 0.22], [8.93, 0.1]].forEach(([k, a], i) => {
    partial(t, freq * k * rnd(0.002), len / (1 + i * 0.8), peak * a, { attack: 0.002, verb: 1.2 });
  });
  partial(t, freq * 1.004, len, peak * 0.5, { attack: 0.002, verb: 1.2 });   // ゆらぎ (うなり)
  noise(t, 0.015, { type: 'highpass', freq: 5000, peak: peak * 0.5, attack: 0.001, verb: 0.5 });
}

// 太鼓。皮の低い響き + たたいた瞬間のざらつき
function taiko(t, peak = 0.5, freq = 90, len = 0.6) {
  freq *= rnd(0.05); peak *= rnd(0.1);
  partial(t, freq, len, peak, { attack: 0.004, slide: 0.62, verb: 0.9 });
  partial(t, freq * 1.6, len * 0.4, peak * 0.3, { attack: 0.004, slide: 0.7, verb: 0.6 });
  noise(t, 0.12, { type: 'lowpass', freq: 900, q: 0.7, peak: peak * 0.5, attack: 0.002, sweep: 0.4, verb: 0.6 });
}

// 和の音階 (陽音階: レ・ミ・ソ・ラ・シ)。段が上がるほど高く鳴る
const YO = [0, 2, 5, 7, 9];
const note = (step) => 293.66 * 2 ** ((Math.floor(step / 5) * 12 + YO[((step % 5) + 5) % 5]) / 12);

function play(fn) {
  if (!ok()) return;
  setupFx();
  try { fn(ac.currentTime + 0.005); } catch (e) { /* 音が出なくても続ける */ }
}

export const sfx = {
  // ボタン: 小さな拍子木
  click: () => play((t) => wood(t, 1250, 0.3, 0.07)),
  // 回す: 衣ずれのような「シュッ」
  rotate: () => play((t) => noise(t, 0.09, { freq: 3200, q: 0.8, peak: 0.07, attack: 0.02, sweep: 1.5, verb: 0.2 })),
  // 落とす: 風を切る音
  drop: () => play((t) => noise(t, 0.22, { freq: 1800, q: 1.2, peak: 0.09, attack: 0.03, sweep: 0.35, verb: 0.3 })),
  // 着地: 木の台に「コトッ」
  land: () => play((t) => { wood(t, 210, 0.32, 0.16); noise(t, 0.08, { type: 'lowpass', freq: 600, peak: 0.18, verb: 0.3 }); }),
  // 自分の番: 鈴を ちりん
  turn: () => play((t) => { bell(t, note(7), 0.06, 0.7); bell(t + 0.09, note(9), 0.05, 0.8); }),
  // 合体: 木の「ポン」+ 段に合わせた鈴。連鎖するほど鈴が重なる。上の段は太鼓も
  merge: (tier, combo) => play((t) => {
    const s = Math.min(tier, 12);
    wood(t, 520 + s * 40, 0.24, 0.1);
    bell(t + 0.03, note(3 + s), 0.1, 0.9 + s * 0.05);
    for (let i = 1; i < Math.min(combo, 5); i++) bell(t + 0.03 + i * 0.08, note(3 + s + i), 0.07, 0.8);
    if (tier >= 6) taiko(t, 0.25 + (tier - 6) * 0.05, 110);
    if (tier >= 9) [0, 1, 2, 3, 4].forEach((i) => bell(t + 0.2 + i * 0.06, note(10 + i), 0.05, 1.4));
  }),
  // 昇格: ドン・ドン + 鈴がかけ上がる
  promo: (big) => play((t) => {
    taiko(t, 0.55, 80, 0.8);
    taiko(t + 0.22, 0.45, 95, 0.7);
    const n = big ? 8 : 5;
    for (let i = 0; i < n; i++) bell(t + 0.4 + i * 0.08, note(5 + i), 0.08, 1.4);
    bell(t + 0.4 + n * 0.08, note(5 + n + 1), 0.1, 2.2);
  }),
  // 残り5秒: 拍子木の カッ
  tick: () => play((t) => wood(t, 1700, 0.12, 0.05)),
  // 落ちた: ひゅーっと落ちて、遠くでドン
  fall: () => play((t) => {
    noise(t, 0.6, { freq: 2400, q: 2, peak: 0.12, attack: 0.05, sweep: 0.15, verb: 0.5 });
    taiko(t + 0.55, 0.4, 70, 0.7);
  }),
  win: () => play((t) => { taiko(t, 0.4, 90); [0, 1, 2, 3, 5].forEach((i, k) => bell(t + 0.15 + k * 0.1, note(5 + i), 0.08, 1.3)); }),
  lose: () => play((t) => { [4, 2, 0].forEach((i, k) => wood(t + k * 0.18, 400 - k * 70, 0.2, 0.14)); taiko(t + 0.55, 0.35, 65, 0.8); }),
};

// ---------- BGM (音声ファイル) ----------
// ブラウザは 画面を一度タップするまで 音を出せないので、want だけ覚えておいて unlock 後に鳴らす。
// iPhone は <audio> の volume を変えられないので、WebAudio の gain を通して 音量・フェードを付ける
const TRACKS = { title: 'assets/bgm/title.m4a', battle: 'assets/bgm/battle.m4a' };
const BGM_VOL = 0.55;
let bgmEl = null, bgmWant = null, bgmUnlocked = false;

function audioEl(src) {
  const el = new Audio(src);
  el.preload = 'auto';
  el._v = 0;
  try {
    if (ac) { el._g = ac.createGain(); el._g.gain.value = 0; ac.createMediaElementSource(el).connect(el._g).connect(bgmBus); }
  } catch (e) { el._g = null; }
  if (!el._g) el.volume = 0;
  return el;
}
function setElVol(el, v) {
  el._v = v;
  if (el._g) el._g.gain.value = v;
  else el.volume = Math.max(0, Math.min(1, v * vol.bgm ** 2));   // WebAudio が使えないとき
}
function fadeTo(el, v, ms, then) {
  clearInterval(el._fade);
  const from = el._v, t0 = performance.now();
  el._fade = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    setElVol(el, from + (v - from) * k);
    if (k >= 1) { clearInterval(el._fade); then?.(); }
  }, 30);
}

function bgmSync() {
  const want = vol.bgm <= 0 || document.hidden || !bgmUnlocked ? null : bgmWant;
  if (want) {
    if (!bgmEl || bgmEl._track !== want) {
      const old = bgmEl;                     // 前の曲は フェードアウトしてから止める
      if (old) fadeTo(old, 0, 500, () => old.pause());
      bgmEl = audioEl(TRACKS[want]);
      bgmEl._track = want;
      bgmEl.loop = true;
    }
    if (bgmEl.paused && bgmEl._v < 0.01) bgmEl.currentTime = 0;
    if (bgmEl.paused) bgmEl.play().catch(() => { /* まだ鳴らせない */ });
    fadeTo(bgmEl, BGM_VOL, 800);
  } else if (bgmEl && !bgmEl.paused) {
    const el = bgmEl;
    fadeTo(el, 0, 500, () => el.pause());
  }
}

// 勝ち・負けのジングル (1回だけ鳴らす)。鳴っている BGM は すっと消す
const JINGLES = { win: 'assets/bgm/win.m4a', lose: 'assets/bgm/lose.m4a', draw: 'assets/bgm/draw.m4a' };
const jingleEls = {};
let jingleEl = null;
function stopJingle() { if (jingleEl) { const el = jingleEl; jingleEl = null; fadeTo(el, 0, 300, () => el.pause()); } }

export const bgm = {
  play(track) { if (bgmWant !== track) stopJingle(); bgmWant = track; bgmSync(); },
  jingle(name) {
    bgmWant = null;
    bgmSync();
    stopJingle();
    if (vol.bgm <= 0 || !bgmUnlocked || !JINGLES[name]) return;
    const el = jingleEls[name] || (jingleEls[name] = audioEl(JINGLES[name]));
    clearInterval(el._fade);
    el.currentTime = 0;
    setElVol(el, 0.85);
    el.play().catch(() => { /* 鳴らせなくても続ける */ });
    jingleEl = el;
  },
  preload() { for (const k in JINGLES) if (!jingleEls[k]) jingleEls[k] = audioEl(JINGLES[k]); },
  stop() { bgmWant = null; bgmSync(); },
  unlock() { if (!bgmUnlocked) { bgmUnlocked = true; bgm.preload(); bgmSync(); } },
  sync: bgmSync,
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && ac && ac.state !== 'running') ac.resume().catch(() => {});
  bgmSync();
});
