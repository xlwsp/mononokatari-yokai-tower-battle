#!/bin/bash
# ゲームコレクション（mononokatari.com）の「モノの塔（タワーバトル）」を、このゲームの最新版にそろえる
#   使い方:  bash tools/sync_portal.sh   （GitHub に送ったときに自動で呼ばれる：.git/hooks/pre-push）
# 保存（コミット）した中身だけをコピーする。ゲームコレクションのフォルダ（~/game-portal）がないパソコンでは何もしない
cd "$(dirname "$0")/.."
GAME=$(pwd)
REV=${1:-HEAD}
P=${PORTAL:-$HOME/game-portal}
D="$P/games/tower-battle/game"
[ -d "$D" ] || exit 0
cd "$P" || exit 1
[ -z "$(git status --porcelain)" ] || { echo "⚠️ ゲームコレクションに保存していない変更があるので、mononokatari.com の更新はとばしました"; exit 1; }
git pull -q --rebase origin main || { echo "⚠️ ゲームコレクションを最新にできませんでした"; exit 1; }
T=$(mktemp -d)
git -C "$GAME" archive "$REV" index.html css js lib assets | tar -x -C "$T"
for d in css js lib assets; do rsync -a --delete "$T/$d/" "$D/$d/"; done
cp "$T/index.html" "$D/index.html"
rm -r "$T"
python3 tools/stamp_tower.py >/dev/null && python3 tools/generate.py >/dev/null || { echo "⚠️ ページを作り直せませんでした"; git checkout -q -- .; exit 1; }
[ -n "$(git status --porcelain)" ] || { echo "mononokatari.com のモノの塔はもう最新です"; exit 0; }
git add -A && git commit -q -m "モノの塔を最新版に更新" && git push -q origin main && echo "🌐 mononokatari.com のモノの塔も更新しました（反映まで1〜2分）"
