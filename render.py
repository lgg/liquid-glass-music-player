"""Offline frame renderer shared with studio; safe NVENC-to-CPU fallback."""
import base64
import math
import subprocess
import json
import time
import re
import threading
import psutil
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FORMATS = {"916": (1080, 1920), "169": (1920, 1080), "11": (1080, 1080)}
SCENE = Path(__file__).resolve().parent / "static" / "scene.js"
QUALITY = {"draft": 23, "high": 18, "maximum": 14}


class Cancelled(Exception):
    pass


class EncoderError(RuntimeError):
    pass


def dimensions(config):
    design = config.get("design", {})
    if design.get("resolution") == "custom":
        return int(design["customWidth"]), int(design["customHeight"])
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
    design = config.get("design", {})
    lossless = design.get("transport") == "png"
    length = end-start
    fades = ["apad"]
    fi, fo = min(length,design.get("audioFadeIn",0)), min(length,design.get("audioFadeOut",0))
    if fi:
        fades.append(f"afade=t=in:st=0:d={fi}")
    if fo:
        fades.append(f"afade=t=out:st={length-fo}:d={fo}")
    cmd = ["ffmpeg", "-nostdin", "-y", "-v", "error", "-f", "image2pipe", "-vcodec", "png" if lossless else "mjpeg",
           "-framerate", str(fps), "-i", "pipe:0", "-ss", str(start), "-i", str(project / "original"),
           "-map", "0:v:0", "-map", "1:a:0", "-t", str(end-start), *codec, "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "320k", "-ac", "2", "-af", ",".join(fades), "-movflags", "+faststart", str(output)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=error_log)
    metrics = {"draw_seconds":0., "decode_seconds":0., "optics_seconds":0., "background_seconds":0., "transport_seconds":0., "encode_finalize_seconds":0.}
    finished=threading.Event()
    root_process=psutil.Process()
    def rss():
        total=0
        for process in [root_process,*root_process.children(recursive=True)]:
            try:
                total+=process.memory_info().rss
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass
        return total
    metrics['peak_process_tree_rss_bytes']=rss()
    def watch_cancel():
        while not finished.wait(.15):
            metrics['peak_process_tree_rss_bytes']=max(metrics['peak_process_tree_rss_bytes'],rss())
            if cancel.is_set() and proc.poll() is None:
                try:
                    proc.kill()
                except OSError:
                    pass
                return
    watcher=threading.Thread(target=watch_cancel,daemon=True)
    watcher.start()
    try:
        for i in range(count):
            if cancel.is_set():
                raise Cancelled()
            before=time.perf_counter()
            frame = page.evaluate("""async ({t,lossless}) => {
                const before=performance.now();await window.renderer.drawAt(t);
                const drawn=performance.now(),r=window.renderer;
                const data=window.renderer.canvas.toDataURL(lossless?'image/png':'image/jpeg', 0.96).split(',')[1];
                return {data, transport:(performance.now()-drawn)/1000,draw:(drawn-before-r.decodeMs)/1000,decode:r.decodeMs/1000,optics:r.opticsMs/1000,background:r.backgroundMs/1000,opticsBackend:r.opticsBackendUsed||"none",opticsComparison:r.opticsChoice||null};
            }""", {"t":start + i / fps,"lossless":lossless})
            metrics["optics_backend"]=frame["opticsBackend"]
            if frame["opticsComparison"]:
                metrics["optics_comparison"]=frame["opticsComparison"]
            for stage in ("draw","decode","optics","background"):
                metrics[stage+"_seconds"] += frame[stage]
            metrics["transport_seconds"] += max(0,time.perf_counter()-before-frame["draw"]-frame["decode"]-frame["transport"])
            before=time.perf_counter()
            try:
                proc.stdin.write(base64.b64decode(frame['data']))
                metrics['transport_seconds'] += time.perf_counter()-before+frame['transport']
            except OSError as exc:
                if cancel.is_set():
                    raise Cancelled() from exc
                raise EncoderError("FFmpeg encoder stopped.") from exc
            if i % max(1, fps//4) == 0:
                progress(.02+.94*(i+1)/count, "Rendering frames · " + ("NVENC" if encoder == "nvidia" else "CPU"))
        try:
            proc.stdin.close()
        except OSError as exc:
            if cancel.is_set():
                raise Cancelled() from exc
            raise EncoderError("FFmpeg encoder stopped.") from exc
        progress(.97, "Finalizing MP4")
        if cancel.is_set():
            raise Cancelled()
        try:
            before=time.perf_counter()
            while proc.poll() is None:
                if cancel.wait(.15):
                    raise Cancelled()
                if time.perf_counter()-before>120:
                    raise EncoderError("FFmpeg encoder timed out.")
            metrics["encode_finalize_seconds"]=time.perf_counter()-before
            if cancel.is_set():
                raise Cancelled()
            if proc.returncode:
                raise EncoderError("FFmpeg encoder failed.")
        except subprocess.TimeoutExpired as exc:
            raise EncoderError("FFmpeg encoder timed out.") from exc
        if not output.is_file() or output.stat().st_size == 0:
            raise EncoderError("FFmpeg produced an empty video.")
        return metrics
    finally:
        finished.set()
        watcher.join(timeout=1)
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        if proc.stdin and not proc.stdin.closed:
            try:
                proc.stdin.close()
            except OSError:
                pass


@contextmanager
def local_scene_server(paths):
    """Serve only this render's media on an ephemeral loopback port, streaming bounded chunks."""
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            name=self.path.lstrip("/")
            if name=="scene":
                data=b'<canvas id="scene"></canvas>'
                self.send_response(200)
                self.send_header("Content-Type","text/html")
                self.send_header("Content-Length",str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            path=paths.get(name)
            if path is None:
                self.send_error(404)
                return
            size=path.stat().st_size
            match=re.fullmatch(r"bytes=(\d+)-(\d*)",self.headers.get("Range",""))
            start=int(match[1]) if match else 0
            end=min(size-1,int(match[2]) if match and match[2] else size-1)
            if start>=size or start>end:
                self.send_response(416)
                self.send_header("Content-Range",f"bytes */{size}")
                self.end_headers()
                return
            self.send_response(206 if match else 200)
            self.send_header("Content-Type",{".webm":"video/webm",".mp4":"video/mp4",".png":"image/png"}[path.suffix])
            self.send_header("Accept-Ranges","bytes")
            self.send_header("Content-Length",str(end-start+1))
            if match:
                self.send_header("Content-Range",f"bytes {start}-{end}/{size}")
            self.end_headers()
            try:
                with path.open("rb") as stream:
                    stream.seek(start)
                    remaining=end-start+1
                    while remaining:
                        chunk=stream.read(min(remaining,64*1024))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining-=len(chunk)
            except (BrokenPipeError,ConnectionResetError):
                pass
    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)


def browser_decodes_video(path):
    from playwright.sync_api import sync_playwright
    try:
        with local_scene_server({"video": path}) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                page = browser.new_page()
                page.goto(origin+"/scene")
                return page.evaluate("""async url=> {
                    const v=document.createElement('video');v.muted=true;v.preload='auto';
                    return await new Promise(resolve=>{
                        const timer=setTimeout(()=>resolve(false),15000);
                        const done=ok=>{clearTimeout(timer);v.removeAttribute('src');v.load();resolve(ok);};
                        v.onerror=()=>done(false);v.onloadeddata=()=>done(v.videoWidth>0&&Number.isFinite(v.duration)&&v.duration>0);
                        v.src=url;
                    });
                }""", origin+"/video")
            finally:
                browser.close()
    except Exception:
        return False


def render_video(project, config, analysis, metadata, progress, cancel):
    from playwright.sync_api import sync_playwright
    from settings import font_manifest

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
    paths={}
    for kind, asset in config.get("assets",{}).items():
        if re.fullmatch(r"[a-f0-9]{64}\.(?:png|webm|mp4)",asset):
            path=project.parent/"assets"/asset
            if path.is_file():
                paths[kind]=path
    try:
        with local_scene_server(paths) as origin, (project / "render.log").open("wb") as error_log, sync_playwright() as pw:
            if cancel.is_set():
                raise Cancelled()
            browser = pw.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": width, "height": height})
                page.goto(origin+"/scene")
                page.add_script_tag(path=str(SCENE))
                page.evaluate("""async ({width,height,config,analysis,cover,background,video,mark,fonts}) => {
                    window.renderer=new window.MusicScene(document.getElementById('scene'),width,height);
                    window.renderer.setConfig(config);
                    await Promise.all([window.renderer.setCover(cover),window.renderer.setBackground(background),window.renderer.setVideo(video),window.renderer.setMark(mark)]);
                    window.renderer.setAnalysis(analysis);
                    await window.renderer.setFonts(fonts);
                    await document.fonts.ready;
                }""", {"width": width, "height": height, "config": scene_config, "analysis": analysis,
                       "cover": origin+"/cover" if "cover" in paths else image_url(project / "cover.png"),
                       "background": origin+"/background" if "background" in paths else image_url(project / "background.png"),
                       "video": origin+"/video" if "video" in paths else None,
                       "mark": origin+"/mark" if "mark" in paths else None, "fonts":font_manifest(design)})
                try:
                    metrics=render_frames(page, project, config, output, encoder, progress, cancel, error_log)
                except EncoderError:
                    if encoder != "nvidia" or cancel.is_set():
                        raise
                    fallback = True
                    encoder = "cpu"
                    output.unlink(missing_ok=True)
                    progress(.01, "NVENC failed · retrying with CPU")
                    metrics=render_frames(page, project, config, output, encoder, progress, cancel, error_log)
            finally:
                browser.close()
        if cancel.is_set():
            raise Cancelled()
        (project / "render-profile.json").write_text(json.dumps({**metrics,"audio_analysis_seconds":metadata.get("analysis_seconds"),"width":width,"height":height,"fps":config["fps"],"encoder":encoder}),encoding="utf-8")
        output.replace(project / "render.mp4")
        return "CPU fallback" if fallback else ("NVIDIA NVENC" if encoder == "nvidia" else "CPU")
    finally:
        output.unlink(missing_ok=True)
