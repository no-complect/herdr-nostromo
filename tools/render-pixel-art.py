"""Bake the MU/TH/UR instrument sprites. Requires Pillow and resvg on PATH."""

import math
from pathlib import Path
import random
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
CONSOLE = ROOT / "mods/muthur-console"
AGENTS = ROOT / "mods/muthur-agents"
ARTWORK = ROOT / "tools/artwork"
NEAREST = Image.Resampling.NEAREST
GREEN = ("#1d452f", "#357345", "#4fa357", "#80dc7a", "#b7ffaf", "#d7ffd0")
PHOSPHORS = {
    "claude": ("#4a3022", "#825334", "#b46d42", "#eaa366", "#ffd098", "#ffe5c7"),
    "antigravity": ("#352644", "#664583", "#9460b7", "#c190ee", "#e6bbff", "#f6e0ff"),
    "grok": ("#1c3843", "#325e71", "#5489a1", "#80bacf", "#b9eafa", "#e0f9ff"),
    "agent-error": ("#491e23", "#7e3437", "#b64c49", "#ee7462", "#ffac8b", "#ffdfc8"),
    "agent-blocked": ("#49231b", "#793821", "#b34d2c", "#ff7847", "#ffac84", "#ffdfca"),
}


def raster(source, size, staging):
    if source.suffix == ".svg":
        baked = staging / "master.png"
        subprocess.run(["resvg", "--zoom", "3", str(source), str(baked)], check=True)
        source = baked
    with Image.open(source) as im:
        return im.convert("RGBA").resize(size, Image.Resampling.LANCZOS)


def save_sprite(image, dest, scale=4):
    dest.parent.mkdir(parents=True, exist_ok=True)
    image.resize((image.width * scale, image.height * scale), NEAREST).save(dest, optimize=True)


