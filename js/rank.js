// ランク (レート) — この端末の localStorage に保存
//   ブロンズ1〜2 → シルバー → ゴールド → プラチナ → ダイヤ → マスター (各1〜2) → 仙人
//   勝ち +20p / 負けはランクごとに ブロンズ0・シルバー-5・ゴールド-10・プラチナ-15・ダイヤ-20・マスター-25・仙人-30
//   100p で次の段へ昇格 (0p を割ると降格。ブロンズ1 の 0p が底)
export const TIER_NAMES = ['ブロンズ', 'シルバー', 'ゴールド', 'プラチナ', 'ダイヤ', 'マスター'];
export const TIER_COLORS = ['#c47a45', '#c9d1db', '#f0c44c', '#7fe0d0', '#8fc8ff', '#c48bff', '#ffefb0'];
export const DELTA = 20;                                // 勝ち
export const LOSS = [0, 5, 10, 15, 20, 25, 30];         // 負け (ランク帯ごと)
export const lossFor = (rp) => LOSS[rankOf(rp).tier];
// 途中で抜けたとき: ふつうの負けより さらに 10p 多く下がる (ブロンズでも下がる)
export const LEAVE_EXTRA = 10;
export const leavePenalty = (rp) => lossFor(rp) + LEAVE_EXTRA;
const PER = 100;
export const DIVS = 2;
const SENNIN_AT = TIER_NAMES.length * DIVS * PER;   // 1200

const KEY = 'rankPoints';
const PENDING = 'rankPending';

// 前は 各ランク1〜5 (1ランク帯=500p, 仙人=3000p) だった。ランク帯と その中の進み具合を保ったまま 今の点数に直す
(function migrate() {
  if (localStorage.getItem('rankVer') === '2') return;
  const conv = (old) => old >= 3000 ? SENNIN_AT + (old - 3000) : Math.floor(old / 500) * DIVS * PER + Math.floor((old % 500) / 500 * DIVS * PER);
  for (const k of [KEY, PENDING]) {
    const v = localStorage.getItem(k);
    if (v != null) localStorage.setItem(k, String(conv(Math.max(0, +v || 0))));
  }
  localStorage.setItem('rankVer', '2');
})();

export function getRP() { return Math.max(0, +(localStorage.getItem(KEY) || 0)); }
function setRP(v) { localStorage.setItem(KEY, String(Math.max(0, Math.round(v)))); }

/** レートの合計値 → { tier, name, label, div, pts, color } */
export function rankOf(rp) {
  if (rp >= SENNIN_AT) return { tier: 6, name: '仙人', label: '仙人', div: 0, pts: rp - SENNIN_AT, color: TIER_COLORS[6] };
  const d = Math.floor(rp / PER);
  const tier = Math.floor(d / DIVS);
  const div = d % DIVS + 1;
  return { tier, name: TIER_NAMES[tier], label: TIER_NAMES[tier] + div, div, pts: rp % PER, color: TIER_COLORS[tier] };
}


/**
 * ランク戦の開始時に呼ぶ: 途中で抜けたら負け扱いになるよう、先に -20 しておく
 * (前の試合が終わらずに残っていたら、それは負けとして確定)
 */
export function beginRanked() {
  localStorage.setItem('rankPlayed', '1');
  localStorage.removeItem(PENDING);
  const before = getRP();
  setRP(before - leavePenalty(before));      // 閉じたり抜けたりしたら このまま 途中退室あつかい
  localStorage.setItem(PENDING, String(before));
}

/** 結果確定。outcome: 'win' | 'lose' | 'draw' | 'leave' (途中退室)。{ before, after, delta } を返す */
export function finishRanked(outcome) {
  const p = localStorage.getItem(PENDING);
  if (p == null) return null;
  localStorage.removeItem(PENDING);
  const before = +p;
  const d = outcome === 'win' ? DELTA : outcome === 'lose' ? -lossFor(before) : outcome === 'leave' ? -leavePenalty(before) : 0;
  const after = Math.max(0, before + d);
  setRP(after);
  const title = unlockTitles(after);
  return { before, after, delta: after - before, title };
}

