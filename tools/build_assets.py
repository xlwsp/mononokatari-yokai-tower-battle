"""images/ から ゲーム用アセット (assets/) を生成するスクリプト。

  python3 tools/build_assets.py

- キャラ画像: 余白を切り取り、縮小して webp 化。アルファから当たり判定ポリゴンを生成。
- 飾り (花・草・木・石): 黒背景を抜いて webp 化。
- 背景・UI: 縮小コピー。
出力: assets/pieces/*.webp, assets/deco/*.webp, assets/bg/*.webp, assets/ui/*, js/pieces-data.js
"""
import json
import math
import os
from collections import deque

from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "images")
OUT = os.path.join(ROOT, "assets")

# id, ファイル名, 表示名, 区分
#   区分: ally(通常) / evo(進化) / zako(雑魚) / mid(中ボス級) / kyou(強敵) / boss / bigboss
PIECES = [
    ("gekomaru", "gekomaru02.png", "ゲコマル", "ally"),
    ("gamaberuga", "gamaberuga02.png", "ガマベルガ", "evo"),
    ("hakua", "hakua02.png", "ハクア", "ally"),
    ("hakuouga", "hakuouga02.png", "ハクオウガ", "evo"),
    ("komori", "komori02.png", "コモリ", "ally"),
    ("morigarudo", "morigarudo02.png", "モリガルド", "evo"),
    ("kuroro", "kuroro02.png", "クロロ", "ally"),
    ("yatagarasu", "yatagarasu02.png", "ヤタガラス", "evo"),
    ("maimai", "maimai02.png", "マイマイ", "ally"),
    ("mokuryuu", "mokuryuu02.png", "モクリュウ", "evo"),
    ("suzune", "suzune02.png", "スズネ", "ally"),
    ("suzurion", "suzurion02.png", "スズリオン", "evo"),
    ("uroko", "uroko02.png", "ウロコ", "ally"),
    ("urokosinka", "urokosinka02.png", "ウロコ・進化", "evo"),
    ("rangyo", "rangyo02.png", "ランギョ", "ally"),
    ("ryuuran", "ryuuran02.png", "リュウラン", "evo"),
    ("sinonome", "sinonome02.png", "シノノメ", "ally"),
    ("kagurajika", "kagurajika02.png", "カグラジカ", "evo"),
    ("nejimaru", "nejimaru02.png", "ネジマル", "ally"),
    ("tukumogami", "tukumogami02.png", "ツクモガミ", "evo"),
    ("kodama", "kodama02.png", "コダマ", "ally"),
    ("nekomata", "nekomata02.png", "ネコマタ", "evo"),
    ("kohaku", "kohaku02.png", "コハク", "ally"),
    ("siranui", "siranui02.png", "シラヌイ", "evo"),
    ("zako_ghost", "雑魚敵lv1_01.png", "ゆうれい", "zako"),
    ("zako_lantern", "雑魚敵02.png", "ちょうちん", "zako"),
    ("oni_mask", "lv1_03.png", "おにめん", "zako"),
    ("kasa", "lv1_04.png", "からかさ", "zako"),
    ("fox", "lv2_01.png", "きつね", "mid"),
    ("tanuki", "lv2_02.png", "たぬき", "mid"),
    ("red_oni", "lv3_kyouteki_01.png", "あかおに", "kyou"),
    ("big_tanuki", "lv3_kyouteki_02.png", "おおだぬき", "kyou"),
    ("boss1", "lv1_Boss.png", "おおちょうちん", "boss"),
    ("boss2", "lv2_Boss.png", "おろち", "boss"),
    ("boss3", "lv3_Boss.png", "おにじし", "boss"),
    ("boss4", "lv4_Boss.png", "きゅうび", "boss"),
    ("bigboss", "BigBoss.png", "くろけだま", "bigboss"),
]

