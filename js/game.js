// 1試合ぶんの進行・描画 (妖怪がったい合戦)
//   role: 'local'(1台で2人 / ひとりで) | 'cpu' | 'host'(オンラインで物理を計算する側) | 'guest'(結果を受け取って表示する側)
//   同じ妖怪どうしが触れると合体して1つ上の段に進化。合体させた人に点が入る。
//   台から1体でも落としたら、その番の人の負け。落とさずに手数を使い切ったら点の多いほうの勝ち。
import {
  getDef, chainDef, randomSpawnDef, tierValue, TIERS, PLATFORM, FALL_Y, FALL_X, DEFAULT_SPAWN, SPAWN_GAP,
  createEngine, buildBody, addBody, removeBody, stepEngine, anchorBody, findMerges, mergeBodies,
} from './world.js';
import { IMG } from './assets.js';
import { planMove } from './cpu.js';
import { sfx } from './sound.js';

const { Events } = globalThis.Matter;

export const VW = 720;                 // 論理座標の画面幅
export const MOVES_EACH = 15;          // 対戦: ひとり何手か
export const TURN_LIMIT = 20;          // 落とすまでの制限時間 (秒)。過ぎたら その場で落ちる
const REMOTE_GRACE = 1;                // オンラインの相手の番は 通信の遅れぶん少し待つ
const TOP_BONUS = 4096;                // 最上段どうしの合体
const HANG_LIMIT = VW / 2 - 40;
const Q = Math.PI / 4;                 // 回転ボタン1回 = 45°
const DT = 1 / 60;
const DEBUG = /[?&]debug/.test(location.search);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Match {
  constructor(o) {
    this.role = o.role;
    this.solo = !!o.solo;
    this.players = o.players;          // [{ name, kind: 'human'|'cpu'|'remote', color }]
    this.cpuLevel = o.cpuLevel || 'normal';
    this.net = o.net || null;
    this.ui = o.ui;
    this.bg = o.bg;
    this.chain = o.chain;              // 進化の順番 (妖怪 id × 11段)
    this.cur = o.first ?? 0;
    this.authority = o.role !== 'guest';

    this.pieces = [];
    this.nextPieceId = 1;
    this.turn = 0;
    this.totalTurns = this.solo ? Infinity : MOVES_EACH * 2;
    this.scores = [0, 0];
    this.best = 0;                     // 今回できた一番上の段
    this.phase = 'idle';               // idle | aim | wait | fall | over
    this.hang = null;
    this.nextDef = null;
    this.spawnY = DEFAULT_SPAWN;
    this.camY = null;
    this.time = 0;
    this.alive = true;
    this.input = { id: null };
    this.aimDirty = false;
    this.lastAimSent = 0;
    this.snapTimer = 0;
    this.cpuState = null;
    this.combo = 0;
    this.fx = [];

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

  /** 自分の番の残り秒数 (CPU の番・番でないときは null) */
  timeLeft() {
    if (this.phase !== 'aim' || !this.hang || this.players[this.cur].kind === 'cpu') return null;
    return Math.max(0, TURN_LIMIT - (this.time - this.turnStart));
  }

  updateTimer() {
    const left = this.timeLeft();
    if (left == null) return;
    const kind = this.players[this.cur].kind;
    // 残り5秒からカチカチ (自分の番だけ)
    const sec = Math.ceil(left);
    if (kind === 'human' && sec <= 5 && sec !== this.lastTickSec && left > 0) { this.lastTickSec = sec; sfx.tick?.(); }
    if (kind === 'human' && left <= 0) {
      if (this.authority) this.drop(this.hang.x, this.hang.target);
      else if (this.phase === 'aim') this.requestDrop();
    } else if (kind === 'remote' && this.authority && this.time - this.turnStart >= TURN_LIMIT + REMOTE_GRACE) {
      this.drop(this.hang.tx, this.hang.target);
    }
  }

  movesLeft() {
    return this.solo ? null : Math.max(0, Math.ceil((this.totalTurns - this.turn) / 2));
  }

  // ---------- 進行 (authority 側) ----------

  start() {
    if (!this.authority) return;
    this.nextDef = randomSpawnDef(this.chain);
    this.beginTurn();
  }

  beginTurn() {
    if (this.turn >= this.totalTurns) { this.finish(); return; }
    const def = this.nextDef;
    this.nextDef = randomSpawnDef(this.chain);
    const top = this.pileTop();
    this.spawnY = Math.min(DEFAULT_SPAWN, top - def.radius - SPAWN_GAP);
    this.setHang(def);
    this.phase = 'aim';
    this.combo = 0;
    this.send({
      t: 'turn', turn: this.turn, cur: this.cur, key: def.key,
      next: this.nextDef.key, spawnY: this.spawnY, scores: this.scores,
    });
    this.ui.onTurn(this);
    if (this.players[this.cur].kind === 'cpu') this.startCpu();
  }

  setHang(def) {
    this.turnStart = this.time;
    this.lastTickSec = null;
    this.hang = { def, x: 0, tx: 0, y: this.spawnY, angle: 0, target: 0 };
    this.input.id = null;
  }

  pileTop() {
    let top = 0;
    for (const p of this.pieces) if (!p.fallen && p.body.bounds.min.y < top) top = p.body.bounds.min.y;
    return top;
  }

  addPiece(body) {
    const p = { id: this.nextPieceId++, def: body.def, body, x: body.position.x, y: body.position.y, a: body.angle };
    this.pieces.push(p);
    return p;
  }

  drop(x, a = 0) {
    if (this.phase !== 'aim' || !this.hang) return;
    const def = this.hang.def;
    x = clamp(x, -HANG_LIMIT, HANG_LIMIT);
    const body = buildBody(def, x, this.spawnY, a);
    addBody(this.engine, body);
    const p = this.addPiece(body);
    this.hang = null;
    this.cpuState = null;
    this.phase = 'fall';
    this.fallT = 0;
    this.calm = 0;
    this.landed = false;
    this.lastDropped = body;
    sfx.drop();
    this.send({ t: 'add', id: p.id, key: def.key, x, y: this.spawnY, a });
  }

  doMerges() {
    const pairs = findMerges(this.engine);
    for (const [a, b] of pairs) {
      const pa = this.pieces.find((p) => p.body === a);
      const pb = this.pieces.find((p) => p.body === b);
      const nb = mergeBodies(this.engine, this.chain, a, b);
      this.pieces = this.pieces.filter((p) => p !== pa && p !== pb);
      this.combo++;
      const tier = a.def.tier + 1;
      const pts = (tier >= TIERS ? TOP_BONUS : tierValue(tier)) * this.combo;
      const by = this.cur;
      this.scores[by] += pts;
      let np = null;
      if (nb) { np = this.addPiece(nb); np.born = this.time; }
      const x = (a.position.x + b.position.x) / 2, y = (a.position.y + b.position.y) / 2;
      this.best = Math.max(this.best, Math.min(tier, TIERS - 1));
      this.mergeFx(x, y, tier, pts, by);
      this.send({
        t: 'merge', rm: [pa.id, pb.id], x, y, tier, pts, by, combo: this.combo, scores: this.scores,
        n: np && { id: np.id, key: np.def.key, x: np.x, y: np.y, a: np.a },
      });
      this.calm = 0;
    }
    if (pairs.length) this.ui.onScore(this);
  }

  // 台から1体でも落ちたら、その番の人の負け (ひとりでの時はおしまい)
  checkFall() {
    for (const p of this.pieces) {
      if (!p.fallen && (p.y > FALL_Y || Math.abs(p.x) > FALL_X)) {
        p.fallen = p.body.fallen = true;
        this.loser = this.cur;
        this.fallFx(p);
        this.finish();
        return;
      }
    }
  }

  updateSettle() {
    this.fallT += DT;
    let calm = true;
    for (const p of this.pieces) {
      if (p.fallen) continue;
      if (p.body.speed > 0.25 || Math.abs(p.body.angularSpeed) > 0.012) { calm = false; break; }
    }
    this.calm = calm ? this.calm + 1 : 0;
    if ((this.fallT > 0.5 && this.calm >= 24) || this.fallT > 8) {
      for (const p of this.pieces) if (!p.fallen) anchorBody(p.body);
      this.turn++;
      if (!this.solo) this.cur = 1 - this.cur;
      this.beginTurn();
    }
  }

  result() {
    const fell = this.loser != null;
    if (this.solo) return { solo: true, fell, score: this.scores[0], best: this.best };
    if (fell) return { winner: 1 - this.loser, loser: this.loser, fell, scores: this.scores, best: this.best };
    const [a, b] = this.scores;
    return { winner: a === b ? -1 : a > b ? 0 : 1, scores: this.scores, best: this.best };
  }

  finish() {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.hang = null;
    this.cpuState = null;
    const r = this.result();
    this.send({ t: 'over', r });
    setTimeout(() => this.alive && this.ui.onOver(this, r), r.fell ? 1500 : 700);
  }

  // ---------- 演出 ----------

  mergeFx(x, y, tier, pts, by) {
    const def = tier < TIERS ? chainDef(this.chain, tier) : null;
    this.fx.push({ kind: 'ring', x, y, t: 0, r: def ? def.radius : 200, col: tier >= 8 ? '#f4dc95' : '#ffffff' });
    this.fx.push({ kind: 'text', x, y: y - 20, t: 0, text: `+${pts}`, col: this.players[by]?.color || '#f4dc95', size: 34 + Math.min(tier, 10) * 2 });
    if (this.combo >= 2) this.fx.push({ kind: 'text', x, y: y - 70, t: 0, text: `連鎖×${this.combo}`, col: '#f4dc95', size: 30 });
    if (def) this.ui.onEvolve?.(this, def);
    sfx.merge(tier, this.combo);
  }

  fallFx(p) {
    const x = clamp(p.x, -VW / 2 + 90, VW / 2 - 90);
    this.fx.push({ kind: 'text', x, y: -40, t: 0, text: '落ちた！', col: '#ff8a7a', size: 44, life: 1.6 });
    sfx.fall();
  }

  // ---------- CPU ----------

  startCpu() {
    const turnId = this.turn;
    this.cpuState = { t: 0, plan: null, ready: 0 };
    const bodies = this.pieces.filter((p) => !p.fallen).map((p) => p.body);
    planMove(bodies, this.hang.def, this.spawnY, this.cpuLevel, this.chain,
      () => this.alive && this.turn === turnId && this.phase === 'aim')
      .then((mv) => {
        if (!mv || !this.cpuState || this.turn !== turnId) return;
        this.cpuState.plan = { x: clamp(mv.x, -HANG_LIMIT, HANG_LIMIT) };
      });
  }

  updateCpu() {
    const c = this.cpuState;
    if (!c || this.phase !== 'aim' || !this.hang) return;
    c.t += DT;
    if (!c.plan || c.t < 0.7) return;
    const h = this.hang;
    const dx = c.plan.x - h.x;
    if (Math.abs(dx) > 0.5) { h.x += Math.sign(dx) * Math.min(Math.abs(dx), 8); h.tx = h.x; return; }
    if (!c.ready) c.ready = c.t;
    if (c.t - c.ready > 0.35) this.drop(h.x, 0);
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

  // 指をはなしても落ちない (落とすボタンで落とす)
  pointerUp(id) {
    if (id !== this.input.id) return;
    this.input.id = null;
  }

  rotate(dir = 1) {
    if (!this.isMyTurn()) return;
    this.hang.target += dir * Q;
    this.aimDirty = true;
    sfx.rotate();
  }

  pointerCancel(id) {
    if (id === this.input.id) this.input.id = null;
  }

  requestDrop() {
    if (!this.isMyTurn()) return;
    this.input.id = null;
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
      if (m.t === 'aim' && this.isRemoteTurn()) { this.hang.tx = m.x; this.hang.target = m.a || 0; }
      else if (m.t === 'drop' && this.isRemoteTurn()) this.drop(m.x, m.a || 0);
      return;
    }
    const gp = (o) => ({ id: o.id, def: getDef(o.key), x: o.x, y: o.y, a: o.a, tx: o.x, ty: o.y, ta: o.a });
    switch (m.t) {
      case 'turn':
        this.turn = m.turn;
        this.cur = m.cur;
        this.spawnY = m.spawnY;
        this.scores = m.scores;
        this.nextDef = getDef(m.next);
        this.setHang(getDef(m.key));
        this.phase = 'aim';
        this.combo = 0;
        this.ui.onTurn(this);
        break;
      case 'aim':
        if (this.isRemoteTurn()) { this.hang.tx = m.x; this.hang.target = m.a || 0; }
        break;
      case 'add':
        this.pieces.push(gp(m));
        this.hang = null;
        this.phase = 'fall';
        sfx.drop();
        break;
      case 'merge': {
        this.pieces = this.pieces.filter((p) => !m.rm.includes(p.id));
        if (m.n) { const np = gp(m.n); np.born = this.time; this.pieces.push(np); }
        this.scores = m.scores;
        this.combo = m.combo;
        this.best = Math.max(this.best, Math.min(m.tier, TIERS - 1));
        this.mergeFx(m.x, m.y, m.tier, m.pts, m.by);
        this.ui.onScore(this);
        break;
      }
      case 'rm':
        this.pieces = this.pieces.filter((p) => p.id !== m.id);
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
        this.scores = m.r.scores || this.scores;
        if (m.r.fell) {
          const p = this.pieces.find((q) => q.y > FALL_Y - 40 || Math.abs(q.x) > FALL_X - 100);
          this.fallFx(p || { x: 0 });
        }
        setTimeout(() => this.alive && this.ui.onOver(this, m.r), m.r.fell ? 1500 : 700);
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
      if (this.phase !== 'over') this.doMerges();
      for (const p of this.pieces) { p.x = p.body.position.x; p.y = p.body.position.y; p.a = p.body.angle; }
      if (this.phase === 'fall' || this.phase === 'aim') this.checkFall();
      if (this.phase === 'fall') this.updateSettle();
      this.updateCpu();
      this.updateTimer();
      this.sendSnapshots();
    } else {
      this.updateTimer();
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
    for (const f of this.fx) f.t += DT;
    this.fx = this.fx.filter((f) => f.t < (f.life || 1));
  }

  // ---------- 描画 ----------

  render(ctx, VH) {
    const target = Math.min(-VH * 0.62, this.spawnY - 300);
    this.camY = this.camY == null ? target : this.camY + (target - this.camY) * 0.06;

    drawBackground(ctx, this.bg, VH, this.camY);
    ctx.save();
    ctx.translate(VW / 2, -this.camY);
    drawStageBack(ctx);
    for (const p of this.pieces) {
      // 生まれたての進化はぽよんと大きくなる
      const age = p.born != null ? this.time - p.born : 9;
      const s = age < 0.3 ? 0.6 + 0.4 * easeOutBack(age / 0.3) : 1;
      drawPiece(ctx, p.def, p.x, p.y, p.a, null, s);
    }
    const h = this.hang;
    if (h) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 12]);
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(h.x, 0);
      ctx.stroke();
      ctx.restore();
      drawPiece(ctx, h.def, h.x, h.y, h.angle, this.players[this.cur].color);
    }
    if (DEBUG && this.authority) drawDebug(ctx, this.pieces);
    drawStageFront(ctx);
    for (const f of this.fx) drawFx(ctx, f);
    ctx.restore();
  }
}

