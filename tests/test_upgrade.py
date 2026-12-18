"""Acceptance coverage for the fork-specific Studio upgrade; synthetic media only."""
import base64
import io
import os
import tempfile
import psutil
import json
import subprocess
import time
import unittest
from pathlib import Path

import numpy as np

from analysis import RATE, analyze, classify_sections, rhythm, FPS
from app import app, validate_config, validate_portable, cleanup_assets, write_json
from settings import NEW_EFFECTS, font_manifest, normalize_design
from render import dimensions
import test_app
from test_app import audio_bytes, png_bytes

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


    def test_section_roles_and_variable_tempo(self):
        arc=np.r_[np.full(12,.1),np.linspace(.1,.95,12),np.full(12,.95),
                  np.linspace(.95,.12,6),np.full(10,.12),np.linspace(.12,.95,10),
                  np.full(12,.95),np.linspace(.95,.10,6),np.full(15,.10)]
        result=classify_sections(arc)
        self.assertEqual(result["mode"],"sections",result)
        roles={section["label"] for section in result["sections"]}
        self.assertTrue({"intro","build","climax","breakdown","outro"} <= roles,roles)
        self.assertEqual(len(result["envelope"]),len(arc))
        self.assertEqual(classify_sections(np.full(80,.4))["mode"],"energy")
        self.assertEqual(classify_sections(np.zeros(80))["mode"],"energy")
        kicks=np.zeros(FPS*20)
        kicks[np.array([0,30,60,90,150,180,210,240,270])]=1
        tempo,_=rhythm(kicks,kicks)
        self.assertAlmostEqual(tempo["bpm"],120,delta=2)
        self.assertEqual(tempo["ordinals"][4],5)
        variable=np.zeros(FPS*20)
        variable[[0,30,61,97,135,178,225,279,340,407]]=1
        self.assertIsNone(rhythm(variable,variable)[0]["bpm"])

    def test_asset_collection_preserves_references(self):
        old=app.config["DATA_DIR"]
        try:
            with tempfile.TemporaryDirectory() as temp:
                root=Path(temp);app.config["DATA_DIR"]=root
                assets=root/"assets";assets.mkdir()
                names=[str(i)*64+".png" for i in range(1,5)]
                for name in names:
                    (assets/name).write_bytes(b"test")
                    os.utime(assets/name,(time.time()-90000,time.time()-90000))
                p=root/("a"*32);p.mkdir()
                write_json(p/"asset-lease.json",[names[0]])
                write_json(p/"draft.json",{"config":{"assets":{"mark":names[1]}}})
                write_json(root/"presets.json",[{"document":{"settings":{"assets":{"mark":names[2]}}}}])
                cleanup_assets()
                self.assertTrue(all((assets/name).exists() for name in names[:3]))
                self.assertFalse((assets/names[3]).exists())
        finally:
            app.config["DATA_DIR"]=old

    def test_font_manifest(self):
        design,_=normalize_design({"titleItalic":True,"titleWeight":"700"})
        result=font_manifest(design)
        self.assertIn("title",result["faces"],result["warnings"])
        face=result["faces"]["title"]
        self.assertTrue(face["alias"].startswith("LG-") and face["data"])
        self.assertEqual(face["weight"],"700")
        self.assertEqual(face, font_manifest(design)["faces"]["title"])


class UpgradeBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        test_app.IntegrationTest.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        test_app.IntegrationTest.tearDownClass.__func__(cls)

    def open_studio(self, page):
        upload=page.request.post(self.url+"/upload",multipart={"mode":"studio","file":{
            "name":"song.wav","mimeType":"audio/wav","buffer":audio_bytes(2)}})
        self.assertTrue(upload.ok,upload.text())
        project=upload.json()["project_id"]
        page.goto(self.url+"/studio/"+project)
        page.wait_for_function("!document.getElementById('exportBtn').disabled",timeout=60000)
        return self.url+"/api/projects/"+project

    def change_design(self, page, values):
        page.evaluate("""values=>{
            for(const [key,value] of Object.entries(values)){
                const input=document.getElementById('design-'+key);
                if(input.type==='checkbox')input.checked=value;else input.value=String(value);
                input.dispatchEvent(new Event('input',{bubbles:true}));
            }
        }""",values)

    def test_preset_baseline_survives_history_and_reload(self):
        page=self.browser.new_page(viewport={"width":1280,"height":800})
        try:
            api=self.open_studio(page)
            baseline={"glassMode":"classic","edgeHighlight":17,"fresnel":21,
                      "backgroundSource":"gradient","bgRingsSource":"high","bgRibbonsColor":"#123456"}
            self.change_design(page,baseline)
            page.locator("#title").fill("Independent track title")
            def select(name):
                page.locator("#preset").select_option(name)
            def wait_draft(name,source):
                deadline=time.monotonic()+15
                while time.monotonic()<deadline:
                    response=page.request.get(api+"/draft")
                    self.assertTrue(response.ok,response.text())
                    saved=response.json()
                    if saved and saved.get("preset")==name:
                        base=saved.get("presetBase")
                        if (source is None and base is None) or (base and base.get("backgroundSource")==source):
                            if base:
                                for key,value in baseline.items():
                                    self.assertEqual(base[key],source if key=="backgroundSource" else value,key)
                            return
                    page.wait_for_timeout(200)
                self.fail("Draft did not persist expected preset/baseline: "+str(saved))
            def check_baseline(expected):
                for key,value in expected.items():
                    self.assertEqual(page.locator("#design-"+key).input_value(),str(value),key)
                self.assertEqual(page.locator("#title").input_value(),"Independent track title")
            def check_effects(expected):
                checked=page.evaluate("()=>Array.from(document.querySelectorAll('[data-effect]:checked'),e=>e.dataset.effect)")
                self.assertEqual(set(checked),set(expected))
            select("liquid")
            wait_draft("liquid",None)
            select("midnight")
            wait_draft("midnight","gradient")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"black")
            self.assertEqual(page.locator("#design-glassMode").input_value(),"refract")
            select("glass")
            wait_draft("glass","gradient")
            self.assertEqual(page.locator("#design-bgRingsSource").input_value(),"beat")
            page.locator("#undo").click()
            page.wait_for_function("document.getElementById('preset').value==='midnight' && !document.querySelector('.settings').inert")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"black")
            page.locator("#redo").click()
            page.wait_for_function("document.getElementById('preset').value==='glass' && !document.querySelector('.settings').inert")
            select("liquid")
            check_baseline(baseline)
            check_effects(["pulse","glow","ripple"])
            wait_draft("liquid",None)
            select("midnight")
            wait_draft("midnight","gradient")
            page.reload()
            page.wait_for_function("!document.getElementById('exportBtn').disabled",timeout=60000)
            self.assertEqual(page.locator("#preset").input_value(),"midnight")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"black")
            select("classic")
            check_baseline(baseline)
            check_effects([])
            wait_draft("classic",None)
            # Even a custom-labelled edit must retain the baseline and deliberate source change.
            select("midnight")
            self.change_design(page,{"backgroundSource":"solid"})
            wait_draft("custom","solid")
            page.reload()
            page.wait_for_function("!document.getElementById('exportBtn').disabled",timeout=60000)
            select("liquid")
            check_baseline({**baseline,"backgroundSource":"solid"})
            check_effects(["pulse","glow","ripple"])
        finally:
            page.close()

    def test_original_background_resolution_preview_png_parity(self):
        page=self.browser.new_page(viewport={"width":1280,"height":800})
        try:
            self.open_studio(page)
            page.locator("#preset").select_option("classic")
            page.locator("#backgroundInput").set_input_files({
                "name":"background.png","mimeType":"image/png","buffer":png_bytes()})
            page.wait_for_function("document.getElementById('design-backgroundSource').value==='image' && !document.getElementById('exportBtn').disabled",timeout=60000)
            self.change_design(page,{"backgroundFit":"original","backgroundZoom":100,
                "backgroundBlur":0,"backgroundBrightness":100,"backgroundSaturation":100,
                "backgroundColor":"#000000","backgroundAlignY":"top","showCard":False,
                "resolution":"1080"})
            sample="""c=>{
                const ctx=c.getContext('2d');
                return [.05,.5].map(x=>Array.from(ctx.getImageData(Math.floor(c.width*x),Math.floor(c.height*.05),1,1).data));
            }"""
            def preview():
                return page.locator("#preview").evaluate(sample)
            initial=preview()
            initial_size=page.locator("#preview").evaluate("c=>[c.width,c.height]")
            self.change_design(page,{"resolution":"2160"})
            self.assertEqual(page.locator("#resolution").inner_text(),"2160 × 3840")
            self.assertEqual(page.locator("#preview").evaluate("c=>[c.width,c.height]"),initial_size)
            high=preview()
            # At 4K the normalized 1600px image has margins; in Full HD it fills the width.
            self.assertGreater(initial[0][0],high[0][0]+20,(initial,high))
            self.assertGreater(high[1][0],high[0][0]+20,high)
            with page.expect_download(timeout=60000) as frame:
                page.locator("#saveFrame").click()
            raw=base64.b64encode(Path(frame.value.path()).read_bytes()).decode("ascii")
            exported=page.evaluate("""async raw=>{
                const image=new Image();image.src='data:image/png;base64,'+raw;await image.decode();
                const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
                c.getContext('2d').drawImage(image,0,0);
                return {size:[c.width,c.height],pixels:( """+sample+""" )(c)};
            }""",raw)
            self.assertEqual(exported["size"],[2160,3840])
            self.assertLessEqual(max(abs(a-b) for p,q in zip(high,exported["pixels"]) for a,b in zip(p,q)),8,(high,exported))
            self.change_design(page,{"resolution":"1080"})
            self.assertEqual(preview(),initial)
            # Same aspect ratio, different custom output width, again without changing preview pixels.
            self.change_design(page,{"resolution":"custom","customWidth":2160,"customHeight":3840})
            self.assertEqual(page.locator("#preview").evaluate("c=>[c.width,c.height]"),initial_size)
            self.assertEqual(preview(),high)
        finally:
            page.close()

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

    def test_optical_backend_comparison(self):
        page=self.browser.new_page()
        try:
            page.goto(self.url)
            page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/"static"/"scene.js"))
            result=page.evaluate("""()=>{
                const r=new MusicScene(document.createElement('canvas'),320,240),ctx=r.ctx;
                const c={design:{opticsBackend:'cpu',fresnel:80,chromatic:30,edgeHighlight:60,magnification:120,lensThickness:125}};
                r.setConfig(c);
                for(let x=0;x<320;x++){ctx.fillStyle='rgb('+x%255+','+(x*7)%255+','+(x*3)%255+')';ctx.fillRect(x,0,1,240);}
                const copy=surface=>{const out=document.createElement('canvas');out.width=surface.width;out.height=surface.height;const k=out.getContext('2d');k.drawImage(surface,0,0);return k.getImageData(0,0,out.width,out.height).data;};
                const draw=()=>copy(r.opticalBackdrop(35,25,240,185,24,80,0).canvas);
                const a=draw();
                const knobs={};
                for(const key of ['fresnel','chromatic','edgeHighlight','magnification','lensThickness']){
                    r.setConfig({design:{...c.design,[key]:0}});const b=draw();
                    knobs[key]=a.some((v,i)=>Math.abs(v-b[i])>1);
                }
                r.setConfig({design:{...c.design,opticsBackend:'gpu'}});const b=draw();
                let max=0;for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]));
                return {knobs,max,backend:r.opticsBackendUsed,comparison:r.opticsChoice};
            }""")
            self.assertTrue(all(result["knobs"].values()),result)
            self.assertLessEqual(result["max"],4,result)
            self.assertIn(result["backend"],("cpu","gpu"))
            if result["backend"]=="gpu": self.assertTrue(result["comparison"]["equivalent"])
        finally:
            page.close()

    def test_blending_and_signature_geometry(self):
        page=self.browser.new_page()
        try:
            page.goto(self.url)
            page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/"static"/"scene.js"))
            result=page.evaluate("""async keys=>{
                const r=new MusicScene(document.createElement('canvas'),320,320);
                const f=Array(60).fill(.8),ctx=r.ctx;
                r.setAnalysis({fps:60,frames:Array.from({length:121},(_,i)=>Array(60).fill(i%30<3?220:55))});
                const base={title:'',artist:'',duration:2,start:.5,end:1.5,intensity:100,design:{backgroundSource:'solid',backgroundColor:'#555555',backgroundBrightness:100,backgroundBlur:0,backgroundZoom:100}};
                const snapshot=()=>ctx.getImageData(0,0,320,320).data;
                function composite(design,effects){r.setConfig({...base,design:{...base.design,...design},effects});r.drawBackground(.7,f);r.drawNewEffects(.7,f);return snapshot();}
                const modes=['source-over','screen','lighter','soft-light','overlay','lighten'],baseline=composite({},{});
                const changes={},zero={};
                for(const mode of modes){
                    const d={bgRibbonsBlend:mode,bgRibbonsColor:'#d58b7a',bgRibbonsPalette:'custom',bgRibbonsOpacity:100};
                    const visible=composite(d,{bgRibbons:true}),hidden=composite({...d,bgRibbonsOpacity:0},{bgRibbons:true});
                    changes[mode]=visible.some((v,i)=>Math.abs(v-baseline[i])>1);
                    zero[mode]=hidden.every((v,i)=>v===baseline[i]);
                }
                const stack=Object.fromEntries(keys.map(k=>[k,true])),style={backgroundSource:'black'};
                for(const k of keys){style[k+'Blend']='lighter';style[k+'Opacity']=100;}
                const stacked=composite(style,stack);let blown=0,sum=0;
                for(let p=0;p<stacked.length;p+=4){if(stacked[p]>250&&stacked[p+1]>250&&stacked[p+2]>250)blown++;sum+=stacked[p]+stacked[p+1]+stacked[p+2];}
                const markCanvas=document.createElement('canvas');markCanvas.width=markCanvas.height=20;
                const m=markCanvas.getContext('2d');m.fillStyle='#ff0033';m.fillRect(3,3,14,14);
                await r.setMark(markCanvas.toDataURL());
                const mark={backgroundSource:'black',showCard:false,coverSize:50,markMode:'image',markSize:10,markX:90,markY:10,markOpacity:100};
                const drawMark=scale=>{r.setConfig({...base,effects:{},design:{...mark,cardScale:scale}});r.draw(1);return ctx.getImageData(268,12,44,44).data;};
                const a=drawMark(65),b=drawMark(100);
                const isolated=a.every((v,i)=>v===b[i])&&a.some((v,i)=>i%4===0&&v===255);
                return {changes,zero,blown:blown/(320*320),sum,isolated,state:ctx.globalCompositeOperation,alpha:ctx.globalAlpha};
            }""",list(NEW_EFFECTS))
            self.assertTrue(all(result["changes"].values()),result)
            self.assertTrue(all(result["zero"].values()),result)
            self.assertLess(result["blown"],.05,result)
            self.assertGreater(result["sum"],0)
            self.assertTrue(result["isolated"],result)
            self.assertEqual(result["state"],"source-over")
            self.assertEqual(result["alpha"],1)
        finally:
            page.close()

    def test_manual_grid_and_static_response(self):
        page=self.browser.new_page()
        try:
            page.goto(self.url)
            page.add_script_tag(path=str(Path(__file__).resolve().parents[1]/"static"/"scene.js"))
            result=page.evaluate("""()=>{
                const r=new MusicScene(document.createElement('canvas'),360,640);
                const frames=Array.from({length:601},()=>[200,180,140,110,...Array(56).fill(128)]);
                r.setAnalysis({fps:60,frames,arc:[.2,.7,1,.4]});
                const base={title:'Test',artist:'Artist',duration:10,start:2,end:6,intensity:80,
                   effects:{pulse:true,spectrum:true},design:{alignX:'center',alignY:'center',showCard:false,beatMode:'manual',bpm:123,beatPhase:.113,bgRibbonsSource:'beat',bgRibbonsDivision:'2',bgRibbonsRelease:0}};
                r.setConfig(base);
                const indices=r.beatIndices('bgRibbons',frames,60);
                const pulses=frames.map((_,i)=>r.response('bgRibbons',i/60)).filter(x=>x>.9).length;
                r.draw(3);const bounds=r.lastDrawLayout.bounds;
                r.setConfig({...base,design:{...base.design,pulseSensitivity:0}});
                const zero=r.response('pulse',3);
                r.setConfig({...base,design:{...base.design,pulseSource:'static'}});
                const still=r.response('pulse',3);
                r.setConfig({...base,design:{...base.design,pulseSource:'legacy'}});
                const legacy=r.response('pulse',3);
                r.setAnalysis({fps:60,frames:frames.map(row=>row.map(()=>0)),arc:[0]});
                const silence=r.response('bgRibbons',indices[0]/60);
                r.setAnalysis({fps:60,frames,arc:[.2,.7,1,.4],musicalArc:{envelope:[.1,.2,1,.2]}});
                r.setConfig({...base,design:{...base.design,dynamicsAmount:100,dynamicsSmoothness:0}});
                const earlier=r.arc(0),later=r.arc(2);
                r.setConfig({...base,start:1,end:3,design:{...base.design,dynamicsAmount:100,dynamicsSmoothness:0}});
                const clip=r.arc(2);
                r.setConfig(base);const original=r.arc(2);
                return {pulses,expected:indices.length,zero,still,legacy,silence,earlier,later,clip,original,center:[(bounds.left+bounds.right)/2,(bounds.top+bounds.bottom)/2]};
            }""")
            self.assertEqual(result["pulses"],result["expected"],result)
            self.assertEqual(result["zero"],0)
            self.assertEqual(result["still"],0)
            self.assertIsNone(result["legacy"])
            self.assertEqual(result["silence"],0)
            self.assertGreater(result["later"],result["earlier"])
            self.assertEqual(result["later"],result["clip"])
            self.assertEqual(result["original"],1)
            self.assertAlmostEqual(result["center"][0],180,places=3)
            self.assertAlmostEqual(result["center"][1],320,places=3)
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
            uploaded_webm=upload_asset(webm,"video/webm")
            self.assertTrue(uploaded_webm.ok,uploaded_webm.text())
            webm_asset=Path(app.config["DATA_DIR"])/"assets"/uploaded_webm.json()["asset"]
            webm_stream=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-of","json",str(webm_asset)]))["streams"][0]
            self.assertEqual((webm_stream["width"],webm_stream["height"],webm_stream["codec_name"]),(96,160,"vp8"))
            result=upload_asset(video,"video/mp4")
            self.assertTrue(result.ok,result.text())
            asset=result.json()["asset"]
            normalized=Path(app.config["DATA_DIR"])/"assets"/asset
            streams=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_streams","-of","json",str(normalized)]))["streams"]
            self.assertEqual([x["codec_type"] for x in streams],["video"])
            self.assertEqual((streams[0]["width"],streams[0]["height"]),(160,96))
            bad=page.request.post(api+"/asset/video",multipart={"file":{"name":"bad.mp4","mimeType":"video/mp4","buffer":b"invalid"}})
            self.assertEqual(bad.status,400)
            config={"format":"916","fps":30,"start":.2,"end":.6,"intensity":50,
                    "title":"Saved title","artist":"Artist","assets":{"video":asset},
                    "design":{"backgroundSource":"video","backgroundBlur":0,"backgroundBrightness":100,
                              "backgroundZoom":100,"glassMode":"refract","resolution":"custom",
                              "customWidth":256,"customHeight":384,"transport":"png","videoSpeed":125,
                              "videoOffset":.1,"progressReference":"clip","markMode":"text","markText":"Mark",
                              "titleItalic":True,"visualFadeIn":.05,"visualFadeOut":.05,"audioFadeIn":.12,"audioFadeOut":.12},"effects":{"bgRibbons":True}}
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
            page.reload()
            page.wait_for_function("!document.getElementById('exportBtn').disabled",timeout=60000)
            self.assertEqual(page.locator("#title").input_value(),"Edited title")
            self.assertEqual(page.locator("#design-backgroundSource").input_value(),"video")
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
                scene.setConfig({...config,design:{...config.design,backgroundBrightness:0,videoSpeed:125,videoOffset:.2}});await scene.drawAt(.4);const filtered=scene.canvas.toDataURL(),seek=scene.video.currentTime;
                scene.setConfig({...config,effects:{},design:{...config.design,videoLoop:false}});await scene.drawAt(4);const hold=scene.video.currentTime;
                await scene.drawAt(6);return [a!==b,a===c,Math.abs(hold-scene.video.currentTime)<.001,scene.video.muted,filtered!==a,Math.abs(seek-.7)<.02];
            }""",result.json()["url"])
            self.assertTrue(all(hashes),hashes)
            # Small representative frame benchmark; no long 4K encode in CI.
            def rss():
                process=psutil.Process()
                total=0
                for item in [process,*process.children(recursive=True)]:
                    try:
                        total+=item.memory_info().rss
                    except (psutil.NoSuchProcess,psutil.AccessDenied):
                        pass
                return total
            page.expose_function("measureRSS",rss)
            profile=page.evaluate("""async ({url,keys})=>{
                let results=[];
                for(const [w,h] of [[1080,1920],[2160,3840]])for(const fps of [30,60]){
                    const scene=new MusicScene(document.createElement('canvas'),w,h);
                    scene.setConfig({title:'Thin text / dark gradient',artist:'Studio',duration:2,intensity:50,
                        effects:Object.fromEntries([...keys,'bgPulse','bgRipple','bgMotion','bgShimmer','bgBokeh','bgRays','pulse','ripple','coverLight','spectrum','waveform'].map(k=>[k,true])),
                        design:{backgroundSource:'video',backgroundBrightness:45,backgroundBlur:2,glassMode:'refract'}});
                    scene.setAnalysis({fps:60,frames:Array.from({length:121},(_,i)=>Array.from({length:60},(_,j)=>j<4?(i%30<4?255:50):128)),tempo:{bpm:120,beats:[0,.5,1,1.5,2],ordinals:[0,1,2,3,4]},musicalArc:{envelope:[.2,1]}});
                    await scene.setVideo(url);
                    const baselineRSS=await window.measureRSS(),start=performance.now();
                    for(let i=0;i<2;i++)await scene.drawAt(.2+i/fps);
                    let sampledRSS=await window.measureRSS();
                    const draw=performance.now()-start,ctx=scene.ctx;
                    const transport=[];
                    const sample=document.createElement('canvas');sample.width=256;sample.height=256;
                    const sc=sample.getContext('2d',{willReadFrequently:true});
                    const crop=im=>{const out=new Uint8ClampedArray(256*256*4*3);let i=0;for(const [x,y] of [[.10,.10],[.32,.32],[.45,.62]]){sc.drawImage(im,Math.round(w*x),Math.round(h*y),256,256,0,0,256,256);out.set(sc.getImageData(0,0,256,256).data,i++*256*256*4);}return out;};
                    const reference=crop(scene.canvas);
                    for(const mime of ['image/jpeg','image/png']){
                        const before=performance.now(),data=scene.canvas.toDataURL(mime,.96);
                        const ms=performance.now()-before,image=new Image();image.src=data;await image.decode();
                        const actual=crop(image);let sum=0;for(let i=0;i<actual.length;i++)sum+=Math.abs(actual[i]-reference[i]);
                        sampledRSS=Math.max(sampledRSS,await window.measureRSS());
                        transport.push({mime,ms,base64Chars:data.length,mae:sum/actual.length});
                    }
                    results.push({w,h,fps,drawMs:draw,decodeMs:scene.decodeMs,opticsMs:scene.opticsMs,
                        canvasBytes:w*h*4,baselineRSS,sampledRSS,backend:scene.opticsBackendUsed,comparison:scene.opticsChoice,transport});
                    scene.dispose();
                }
                const gl=document.createElement('canvas').getContext('webgl2');
                return {cases:results,webgl2Available:!!gl};
            }""",{"url":result.json()["url"],"keys":list(NEW_EFFECTS)})
            print("Studio frame benchmark:",json.dumps(profile),flush=True)
            self.assertEqual(len(profile["cases"]),4)
            for case in profile["cases"]:
                self.assertEqual(case["transport"][1]["mae"],0,case)
                self.assertGreater(case["sampledRSS"],0)
                self.assertIn(case["backend"],("cpu","gpu"))
                if case["backend"]=="gpu": self.assertTrue(case["comparison"]["equivalent"])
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
            # Measure the steady 1500 Hz music component, not varying kick energy.
            def amplitude(segment):
                return abs(np.dot(segment,np.exp(-2j*np.pi*1500*np.arange(len(segment))/24000)))/len(segment)
            middle=amplitude(samples[4200:4800])
            self.assertGreater(middle,.01)
            self.assertLess(amplitude(samples[:600]),middle*.5)
            self.assertLess(amplitude(samples[-600:]),middle*.5)
            self.assertTrue((output.parent/"render-profile.json").is_file())
            recorded=json.loads((output.parent/"render-profile.json").read_text())
            self.assertGreater(recorded["peak_process_tree_rss_bytes"],0)
            self.assertIn(recorded["optics_backend"],("cpu","gpu"))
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
            self.assertTrue(page.request.delete(api+"/draft",data={"revision":int(time.time()*1000)+10000}).ok)
            self.assertEqual(page.request.put(api+"/draft",data={"config":config,"position":.4,"clip":True,"revision":1}).json()["status"],"discarded")
            self.assertIsNone(page.request.get(api+"/draft").json())
        finally:
            page.close()


if __name__=="__main__":
    unittest.main()
