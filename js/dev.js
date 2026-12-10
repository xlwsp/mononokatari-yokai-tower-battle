// 開発者モード（作った人のパソコンだけ）
// mononokatari.com で「合言葉リンク（?kagi=...）」を開いたブラウザだけ、localStorage の mk_dev が '1' になる。
// そのときだけ、画面の左上に「開発」ボタンが出て、ランクや称号、記録を自由に書きかえられる。
// 手元で試すときは、URL に ?dev=1 を付けてもよい（localhost のときだけ）。
import { getRP, rankOf, TIER_NAMES, TITLES, getTitles, getTitle, setTitle, unlockTitles, DIVS } from './rank.js';
import { publishMe } from './board.js';

// このゲームが使う localStorage の名前（同じサイトのほかのゲームのものは出さない）
const KEYS = ['name', 'rankPoints', 'rankPending', 'rankPlayed', 'rankVer', 'rankId', 'titles', 'title', 'soloBest', 'tutSeen', 'mute', 'vol'];
const PER = 100;

function isDev() {
  try {
    if (localStorage.getItem('mk_dev') === '1') return true;
    const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    return local && new URLSearchParams(location.search).get('dev') === '1';
  } catch (e) {
    return false;
  }
}

const css = `
#dev-btn{position:fixed;left:6px;top:6px;z-index:99999;font:700 12px sans-serif;padding:4px 8px;border-radius:6px;border:1px solid #d9a93e;background:rgba(20,12,8,.75);color:#f3d58a;cursor:pointer;opacity:.6}
#dev-btn:hover{opacity:1}
#dev-panel{position:fixed;left:6px;top:36px;bottom:6px;z-index:99999;width:min(380px,calc(100vw - 12px));overflow:auto;background:rgba(20,12,8,.94);color:#f6ecd6;border:1px solid #d9a93e;border-radius:10px;padding:10px 12px;font:13px/1.5 sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5);text-align:left}
#dev-panel h3{margin:10px 0 4px;font-size:13px;color:#f3d58a;border-bottom:1px solid rgba(217,169,62,.4)}
#dev-panel h3:first-child{margin-top:0}
#dev-panel label{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:3px 0}
#dev-panel input[type=number],#dev-panel input[type=text],#dev-panel select{width:150px;background:#2a1d14;color:#fff;border:1px solid #6b5230;border-radius:4px;padding:2px 6px;font:inherit}
#dev-panel textarea{width:100%;box-sizing:border-box;height:170px;background:#2a1d14;color:#fff;border:1px solid #6b5230;border-radius:4px;font:11px/1.4 monospace}
#dev-panel button{font:inherit;margin:2px 2px 2px 0;padding:3px 8px;border-radius:5px;border:1px solid #d9a93e;background:#5a1d14;color:#fff;cursor:pointer}
#dev-panel button.sub{background:#2a1d14}
#dev-panel .row{display:flex;flex-wrap:wrap;gap:2px}
#dev-panel .note{color:#c9b48a;font-size:11px;margin:2px 0}
#dev-panel .msg{color:#9fe07a;min-height:1.2em}
`;

