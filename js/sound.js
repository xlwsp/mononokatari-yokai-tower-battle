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
    loadSamples();
  } catch (e) { /* 音が出なくてもゲームは続ける */ }
  bgm.unlock();
}

// ---------- 録音のような効果音 (AI で作った音声ファイル) ----------
// 読み込みが終わるまで・読めなかったときは、下の合成の音で代わりに鳴らす
const SAMPLE_VOL = { click: 0.9, land: 0.8, merge: 0.75, promo: 0.85, rotate: 0.6, drop: 0.6, fall: 0.8, turn: 0.7, tick: 0.6, found: 0.85 };
const SAMPLES = Object.fromEntries(Object.keys(SAMPLE_VOL).map(k => [k, `assets/sfx/${k}.m4a`]));
const playing = {};   // mono の音は、前の音を止めてから鳴らす（くり返し押したときに重ならない）
const buf = {};
let samplesAsked = false;
function loadSamples() {
  if (samplesAsked || !ac) return;
  samplesAsked = true;
  for (const [k, url] of Object.entries(SAMPLES)) {
    fetch(url).then(r => r.arrayBuffer())
      .then(a => new Promise((ok, ng) => ac.decodeAudioData(a, ok, ng)))
      .then(b => { buf[k] = b; })
      .catch(() => { /* 合成の音のまま */ });
  }
}
// 鳴らせたら true。rate で高さ（と速さ）を変える
function sample(k, { rate = 1, gain = 1, delay = 0, mono = false } = {}) {
  if (!ac || vol.sfx <= 0 || !buf[k]) return false;
  const s = ac.createBufferSource();
  const g = ac.createGain();
  s.buffer = buf[k];
  s.playbackRate.value = rate;
  g.gain.value = SAMPLE_VOL[k] * gain;
  s.connect(g).connect(sfxBus);
  if (mono) { try { playing[k]?.stop(); } catch (e) { /* もう止まっている */ } playing[k] = s; }
  s.start(ac.currentTime + delay);
  return true;
}
const jitter = (k) => 1 + (Math.random() * 2 - 1) * k;   // 毎回すこしだけ高さを変えて、同じ音のくり返しに聞こえにくくする

function tone(freq, dur, { type = 'sine', vol = 0.15, slide = 0, delay = 0 } = {}) {
  if (!ac || vol.sfx <= 0) return;
  const t = ac.currentTime + delay;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(sfxBus);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  // ボタンの音: 木魚の「ポク」（聞こえやすく大きめ）
  click: () => sample('click', { rate: jitter(0.03) }) || tone(700, 0.06, { type: 'triangle', vol: 0.28 }),
  // 回す: 着物のそでの「シュッ」／落とす: 風を切る「ヒュッ」
  rotate: () => sample('rotate', { rate: jitter(0.05), mono: true }) || tone(900, 0.05, { type: 'triangle', vol: 0.08, slide: 200 }),
  drop: () => sample('drop', { rate: jitter(0.04), mono: true }) || tone(520, 0.12, { type: 'triangle', vol: 0.12, slide: -260 }),
  // 着地: 木の台に「コトッ」
  land: () => sample('land', { rate: jitter(0.06) }) || tone(140, 0.14, { vol: 0.25, slide: -50 }),
  // 自分の番: 風鈴の「チリン」
  turn: () => { if (sample('turn')) return; tone(660, 0.08, { vol: 0.08 }); tone(990, 0.1, { vol: 0.08, delay: 0.08 }); },
  merge: (tier, combo) => {
    // 合体: 木の「ポン」＋鈴。段が上がるほど高く、連鎖すると もう一度 高い音を重ねる
    const r = 2 ** (Math.min(tier, 12) / 24);
    if (sample('merge', { rate: r * jitter(0.02) })) {
      if (combo >= 2) sample('merge', { rate: r * 1.26, gain: 0.55, delay: 0.09 });
      return;
    }
    const base = 330 * 2 ** (Math.min(tier, 12) / 6);
    tone(base, 0.12, { type: 'triangle', vol: 0.13, slide: base * 0.5 });
    tone(base * 1.5, 0.16, { type: 'sine', vol: 0.1, delay: 0.06 });
    if (combo >= 2) tone(base * 2, 0.18, { type: 'triangle', vol: 0.09, delay: 0.12 });
    if (tier >= 8) [1, 1.26, 1.5, 2].forEach((k, i) => tone(base * k, 0.2, { type: 'triangle', vol: 0.08, delay: 0.18 + i * 0.07 }));
  },
  // ランクアップ: 太鼓・鈴・笛のお祝い
  promo: (big) => {
    if (sample('promo', { gain: big ? 1 : 0.85 })) return;
    found(big);
  },
  // 対戦相手が見つかったとき: 太鼓「ドドン」＋琴
  found: (big) => sample('found') || found(big),
  // 残り時間のカウント: 小さな木の「コッ」
  tick: () => sample('tick', { mono: true }) || tone(1200, 0.05, { type: 'square', vol: 0.05 }),
  // 場外に落ちた: ヒューッと落ちて「カラン」
  fall: () => sample('fall') || tone(600, 0.6, { type: 'sawtooth', vol: 0.08, slide: -500 }),
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.12, delay: i * 0.11 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.25, { type: 'triangle', vol: 0.1, delay: i * 0.16 })),
};
function found(big) {
  const notes = big ? [523, 659, 784, 1046, 1318, 1568] : [587, 784, 988, 1175];
  notes.forEach((f, i) => tone(f, 0.22, { type: 'triangle', vol: 0.12, delay: 0.25 + i * 0.09 }));
  tone(big ? 2093 : 1568, 0.6, { type: 'sine', vol: 0.08, delay: 0.25 + notes.length * 0.09 });
  tone(90, 0.5, { vol: 0.25, slide: -40 });
}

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
