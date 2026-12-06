#!/bin/bash
# ゲームコレクション（mononokatari.com）の、このゲームを最新版にそろえる（中身は tools/sync_portal.py）
#   使い方:  bash tools/sync_portal.sh [コミット]
# Mac でも Windows（Git Bash）でも動くように、使える Python をさがして実行する
cd "$(dirname "$0")/.."
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8
for py in python3 "py -3" python; do
  if $py -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" >/dev/null 2>&1; then
    $py tools/sync_portal.py "$@"
    exit $?
  fi
done
echo "⚠️ Python が見つからないので、mononokatari.com の更新はとばしました"
exit 1
