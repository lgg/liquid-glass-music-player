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
from app import app, JOBS, validate_config, validate_portable
from render import dimensions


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

    def test_layout_settings_and_effect_overrides(self):
        meta={"duration":2,"title":"Title","artist":"Artist"}
        config=validate_config({"format":"916","fps":60,"intensity":35,
            "effects":{"coverLight":True,"coverRipple":True,"waveform":True},
            "effectIntensities":{"coverLight":60,"pulse":20},
            "layout":{"showTimestamps":False,"timestampSize":500,"titlePosition":"above",
                      "artistPosition":"coverTop","progressPosition":"coverBottom",
                      "waveformPosition":"coverCenter","waveformHeight":150,
                      "waveformThickness":80,"waveformOpacity":45}},meta)
        self.assertEqual(config["layout"]["timestampSize"],500)
        self.assertFalse(config["layout"]["showTimestamps"])
        self.assertEqual(config["layout"]["progressPosition"],"coverBottom")
        self.assertEqual(config["effectIntensities"],{"coverLight":60,"pulse":20})
        self.assertTrue(config["effects"]["coverRipple"])
        low=validate_config({"format":"916","fps":30,"layout":{"timestampSize":10}},meta)
        self.assertEqual(low["layout"]["timestampSize"],10)
        default=validate_config({"format":"916","fps":30},meta)
        self.assertEqual(default["layout"]["timestampSize"],100)
        self.assertTrue(default["layout"]["showTimestamps"])
        for bad in [{"layout":{"timestampSize":501}},{"layout":{"titlePosition":"bad"}},
                    {"layout":{"showTimestamps":1}},{"effectIntensities":{"pulse":101}},
                    {"layout":{"waveformOpacity":float("inf")}}]:
            with self.assertRaises(ValueError):
                validate_config({"format":"916","fps":30,**bad},meta)

    def test_portable_and_font_fallback(self):
        doc=validate_portable({"version":1,"settings":{"format":"916","fps":60,
            "design":{"coverFit":"cover","coverAlignY":"bottom","titleFont":"NonexistentTestFont",
                      "glassMode":"refract","resolution":"2160","titleScale":250},
            "effects":{"bgPulse":True},"effectIntensities":{"bgPulse":45}}})
        self.assertEqual(doc["settings"]["design"]["titleFont"],"Arial")
        self.assertTrue(doc["warnings"])
        self.assertEqual(doc["settings"]["design"]["coverAlignY"],"bottom")
        self.assertEqual(doc["settings"]["design"]["titleScale"],250)
        self.assertEqual(dimensions(doc["settings"]),(2160,3840))
        self.assertNotIn("start",doc["settings"])
        for bad in [{"version":2},{"version":1,"settings":{"format":"916","fps":60,"design":{"coverZoom":0}}},
                    {"version":1,"settings":{"format":"916","fps":60},"background":"invalid"}]:
            with self.assertRaises(ValueError):
                validate_portable(bad)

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
            self.assertEqual(page.locator("body").evaluate("e => getComputedStyle(e).backgroundColor"),"rgb(0, 0, 0)")
            self.assertEqual(page.locator("h1").inner_text(),"Immersive Music Player")
            self.assertIn("Select Audio File",page.locator("#chooseFile").inner_text())
            self.assertEqual(page.locator("input[name=mode]:checked").input_value(),"player")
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
            page.mouse.move(640,400)
            page.wait_for_function("getComputedStyle(document.getElementById('playToggle')).opacity==='0'")
            page.locator("#playToggle").hover()
            page.wait_for_function("Number(getComputedStyle(document.getElementById('playToggle')).opacity)>.9")
            page.keyboard.press("Tab")
            self.assertTrue(page.evaluate("['A','BUTTON'].includes(document.activeElement.tagName)"))
            touch=self.browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
            try:
                mobile=touch.new_page()
                mobile.goto(player_url)
                mobile.wait_for_function("document.getElementById('audioPlayer').readyState>=1")
                mobile.evaluate("document.getElementById('audioPlayer').pause()")
                mobile.wait_for_function("getComputedStyle(document.getElementById('playToggle')).opacity==='0'")
                mobile.locator("#playToggle").tap()
                mobile.wait_for_function("document.getElementById('playToggle').classList.contains('revealed')")
                self.assertTrue(mobile.evaluate("document.getElementById('audioPlayer').paused"))
                mobile.locator("#playToggle").tap()
                mobile.wait_for_function("!document.getElementById('audioPlayer').paused")
            finally:
                touch.close()

            page.goto(self.url)
            page.get_by_role("radio", name="Create video").check()
            page.locator("#fileInput").set_input_files({"name":"studio.wav","mimeType":"audio/wav","buffer":audio_bytes()})
            page.wait_for_url("**/studio/*", timeout=60000)
            page.wait_for_function("!document.getElementById('exportBtn').disabled")
            self.assertEqual(page.locator("#preset").input_value(), "liquid")
            self.assertEqual(page.locator("#preview").evaluate("c => [c.width,c.height]"), [540,960])
            page.locator("#cleanPreview").click()
            page.wait_for_function("!!document.fullscreenElement")
            self.assertFalse(page.locator(".preview-controls").is_visible())
            page.locator("#preview").click()
            self.assertTrue(page.locator(".preview-controls").is_visible())
            page.locator("#exitPreview").click()
            page.wait_for_function("!document.fullscreenElement")
            page.locator("#preset").select_option("midnight")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"black")
            page.locator("#preset").select_option("velvet")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"cover")
            first=page.evaluate("Object.fromEntries(Array.from(document.querySelectorAll('[data-design]')).map(e=>[e.id,e.type==='checkbox'?e.checked:e.value]))")
            page.locator("#preset").select_option("glass")
            page.locator("#preset").select_option("velvet")
            self.assertEqual(page.evaluate("Object.fromEntries(Array.from(document.querySelectorAll('[data-design]')).map(e=>[e.id,e.type==='checkbox'?e.checked:e.value]))"),first)
            page.locator("#preset").select_option("liquid")
            self.assertEqual(page.locator("#design-glassMode").input_value(),"classic")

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
            page.locator("#preset").select_option("luxury")
            self.assertFalse(page.locator("[data-effect=spectrum]").is_checked())
            for key in ("coverLight","shimmer","coverMotion"):
                self.assertTrue(page.locator("[data-effect="+key+"]").is_checked())
            page.locator("[data-effect=coverRipple]").check()
            # Verify layout behavior and all six waveform anchors using the shared renderer.
            layout=page.evaluate("""() => {
                const scene=new window.MusicScene(document.createElement('canvas'),540,960);
                const base={title:'Test',artist:'Artist',duration:1,intensity:35,effects:{waveform:true}};
                scene.setConfig(base);
                const normal=scene.getLayout(),time=normal.placed.find(r=>r.kind==='progress');
                const artist=normal.placed.find(r=>r.kind==='artist');
                scene.setConfig({...base,layout:{showTimestamps:false}});
                const hidden=scene.getLayout(),hiddenTime=hidden.placed.find(r=>r.kind==='progress');
                const anchors={};
                for(const pos of ['underTitle','center','aboveProgress','coverTop','coverCenter','coverBottom']){
                    scene.setConfig({...base,layout:{waveformPosition:pos}});
                    const l=scene.getLayout();
                    anchors[pos]=l.placed.some(r=>r.kind==='wave')?'outside':
                        l.overlays.find(g=>g.rows.some(r=>r.kind==='wave'))?.zone;
                }
                scene.setConfig({...base,layout:{titlePosition:'above',artistPosition:'coverTop',progressPosition:'coverBottom'}});
                const moved=scene.getLayout();
                return {sameFont:time.timestampSize===artist.size,lessSpace:hidden.cardH<normal.cardH,
                    noTimeSpace:hiddenTime.timeH===0,anchors,
                    titleAbove:moved.placed.find(r=>r.kind==='title').y<moved.ay,
                    artistInside:moved.overlays.find(g=>g.zone==='coverTop')?.rows.some(r=>r.kind==='artist'),
                    progressInside:moved.overlays.find(g=>g.zone==='coverBottom')?.rows.some(r=>r.kind==='progress')};
            }""")
            self.assertTrue(layout["sameFont"])
            self.assertTrue(layout["lessSpace"])
            self.assertTrue(layout["noTimeSpace"])
            self.assertEqual(layout["anchors"],{"underTitle":"outside","center":"outside","aboveProgress":"outside",
                "coverTop":"coverTop","coverCenter":"coverCenter","coverBottom":"coverBottom"})
            self.assertTrue(layout["titleAbove"] and layout["artistInside"] and layout["progressInside"])
            page.locator("#titlePosition").select_option("coverTop")
            page.locator("#artistPosition").select_option("coverTop")
            page.locator("#progressPosition").select_option("coverBottom")
            page.locator("#waveformPosition").select_option("coverCenter")
            page.locator("#showTimestamps").uncheck()
            self.assertTrue(page.locator("#timestampSettings").is_hidden())
            page.locator("#showTimestamps").check()
            self.assertTrue(page.locator("#timestampSettings").is_visible())
            def set_range(selector,value):
                page.locator(selector).evaluate("(e,v)=>{e.value=String(v);e.dispatchEvent(new Event('input',{bubbles:true}));}",value)
            set_range("#timestampSize",135)
            set_range("#waveformHeight",125)
            set_range("#waveformThickness",150)
            set_range("#waveformOpacity",60)
            page.locator(".advanced-effects summary").click()
            set_range("#strength-pulse",20)
            set_range("#strength-shimmer",60)
            self.assertEqual(page.locator("#value-pulse").inner_text(),"20%")
            page.locator("[data-reset=pulse]").click()
            self.assertEqual(page.locator("#value-pulse").inner_text(),"35%")
            set_range("#strength-pulse",20)
            # Exercise new settings, actual optical pixel displacement, and portable styles.
            optical=page.evaluate("""() => {
                const scene=new window.MusicScene(document.createElement('canvas'),200,300);
                scene.setConfig({design:{opticsBackend:'cpu'}});
                const c=scene.ctx;
                for(let x=0;x<200;x++){c.fillStyle='rgb('+x+',0,0)';c.fillRect(x,0,1,300);}
                const a=scene.opticalBackdrop(20,40,160,220,15,0,0);
                const before=a.canvas.getContext('2d').getImageData(0,0,a.canvas.width,a.canvas.height).data.slice();
                const b=scene.opticalBackdrop(20,40,160,220,15,80,0);
                const after=b.canvas.getContext('2d').getImageData(0,0,b.canvas.width,b.canvas.height).data;
                return before.some((v,i)=>Math.abs(v-after[i])>2);
            }""")
            self.assertTrue(optical)
            def design(key,value):
                page.locator("#design-"+key).evaluate("""(e,v)=>{
                    if(e.type==='checkbox')e.checked=v;else e.value=String(v);
                    e.dispatchEvent(new Event('input',{bubbles:true}));
                }""",value)
            design("glassMode","refract")
            design("coverAlignY","bottom")
            design("coverZoom",125)
            design("titleScale",125)
            design("backgroundSource","gradient")
            design("resolution","2160")
            self.assertEqual(page.locator("#resolution").inner_text(),"2160 × 3840")
            design("resolution","1080")
            design("encoder","nvidia")
            page.locator("[data-effect=bgLight]").evaluate("""e=>{e.checked=true;e.dispatchEvent(new Event('input',{bubbles:true}));}""")
            page.locator("#backgroundInput").set_input_files({"name":"background.png","mimeType":"image/png","buffer":png_bytes()})
            page.wait_for_function("!document.getElementById('exportBtn').disabled && document.getElementById('design-backgroundSource').value==='image'")
            page.get_by_text("Saved presets & settings files",exact=True).click()
            page.locator("#presetName").fill("Test style")
            page.locator("#savePreset").click()
            page.wait_for_function("document.getElementById('settingsMessage').textContent==='Preset saved.'")
            preset_id=page.locator("#savedPreset").input_value()
            preset=page.request.get(self.url+"/api/presets/"+preset_id).json()
            self.assertTrue(preset["background"].startswith("data:image/png;base64,"))
            self.assertIsNone(preset.get("track"))
            self.assertEqual(preset["settings"]["design"]["coverAlignY"],"bottom")
            design("coverZoom",80)
            page.locator("#loadPreset").click()
            page.wait_for_function("document.getElementById('settingsMessage').textContent==='Settings applied.'")
            self.assertEqual(page.locator("#design-coverZoom").input_value(),"125")
            with page.expect_download() as downloaded:
                page.locator("#exportSettings").click()
            document=json.loads(Path(downloaded.value.path()).read_text(encoding="utf-8"))
            document["settings"]["design"]["titleFont"]="NonexistentTestFont"
            document["track"]={"title":"Do not replace","artist":"Do not replace"}
            page.locator("#settingsInput").set_input_files({"name":"style.json","mimeType":"application/json","buffer":json.dumps(document).encode()})
            page.wait_for_function("document.getElementById('settingsMessage').textContent.includes('unavailable')")
            self.assertEqual(page.locator("#title").input_value(),"Test track")
            self.assertEqual(page.locator("#design-titleFont").input_value(),"Arial")
            self.assertEqual(page.locator("#design-glassMode").input_value(),"refract")
            self.assertTrue(page.request.delete(self.url+"/api/presets/"+preset_id).ok)
            page.locator("#safeZones").check()
            with page.expect_download() as frame:
                page.locator("#saveFrame").click()
            self.assertTrue(Path(frame.value.path()).read_bytes().startswith(b"\x89PNG"))
            page.set_viewport_size({"width":375,"height":812})
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
            page.set_viewport_size({"width":1280,"height":800})
            page.locator("#fps").select_option("30")
            page.locator("#clip").check()
            page.locator("#start").fill("0.1")
            page.locator("#end").fill("0.6")
            with page.expect_request(lambda r:r.url.endswith("/export") and r.method=="POST") as req:
                page.locator("#exportBtn").click()
            payload=req.value.post_data_json
            self.assertEqual(payload["effectIntensities"],{"shimmer":60,"pulse":20})
            self.assertEqual(payload["layout"]["titlePosition"],"coverTop")
            self.assertEqual(payload["layout"]["artistPosition"],"coverTop")
            self.assertEqual(payload["layout"]["progressPosition"],"coverBottom")
            self.assertEqual(payload["layout"]["waveformPosition"],"coverCenter")
            self.assertEqual(payload["layout"]["timestampSize"],135)
            self.assertEqual(payload["layout"]["waveformHeight"],125)
            self.assertEqual(payload["layout"]["waveformThickness"],150)
            self.assertEqual(payload["layout"]["waveformOpacity"],60)
            self.assertTrue(payload["effects"]["coverRipple"])
            self.assertTrue(payload["effects"]["bgLight"])
            self.assertEqual(payload["design"]["glassMode"],"refract")
            self.assertEqual(payload["design"]["coverAlignY"],"bottom")
            self.assertEqual(payload["design"]["encoder"],"nvidia")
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