# 区分ごとの ゲーム内の大きさ(最大辺, ワールドpx)・重さ・出現しやすさ
CLASS = {
    "ally": dict(size=140, density=0.0016, weight=10),
    "evo": dict(size=160, density=0.0018, weight=6),
    "zako": dict(size=120, density=0.0014, weight=6),
    "mid": dict(size=145, density=0.0018, weight=5),
    "kyou": dict(size=175, density=0.0022, weight=3),
    "boss": dict(size=200, density=0.0025, weight=2),
    "bigboss": dict(size=215, density=0.0028, weight=1),
}

DECO = [
    ("hana1", "hana01png.png"),
    ("hana2", "hana02.png"),
    ("kusa", "kusa01.png"),
    ("ki1", "ki01.png"),
    ("ki2", "ki02.png"),
    ("ki3", "ki03.png"),
    ("isi", "isi01.png"),
]


def remove_bg(im, is_bg):
    """四隅から塗りつぶして背景を透明にする。is_bg(rgb, neighbor_rgb) -> bool"""
    im = im.convert("RGBA")
    w, h = im.size
    px = im.load()
    seen = bytearray(w * h)
    q = deque()
    for x in range(w):
        q.append((x, 0, None))
        q.append((x, h - 1, None))
    for y in range(h):
        q.append((0, y, None))
        q.append((w - 1, y, None))
    mask = Image.new("L", (w, h), 255)
    mp = mask.load()
    while q:
        x, y, prev = q.popleft()
        i = y * w + x
        if seen[i]:
            continue
        c = px[x, y][:3]
        if not is_bg(c, prev):
            continue
        seen[i] = 1
        mp[x, y] = 0
        if x > 0:
            q.append((x - 1, y, c))
        if x < w - 1:
            q.append((x + 1, y, c))
        if y > 0:
            q.append((x, y - 1, c))
        if y < h - 1:
            q.append((x, y + 1, c))
    # 境界をなめらかに
    mask = mask.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    r, g, b, a = im.split()
    a = Image.composite(a, Image.new("L", (w, h), 0), mask)
    im.putalpha(a)
    return im


def dark_bg(c, prev):
    m = max(c)
    if m > 75:
        return False
    if prev is not None and sum(abs(c[k] - prev[k]) for k in range(3)) > 24:
        return False
    # 灰色っぽい(彩度が低い)ものだけ背景とみなす
    return max(c) - min(c) < 18


def light_bg(c, prev):
    if min(c) < 215:
        return False
    if prev is not None and sum(abs(c[k] - prev[k]) for k in range(3)) > 30:
        return False
    return True


def crop_alpha(im, pad=4, thresh=12):
    a = im.split()[3].point(lambda v: 255 if v > thresh else 0)
    bbox = a.getbbox()
    x0, y0, x1, y1 = bbox
    x0 = max(0, x0 - pad)
    y0 = max(0, y0 - pad)
    x1 = min(im.width, x1 + pad)
    y1 = min(im.height, y1 + pad)
    return im.crop((x0, y0, x1, y1))


def fit(im, maxdim):
    s = maxdim / max(im.size)
    if s < 1:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    return im


# ---------- 当たり判定ポリゴン ----------

def mask_grid(im, n=72, thresh=110):
    a = im.split()[3]
    s = n / max(im.size)
    gw, gh = max(2, round(im.width * s)), max(2, round(im.height * s))
    small = a.resize((gw, gh), Image.BILINEAR)
    # クロージング → オープニングで細い突起やくびれを除去
    small = small.point(lambda v: 255 if v > thresh else 0)
    small = small.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    small = small.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    p = small.load()
    g = [[1 if p[x, y] > 0 else 0 for x in range(gw)] for y in range(gh)]
    return g, gw, gh, im.width / gw, im.height / gh


