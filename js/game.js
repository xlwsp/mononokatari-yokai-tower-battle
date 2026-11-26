// 対戦1試合ぶんの進行・描画
//   role: 'local'(1台で2人) | 'cpu' | 'host'(オンラインで物理を計算する側) | 'guest'(結果を受け取って表示する側)
import {
  DEF, randomDef, PLATFORM, FALL_Y, FALL_X, DEFAULT_SPAWN, SPAWN_GAP,
  createEngine, buildBody, addBody, stepEngine,
} from './world.js';
import { IMG } from './assets.js';
import { planMove } from './cpu.js';
import { sfx } from './sound.js';

const { Events } = globalThis.Matter;

export const VW = 720;                 // 論理座標の画面幅
const Q = Math.PI / 4;
const HANG_LIMIT = VW / 2 - 40;
const DT = 1 / 60;
const DEBUG = /[?&]debug/.test(location.search);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Match {
  constructor(o) {
    this.role = o.role;
    this.players = o.players;          // [{ name, kind: 'human'|'cpu'|'remote', color }]
    this.cpuLevel = o.cpuLevel || 'normal';
    this.net = o.net || null;
    this.ui = o.ui;
    this.bg = o.bg;
    this.cur = o.first ?? 0;
    this.authority = o.role !== 'guest';

    this.pieces = [];
    this.nextPieceId = 1;
    this.turn = 0;
    this.phase = 'idle';               // idle | aim | wait | fall | over
    this.hang = null;
    this.nextDef = null;
    this.spawnY = DEFAULT_SPAWN;
    this.top = 0;
    this.camY = null;
    this.time = 0;
    this.alive = true;
    this.input = { id: null };
    this.aimDirty = false;
    this.lastAimSent = 0;
    this.snapTimer = 0;
    this.cpuState = null;

    if (this.authority) {
      this.engine = createEngine();
      Events.on(this.engine, 'collisionStart', (ev) => {
        if (this.landed || !this.lastDropped) return;
        for (const pr of ev.pairs) {
          if (pr.bodyA.parent === this.lastDropped || pr.bodyB.parent === this.lastDropped) {
            this.landed = true;
            sfx.land();
            break;
          }
        }
      });
    }
    if (this.net) this.unsub = this.net.listen((m) => this.onNet(m));
  }

  destroy() {
    this.alive = false;
    this.unsub?.();
  }

  // ---------- 進行 (authority 側) ----------

  start() {
    if (!this.authority) return;
    this.nextDef = randomDef();
    this.beginTurn();
  }

  beginTurn() {
    const def = this.nextDef;
    this.nextDef = randomDef(Math.random, def.id);
    this.top = this.towerTop();
    this.spawnY = Math.min(DEFAULT_SPAWN, this.top - def.radius - SPAWN_GAP);
    this.setHang(def);
    this.phase = 'aim';
    this.send({
      t: 'turn', turn: this.turn, cur: this.cur, pid: def.id,
      next: this.nextDef.id, spawnY: this.spawnY, top: this.top,
    });
    this.ui.onTurn(this);
    if (this.players[this.cur].kind === 'cpu') this.startCpu();
  }

  setHang(def) {
    this.hang = { def, x: 0, tx: 0, y: this.spawnY, angle: 0, target: 0 };
    this.input.id = null;
  }

  towerTop() {
    let top = 0;
    for (const p of this.pieces) if (p.body.bounds.min.y < top) top = p.body.bounds.min.y;
    return top;
  }

  drop(x, a) {
    if (this.phase !== 'aim' || !this.hang) return;
    const def = this.hang.def;
    x = clamp(x, -HANG_LIMIT, HANG_LIMIT);
    const body = buildBody(def, x, this.spawnY, a);
    addBody(this.engine, body);
    const p = { id: this.nextPieceId++, def, body, x, y: this.spawnY, a };
    this.pieces.push(p);
    this.hang = null;
    this.cpuState = null;
    this.phase = 'fall';
    this.fallT = 0;
    this.calm = 0;
    this.landed = false;
    this.lastDropped = body;
    sfx.drop();
    this.send({ t: 'add', id: p.id, pid: def.id, x, y: this.spawnY, a });
  }

  checkFall() {
    for (const p of this.pieces) {
      if (p.y > FALL_Y || Math.abs(p.x) > FALL_X) {
        this.gameOver(this.cur);
        return;
      }
    }
  }

  updateSettle() {
    this.fallT += DT;
    let calm = true;
    for (const p of this.pieces) {
      if (p.body.speed > 0.25 || Math.abs(p.body.angularSpeed) > 0.012) { calm = false; break; }
    }
    this.calm = calm ? this.calm + 1 : 0;
    if ((this.fallT > 0.5 && this.calm >= 24) || this.fallT > 8) {
      this.turn++;
      this.cur = 1 - this.cur;
      this.beginTurn();
    }
  }

  gameOver(loser) {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.loser = loser;
    this.hang = null;
    this.cpuState = null;
    sfx.fall();
    this.send({ t: 'over', loser });
    setTimeout(() => this.alive && this.ui.onOver(this, loser), 1400);
  }

  // ---------- CPU ----------

  startCpu() {
    const turnId = this.turn;
    this.cpuState = { t: 0, plan: null, lastRot: -1, ready: 0 };
    const bodies = this.pieces.map((p) => p.body);
    planMove(bodies, this.hang.def, this.spawnY, this.cpuLevel,
      () => this.alive && this.turn === turnId && this.phase === 'aim')
      .then((mv) => {
        if (!mv || !this.cpuState || this.turn !== turnId) return;
        // 角度は -180°〜180° に (回す回数が少ない方へ)
        let k = Math.round(mv.angle / Q) % 8;
        if (k > 4) k -= 8;
        if (k < -4) k += 8;
        this.cpuState.plan = { x: clamp(mv.x, -HANG_LIMIT, HANG_LIMIT), angle: k * Q };
      });
  }

  updateCpu() {
    const c = this.cpuState;
    if (!c || this.phase !== 'aim' || !this.hang) return;
    c.t += DT;
    if (!c.plan || c.t < 0.7) return;
    const h = this.hang;
    const da = c.plan.angle - h.target;
    if (Math.abs(da) > 0.01) {
      if (c.t - c.lastRot > 0.25) { h.target += Math.sign(da) * Q; c.lastRot = c.t; sfx.rotate(); }
      return;
    }
    const dx = c.plan.x - h.x;
    if (Math.abs(dx) > 0.5) { h.x += Math.sign(dx) * Math.min(Math.abs(dx), 8); h.tx = h.x; return; }
    if (!c.ready) c.ready = c.t;
    if (c.t - c.ready > 0.4) this.drop(h.x, h.target);
  }

  // ---------- 入力 (手元の人間の番のとき) ----------

  isMyTurn() {
    return this.phase === 'aim' && this.hang && this.players[this.cur].kind === 'human';
  }

  isRemoteTurn() {
    return this.phase === 'aim' && this.hang && this.players[this.cur].kind === 'remote';
  }

  pointerDown(id, wx) {
    if (!this.isMyTurn() || this.input.id !== null) return;
    this.input = { id, startX: wx, startHang: this.hang.x };
  }

  pointerMove(id, wx) {
    if (id !== this.input.id || !this.isMyTurn()) return;
    this.hang.x = this.hang.tx = clamp(this.input.startHang + (wx - this.input.startX), -HANG_LIMIT, HANG_LIMIT);
    this.aimDirty = true;
  }

  pointerUp(id) {
    if (id !== this.input.id) return;
    this.input.id = null;
    if (this.isMyTurn()) this.requestDrop();
  }

  pointerCancel(id) {
    if (id === this.input.id) this.input.id = null;
  }

  rotate(dir = 1) {
    if (!this.isMyTurn()) return;
    this.hang.target += dir * Q;
    this.aimDirty = true;
    sfx.rotate();
  }

  requestDrop() {
    const { x, target } = this.hang;
    if (this.authority) {
      this.drop(x, target);
    } else {
      this.send({ t: 'drop', x, a: target });
      this.phase = 'wait';
    }
  }

  // ---------- 通信 ----------

  send(m) {
    if (this.net && this.role !== 'local' && this.role !== 'cpu') this.net.send(m);
  }

  onNet(m) {
    if (!this.alive) return;
    if (this.authority) {
      if (m.t === 'aim' && this.isRemoteTurn()) { this.hang.tx = m.x; this.hang.target = m.a; }
      else if (m.t === 'drop' && this.isRemoteTurn()) this.drop(m.x, m.a);
      return;
    }
    switch (m.t) {
      case 'turn':
        this.turn = m.turn;
        this.cur = m.cur;
        this.spawnY = m.spawnY;
        this.top = m.top;
        this.nextDef = DEF[m.next];
        this.setHang(DEF[m.pid]);
        this.phase = 'aim';
        this.ui.onTurn(this);
        break;
      case 'aim':
        if (this.isRemoteTurn()) { this.hang.tx = m.x; this.hang.target = m.a; }
        break;
      case 'add':
        this.pieces.push({ id: m.id, def: DEF[m.pid], x: m.x, y: m.y, a: m.a, tx: m.x, ty: m.y, ta: m.a });
        this.hang = null;
        this.phase = 'fall';
        sfx.drop();
        break;
      case 'snap':
        for (const [id, x, y, a] of m.b) {
          const p = this.pieces.find((q) => q.id === id);
          if (p) { p.tx = x; p.ty = y; p.ta = a; }
        }
        break;
      case 'over':
        this.phase = 'over';
        this.hang = null;
        sfx.fall();
        setTimeout(() => this.alive && this.ui.onOver(this, m.loser), 1400);
        break;
    }
  }

  sendSnapshots() {
    if (!this.net || this.role !== 'host') return;
    this.snapTimer++;
    const moving = this.phase === 'fall' || this.phase === 'over'
      || this.pieces.some((p) => p.body.speed > 0.05);
    if ((moving && this.snapTimer >= 3) || this.snapTimer >= 30) {
      this.snapTimer = 0;
      const r = (v, k) => Math.round(v * k) / k;
      this.send({ t: 'snap', b: this.pieces.map((p) => [p.id, r(p.x, 10), r(p.y, 10), r(p.a, 1000)]) });
    }
  }

  // ---------- 毎フレーム (60Hz固定) ----------

  tick() {
    this.time += DT;
    if (this.authority) {
      stepEngine(this.engine);
      for (const p of this.pieces) { p.x = p.body.position.x; p.y = p.body.position.y; p.a = p.body.angle; }
      if (this.phase === 'fall' || this.phase === 'aim') this.checkFall();
      if (this.phase === 'fall') this.updateSettle();
      this.updateCpu();
      this.sendSnapshots();
    } else {
      for (const p of this.pieces) {
        p.x += (p.tx - p.x) * 0.35;
        p.y += (p.ty - p.y) * 0.35;
        p.a += (p.ta - p.a) * 0.35;
      }
    }
    const h = this.hang;
    if (h) {
      h.angle += (h.target - h.angle) * 0.3;
      if (this.players[this.cur].kind === 'remote') h.x += (h.tx - h.x) * 0.35;
    }
    if (this.isMyTurn() && this.aimDirty && this.time - this.lastAimSent > 0.066) {
      this.send({ t: 'aim', x: Math.round(h.x * 10) / 10, a: h.target });
      this.lastAimSent = this.time;
      this.aimDirty = false;
    }
  }

  heightMeters() {
    return Math.max(0, -this.top) / 100;
  }

  // ---------- 描画 ----------

  render(ctx, VH) {
    const target = Math.min(-VH * 0.64, this.spawnY - 330);
    this.camY = this.camY == null ? target : this.camY + (target - this.camY) * 0.06;

    drawBackground(ctx, this.bg, VH, this.camY);
    ctx.save();
    ctx.translate(VW / 2, -this.camY);
    drawStageBack(ctx);
    for (const p of this.pieces) drawPiece(ctx, p.def, p.x, p.y, p.a);
    const h = this.hang;
    if (h) {
      // 落下ガイド
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 12]);
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(h.x, 0);
      ctx.stroke();
      ctx.restore();
      const col = this.players[this.cur].color;
      drawPiece(ctx, h.def, h.x, h.y, h.angle, col);
    }
    if (DEBUG && this.authority) drawDebug(ctx, this.pieces);
    drawStageFront(ctx);
    ctx.restore();
  }
}

