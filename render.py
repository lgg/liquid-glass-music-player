"""Offline frame renderer shared with studio; safe NVENC-to-CPU fallback."""
import base64
import math
import subprocess
from pathlib import Path

FORMATS = {"916": (1080, 1920), "169": (1920, 1080), "11": (1080, 1080)}
SCENE = Path(__file__).resolve().parent / "static" / "scene.js"
QUALITY = {"draft": 23, "high": 18, "maximum": 14}


class Cancelled(Exception):
    pass


class EncoderError(RuntimeError):
    pass


def dimensions(config):
    width, height = FORMATS[config["format"]]
    factor = 2 if config.get("design", {}).get("resolution") == "2160" else 1
    return width * factor, height * factor


def nvenc_available():
    """Probe actual encoding (encoder listing alone is not proof of GPU/driver support)."""
    try:
        completed = subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=128x128:r=30",
             "-frames:v", "1", "-c:v", "h264_nvenc", "-f", "null", "-"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
        return completed.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def image_url(path):
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode() if path.exists() else None


def render_frames(page, project, config, output, encoder, progress, cancel, error_log):
    fps, start, end = config["fps"], config["start"], config["end"]
    count = math.ceil((end-start)*fps)
    crf = QUALITY.get(config.get("design", {}).get("quality"), 18)
    codec = (["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", str(crf), "-b:v", "0"]
             if encoder == "nvidia" else ["-c:v", "libx264", "-preset", "fast", "-crf", str(crf)])
    cmd = ["ffmpeg", "-nostdin", "-y", "-v", "error", "-f", "image2pipe", "-vcodec", "mjpeg",
           "-framerate", str(fps), "-i", "pipe:0", "-ss", str(start), "-i", str(project / "original"),
           "-map", "0:v:0", "-map", "1:a:0", "-t", str(end-start), *codec, "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "320k", "-ac", "2", "-af", "apad", "-movflags", "+faststart", str(output)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=error_log)
    try:
        for i in range(count):
            if cancel.is_set():
                raise Cancelled()
            frame = page.evaluate("""t => {
                window.renderer.draw(t);
                return window.renderer.canvas.toDataURL('image/jpeg', 0.96).split(',')[1];
            }""", start + i / fps)
            try:
                proc.stdin.write(base64.b64decode(frame))
            except OSError as exc:
                raise EncoderError("FFmpeg encoder stopped.") from exc
            if i % max(1, fps//4) == 0:
                progress(.02+.94*(i+1)/count, "Rendering frames · " + ("NVENC" if encoder == "nvidia" else "CPU"))
        try:
            proc.stdin.close()
        except OSError as exc:
            raise EncoderError("FFmpeg encoder stopped.") from exc
        progress(.97, "Finalizing MP4")
        if cancel.is_set():
            raise Cancelled()
        try:
            if proc.wait(timeout=120):
                raise EncoderError("FFmpeg encoder failed.")
        except subprocess.TimeoutExpired as exc:
            raise EncoderError("FFmpeg encoder timed out.") from exc
        if not output.is_file() or output.stat().st_size == 0:
            raise EncoderError("FFmpeg produced an empty video.")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        if proc.stdin and not proc.stdin.closed:
            try:
                proc.stdin.close()
            except OSError:
                pass


def render_video(project, config, analysis, metadata, progress, cancel):
    from playwright.sync_api import sync_playwright

    project = Path(project)
    width, height = dimensions(config)
    output = project / "render.partial.mp4"
    design = config.get("design", {})
    requested = design.get("encoder", "cpu")
    encoder = "nvidia" if requested != "cpu" and nvenc_available() else "cpu"
    fallback = requested != "cpu" and encoder == "cpu"
    scene_config = {**config, "duration": metadata["duration"], "outputWidth": width, "outputHeight": height}
    if fallback:
        progress(.01, "NVENC unavailable · using CPU")
    output.unlink(missing_ok=True)
    try:
        with (project / "render.log").open("wb") as error_log, sync_playwright() as pw:
            if cancel.is_set():
                raise Cancelled()
            browser = pw.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": width, "height": height})
                page.set_content('<canvas id="scene"></canvas>')
                page.add_script_tag(path=str(SCENE))
                page.evaluate("""async ({width,height,config,analysis,cover,background}) => {
                    window.renderer=new window.MusicScene(document.getElementById('scene'),width,height);
                    window.renderer.setConfig(config);
                    await Promise.all([window.renderer.setCover(cover),window.renderer.setBackground(background)]);
                    window.renderer.setAnalysis(analysis);
                    await document.fonts.ready;
                }""", {"width": width, "height": height, "config": scene_config, "analysis": analysis,
                       "cover": image_url(project / "cover.png"), "background": image_url(project / "background.png")})
                try:
                    render_frames(page, project, config, output, encoder, progress, cancel, error_log)
                except EncoderError:
                    if encoder != "nvidia" or cancel.is_set():
                        raise
                    fallback = True
                    encoder = "cpu"
                    output.unlink(missing_ok=True)
                    progress(.01, "NVENC failed · retrying with CPU")
                    render_frames(page, project, config, output, encoder, progress, cancel, error_log)
            finally:
                browser.close()
        if cancel.is_set():
            raise Cancelled()
        output.replace(project / "render.mp4")
        return "CPU fallback" if fallback else ("NVIDIA NVENC" if encoder == "nvidia" else "CPU")
    finally:
        output.unlink(missing_ok=True)
