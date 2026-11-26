# モノノカタリ妖怪タワーバトル

妖怪たちを交代で積み上げる、スマホ縦画面向けのブラウザ対戦ゲーム。自分の番に1体でも台から落としたら負け。

## あそびかた
- ドラッグで左右に動かし、指を離すと落ちる
- ⟲ ⟳ ボタンで 45° ずつ回転

## モード
- ふたりで たいせん (1台を交代で)
- CPUと たいせん (よわい / ふつう / つよい)
- オンライン たいせん (ランダムマッチ / 部屋番号)  ※ PeerJS の無料サーバーで P2P 接続

## 手元で動かす
```
python3 -m http.server 8777
```
を実行して http://localhost:8777/ を開く (ES Modules を使うので file:// では動きません)。
`?debug` を付けると当たり判定が表示されます。

## 画像を差し替えたとき
`images/` に元画像を置いて
```
python3 tools/build_assets.py
```
を実行すると `assets/` と `js/pieces-data.js` (名前・大きさ・当たり判定) が作り直されます。
キャラの名前・大きさ・重さ・出やすさは `tools/build_assets.py` の `PIECES` と `CLASS` で調整できます。

## 使用ライブラリ
- [matter-js](https://brm.io/matter-js/) (MIT) / [poly-decomp](https://github.com/schteppe/poly-decomp.js) (MIT) / [PeerJS](https://peerjs.com/) (MIT)
