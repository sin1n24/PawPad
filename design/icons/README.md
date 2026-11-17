# PawPad のアイコン

肉球の掌球に、ゲームパッドの十字キーとボタンを抜いた形です。
Gemini で作った案から選んだ「案10」を、ベクターで描き直しました。

| 色 | 値 |
|---|---|
| ピンク（背景） | `#ff4f7b` |
| チャコール（肉球） | `#2b2f36` |

## ファイル

| ファイル | 用途 |
|---|---|
| `pawpad-icon.svg` | 角丸のアプリアイコン（ルートの `icon.svg` と同じ） |
| `pawpad-icon-square.svg` | 角なしの正方形。SNSのアイコンなど、相手側で切り抜く場所に使う |
| `pawpad-icon-circle.svg` | 丸いアイコン |
| `pawpad-mark-ink.svg` / `-pink` / `-white` | 肉球マークだけ（背景は透明）。十字キーとボタンは本当の穴なので、どんな背景にも置ける |
| `pawpad-mark-currentcolor.svg` | マークだけ。色は周りの文字色に合わせる（HTMLに埋め込む用） |
| `pawpad-icon-1024.png` | 1024px の PNG |
| `final-check.png` | サイズごとの見え方の確認用 |

アプリで使うファイルはルートにあります。

- `icon.svg`: ファビコン
- `icon-192.png`、`icon-512.png`: ホーム画面に追加したときのアイコン
- `icon-maskable.svg`、`icon-maskable-512.png`: Android が丸や角丸に切り抜く用。中身を中心から半径40%の内側に収めてある
- `apple-touch-icon.png`: iPhone のホーム画面用

## 形を変えるとき

形と色は `make_icons.py` の1か所で決めています。数値を変えて `python design/icons/make_icons.py` を実行すると、上のSVGがすべて作り直されます。

PNG はそのあと、ブラウザでSVGを表示して書き出し直します。

## 画面の中で使うとき

十字キーとボタンを抜いた肉球は、ロゴ（アイコン）としてだけ使います。アプリの画面の中に置くと、押せる部品と見間違えるからです。

- 画面左上の小さな肉球は、ロゴと同じ輪郭の穴のない肉球にする（`pawpad-paw-plain.svg`。`index.html` には `_inline-paw.txt` の中身を埋め込む）。
- 色はどの見た目でもロゴのピンクのままにする。シックだけは薄く表示する。
- 取説の表紙には、ロゴ（`icon.svg`）をそのまま載せる。
