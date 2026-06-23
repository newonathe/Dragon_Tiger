#!/usr/bin/env python3
"""Authoring-time icon generator for Dragon Tiger Companion.

STANDARD-LIBRARY ONLY (zlib + struct). This is a DEV/BUILD tool, not a runtime
dependency: it emits static PNG files that are committed to the repo. The app
itself ships zero third-party runtime dependencies, as required by the contract.

Design: a dark coin split on the anti-diagonal into Dragon (warm red) and Tiger
(gold), with a thin divider. The motif is centered so the 512 "maskable" variant
survives a circular crop (safe zone). Run:  python tools/make_icons.py
"""
import struct
import zlib
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "icons")

BG = (15, 17, 21)        # #0f1115
DRAGON = (255, 90, 77)   # #ff5a4d
TIGER = (255, 193, 7)    # #ffc107
DIVIDER = (244, 246, 251)  # near-white


def write_png(path, width, height, pixels):
    """pixels: flat bytearray of RGBA, length width*height*4."""
    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # filter type 0 (None) per scanline
        raw.extend(pixels[y * stride:(y + 1) * stride])

    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # 8-bit RGBA
    idat = zlib.compress(bytes(raw), 9)
    png = sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def render(size, safe_ratio):
    """safe_ratio: fraction of half-size used for the coin radius (smaller => more
    padding for maskable crops)."""
    px = bytearray(size * size * 4)
    cx = cy = (size - 1) / 2.0
    radius = (size / 2.0) * safe_ratio
    divider_w = max(1.5, size * 0.018)
    for y in range(size):
        for x in range(size):
            dx = x - cx
            dy = y - cy
            dist = (dx * dx + dy * dy) ** 0.5
            if dist <= radius:
                # anti-diagonal split: signed distance to line x + y = size
                line = (x + y) - size
                if abs(line) < divider_w:
                    r, g, b = DIVIDER
                elif line < 0:
                    r, g, b = DRAGON
                else:
                    r, g, b = TIGER
            else:
                r, g, b = BG
            i = (y * size + x) * 4
            px[i] = r
            px[i + 1] = g
            px[i + 2] = b
            px[i + 3] = 255
    return px


def main():
    os.makedirs(OUT, exist_ok=True)
    targets = [
        ("icon-192.png", 192, 0.92),
        ("icon-512.png", 512, 0.92),
        ("icon-512-maskable.png", 512, 0.66),  # tighter safe zone for circular masks
        ("apple-touch-icon-180.png", 180, 0.92),
    ]
    for name, size, safe in targets:
        write_png(os.path.join(OUT, name), size, size, render(size, safe))
        print("wrote", name)


if __name__ == "__main__":
    main()
