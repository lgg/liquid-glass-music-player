"""Deterministic, time-indexed audio features shared by preview and export."""
import math
import subprocess
from pathlib import Path

import numpy as np

RATE = 24000
FPS = 60
HOP = RATE // FPS
FFT = 2048
BANDS = 24
MAX_SECONDS = 20 * 60


def decode_audio(path: Path) -> np.ndarray:
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path),
         "-map", "0:a:0", "-vn", "-ac", "1", "-ar", str(RATE),
         "-t", str(MAX_SECONDS + 1), "-f", "f32le", "pipe:1"],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180,
    )
    samples = np.frombuffer(result.stdout, dtype="<f4")
    if not len(samples) or len(samples) > MAX_SECONDS * RATE:
        raise ValueError("Choose an audio file up to 20 minutes long.")
    return np.clip(np.nan_to_num(samples), -1, 1)


def normalized(values):
    ceiling = np.percentile(values, 95, axis=0)
    return np.clip(values / np.maximum(ceiling, 1e-5), 0, 1)


def rhythm(kick, energy):
    """Conservative periodicity estimate from actual onset times, not a forced BPM."""
    peaks = np.flatnonzero((kick > .3) & (kick > np.r_[0, kick[:-1]]))
    result = {"bpm": None, "phase": 0, "confidence": 0, "beats": []}
    if len(peaks) >= 5:
        gaps = np.diff(peaks) / FPS
        period = float(np.median(gaps))
        if .25 <= period <= 1.5:
            error = np.abs(gaps-period)/period
            confidence = float(np.mean(error < .10))
            if confidence >= .75:
                result.update(bpm=round(60/period, 2), phase=float(peaks[0]/FPS),
                              confidence=round(confidence, 2), beats=(peaks/FPS).tolist())
    # One sample per second, preserving the whole track's musical arc.
    raw = np.array([np.mean(energy[i:i+FPS]) for i in range(0,len(energy),FPS)])
    peak = float(np.percentile(raw, 95)) if len(raw) else 0
    arc = np.clip(raw/max(peak, 1e-6), 0, 1)
    return result, np.round(arc, 4).tolist()


def analyze(samples):
    """Return one feature row per 1/60s; row = kick, bass, mid, treble, 24 bands."""
    duration = len(samples) / RATE
    count = max(1, math.ceil(len(samples) / HOP) + 1)
    padded = np.pad(samples, (FFT // 2, FFT // 2 + HOP))
    frames = np.lib.stride_tricks.sliding_window_view(padded, FFT)[::HOP][:count]
    frequencies = np.fft.rfftfreq(FFT, 1 / RATE)
    edges = np.geomspace(35, 11500, BANDS + 1)
    masks = [(frequencies >= a) & (frequencies < b)
             for a, b in zip(edges, edges[1:])]
    masks = [m if m.any() else frequencies == frequencies[np.argmin(abs(frequencies - a))]
             for m, a in zip(masks, edges)]
    broad = [(frequencies >= a) & (frequencies < b)
             for a, b in [(35, 160), (160, 2000), (2000, 11500)]]
    energy = np.zeros((len(frames), len(broad) + BANDS), dtype=np.float32)
    window = np.hanning(FFT)
    for start in range(0, len(frames), 512):
        spectrum = np.abs(np.fft.rfft(frames[start:start + 512] * window, axis=1)) / FFT
        energy[start:start + len(spectrum)] = np.stack(
            [np.sqrt(np.mean(spectrum[:, mask] ** 2, axis=1)) for mask in broad + masks], axis=1)
    levels = normalized(energy)
    # Positive low-frequency flux, adaptive to the track, with an attack/decay envelope.
    low = np.log1p(energy[:, 0] * 1000)
    flux = np.maximum(0, np.diff(low, prepend=0))
    floor = max(float(np.percentile(flux, 85)) * 0.65, 0.015)
    kick = np.zeros(len(frames), dtype=np.float32)
    last = -FPS
    for i, attack in enumerate(flux):
        kick[i] = kick[i - 1] * 0.86 if i else 0
        if attack > floor and levels[i, 0] > 0.15 and i - last >= 9:
            kick[i] = min(1.0, max(0.35, float(attack / (floor * 3))))
            last = i
    # Gentle smoothing of frequency bands, preserving transients.
    for i in range(1, len(levels)):
        levels[i] = np.maximum(levels[i], levels[i - 1] * 0.77)
    # Downsample the actual time-domain waveform (32 signed peaks per frame).
    wave = np.empty((len(frames), 32), dtype=np.float32)
    reference = max(float(np.percentile(np.abs(samples), 99)), 1e-5)
    for start in range(0, len(frames), 512):
        chunks = frames[start:start + 512].reshape(-1, 32, FFT // 32)
        peaks = np.take_along_axis(chunks, np.argmax(np.abs(chunks), axis=2, keepdims=True), axis=2)[..., 0]
        wave[start:start + len(peaks)] = (np.clip(peaks / reference, -1, 1) + 1) / 2
    result = np.column_stack((kick, levels, wave))
    tempo, arc = rhythm(kick, np.mean(energy[:, :3], axis=1))
    return {"fps": FPS, "duration": duration, "tempo": tempo, "arc": arc,
            "frames": np.rint(np.clip(result, 0, 1) * 255).astype(np.uint8).tolist()}


def analyze_file(path):
    return analyze(decode_audio(path))
