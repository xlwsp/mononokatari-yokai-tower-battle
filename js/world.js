// 物理ワールド・妖怪(ピース)定義・合体(進化)の仕組み
import { PIECES } from './pieces-data.js';

const M = globalThis.Matter;
const { Engine, Bodies, Body, Composite, Common, Vertices } = M;
Common.setDecomp(globalThis.decomp);

export const PLATFORM = { w: 540, h: 40 };      // 上面が y=0
export const FALL_Y = 150;                      // 重心がここより下 = 土台から落ちた
export const FALL_X = 760;
export const DEFAULT_SPAWN = -300;              // 吊り下げ位置(重心)の一番低い高さ
export const SPAWN_GAP = 70;                    // 山のてっぺんとの隙間
export const STEP_MS = 1000 / 60;
// 置き終わった妖怪は横方向に固定 (上に乗った妖怪に押されて横滑りしない)。
// 傾き始めたり大きく押されたりしたら固定を外して自然に動く
export const PIN = { w: 0.03, d: 16 };
export const BODY_OPTS = { friction: 0.9, frictionStatic: 2, restitution: 0.05, frictionAir: 0.015, slop: 0.03 };
const DENSITY = 0.0018;

// ---------- 進化の段 ----------
// 11段。段ごとに大きさ(最大辺)と点数が決まっていて、どの妖怪がどの段に来るかは試合ごとに変わる
export const TIER_SIZE = [78, 98, 120, 144, 170, 198, 228, 260, 294, 330, 368];
export const TIERS = TIER_SIZE.length;
export const SPAWN_TIERS = 7;                   // 落とせるのは下から7段まで (上の段ほど出にくい)
export const tierValue = (t) => 2 ** (t + 1);   // 2, 4, 8, … 2048

const BASE = {};
const DEF = {};

export function prepareDefs() {
  if (Object.keys(BASE).length) return;
  for (const p of PIECES) BASE[p.id] = p;
}

/** "id@段" → 定義 (形状は初回だけ計算してキャッシュ) */
export function getDef(key) {
  if (DEF[key]) return DEF[key];
  const [pid, ts] = key.split('@');
  const tier = +ts;
  const p = BASE[pid];
  const s = TIER_SIZE[tier] / Math.max(p.w, p.h);
  const [cx, cy] = areaCentroid(p.poly);
  const verts = p.poly.map(([x, y]) => ({ x: (x - cx) * s, y: (y - cy) * s }));
  const tmpl = Bodies.fromVertices(0, 0, [verts], {}, false, 0.01, 1, 0.01);
  const minX = Math.min(...verts.map(v => v.x));
  const minY = Math.min(...verts.map(v => v.y));
  const shift = { x: tmpl.bounds.min.x - minX, y: tmpl.bounds.min.y - minY };
  const src = tmpl.parts.length > 1 ? tmpl.parts.slice(1) : [tmpl];
  const parts = src.map(pt => pt.vertices.map(v => ({ x: v.x - tmpl.position.x, y: v.y - tmpl.position.y })));
  let radius = 0;
  for (const ps of parts) for (const v of ps) radius = Math.max(radius, Math.hypot(v.x, v.y));
  return (DEF[key] = {
    key, pid, tier, name: p.name, img: p.img, value: tierValue(tier), density: DENSITY,
    parts, radius,
    tl: { x: shift.x - cx * s, y: shift.y - cy * s },
    dw: p.w * s, dh: p.h * s,
  });
}

function areaCentroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    const c = x0 * y1 - x1 * y0;
    a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
  }
  a *= 0.5;
  return [cx / (6 * a), cy / (6 * a)];
}

const shuffle = (a, rng) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a, rng) => a[Math.floor(rng() * a.length)];

/**
 * この試合の進化の順番を作る (妖怪 id の配列、11段)
 *   雑魚 → 仲間A → 進化A → 仲間B → 進化B → 仲間C → 進化C → 仲間D → 進化D → 強敵 → ボス
 */
export function makeChain(rng = Math.random) {
  const ids = PIECES.map(p => p.id);
  const allies = PIECES.filter(p => p.cls === 'ally').map(p => p.id);
  const fams = shuffle(allies.map(a => [a, ids[ids.indexOf(a) + 1]]), rng).slice(0, 4);  // 仲間の次の行が進化形
  const zako = pick(PIECES.filter(p => p.cls === 'zako').map(p => p.id), rng);
  const strong = pick(PIECES.filter(p => p.cls === 'kyou' || p.cls === 'mid').map(p => p.id), rng);
  const boss = pick(PIECES.filter(p => p.cls === 'boss' || p.cls === 'bigboss').map(p => p.id), rng);
  return [zako, ...fams.flat(), strong, boss];
}

