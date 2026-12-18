"""Shared settings schema, system font inventory, and portable stylesheet defaults."""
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
        "backgroundSource": enum("Background source", "cover", [("cover","Blurred cover"), ("black","Black"), ("solid","Solid color"), ("gradient","Gradient"), ("image","Custom image")]),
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
        "resolution": enum("Resolution", "1080", [("1080","Full HD"), ("2160","4K")]),
        "quality": enum("Video quality", "high", [("draft","Small file"), ("high","High"), ("maximum","Maximum")]),
        "encoder": enum("H.264 encoding", "cpu", [("cpu","CPU — libx264"), ("auto","Auto — NVIDIA if supported"), ("nvidia","NVIDIA NVENC (CPU fallback)")]),
    },
}
FIELDS = {key: value for group in GROUPS.values() for key, value in group.items()}
BACKGROUND_EFFECTS = ("bgPulse", "bgLight", "bgRipple", "bgMotion", "bgShimmer", "bgBokeh", "bgRays")


@lru_cache(maxsize=1)
def system_fonts():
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
    families = {"Arial", "sans-serif", "serif", "monospace"}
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
                        for font in collection.fonts:
                            name = font["name"].getBestFamilyName()
                            if name:
                                families.add(name)
                    finally:
                        collection.close()
                else:
                    with TTFont(path, lazy=True) as font:
                        name = font["name"].getBestFamilyName()
                        if name:
                            families.add(name)
            except Exception:
                # A damaged or inaccessible installed font must not break the studio.
                continue
    return sorted(families, key=str.casefold)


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
        elif typ == "font":
            if not isinstance(value, str) or len(value) > 160:
                raise ValueError(f"Invalid {key}.")
            if value not in system_fonts():
                warnings.append(f"Font '{value}' is unavailable. Using Arial.")
                value = "Arial"
        normalized[key] = value
    return normalized, warnings
