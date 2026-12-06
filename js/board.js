// 全国ランキング
//   サーバーがないので、公開 MQTT ブローカーの「最後の1通を残す (retain)」しくみを使う。
//   ランクマッチをした人は 自分の札 (なまえ・ランク・称号) を「rank/<自分のID>」に残しておく。
//   ランキングを開いた人は「rank/+」を購読すると、残っている全員の札が届く。
//   ブローカーが落ちても見られるよう、2つのブローカーの両方に残して 両方から集める。
import { Client, BROKERS } from './relay.js';
import { getRP } from './rank.js';

// ?boardtest を付けると ためし用の置き場を使う (本番のランキングを よごさない)
const ROOT = /[?&]boardtest/.test(location.search) ? 'mononokatari-tower-rank-test/p/' : 'mononokatari-tower-rank-v1/p/';
const clients = BROKERS.map((url) => new Client([url]));

function myId() {
  let id = localStorage.getItem('rankId');
  if (!/^[a-z0-9]{10,16}$/.test(id || '')) {
    id = (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).replace(/[^a-z0-9]/g, '').slice(0, 12).padEnd(12, '0');
    localStorage.setItem('rankId', id);
  }
  return id;
}
export const getMyId = myId;

/** ランクマッチを1回でもしたか (前の版からの人は、点が保存されていれば した とみなす) */
export function playedRanked() {
  return localStorage.getItem('rankPoints') != null || localStorage.getItem('rankPlayed') === '1';
}

/** 自分の札を 残す。name / title は main.js から */
export function publishMe(name, title) {
  if (!name || !playedRanked()) return;
  const card = { n: String(name).slice(0, 8), rp: getRP(), ti: title | 0, t: Date.now() };
  const topic = ROOT + myId();
  for (const c of clients) c.connect().then((ok) => { if (ok) c.publish(topic, card, true); });
}

// 届いた札を そのまま信用しない (だれでも書けるので、おかしな値は捨てる)
function clean(m, topic) {
  const id = topic.slice(ROOT.length);
  if (!/^[a-z0-9]{10,16}$/.test(id) || !m || typeof m !== 'object') return null;
  const n = typeof m.n === 'string' ? m.n.normalize('NFKC').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 8) : '';
  const rp = Math.round(+m.rp);
  const ti = m.ti | 0;
  const t = +m.t || 0;
  if (!n || !Number.isFinite(rp) || rp < 0 || rp > 99999 || ti < 0 || ti > 6) return null;
  return { id, n, rp, ti, t };
}

/**
 * ランキングを見る。onChange(list) が 札が届くたびに (まとめて) 呼ばれる。
 * list は ランクの高い順。もどり値の関数を呼ぶと 見るのをやめる
 */
export function watchBoard(onChange) {
  const all = new Map();
  let timer = 0;
  const emit = () => {
    timer = 0;
    const list = [...all.values()].sort((a, b) => b.rp - a.rp || b.t - a.t);
    onChange(list);
  };
  const got = (m, topic) => {
    const e = clean(m, topic);
    if (!e) return;
    const old = all.get(e.id);
    if (old && old.t >= e.t) return;        // 2つのブローカーで ちがうときは 新しいほう
    all.set(e.id, e);
    if (!timer) timer = setTimeout(emit, 120);
  };
  const unsubs = clients.map((c) => {
    const un = c.subscribe(ROOT + '+', got);
    c.connect();
    return un;
  });
  return () => { clearTimeout(timer); unsubs.forEach((u) => u()); };
}
