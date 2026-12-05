"""Rebuild the Nostromo console's two mono arcade cues with Python and ffmpeg."""

import math
from pathlib import Path
import struct
import subprocess


RATE = 44100
BLIP_DURATION = 0.19
TRILL_ONSET_INTERVAL = 0.05375
OUTPUT = Path(__file__).resolve().parents[1] / "mods/muthur-console/sounds"


def notification_blip(semitones=0):
    samples = []
    phase = 0.0
    pitch = 2 ** (semitones / 12)
    for i in range(round(RATE * BLIP_DURATION)):
        t = i / RATE
        frequency = (784 if t < 0.044 else 1175) * pitch
        phase += math.tau * frequency / RATE
        wave = math.sin(phase) + 0.17 * math.sin(3 * phase) + 0.06 * math.sin(5 * phase)
        level = 0.22 * math.exp(-11 * t)
        edge = min(1, t / 0.003, (BLIP_DURATION - t) / 0.016)
        samples.append(round(32767 * edge * (level * wave)))
    return samples


def alert_trill(blip):
    samples = blip + [0] * round(2 * RATE * TRILL_ONSET_INTERVAL)
    for step in (1, 2):
        offset = round(step * RATE * TRILL_ONSET_INTERVAL)
        for index, sample in enumerate(notification_blip(7 * step), start=offset):
            samples[index] += sample
    return samples


def render(name, samples):
    pcm = struct.pack(f"<{len(samples)}h", *samples)
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "s16le",
            "-ar",
            str(RATE),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "96k",
            str(OUTPUT / (name + ".mp3")),
        ],
        input=pcm,
        check=True,
    )


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    blip = notification_blip()
    render("blip", blip)
    render("zap", alert_trill(blip))
