"""ビルドしたファームを、書き込み画面用の1枚の .bin（0番地から書く）にまとめる。

使い方（firmware/atom で）:
    pio run
    pio pkg exec -p tool-esptoolpy -- python merge.py
    （または platformio の python で  python merge.py）
出力: ../bin/pawpad-atom-esp32.bin, ../bin/pawpad-atom-esp32s3.bin
"""
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE.parent / 'bin'
ESPTOOL = pathlib.Path.home() / '.platformio' / 'packages' / 'tool-esptoolpy' / 'esptool.py'

TARGETS = {
    # env: (チップ, ブートローダーの番地, 出力名)
    'atom': ('esp32', 0x1000, 'pawpad-atom-esp32.bin'),
    'atoms3': ('esp32s3', 0x0, 'pawpad-atom-esp32s3.bin'),
}


def main():
    OUT.mkdir(exist_ok=True)
    for env, (chip, boot, name) in TARGETS.items():
        build = HERE / '.pio' / 'build' / env
        cmd = [
            sys.executable, str(ESPTOOL), '--chip', chip, 'merge_bin', '-o', str(OUT / name),
            hex(boot), str(build / 'bootloader.bin'),
            '0x8000', str(build / 'partitions.bin'),
            '0x10000', str(build / 'firmware.bin'),
        ]
        subprocess.run(cmd, check=True)
        print(f'{name}: {(OUT / name).stat().st_size} bytes')


if __name__ == '__main__':
    main()