// ---------- 称号 ----------
// ランク帯に はじめて届いたら もらえる。プロフィールで 好きな称号を つけられる
export const TITLES = [
  { tier: 0, name: '駆け出しの妖怪使い' },
  { tier: 1, name: '銀の鈴の使い手' },
  { tier: 2, name: '黄金の百鬼をひきいる者' },
  { tier: 3, name: '白銀の陰陽師' },
  { tier: 4, name: '金剛の大妖術師' },
  { tier: 5, name: '百鬼夜行の大将' },
  { tier: 6, name: '天上の仙人' },
];
export function getTitles() {
  try { return JSON.parse(localStorage.getItem('titles') || '[0]'); } catch (e) { return [0]; }
}
export function getTitle() {
  const t = +(localStorage.getItem('title') ?? 0);
  return getTitles().includes(t) ? t : 0;
}
export function setTitle(t) { localStorage.setItem('title', String(t)); }
export const titleName = (t) => TITLES[t]?.name || '';
/** rp で届いたランク帯の称号を増やす。新しく増えた一番上を返す (なければ null) */
export function unlockTitles(rp) {
  const have = new Set(getTitles());
  const top = rankOf(rp).tier;
  let added = null;
  for (let t = 0; t <= top; t++) if (!have.has(t)) { have.add(t); added = t; }
  if (added != null) {
    localStorage.setItem('titles', JSON.stringify([...have].sort((a, b) => a - b)));
    setTitle(added);            // 新しい称号は自動でつける
  }
  return added;
}

/**
 * この試合が 昇格戦 / 降格戦 かどうか (試合前の点数 rp で判定)
 *   勝てば段が上がる → { kind: 'up', to } / 負ければ段が下がる → { kind: 'down', to } / どちらでもない → null
 */
export function stakesOf(rp) {
  const now = rankOf(rp);
  const up = rankOf(rp + DELTA);
  if (up.label !== now.label) return { kind: 'up', to: up };
  const loss = lossFor(rp);
  if (loss > 0) {
    const down = rankOf(Math.max(0, rp - loss));
    if (down.label !== now.label) return { kind: 'down', to: down };
  }
  return null;
}

/** 結果の文 (昇格・降格つき) */
export function describeChange(res) {
  if (!res) return '';
  const a = rankOf(res.before), b = rankOf(res.after);
  const sign = res.delta > 0 ? '+' : '';
  let s = `${sign}${res.delta}p　${b.label} ${b.pts}p`;
  if (b.label !== a.label) s += res.after > res.before ? `　${b.label}に 昇格！` : `　${b.label}に 降格…`;
  return s;
}

/**
 * ランクマッチの待合所の順番
 *   同じランク帯 (ゴールド1〜2 など) なら だれとでも。
 *   各帯の 2 の人は、まず 1つ上の帯の 1 の人を優先して探し、見つからなければ 自分の帯にも広げる。
 *   待合所: b{帯} = その帯の全員 / p{帯} = その帯の 1 と、1つ下の帯の 2 が会う場所
 */
export const WIDEN_MS = 8000;
export function matchPlan(rp) {
  const r = rankOf(rp);
  const T = r.tier;
  if (r.div === DIVS && T < 6) return [{ lobby: 'p' + (T + 1), after: 0 }, { lobby: 'b' + T, after: WIDEN_MS }];
  const plan = [{ lobby: 'b' + T, after: 0 }];
  if (T >= 1 && r.div === 1) plan.push({ lobby: 'p' + T, after: 0 });
  return plan;
}

const BOT_NAMES = ['たぬ吉', 'こんこん丸', 'ゆきんこ', 'あずき洗い', 'ろくろ', 'ぬらりん', 'からす天', 'ひとだま', 'かさお', 'のっぺ', 'すねこ', 'ざしき'];

