// オンライン対戦 (PeerJS / WebRTC P2P)
//  - 部屋コード: ホストが "<PREFIX>room-1234" という ID で待ち、ゲストがそこへ接続
//  - ランダムマッチ: 決まった名前の待合スロット "<PREFIX>lobby-N" を順に試す。
//      空いていればそこで待つ (ホスト)、誰かが待っていればそこへ接続する (ゲスト)
const PREFIX = 'mononokatari-yokai-tower-v1-';
const SLOTS = 8;
const PROTOCOL = 2;
import { relay, LinkConn } from './relay.js';

function newPeer(id) {
  return new Promise((resolve) => {
    const peer = id ? new Peer(id, { debug: 1 }) : new Peer({ debug: 1 });
    const onOpen = () => { peer.off('error', onErr); resolve({ peer }); };
    const onErr = (e) => { peer.off('open', onOpen); resolve({ peer, err: e.type || 'error' }); };
    peer.once('open', onOpen);
    peer.once('error', onErr);
  });
}

// 合言葉 → PeerJS で使える ID 文字列 (FNV-1a 64bit 相当を2本)
export function normalizeWord(w) {
  return w.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}
function hashWord(w) {
  const s = normalizeWord(w);
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    h2 ^= h2 >>> 13;
  }
  return h1.toString(36) + h2.toString(36);
}

export class Net {
  constructor() {
    this.peer = null;
    this.conn = null;
    this.role = null;           // 'host' | 'guest'
    this.listeners = new Set();
    this.onClose = null;
    this.cancelled = false;
    this.extraPeers = [];
    relay.connect();          // 中継サーバーへ 先につないでおく
  }

  listen(fn) {
    this.listeners.add(fn);
    // 聞き手がいない間に届いた分 (中継ではまとめて届くので起こりうる) を渡す
    if (this.pending?.length) {
      const ms = this.pending; this.pending = [];
      setTimeout(() => { for (const m of ms) this._dispatch(m); }, 0);
    }
    return () => this.listeners.delete(fn);
  }

  _dispatch(m) {
    if (!this.listeners.size) { (this.pending ||= []).push(m); return; }
    for (const fn of [...this.listeners]) fn(m);
  }

  send(m) {
    if (this.conn && this.conn.open) this.conn.send(m);
  }

