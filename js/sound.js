// 効果音 (音声ファイルなし、WebAudio で合成)
let ac = null;
let muted = localStorage.getItem('mute') === '1';

export function unlockAudio() {
  try {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
  } catch (e) { /* 音が出なくてもゲームは続ける */ }
  bgm.unlock();
}

export function isMuted() { return muted; }
export function setMuted(v) { muted = v; localStorage.setItem('mute', v ? '1' : '0'); bgm.sync(); }

function tone(freq, dur, { type = 'sine', vol = 0.15, slide = 0, delay = 0 } = {}) {
  if (!ac || muted) return;
  const t = ac.currentTime + delay;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  click: () => tone(700, 0.06, { type: 'triangle', vol: 0.1 }),
  rotate: () => tone(900, 0.05, { type: 'triangle', vol: 0.08, slide: 200 }),
  drop: () => tone(520, 0.12, { type: 'triangle', vol: 0.12, slide: -260 }),
  land: () => tone(140, 0.14, { vol: 0.25, slide: -50 }),
  turn: () => { tone(660, 0.08, { vol: 0.08 }); tone(990, 0.1, { vol: 0.08, delay: 0.08 }); },
  merge: (tier, combo) => {
    const base = 330 * 2 ** (Math.min(tier, 12) / 6);
    tone(base, 0.12, { type: 'triangle', vol: 0.13, slide: base * 0.5 });
    tone(base * 1.5, 0.16, { type: 'sine', vol: 0.1, delay: 0.06 });
    if (combo >= 2) tone(base * 2, 0.18, { type: 'triangle', vol: 0.09, delay: 0.12 });
    if (tier >= 8) [1, 1.26, 1.5, 2].forEach((k, i) => tone(base * k, 0.2, { type: 'triangle', vol: 0.08, delay: 0.18 + i * 0.07 }));
  },
  promo: (big) => {
    const notes = big ? [523, 659, 784, 1046, 1318, 1568] : [587, 784, 988, 1175];
    notes.forEach((f, i) => tone(f, 0.22, { type: 'triangle', vol: 0.12, delay: 0.25 + i * 0.09 }));
    tone(big ? 2093 : 1568, 0.6, { type: 'sine', vol: 0.08, delay: 0.25 + notes.length * 0.09 });
    tone(90, 0.5, { vol: 0.25, slide: -40 });
  },
  tick: () => tone(1200, 0.05, { type: 'square', vol: 0.05 }),
  fall: () => tone(600, 0.6, { type: 'sawtooth', vol: 0.08, slide: -500 }),
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.12, delay: i * 0.11 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.25, { type: 'triangle', vol: 0.1, delay: i * 0.16 })),
};

// ---------- BGM (音声ファイル) ----------
// ブラウザは 画面を一度タップするまで 音を出せないので、want だけ覚えておいて unlock 後に鳴らす
const TRACKS = { title: 'assets/bgm/title.m4a', battle: 'assets/bgm/battle.m4a' };
const BGM_VOL = 0.45;
let bgmEl = null, bgmWant = null, bgmUnlocked = false;

function fadeTo(el, vol, ms, then) {
  clearInterval(el._fade);
  const from = el.volume, t0 = performance.now();
  el._fade = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    el.volume = from + (vol - from) * k;
    if (k >= 1) { clearInterval(el._fade); then?.(); }
  }, 30);
}

function bgmSync() {
  const want = muted || document.hidden || !bgmUnlocked ? null : bgmWant;
  if (want) {
    if (!bgmEl || bgmEl.dataset.track !== want) {
      const old = bgmEl;                     // 前の曲は フェードアウトしてから止める
      if (old) fadeTo(old, 0, 500, () => old.pause());
      bgmEl = new Audio(TRACKS[want]);
      bgmEl.dataset.track = want;
      bgmEl.loop = true;
      bgmEl.volume = 0;
    }
    if (bgmEl.paused && bgmEl.volume < 0.01) bgmEl.currentTime = 0;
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
    if (muted || !bgmUnlocked || !JINGLES[name]) return;
    const el = jingleEls[name] || (jingleEls[name] = new Audio(JINGLES[name]));
    clearInterval(el._fade);
    el.currentTime = 0;
    el.volume = 0.7;
    el.play().catch(() => { /* 鳴らせなくても続ける */ });
    jingleEl = el;
  },
  preload() { for (const k in JINGLES) if (!jingleEls[k]) { jingleEls[k] = new Audio(JINGLES[k]); jingleEls[k].preload = 'auto'; } },
  stop() { bgmWant = null; bgmSync(); },
  unlock() { if (!bgmUnlocked) { bgmUnlocked = true; bgm.preload(); bgmSync(); } },
  sync: bgmSync,
};
document.addEventListener('visibilitychange', bgmSync);