/** 自分のランク付近の bot を作る */
export function makeBot(rp) {
  // 自分と同じランク帯の中で、近いランクにする
  let r = Math.max(0, rp + (Math.floor(Math.random() * 5) - 2) * 40);
  const t = rankOf(rp).tier;
  if (t < 6) r = Math.max(t * DIVS * PER, Math.min((t + 1) * DIVS * PER - 1, r));
  else r = Math.max(SENNIN_AT, r);
  return {
    name: BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)],
    rp: r,
    level: botLevel(r),
    title: Math.floor(Math.random() * (rankOf(r).tier + 1)),
  };
}

/**
 * bot の強さをランクに合わせて決める
 *   ブロンズ1 がいちばん弱く、シルバー5 で「ふつう」より少し強い、プラチナで「つよい」くらい、
 *   ダイヤ・マスターはさらに上、仙人で最強
 *   candidates: 試す位置の数 / steps: 先読みの長さ / noiseX: 狙いのブレ(px)
 *   pickTop: 上位何割から選ぶか (大きいほど適当) / blunder: まったく考えずに落とす確率
 */
export function botLevel(rp) {
  // 目安になる強さ (rp → 設定)。間は なめらかに つなぐ
  const P = [
    [0,    { candidates: 5,  steps: 110, noiseX: 60, pickTop: 0.75, blunder: 0.22, budget: 700 }],   // ブロンズ1
    [1000, { candidates: 16, steps: 200, noiseX: 5,  pickTop: 0.1,  blunder: 0,    budget: 1800 }],  // シルバー5 → ゴールド1
    [2000, { candidates: 22, steps: 220, noiseX: 1,  pickTop: 0,    blunder: 0,    budget: 2400 }],  // プラチナ5 → ダイヤ1
    [3000, { candidates: 30, steps: 250, noiseX: 0,  pickTop: 0,    blunder: 0,    budget: 3000, careful: 1 }], // 仙人
  ];
  // 目安の表は 前の点数 (1ランク帯=500p, 仙人=3000p) で書いてあるので 換算する
  const x = rp >= SENNIN_AT ? 3000 : Math.max(0, rp) * (500 / (DIVS * PER));
  let i = 0;
  while (i < P.length - 2 && x > P[i + 1][0]) i++;
  const [ra, A] = P[i], [rb, B] = P[i + 1];
  const k = (x - ra) / (rb - ra);
  const L = {};
  for (const key of Object.keys(B)) {
    const a = A[key] ?? 0, b = B[key];
    L[key] = a + (b - a) * k;
  }
  L.candidates = Math.round(L.candidates);
  L.steps = Math.round(L.steps);
  L.budget = Math.round(L.budget);
  return L;
}

// ---------- ランクのバッジ (SVG) ----------
// 上のランクほど 翼・冠・光輪 などが増えて豪華になる
const PAL = [
  ['#f0b98a', '#b8662f', '#5e2c12'],   // ブロンズ
  ['#ffffff', '#aeb8c6', '#4f5a6a'],   // シルバー
  ['#fff1b0', '#e0ad35', '#7a4d08'],   // ゴールド
  ['#e0fff8', '#55d0bb', '#17605f'],   // プラチナ
  ['#eef8ff', '#6fb6ff', '#203f96'],   // ダイヤ
  ['#f6e3ff', '#b06bff', '#3e137a'],   // マスター
  ['#fffbe8', '#ffd25a', '#b8321e'],   // 仙人
];
const MARK = ['銅', '銀', '金', '白', '剛', '極', '仙'];
let uid = 0;

