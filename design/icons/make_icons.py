"""PawPad アイコン（案10: 掌球に十字キーとボタンを抜いた肉球）のSVGを作る。

形は1か所（このファイル）で決め、用途別のSVGをすべてここから書き出す。
  python design/icons/make_icons.py
PNG（icon-192/512, icon-maskable-512, apple-touch-icon）はブラウザで描いて書き出す。
"""
from math import hypot
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent

PINK = "#ff4f7b"
INK = "#2b2f36"

# ───── 形（512×512の座標） ─────
TOES = [  # cx, cy, rx, ry, 回転
    (128, 222, 40, 50, -22),
    (207, 138, 42, 54, -8),
    (305, 138, 42, 54, 8),
    (384, 222, 40, 50, 22),
]
PALM = ("M256 226 C322 226 358 280 392 320 C428 362 418 430 358 434 "
        "C318 437 293 418 256 418 C219 418 194 437 154 434 "
        "C94 430 84 362 120 320 C154 280 190 226 256 226 Z")
DPAD = (190, 344, 20, 58)          # 中心x, 中心y, 腕の半幅, 腕の半長
BUTTONS = [(312, 374, 23), (352, 326, 23)]  # cx, cy, r
SHIFT_Y = -6                        # 全体を縦方向の中央へ


def rounded_polygon(pts, radii):
    """角ごとに半径を変えて丸めた多角形のパス"""
    n = len(pts)
    seg = []
    for i, (px, py) in enumerate(pts):
        ax, ay = pts[i - 1]
        bx, by = pts[(i + 1) % n]
        r = radii[i]
        da, db = hypot(ax - px, ay - py), hypot(bx - px, by - py)
        p1 = (px + (ax - px) / da * r, py + (ay - py) / da * r)
        p2 = (px + (bx - px) / db * r, py + (by - py) / db * r)
        seg.append((p1, (px, py), p2))
    d = f"M{seg[0][2][0]:g} {seg[0][2][1]:g}"
    for p1, c, p2 in seg[1:] + seg[:1]:
        d += f" L{p1[0]:g} {p1[1]:g} Q{c[0]:g} {c[1]:g} {p2[0]:g} {p2[1]:g}"
    return d + " Z"


def dpad_path():
    cx, cy, a, L = DPAD
    pts = [(cx - a, cy - L), (cx + a, cy - L), (cx + a, cy - a), (cx + L, cy - a),
           (cx + L, cy + a), (cx + a, cy + a), (cx + a, cy + L), (cx - a, cy + L),
           (cx - a, cy + a), (cx - L, cy + a), (cx - L, cy - a), (cx - a, cy - a)]
    outer, inner = 9, 5
    radii = [outer, outer, inner, outer, outer, inner, outer, outer, inner, outer, outer, inner]
    return rounded_polygon(pts, radii)


def circle_path(cx, cy, r):
    return f"M{cx - r} {cy} a{r} {r} 0 1 0 {2 * r} 0 a{r} {r} 0 1 0 {-2 * r} 0 Z"


def mark(fill):
    """肉球マーク本体。十字キーとボタンは本当の穴（evenodd）なので、どんな背景にも置ける"""
    toes = "\n".join(
        f'    <ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" transform="rotate({rot} {cx} {cy})"/>'
        for cx, cy, rx, ry, rot in TOES)
    holes = " ".join([dpad_path()] + [circle_path(*b) for b in BUTTONS])
    return (f'  <g fill="{fill}" transform="translate(0 {SHIFT_Y})">\n{toes}\n'
            f'    <path fill-rule="evenodd" d="{PALM} {holes}"/>\n  </g>')


HEAD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"{size}>\n'


def svg(body, vb="0 0 512 512", size=""):
    return HEAD.format(vb=vb, size=size) + body + "\n</svg>\n"


# マークだけの切り抜き範囲（余白少なめ）
MARK_VB = "76 74 360 360"

files = {
    # アプリ本体が使うもの
    ROOT / "icon.svg": svg(f'  <rect width="512" height="512" rx="112" fill="{PINK}"/>\n' + mark(INK)),
    # Androidの丸・角丸の切り抜き用。中身を安全領域（中心から半径40%）に収める
    ROOT / "icon-maskable.svg": svg(
        f'  <rect width="512" height="512" fill="{PINK}"/>\n'
        f'  <g transform="translate(256 256) scale(0.74) translate(-256 -256)">\n{mark(INK)}\n  </g>'),
    # 配布用のベクター素材
    OUT / "pawpad-icon.svg": svg(f'  <rect width="512" height="512" rx="112" fill="{PINK}"/>\n' + mark(INK)),
    OUT / "pawpad-icon-square.svg": svg(f'  <rect width="512" height="512" fill="{PINK}"/>\n' + mark(INK)),
    OUT / "pawpad-icon-circle.svg": svg(
        f'  <circle cx="256" cy="256" r="256" fill="{PINK}"/>\n'
        f'  <g transform="translate(256 256) scale(0.86) translate(-256 -256)">\n{mark(INK)}\n  </g>'),
    OUT / "pawpad-mark-ink.svg": svg(mark(INK), MARK_VB),
    OUT / "pawpad-mark-pink.svg": svg(mark(PINK), MARK_VB),
    OUT / "pawpad-mark-white.svg": svg(mark("#ffffff"), MARK_VB),
    OUT / "pawpad-mark-currentcolor.svg": svg(mark("currentColor"), MARK_VB),
}
for path, text in files.items():
    path.write_bytes(text.encode("utf-8"))
    print(path.relative_to(ROOT))

# 画面の中（上部バー）に埋め込む用。十字キーとボタンの穴は入れない
# （押せる部品と見間違えるため。穴あきはロゴ＝アイコンだけで使う）。fill は CSS 側で指定する
toes = "\n".join(
    f'    <ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" transform="rotate({rot} {cx} {cy})"/>'
    for cx, cy, rx, ry, rot in TOES)
plain = f'  <g transform="translate(0 {SHIFT_Y})">\n{toes}\n    <path d="{PALM}"/>\n  </g>'
(OUT / "_inline-paw.txt").write_bytes(f'viewBox="{MARK_VB}"\n{plain}\n'.encode("utf-8"))
(OUT / "pawpad-paw-plain.svg").write_bytes(svg(plain.replace("<g ", f'<g fill="{PINK}" ', 1), MARK_VB).encode("utf-8"))
