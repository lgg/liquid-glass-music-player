"""Local-first Liquid Glass player and offline video studio."""
import base64
import hashlib
import re
import binascii
import json
import math
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path

from flask import Flask, abort, jsonify, render_template, request, send_from_directory, url_for

from analysis import MAX_SECONDS, analyze_file
from render import FORMATS, Cancelled, render_video
from settings import GROUPS, FIELDS, BACKGROUND_EFFECTS, NEW_EFFECTS, normalize_design, system_fonts, font_manifest

app = Flask(__name__)
app.config.update(MAX_CONTENT_LENGTH=300 * 1024 * 1024,
                  DATA_DIR=Path(os.environ.get("LIQUID_GLASS_DATA", Path(__file__).parent / "data")),
                  PROJECT_TTL=24 * 3600)
LOCK = threading.RLock()
JOBS = {}
ACTIVE_UPLOADS = set()
EFFECTS = ("pulse", "glow", "ripple", "waveform", "spectrum",
           "coverLight", "shimmer", "coverRipple", "coverMotion", *BACKGROUND_EFFECTS)
# These are the controls the built-in visual presets temporarily override.
PRESET_MANAGED = tuple(key for key in FIELDS if key in ("glassMode", "edgeHighlight", "fresnel", "backgroundSource")
                       or any(key.startswith(effect) and key != effect for effect in EFFECTS))
COVER_POSITIONS = ("coverTop", "coverCenter", "coverBottom")
TEXT_POSITIONS = ("original", "above", *COVER_POSITIONS)
PROGRESS_POSITIONS = ("original", "belowCover", *COVER_POSITIONS)
WAVEFORM_POSITIONS = ("underTitle", "center", "aboveProgress", *COVER_POSITIONS)
MEDIA = {"audio.opus": "audio/ogg", "cover.png": "image/png", "background.png": "image/png", "analysis.json": "application/json"}


def root():
    folder = Path(app.config["DATA_DIR"]).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def project_path(project_id):
    try:
        if uuid.UUID(hex=project_id).hex != project_id:
            abort(404)
    except ValueError:
        abort(404)
    path = root() / project_id
    if not (path / "metadata.json").is_file():
        abort(404)
    os.utime(path, None)
    return path


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def ffmpeg(*args, timeout=180):
    return subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *map(str, args)],
                          check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=timeout)


