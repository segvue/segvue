"""Draws the placeholder SegVue icon (ascending bars on a rounded square) as PNGs.

Run: python3 scripts/gen-icons.py
"""
import pathlib
import struct
import zlib

BG = (37, 99, 235)  # blue
FG = (255, 255, 255)


def pixel(x: float, y: float) -> tuple[int, int, int, int]:
    # Coordinates in 0..1. Rounded square with radius 0.2.
    r = 0.2
    cx = min(max(x, r), 1 - r)
    cy = min(max(y, r), 1 - r)
    if (x - cx) ** 2 + (y - cy) ** 2 > r * r:
        return (0, 0, 0, 0)
    # Four ascending bars, like a bitrate ladder.
    bars = [(0.16, 0.30, 0.62), (0.34, 0.48, 0.48), (0.52, 0.66, 0.34), (0.70, 0.84, 0.20)]
    for x0, x1, top in bars:
        if x0 <= x < x1 and top <= y < 0.82:
            return (*FG, 255)
    return (*BG, 255)


def png(size: int) -> bytes:
    ss = 4  # supersampling
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    p = pixel((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
                    for i in range(4):
                        acc[i] += p[i]
            n = ss * ss
            a = acc[3] / n
            if a == 0:
                row += bytes(4)
            else:
                # un-premultiply colour by coverage
                row += bytes([round(acc[i] / n * 255 / a) if a else 0 for i in range(3)] + [round(a)])
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def main() -> None:
    out = pathlib.Path(__file__).resolve().parent.parent / "public" / "icon"
    out.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        (out / f"{size}.png").write_bytes(png(size))
        print(f"wrote icon/{size}.png")


if __name__ == "__main__":
    main()
