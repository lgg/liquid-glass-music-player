"""Shared settings schema, system font inventory, and portable stylesheet defaults."""
import base64
import hashlib
import io
import math
import os
import re
import sys
from functools import lru_cache
from pathlib import Path

from fontTools.ttLib import TTCollection, TTFont

# Fields feed the studio UI and the server-side export validator.
def enum(label, default, options):
    return {"label": label, "type": "select", "default": default, "options": options}


def slider(label, default, low, high, step=1, unit="%"):
    return {"label": label, "type": "range", "default": default, "min": low, "max": high,
            "step": step, "unit": unit}


def color(label, default):
    return {"label": label, "type": "color", "default": default}


def boolean(label, default):
    return {"label": label, "type": "checkbox", "default": default}


FIT = [("cover", "Cover — fill square"), ("fit", "Fit — show entire image"),
       ("stretch", "Stretch"), ("original", "Original pixels")]
H_ALIGN = [("left", "Left"), ("center", "Center"), ("right", "Right")]
V_ALIGN = [("top", "Top"), ("center", "Center"), ("bottom", "Bottom")]
TEXT_GROUP = {}
for key, label, weight, text_color, opacity in (
    ("title", "Title", 600, "#f9f8fb", 100),
    ("artist", "Artist", 400, "#efeBF6", 83),
    ("time", "Timestamps", 400, "#f6f2fc", 90),
):
    TEXT_GROUP[key + "Font"] = {"label": label + " font", "type": "font", "default": "Arial"}
    if key != "time":  # Timestamps retain their 10–500% control in Layout.
        TEXT_GROUP[key + "Scale"] = slider(label + " size", 100, 10, 500)
    TEXT_GROUP[key + "Weight"] = enum(label + " weight", str(weight),
                                      [(str(n), str(n)) for n in range(100, 1000, 100)])
    TEXT_GROUP[key + "Color"] = color(label + " color", text_color.lower())
    TEXT_GROUP[key + "Opacity"] = slider(label + " opacity", opacity, 0, 100)
    TEXT_GROUP[key + "Spacing"] = slider(label + " letter spacing", 0, -20, 50)
NEW_EFFECTS = {
    "bgRibbons": "Light Ribbons", "bgCaustics": "Liquid Caustics",
    "bgRings": "Pulse Rings", "bgVelvet": "Velvet Flow",
    "bgTrails": "Particle Trails", "bgSweep": "Light Sweep",
}
BLENDS = [("source-over", "Normal"), ("screen", "Screen"), ("lighter", "Add"),
          ("soft-light", "Soft Light"), ("overlay", "Overlay"), ("lighten", "Lighten")]
SOURCES = [("legacy", "Original response"), ("bass", "Bass"), ("mid", "Mids"),
           ("high", "Highs"), ("full", "Full spectrum"), ("kick", "Kick / onset"),
           ("beat", "Beat grid"), ("static", "Static / no audio")]
for key in ("title", "artist", "time"):
    TEXT_GROUP[key+"Italic"] = boolean(key.title()+" italic", False)
    TEXT_GROUP[key+"Underline"] = boolean(key.title()+" underline", False)
    TEXT_GROUP[key+"Strike"] = boolean(key.title()+" strikethrough", False)

