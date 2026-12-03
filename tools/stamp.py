"""公開前に実行: CSS / JS の URL に内容のハッシュを付けて、スマホのキャッシュで古いファイルが混ざらないようにする。

  python3 tools/stamp.py

index.html の <!-- stamp:start --> 〜 <!-- stamp:end --> の間 (import map・CSS・スクリプト) を書き換える。
JS の中の import './world.js' なども import map で ?v=... 付きに置きかわる。
"""
import hashlib
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def h(path):
    with open(os.path.join(ROOT, path), 'rb') as f:
        # 改行の書き方（Windows / Mac）がちがっても、同じ中身なら同じ番号にする
        return hashlib.sha1(f.read().replace(b'\r\n', b'\n')).hexdigest()[:10]


js = sorted(f for f in os.listdir(os.path.join(ROOT, 'js')) if f.endswith('.js'))
imports = ',\n'.join(f'    "./js/{f}": "./js/{f}?v={h("js/" + f)}"' for f in js)
# 公開ごとの番号。スマホが古い index.html をキャッシュしていても、version.json と比べて新しい版に読み直す
_html = re.sub(r'<!-- stamp:start -->.*?<!-- stamp:end -->', '', open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read(), flags=re.S)
_html = re.sub(r'js/main\.js\?v=[0-9a-f]+', '', _html)
build = hashlib.sha1((h("css/style.css") + imports + _html).encode()).hexdigest()[:10]
with open(os.path.join(ROOT, 'version.json'), 'w') as f:
    f.write('{"b": "%s"}\n' % build)

block = f'''<!-- stamp:start -->
  <script>
  window.BUILD = '{build}';
  fetch('version.json?t=' + Date.now(), {{ cache: 'no-store' }}).then(r => r.json()).then(v => {{
    if (v.b && v.b !== window.BUILD && !location.search.includes('b=' + v.b)) {{
      const u = new URL(location.href); u.searchParams.set('b', v.b); location.replace(u);
    }}
  }}).catch(() => {{}});
  </script>
  <link rel="stylesheet" href="css/style.css?v={h("css/style.css")}">
  <script type="importmap">
  {{ "imports": {{
{imports}
  }} }}
  </script>
  <!-- stamp:end -->'''

p = os.path.join(ROOT, 'index.html')
s = open(p, encoding='utf-8').read()
s = re.sub(r'<!-- stamp:start -->.*?<!-- stamp:end -->', block, s, flags=re.S)
s = re.sub(r'<script type="module" src="js/main\.js[^"]*"></script>',
           f'<script type="module" src="js/main.js?v={h("js/main.js")}"></script>', s)
open(p, 'w', encoding='utf-8').write(s)
print('stamped', len(js), 'js files')