def phosphor(source, dest, size, staging):
    # Quantise emitted light, including the halo, on a transparent background.
    im = raster(source, size, staging)
    luminous = ImageChops.multiply(im.convert("L"), im.getchannel("A"))
    colors = (None, *PHOSPHORS.get(source.stem, GREEN))
    pixels = Image.new("RGBA", size)
    draw = ImageDraw.Draw(pixels)
    for i, value in enumerate(luminous.tobytes()):
        level = sum(value >= step for step in (9, 28, 61, 100, 147, 205))
        if level:
            draw.point((i % im.width, i // im.width), fill=colors[level])
    save_sprite(pixels, dest)


def chart_sprites(staging):
    out = AGENTS / "pixels"
    size = 16
    im = raster(ARTWORK / "fix.svg", (size, size), staging)
    light = ImageChops.multiply(im.convert("L"), im.getchannel("A"))
    colors = ["#214934", "#398253", "#66b674", "#abf4a6"]
    ink = Image.new("RGBA", im.size)
    brush = ImageDraw.Draw(ink)
    for i, v in enumerate(light.tobytes()):
        level = sum(v >= t for t in (9, 34, 72, 127))
        if level:
            brush.point((i % size, i // size), fill=colors[level - 1])
    save_sprite(ink, out / "fix.png")

    scope_plate(out / "orbit.png")
    star_systems(out / "star-systems.png")
    star_band(out / "star-band.png")

    # A broken three-cell corner with a square of dim phosphor at either tip.
    lock = Image.new("RGBA", (19, 19))
    brush = ImageDraw.Draw(lock)
    for right in (False, True):
        for bottom in (False, True):
            for x, y, color in [
                (2, 1, "#4d855f"),
                (3, 1, "#98d59d"),
                (1, 2, "#83bd88"),
                (2, 2, "#acdfa9"),
                (1, 3, "#86c28d"),
                (5, 1, "#3f7054"),
            ]:
                brush.point((18 - x if right else x, 18 - y if bottom else y), fill=color)
    save_sprite(lock, out / "lock.png")


def scope_plate(dest):
    # The tile covers 14 by 24 grid cells at a fixed logical scale.
    width, height = 504, 864
    plate = Image.new("RGB", (width, height), "#09171f")
    grid = Image.new("L", plate.size)
    brush = ImageDraw.Draw(grid)
    for x in range(18, width, 36):
        brush.line((x, 0, x, height), fill=201)
    for y in range(18, height, 36):
        brush.line((0, y, width, y), fill=201)
        for x in range(18, width, 36):
            brush.point((x, y), fill=255)
    plate.paste("#285267", (0, 0, width, height), grid.filter(ImageFilter.GaussianBlur(2.6)))
    plate.paste("#37667d", (0, 0, width, height), grid.filter(ImageFilter.GaussianBlur(0.86)))

    # The scanlines sit below the star field and the live contact markers.
    scanlines = Image.new("L", (width, height))
    scan_brush = ImageDraw.Draw(scanlines)
    for y in range(3, height, 4):
        scan_brush.line((0, y, width, y), fill=64)
    plate.paste("#060f17", (0, 0, width, height), scanlines)
    save_sprite(plate, dest, scale=2)


def wrapped_blur(image, radius, vertical=True):
    width, height = image.size
    margin = math.ceil(radius * 4)
    top = margin if vertical else 0
    expanded = Image.new(image.mode, (width + 2 * margin, height + 2 * top))
    for dx in (-width, 0, width):
        for dy in (-height, 0, height) if vertical else (0,):
            expanded.paste(image, (margin + dx, top + dy))
    return expanded.filter(ImageFilter.GaussianBlur(radius)).crop(
        (margin, top, margin + width, top + height)
    )


def wrapped_centers(value, span, radius):
    yield value
    if value < radius:
        yield value + span
    if value + radius >= span:
        yield value - span


def star_systems(dest):
    width, height = 700, 1200
    # The same irregular field supplies the blue haze and weights star placement.
    knots = [
        (52, 106, 70, 38, -0.53, 0.80),
        (167, 114, 59, 24, 0.42, 0.53),
        (320, 76, 48, 28, -0.24, 0.53),
        (402, 184, 57, 44, 0.61, 1.00),
        (262, 276, 62, 39, -0.47, 0.65),
        (99, 345, 57, 35, 0.28, 0.82),
        (153, 433, 57, 33, -0.41, 0.70),
        (334, 416, 64, 41, 0.33, 0.76),
        (381, 532, 69, 36, -0.44, 0.69),
        (96, 586, 79, 36, -0.29, 0.60),
        (254, 670, 75, 40, 0.25, 0.50),
        (92, 768, 55, 40, -0.33, 0.42),
        (380, 792, 69, 38, 0.40, 0.49),
        (235, 896, 65, 34, -0.33, 0.38),
        (563, 130, 73, 37, 0.35, 0.63),
        (581, 459, 60, 48, -0.61, 0.72),
        (541, 695, 71, 38, 0.53, 0.56),
        (605, 956, 65, 36, -0.28, 0.48),
        (374, 1081, 81, 40, 0.46, 0.56),
        (82, 1114, 65, 29, -0.29, 0.45),
    ]
    density = []
    for y in range(height):
        for x in range(width):
            clouds = 0
            for cx, cy, span, depth, tilt, strength in knots:
                dx = (x - cx + width / 2) % width - width / 2
                dy = (y - cy - dx * tilt + height / 2) % height - height / 2
                clouds += strength * math.exp(-0.5 * ((dx / span) ** 2 + (dy / depth) ** 2))
            # Dark lanes break up the field across the full height of the glass.
            angle = x * math.tau / width
            lane = (y - 245 - 46 * math.sin(angle)) / 19
            lower_lane = (y - 624 + 54 * math.sin(angle + 0.5)) / 22
            gap = math.exp(-0.5 * lane**2) + math.exp(-0.5 * lower_lane**2)
            density.append(min(1, clouds) * (1 - 0.65 * gap))

    stars = Image.new("RGBA", (width, height), (103, 152, 185, 0))
    draw = ImageDraw.Draw(stars)
    bloom = Image.new("L", stars.size)
    halos = ImageDraw.Draw(bloom)
    rng = random.Random(6621)
    shimmer = random.Random(4123)
    masks = [Image.new("L", stars.size) for _ in range(4)]
    glints = [ImageDraw.Draw(mask) for mask in masks]

    def star(x, y, alpha, size=1, core=False):
        color = (149, 192, 215) if core else (103, 152, 185)
        radius = size + 5 if core else size
        glint = shimmer.choice(glints) if core and (size >= 4 or shimmer.random() < 0.23) else None
        for sx in wrapped_centers(x, width, radius):
            for sy in wrapped_centers(y, height, radius):
                draw.rectangle((sx, sy, sx + size - 1, sy + size - 1), fill=(*color, alpha))
                if core:
                    halos.ellipse(
                        (sx - radius, sy - radius, sx + radius, sy + radius),
                        fill=round(alpha * 0.58),
                    )
                if glint is not None:
                    inner = size + 3
                    glint.ellipse(
                        (sx - inner, sy - inner, sx + inner, sy + inner), fill=round(alpha * 0.32)
                    )

    for _ in range(4300):
        star(rng.randrange(width), rng.randrange(height), rng.randint(33, 102))
    for index in rng.choices(range(len(density)), weights=density, k=9600):
        y, x = divmod(index, width)
        size = rng.choices((1, 2, 3), weights=(72, 25, 3))[0]
        star(x, y, rng.randint(58, 127 + 12 * size), size)
    for index in rng.choices(range(len(density)), weights=density, k=81):
        y, x = divmod(index, width)
        star(x, y, rng.randint(150, 205), rng.choice((2, 2, 3)), core=True)
    for x, y, size in [
        (71, 106, 5),
        (325, 83, 4),
        (393, 171, 5),
        (277, 271, 4),
        (87, 330, 6),
        (155, 433, 5),
        (339, 417, 5),
        (393, 530, 4),
        (86, 592, 4),
        (266, 664, 4),
        (374, 785, 5),
    ]:
        star(x, y, 228, size, core=True)

    opacity = Image.frombytes("L", stars.size, bytes(round(value * 55) for value in density))
    sky = Image.new("RGBA", stars.size, (36, 77, 108))
    sky.putalpha(opacity)
    glow = Image.new("RGBA", stars.size, (57, 110, 156))
    glow.putalpha(wrapped_blur(bloom, 5.1))
    sky.alpha_composite(glow)
    sky.alpha_composite(Image.blend(stars, wrapped_blur(stars, 0.88), 0.65))
    save_sprite(sky, dest, scale=2)

    # Keep the haze and most stars steady. Only a few existing stars get extra light.
    for index, mask in enumerate(masks, 1):
        light = Image.new("RGBA", stars.size, (103, 152, 185))
        light.putalpha(wrapped_blur(mask, 3.4))
        light.resize((504, 864), Image.Resampling.LANCZOS).save(
            dest.with_stem(f"{dest.stem}-glow-{index}"), optimize=True
        )


def star_band(dest):
    def center(x):
        phase = math.tau * (x - 310) / 768
        return 68 + 10 * (1 - math.cos(phase)) + 3 * math.sin(phase)

    lanes = [(-30, 2.4, 3), (-19, 3.6, 4), (-7, 2.1, 7), (3, 2.8, 5), (15, 3.9, 6), (28, 3.1, 3)]
    debris_belt(dest, (768, 136), center, lanes, 1597, 9200)


def debris_belt(dest, size, center, lanes, seed, grains):
    width, height = size
    rng = random.Random(seed)
    particles = Image.new("RGBA", size, (111, 154, 154, 0))
    brush = ImageDraw.Draw(particles)
    haze = Image.new("L", size)
    vapor = ImageDraw.Draw(haze)
    tones = [(83, 124, 130), (117, 155, 155), (156, 183, 174), (193, 208, 190)]
    offsets, depths, weights = zip(*lanes)

    for offset, depth, weight in lanes:
        points = [
            (x, round(center(x) + offset + 1.5 * math.sin(3 * math.tau * x / width + offset)))
            for x in range(width)
        ]
        vapor.line(points, fill=12 + 4 * weight, width=math.ceil(depth * 3))

    for lane in rng.choices(range(len(lanes)), weights, k=grains):
        x = rng.randrange(width)
        offset, depth = offsets[lane], depths[lane]
        # Patchy concentrations and clear gaps keep the braids visible.
        phase = math.tau * x / width
        if rng.random() < 0.21 * (1 + math.sin(4 * phase + lane * 1.8)):
            continue
        y = round(center(x) + offset + 1.5 * math.sin(3 * phase + offset) + rng.gauss(0, depth))
        if not 0 <= y < height:
            continue
        tone = rng.choices(tones, weights=(49, 37, 12, 2))[0]
        alpha = rng.randint(32, 144)
        if rng.random() < 0.075:
            for sx in wrapped_centers(x, width, 2):
                brush.polygon(
                    [(sx - 1, y), (sx, y - 1), (sx + 2, y), (sx + 1, y + 1)], fill=(*tone, alpha)
                )
                brush.point((sx, y - 1), fill=(*tones[2], alpha))
        else:
            brush.point((x, y), fill=(*tone, alpha))

    ring = Image.new("RGBA", size, (65, 107, 117))
    ring.putalpha(wrapped_blur(haze, 4.2, vertical=False))
    ring.alpha_composite(Image.blend(particles, wrapped_blur(particles, 0.7, vertical=False), 0.45))
    save_sprite(ring, dest, scale=2)


def glass():
    with Image.open(ARTWORK / "tube-glass.png") as src:
        face = src.convert("RGB").resize((960, 544), Image.Resampling.BILINEAR)

    pixels = face.load()
    xs = [(2 * x / (face.width - 1) - 1) ** 2 for x in range(face.width)]
    for y in range(face.height):
        v = 2 * y / (face.height - 1) - 1
        scanline = (0, 1, 7, 2)[y % 4]
        for x, u_squared in enumerate(xs):
            vignette = max(0.20, 1 - 0.39 * (u_squared + v * v))
            glow = math.exp(-1.62 * u_squared - 1.35 * (v + 0.08) ** 2)
            r, g, b = pixels[x, y]
            pixels[x, y] = (
                round(1 + 0.55 * r * vignette + 8 * glow),
                round(4 + 0.50 * g * vignette + (31 - scanline) * glow),
                round(2 + 0.42 * b * vignette + (11 - 0.5 * scanline) * glow),
            )
    face.save(CONSOLE / "pixels/phosphor-glass.png", optimize=True)


# The ring bed and drifting particles share logical coordinates.
RING_WIDTH = 896
RING_HEIGHT = 220
DRIFT_TOP = 116
DRIFT_HEIGHT = 96


def ring_center(x):
    phase = math.tau * (x / RING_WIDTH - 0.5)
    return 149 + 13 * (1 - math.cos(phase)) - 7 * math.sin(phase) + 3 * math.sin(phase * 2)


def indexed_film(size, colors):
    frame = Image.new("P", size)
    channels = [int(color[i : i + 2], 16) for color in colors for i in (0, 2, 4)]
    frame.putpalette(channels + [0] * (768 - len(channels)))
    return frame


def save_film(frames, dest, duration):
    frames[0].save(
        dest,
        save_all=True,
        append_images=frames[1:],
        duration=duration,
        loop=0,
        transparency=0,
        disposal=2,
        optimize=False,
    )


def working_activity(dest):
    blank = indexed_film((14, 14), ["000000", "0a1a13", "4d8259", "34503b", GREEN[4][1:]])
    frames = []
    for lit_lines in (4, 3, 2, 1):
        frame = blank.copy()
        pen = ImageDraw.Draw(frame)
        pen.rectangle((1, 1, 12, 12), fill=1, outline=2)
        for index, y in enumerate((3, 5, 8, 10)):
            pen.line((3, y, 10, y), fill=4 if index < lit_lines else 3)
        frames.append(frame.resize((56, 56), NEAREST))
    save_film(frames, dest, [260, 170, 170, 220])


def ring_movie(out):
    rng = random.Random(6614)
    lanes = [(-18, 3.1, 3), (-9, 2.2, 5), (-1, 3.0, 7), (8, 2.5, 4), (18, 3.3, 3)]
    size = (RING_WIDTH, RING_HEIGHT)
    debris_belt(out / "ring-bed.png", size, ring_center, lanes, 7715, 13800)
    blank = indexed_film(
        (RING_WIDTH, DRIFT_HEIGHT),
        ["000000", "1a3039", "29454c", "3e6064", "5a7878", "78918b", "a9b8a7"],
    )
    drifters = [
        (
            rng.randrange(RING_WIDTH),
            rng.choice(lanes)[0],
            rng.random(),
            rng.uniform(9, 35),
            rng.choices((1, 2, 3), weights=(6, 4, 1))[0],
        )
        for _ in range(224)
    ]
    frames = []
    for index in range(80):
        frame = blank.copy()
        brush = ImageDraw.Draw(frame)
        phase = index / 80
        for start, lane, offset, travel, size in drifters:
            t = (phase + offset) % 1
            shine = min(1, t / 0.14, (1 - t) / 0.2)
            x = round(start + travel * t) % RING_WIDTH
            wave = 3 * math.tau * x / RING_WIDTH + lane + t * math.tau
            y = round(ring_center(x) + lane + 1.5 * math.sin(wave)) - DRIFT_TOP
            level = round(5 * shine)
            if level == 0:
                continue
            brush.point((x, y), fill=level)
            if size > 1:
                for dx in range(-1, size):
                    brush.point(((x + dx) % RING_WIDTH, y + 1), fill=max(1, level - 1))
                brush.point(((x + 1) % RING_WIDTH, y), fill=min(6, level + 1))
        frames.append(frame)
    save_film(frames, out / "ring.gif", 100)


def blur_sprite(sprite, radius):
    premultiplied = sprite.convert("RGBa")
    channels = [band.filter(ImageFilter.GaussianBlur(radius)) for band in premultiplied.split()]
    return Image.merge("RGBa", channels).convert("RGBA")


def orbit_body_sprites(out):
    planets = (
        (127, 181, 198),
        (151, 171, 139),
        (147, 160, 188),
        (135, 176, 169),
        (166, 153, 129),
        (161, 183, 191),
    )
    moons = ((153, 191, 179), (160, 175, 193))
    for name, colors, size, radius in (("planet", planets, 18, 6.9), ("moon", moons, 10, 3.2)):
        for index, rgb in enumerate(colors):
            gas = name == "planet" and index >= 3
            surface = Image.new("RGBA", (size, size))
            for y in range(size):
                for x in range(size):
                    sx = (x + 0.5 - size / 2) / radius
                    sy = (y + 0.5 - size / 2) / (radius * (0.91 if gas else 1))
                    distance = sx * sx + sy * sy
                    if distance > 1:
                        continue
                    z = math.sqrt(1 - distance)
                    light = max(0, -0.53 * sx - 0.43 * sy + 0.73 * z)
                    if gas:
                        texture = 0.115 * math.sin((sy + 0.09 * sx - 0.14 * z) * 13)
                    else:
                        texture = (
                            0.035 * math.sin((sx + 0.7 * sy + z) * (7 + index))
                            if name == "planet"
                            else 0
                        )
                    shade = round(max(0.25, 0.35 + 0.62 * light + texture) * 7) / 7
                    color = tuple(min(255, round(channel * shade)) for channel in rgb)
                    surface.putpixel((x, y), (*color, 255))
            glow = Image.new("RGBA", surface.size, rgb)
            alpha = surface.getchannel("A").filter(
                ImageFilter.GaussianBlur(1.45 if name == "planet" else 1.0)
            )
            glow.putalpha(alpha.point(lambda value: round(value * 0.37)))
            glow.alpha_composite(blur_sprite(surface, 0.52))
            save_sprite(glow, out / f"{name}-{index}.png", scale=4)


def orbit_depth_sprites(out):
    bodies = [f"planet-{i}" for i in range(6)] + [f"moon-{i}" for i in range(2)]
    for name in bodies:
        with Image.open(out / f"{name}.png") as source:
            sprite = source.convert("RGBA")
        for index, radius in enumerate((2.2, 4.0), 1):
            # Blur premultiplied colors so transparent edges keep their hue.
            soft = blur_sprite(sprite, radius)
            soft.save(out / f"{name}-depth-{index}.png", optimize=True)


def main():
    with TemporaryDirectory() as directory:
        staging = Path(directory)
        chart_sprites(staging)
        for source in sorted((ARTWORK / "providers").glob("*.svg")):
            phosphor(
                source, AGENTS / "pixels/providers" / (source.stem + ".png"), (22, 22), staging
            )
        for source in sorted((ARTWORK / "glyphs").glob("*.svg")):
            phosphor(source, CONSOLE / "pixels/glyphs" / (source.stem + ".png"), (15, 15), staging)
    glass()
    ring_movie(AGENTS / "pixels")
    working_activity(AGENTS / "pixels/activity-working.gif")
    orbit_body_sprites(AGENTS / "pixels")
    orbit_depth_sprites(AGENTS / "pixels")


if __name__ == "__main__":
    main()