GROUPS = {
    "Cover": {
        "coverFit": enum("Image fit", "cover", FIT),
        "coverAlignX": enum("Horizontal anchor", "center", H_ALIGN),
        "coverAlignY": enum("Vertical anchor", "center", V_ALIGN),
        "coverZoom": slider("Zoom", 100, 10, 300),
        "coverOffsetX": slider("Horizontal offset", 0, -100, 100),
        "coverOffsetY": slider("Vertical offset", 0, -100, 100),
    },
    "Typography": TEXT_GROUP,
    "Liquid Glass": {
        "showCard": boolean("Show glass card", True),
        "glassMode": enum("Glass material", "classic", [("classic", "Classic"), ("refract", "Optical refraction")]),
        "cardScale": slider("Card scale", 100, 10, 250),
        "cardX": slider("Card horizontal offset", 0, -100, 100),
        "cardY": slider("Card vertical offset", 0, -100, 100),
        "coverSize": slider("Artwork size", 100, 10, 200),
        "cardRadius": slider("Card corner radius", 3.5, 0, 50, .1),
        "coverRadius": slider("Cover corner radius", 2.3, 0, 50, .1),
        "cardOpacity": slider("Glass opacity", 100, 0, 100),
        "glassBlur": slider("Glass blur", 0, 0, 100),
        "refraction": slider("Refraction strength", 65, 0, 100),
        "borderWidth": slider("Border thickness", 100, 0, 500),
        "borderOpacity": slider("Border opacity", 23, 0, 100),
        "cardPadding": slider("Inner padding", 100, 0, 200),
    },
    "Progress Bar": {
        "showProgress": boolean("Show progress bar", True),
        "barColor": color("Filled color", "#faf8ff"),
        "barTrackColor": color("Remaining color", "#ffffff"),
        "barWidth": slider("Width", 100, 10, 200),
        "barThickness": slider("Thickness", 100, 10, 500),
        "barOpacity": slider("Opacity", 100, 0, 100),
        "barTrackOpacity": slider("Remaining opacity", 28, 0, 100),
        "barRadius": slider("Corner roundness", 100, 0, 100),
    },
    "Background": {
        "backgroundSource": enum("Background source", "cover", [("cover","Blurred cover"), ("black","Black"), ("solid","Solid color"), ("gradient","Gradient"), ("image","Custom image"), ("video","Video")]),
        "backgroundColor": color("Primary color", "#14131c"),
        "backgroundColor2": color("Secondary color", "#101018"),
        "backgroundFit": enum("Background image fit", "cover", FIT),
        "backgroundBlur": slider("Blur", 19, 0, 60, 1, "px"),
        "backgroundBrightness": slider("Brightness", 74, 0, 200),
        "backgroundSaturation": slider("Saturation", 120, 0, 300),
        "backgroundZoom": slider("Zoom", 109, 50, 250),
        "backgroundOpacity": slider("Opacity", 100, 0, 100),
    },
    "Export": {
        "resolution": enum("Resolution", "1080", [("1080","Full HD"), ("2160","4K"), ("custom","Custom")]),
        "quality": enum("Video quality", "high", [("draft","Small file"), ("high","High"), ("maximum","Maximum")]),
        "encoder": enum("H.264 encoding", "cpu", [("cpu","CPU — libx264"), ("auto","Auto — NVIDIA if supported"), ("nvidia","NVIDIA NVENC (CPU fallback)")]),
    },
}
GROUPS["Liquid Glass"].update({
    "alignX": enum("Content horizontal alignment", "original", [("original", "Original"), *H_ALIGN]),
    "alignY": enum("Content vertical alignment", "original", [("original", "Original"), *V_ALIGN]),
    "lensThickness": slider("Lens thickness", 100, 0, 200),
    "edgeHighlight": slider("Optical edge highlight", 0, 0, 100),
    "chromatic": slider("Chromatic aberration", 0, 0, 100),
    "magnification": slider("Magnification", 100, 0, 200),
    "fresnel": slider("Edge reflectance", 0, 0, 100),
})
GROUPS["Background"].update({
    "backgroundAlignX": enum("Horizontal anchor", "center", H_ALIGN),
    "backgroundAlignY": enum("Vertical anchor", "center", V_ALIGN),
    "backgroundOffsetX": slider("Horizontal position", 0, -100, 100),
    "backgroundOffsetY": slider("Vertical position", 0, -100, 100),
    "videoLoop": boolean("Loop video", True),
    "videoSpeed": slider("Video speed", 100, 10, 300),
    "videoOffset": slider("Video source offset", 0, 0, 1200, .1, "s"),
})
GROUPS["Audio Response"] = {
    "beatMode": enum("Tempo", "auto", [("auto","Automatic"), ("manual","Manual")]),
    "bpm": slider("Manual BPM", 120, 40, 240, .1, ""),
    "beatPhase": slider("Beat phase offset", 0, -10, 10, .01, "s"),
    "dynamicsAmount": slider("Auto Dynamics amount", 0, 0, 100),
    "dynamicsSmoothness": slider("Dynamics smoothness", 60, 0, 100),
}
GROUPS["Presentation"] = {
    "visualFadeIn": slider("Visual fade in", 0, 0, 30, .1, "s"),
    "visualFadeOut": slider("Visual fade out", 0, 0, 30, .1, "s"),
    "audioFadeIn": slider("Audio fade in", 0, 0, 30, .1, "s"),
    "audioFadeOut": slider("Audio fade out", 0, 0, 30, .1, "s"),
    "progressReference": enum("Progress time", "track", [("track","Original track"), ("clip","Selected clip")]),
    "markMode": enum("Signature / logo", "off", [("off","Off"), ("text","Text"), ("image","Image")]),
    "markText": {"label":"Signature", "type":"text", "default":""},
    "markFont": {"label":"Signature font", "type":"font", "default":"Arial"},
    "markWeight": enum("Signature weight", "400", [(str(n),str(n)) for n in range(100,1000,100)]),
    "markItalic": boolean("Signature italic", False),
    "markUnderline": boolean("Signature underline", False),
    "markStrike": boolean("Signature strikethrough", False),
    "markSpacing": slider("Signature spacing", 0, -20, 50),
    "markColor": color("Signature color", "#ffffff"),
    "markSize": slider("Signature size", 5, 1, 50),
    "markOpacity": slider("Signature opacity", 80, 0, 100),
    "markX": slider("Signature horizontal anchor", 90, 0, 100),
    "markY": slider("Signature vertical anchor", 90, 0, 100),
}
GROUPS["Export"].update({
    "customWidth": slider("Custom width", 1080, 128, 4096, 2, "px"),
    "customHeight": slider("Custom height", 1920, 128, 4096, 2, "px"),
    "transport": enum("Frame transport", "jpeg", [("jpeg","Fast JPEG"), ("png","Lossless PNG")]),
    "opticsBackend": enum("Optical sampling", "auto", [("auto","Auto — measured CPU / GPU"), ("cpu","Canvas CPU"), ("gpu","WebGL2 — CPU fallback")]),
})
for key, label in NEW_EFFECTS.items():
    GROUPS[label] = {
        key+"Opacity": slider("Opacity", 70, 0, 100),
        key+"Palette": enum("Palette", "cover", [("cover","Cover palette"), ("custom","Custom")]),
        key+"Color": color("Custom color", "#e7b6a0"),
        key+"Speed": slider("Speed", 40, 0, 200),
        key+"Scale": slider("Scale", 100, 20, 250),
        key+"Blend": enum("Blend", "screen", BLENDS),
    }
