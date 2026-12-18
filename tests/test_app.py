import base64
import io
import json
import math
import struct
import subprocess
import tempfile
import threading
import unittest
import wave
import zlib
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

from analysis import RATE, analyze
from app import app, JOBS, validate_config


def audio_bytes(seconds=1.1):
    samples = np.arange(round(seconds * RATE)) / RATE
    # Short synthetic kicks and a higher frequency component (no external assets).
    beat = np.mod(samples, .4)
    signal = np.sin(2 * np.pi * 66 * samples) * np.exp(-beat * 25)
    signal += .12 * np.sin(2 * np.pi * 1500 * samples)
    pcm = (np.clip(signal, -1, 1) * 25000).astype("<i2").tobytes()
    data = io.BytesIO()
    with wave.open(data, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(pcm)
    return data.getvalue()


def png_bytes():
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data) & 0xFFFFFFFF)
    width = height = 48
    raw = b"".join(b"\0" + bytes([160, 34, 60]) * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


class AnalysisTest(unittest.TestCase):
    def test_silence(self):
        result = analyze(np.zeros(RATE, dtype=np.float32))
        self.assertAlmostEqual(result["duration"], 1)
        self.assertEqual(len(result["frames"]), 61)
        self.assertEqual(len(result["frames"][0]), 60)
        self.assertTrue(all(max(row[:28]) == 0 for row in result["frames"]))

    def test_real_bass_attacks(self):
        t = np.arange(RATE * 2) / RATE
        samples = np.sin(2 * np.pi * 60 * t) * (np.mod(t, .5) < .09)
        result = np.array(analyze(samples)["frames"])
        self.assertGreater(result[:, 0].max(), 100)
        self.assertGreater(result[:, 1].max(), 100)
        self.assertGreater(result[:, 0].max(), result[20:25, 0].max())

    def test_invalid_export(self):
        for body in [None, {"format": []}, {"format":"916","fps":60,"start":float("nan")}]:
            with self.assertRaises(ValueError):
                validate_config(body, {"duration":1,"title":"Test","artist":"Test"})


class IntegrationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        app.config.update(TESTING=True, DATA_DIR=Path(cls.temp.name) / "projects")
        cls.server = make_server("127.0.0.1", 0, app, threaded=True)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}"
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.server.shutdown()
        cls.thread.join(timeout=10)
        cls.server.server_close()
        JOBS.clear()
        cls.temp.cleanup()

    def test_player_drop_and_studio_export(self):
        page = self.browser.new_page(viewport={"width": 1280, "height": 800})
        try:
            page.goto(self.url)
            page.evaluate("""encoded => {
                const bytes=Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
                const dt=new DataTransfer();
                dt.items.add(new File([bytes],'demo.wav',{type:'audio/wav'}));
                document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
            }""", base64.b64encode(audio_bytes()).decode())
            page.wait_for_url("**/player/*", timeout=60000)
            self.assertEqual(page.locator("#songTitle").inner_text(), "demo")
            self.assertEqual(page.locator("#preview").count(), 0)
            player_url = page.url

            page.goto(self.url)
            page.get_by_role("radio", name="Create video").check()
            page.locator("#fileInput").set_input_files({"name":"studio.wav","mimeType":"audio/wav","buffer":audio_bytes()})
            page.wait_for_url("**/studio/*", timeout=60000)
            page.wait_for_function("!document.getElementById('exportBtn').disabled")
            self.assertEqual(page.locator("#preset").input_value(), "liquid")
            self.assertEqual(page.locator("#preview").evaluate("c => [c.width,c.height]"), [540,960])
            page.locator("#format").select_option("169")
            self.assertEqual(page.locator("#preview").evaluate("c => [c.width,c.height]"), [960,540])
            page.locator("#format").select_option("11")
            self.assertEqual(page.locator("#preview").evaluate("c => [c.width,c.height]"), [540,540])
            page.locator("#format").select_option("916")
            page.locator("#coverInput").set_input_files({"name":"art.png","mimeType":"image/png","buffer":png_bytes()})
            page.wait_for_function("!document.getElementById('exportBtn').disabled")
            page.locator("#title").fill("Test track")
            page.locator("#artist").fill("Test artist")
            page.locator("#preset").select_option("club")
            self.assertTrue(page.locator("[data-effect=spectrum]").is_checked())
            page.locator("#fps").select_option("30")
            page.locator("#clip").check()
            page.locator("#start").fill("0.1")
            page.locator("#end").fill("0.6")
            page.locator("#exportBtn").click()
            page.locator("#download").wait_for(state="visible",timeout=240000)
            response=page.request.get(self.url+page.locator("#download").get_attribute("href"))
            self.assertTrue(response.ok)
            target=Path(self.temp.name)/"test.mp4"
            target.write_bytes(response.body())
            probe=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-show_format","-of","json",str(target)]))
            video=next(x for x in probe["streams"] if x["codec_type"]=="video")
            audio=next(x for x in probe["streams"] if x["codec_type"]=="audio")
            self.assertEqual((video["codec_name"],video["width"],video["height"]),("h264",1080,1920))
            self.assertEqual(audio["codec_name"],"aac")
            self.assertEqual(video["avg_frame_rate"],"30/1")
            self.assertAlmostEqual(float(probe["format"]["duration"]),.5,delta=.1)
            project_id=page.url.rsplit("/",1)[1]
            self.assertEqual(page.request.get(self.url+"/media/"+project_id+"/original").status,404)
            # Uploading a second track must not delete existing projects.
            page.goto(player_url)
            self.assertEqual(page.locator("#songTitle").inner_text(),"demo")
            page.goto(self.url)
            page.set_viewport_size({"width":375,"height":812})
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        finally:
            page.close()


if __name__ == "__main__":
    unittest.main()
