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
    """Estimate a periodic grid only when actual low-frequency onsets support it.

    Missed beats are represented by ordinal gaps, not fabricated detected beats.
    A varying or sparse tempo deliberately stays unknown.
    """
    peaks = np.flatnonzero((kick > .3) & (kick > np.r_[0, kick[:-1]]))
    result = {"bpm": None, "phase": 0, "confidence": 0, "beats": [], "ordinals": []}
    if len(peaks) >= 5:
        gaps = np.diff(peaks) / FPS
        candidates = np.unique(np.round(gaps[(gaps >= .25) & (gaps <= 1.5)], 3))
        best = None
        for period in candidates:
            multiples = np.maximum(1, np.rint(gaps/period))
            good = (multiples <= 4) & (abs(gaps-period*multiples) <= period*.10)
            # Favor supported single-beat intervals over arbitrary subdivisions.
            coverage = float(np.mean(good))
            singles = float(np.mean(good & (multiples == 1)))
            score = coverage*.8 + singles*.2
            if best is None or score > best[0]:
                best = (score, coverage, singles, period, multiples, good)
        if best:
            score, coverage, singles, period, multiples, good = best
            result["confidence"] = round(score, 2)
            if coverage >= .88 and singles >= .55 and score >= .8:
                period = float(np.median(gaps[good]/multiples[good]))
                ordinal = np.r_[0, np.cumsum(np.maximum(1,np.rint(gaps/period))).astype(int)]
                result.update(bpm=round(60/period, 2), phase=float(peaks[0]/FPS),
                              beats=(peaks/FPS).tolist(), ordinals=ordinal.tolist())
    raw = np.array([np.mean(energy[i:i+FPS]) for i in range(0,len(energy),FPS)])
    peak = float(np.percentile(raw, 95)) if len(raw) else 0
    arc = np.clip(raw/max(peak, 1e-6), 0, 1)
    return result, np.round(arc, 4).tolist()


def classify_sections(arc, novelty=None, onset_density=None):
    """Conservative whole-track energy/texture segmentation.

    Labels identify observed musical roles, not a mandatory verse/drop template.
    For short, sparse or low-contrast music retain only the continuous envelope.
    """
    x = np.asarray(arc, dtype=float)
    n = len(x)
    fallback = {"confidence": 0., "mode": "energy", "sections": [],
                "envelope": np.round(x,4).tolist()}
    if n < 16 or not np.any(x > .04):
        return fallback
    # Symmetric filtering is deterministic at arbitrary source times.
    padded = np.pad(x, (2,2), mode="edge")
    smooth = np.convolve(padded, np.array([1.,2.,3.,2.,1.])/9, mode="valid")
    lo, hi = np.percentile(smooth, [15,85])
    contrast = float(hi-lo)
    if contrast < .24:
        return fallback
    level = np.clip((smooth-lo)/max(contrast,1e-6),0,1)
    texture = np.zeros(n) if novelty is None else np.asarray(novelty,dtype=float)
    density = np.zeros(n) if onset_density is None else np.asarray(onset_density,dtype=float)
    if len(texture)!=n or len(density)!=n:
        return fallback
    texture = np.clip(texture/max(float(np.percentile(texture,90)),1e-6),0,1)
    density = np.clip(density/max(float(np.percentile(density,90)),1e-6),0,1)
    activity = .80*level + .12*texture + .08*density
    # Infer roles from sustained evidence before/after a high-energy passage.
    # A track may contain repeated builds/climaxes, no breakdown, or no intro.
    labels = ["unknown"]*n
    strong = level >= .72
    for i in range(n):
        past = float(np.mean(level[max(0,i-5):i+1]))
        future = float(np.mean(level[i:min(n,i+6)]))
        high_before = bool(np.any(strong[:max(0,i-2)]))
        high_after = bool(np.any(strong[min(n,i+2):]))
        rising = future-past > .16
        falling = past-future > .16
        if level[i] >= .72 and (np.sum(strong[max(0,i-2):min(n,i+3)])>=3):
            labels[i] = "climax"
        elif i < min(n*.23, 24) and level[i]<.40 and not high_before and not rising:
            labels[i] = "intro"
        elif i >= n*.72 and level[i]<.45 and high_before and not high_after and not rising:
            labels[i] = "outro"
        elif rising and high_after and level[i]>.14:
            labels[i] = "build"
        elif level[i]<.43 and high_before and high_after:
            labels[i] = "breakdown"
        elif falling and high_before and high_after and level[i]<.65:
            labels[i] = "breakdown"
    # Isolated one-second labels aren't convincing sections.
    def runs(values):
        start=0
        for i in range(1,len(values)+1):
            if i==len(values) or values[i]!=values[start]:
                yield start,i,values[start]
                start=i
    for start,end,label in list(runs(labels)):
        if label!="unknown" and end-start<3:
            labels[start:end]=["unknown"]*(end-start)
    sections=[]
    for start,end,label in runs(labels):
        certainty = 0. if label=="unknown" else min(.99,.52+contrast*.30+(end-start)/n*.22)
        sections.append({"start":start,"end":end,"label":label,"confidence":round(certainty,2)})
    covered = sum(s["end"]-s["start"] for s in sections if s["label"]!="unknown")/n
    roles = {s["label"] for s in sections if s["label"]!="unknown"}
    confidence = min(.99, .50*covered+.50*contrast)
    if covered<.45 or len(roles)<2 or confidence<.45:
        fallback["confidence"]=round(confidence,2)
        return fallback
    # Blend semantic role targets with measured energy, retaining unknown regions.
    target={"intro":.23,"build":.67,"climax":1.,"breakdown":.35,"outro":.24}
    envelope=np.array([.65*activity[i]+.35*target[label] if label in target else smooth[i]
                       for i,label in enumerate(labels)])
    envelope=np.convolve(np.pad(envelope,(2,2),mode="edge"),np.array([1.,2.,3.,2.,1.])/9,mode="valid")
    return {"confidence":round(confidence,2),"mode":"sections","sections":sections,
            "envelope":np.round(np.clip(envelope,0,1),4).tolist()}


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
    changes=np.mean(np.abs(np.diff(levels,axis=0,prepend=levels[:1])),axis=1)
    novelty=[float(np.mean(changes[i:i+FPS])) for i in range(0,len(changes),FPS)]
    density=[float(np.mean(kick[i:i+FPS]>.3)) for i in range(0,len(kick),FPS)]
    musical_arc=classify_sections(arc,novelty,density)
    return {"fps": FPS, "duration": duration, "tempo": tempo, "arc": arc, "musicalArc": musical_arc,
            "frames": np.rint(np.clip(result, 0, 1) * 255).astype(np.uint8).tolist()}


def analyze_file(path):
    return analyze(decode_audio(path))
