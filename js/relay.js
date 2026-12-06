// 中継 (リレー) 通信: WebRTC の直接通信がつながらないとき (違う Wi-Fi・モバイル回線どうし など) に、
// 公開 MQTT ブローカーを WebSocket (wss, 443系) 経由で使ってメッセージを中継する。
// MQTT 3.1.1 の必要最小限 (CONNECT / SUBSCRIBE / PUBLISH QoS0 / PING) だけを自前で実装。
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
export const TOPIC_ROOT = 'mononokatari-yokai-v1/';

const enc = new TextEncoder();
const dec = new TextDecoder();

function str(s) { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
function varLen(n) { const out = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; out.push(d); } while (n > 0); return out; }
function packet(type, body) { return new Uint8Array([type, ...varLen(body.length), ...body]); }

// 「a/b/+」のような + (1段ぶん なんでも) の入った購読と 届いた topic が合うか
function topicMatch(pat, topic) {
  const a = pat.split('/'), b = topic.split('/');
  return a.length === b.length && a.every((x, i) => x === '+' || x === b[i]);
}

export class Client {
  constructor(brokers = BROKERS) {
    this.brokers = brokers;
    this.ws = null;
    this.ready = null;
    this.subs = new Map();    // topic -> Set<fn>
    this.pid = 1;
    this.buf = new Uint8Array(0);
  }

  connect() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      for (const url of this.brokers) {
        if (await this._open(url)) return true;
      }
      this.ready = null;
      return false;
    })();
    return this.ready;
  }

  _open(url) {
    return new Promise((resolve) => {
      let ws;
      try { ws = new WebSocket(url, 'mqtt'); } catch (e) { resolve(false); return; }
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => { try { ws.close(); } catch (e) { /* 無視 */ } resolve(false); }, 5000);
      ws.onopen = () => {
        const cid = 'mnk' + Math.random().toString(36).slice(2, 12);
        const body = [...str('MQTT'), 4, 0x02, 0, 30, ...str(cid)];   // clean session, keepalive 30s
        ws.send(packet(0x10, body));
      };
      ws.onmessage = (e) => {
        const d = new Uint8Array(e.data);
        if (this.ws !== ws) {
          if (d[0] === 0x20 && d[3] === 0) {        // CONNACK OK
            clearTimeout(timer);
            this.ws = ws;
            this.url = url;
            this.ping = setInterval(() => this.ws === ws && ws.readyState === 1 && ws.send(new Uint8Array([0xc0, 0])), 20000);
            for (const t of this.subs.keys()) this._sub(t);
            resolve(true);
          }
          return;
        }
        this._feed(d);
      };
      ws.onerror = () => { clearTimeout(timer); resolve(false); };
      ws.onclose = () => {
        clearTimeout(timer);
        if (this.ws === ws) {                         // 切れたら つなぎ直す
          this.ws = null;
          this.ready = null;
          clearInterval(this.ping);
          if (this.subs.size) setTimeout(() => this.connect(), 1000);
        }
        resolve(false);
      };
    });
  }

  _feed(chunk) {
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf); b.set(chunk, this.buf.length);
    let i = 0;
    while (i < b.length) {
      let len = 0, mul = 1, j = i + 1, ok = false;
      while (j < b.length) { const c = b[j++]; len += (c & 127) * mul; mul *= 128; if (!(c & 128)) { ok = true; break; } }
      if (!ok || j + len > b.length) break;
      const type = b[i] >> 4;
      if (type === 3) {                               // PUBLISH (QoS0)
        const tl = (b[j] << 8) | b[j + 1];
        const topic = dec.decode(b.subarray(j + 2, j + 2 + tl));
        const payload = dec.decode(b.subarray(j + 2 + tl, j + len));
        let m = null;
        try { m = JSON.parse(payload); } catch (e) { m = null; }
        if (m) {
          for (const [pat, fns] of this.subs) {
            if (pat === topic || (pat.includes('+') && topicMatch(pat, topic))) for (const fn of [...fns]) fn(m, topic);
          }
        }
      }
      i = j + len;
    }
    this.buf = b.slice(i);
  }

  _sub(topic) {
    const id = this.pid++ & 0xffff || 1;
    this.ws?.send(packet(0x82, [id >> 8, id & 255, ...str(topic), 0]));
  }

  subscribe(topic, fn) {
    let set = this.subs.get(topic);
    if (!set) { set = new Set(); this.subs.set(topic, set); if (this.ws) this._sub(topic); }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) {
        this.subs.delete(topic);
        const id = this.pid++ & 0xffff || 1;
        try { this.ws?.send(packet(0xa2, [id >> 8, id & 255, ...str(topic)])); } catch (e) { /* 無視 */ }
      }
    };
  }

  // retain: ブローカーに「最後の1通」を残してもらう (あとから購読した人にも届く)
  publish(topic, obj, retain = false) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(packet(retain ? 0x31 : 0x30, [...str(topic), ...enc.encode(JSON.stringify(obj))]));
    return true;
  }
}