ALL_REACTIVE = ("pulse", "glow", "ripple", "waveform", "spectrum", "coverLight", "shimmer",
                "coverRipple", "coverMotion", "bgPulse", "bgLight", "bgRipple", "bgMotion",
                "bgShimmer", "bgBokeh", "bgRays", *NEW_EFFECTS)
for key in ALL_REACTIVE:
    group = GROUPS.setdefault(NEW_EFFECTS.get(key, "Response · "+key), {})
    group.update({
        key+"Source": enum("Audio source", "bass" if key=="bgRings" else "full" if key in NEW_EFFECTS else "legacy", SOURCES),
        key+"Sensitivity": slider("Sensitivity", 100, 0, 200),
        key+"Attack": slider("Attack", 0, 0, 1000, 10, "ms"),
        key+"Release": slider("Release", 100, 0, 2000, 10, "ms"),
        key+"Minimum": slider("Minimum response", 0, 0, 100),
        key+"Maximum": slider("Maximum response", 100, 0, 100),
        key+"Division": enum("Beat division", "1", [(str(n), "Every "+str(n)+" beat(s)") for n in (1,2,4,8)]),
    })

for key in ("glow", "bgLight", "bgShimmer", "bgBokeh", "bgRays", "coverLight", "shimmer"):
    group = GROUPS["Response · "+key]
    group[key+"Blend"] = enum("Blend", "screen" if key in ("coverLight","shimmer") else "source-over", BLENDS)
    group[key+"Opacity"] = slider("Opacity", 100, 0, 100)

FIELDS = {key: value for group in GROUPS.values() for key, value in group.items()}
BACKGROUND_EFFECTS = ("bgPulse", "bgLight", "bgRipple", "bgMotion", "bgShimmer", "bgBokeh", "bgRays", *NEW_EFFECTS)


@lru_cache(maxsize=1)
def font_inventory():
    roots = []
    home = Path.home()
    if sys.platform == "win32":
        roots = [Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts",
                 Path(os.environ.get("LOCALAPPDATA", str(home))) / "Microsoft/Windows/Fonts"]
    elif sys.platform == "darwin":
        roots = [Path("/System/Library/Fonts"), Path("/Library/Fonts"), home / "Library/Fonts"]
    else:
        roots = [Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), home / ".fonts",
                 home / ".local/share/fonts", Path(os.environ.get("XDG_DATA_HOME", str(home / ".local/share"))) / "fonts"]
    faces = {}
    def add(font, path, index):
        name = font["name"].getBestFamilyName()
        os2 = font.get("OS/2")
        if not name or os2 is None or os2.fsType & (2 | 4 | 256 | 512):
            return  # Do not redistribute restricted/preview-only or bitmap-only faces.
        faces.setdefault(name, []).append((str(path), index, os2.usWeightClass, bool(os2.fsSelection & 1)))
    seen = set()
    for folder in roots:
        if not folder.is_dir():
            continue
        for path in folder.rglob("*"):
            if path.suffix.lower() not in (".ttf", ".otf", ".ttc", ".otc") or path in seen:
                continue
            seen.add(path)
            try:
                if path.suffix.lower() in (".ttc", ".otc"):
                    collection = TTCollection(path, lazy=True)
                    try:
                        for index, font in enumerate(collection.fonts):
                            add(font, path, index)
                    finally:
                        collection.close()
                else:
                    with TTFont(path, lazy=True) as font:
                        add(font, path, -1)
            except Exception:
                # A damaged or inaccessible installed font must not break the studio.
                continue
    return faces


