// 効果音 (音声ファイルなし、WebAudio で合成)
let ac = null;
let muted = localStorage.getItem('mute') === '1';

export function unlockAudio() {
  try {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
  } catch (e) { /* 音が出なくてもゲームは続ける */ }
}

export function isMuted() { return muted; }
export function setMuted(v) { muted = v; localStorage.setItem('mute', v ? '1' : '0'); }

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