export const relay = new Client();

/**
 * 直接通信 (PeerJS の DataConnection) と 中継 の両方を束ねたつながり。
 *   送るとき: 直接通信が開いていればそちら、だめなら中継。
 *   受けるとき: どちらから来ても受け取る。
 *   相手から一定時間なにも届かなければ切れたとみなす。
 */
const FORCE_RELAY = /[?&]relay/.test(location.search);   // テスト用: 直接通信を使わない
export class LinkConn {
  constructor(dc, hostId, guestId, side) {
    this.dc = dc;
    this.side = side;
    const room = TOPIC_ROOT + hostId + '/' + guestId;
    this.inbox = room + (side === 'host' ? '/h' : '/g');
    this.outbox = room + (side === 'host' ? '/g' : '/h');
    this.handlers = { data: new Set(), close: new Set() };
    this.queue = [];
    this.closed = false;
    this.lastRecv = Date.now();
    this.open = true;
    this.p2p = false;
    this.peer = dc?.peer;
    this.out = [];             // 中継で送る分はまとめて送る (公開ブローカーは 1秒に約10通までしか通さない)
    this.lastSent = 0;
    this.batchTimer = setInterval(() => this._flushRelay(), 150);

    if (dc && !FORCE_RELAY) {
      dc.on('open', () => { this.p2p = true; this._flush(); });
      dc.on('data', (m) => this._recv(m));
      dc.on('close', () => { this.p2p = false; });
      dc.on('error', () => { this.p2p = false; });
    }
    this.unsub = relay.subscribe(this.inbox, (m) => this._recv(m));
    relay.connect().then(() => this._flush());
    this.hb = setInterval(() => {
      if (this.closed) return;
      if (Date.now() - this.lastSent > 1800) this._send({ t: 'hb' });
      if (Date.now() - this.lastRecv > 12000) this._close();
    }, 2000);
  }

  get via() { return this.p2p ? 'p2p' : 'relay'; }

  _recv(m) {
    if (this.closed || !m) return;
    this.lastRecv = Date.now();
    if (m.t === 'b') { for (const x of m.m || []) this._recv(x); return; }
    if (m.t === 'hb') return;
    for (const fn of [...this.handlers.data]) fn(m);
  }

  _send(m) {
    this.lastSent = Date.now();
    if (this.p2p && this.dc?.open) { this.dc.send(m); return true; }
    this.out.push(m);
    return true;
  }

  _flushRelay() {
    if (!this.out.length || this.closed) return;
    if (relay.publish(this.outbox, { t: 'b', m: this.out })) this.out = [];
  }

  _flush() {
    while (this.queue.length && this._send(this.queue[0])) this.queue.shift();
  }

  send(m) {
    if (this.closed) return;
    if (this.queue.length || !this._send(m)) { this.queue.push(m); this._flush(); }
  }

  on(ev, fn) { this.handlers[ev]?.add(fn); }
  off(ev) { this.handlers[ev]?.clear(); }

  _close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    clearInterval(this.hb);
    this._flushRelay();
    clearInterval(this.batchTimer);
    this.unsub?.();
    try { this.dc?.close(); } catch (e) { /* 無視 */ }
    for (const fn of [...this.handlers.close]) fn();
  }

  close() { this._close(); }
}