def system_fonts():
    return sorted(set(font_inventory()) | {"Arial", "sans-serif", "serif", "monospace"}, key=str.casefold)


@lru_cache(maxsize=12)
def font_bytes(path, index):
    with TTFont(path, fontNumber=index, lazy=False) as font:
        stream = io.BytesIO()
        font.save(stream)
    data = stream.getvalue()
    if len(data) > 24 * 1024**2:
        raise ValueError("Font exceeds the 24 MiB embedding limit.")
    return "LG-" + hashlib.sha256(data).hexdigest()[:20], base64.b64encode(data).decode("ascii")


def font_manifest(design):
    faces = font_inventory()
    manifest = {}
    warnings = []
    for key in ("title", "artist", "time", "mark"):
        family = design.get(key+"Font", "Arial")
        weight = int(design.get(key+"Weight", 400))
        italic = bool(design.get(key+"Italic", False))
        order = [family] + (["Consolas", "DejaVu Sans Mono"] if family == "monospace" else
                              ["Times New Roman", "DejaVu Serif"] if family == "serif" else [])
        order += ["Arial", "Liberation Sans", "DejaVu Sans", *sorted(faces)]
        for candidate in dict.fromkeys(order):
            options = sorted(faces.get(candidate, []), key=lambda f:(f[3]!=italic, abs(f[2]-weight), f[0], f[1]))
            for path, index, _, _ in options:
                try:
                    alias, data = font_bytes(path,index)
                    manifest[key] = {"alias":alias,"data":data,"family":family,"weight":str(weight),"italic":italic}
                    if candidate != family and family not in ("sans-serif","serif","monospace"):
                        warnings.append(f"Font '{family}' cannot be embedded. Using {candidate}.")
                    break
                except Exception:
                    continue
            if key in manifest:
                break
        if key not in manifest:
            warnings.append(f"No embeddable font available for {family}; browser fallback may differ.")
    return {"faces":manifest,"warnings":warnings}



def normalize_design(raw):
    if not isinstance(raw, dict):
        raise ValueError("Invalid design settings.")
    normalized, warnings = {}, []
    for key, spec in FIELDS.items():
        value = raw.get(key, spec["default"])
        typ = spec["type"]
        if typ == "range":
            if isinstance(value, bool):
                raise ValueError(f"Invalid {key}.")
            try:
                value = float(value)
            except (TypeError, ValueError, OverflowError):
                raise ValueError(f"Invalid {key}.") from None
            if not math.isfinite(value) or not spec["min"] <= value <= spec["max"]:
                raise ValueError(f"Invalid {key}.")
        elif typ == "select":
            if value not in [v for v, _ in spec["options"]]:
                raise ValueError(f"Invalid {key}.")
        elif typ == "color":
            if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                raise ValueError(f"Invalid {key}.")
        elif typ == "checkbox":
            if type(value) is not bool:
                raise ValueError(f"Invalid {key}.")
        elif typ == "text":
            if not isinstance(value, str) or len(value) > 150:
                raise ValueError(f"Invalid {key}.")
        elif typ == "font":
            if not isinstance(value, str) or len(value) > 160:
                raise ValueError(f"Invalid {key}.")
            if value not in system_fonts():
                warnings.append(f"Font '{value}' is unavailable. Using Arial.")
                value = "Arial"
        normalized[key] = value
    if normalized["resolution"] == "custom":
        w, h = normalized["customWidth"], normalized["customHeight"]
        if w % 2 or h % 2 or w*h > 4096*2160:
            raise ValueError("Custom dimensions must be even and at most 8,847,360 pixels.")
    for key in ALL_REACTIVE:
        if normalized[key+"Minimum"] > normalized[key+"Maximum"]:
            raise ValueError(f"Invalid response range for {key}.")
    return normalized, warnings
