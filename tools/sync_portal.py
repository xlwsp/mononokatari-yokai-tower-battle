"""ゲームコレクション（mononokatari.com）の、このゲームを最新版にそろえる（Mac でも Windows でも動く）

  bash tools/sync_portal.sh [コミット]     （省略すると、今保存してある版 = HEAD）

保存（コミット）した中身だけをコピーして、ゲームコレクションのページを作り直し、GitHub に送る
（Cloudflare が1〜2分で mononokatari.com に出す）。
ゲームコレクションのフォルダ（~/game-portal）がないパソコンでは、何もしない。
"""
import io
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

# ---- このゲームの設定 ----
GAME_ID = 'tower-battle'          # mononokatari.com/games/<GAME_ID>/
NAME = 'モノの塔'
DIRS = ['css', 'js', 'lib', 'assets']  # まるごと入れかえるフォルダ
FILES = ['index.html']
BEFORE_GENERATE = ['tools/stamp_tower.py']            # ゲームコレクション側で、ページを作り直す前に動かすスクリプト

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV = dict(os.environ, PYTHONUTF8='1', PYTHONIOENCODING='utf-8')


def run(cmd, cwd):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding='utf-8', errors='replace', env=ENV)


def main():
    rev = sys.argv[1] if len(sys.argv) > 1 else 'HEAD'
    portal = os.environ.get('PORTAL') or os.path.join(os.path.expanduser('~'), 'game-portal')
    dest = os.path.join(portal, 'games', GAME_ID, 'game')
    if not os.path.isdir(dest):
        print('（ゲームコレクションのフォルダがないので、mononokatari.com の更新はとばします）')
        return 0
    if run(['git', 'status', '--porcelain'], portal).stdout.strip():
        print('⚠️ ゲームコレクションに保存していない変更があるので、mononokatari.com の更新はとばしました')
        return 1
    if run(['git', 'pull', '-q', '--rebase', 'origin', 'main'], portal).returncode:
        print('⚠️ ゲームコレクションを最新にできませんでした')
        return 1
    tar = subprocess.run(['git', 'archive', rev] + DIRS + FILES, cwd=ROOT, capture_output=True)
    if tar.returncode:
        print('⚠️ ゲームを取り出せませんでした:', tar.stderr.decode('utf-8', 'replace').strip())
        return 1
    with tempfile.TemporaryDirectory() as t:
        tf = tarfile.open(fileobj=io.BytesIO(tar.stdout))
        if hasattr(tarfile, 'data_filter'):
            tf.extractall(t, filter='data')
        else:
            tf.extractall(t)
        for d in DIRS:
            target = os.path.join(dest, d)
            if os.path.isdir(target):
                shutil.rmtree(target)
            shutil.copytree(os.path.join(t, d), target)
        for f in FILES:
            os.makedirs(os.path.dirname(os.path.join(dest, f)), exist_ok=True)
            shutil.copy2(os.path.join(t, f), os.path.join(dest, f))
    for script in BEFORE_GENERATE + ['tools/generate.py']:
        r = run([sys.executable, script], portal)
        if r.returncode:
            print('⚠️ ページを作り直せませんでした:', (r.stderr or r.stdout).strip()[-300:])
            run(['git', 'checkout', '-q', '--', '.'], portal)
            return 1
    if not run(['git', 'status', '--porcelain'], portal).stdout.strip():
        print(f'mononokatari.com の{NAME}はもう最新です')
        return 0
    run(['git', 'add', '-A'], portal)
    if run(['git', 'commit', '-q', '-m', f'{NAME}を最新版に更新'], portal).returncode:
        print('⚠️ 保存できませんでした')
        return 1
    if run(['git', 'push', '-q', 'origin', 'main'], portal).returncode:
        print('⚠️ mononokatari.com に送れませんでした')
        return 1
    print(f'🌐 mononokatari.com の{NAME}も更新しました（反映まで1〜2分）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
