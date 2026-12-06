// 遊び方（チュートリアル）：実際のプレイ画面の上で、指さしながら10秒くらいで教える
//   runTutorial(steps) → Promise（おわったら解決）
//   steps: [{ el: 要素 or セレクタ（なければ画面の真ん中）, text: '説明', drag: true（指を左右に動かす） }]
// 1つ約2.2秒で自動で進む。タップで次へ、「スキップ」でおわり。
const STEP_MS = 2200;

export function runTutorial(steps) {
  return new Promise((resolve) => {
    const root = document.getElementById('app') || document.body;
    const ov = document.createElement('div');
    ov.className = 'tut';
    ov.innerHTML = '<div class="tut-ring"></div><div class="tut-hand">👆</div>'
      + '<div class="tut-box"><div class="tut-text"></div><div class="tut-dots"></div></div>'
      + '<button class="tut-skip" type="button">スキップ ▶▶</button>';
    root.appendChild(ov);
    const ring = ov.querySelector('.tut-ring'), hand = ov.querySelector('.tut-hand');
    const box = ov.querySelector('.tut-box'), text = ov.querySelector('.tut-text'), dots = ov.querySelector('.tut-dots');
    let i = -1, timer = 0, done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ov.remove();
      resolve();
    };
    const show = (k) => {
      i = k;
      if (i >= steps.length) { finish(); return; }
      const st = steps[i];
      const R = root.getBoundingClientRect();
      const el = typeof st.el === 'string' ? document.querySelector(st.el) : st.el;
      let cx = R.width / 2, cy = R.height * 0.42, rw = 0, rh = 0;
      if (el && el.offsetParent !== null) {
        const b = el.getBoundingClientRect();
        cx = b.left - R.left + b.width / 2; cy = b.top - R.top + b.height / 2;
        rw = b.width + 16; rh = b.height + 16;
      }
      ring.style.display = rw ? 'block' : 'none';
      Object.assign(ring.style, { left: cx - rw / 2 + 'px', top: cy - rh / 2 + 'px', width: rw + 'px', height: rh + 'px' });
      hand.className = 'tut-hand' + (st.drag ? ' drag' : ' tap');
      Object.assign(hand.style, { left: cx + 'px', top: cy + (rh ? rh * 0.15 : 0) + 'px' });
      text.textContent = st.text;
      dots.textContent = steps.map((s, j) => (j === i ? '●' : '○')).join(' ') + '　タップで次へ';
      // 説明の箱：指しているところの反対がわ（下半分なら上に、上半分なら下に）
      box.style.top = ''; box.style.bottom = '';
      if (cy > R.height * 0.5) box.style.top = Math.max(12, cy - (rh || 60) / 2 - 150) + 'px';
      else box.style.top = Math.min(R.height - 140, cy + (rh || 60) / 2 + 60) + 'px';
      clearTimeout(timer);
      timer = setTimeout(() => show(i + 1), STEP_MS);
    };
    // 後ろのゲームに操作を伝えない
    for (const t of ['pointerdown', 'pointerup', 'pointermove', 'click', 'touchstart']) {
      ov.addEventListener(t, (e) => e.stopPropagation());
    }
    ov.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (e.target.closest('.tut-skip')) { finish(); return; }
      show(i + 1);
    });
    requestAnimationFrame(() => requestAnimationFrame(() => show(0)));
  });
}
