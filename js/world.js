// 物理ワールドとキャラ(ピース)定義
import { PIECES } from './pieces-data.js';

const M = globalThis.Matter;
const { Engine, Bodies, Body, Composite, Common, Vertices } = M;
Common.setDecomp(globalThis.decomp);

export const PLATFORM = { w: 580, h: 40 };      // 上面が y=0
export const FALL_Y = 150;                      // 重心がここより下 = 土台から落ちた
export const FALL_X = 760;
export const DEFAULT_SPAWN = -300;              // 吊り下げ位置(重心)の一番低い高さ
export const SPAWN_GAP = 60;                    // 塔のてっぺんとの隙間
export const STEP_MS = 1000 / 60;
export const PHYS = { angularDamping: 1 };      // 毎ステップ回転速度に掛ける係数(1で減衰なし)
// 置き終わったキャラは横方向に固定 (上に乗ったキャラに押されて横滑りしない)。
// 傾き始めたり (回転速度 > w)、大きく押されたり (ずれ > d) したら固定を外して自然に崩れる
export const PIN = { w: 0.03, d: 16 };

export const BODY_OPTS = { friction: 1, frictionStatic: 3, restitution: 0, frictionAir: 0.015, slop: 0.03 };

export const DEF = {};
export const DEF_LIST = [];

/** ポリゴンを分解してパーツ形状・描画オフセットをキャッシュする */
export function prepareDefs() {
  if (DEF_LIST.length) return;
  for (const p of PIECES) {
    const s = p.size / Math.max(p.w, p.h);
    const [cx, cy] = areaCentroid(p.poly);
    const verts = p.poly.map(([x, y]) => ({ x: (x - cx) * s, y: (y - cy) * s }));
    const tmpl = Bodies.fromVertices(0, 0, [verts], {}, false, 0.01, 1, 0.01);
    // 作成時に重心へ平行移動された量 (ポリゴン座標系 → ボディ座標系)
    const minX = Math.min(...verts.map(v => v.x));
    const minY = Math.min(...verts.map(v => v.y));
    const shift = { x: tmpl.bounds.min.x - minX, y: tmpl.bounds.min.y - minY };
    const src = tmpl.parts.length > 1 ? tmpl.parts.slice(1) : [tmpl];
    const parts = src.map(pt => pt.vertices.map(v => ({ x: v.x - tmpl.position.x, y: v.y - tmpl.position.y })));
    let radius = 0;
    for (const ps of parts) for (const v of ps) radius = Math.max(radius, Math.hypot(v.x, v.y));
    const def = {
      ...p,
      scale: s,
      parts,
      radius,
      tl: { x: shift.x - cx * s, y: shift.y - cy * s },
      dw: p.w * s,
      dh: p.h * s,
    };
    DEF[p.id] = def;
    DEF_LIST.push(def);
  }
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

/** 重み付きランダムでピースを選ぶ。rng は 0..1 を返す関数 */
export function randomDef(rng = Math.random, avoidId = null) {
  let total = 0;
  for (const d of DEF_LIST) if (d.id !== avoidId) total += d.weight;
  let r = rng() * total;
  for (const d of DEF_LIST) {
    if (d.id === avoidId) continue;
    r -= d.weight;
    if (r <= 0) return d;
  }
  return DEF_LIST[0];
}

export function createEngine(lite = false) {
  const engine = Engine.create({
    positionIterations: lite ? 6 : 12,
    velocityIterations: lite ? 4 : 10,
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
    inertia += p.inertia * r + 4 * m * (dx * dx + dy * dy); // Matter の慣性スケール(4)に合わせる
  }
  Body.setInertia(body, inertia);
  Body.setPosition(body, { x, y });
  if (angle) Body.setAngle(body, angle);
  body.def = def;
  return body;
}

export function addBody(engine, body) { Composite.add(engine.world, body); }
export function stepEngine(engine) {
  const k = PHYS.angularDamping;
  if (k < 1) {
    for (const b of engine.world.bodies) {
      if (!b.isStatic && b.angularVelocity !== 0) Body.setAngularVelocity(b, b.angularVelocity * k);
    }
  }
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