// ---------- 描画ヘルパー ----------

export function drawPiece(ctx, def, x, y, a, glow) {
  const img = IMG[def.id];
  if (!img) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 24; }
  ctx.drawImage(img, def.tl.x, def.tl.y, def.dw, def.dh);
  ctx.restore();
}

function drawDebug(ctx, pieces) {
  ctx.save();
  ctx.strokeStyle = '#0f0';
  ctx.lineWidth = 2;
  for (const p of pieces) {
    for (const part of p.body.parts.length > 1 ? p.body.parts.slice(1) : p.body.parts) {
      ctx.beginPath();
      part.vertices.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
      ctx.closePath();
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawBackground(ctx, bgId, VH, camY) {
  const img = IMG['bg:' + bgId];
  if (!img) { ctx.fillStyle = '#223'; ctx.fillRect(0, 0, VW, VH); return; }
  const sky = img.sky;
  const bgH = VH * 0.82;
  const bgW = bgH * img.width / img.height;
  const par = Math.max(0, (-VH * 0.64 - camY) * 0.25);   // 塔が高くなると背景がゆっくり下がる
  const y0 = VH * 0.98 - bgH + par;
  const g = ctx.createLinearGradient(0, 0, 0, Math.max(1, y0));
  g.addColorStop(0, sky.high);
  g.addColorStop(0.6, sky.top);
  g.addColorStop(1, sky.top);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, VW, y0 + 2);
  ctx.drawImage(img, (VW - bgW) / 2, y0, bgW, bgH);
  if (y0 + bgH < VH) {
    ctx.fillStyle = sky.bottom;
    ctx.fillRect(0, y0 + bgH - 1, VW, VH - y0 - bgH + 1);
  }
}

function deco(ctx, id, cx, bottom, w) {
  const img = IMG['deco:' + id];
  if (!img) return;
  const h = w * img.height / img.width;
  ctx.drawImage(img, cx - w / 2, bottom - h, w, h);
}

// 土台の奥側 (木・岩・台座)。当たり判定なしの飾り
function drawStageBack(ctx) {
  const W = PLATFORM.w;
  deco(ctx, 'ki1', -W / 2 - 30, 120, 190);
  deco(ctx, 'ki3', W / 2 + 30, 120, 180);
  // 浮島 (岩)
  const rock = IMG['deco:isi'];
  if (rock) {
    const rw = W + 110;
    ctx.drawImage(rock, -rw / 2, -14, rw, 230);
  }
  // 台座
  const x0 = -W / 2, y0 = 0;
  ctx.save();
  ctx.fillStyle = '#5a2d1c';
  roundRect(ctx, x0 - 6, y0 + 6, W + 12, PLATFORM.h + 6, 10);
  ctx.fill();
  const wood = ctx.createLinearGradient(0, y0, 0, y0 + PLATFORM.h);
  wood.addColorStop(0, '#c98b4e');
  wood.addColorStop(1, '#8a5530');
  ctx.fillStyle = wood;
  roundRect(ctx, x0, y0, W, PLATFORM.h, 8);
  ctx.fill();
  ctx.fillStyle = '#b3261e';                        // 朱塗りの帯
  ctx.fillRect(x0, y0 + PLATFORM.h - 12, W, 8);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(x0 + 6, y0 + 3, W - 12, 3);
  ctx.restore();
}

// 土台の手前側 (草・花)
function drawStageFront(ctx) {
  const W = PLATFORM.w;
  deco(ctx, 'kusa', -W / 2 + 10, 92, 120);
  deco(ctx, 'kusa', W / 2 - 10, 92, 110);
  deco(ctx, 'hana1', -W / 2 + 70, 100, 62);
  deco(ctx, 'hana2', -40, 112, 56);
  deco(ctx, 'hana1', 70, 106, 48);
  deco(ctx, 'hana2', W / 2 - 80, 98, 60);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
