# PawPad 標準ファーム（Atom系・UGOKU Pad 互換）

PawPad の「ロボットに書き込む」（`flash.html`）で書き込むファームのソースです。

- 対応: ATOM Lite / Matrix / Echo（`env:atom`, ESP32）、AtomS3 / AtomS3 Lite / AtomS3R（`env:atoms3`, ESP32-S3）
- 受け取るチャンネル: ch1＝旋回、ch2＝前後、ch3＝アーム（値 2〜254、まんなか 128）。PawPad のミニかわロボのプリセットと同じ
- 車輪には (前後 ± 左右) / 2 を出す。サーボのピンとパルス幅はミニかわロボのサンプル MiniLeopard と同じ
  - ATOM: G22・G19（車輪）、G23・G33（アーム。左右対称に動く）
  - AtomS3 系: G5・G6（車輪）、G7・G8（アーム）
- 受信が 0.5 秒とだえるか、切断されると止まる
- 画面のある AtomS3 / AtomS3R は M5Stack-Avatar の顔、LED の機種は色で状態を出す

## 機体名

`pawcfg` 区画（0xE000、4KB）に書き込み画面が書く。形は `js/fwconfig.js` と同じ:

| 位置 | 中身 |
|---|---|
| 0〜7 | `PAWCFG1\0` |
| 8〜 | 機体名（英数字と `-` `_`、\0 終わり） |

無いときは `MiniKawa-XXXX`（Bluetooth の MAC の下4桁）。

## ビルド

```sh
cd firmware/atom
pio run
python merge.py      # ../bin/pawpad-atom-esp32.bin と ../bin/pawpad-atom-esp32s3.bin（0番地から書く1枚の .bin）
```

`partitions.csv` は ASCII だけで書く（PlatformIO が Windows の文字コードで読むため）。

MIT License
