# PawPad 🐾

**アプリを入れずに、URLを開くだけでロボットを操縦できるWebコントローラー。**

[UGOKU Pad](https://ugoku-lab.github.io/ugokupad.html)（UGOKU Lab）の通信方式と互換なので、UGOKU Pad 用に書いた ESP32 のプログラムが**そのまま**動きます。大人数のワークショップやイベントで、QRコードを読むだけで全員の操作画面がそろうことを目指しています。

- 使う: **https://sin1.studio/PawPad/**
- ロボットが無くても、画面の中のロボットで練習できます（シミュレーター）。
- 非公式の互換実装です。UGOKU Lab の製品ではありません。

## 使えるブラウザ

| 端末 | ブラウザ | 対応 |
|---|---|---|
| Android | Chrome / Edge | ○ |
| Windows・Mac・Chromebook | Chrome / Edge | ○ |
| iPhone・iPad | Safari ほか | ×（ブラウザがBluetooth非対応。[本家アプリ](https://apps.apple.com/jp/app/ugoku-pad/id6739496098)をお使いください） |

Web Bluetooth を使うため、Firefox と iOS のブラウザでは接続できません。シミュレーターでの練習はどのブラウザでも動きます。

## 使い方

1. ロボットの電源を入れる
2. ページを開いて **接続** を押し、一覧から自分の機体を選ぶ
3. 操縦する

左上のパネル名を押すとメニューが開き、パネルの切り替え・QR配布・編集ができます。

くわしい使い方と困ったときの対処は **[取扱説明書](https://sin1.studio/PawPad/manual.html)** にまとめています。

### 大人数に配る

メニューの **QR・URLで配る** で、今のパネルを丸ごと埋め込んだQRコードを出せます。機体名を指定すると、読み取った人の接続一覧がその名前で始まる機体だけに絞られます。

```
https://sin1.studio/PawPad/#preset=minikawa&n=MiniKawa3
```

| 指定 | 意味 |
|---|---|
| `preset=minikawa` | プリセットを開く（`minikawa` / `tank` / `sample`） |
| `p=…` | 自作パネルを埋め込む（共有画面が自動で作ります） |
| `n=MiniKawa3` | 接続一覧を、この名前で始まる機体に絞る |

同じ名前の機体が並ぶと選べないので、機体ごとに名前を変えておくのがおすすめです（`begin("MiniKawa3")` など）。

## UGOKU Pad と同じ機能

| 機能 | 内容 |
|---|---|
| **部品** | スティック・スライダー・ボタン・スイッチ・アジャスタ・モニター・折れ線グラフ・コネクター（受け取ったチャンネルの値を別のチャンネルへ送る）・タイトル・見出し・メモ（`[url=…]…[/url]` でリンク） |
| **画面の上での編集** | 部品を一覧から追加、ドラッグで移動、右下のつまみで大きさ変更、タップで設定（チャンネル・範囲・初期値・色など）。マス目の列と行も変えられる（`js/editor.js`） |
| **パネルの管理** | 新しく作る・複製・名前の変更・削除。ファイルへの書き出しと読み込み（`.json`） |
| **部品ごとの色** | 部品ごとに色を選べる（`color`） |

## Web版ならではの機能

| 機能 | 内容 |
|---|---|
| **シミュレーター** | 右上の「練習」で、ロボットなしで操縦練習。CPUと押し出し対戦（強さ3段階）、スラロームのタイムアタック、フリー走行。iPhone でも動く |
| **キーボード・ゲームパッド** | つなぐだけで使える。WASD／矢印、左右スティック、A/B/X/Y など、パネルの部品に自動で割り当て |
| **傾き操作** | スティックに指を置いている間だけ、スマホの傾きで操縦 |
| **記録と再生** | 操縦を覚えさせて同じ動きを再生。ファイルに保存・読込できる |
| **機体ごとの調整** | 向きの反転とトリムを、機体名ごとに端末が覚える |
| **QRシート印刷** | `MiniKawa1`〜 の機体別QRを1枚に並べて印刷（`sheet.html`） |
| **見た目の切り替え** | メニューの「見た目」でシンプル／リッチ（既定。プロポ風の筐体、木のリング、タイヤ跡、紙吹雪）／シック（深緑と真鍮の落ち着いた見た目、羅紗のリング）を選べる。色（標準・ピンク・水色・若葉・山吹・藤）もどの見た目でも選べる。`rich.css` `chic.css` `colors.css` |
| **QR・URL配布／オフライン動作** | パネルをURLに埋め込んで配布。一度開けば電波が悪くても動く |
| **ロボットに書き込む** | Atom 系（ATOM Lite / Matrix / Echo、AtomS3 / AtomS3 Lite / AtomS3R）に PawPad 標準ファームをブラウザから書き込む（`flash.html`）。パソコンは Web Serial、Android は WebUSB。機体名（MiniKawa3 など）も一緒に書く |

### シミュレーターのしくみ

練習中も、実機に送るのと同じ19バイトのパケットを同じ50ms周期で作り、BLEのかわりに「仮想ファームウェア」（`js/sim/firmware.js`）へ渡します。仮想ファームは公式Arduinoライブラリの `readPacket()` と同じ手順（長さ19・XOR一致・値0xFFは無視）で受信するので、**自作パネルが実機で通る形になっているかをロボットなしで確かめられます**。

走行の割り当ては部品の並びから推定します（`chX`+`chY` のスティック → 旋回＋前後、縦スティック2本 → 左右の車輪、残りのスライダーかボタン → アーム）。明示するならパネルに `"sim": { "drive": "mix", "turn": 1, "throttle": 2, "arm": 3 }`（または `"drive": "tank", "left": 1, "right": 2`）を書きます。走行に使える部品が無いパネルでは、LEDとサーボの「部品ベンチ」表示になり、モニターにはにせのセンサー値が届きます。

物理は上から見た2次元の剛体シミュレーション（`js/sim/physics.js`, `world.js`）で、車輪ごとの駆動力と横すべり摩擦、押し合い、リングの凹凸（坂）とふちの棒、リングからの落下、アーム（四角柱4種類）でのすくい上げを扱います。リングはミニかわロボの競技ルールの例にならった有孔ボード（基準のA3より広いA2）で、スティックの混ぜ方はミニかわロボのサンプル MiniLeopard と同じ (前後±左右)/2 です。実機の速さや挙動を再現するものではありません。

## プリセット

| 名前 | 内容 |
|---|---|
| ミニかわロボ | スティック（X=ch1, Y=ch2）＋アーム（ch3）。値は2〜254、中立128 |
| 左右2本スティック | 左（ch1）・右（ch2）の縦スティック＋アーム（ch3） |
| ESP32 Arduino サンプル | [公式サンプル](https://github.com/UGOKU-Lab/UGOKU-Pad_Arduino)用。トグル ch1／サーボ ch2・ch3（0〜180）／モニター ch5 |

## パネルを自作する

メニューの **編集する** でJSONを書き換えます。12列×6行のマス目に、`x, y`（左上）と `w, h`（大きさ）で置きます。

```json
{
  "name": "じぶんのロボ",
  "prefix": "MyRobo",
  "widgets": [
    { "type": "joystick", "label": "走行", "x": 0, "y": 0, "w": 6, "h": 6, "chX": 1, "chY": 2, "min": 2, "max": 254 },
    { "type": "button", "label": "発射", "x": 6, "y": 0, "w": 3, "h": 3, "ch": 4 },
    { "type": "toggle", "label": "ライト", "x": 9, "y": 0, "w": 3, "h": 3, "ch": 5 },
    { "type": "monitor", "label": "電池", "x": 6, "y": 3, "w": 6, "h": 3, "ch": 10, "unit": "%" }
  ]
}
```

| type | 主な設定 | 動き |
|---|---|---|
| `joystick` | `chX` `chY`（片方だけでも可）`min` `max` `spring` `invertX` `invertY` | 指を離すと中央へ戻る（`"spring": false` で戻らない）。上と右が大きい値 |
| `slider` | `ch` `min` `max` `init` `spring` `dir`（`"h"`で横）`invert` | `spring: true` で離すと `init` に戻る |
| `button` | `ch` `on`（既定1）`off`（既定0）`text` | 押している間だけ `on` |
| `toggle` | `ch` `on` `off` `init` | 押すたびに切り替え |
| `adjuster` | `ch` `min` `max` `init` `step` | ＋／−で刻む（トリム調整向け） |
| `monitor` | `ch` `unit` `min` `max` | 機体から届いた値と推移を表示 |
| `label` | `text` | 説明文 |

共通で `label`（見出し）と `color`（例 `"#7fd6a4"`）が使えます。値は **0〜254**（255は「未受信」を表す予約値）、出力チャンネルは1パネルで重複不可です。

## 通信仕様（UGOKU Pad 互換）

- BLE サービス `4fafc201-1fb5-459e-8fcc-c5c9c331914b` / キャラクタリスティック `beb5483e-36e1-4688-b7f5-ea07361b26a8`
- 1パケット19バイト固定: `(ch, 値)` × 9組 ＋ XORチェックサム1バイト。空き枠は `0xFF`
- 50ms周期、変化したチャンネルだけを Write Without Response で送信
- 機体からの値は Notify で受信

本家アプリと違う点（どちらも既存のプログラムに影響しません）:

- **確定値を3回送る** — Write Without Response は届かなくても再送されないため、指を離した瞬間の「停止」が落ちると機体が動き続けます。同じ値を3周期ぶん送って防ぎます。
- **画面が裏に回る・閉じるときに中立値を送る** — 機体側は無通信を検知できないため、スティック・戻りスライダー・ボタンを中立にしてから離れます。
- **10チャンネル以上は周期をまたいで送る** — 同じ周期に2パケット送ると、機体が前のパケットを読み落とすことがあるためです。
- **接続直後に全ウィジェットの値を送る** — 画面と機体の状態をそろえます。

## 開発

ビルド不要の静的サイトです。

```sh
npm test            # 単体テスト（プロトコル・シミュレーター・記録・調整・入力割り当て。Node 22以降）
python -m http.server 8765   # http://localhost:8765 で確認
```

Web Bluetooth は `https://` か `localhost` でしか動きません。

| ファイル | 役割 |
|---|---|
| `js/protocol.js` | パケットの組み立て・解析、送信キュー |
| `js/ble.js` | Web Bluetooth 接続、再接続、50ms周期送信 |
| `js/widgets.js` | ジョイスティックなどの操作部品 |
| `js/inputs.js` | キーボード・ゲームパッド・傾きの入力と自動割り当て |
| `js/recorder.js` | 操作の記録と再生 |
| `js/robots.js` | 機体ごとの調整（反転・トリム） |
| `js/sim/` | シミュレーター（仮想ファーム・物理・対戦ルールとCPU・描画） |
| `sheet.html`, `js/sheet.js` | 機体別QRシートの印刷 |
| `manual.html` | 取扱説明書 |
| `js/panels.js` | プリセット、検証、URL共有、端末への保存 |
| `js/app.js` | 画面全体 |
| `sw.js` | オフライン対応（一度開けば電波が悪くても動く） |
| `js/editor.js` | 画面の上でのパネル編集 |
| `flash.html`, `js/flash.js`, `js/fwconfig.js` | ロボットへの書き込み（esptool-js）と、機体名の設定ブロック |
| `firmware/atom/` | PawPad 標準ファーム（PlatformIO）。`pio run` のあと `python merge.py` で `firmware/bin/` に書き込み用の1枚の .bin を作る |

## ライセンス・謝辞

- PawPad のコード: MIT License
- QRコード生成: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)（Kazuhiko Arase, MIT License）
- 書き込み: [esptool-js](https://github.com/espressif/esptool-js)（Espressif, Apache-2.0）、[web-serial-polyfill](https://github.com/google/web-serial-polyfill)（Google, Apache-2.0）
- 標準ファーム: [M5Unified](https://github.com/m5stack/M5Unified)（MIT）、[M5Stack-Avatar](https://github.com/meganetaaan/m5stack-avatar)（MIT）を使用。サーボのピンと混ぜ方はミニかわロボのサンプル MiniLeopard（MIT）に合わせています
- 通信方式は [UGOKU Lab](https://ugoku-lab.github.io/) の UGOKU Pad に基づきます。UGOKU Pad のコードは含んでいません。すばらしいアプリとライブラリに感謝します。
