// CPU の思考: 候補の (x, 角度) を裏で物理シミュレーションして一番安定する手を選ぶ
import { createEngine, buildBody, addBody, stepEngine, anchorBody, FALL_X, PLATFORM } from './world.js';

const Body = globalThis.Matter.Body;
const Q = Math.PI / 4;

export const LEVELS = {
  easy:   { candidates: 6,  steps: 150,  noiseX: 34, pickTop: 0.6, misRotate: 0.25, budget: 900 },
  normal: { candidates: 12, steps: 200, noiseX: 8,  pickTop: 0.15, misRotate: 0, budget: 1500 },
  hard:   { candidates: 20, steps: 220, noiseX: 0,  pickTop: 0,   misRotate: 0, robust: 6, budget: 2400 },
};

/**
 * @param bodies 現在の塔のボディ配列
 * @param def    落とすピース
 * @param spawnY 落とす高さ
 * @param level  'easy'|'normal'|'hard'
 * @param isAlive () => bool  中断判定
 * @returns Promise<{x, angle}>
 */
export async function planMove(bodies, def, spawnY, level, isAlive = () => true, rng = Math.random) {
  const L = LEVELS[level] || LEVELS.normal;
  const snap = bodies.map(b => ({
    def: b.def, x: b.position.x, y: b.position.y, a: b.angle,
    vx: b.velocity.x, vy: b.velocity.y, av: b.angularVelocity,
    pin: b.anchored && !b.released ? b.pinX : null,
  }));
  const top = snap.length ? Math.min(...bodies.map(b => b.bounds.min.y)) : 0;

  // 候補 x の範囲: 塔の上の方にあるピースの範囲 + 土台
  let lo = -PLATFORM.w / 2 + 30, hi = PLATFORM.w / 2 - 30;
  const upper = bodies.filter(b => b.bounds.min.y < top + 140);
  if (upper.length) {
    lo = Math.min(...upper.map(b => b.bounds.min.x)) + 10;
    hi = Math.max(...upper.map(b => b.bounds.max.x)) - 10;
    if (hi - lo < 40) { const c = (lo + hi) / 2; lo = c - 20; hi = c + 20; }
  }

  const cands = [];
  const n = L.candidates;
  for (let i = 0; i < n; i++) {
    const x = lo + (hi - lo) * (n === 1 ? 0.5 : ((i * 0.618034) % 1));
    const k = i < n / 3 ? 0 : Math.floor(rng() * 8); // 1/3 は回さない候補
    cands.push({ x, angle: k * Q });
  }
  cands.unshift({ x: (lo + hi) / 2, angle: 0 });  // 真ん中・回さない案は必ず検討する

  const t0 = performance.now();
  let sliceStart = t0;
  for (const c of cands) {
    if (!isAlive()) return null;
    if (performance.now() - t0 > L.budget) { c.score = -Infinity; continue; }   // 考えすぎない
    // 物理は少しのずれで結果が変わるので、左右に少しずらした場合の悪い方で評価
    c.score = evaluate(snap, def, c.x, spawnY, c.angle, L.steps, top);
    if (L.robust && c.score > -40000) {
      c.score = Math.min(c.score, evaluate(snap, def, c.x + L.robust, spawnY, c.angle, L.steps, top),
        evaluate(snap, def, c.x - L.robust, spawnY, c.angle, L.steps, top));
    }
    if (performance.now() - sliceStart > 8) {
      await new Promise(r => setTimeout(r, 0));
      sliceStart = performance.now();
    }
  }
  const done = cands.filter((c) => c.score > -Infinity).sort((a, b) => b.score - a.score);
  if (!done.length) done.push(cands[cands.length - 1]);
  let pick = done[0];
  if (L.pickTop > 0) {
    const m = Math.max(1, Math.floor(done.length * L.pickTop));
    pick = done[Math.floor(rng() * m)];
  }
  let angle = pick.angle;
  if (rng() < L.misRotate) angle += (rng() < 0.5 ? -1 : 1) * Q;
  const x = pick.x + (rng() * 2 - 1) * L.noiseX;
  return { x, angle, score: pick.score };
}

function evaluate(snap, def, x, y, angle, steps, oldTop) {
  const engine = createEngine(false);
  const olds = snap.map(s => {
    const b = buildBody(s.def, s.x, s.y, s.a);
    Body.setVelocity(b, { x: s.vx, y: s.vy });
    Body.setAngularVelocity(b, s.av);
    if (s.pin != null) anchorBody(b, s.pin);
    addBody(engine, b);
    return b;
  });
  const nb = buildBody(def, x, y, angle);
  addBody(engine, nb);
  for (let i = 0; i < steps; i++) {
    stepEngine(engine);
    if (i % 10 === 9 && fell([...olds, nb])) return -100000 + i;
  }
  if (fell([...olds, nb])) return -50000;
  let disp = 0;
  olds.forEach((b, i) => {
    const s = snap[i];
    disp += Math.hypot(b.position.x - s.x, b.position.y - s.y) + Math.abs(b.angle - s.a) * 60;
  });
  const motion = nb.speed + Math.abs(nb.angularVelocity) * 80
    + olds.reduce((a, b) => a + b.speed + Math.abs(b.angularVelocity) * 80, 0);
  const all = [...olds, nb];
  const newTop = Math.min(...all.map(b => b.bounds.min.y));
  const heightGain = Math.max(0, oldTop - newTop);
  // 塔全体の重心のずれ
  let mx = 0, m = 0;
  for (const b of all) { mx += b.position.x * b.mass; m += b.mass; }
  const comX = Math.abs(mx / m);
  return -disp * 1.5 - motion * 40 - heightGain * 0.4 - comX * 0.25 - Math.abs(nb.position.x) * 0.05 - Math.max(0, Math.abs(nb.position.x) - 150) * 1.5;
}

// 土台の上面より重心が下 = 土台から落ちかけている
function fell(bodies) {
  return bodies.some(b => b.position.y > 30 || Math.abs(b.position.x) > FALL_X);
}