// ---------- 描画ヘルパー ----------

const easeOutBack = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

export function drawPiece(ctx, def, x, y, a, glow, s = 1) {
  const img = IMG[def.pid];
  if (!img) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  if (s !== 1) ctx.scale(s, s);
  if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 24; }
  ctx.drawImage(img, def.tl.x, def.tl.y, def.dw, def.dh);
  ctx.restore();
}

function drawFx(ctx, f) {
  const life = f.life || 1;
  const k = f.t / life;
  ctx.save();
  if (f.kind === 'ring') {
    ctx.globalAlpha = Math.max(0, 1 - k * 1.6);
    ctx.strokeStyle = f.col;
    ctx.lineWidth = 10 * (1 - k) + 2;
    ctx.shadowColor = f.col;
    ctx.shadowBlur = 20;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r * (0.6 + k * 1.1), 0, Math.PI * 2);
    ctx.stroke();
    // 火の粉
    ctx.fillStyle = f.col;
    for (let i = 0; i < 10; i++) {
      const an = i * 0.628 + f.x * 0.01;
      const d = f.r * (0.5 + k * 1.6);
      ctx.beginPath();
      ctx.arc(f.x + Math.cos(an) * d, f.y + Math.sin(an) * d, 5 * (1 - k), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.globalAlpha = k < 0.75 ? 1 : Math.max(0, (1 - k) * 4);
    ctx.font = `${f.size}px "Yuji Syuku", serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(20,8,30,0.9)';
    const y = f.y - k * 60;
    const sc = k < 0.15 ? 0.6 + k / 0.15 * 0.4 : 1;
    ctx.translate(f.x, y);
    ctx.scale(sc, sc);
    ctx.strokeText(f.text, 0, 0);
    ctx.fillStyle = f.col;
    ctx.fillText(f.text, 0, 0);
  }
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
  const par = Math.max(0, (-VH * 0.62 - camY) * 0.25);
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

// 土台の奥側 (岩・台座)。当たり判定なしの飾り
function drawStageBack(ctx) {
  const W = PLATFORM.w;
  const rock = IMG['deco:isi'];
  if (rock) {
    const rw = W + 90;
    ctx.drawImage(rock, -rw / 2, -14, rw, 230);
  }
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
  ctx.fillStyle = '#b3261e';
  ctx.fillRect(x0, y0 + PLATFORM.h - 12, W, 8);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(x0 + 6, y0 + 3, W - 12, 3);
  ctx.restore();
}

function drawStageFront(ctx) {
  const W = PLATFORM.w;
  deco(ctx, 'hana1', -W / 2 + 60, 104, 50);
  deco(ctx, 'hana2', -60, 112, 46);
  deco(ctx, 'hana1', 80, 108, 42);
  deco(ctx, 'hana2', W / 2 - 60, 102, 50);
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