export function emblemSVG(tier, div = 0, size = 64) {
  const [hi, mid, lo] = PAL[tier];
  const id = 'em' + (++uid);
  const g = `url(#${id}g)`, w = `url(#${id}w)`, rim = `url(#${id}r)`, num = `url(#${id}n)`;
  // 金属っぽさ: 明るい帯と暗い帯を交互に入れた 斜めのグラデーション (磨いた金属の映り込み)
  let s = `<svg class="emblem t${tier}" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true"><defs>`
    + `<linearGradient id="${id}g" x1="0.1" y1="0" x2="0.75" y2="1">`
    + `<stop offset="0" stop-color="${hi}"/><stop offset=".18" stop-color="${mid}"/><stop offset=".4" stop-color="${lo}"/>`
    + `<stop offset=".5" stop-color="${mid}"/><stop offset=".56" stop-color="#fff"/><stop offset=".64" stop-color="${hi}"/>`
    + `<stop offset=".82" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient>`
    + `<linearGradient id="${id}w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".25" stop-color="${hi}"/><stop offset=".6" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient>`
    // ふち (面取り): 左上が暗く 右下が明るい = 内側に段がついて見える
    + `<linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${lo}"/><stop offset=".5" stop-color="${mid}"/><stop offset="1" stop-color="#fff"/></linearGradient>`
    + `<linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#fff"/><stop offset=".55" stop-color="${hi}"/><stop offset="1" stop-color="#fff"/></linearGradient>`
    + `<radialGradient id="${id}s" cx=".3" cy=".22" r=".45"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`
    + `</defs>`;
  // 光の筋 (ダイヤ以上)
  if (tier >= 4) {
    s += `<g class="em-rays" opacity="${tier >= 6 ? 0.9 : 0.55}">`;
    const n = tier >= 6 ? 16 : 12;
    for (let i = 0; i < n; i++) s += `<path d="M50 50 L${50 + 48 * Math.cos((i / n) * 6.283 - 0.08)} ${50 + 48 * Math.sin((i / n) * 6.283 - 0.08)} L${50 + 48 * Math.cos((i / n) * 6.283 + 0.08)} ${50 + 48 * Math.sin((i / n) * 6.283 + 0.08)}Z" fill="${hi}"/>`;
    s += `</g>`;
  }
  // 翼 (シルバー以上・ランクが上がるほど大きく)
  if (tier >= 1) {
    const k = [0, 0.75, 0.85, 0.92, 1, 1.05, 1.1][tier];
    const wing = (dir) => {
      const t = (x, y) => `${50 + dir * (x - 50) * k} ${y}`;
      let p = `M${t(36, 34)} C${t(18, 28)} ${t(6, 34)} ${t(2, 46)} C${t(10, 44)} ${t(14, 46)} ${t(16, 50)} C${t(8, 52)} ${t(6, 58)} ${t(6, 64)} C${t(14, 58)} ${t(20, 60)} ${t(24, 62)} C${t(20, 68)} ${t(22, 74)} ${t(26, 78)} C${t(30, 70)} ${t(36, 66)} ${t(40, 64)} Z`;
      return `<path d="${p}" fill="${w}" stroke="${lo}" stroke-width="2" stroke-linejoin="round"/>`;
    };
    s += wing(-1) + wing(1);
  }
  // 冠 (ゴールド以上)
  if (tier >= 2) {
    s += `<path d="M34 22 L38 6 L44 16 L50 2 L56 16 L62 6 L66 22 Z" fill="${g}" stroke="${lo}" stroke-width="2" stroke-linejoin="round"/>`;
    if (tier >= 4) s += `<circle cx="50" cy="8" r="3" fill="#fff"/>`;
    s += `<path d="M38 18 L44 16 L50 6 L56 16 L62 18" fill="none" stroke="#fff" stroke-width="1" opacity=".6"/>`;
  }
  // 本体
  const body = [
    'M50 18 L76 27 L73 58 Q68 78 50 90 Q32 78 27 58 L24 27 Z',                 // 盾
    'M50 18 L76 27 L73 58 Q68 78 50 90 Q32 78 27 58 L24 27 Z',
    'M50 18 L76 27 L73 58 Q68 78 50 90 Q32 78 27 58 L24 27 Z',
    'M50 16 L76 30 L76 62 L50 88 L24 62 L24 30 Z',                             // 六角の宝玉
    'M50 12 L80 46 L50 92 L20 46 Z',                                           // 菱形の金剛石
    'M50 10 C60 24 78 30 76 54 C75 74 62 88 50 92 C38 88 25 74 24 54 C22 30 40 24 50 10 Z', // 鬼火の紋
    'M50 16 C66 16 80 30 80 48 C80 66 66 82 50 82 C34 82 20 66 20 48 C20 30 34 16 50 16 Z', // 宝珠
  ][tier];
  s += `<clipPath id="${id}c"><path d="${body}"/></clipPath>`;
  s += `<path d="${body}" fill="${g}" stroke="${lo}" stroke-width="3.5" stroke-linejoin="round"/>`;
  s += `<path d="${body}" fill="none" stroke="#fff" stroke-width="1" opacity=".55" transform="translate(50 52) scale(.95) translate(-50 -52)"/>`;   // 外ふちの照り
  // 内側の縁と面
  if (tier === 4) s += `<path d="M50 12 L50 92 M20 46 L80 46 M35 29 L50 46 L65 29" stroke="#fff" stroke-width="1.5" fill="none" opacity=".75"/>`;
  else s += `<path d="${body}" fill="none" stroke="${rim}" stroke-width="3" transform="translate(50 52) scale(.8) translate(-50 -52)"/>`;
  // 左上の つや
  s += `<g clip-path="url(#${id}c)"><ellipse cx="38" cy="30" rx="30" ry="20" fill="url(#${id}s)" transform="rotate(-25 38 30)"/></g>`;
  if (tier === 5) s += `<path d="M30 30 L22 14 L38 24 Z M70 30 L78 14 L62 24 Z" fill="${g}" stroke="${lo}" stroke-width="2"/>`;   // 角
  if (tier === 6) {
    s += `<ellipse cx="50" cy="12" rx="22" ry="5" fill="none" stroke="${mid}" stroke-width="3"/>`;   // 光輪
    s += `<path d="M14 84 C10 76 20 70 26 74 C28 66 40 66 42 74 C46 68 58 68 60 76 C64 70 76 70 76 78 C84 76 90 84 84 90 L18 92 C12 92 10 88 14 84 Z" fill="#fff" stroke="${mid}" stroke-width="2"/>`; // 雲
  }
  // きらっ (ゴールド以上)
  if (tier >= 2) s += `<path d="M70 26 L72 31 L77 33 L72 35 L70 40 L68 35 L63 33 L68 31 Z" fill="#fff" opacity=".9"/>`;
  // 真ん中に 段のローマ数字 (I〜V)。仙人は「仙」。段なし (div=0) のときは ランクの漢字
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
  const isNum = tier < 6 && div > 0;
  const mark = tier >= 6 ? '仙' : isNum ? ROMAN[div] : MARK[tier];
  if (isNum) {
    const k = tier === 4 ? 0.85 : 1;
    const fs = [0, 42, 38, 31, 33, 40][div] * k;
    // 数字の幅と高さの真ん中を決めておく（スマホによって字の形がちがっても、バッジからはみ出したり ずれたりしないように）
    const tw = [0, 13, 25, 34, 34, 27][div] * k;
    const ty = tier === 4 ? 47 : 55;
    const t = (y, fill, stroke, sw) => `<text x="50" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="central" textLength="${tw.toFixed(1)}" lengthAdjust="spacingAndGlyphs" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="${fs.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round" paint-order="stroke">${mark}</text>`;
    s += t(ty + 2, '#000', '#000', 6).replace('<text', '<text opacity=".35"');   // 影
    s += t(ty, num, lo, 6);
  } else {
    const ty = tier === 4 ? 58 : tier === 6 ? 58 : 62;
    s += `<text x="50" y="${ty}" text-anchor="middle" font-family="Yuji Syuku, serif" font-size="${tier === 4 ? 24 : 28}" fill="${lo}" stroke="${hi}" stroke-width=".8" paint-order="stroke">${mark}</text>`;
  }
  return s + '</svg>';
}
