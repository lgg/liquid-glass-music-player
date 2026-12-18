"""Acceptance coverage for the fork-specific Studio upgrade; synthetic media only."""
import io
import json
import subprocess
import time
import unittest
from pathlib import Path

import numpy as np

from analysis import RATE, analyze
from app import app, validate_config, validate_portable
from settings import NEW_EFFECTS
from render import dimensions
import test_app
from test_app import audio_bytes

META={"duration":10,"title":"Test","artist":"Artist"}


class UpgradeSchemaTest(unittest.TestCase):
    def test_roundtrip(self):
        design={"titleItalic":True,"titleUnderline":True,"titleStrike":True,"titleWeight":"700",
                "artistItalic":True,"timeUnderline":True,"alignX":"center","alignY":"center",
                "lensThickness":140,"edgeHighlight":30,"magnification":120,"fresnel":60,"chromatic":12,
                "resolution":"custom","customWidth":720,"customHeight":1280,"transport":"png",
                "beatMode":"manual","bpm":124,"beatPhase":.25,"dynamicsAmount":50,
                "visualFadeIn":1,"visualFadeOut":2,"audioFadeIn":.5,"audioFadeOut":.6,
                "markMode":"text","markText":"Signature","markItalic":True,"progressReference":"clip"}
        for k in NEW_EFFECTS:
            design.update({k+"Blend":"overlay",k+"Color":"#aabbcc",k+"Palette":"custom",k+"Opacity":40,
                           k+"Speed":55,k+"Scale":110,k+"Source":"beat",k+"Division":"4",
                           k+"Minimum":10,k+"Maximum":70,k+"Sensitivity":85,k+"Attack":50,k+"Release":450})
        raw={"format":"916","fps":60,"design":design,"effects":{k:True for k in NEW_EFFECTS}}
        doc=validate_portable({"version":1,"settings":raw})
        self.assertEqual(dimensions(doc["settings"]),(720,1280))
        for key,val in design.items():
            self.assertEqual(doc["settings"]["design"][key],val,key)
        self.assertEqual(validate_portable(doc)["settings"],doc["settings"])
        for bad in [{"customWidth":721},{"customWidth":4096,"customHeight":4096},
                    {"bgRibbonsMinimum":90,"bgRibbonsMaximum":20}]:
            with self.assertRaises(ValueError):
                validate_config({**raw,"design":{**design,**bad}},META)
        default=validate_config({"format":"916","fps":30},META)
        self.assertTrue(all(not default["effects"][k] for k in NEW_EFFECTS))
        self.assertEqual(default["design"]["alignX"],"original")

    def test_tempo_and_arc(self):
        t=np.arange(RATE*8)/RATE
        samples=np.sin(2*np.pi*60*t)*(np.mod(t,.5)<.065)
        info=analyze(samples)
        self.assertIsNotNone(info["tempo"]["bpm"])
        self.assertAlmostEqual(info["tempo"]["bpm"],120,delta=5)
        self.assertGreaterEqual(info["tempo"]["confidence"],.75)
        silent=analyze(np.zeros(RATE*3))
        self.assertIsNone(silent["tempo"]["bpm"])
        self.assertEqual(max(silent["arc"]),0)
        self.assertEqual(info,analyze(samples))
        sparse=np.sin(2*np.pi*85*t)*((t<.08)|((t>2)&(t<2.1))|((t>6.1)&(t<6.2)))
        self.assertIsNone(analyze(sparse)["tempo"]["bpm"])


class UpgradeBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        test_app.IntegrationTest.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        test_app.IntegrationTest.tearDownClass.__func__(cls)

    def test_scene_effects_center_and_timing(self):
        page=self.browser.new_page()
        try:
            page.goto(self.url)
            page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/"static"/"scene.js"))
            result=page.evaluate("""keys=>{
                const scene=new MusicScene(document.createElement('canvas'),360,640),ctx=scene.ctx;
                const base={title:'Title',artist:'Artist',duration:8,start:2,end:6,intensity:80,
                    effects:{waveform:true},design:{alignX:'center',alignY:'center',backgroundSource:'black'}};
                const center=[],progress=[];
                for(const card of [true,false])for(const show of [true,false])for(const timestamps of [true,false]){
                    scene.setConfig({...base,layout:{showTimestamps:timestamps,progressPosition:'coverBottom'},design:{...base.design,showCard:card,showProgress:show}});
                    const l=scene.getLayout(),b=l.bounds;
                    center.push(Math.abs((b.left+b.right)/2-180)<.001&&Math.abs((b.top+b.bottom)/2-320)<.001);
                    const row=l.overlays.flatMap(x=>x.rows).find(r=>r.kind==='progress');
                    progress.push(show?!!row&&(timestamps?row.timeH>0:row.timeH===0):!row);
                }
                const signature=()=>scene.canvas.toDataURL();
                const effects={},f=Array.from({length:481},(_,i)=>Array.from({length:60},(_,j)=>j<4?(i%30<4?255:50):128));
                scene.setAnalysis({fps:60,frames:f,tempo:{bpm:120,beats:[0,.5,1,1.5,2,2.5,3]},arc:[.1,.2,.3,.8,1,.6,.3,.1]});
                for(const key of keys){
                    scene.setConfig({...base,effects:{[key]:true},design:{...base.design,[key+'Opacity']:0}});
                    scene.draw(.5);const off=signature();
                    scene.setConfig({...base,effects:{[key]:true},design:{...base.design,[key+'Opacity']:100}});
                    scene.draw(.5);const first=signature();scene.draw(1.7);const moved=signature();scene.draw(.5);
                    effects[key]=off!==first&&first!==moved&&first===signature();
                }
                scene.setConfig({...base,design:{...base.design,titleItalic:true,titleUnderline:true,titleStrike:true,titleWeight:'700'}});
                scene.draw(3);const decorated=signature();scene.setConfig(base);scene.draw(3);const plain=signature();
                scene.setConfig({...base,design:{...base.design,visualFadeIn:1}});scene.draw(2);const start=ctx.getImageData(180,320,1,1).data;
                scene.setConfig({...base,design:{...base.design,beatMode:'manual',bpm:120,beatPhase:.25,bgRibbonsSource:'beat',bgRibbonsDivision:'2',bgRibbonsRelease:0}});
                const beat=scene.response('bgRibbons',.25),skipped=scene.response('bgRibbons',.75);
                scene.draw(3);const a=signature();scene.draw(5);scene.draw(3);const b=signature();
                return {center:center.every(Boolean),progress:progress.every(Boolean),effects,decorated:decorated!==plain,
                        fade:start[0]===0&&start[1]===0&&start[2]===0,beat,skipped,deterministic:a===b};
            }""",list(NEW_EFFECTS))
            self.assertTrue(result["center"] and result["progress"],result)
            self.assertTrue(all(result["effects"].values()),result)
            self.assertTrue(result["decorated"] and result["fade"] and result["deterministic"],result)
            self.assertGreater(result["beat"],.8)
            self.assertLess(result["skipped"],.1)
        finally:
            page.close()

    def test_video_draft_export_and_audio_isolation(self):
        page=self.browser.new_page(viewport={"width":1280,"height":800})
        try:
            upload=page.request.post(self.url+"/upload",multipart={"mode":"studio","file":{
                "name":"song.wav","mimeType":"audio/wav","buffer":audio_bytes(2)}})
            self.assertTrue(upload.ok,upload.text())
            project=upload.json()["project_id"]
            api=self.url+"/api/projects/"+project
            folder=Path(self.temp.name)
            video=folder/"video.mp4"
            webm=folder/"video.webm"
            subprocess.run(["ffmpeg","-v","error","-y","-f","lavfi","-i","testsrc2=size=160x96:rate=15",
                            "-f","lavfi","-i","sine=frequency=3000:sample_rate=24000","-t","1.2",
                            "-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",str(video)],check=True)
            subprocess.run(["ffmpeg","-v","error","-y","-f","lavfi","-i","testsrc2=size=96x160:rate=20",
                            "-t","0.8","-an","-c:v","libvpx",str(webm)],check=True)
            def upload_asset(file,mime):
                return page.request.post(api+"/asset/video",multipart={"file":{"name":file.name,"mimeType":mime,"buffer":file.read_bytes()}})
            self.assertTrue(upload_asset(webm,"video/webm").ok)
            result=upload_asset(video,"video/mp4")
            self.assertTrue(result.ok,result.text())
            asset=result.json()["asset"]
            normalized=Path(app.config["DATA_DIR"])/"assets"/asset
            streams=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-of","json",str(normalized)]))["streams"]
            self.assertEqual([x["codec_type"] for x in streams],["video"])
            bad=page.request.post(api+"/asset/video",multipart={"file":{"name":"bad.mp4","mimeType":"video/mp4","buffer":b"invalid"}})
            self.assertEqual(bad.status,400)
            config={"format":"916","fps":30,"start":.2,"end":.6,"intensity":50,
                    "title":"Saved title","artist":"Artist","assets":{"video":asset},
                    "design":{"backgroundSource":"video","backgroundBlur":0,"backgroundBrightness":100,
                              "backgroundZoom":100,"glassMode":"refract","resolution":"custom",
                              "customWidth":256,"customHeight":384,"transport":"png","videoSpeed":125,
                              "videoOffset":.1,"progressReference":"clip","markMode":"text","markText":"Mark",
                              "titleItalic":True,"visualFadeIn":.05},"effects":{"bgRibbons":True}}
            doc={"version":1,"settings":config}
            saved=page.request.post(self.url+"/api/presets",data={"name":"Video style","document":doc})
            self.assertTrue(saved.ok,saved.text())
            self.assertEqual(page.request.get(self.url+"/api/presets/"+saved.json()["id"]).json()["settings"]["assets"]["video"],asset)
            missing=page.request.post(self.url+"/api/settings/validate",data={"version":1,"settings":{**config,"assets":{"video":"0"*64+".webm"}}}).json()
            self.assertEqual(missing["settings"]["design"]["backgroundSource"],"cover")
            self.assertTrue(missing["warnings"])
            self.assertTrue(page.request.put(api+"/draft",data={"config":config,"position":.4,"clip":True}).ok)
            page.goto(self.url+"/studio/"+project)
            page.wait_for_function("!document.getElementById('exportBtn').disabled",timeout=60000)
            self.assertEqual(page.locator("#title").input_value(),"Saved title")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"video")
            self.assertEqual(page.locator("#resolution").inner_text(),"256 × 384")
            page.locator("#title").fill("Edited title")
            page.wait_for_function("!document.getElementById('undo').disabled")
            page.locator("#undo").click()
            page.wait_for_function("document.getElementById('title').value==='Saved title'")
            page.locator("#redo").click()
            page.wait_for_function("document.getElementById('title').value==='Edited title'")
            page.wait_for_function("document.getElementById('draftStatus').textContent.includes('saved')",timeout=10000)
            with page.expect_download(timeout=60000) as frame:
                page.locator("#saveFrame").click()
            self.assertTrue(Path(frame.value.path()).read_bytes().startswith(b"\x89PNG"))
            # Seek/loop/hold behavior exercises the actual decoded frame and composited optics.
            page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/"static"/"scene.js"))
            hashes=page.evaluate("""async url=>{
                const scene=new MusicScene(document.createElement('canvas'),256,384);
                const config={title:'Test',artist:'Track',duration:2,intensity:50,effects:{bgRibbons:true},
                    design:{backgroundSource:'video',backgroundBlur:0,backgroundZoom:100,glassMode:'refract'}};
                scene.setConfig(config);await scene.setVideo(url);
                await scene.drawAt(.1);const a=scene.canvas.toDataURL();await scene.drawAt(.7);const b=scene.canvas.toDataURL();
                await scene.drawAt(.1);const c=scene.canvas.toDataURL();
                scene.setConfig({...config,effects:{},design:{...config.design,videoLoop:false}});await scene.drawAt(4);const hold=scene.video.currentTime;
                await scene.drawAt(6);return [a!==b,a===c,Math.abs(hold-scene.video.currentTime)<.001,scene.video.muted];
            }""",result.json()["url"])
            self.assertTrue(all(hashes),hashes)
            # Small representative frame benchmark; no long 4K encode in CI.
            profile=page.evaluate("""async ({url,keys})=>{
                let results=[];
                for(const [w,h] of [[1080,1920],[2160,3840]])for(const fps of [30,60]){
                    const scene=new MusicScene(document.createElement('canvas'),w,h);
                    scene.setConfig({title:'Thin text / dark gradient',artist:'Studio',duration:2,intensity:50,
                        effects:Object.fromEntries(keys.map(k=>[k,true])),
                        design:{backgroundSource:'video',backgroundBrightness:45,backgroundBlur:2,glassMode:'refract'}});
                    await scene.setVideo(url);
                    const start=performance.now();
                    for(let i=0;i<2;i++)await scene.drawAt(.2+i/fps);
                    const draw=performance.now()-start,ctx=scene.ctx;
                    const transport=[];
                    for(const mime of ['image/jpeg','image/png']){
                        const before=performance.now(),data=scene.canvas.toDataURL(mime,.96);
                        transport.push({mime,ms:performance.now()-before,base64Chars:data.length});
                    }
                    results.push({w,h,fps,drawMs:draw,decodeMs:scene.decodeMs,opticsMs:scene.opticsMs,
                        canvasBytes:w*h*4,transport});
                    await scene.setVideo(null);
                }
                const gl=document.createElement('canvas').getContext('webgl2');
                return {cases:results,webgl2Available:!!gl};
            }""",{"url":result.json()["url"],"keys":list(NEW_EFFECTS)})
            print("Studio frame benchmark:",json.dumps(profile),flush=True)
            self.assertEqual(len(profile["cases"]),4)
            response=page.request.post(api+"/export",data=config)
            self.assertEqual(response.status,202,response.text())
            for _ in range(120):
                status=page.request.get(api+"/export").json()
                if status["state"] in ("done","error","cancelled"):break
                time.sleep(.5)
            self.assertEqual(status["state"],"done",status)
            output=Path(app.config["DATA_DIR"])/project/"render.mp4"
            probe=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-of","json",str(output)]))
            self.assertEqual([(x["codec_type"],x["codec_name"]) for x in probe["streams"]],[("video","h264"),("audio","aac")])
            samples=np.frombuffer(subprocess.check_output(["ffmpeg","-v","error","-i",str(output),"-vn","-ac","1","-ar","24000","-f","f32le","pipe:1"]),dtype="<f4")
            spectrum=np.abs(np.fft.rfft(samples*np.hanning(len(samples))))
            freqs=np.fft.rfftfreq(len(samples),1/24000)
            self.assertGreater(spectrum[(freqs>1400)&(freqs<1600)].max(),10*spectrum[(freqs>2900)&(freqs<3100)].max())
            self.assertTrue((output.parent/"render-profile.json").is_file())
            self.assertFalse((output.parent/"render.partial.mp4").exists())
            # Cancellation never replaces a completed export or leaves a partial file.
            response=page.request.post(api+"/export",data={**config,"start":0,"end":2,"fps":60})
            self.assertEqual(response.status,202)
            page.request.post(api+"/cancel")
            for _ in range(120):
                status=page.request.get(api+"/export").json()
                if status["state"] in ("done","cancelled","error"):break
                time.sleep(.25)
            self.assertEqual(status["state"],"cancelled",status)
            self.assertFalse((output.parent/"render.partial.mp4").exists())
            self.assertTrue(page.request.delete(api+"/draft").ok)
        finally:
            page.close()


if __name__=="__main__":
    unittest.main()
