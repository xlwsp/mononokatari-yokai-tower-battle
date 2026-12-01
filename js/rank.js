// ランク (レート) — この端末の localStorage に保存
//   ブロンズ1〜5 → シルバー → ゴールド → プラチナ → ダイヤ → マスター (各1〜5) → 仙人
//   勝ち +20p / 負け -20p、100p で次の段へ昇格 (0p を割ると降格。ブロンズ1 の 0p が底)
export const TIER_NAMES = ['ブロンズ', 'シルバー', 'ゴールド', 'プラチナ', 'ダイヤ', 'マスター'];
export const TIER_COLORS = ['#c47a45', '#c9d1db', '#f0c44c', '#7fe0d0', '#8fc8ff', '#c48bff', '#ffefb0'];
export const DELTA = 20;
const PER = 100;
const DIVS = 5;
const SENNIN_AT = TIER_NAMES.length * DIVS * PER;   // 3000

const KEY = 'rankPoints';
const PENDING = 'rankPending';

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

/** ブロンズ・シルバーは相手がいなければ bot と対戦 */
export const botEligible = (rp) => rp < 2 * DIVS * PER;

/**
 * ランク戦の開始時に呼ぶ: 途中で抜けたら負け扱いになるよう、先に -20 しておく
 * (前の試合が終わらずに残っていたら、それは負けとして確定)
 */
export function beginRanked() {
  localStorage.removeItem(PENDING);
  const before = getRP();
  setRP(before - DELTA);
  localStorage.setItem(PENDING, String(before));
}

/** 結果確定。outcome: 'win' | 'lose' | 'draw'。{ before, after, delta } を返す */
export function finishRanked(outcome) {
  const p = localStorage.getItem(PENDING);
  if (p == null) return null;
  localStorage.removeItem(PENDING);
  const before = +p;
  const after = Math.max(0, before + (outcome === 'win' ? DELTA : outcome === 'lose' ? -DELTA : 0));
  setRP(after);
  return { before, after, delta: after - before };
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

const BOT_NAMES = ['たぬ吉', 'こんこん丸', 'ゆきんこ', 'あずき洗い', 'ろくろ', 'ぬらりん', 'からす天', 'ひとだま', 'かさお', 'のっぺ', 'すねこ', 'ざしき'];

/** 自分のランク付近の bot を作る */
export function makeBot(rp) {
  const r = Math.max(0, rp + (Math.floor(Math.random() * 5) - 2) * 40);
  return {
    name: BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)],
    rp: r,
    level: rp < DIVS * PER ? 'easy' : 'normal',
  };
}
