"""Offline frame renderer: the exact same canvas code powers studio preview."""
import base64
import math
import subprocess
from pathlib import Path

FORMATS = {"916": (1080, 1920), "169": (1920, 1080), "11": (1080, 1080)}
SCENE = Path(__file__).resolve().parent / "static" / "scene.js"


class Cancelled(Exception):
    pass


def render_video(project, config, analysis, metadata, progress, cancel):
    from playwright.sync_api import sync_playwright

    project = Path(project)
    width, height = FORMATS[config["format"]]
    fps = config["fps"]
    start, end = config["start"], config["end"]
    count = math.ceil((end - start) * fps)
    output = project / "render.partial.mp4"
    cover = project / "cover.png"
    cover_url = ("data:image/png;base64," + base64.b64encode(cover.read_bytes()).decode()
                 if cover.exists() else None)
    scene_config = {**config, "title": config["title"], "artist": config["artist"],
                    "duration": metadata["duration"]}
    output.unlink(missing_ok=True)
    proc = None
    try:
        # Keep FFmpeg stderr in a bounded project-local file rather than an unread pipe.
        with (project / "render.log").open("wb") as error_log, sync_playwright() as pw:
            if cancel.is_set():
                raise Cancelled()
            browser = pw.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": width, "height": height})
                page.set_content('<canvas id="scene"></canvas>')
                page.add_script_tag(path=str(SCENE))
                page.evaluate("""async ({width,height,config,analysis,cover}) => {
                    const canvas = document.getElementById('scene');
                    window.renderer = new window.MusicScene(canvas, width, height);
                    await window.renderer.setCover(cover);
                    window.renderer.setConfig(config);
                    window.renderer.setAnalysis(analysis);
                }""", {"width": width, "height": height, "config": scene_config,
                       "analysis": analysis, "cover": cover_url})
                cmd = [
                    "ffmpeg", "-nostdin", "-y", "-v", "error",
                    "-f", "image2pipe", "-vcodec", "mjpeg", "-framerate", str(fps), "-i", "pipe:0",
                    "-ss", str(start), "-i", str(project / "original"),
                    "-map", "0:v:0", "-map", "1:a:0", "-t", str(end - start),
                    "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "320k", "-ac", "2", "-af", "apad",
                    "-movflags", "+faststart", str(output),
                ]
                proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=error_log)
                try:
                    for i in range(count):
                        if cancel.is_set():
                            raise Cancelled()
                        frame = page.evaluate("""t => {
                            window.renderer.draw(t);
                            return window.renderer.canvas.toDataURL('image/jpeg', 0.96).split(',')[1];
                        }""", start + i / fps)
                        proc.stdin.write(base64.b64decode(frame))
                        if i % max(1, fps // 4) == 0:
                            progress(0.02 + 0.94 * (i + 1) / count, "Rendering frames")
                    proc.stdin.close()
                    progress(0.97, "Finalizing MP4")
                    if cancel.is_set():
                        raise Cancelled()
                    if proc.wait(timeout=120):
                        raise RuntimeError("FFmpeg could not finish the video. Check render.log.")
                finally:
                    if proc.poll() is None:
                        proc.kill()
                        proc.wait()
                    if proc.stdin and not proc.stdin.closed:
                        try:
                            proc.stdin.close()
                        except BrokenPipeError:
                            pass
            finally:
                browser.close()
        if cancel.is_set():
            raise Cancelled()
        if not output.exists() or output.stat().st_size == 0:
            raise RuntimeError("FFmpeg produced an empty video.")
        output.replace(project / "render.mp4")
    finally:
        output.unlink(missing_ok=True)