def probe(path):
    result = subprocess.run(["ffprobe", "-v", "error", "-show_format", "-show_streams",
                             "-of", "json", str(path)], check=True,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    data = json.loads(result.stdout)
    stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if not stream:
        raise ValueError("The selected file has no audio stream.")
    fmt = data.get("format", {})
    tags = {**{k.lower(): v for k, v in fmt.get("tags", {}).items()},
            **{k.lower(): v for k, v in stream.get("tags", {}).items()}}
    try:
        duration = float(stream.get("duration") or fmt.get("duration", 0))
    except (ValueError, TypeError):
        duration = float(fmt.get("duration", 0))
    if not math.isfinite(duration) or not 0 < duration <= MAX_SECONDS:
        raise ValueError("Choose an audio file up to 20 minutes long.")
    return {"title": str(tags.get("title", "Unknown Title"))[:150],
            "artist": str(tags.get("artist", "Unknown Artist"))[:150],
            "duration": duration,
            "has_cover": False}


def extract_cover(source, destination):
    ffmpeg("-i", source, "-map", "0:v:0", "-frames:v", "1",
           "-vf", "scale=1600:1600:force_original_aspect_ratio=decrease",
           "-c:v", "png", "-threads", "1", "-update", "1", destination, timeout=60)
    if not destination.is_file() or not destination.stat().st_size:
        raise ValueError("Could not decode the cover image.")


def cleanup_old_projects():
    cutoff = time.time() - app.config["PROJECT_TTL"]
    with LOCK:
        for directory in root().iterdir():
            if not directory.is_dir() or directory.is_symlink():
                continue
            try:
                if uuid.UUID(hex=directory.name).hex != directory.name:
                    continue
                job = JOBS.get(directory.name)
                if directory.name in ACTIVE_UPLOADS or (job and job["state"] in ("queued", "rendering", "cancelling")):
                    continue
                if directory.stat().st_mtime < cutoff and not (directory / "draft.json").exists():
                    shutil.rmtree(directory, ignore_errors=True)
                    JOBS.pop(directory.name, None)
            except (ValueError, OSError):
                continue
        cleanup_assets()


def project_info(project_id, path):
    return {**read_json(path / "metadata.json"), "id": project_id,
            "audio_url": url_for("media", project_id=project_id, name="audio.opus"),
            "cover_url": (url_for("media", project_id=project_id, name="cover.png")
                          if (path / "cover.png").exists() else None),
            "background_url": (url_for("media", project_id=project_id, name="background.png") if (path / "background.png").exists() else None),
            "analysis_url": (url_for("media", project_id=project_id, name="analysis.json")
                             if (path / "analysis.json").exists() else None)}


@app.errorhandler(413)
def too_large(_):
    return jsonify(error="File is too large (300 MB maximum)."), 413


@app.get("/")
def index():
    return render_template("index.html")


@app.post("/upload")
def upload():
    file = request.files.get("file")
    mode = request.form.get("mode", "player")
    if not file or not file.filename or mode not in ("player", "studio"):
        return jsonify(error="Select an audio or video file and a mode."), 400
    cleanup_old_projects()
    project_id = uuid.uuid4().hex
    path = root() / project_id
    path.mkdir()
    try:
        original = path / "original"
        file.save(original)
        metadata = probe(original)
        if metadata["title"] == "Unknown Title":
            metadata["title"] = Path(file.filename.replace("\\", "/")).stem[:150] or "Unknown Title"
        try:
            extract_cover(original, path / "cover.png")
            metadata["has_cover"] = True
        except (subprocess.SubprocessError, ValueError):
            (path / "cover.png").unlink(missing_ok=True)
        ffmpeg("-i", original, "-map", "0:a:0", "-vn", "-c:a", "libopus",
               "-b:a", "192k", "-ac", "2", path / "audio.opus")
        if mode == "studio":
            started = time.perf_counter()
            analysis = analyze_file(original)
            metadata["analysis_seconds"] = time.perf_counter()-started
            metadata["duration"] = analysis["duration"]
            write_json(path / "analysis.json", analysis)
        else:
            # Player does not need the large original or audio analysis.
            original.unlink()
        metadata["mode"] = mode
        write_json(path / "metadata.json", metadata)
        return jsonify({"url": url_for(mode, project_id=project_id), "project_id": project_id})
    except (subprocess.SubprocessError, OSError, ValueError) as exc:
        shutil.rmtree(path, ignore_errors=True)
        app.logger.warning("Upload failed: %s", exc)
        msg = str(exc) if isinstance(exc, ValueError) else "Cannot process this file. Check its format and FFmpeg installation."
        return jsonify(error=msg), 400


@app.get("/player/<project_id>")
def player(project_id):
    path = project_path(project_id)
    return render_template("player.html", project=project_info(project_id, path))


@app.get("/studio/<project_id>")
def studio(project_id):
    path = project_path(project_id)
    if not (path / "analysis.json").exists():
        abort(404)
    return render_template("studio.html", project=project_info(project_id, path), settings_groups=GROUPS, fonts=system_fonts(), new_effects=NEW_EFFECTS)


@app.get("/media/<project_id>/<name>")
def media(project_id, name):
    if name not in MEDIA:
        abort(404)
    return send_from_directory(project_path(project_id), name, mimetype=MEDIA[name], max_age=0)


@app.post("/api/projects/<project_id>/cover")
def cover(project_id):
    return replace_image(project_id, "cover")


@app.post("/api/projects/<project_id>/background")
def background(project_id):
    return replace_image(project_id, "background")


def replace_image(project_id, kind):
    path = project_path(project_id)
    file = request.files.get(kind)
    if not file or not file.filename or not (path / "analysis.json").exists():
        return jsonify(error="Choose a cover image."), 400
    with LOCK:
        job = JOBS.get(project_id)
        if job and job["state"] in ("queued", "rendering", "cancelling"):
            return jsonify(error="Wait until export finishes."), 409
        source = path / (kind + "-input")
        dest = path / (kind + "-new.png")
        try:
            file.save(source)
            if source.stat().st_size > 25 * 1024 * 1024:
                raise ValueError("Cover images must be under 25 MB.")
            extract_cover(source, dest)
            dest.replace(path / (kind + ".png"))
            return jsonify({kind + "_url": url_for("media", project_id=project_id, name=kind + ".png", v=time.time_ns())})
        except (ValueError, OSError, subprocess.SubprocessError):
            return jsonify(error="Cannot decode the image. Choose a valid image under 25 MB."), 400
        finally:
            source.unlink(missing_ok=True)
            dest.unlink(missing_ok=True)


ASSET_LIMIT = 2 * 1024**3
ASSET_PATTERN = re.compile(r"[a-f0-9]{64}\.(?:png|webm|mp4)")


def asset_path(asset):
    if not isinstance(asset, str) or not ASSET_PATTERN.fullmatch(asset):
        raise ValueError("Invalid asset reference.")
    return root() / "assets" / asset


def asset_references(value):
    if isinstance(value, dict):
        for v in value.values():
            yield from asset_references(v)
    elif isinstance(value, list):
        for v in value:
            yield from asset_references(v)
    elif isinstance(value, str) and ASSET_PATTERN.fullmatch(value):
        yield value


def cleanup_assets():
    """Only unreferenced media older than a project lifetime may be removed.
    A damaged reference document fails closed instead of risking user media."""
    with LOCK:
        folder = root() / "assets"
        if not folder.exists():
            return
        try:
            refs = set(asset_references(list_presets()))
            for pattern in ("*/draft.json", "*/asset-lease.json"):
                for file in root().glob(pattern):
                    refs.update(asset_references(read_json(file)))
            for job in JOBS.values():
                refs.update(asset_references(job.get("assets", {})))
        except (OSError, ValueError):
            return
        for p in folder.iterdir():
            if ASSET_PATTERN.fullmatch(p.name) and not p.is_symlink() and p.name not in refs and p.stat().st_mtime < time.time()-24*3600:
                p.unlink(missing_ok=True)


def lease_assets(path, refs):
    lease = path / "asset-lease.json"
    existing = read_json(lease) if lease.exists() else []
    # Keep every reference for the lifetime of the live project, including undo.
    temp = lease.with_suffix(".tmp")
    write_json(temp, sorted(set(existing) | set(refs)))
    temp.replace(lease)


def store_asset(source, suffix):
    folder = root() / "assets"
    folder.mkdir(exist_ok=True)
    with source.open("rb") as stream:
        identity = hashlib.file_digest(stream, "sha256").hexdigest() + suffix
    dest = asset_path(identity)
    if not dest.exists():
        cleanup_assets()
        if sum(p.stat().st_size for p in folder.iterdir() if p.is_file()) + source.stat().st_size > ASSET_LIMIT:
            raise ValueError("Local asset storage limit reached (2 GiB).")
        source.replace(dest)
    os.utime(dest, None)
    return identity


@app.get("/assets/<asset>")
def asset_media(asset):
    try:
        path = asset_path(asset)
    except ValueError:
        abort(404)
    with LOCK:
        if path.is_file() and time.time()-path.stat().st_mtime>3600:
            os.utime(path, None)
    return send_from_directory(path.parent, path.name, mimetype={".webm":"video/webm",".mp4":"video/mp4",".png":"image/png"}[path.suffix], max_age=0)


@app.post("/api/projects/<project_id>/asset/<kind>")
def upload_asset(project_id, kind):
    path = project_path(project_id)
    if kind not in ("video", "mark", "cover", "background") or not (path / "analysis.json").exists():
        abort(404)
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify(error="Choose a media file."), 400
    with LOCK:
        if project_id in ACTIVE_UPLOADS or JOBS.get(project_id, {}).get("state") in ("queued","rendering","cancelling"):
            return jsonify(error="Wait for the current media operation or export."), 409
        ACTIVE_UPLOADS.add(project_id)
    source, dest = path / "asset-input", path / ("asset-new.webm" if kind=="video" else "asset-new.png")
    try:
        file.save(source)
        if source.stat().st_size > (250 if kind=="video" else 25)*1024**2:
            raise ValueError("Media exceeds 250 MB video / 25 MB image limit.")
        if kind=="video":
            data=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-show_format","-of","json",str(source)],timeout=30))
            video=next((x for x in data.get("streams",[]) if x.get("codec_type")=="video" and not x.get("disposition",{}).get("attached_pic")),None)
            duration=float(video.get("duration") if video and video.get("duration") not in (None,"N/A","") else data.get("format",{}).get("duration",0)) if video else 0
            fmt=data.get("format",{}).get("format_name","")
            if not video or not math.isfinite(duration) or not 0<duration<=MAX_SECONDS or not any(x in fmt.split(",") for x in ("mp4","webm")):
                raise ValueError("Choose a valid MP4 or WebM, at most 20 minutes.")
            if video["width"]*video["height"]>4096*2160:
                raise ValueError("Video exceeds the 8.85 megapixel limit.")
            from render import browser_decodes_video
            basic=["-i",source,"-map","0:"+str(video["index"]),"-an","-sn","-dn","-map_metadata","-1"]
            codec=video.get("codec_name")
            copied=False
            if (codec in ("vp8","vp9","av1") and "webm" in fmt) or (codec=="h264" and "mp4" in fmt):
                dest=dest.with_suffix(".mp4" if codec=="h264" else ".webm")
                try:
                    ffmpeg(*basic,"-c:v","copy",dest,timeout=120)
                    copied=browser_decodes_video(dest)
                except (OSError, subprocess.SubprocessError):
                    pass
                if not copied:
                    dest.unlink(missing_ok=True)
            if not copied:
                dest=dest.with_suffix(".webm")
                ffmpeg(*basic,"-vf","pad=ceil(iw/2)*2:ceil(ih/2)*2",
                       "-c:v","libvpx-vp9","-deadline","good","-cpu-used","4","-row-mt","1","-crf","18","-b:v","0",
                       "-pix_fmt","yuv420p","-fps_mode","passthrough","-fs",str(250*1024**2),dest,timeout=900)
                if not browser_decodes_video(dest):
                    raise ValueError("The normalized video is not browser-decodable.")
            d=float(json.loads(subprocess.check_output(["ffprobe","-v","error","-show_format","-of","json",str(dest)],timeout=30))["format"]["duration"])
            if abs(d-duration)>max(.3,duration*.001) or dest.stat().st_size>250*1024**2:
                raise ValueError("Converted video exceeds the size limit or has invalid timestamps.")
        else:
            extract_cover(source,dest)
        with LOCK:
            asset=store_asset(dest,dest.suffix)
            lease_assets(path,[asset])
        return jsonify(asset=asset,url=url_for("asset_media",asset=asset))
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
        return jsonify(error=str(exc) if isinstance(exc,ValueError) else "Cannot decode media; unsupported codec or invalid file."),400
    finally:
        source.unlink(missing_ok=True)
        dest.unlink(missing_ok=True)
        with LOCK:
            ACTIVE_UPLOADS.discard(project_id)


def validate_preset_base(raw, assets, path):
    """Draft-only baseline for restoring legacy style after a new built-in."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("Invalid preset baseline.")
    normalized, _ = normalize_design({key: value for key, value in raw.items() if key in PRESET_MANAGED})
    base = {key: normalized[key] for key in PRESET_MANAGED}
    if base["backgroundSource"] == "video" and not assets.get("video"):
        base["backgroundSource"] = "cover"
    if base["backgroundSource"] == "image" and not assets.get("background") and not (path/"background.png").is_file():
        base["backgroundSource"] = "cover"
    return base


@app.route("/api/projects/<project_id>/draft",methods=["GET","PUT","DELETE"])
def draft(project_id):
    path=project_path(project_id)
    if not (path/"analysis.json").exists():
        abort(404)
    file=path/"draft.json"
    with LOCK:
        if request.method=="GET":
            if not file.exists():
                return jsonify(None)
            saved=read_json(file)
            config=validate_config(saved["config"],read_json(path/"metadata.json"))
            saved["config"]=config
            # Missing baseline in older drafts is handled by the editor defaults.
            saved["presetBase"]=validate_preset_base(saved.get("presetBase"),config["assets"],path)
            return jsonify(saved)
        if request.method=="DELETE":
            raw=request.get_json(silent=True) or {}
            seq=raw.get("revision")
            tombstone=path/"draft-discard.json"
            if type(seq) is not int or seq<0:
                seq=int(time.time()*1000)
            if file.exists():
                seq=max(seq,read_json(file).get("revision",0))
            if tombstone.exists():
                seq=max(seq,read_json(tombstone).get("revision",0))
            write_json(tombstone,{"revision":seq})
            file.unlink(missing_ok=True)
            return jsonify(status="discarded")
        try:
            raw=request.get_json(silent=True)
            metadata=read_json(path/"metadata.json")
            config=validate_config(raw.get("config"),metadata)
            preset_base=validate_preset_base(raw.get("presetBase"),config["assets"],path)
            position=float(raw.get("position",0))
            if not math.isfinite(position) or not 0<=position<=metadata["duration"]+.1:
                raise ValueError("Invalid preview position.")
            revision = raw.get("revision", 0)
            if type(revision) is not int or revision < 0:
                raise ValueError("Invalid draft revision.")
            tombstone=path/"draft-discard.json"
            if revision and tombstone.exists() and read_json(tombstone).get("revision",0)>=revision:
                return jsonify(status="discarded")
            if file.exists() and revision and read_json(file).get("revision", 0) > revision:
                return jsonify(status="superseded")
            lease_assets(path, config["assets"].values())
            config.pop("warnings",None)
            # Bound saved projects independently of temporary expiration.
            if not file.exists() and sum(1 for p in root().glob("*/draft.json"))>=10:
                return jsonify(error="Ten saved drafts maximum. Discard an old draft."),409
            temp=path/"draft.tmp"
            write_json(temp,{"config":config,"position":position,"clip":bool(raw.get("clip")),"preset":str(raw.get("preset","custom"))[:40],"safeZones":bool(raw.get("safeZones")),"presetBase":preset_base,"revision":revision})
            temp.replace(file)
            return jsonify(status="saved")
        except (AttributeError,TypeError,ValueError) as exc:
            return jsonify(error=str(exc)),400


def validate_config(body, metadata):
    if not isinstance(body, dict):
        raise ValueError("Invalid export settings.")
    format_id, fps = body.get("format"), body.get("fps")
    if not isinstance(format_id, str) or format_id not in FORMATS or type(fps) is not int or fps not in (30, 60):
        raise ValueError("Invalid video format or frame rate.")
    duration = metadata["duration"]
    try:
        start, end = float(body.get("start", 0)), float(body.get("end", duration))
        intensity = float(body.get("intensity", 35))
    except (TypeError, ValueError):
        raise ValueError("Invalid time range or intensity.") from None
    if not all(map(math.isfinite, (start, end, intensity))) or not (0 <= start < end <= duration + 0.02 and 0 <= intensity <= 100):
        raise ValueError("Choose a valid time range and intensity.")
    end = min(end, duration)
    if end - start < 0.1:
        raise ValueError("Select at least 0.1 seconds.")
    effects = body.get("effects", {})
    if not isinstance(effects, dict) or any(type(effects.get(k, False)) is not bool for k in EFFECTS):
        raise ValueError("Invalid effect settings.")
    def number_setting(settings, key, default, low, high):
        value = settings.get(key, default)
        if isinstance(value, bool):
            raise ValueError(f"Invalid {key}.")
        try:
            value = float(value)
        except (TypeError, ValueError, OverflowError):
            raise ValueError(f"Invalid {key}.") from None
        if not math.isfinite(value) or not low <= value <= high:
            raise ValueError(f"Invalid {key}.")
        return value

    raw_layout = body.get("layout", {})
    overrides = body.get("effectIntensities", {})
    if not isinstance(raw_layout, dict) or not isinstance(overrides, dict):
        raise ValueError("Invalid layout or effect intensity settings.")
    if any(key not in EFFECTS for key in overrides):
        raise ValueError("Unknown effect intensity.")
    effect_intensities = {key: number_setting(overrides, key, intensity, 0, 100)
                          for key in overrides}
    layout = {}
    for key, default, choices in (
        ("titlePosition", "original", TEXT_POSITIONS),
        ("artistPosition", "original", TEXT_POSITIONS),
        ("progressPosition", "original", PROGRESS_POSITIONS),
        ("waveformPosition", "center", WAVEFORM_POSITIONS),
    ):
        value = raw_layout.get(key, default)
        if value not in choices:
            raise ValueError(f"Invalid {key}.")
        layout[key] = value
    show_timestamps = raw_layout.get("showTimestamps", True)
    if type(show_timestamps) is not bool:
        raise ValueError("Invalid timestamp visibility.")
    layout["showTimestamps"] = show_timestamps
    for key, default, low, high in (
        ("timestampSize", 100, 10, 500),
        ("waveformHeight", 100, 10, 300),
        ("waveformThickness", 100, 10, 400),
        ("waveformOpacity", 78, 0, 100),
    ):
        layout[key] = number_setting(raw_layout, key, default, low, high)
    design, warnings = normalize_design(body.get("design", {}))
    assets = body.get("assets", {})
    if not isinstance(assets, dict):
        raise ValueError("Invalid asset references.")
    clean_assets = {}
    for key in ("video", "mark", "cover", "background"):
        value = assets.get(key)
        if value is not None:
            path = asset_path(value)
            if path.suffix not in ((".webm", ".mp4") if key=="video" else (".png",)):
                raise ValueError("Invalid asset type.")
            if path.is_file():
                clean_assets[key] = value
            else:
                warnings.append(f"Missing {key} asset; relink the original file.")
    if design["backgroundSource"]=="video" and not clean_assets.get("video"):
        warnings.append("Video missing; relink the original video. Using cover until relinked.")
        design["backgroundSource"]="cover"
    if design["markMode"]=="image" and not clean_assets.get("mark"):
        warnings.append("Image signature missing; relink it.")
        design["markMode"]="off"
    return {"format": format_id, "fps": fps, "start": start, "end": end, "intensity": intensity,
            "design": design, "warnings": warnings, "assets": clean_assets,
            "effects": {k: effects.get(k, False) for k in EFFECTS},
            "effectIntensities": effect_intensities, "layout": layout,
            "title": str(body.get("title", metadata["title"]))[:150],
            "artist": str(body.get("artist", metadata["artist"]))[:150]}


def validate_portable(raw):
    """Style-only documents deliberately do not overwrite media or track metadata."""
    if not isinstance(raw, dict) or type(raw.get("version")) is not int or raw["version"] != 1:
        raise ValueError("Unsupported settings file. Expected version 1.")
    settings = raw.get("settings")
    if not isinstance(settings, dict):
        raise ValueError("Invalid settings file.")
    style = {k: v for k, v in settings.items() if k not in ("title", "artist", "start", "end", "duration")}
    normalized = validate_config(style, {"duration": 1, "title": "", "artist": ""})
    warnings = normalized.pop("warnings", [])
    normalized["assets"].pop("cover", None)
    normalized["assets"].pop("background", None)
    if normalized["design"]["backgroundSource"]=="video" and not normalized["assets"].get("video"):
        warnings.append("Video missing; relink the original video. Using cover until relinked.")
        normalized["design"]["backgroundSource"]="cover"
    if normalized["design"]["markMode"]=="image" and not normalized["assets"].get("mark"):
        normalized["design"]["markMode"]="off"
    for key in ("title", "artist", "start", "end"):
        normalized.pop(key, None)
    asset = raw.get("background")
    if asset is not None:
        prefix = "data:image/png;base64,"
        if not isinstance(asset, str) or not asset.startswith(prefix) or len(asset) > 16 * 1024 * 1024:
            raise ValueError("Invalid or oversized background asset.")
        try:
            image = base64.b64decode(asset[len(prefix):], validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("Invalid background asset.") from None
        if not image.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Invalid background asset.")
    track = raw.get("track")
    if track is not None and not isinstance(track, dict):
        raise ValueError("Invalid track settings.")
    return {"version": 1, "settings": normalized, "background": asset,
            "track": {"title": str(track.get("title", ""))[:150], "artist": str(track.get("artist", ""))[:150]} if track is not None else None,
            "warnings": warnings}


@app.post("/api/fonts/resolve")
def resolve_fonts():
    try:
        raw=request.get_json(silent=True)
        design, warnings=normalize_design(raw)
        result=font_manifest(design)
        result["warnings"] += warnings
        return jsonify(result)
    except (ValueError,TypeError) as exc:
        return jsonify(error=str(exc)),400


@app.post("/api/settings/validate")
def validate_settings_document():
    try:
        return jsonify(validate_portable(request.get_json(silent=True)))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400


def presets_path():
    return root() / "presets.json"


def list_presets():
    path = presets_path()
    return read_json(path) if path.exists() else []


def write_presets(items):
    path = presets_path()
    temp = path.with_suffix(".tmp")
    write_json(temp, items)
    temp.replace(path)


@app.get("/api/presets")
def presets():
    with LOCK:
        return jsonify([{"id": item["id"], "name": item["name"]} for item in list_presets()])


@app.post("/api/presets")
def save_preset():
    raw = request.get_json(silent=True)
    if not isinstance(raw, dict) or not isinstance(raw.get("name"), str) or not raw["name"].strip():
        return jsonify(error="Enter a preset name."), 400
    try:
        doc = validate_portable(raw.get("document"))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    doc.pop("warnings", None)
    doc.pop("track", None)
    with LOCK:
        items = list_presets()
        name = raw["name"].strip()[:100]
        replace_id = raw.get("id")
        if replace_id:
            item = next((p for p in items if p["id"] == replace_id), None)
            if item is None:
                abort(404)
            item.update(name=name, document=doc)
            write_presets(items)
            return jsonify({"id":item["id"],"name":name})
        if len(items) >= 50:
            return jsonify(error="Delete a preset before saving another (50 maximum)."), 409
        item = {"id": uuid.uuid4().hex, "name": name, "document": doc}
        items.append(item)
        write_presets(items)
        return jsonify({"id": item["id"], "name": name}), 201


@app.get("/api/presets/<preset_id>")
def get_preset(preset_id):
    with LOCK:
        item = next((p for p in list_presets() if p["id"] == preset_id), None)
        if not item:
            abort(404)
        return jsonify(item["document"])


@app.delete("/api/presets/<preset_id>")
def delete_preset(preset_id):
    with LOCK:
        items = list_presets()
        kept = [p for p in items if p["id"] != preset_id]
        if len(kept) == len(items):
            abort(404)
        write_presets(kept)
        return jsonify(status="deleted")


def public_job(project_id):
    job = JOBS.get(project_id)
    if not job:
        return {"state": "idle", "progress": 0}
    result = {k: job[k] for k in ("state", "progress", "message")}
    result["warnings"] = job.get("warnings", [])
    if job["state"] == "done":
        result["download_url"] = url_for("download", project_id=project_id)
    return result


def worker(project_id, path, config, metadata, job):
    def progress(value, message):
        with LOCK:
            if job["state"] != "cancelling":
                job.update(state="rendering", progress=value, message=message)
    try:
        progress(0.01, "Preparing video")
        result = render_video(path, config, read_json(path / "analysis.json"), metadata, progress, job["cancel"])
        with LOCK:
            job.update(state="done", progress=1, message="MP4 ready · " + result)
    except Cancelled:
        with LOCK:
            job.update(state="cancelled", message="Export cancelled")
    except Exception as exc:
        app.logger.exception("Export failed")
        with LOCK:
            msg = "Export failed. Check FFmpeg and run python -m playwright install chromium; see server log."
            if isinstance(exc, FileNotFoundError):
                msg = "A render dependency is missing. Check FFmpeg and Chromium."
            job.update(state="error", message=msg)
    finally:
        os.utime(path, None)


@app.post("/api/projects/<project_id>/export")
def start_export(project_id):
    path = project_path(project_id)
    if not (path / "analysis.json").exists():
        abort(404)
    metadata = read_json(path / "metadata.json")
    try:
        config = validate_config(request.get_json(silent=True), metadata)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    with LOCK:
        if project_id in ACTIVE_UPLOADS or any(j["state"] in ("queued", "rendering", "cancelling") for j in JOBS.values()):
            return jsonify(error="Another video is rendering. Wait or cancel it first."), 409
        job = {"state": "queued", "progress": 0, "message": "Preparing export", "cancel": threading.Event(), "assets":config["assets"], "warnings":config["warnings"]}
        JOBS[project_id] = job
        threading.Thread(target=worker, args=(project_id, path, config, metadata, job), daemon=True).start()
        return jsonify(public_job(project_id)), 202


@app.get("/api/projects/<project_id>/export")
def export_status(project_id):
    project_path(project_id)
    with LOCK:
        return jsonify(public_job(project_id))


@app.post("/api/projects/<project_id>/cancel")
def cancel_export(project_id):
    project_path(project_id)
    with LOCK:
        job = JOBS.get(project_id)
        if job and job["state"] in ("queued", "rendering"):
            job["cancel"].set()
            job.update(state="cancelling", message="Cancelling export")
        return jsonify(public_job(project_id))


@app.get("/api/projects/<project_id>/download")
def download(project_id):
    path = project_path(project_id)
    with LOCK:
        if JOBS.get(project_id, {}).get("state") != "done":
            abort(404)
        return send_from_directory(path, "render.mp4", as_attachment=True,
                                   download_name="liquid-glass-video.mp4", mimetype="video/mp4")


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "5000")), threaded=True)
