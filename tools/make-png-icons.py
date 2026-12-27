#!/usr/bin/env python3
"""Generate PNG icons for the Media Grab extension (stdlib only).

Renders the same artwork as ``icons/icon.svg``: a dark rounded square
(#0b0f0c, diagonal gradient from #121a13), a subtle border, a soft neon
glow, a neon green ring and a neon green arrow pointing down.

Only ``math``, ``struct``, ``zlib`` and ``pathlib`` are used. Each output
pixel is sampled 4x4 times (4x supersampling) and box-filtered down, so
the edges stay smooth at 48 / 96 / 128 px.

Usage:
    python tools/make-png-icons.py
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

# ── Настройки рендера ────────────────────────────────────────────────────

SIZES = (48, 96, 128)
SUPERSAMPLE = 4
CANVAS = 128.0  # координатное пространство artwork (совпадает с icon.svg)

# Палитра
BG_TOP_LEFT = (0x12, 0x1A, 0x13)
BG_BOTTOM_RIGHT = (0x0B, 0x0F, 0x0C)
BORDER_COLOR = (0x22, 0x30, 0x26)
GLOW_COLOR = (0x39, 0xFF, 0x14)
RING_STOPS = (
    (0.0, (0x7D, 0xFF, 0x5F)),
    (0.55, (0x39, 0xFF, 0x14)),
    (1.0, (0x1A, 0xA8, 0x0C)),
)
ARROW_STOPS = (
    (0.0, (0x9D, 0xFF, 0x7F)),
    (0.45, (0x39, 0xFF, 0x14)),
    (1.0, (0x23, 0xC7, 0x0E)),
)

# Геометрия (в единицах 128×128)
CENTER = 64.0
BG_HALF = 64.0
BG_RADIUS = 28.0
BORDER_HALF = 61.0
BORDER_RADIUS = 25.0
BORDER_HALF_WIDTH = 1.0
RING_RADIUS = 46.0
RING_HALF_WIDTH = 3.0
GLOW_CENTER = (64.0, 56.0)
GLOW_RADIUS = 74.0
ARROW_HALO = 6.0
ARROW_TOP = 34.0
ARROW_BOTTOM = 95.5
ARROW = (
    (55.0, 34.0),
    (73.0, 34.0),
    (73.0, 64.0),
    (86.5, 64.0),
    (64.0, 95.5),
    (41.5, 64.0),
    (55.0, 64.0),
)


# ── Вспомогательные функции ──────────────────────────────────────────────


def clamp(value: float, low: float, high: float) -> float:
    if value < low:
        return low
    if value > high:
        return high
    return value


def mix(a, b, t: float):
    return (
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    )


def gradient(stops, t: float):
    t = clamp(t, 0.0, 1.0)
    last = len(stops) - 1
    for i in range(last):
        t0, c0 = stops[i]
        t1, c1 = stops[i + 1]
        if t <= t1 or i == last - 1:
            if t1 <= t0:
                return c1
            return mix(c0, c1, clamp((t - t0) / (t1 - t0), 0.0, 1.0))
    return stops[-1][1]


def sd_round_rect(px: float, py: float, cx: float, cy: float, half: float, radius: float) -> float:
    """Signed distance to an axis-aligned rounded square."""
    dx = abs(px - cx) - (half - radius)
    dy = abs(py - cy) - (half - radius)
    ox = dx if dx > 0.0 else 0.0
    oy = dy if dy > 0.0 else 0.0
    inner = dx if dx > dy else dy
    if inner > 0.0:
        inner = 0.0
    return math.hypot(ox, oy) + inner - radius


def polygon_distance(px: float, py: float, points):
    """Returns (unsigned distance, inside?) for a simple polygon."""
    count = len(points)
    inside = False
    best = float("inf")
    for i in range(count):
        x1, y1 = points[i]
        x2, y2 = points[(i + 1) % count]
        if (y1 > py) != (y2 > py):
            x_cross = x1 + (py - y1) * (x2 - x1) / (y2 - y1)
            if px < x_cross:
                inside = not inside
        dx = x2 - x1
        dy = y2 - y1
        len_sq = dx * dx + dy * dy
        if len_sq <= 0.0:
            dist_sq = (px - x1) ** 2 + (py - y1) ** 2
        else:
            t = clamp(((px - x1) * dx + (py - y1) * dy) / len_sq, 0.0, 1.0)
            qx = x1 + t * dx
            qy = y1 + t * dy
            dist_sq = (px - qx) ** 2 + (py - qy) ** 2
        if dist_sq < best:
            best = dist_sq
    dist = math.sqrt(best)
    return (-dist if inside else dist), inside


def over(dst, src):
    """Straight-alpha compositing: src over dst. Colors in 0..255 floats, alpha 0..1."""
    sr, sg, sb, sa = src
    if sa <= 0.0:
        return dst
    dr, dg, db, da = dst
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-9:
        return (0.0, 0.0, 0.0, 0.0)
    weight = da * (1.0 - sa)
    return (
        (sr * sa + dr * weight) / out_a,
        (sg * sa + dg * weight) / out_a,
        (sb * sa + db * weight) / out_a,
        out_a,
    )


# ── Сэмплирование artwork ────────────────────────────────────────────────


def sample(px: float, py: float):
    """Returns (r, g, b, a) for a point in 128×128 space (colors 0..255, alpha 0..1)."""
    # 1. Фон: тёмный скруглённый квадрат с диагональным градиентом
    if sd_round_rect(px, py, CENTER, CENTER, BG_HALF, BG_RADIUS) > 0.0:
        return (0.0, 0.0, 0.0, 0.0)

    t = clamp((px + py) / (2.0 * CANVAS), 0.0, 1.0)
    color = mix(BG_TOP_LEFT, BG_BOTTOM_RIGHT, t)
    out = (float(color[0]), float(color[1]), float(color[2]), 1.0)

    # 2. Тонкая внутренняя рамка
    if abs(sd_round_rect(px, py, CENTER, CENTER, BORDER_HALF, BORDER_RADIUS)) <= BORDER_HALF_WIDTH:
        out = over(out, (float(BORDER_COLOR[0]), float(BORDER_COLOR[1]), float(BORDER_COLOR[2]), 0.9))

    # 3. Мягкое радиальное свечение
    glow_dist = math.hypot(px - GLOW_CENTER[0], py - GLOW_CENTER[1])
    glow_t = clamp(1.0 - glow_dist / GLOW_RADIUS, 0.0, 1.0)
    glow_alpha = 0.34 * glow_t * glow_t
    if glow_alpha > 0.0:
        out = over(out, (float(GLOW_COLOR[0]), float(GLOW_COLOR[1]), float(GLOW_COLOR[2]), glow_alpha))

    # 4. Неоновое кольцо
    ring_dist = math.hypot(px - CENTER, py - CENTER)
    if abs(ring_dist - RING_RADIUS) <= RING_HALF_WIDTH:
        u = clamp(((px - 18.0) + (py - 18.0)) / (2.0 * 92.0), 0.0, 1.0)
        ring_color = gradient(RING_STOPS, u)
        out = over(out, (float(ring_color[0]), float(ring_color[1]), float(ring_color[2]), 1.0))

    # 5–6. Стрелка: ореол свечения + заливка
    arrow_dist, inside = polygon_distance(px, py, ARROW)
    if not inside and arrow_dist <= ARROW_HALO:
        halo_t = 1.0 - max(arrow_dist, 0.0) / ARROW_HALO
        halo_alpha = 0.45 * halo_t * halo_t
        if halo_alpha > 0.0:
            out = over(out, (float(GLOW_COLOR[0]), float(GLOW_COLOR[1]), float(GLOW_COLOR[2]), halo_alpha))
    if inside:
        arrow_t = clamp((py - ARROW_TOP) / (ARROW_BOTTOM - ARROW_TOP), 0.0, 1.0)
        arrow_color = gradient(ARROW_STOPS, arrow_t)
        out = over(out, (float(arrow_color[0]), float(arrow_color[1]), float(arrow_color[2]), 1.0))

    return out


# ── Растеризация и PNG ───────────────────────────────────────────────────


def render_rgba(size: int) -> bytes:
    """Renders a size×size RGBA image with SUPERSAMPLE×SUPERSAMPLE subsamples per pixel."""
    ss = SUPERSAMPLE
    render_size = size * ss
    step = CANVAS / render_size
    samples = ss * ss
    rows = bytearray()

    for y in range(size):
        rows.append(0)  # filter type 0 (None)
        base_y = y * ss
        for x in range(size):
            base_x = x * ss
            sum_r = 0.0
            sum_g = 0.0
            sum_b = 0.0
            sum_a = 0.0
            for sy in range(ss):
                py = (base_y + sy + 0.5) * step
                for sx in range(ss):
                    px = (base_x + sx + 0.5) * step
                    r, g, b, a = sample(px, py)
                    if a > 0.0:
                        sum_r += r * a
                        sum_g += g * a
                        sum_b += b * a
                        sum_a += a
            alpha = sum_a / samples
            if sum_a > 0.0:
                red = sum_r / sum_a
                green = sum_g / sum_a
                blue = sum_b / sum_a
            else:
                red = green = blue = 0.0
            rows.append(int(clamp(red + 0.5, 0.0, 255.0)))
            rows.append(int(clamp(green + 0.5, 0.0, 255.0)))
            rows.append(int(clamp(blue + 0.5, 0.0, 255.0)))
            rows.append(int(clamp(alpha * 255.0 + 0.5, 0.0, 255.0)))

    return bytes(rows)


def png_chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def write_png(path: Path, size: int, raw_scanlines: bytes) -> None:
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    idat = zlib.compress(raw_scanlines, 9)
    payload = (
        signature
        + png_chunk(b"IHDR", ihdr)
        + png_chunk(b"sRGB", b"\x00")
        + png_chunk(b"IDAT", idat)
        + png_chunk(b"IEND", b"")
    )
    path.write_bytes(payload)


def read_png_header(path: Path):
    """Verifies the PNG signature and returns (width, height, bit_depth, color_type)."""
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path.name}: bad PNG signature")
    length = struct.unpack(">I", data[8:12])[0]
    tag = data[12:16]
    if tag != b"IHDR" or length != 13:
        raise ValueError(f"{path.name}: missing IHDR")
    width, height, bit_depth, color_type = struct.unpack(">IIBB", data[16:26])
    return width, height, bit_depth, color_type


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    out_dir = root / "icons"
    out_dir.mkdir(parents=True, exist_ok=True)

    for size in SIZES:
        raw = render_rgba(size)
        path = out_dir / f"icon-{size}.png"
        write_png(path, size, raw)
        width, height, bit_depth, color_type = read_png_header(path)
        if (width, height) != (size, size) or bit_depth != 8 or color_type != 6:
            raise SystemExit(f"unexpected PNG header in {path.name}: {width}x{height}, depth {bit_depth}, type {color_type}")
        print(f"{path.name}: {width}x{height} RGBA, {path.stat().st_size} bytes")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