def largest_component_filled(g, gw, gh):
    # 最大連結成分
    lab = [[0] * gw for _ in range(gh)]
    best, best_n, cur = 0, 0, 0
    for y in range(gh):
        for x in range(gw):
            if g[y][x] and not lab[y][x]:
                cur += 1
                n = 0
                q = deque([(x, y)])
                lab[y][x] = cur
                while q:
                    cx, cy = q.popleft()
                    n += 1
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < gw and 0 <= ny < gh and g[ny][nx] and not lab[ny][nx]:
                            lab[ny][nx] = cur
                            q.append((nx, ny))
                if n > best_n:
                    best, best_n = cur, n
    m = [[1 if lab[y][x] == best else 0 for x in range(gw)] for y in range(gh)]
    # 穴埋め: 外側から到達できない背景を前景に
    out = [[0] * gw for _ in range(gh)]
    q = deque()
    for x in range(gw):
        for y in (0, gh - 1):
            if not m[y][x]:
                q.append((x, y))
    for y in range(gh):
        for x in (0, gw - 1):
            if not m[y][x]:
                q.append((x, y))
    while q:
        x, y = q.popleft()
        if out[y][x] or m[y][x]:
            continue
        out[y][x] = 1
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < gw and 0 <= ny < gh:
                q.append((nx, ny))
    return [[0 if out[y][x] else 1 for x in range(gw)] for y in range(gh)]


def trace(m, gw, gh):
    """前景ピクセルの外周を、ピクセル境界の頂点列として辿る(時計回り, y下向き)。"""
    def f(x, y):
        return 0 <= x < gw and 0 <= y < gh and m[y][x] == 1

    # 開始: 最上段の最左ピクセルの左上角、右向き
    for y in range(gh):
        for x in range(gw):
            if f(x, y):
                sx, sy = x, y
                break
        else:
            continue
        break
    x, y, d = sx, sy, 0  # 頂点(x,y), 方向 0:右 1:下 2:左 3:上
    dirs = [(1, 0), (0, 1), (-1, 0), (0, -1)]
    pts = []
    for _ in range(gw * gh * 4 + 10):
        pts.append((x, y))
        dx, dy = dirs[d]
        x, y = x + dx, y + dy
        if (x, y) == (sx, sy):
            break
        # 進行方向に対して 左前・右前 のピクセル
        # 頂点(x,y)の周囲4ピクセル: TL(x-1,y-1) TR(x,y-1) BL(x-1,y) BR(x,y)
        quad = {
            0: ((x, y - 1), (x, y)),        # 右向き: 左=上側TR, 右=下側BR
            1: ((x, y), (x - 1, y)),        # 下向き: 左=BR, 右=BL
            2: ((x - 1, y), (x - 1, y - 1)),  # 左向き: 左=BL, 右=TL
            3: ((x - 1, y - 1), (x, y - 1)),  # 上向き: 左=TL, 右=TR
        }[d]
        left, right = f(*quad[0]), f(*quad[1])
        # 右手に前景、左手に背景を保つ (時計回り)
        if left:          # 左に前景 → 左折
            d = (d + 3) % 4
        elif right:       # 直進
            pass
        else:             # 右折
            d = (d + 1) % 4
    # 直線上の点を間引く
    out = []
    n = len(pts)
    for i in range(n):
        a, b, c = pts[i - 1], pts[i], pts[(i + 1) % n]
        if (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) != 0:
            out.append(b)
    return out


def dp_simplify(pts, eps):
    """閉じたポリゴンの Douglas-Peucker"""
    def rdp(seq):
        if len(seq) < 3:
            return seq
        a, b = seq[0], seq[-1]
        ax, ay = a
        bx, by = b
        L = math.hypot(bx - ax, by - ay) or 1e-9
        best_i, best_d = 0, -1
        for i in range(1, len(seq) - 1):
            px, py = seq[i]
            d = abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / L
            if d > best_d:
                best_i, best_d = i, d
        if best_d > eps:
            l = rdp(seq[: best_i + 1])
            r = rdp(seq[best_i:])
            return l[:-1] + r
        return [a, b]

    # 最も離れた2点で分割
    i0 = 0
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
    a = rdp(pts[i0: far + 1])
    b = rdp(pts[far:] + [pts[0]])
    return a[:-1] + b[:-1]