  _attach(conn) {
    this.conn = conn;
    conn.on('data', (m) => this._dispatch(m));
    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.conn = null;
      this.onClose?.();
    });
  }

  /** ホスト側: 来た接続を 直接通信+中継 のつながりにして、hello を待つ。受け入れたら onWin(peer) */
  _accept(peer, onWin) {
    peer.on('connection', (dc) => {
      const lc = new LinkConn(dc, peer.id, dc.peer, 'host');
      let done = false;
      lc.on('data', (m) => {
        if (m?.t !== 'hello' || done) return;
        done = true;
        if (this.conn || this.connecting || m.v !== PROTOCOL || this.cancelled) {
          lc.send({ t: 'busy' });
          setTimeout(() => lc.close(), 1500);
          return;
        }
        lc.send({ t: 'welcome', v: PROTOCOL });
        lc.off('data');
        this._attach(lc);
        this.role = 'host';
        this.peer = peer;
        // 待合 ID をシグナリングサーバーから外す (つながった通信は続く)
        try { peer.disconnect(); } catch (e) { /* 無視 */ }
        onWin();
      });
      // hello が来ないまま放置された接続は片づける
      setTimeout(() => { if (!done) lc.close(); }, 15000);
    });
  }

  /** ホストとして peer で待ち受け、最初に来たゲストを受け入れる */
  _waitGuest(peer) {
    return new Promise((resolve) => {
      this._resolveWait = resolve;
      this._accept(peer, () => resolve(true));
    });
  }

  /** ゲストとして接続。成功で true */
  _connect(peer, id, timeout = 9000) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(resend);
        peer.off('error', onErr);
        if (!ok) lc.close();
        resolve(ok);
      };
      const onErr = (e) => { if (e.type === 'peer-unavailable') finish(false); };
      peer.on('error', onErr);
      const dc = peer.connect(id, { reliable: true, serialization: 'json' });
      const lc = new LinkConn(dc, id, peer.id, 'guest');
      const timer = setTimeout(() => finish(false), timeout);
      // 中継は届く保証がないので、返事が来るまで hello を送り直す
      const hello = () => lc.send({ t: 'hello', v: PROTOCOL });
      hello();
      const resend = setInterval(hello, 1000);
      lc.on('data', (m) => {
        if (m?.t === 'welcome') {
          if (this.conn) { finish(false); return; }    // 別の入り口で先に決まっていた
          lc.off('data');
          this._attach(lc);
          this.role = 'guest';
          finish(true);
        } else if (m?.t === 'busy') { this.lastRefusal = 'busy'; finish(false); }
      });
    });
  }

  /** 部屋を作る。コードを返し、onJoined はゲストが来たら呼ばれる */
  async createRoom(onJoined) {
    for (let i = 0; i < 6 && !this.cancelled; i++) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const r = await newPeer(PREFIX + 'room-' + code);
      if (r.err) {
        r.peer.destroy();
        if (r.err === 'unavailable-id') continue;
        throw new Error(r.err);
      }
      this.peer = r.peer;
      this._waitGuest(r.peer).then((ok) => ok && !this.cancelled && onJoined());
      return code;
    }
    throw new Error('部屋を作れませんでした');
  }

  async joinRoom(code) {
    const r = await newPeer(null);
    if (r.err) { r.peer.destroy(); throw new Error(r.err); }
    this.peer = r.peer;
    const ok = await this._connect(r.peer, PREFIX + 'room-' + code);
    if (!ok) throw new Error('部屋が見つかりません');
    return true;
  }

  /** ランダムマッチ。'host' か 'guest' を返す (キャンセル時は null) */
  async randomMatch(onStatus, lobby = 'lobby-') {
    for (let round = 0; round < 3 && !this.cancelled; round++) {
      for (let i = 0; i < SLOTS && !this.cancelled; i++) {
        const slot = PREFIX + lobby + i;
        const r = await newPeer(slot);
        if (this.cancelled) { r.peer.destroy(); return null; }
        if (!r.err) {
          onStatus?.('あいてを さがしています…');
          this.peer = r.peer;
          const ok = await this._waitGuest(r.peer);
          return ok && !this.cancelled ? 'host' : null;
        }
        r.peer.destroy();
        if (r.err !== 'unavailable-id') throw new Error(r.err);
        // だれかが待っている → 接続してみる
        onStatus?.('あいてに つないでいます…');
        const g = await newPeer(null);
        if (g.err) { g.peer.destroy(); throw new Error(g.err); }
        this.extraPeers.push(g.peer);
        const ok = await this._connect(g.peer, slot);
        if (ok && !this.cancelled) { this.peer = g.peer; return 'guest'; }
        g.peer.destroy();
      }
    }
    if (this.cancelled) return null;
    throw new Error('混み合っています。しばらくしてからお試しください');
  }

  /**
   * 合言葉マッチ: 同じ合言葉を入れた2人をつなぐ。
   * 先に来た人がその合言葉の ID で待ち (ホスト)、後から来た人が接続する (ゲスト)。
   * 'host' | 'guest' | null(キャンセル) を返す
   */
  async passwordMatch(word, onStatus) {
    const id = PREFIX + 'pw-' + hashWord(word);
    for (let attempt = 0; attempt < 3 && !this.cancelled; attempt++) {
      const r = await newPeer(id);
      if (this.cancelled) { r.peer.destroy(); return null; }
      if (!r.err) {
        onStatus?.('おなじ合言葉の あいてを まっています…');
        this.peer = r.peer;
        const ok = await this._waitGuest(r.peer);
        return ok && !this.cancelled ? 'host' : null;
      }
      r.peer.destroy();
      if (r.err !== 'unavailable-id') throw new Error(r.err);
      onStatus?.('あいてに つないでいます…');
      const g = await newPeer(null);
      if (g.err) { g.peer.destroy(); throw new Error(g.err); }
      this.extraPeers.push(g.peer);
      const ok = await this._connect(g.peer, id);
      if (ok && !this.cancelled) { this.peer = g.peer; return 'guest'; }
      g.peer.destroy();
      if (this.lastRefusal === 'busy') throw new Error('その合言葉は いま ほかの人が つかっています');
      await new Promise((res) => setTimeout(res, 1200));   // 前の人の ID が消えるのを待って再挑戦
    }
    if (this.cancelled) return null;
    throw new Error('つながりませんでした');
  }

  /**
   * ランクマッチ: plan の順に待合所 (lobby) を見て回る。
   *   誰かが待っていれば そこへつなぐ (guest)。空いていれば その待合所に自分も並ぶ (host)。
   *   並んだ待合所は全部 同時に待ち、最初に来た人と対戦する。
   *   plan: [{ lobby, after(ms) }] — after ミリ秒たってから その待合所も使う (優先順位づけ)
   * 'host' | 'guest' | null(キャンセル) を返す
   */
  async rankMatch(plan, onStatus) {
    const SL = 4;
    const t0 = Date.now();
    this.hostPeers = [];
    let won;
    const result = new Promise((r) => (won = r));
    this._resolveWait = () => won(null);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const host = (peer) => {
      this.hostPeers.push(peer);
      this._accept(peer, () => won('host'));
    };
    const visit = async (lobby) => {
      for (let i = 0; i < SL; i++) {
        if (this.cancelled || this.conn) return;
        const id = PREFIX + 'rank-' + lobby + '-' + i;
        const r = await newPeer(id);
        if (this.cancelled || this.conn) { r.peer.destroy(); return; }
        if (!r.err) { host(r.peer); return; }          // 空いていた → ここで待つ
        r.peer.destroy();
        if (r.err !== 'unavailable-id') throw new Error(r.err);
        onStatus?.('あいてに つないでいます…');
        const g = await newPeer(null);
        if (g.err) { g.peer.destroy(); throw new Error(g.err); }
        this.extraPeers.push(g.peer);
        this.connecting = true;
        const ok = await this._connect(g.peer, id);
        this.connecting = false;
        if (ok && !this.cancelled) { this.peer = g.peer; won('guest'); return; }
        g.peer.destroy();
        onStatus?.('あいてを さがしています…');
      }
    };
    (async () => {
      for (const p of plan) {
        const d = t0 + (p.after || 0) - Date.now();
        if (d > 0) await sleep(d);
        if (this.cancelled || this.conn) return;
        try { await visit(p.lobby); } catch (e) { /* その待合所は あきらめる */ }
      }
    })();
    onStatus?.('あいてを さがしています…');
    const role = await result;
    for (const p of this.hostPeers) if (p !== this.peer) { try { p.destroy(); } catch (e) { /* 無視 */ } }
    this.hostPeers = [];
    return this.cancelled ? null : role;
  }

  cancel() {
    this.cancelled = true;
    this._resolveWait?.(false);
    this.close();
  }

  close() {
    const conn = this.conn;
    this.conn = null;
    this.onClose = null;
    try { conn?.close(); } catch (e) { /* 無視 */ }
    for (const p of [this.peer, ...this.extraPeers, ...(this.hostPeers || [])]) { try { p?.destroy(); } catch (e) { /* 無視 */ } }
    this.hostPeers = [];
    this.peer = null;
    this.extraPeers = [];
    this.listeners.clear();
  }
}