export function setupDev() {
  if (!isDev()) return;
  const st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
  const btn = document.createElement('button');
  btn.id = 'dev-btn';
  btn.textContent = '開発';
  document.body.appendChild(btn);
  let panel = null;
  btn.addEventListener('click', () => {
    if (panel) { panel.remove(); panel = null; return; }
    panel = document.createElement('div');
    panel.id = 'dev-panel';
    document.body.appendChild(panel);
    render(panel);
  });
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function render(p) {
  const rp = getRP();
  const r = rankOf(rp);
  // ランク帯のボタン（ブロンズ1〜マスター2、仙人）
  const steps = [];
  TIER_NAMES.forEach((n, t) => { for (let d = 0; d < DIVS; d++) steps.push([n + (d + 1), (t * DIVS + d) * PER]); });
  steps.push(['仙人', TIER_NAMES.length * DIVS * PER]);
  const raw = {};
  for (const k of KEYS) { const v = localStorage.getItem(k); if (v != null) raw[k] = v; }
  p.innerHTML = `
  <h3>ランク（今：${r.label} ${r.pts}p）</h3>
  <label>ランクの点数 <input type="number" id="d-rp" value="${rp}"></label>
  <div class="row">${steps.map(([n, v]) => `<button class="sub" data-rp="${v}">${n}</button>`).join('')}</div>
  <p class="note">100点で1段。保存すると、ゲームを読みこみ直したあと全国ランキングの自分の札もこの点数になります。</p>
  <h3>なまえ・称号</h3>
  <label>なまえ <input type="text" id="d-name" maxlength="8" value="${esc(localStorage.getItem('name') || '')}"></label>
  <label>つけている称号 <select id="d-title">${TITLES.map((t, i) => `<option value="${i}"${i === getTitle() ? ' selected' : ''}>${t.name}</option>`).join('')}</select></label>
  <label><span>持っている称号を全部にする</span><input type="checkbox" id="d-alltitles"${getTitles().length >= TITLES.length ? ' checked' : ''}></label>
  <h3>記録</h3>
  <label>ひとりで遊ぶ の最高記録 <input type="number" id="d-solo" value="${+(localStorage.getItem('soloBest') || 0)}"></label>
  <label><span>遊び方の説明を見たことにする</span><input type="checkbox" id="d-tut"${localStorage.getItem('tutSeen') === '1' ? ' checked' : ''}></label>
  <button id="d-save">保存</button>
  <h3>中身をぜんぶ（このゲームの保存データ）</h3>
  <textarea id="d-raw" spellcheck="false">${esc(JSON.stringify(raw, null, 1))}</textarea>
  <div class="row"><button id="d-raw-save">この内容で保存</button><button class="sub" id="d-reset">ランクと記録を消す（最初から）</button></div>
  <p class="msg" id="d-msg"></p>`;
  const $ = (q) => p.querySelector(q);
  const msg = (t) => ($('#d-msg').textContent = t);
  p.querySelectorAll('[data-rp]').forEach((b) => b.addEventListener('click', () => ($('#d-rp').value = b.dataset.rp)));
  $('#d-save').addEventListener('click', () => {
    const v = Math.max(0, Math.round(+$('#d-rp').value || 0));
    localStorage.setItem('rankPoints', String(v));
    localStorage.setItem('rankPlayed', '1');
    localStorage.removeItem('rankPending');
    const name = $('#d-name').value.normalize('NFKC').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 8);
    if (name) localStorage.setItem('name', name);
    if ($('#d-alltitles').checked) localStorage.setItem('titles', JSON.stringify(TITLES.map((_, i) => i)));
    else unlockTitles(v);
    const have = getTitles();
    const t = +$('#d-title').value;
    setTitle(have.includes(t) ? t : have[have.length - 1]);
    localStorage.setItem('soloBest', String(Math.max(0, Math.round(+$('#d-solo').value || 0))));
    if ($('#d-tut').checked) localStorage.setItem('tutSeen', '1'); else localStorage.removeItem('tutSeen');
    if (name) publishMe(name, getTitle());
    msg('保存しました。読みこみ直します…');
    setTimeout(() => location.reload(), 800);
  });
  $('#d-raw-save').addEventListener('click', () => {
    let o;
    try { o = JSON.parse($('#d-raw').value); } catch (e) { msg('書き方がまちがっています：' + e.message); return; }
    for (const k of KEYS) {
      if (!(k in o)) localStorage.removeItem(k);
      else localStorage.setItem(k, typeof o[k] === 'string' ? o[k] : JSON.stringify(o[k]));
    }
    location.reload();
  });
  $('#d-reset').addEventListener('click', () => {
    if (!confirm('モノの塔のランク・称号・記録を消して、最初からにしますか？（なまえは残します）')) return;
    for (const k of ['rankPoints', 'rankPending', 'rankPlayed', 'titles', 'title', 'soloBest', 'tutSeen']) localStorage.removeItem(k);
    location.reload();
  });
}