def seg_intersect(p1, p2, p3, p4):
    def cr(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    d1, d2 = cr(p3, p4, p1), cr(p3, p4, p2)
    d3, d4 = cr(p1, p2, p3), cr(p1, p2, p4)
    return ((d1 > 0) != (d2 > 0)) and ((d3 > 0) != (d4 > 0)) and d1 * d2 < 0 and d3 * d4 < 0


def is_simple(poly):
    n = len(poly)
    for i in range(n):
        a1, a2 = poly[i], poly[(i + 1) % n]
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if seg_intersect(a1, a2, poly[j], poly[(j + 1) % n]):
                return False
    return True


def convex_hull(pts):
    pts = sorted(set(pts))
    def cr(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cr(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cr(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def polygon_for(im):
    g, gw, gh, sx, sy = mask_grid(im)
    m = largest_component_filled(g, gw, gh)
    pts = trace(m, gw, gh)
    poly = None
    for eps in (1.1, 1.5, 2.0, 2.6, 3.4):
        cand = dp_simplify(pts, eps)
        if 6 <= len(cand) <= 40 and is_simple(cand):
            poly = cand
            break
    if poly is None:
        poly = convex_hull(pts)
        print("   (凸包にフォールバック)")
    return [[round(x * sx, 1), round(y * sy, 1)] for x, y in poly]


def main():
    os.makedirs(os.path.join(OUT, "pieces"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "deco"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "bg"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "ui"), exist_ok=True)

    data = []
    for pid, fname, name, cls in PIECES:
        im = Image.open(os.path.join(SRC, fname))
        if im.mode != "RGBA" or im.getpixel((2, 2))[3] == 255:
            im = remove_bg(im, light_bg)
        im = crop_alpha(im.convert("RGBA"))
        im = fit(im, 360 if cls in ("boss", "bigboss", "kyou") else 300)
        im.save(os.path.join(OUT, "pieces", pid + ".webp"), "WEBP", quality=88, method=6)
        poly = polygon_for(im)
        c = CLASS[cls]
        data.append(dict(id=pid, name=name, cls=cls, img=f"assets/pieces/{pid}.webp",
                         w=im.width, h=im.height, size=c["size"], density=c["density"],
                         weight=c["weight"], poly=poly))
        print(f"{pid:12s} {im.size} 頂点{len(poly)}")

    for did, fname in DECO:
        im = Image.open(os.path.join(SRC, fname))
        im = remove_bg(im, dark_bg)
        im = crop_alpha(im)
        im = fit(im, 420)
        im.save(os.path.join(OUT, "deco", did + ".webp"), "WEBP", quality=88, method=6)
        print(f"deco {did} {im.size}")

    bgdir = os.path.join(SRC, "bg")
    for f in sorted(os.listdir(bgdir)):
        if f.lower().endswith((".jpg", ".jpeg", ".png")):
            im = Image.open(os.path.join(bgdir, f)).convert("RGB")
            im.save(os.path.join(OUT, "bg", os.path.splitext(f)[0] + ".webp"), "WEBP", quality=82)

    t = fit(Image.open(os.path.join(SRC, "titlegamen.png")).convert("RGB"), 1400)
    t.save(os.path.join(OUT, "ui", "title.webp"), "WEBP", quality=85)
    h = fit(Image.open(os.path.join(SRC, "ホーム背景画面.png")).convert("RGB"), 1600)
    h.save(os.path.join(OUT, "ui", "home.webp"), "WEBP", quality=82)
    for w in ("waku01.png", "waku02.png", "waku03.png"):
        Image.open(os.path.join(SRC, w)).save(os.path.join(OUT, "ui", w))

    with open(os.path.join(ROOT, "js", "pieces-data.js"), "w", encoding="utf-8") as fp:
        fp.write("// tools/build_assets.py が自動生成。名前や大きさを変えたいときはスクリプト側を編集して再実行\n")
        fp.write("export const PIECES = ")
        json.dump(data, fp, ensure_ascii=False, separators=(",", ":"))
        fp.write(";\n")
    print("done:", len(data), "pieces")


if __name__ == "__main__":
    main()
