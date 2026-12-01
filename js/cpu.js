// CPU の思考: 候補の落とす位置を裏で物理シミュレーション (合体込み) して、点が取れて落ちにくい手を選ぶ
import {
  createEngine, buildBody, addBody, stepEngine, anchorBody, findMerges, mergeBodies,
  tierValue, TIERS, FALL_X, FALL_Y, PLATFORM,
} from './world.js';

const Body = globalThis.Matter.Body;

export const LEVELS = {
  easy:   { candidates: 7,  steps: 140, noiseX: 40, pickTop: 0.6, budget: 900 },
  normal: { candidates: 13, steps: 180, noiseX: 10, pickTop: 0.2, budget: 1500 },
  hard:   { candidates: 21, steps: 200, noiseX: 0,  pickTop: 0,   budget: 2400 },
};

export async function planMove(bodies, def, spawnY, level, chain, isAlive = () => true, rng = Math.random) {
  const L = typeof level === 'object' ? level : (LEVELS[level] || LEVELS.normal);
  // うっかり: 考えずにそのへんへ落とす
  if (L.blunder && rng() < L.blunder) return { x: (rng() * 2 - 1) * (PLATFORM.w / 2 - 10), score: 0 };
  const snap = bodies.map(b => ({
    def: b.def, x: b.position.x, y: b.position.y, a: b.angle,
    vx: b.velocity.x, vy: b.velocity.y, av: b.angularVelocity,
    pin: b.anchored && !b.released ? b.pinX : null,
  }));

  const lim = PLATFORM.w / 2 - 20;
  const cands = [];
  const n = L.candidates;
  for (let i = 0; i < n; i++) cands.push({ x: -lim + (2 * lim) * (i / (n - 1)) });
  // 同じ妖怪の真上も必ず検討する
  for (const s of snap) if (s.def.key === def.key) cands.push({ x: s.x }, { x: s.x - def.radius * 0.6 }, { x: s.x + def.radius * 0.6 });

  const t0 = performance.now();
  let sliceStart = t0;
  for (const c of cands) {
    if (!isAlive()) return null;
    if (performance.now() - t0 > L.budget) { c.score = -Infinity; continue; }
    c.score = evaluate(snap, def, c.x, spawnY, L.steps, chain);
    // 上位の bot は 少しずれた場合も確かめて、ギリギリの手を避ける
    if (L.careful > 0.3 && c.score > -50000) c.score = Math.min(c.score, evaluate(snap, def, c.x + 6, spawnY, L.steps, chain));
    if (performance.now() - sliceStart > 8) {
      await new Promise(r => setTimeout(r, 0));
      sliceStart = performance.now();
    }
  }
  const done = cands.filter((c) => c.score > -Infinity).sort((a, b) => b.score - a.score);
  if (!done.length) done.push({ x: 0 });
  let pick = done[0];
  if (L.pickTop > 0) {
    const m = Math.max(1, Math.floor(done.length * L.pickTop));
    pick = done[Math.floor(rng() * m)];
  }
  return { x: pick.x + (rng() * 2 - 1) * L.noiseX, score: pick.score };
}

function evaluate(snap, def, x, y, steps, chain) {
  const engine = createEngine(true);
  for (const s of snap) {
    const b = buildBody(s.def, s.x, s.y, s.a);
    Body.setVelocity(b, { x: s.vx, y: s.vy });
    Body.setAngularVelocity(b, s.av);
    if (s.pin != null) anchorBody(b, s.pin);
    addBody(engine, b);
  }
  addBody(engine, buildBody(def, x, y, 0));
  let gained = 0, combo = 0;
  for (let i = 0; i < steps; i++) {
    stepEngine(engine);
    for (const [a, b] of findMerges(engine)) {
      combo++;
      const t = a.def.tier + 1;
      gained += (t >= TIERS ? 4096 : tierValue(t)) * combo;
      mergeBodies(engine, chain, a, b);
    }
  }
  const bodies = engine.world.bodies.filter(b => b.def);
  let lost = 0, risk = 0, top = 0;
  for (const b of bodies) {
    if (b.position.y > FALL_Y * 0.4 || Math.abs(b.position.x) > FALL_X) lost += b.def.value;
    else {
      risk += Math.max(0, Math.abs(b.position.x) + b.def.radius * 0.5 - PLATFORM.w / 2) * b.def.value * 0.02;
      top = Math.min(top, b.bounds.min.y);
    }
  }
  // 同じ妖怪がとなりにいる = 次の合体のたね
  let seeds = 0;
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    const a = bodies[i], b = bodies[j];
    if (a.def.key !== b.def.key) continue;
    const d = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);
    if (d < (a.def.radius + b.def.radius) * 1.6) seeds += a.def.value * 0.3;
  }
  if (lost) return -100000 + gained;        // 落としたら負け
  return gained * 3 - risk * 3 + seeds + top * 0.02;
}