export const chainDef = (chain, tier) => getDef(chain[tier] + '@' + tier);

/** 次に落とす妖怪: 小さい段ほど出やすい */
export function randomSpawnDef(chain, rng = Math.random) {
  const w = [4, 3.2, 2.5, 1.8, 1.1, 0.6, 0.3];
  let r = rng() * w.reduce((a, b) => a + b, 0);
  for (let t = 0; t < SPAWN_TIERS; t++) { r -= w[t]; if (r <= 0) return chainDef(chain, t); }
  return chainDef(chain, 0);
}

export function createEngine(lite = false) {
  const engine = Engine.create({
    positionIterations: lite ? 6 : 10,
    velocityIterations: lite ? 4 : 8,
    enableSleeping: false,
  });
  engine.gravity.y = 1;
  const ground = Bodies.rectangle(0, PLATFORM.h / 2, PLATFORM.w, PLATFORM.h, {
    isStatic: true, friction: 1, frictionStatic: 1.5, label: 'platform',
  });
  Composite.add(engine.world, ground);
  return engine;
}

/** キャッシュ済みのパーツからボディを生成 (重心が x,y に来る) */
export function buildBody(def, x, y, angle = 0) {
  const parts = def.parts.map(vs => {
    const v = vs.map(p => ({ x: p.x + x, y: p.y + y }));
    return Body.create({ ...BODY_OPTS, position: Vertices.centre(v), vertices: v });
  });
  const body = Body.create({ ...BODY_OPTS });
  Body.setParts(body, parts);
  Body.setDensity(body, def.density);
  // Matter.js は複合ボディの慣性モーメントに平行軸の項を入れないため回転しやすすぎる。正しく計算し直す
  const com = body.position;
  let inertia = 0;
  for (const p of parts) {
    const m = def.density * p.area;
    const r = p.mass > 0 ? m / p.mass : 1;
    const dx = p.position.x - com.x, dy = p.position.y - com.y;
    inertia += p.inertia * r + 4 * m * (dx * dx + dy * dy);
  }
  Body.setInertia(body, inertia);
  Body.setPosition(body, { x, y });
  if (angle) Body.setAngle(body, angle);
  body.def = def;
  return body;
}

export function addBody(engine, body) { Composite.add(engine.world, body); }
export function removeBody(engine, body) { Composite.remove(engine.world, body); }

export function stepEngine(engine) {
  Engine.update(engine, STEP_MS);
  for (const b of engine.world.bodies) {
    if (!b.anchored || b.released) continue;
    const dx = b.position.x - b.pinX;
    if (Math.abs(b.angularVelocity) > PIN.w || Math.abs(dx) > PIN.d) { b.released = true; continue; }
    Body.setPosition(b, { x: b.pinX, y: b.position.y });
    Body.setVelocity(b, { x: 0, y: b.velocity.y });
  }
}

/** ターンが落ち着いたときに呼ぶ: 今ある位置で横方向に固定する */
export function anchorBody(b, pinX = b.position.x) {
  b.anchored = true;
  b.released = false;
  b.pinX = pinX;
}

/** 触れ合っている「同じ段・同じ妖怪」の組を探す (1体は1組まで) */
export function findMerges(engine) {
  const out = [];
  const used = new Set();
  for (const pr of engine.pairs.list) {
    if (!pr.isActive) continue;
    const a = pr.bodyA.parent, b = pr.bodyB.parent;
    if (a === b || !a.def || !b.def || a.def.key !== b.def.key) continue;
    if (a.fallen || b.fallen || used.has(a) || used.has(b)) continue;
    used.add(a); used.add(b);
    out.push([a, b]);
  }
  return out;
}

/**
 * 2体を消して1つ上の段を真ん中に生む。最上段どうしは消えるだけ (null を返す)
 */
export function mergeBodies(engine, chain, a, b) {
  removeBody(engine, a);
  removeBody(engine, b);
  const t = a.def.tier + 1;
  if (t >= TIERS) return null;
  const def = chainDef(chain, t);
  const x = (a.position.x + b.position.x) / 2;
  const y = Math.min((a.position.y + b.position.y) / 2, -def.radius * 0.6);
  const nb = buildBody(def, x, y, 0);
  Body.setVelocity(nb, { x: (a.velocity.x + b.velocity.x) / 2, y: Math.min(0, (a.velocity.y + b.velocity.y) / 2) - 1.5 });
  addBody(engine, nb);
  return nb;
}
