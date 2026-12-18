(() => {
    const $=id=>document.getElementById(id);
    const project=JSON.parse($('project').textContent);
    const api='/api/projects/'+project.id;
    const sizes={916:[1080,1920],169:[1920,1080],11:[1080,1080]};
    const effects=['pulse','glow','ripple','waveform','spectrum','coverLight','shimmer','coverRipple','coverMotion','bgPulse','bgLight','bgRipple','bgMotion','bgShimmer','bgBokeh','bgRays','bgRibbons','bgCaustics','bgRings','bgVelvet','bgTrails','bgSweep'];
    const overrides={};
    const presets={
        classic:[0,[]],liquid:[35,['pulse','glow','ripple']],
        deep:[22,['pulse','glow','ripple','waveform']],
        club:[75,['pulse','glow','ripple','spectrum']],
        spectrum:[52,['glow','spectrum','waveform']],
        luxury:[35,['pulse','glow','ripple','waveform','coverLight','shimmer','coverMotion']],
        velvet:[35,['bgVelvet','bgRibbons']],intimate:[30,['bgCaustics','bgTrails']],glass:[55,['bgRings','bgRibbons']],midnight:[28,['bgSweep']]
    };
    const effectInputs=Object.fromEntries(effects.map(k=>[k,document.querySelector('[data-effect="'+k+'"]')]));
    const designInputs=Array.from(document.querySelectorAll('[data-design]'));
    function readDesign(){return Object.fromEntries(designInputs.map(input=>[input.dataset.design,input.type==='checkbox'?input.checked:input.type==='range'?Number(input.value):input.value]));}
    let coverUrl=project.cover_url,backgroundUrl=project.background_url,assets={},comparison=false;
    const assetURL=id=>id?'/assets/'+id:null;
    const initialDesign=readDesign();
    let settingsBusy=false;
    const audio=$('previewAudio'),canvas=$('preview');
    const renderer=new window.MusicScene(canvas,540,960);
    let ready=false,busy=false,pollTimer,coverBusy=false,animation;
    const formatTime=t=>{
        const s=Math.floor(Math.max(0,t||0));
        return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
    };
    async function json(url,options) {
        const response=await fetch(url,options);
        const data=await response.json();
        if (!response.ok) throw new Error(data.error||'Request failed');
        return data;
    }
    function config() {
        const design=readDesign();
        return {
            title:$('title').value,artist:$('artist').value,duration:project.duration,
            effects:Object.fromEntries(effects.map(k=>[k,effectInputs[k].checked])),
            intensity:Number($('intensity').value),effectIntensities:{...overrides},design,assets:{...assets},outputWidth:design.resolution==='custom'?design.customWidth:sizes[$('format').value][0]*(design.resolution==='2160'?2:1),
            layout:{
                titlePosition:$('titlePosition').value,artistPosition:$('artistPosition').value,
                progressPosition:$('progressPosition').value,showTimestamps:$('showTimestamps').checked,
                timestampSize:Number($('timestampSize').value),waveformPosition:$('waveformPosition').value,
                waveformHeight:Number($('waveformHeight').value),waveformThickness:Number($('waveformThickness').value),
                waveformOpacity:Number($('waveformOpacity').value)
            },
            format:$('format').value,fps:Number($('fps').value),
            start:$('clip').checked?Number($('start').value):0,
            end:$('clip').checked?Number($('end').value):project.duration
        };
    }
    function outputSize(c=config()){return c.design.resolution==='custom'?[c.design.customWidth,c.design.customHeight]:sizes[c.format].map(n=>n*(c.design.resolution==='2160'?2:1));}
    let drawing=false,pending=false;
    function drawPreview(){
        if(renderer.design().backgroundSource==='video'&&renderer.video){
            if(drawing){pending=true;return;}drawing=true;
            renderer.drawAt(audio.currentTime).then(drawGuides).catch(e=>{$('previewStatus').textContent=e.message;}).finally(()=>{drawing=false;if(pending){pending=false;drawPreview();}});
        }else{renderer.draw(audio.currentTime);drawGuides();}
    }
    function drawGuides(){
        if(!$('safeZones').checked||document.fullscreenElement)return;
        const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
        c.save();c.strokeStyle='rgba(255,255,255,.75)';c.lineWidth=1;c.setLineDash([6,6]);
        if(w<h)c.strokeRect(w*.08,h*.12,w*.76,h*.64);
        else c.strokeRect(w*.06,h*.08,w*.88,h*.84);
        c.restore();
    }
    function resize() {
        const c=config(),[w,h]=c.design.resolution==='custom'?outputSize(c):sizes[c.format];
        const factor=Math.min(.5,960/Math.max(w,h));
        renderer.resize(Math.max(1,Math.round(w*factor)),Math.max(1,Math.round(h*factor)));
        // Keep the entire scene visible; the canvas's intrinsic aspect ratio is unchanged.
        canvas.style.aspectRatio=w+' / '+h;
        canvas.style.width='auto';canvas.style.height='auto';
        $('resolution').textContent=outputSize().join(' × ');
    }
    function refresh() {
        const c=config();
        if(renderer.analysis){const tempo=renderer.analysis.tempo||{},arc=renderer.analysis.arc||[];const level=arc[Math.min(arc.length-1,Math.floor(audio.currentTime))]??0;$('tempoStatus').textContent=(c.design.beatMode==='manual'?'Manual '+c.design.bpm+' BPM':tempo.bpm?'Estimated '+tempo.bpm+' BPM · confidence '+Math.round(tempo.confidence*100)+'%':'Tempo unknown · manual correction available')+' · energy '+Math.round(level*100)+'%';}
        renderer.setConfig(comparison?{...c,effects:{},design:{...c.design,dynamicsAmount:0}}:c);
        $('intensityValue').textContent=c.intensity+'%';
        for(const k of effects){
            const override=Object.hasOwn(overrides,k),value=override?overrides[k]:c.intensity;
            $('strength-'+k).value=value;
            $('value-'+k).textContent=value+'%';
            const reset=document.querySelector('[data-reset="'+k+'"]');
            reset.hidden=!override;
            const row=document.querySelector('[data-intensity-row="'+k+'"]');
            row.classList.toggle('disabled',!effectInputs[k].checked);
        }
        $('timestampSettings').hidden=!c.layout.showTimestamps;
        $('waveformSettings').hidden=!c.effects.waveform;
        for(const id of ['timestampSize','waveformHeight','waveformThickness','waveformOpacity'])
            $(id+'Value').textContent=c.layout[id]+'%';
        $('clipRange').hidden=!$('clip').checked;
        for(const out of document.querySelectorAll('[data-design-output]'))out.textContent=c.design[out.dataset.designOutput]+out.dataset.unit;
        $('resolution').textContent=outputSize(c).join(' × ');
        $('exportSummary').textContent=outputSize(c).join(' × ')+' · '+c.fps+' FPS · '+formatTime(Math.max(0,c.end-c.start))+' · MP4';
        drawPreview();
        $('previewTime').textContent=formatTime(audio.currentTime);
        $('seek').value=audio.currentTime;
        scheduleHistory();
    }
    function tick() {
        drawPreview();
        $('previewTime').textContent=formatTime(audio.currentTime);
        $('seek').value=audio.currentTime;
        if($('clip').checked&&audio.currentTime>=Number($('end').value)){audio.pause();return;}
        if(!audio.paused&&!audio.ended)animation=requestAnimationFrame(tick);
    }
    $('seek').max=project.duration;
    $('start').max=project.duration;
    $('end').max=project.duration;
    $('end').value=project.duration;
    $('previewPlay').disabled=true;
    $('previewPlay').addEventListener('click',async()=>{
        if(audio.paused) {try{if($('clip').checked&&(audio.currentTime<Number($('start').value)||audio.currentTime>=Number($('end').value)))audio.currentTime=Number($('start').value);await audio.play();}catch(e){$('error').textContent=e.message;}}
        else audio.pause();
    });
    audio.addEventListener('play',()=>{
        $('previewPlay').textContent='Ⅱ';$('previewPlay').setAttribute('aria-label','Pause preview');
        cancelAnimationFrame(animation);tick();
    });
    audio.addEventListener('pause',()=>{
        $('previewPlay').textContent='▶';$('previewPlay').setAttribute('aria-label','Play preview');
        cancelAnimationFrame(animation);refresh();
    });
    audio.addEventListener('ended',refresh);
    $('seek').addEventListener('input',()=>{
        if(Number.isFinite(audio.duration))audio.currentTime=Math.min(audio.duration,Number($('seek').value));
        refresh();
    });
    $('preset').addEventListener('change',()=>{
        const value=presets[$('preset').value];
        if(value){
            $('intensity').value=value[0];
            effects.forEach(k=>{effectInputs[k].checked=value[1].includes(k);delete overrides[k];});
            if(['velvet','intimate','glass','midnight'].includes($('preset').value)){
                $('design-glassMode').value='refract';$('design-edgeHighlight').value=35;$('design-fresnel').value=45;
                if($('preset').value==='midnight')$('design-backgroundSource').value='black';
                for(const k of value[1]){ $('design-'+k+'Palette').value='custom';$('design-'+k+'Color').value=$('preset').value==='velvet'?'#dca482':$('preset').value==='intimate'?'#bfa3dd':'#b0c9ed';}
                if($('preset').value==='glass')$('design-bgRingsSource').value='beat';
            }
        }
        refresh();
    });
    for(const input of [...Object.values(effectInputs),$('intensity')]) input.addEventListener('input',()=>{$('preset').value='custom';refresh();});
    for(const k of effects){
        $('strength-'+k).addEventListener('input',()=>{
            overrides[k]=Number($('strength-'+k).value);$('preset').value='custom';refresh();
        });
        document.querySelector('[data-reset="'+k+'"]').addEventListener('click',()=>{
            delete overrides[k];$('preset').value='custom';refresh();
        });
    }
    for(const id of ['title','artist','fps','clip','start','end','titlePosition','artistPosition',
        'progressPosition','showTimestamps','timestampSize','waveformPosition','waveformHeight',
        'waveformThickness','waveformOpacity']) $(id).addEventListener('input',refresh);
    for(const input of designInputs)input.addEventListener('input',()=>{$('preset').value='custom';if(['resolution','customWidth','customHeight'].includes(input.dataset.design))resize();refresh();});
    $('safeZones').addEventListener('change',drawPreview);
    $('format').addEventListener('change',()=>{resize();refresh();});
    $('chooseCover').addEventListener('click',()=>$('coverInput').click());
    $('coverInput').addEventListener('change',async()=>{
        const file=$('coverInput').files[0];
        if(!file||busy||coverBusy||settingsBusy)return;
        coverBusy=true;updateButtons();$('error').textContent='';
        try{
            const data=await uploadAsset('cover',file);
            coverUrl=data.url;await renderer.setCover(coverUrl);
            refresh();
        }catch(e){$('error').textContent=e.message;}
        finally{coverBusy=false;updateButtons();$('coverInput').value='';}
    });
    function updateButtons(){
        const locked=busy||coverBusy||settingsBusy;
        for(const id of ['exportBtn','testExport','saveFrame'])$(id).disabled=!ready||locked;
        for(const id of ['chooseCover','chooseBackground','chooseVideo','chooseMark','savePreset','loadPreset','deletePreset','updatePreset','exportSettings','importSettings'])$(id).disabled=locked;
        $('loadPreset').disabled=locked||!$('savedPreset').value;
        $('updatePreset').disabled=locked||!$('savedPreset').value;
        $('deletePreset').disabled=locked||!$('savedPreset').value;
        $('previewPlay').disabled=!ready;
    }
    function setJob(job){
        busy=['queued','rendering','cancelling'].includes(job.state);
        updateButtons();
        $('exportProgress').hidden=job.state==='idle';
        $('exportProgress').value=job.progress||0;
        $('exportMessage').textContent=job.message?job.message+(busy?' · '+Math.floor((job.progress||0)*100)+'%':''):'';
        $('cancelBtn').hidden=!busy;
        $('cancelBtn').disabled=job.state==='cancelling';
        $('download').hidden=job.state!=='done';
        if(job.state==='done')$('download').href=job.download_url;
        if(job.state==='error')$('error').textContent=job.message;
    }
    function schedulePoll(){clearTimeout(pollTimer);pollTimer=setTimeout(poll,900);}
    async function poll(){
        try{
            const job=await json(api+'/export');setJob(job);
            if(busy)schedulePoll();
        }catch(e){
            $('exportMessage').textContent='Connection interrupted; retrying…';
            if(busy)schedulePoll();
            else $('error').textContent=e.message;
        }
    }
    async function startExport(test=false){
        if(busy||!ready||coverBusy||settingsBusy)return;
        const c=config();
        if(test){c.start=Math.max(0,Math.min(audio.currentTime,project.duration-8));c.end=Math.min(project.duration,c.start+8);}
        if(c.design.resolution==='custom'&&((c.design.customWidth%2)||(c.design.customHeight%2)||c.design.customWidth*c.design.customHeight>4096*2160)){$('error').textContent='Custom output must use even dimensions and at most 8,847,360 pixels.';return;}
        if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end>project.duration+.02||c.end-c.start<.1){
            $('error').textContent='Choose a valid segment of at least 0.1 seconds.';return;
        }
        $('error').textContent='';audio.pause();
        setJob({state:'queued',progress:0,message:'Preparing video'});
        try{
            const job=await json(api+'/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(c)});
            setJob(job);if(busy)schedulePoll();
        }catch(e){setJob({state:'idle'});$('error').textContent=e.message;}
    }
    $('exportBtn').addEventListener('click',()=>startExport());
    $('testExport').addEventListener('click',()=>startExport(true));
    $('cancelBtn').addEventListener('click',async()=>{
        try{setJob(await json(api+'/cancel',{method:'POST'}));if(busy)schedulePoll();}
        catch(e){$('error').textContent=e.message;}
    });

    function downloadBlob(blob,name){
        const url=URL.createObjectURL(blob),a=document.createElement('a');
        a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),2000);
    }
    function asDataURL(blob){return new Promise((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);
    });}
    async function uploadAsset(kind,file){
        const form=new FormData();form.append('file',file,file.name||'image.png');
        const result=await json(api+'/asset/'+kind,{method:'POST',body:form});assets[kind]=result.asset;return result;
    }
    async function uploadBackground(file){
        const result=await uploadAsset('background',file);
        backgroundUrl=result.url;await renderer.setBackground(backgroundUrl);
    }
    for(const [kind,input,button] of [['video','videoInput','chooseVideo'],['mark','markInput','chooseMark']]){
        $(button).addEventListener('click',()=>$(input).click());
        $(input).addEventListener('change',()=>{
            const file=$(input).files[0];$(input).value='';if(!file)return;
            settingsAction(async()=>{
                const result=await uploadAsset(kind,file);
                if(kind==='video'){await renderer.setVideo(result.url);$('design-backgroundSource').value='video';}
                else{await renderer.setMark(result.url);$('design-markMode').value='image';}
                refresh();$('settingsMessage').textContent='Media linked.';
            });
        });
    }
    async function settingsAction(fn){
        if(busy||coverBusy||settingsBusy)return;
        settingsBusy=true;updateButtons();$('settingsMessage').textContent='';
        try{await fn();}catch(e){$('settingsMessage').textContent=e.message||'Operation failed.';}
        finally{settingsBusy=false;updateButtons();}
    }
    $('chooseBackground').addEventListener('click',()=>$('backgroundInput').click());
    $('backgroundInput').addEventListener('change',()=>{
        const file=$('backgroundInput').files[0];$('backgroundInput').value='';
        if(!file)return;
        settingsAction(async()=>{await uploadBackground(file);$('design-backgroundSource').value='image';refresh();});
    });
    async function makeDocument(includeTrack=false){
        const style=config(),track=includeTrack?{title:style.title,artist:style.artist}:null;
        let background=null;
        if(style.design.backgroundSource==='image'&&backgroundUrl){
            const response=await fetch(backgroundUrl);if(!response.ok)throw new Error('Background image unavailable.');
            background=await asDataURL(await response.blob());
        }
        for(const k of ['title','artist','duration','start','end','outputWidth'])delete style[k];
        delete style.assets.cover;delete style.assets.background;
        return {version:1,settings:style,background,track};
    }
    async function applyDocument(raw,applyTrack=false){
        const doc=await json('/api/settings/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(raw)});
        const style=doc.settings,warnings=doc.warnings||[];
        if(style.design.backgroundSource==='image'){
            if(doc.background){const response=await fetch(doc.background);await uploadBackground(await response.blob());}
            else{style.design.backgroundSource='cover';warnings.push('Custom background is missing. Using cover.');}
        }
        if(style.assets?.video){assets.video=style.assets.video;await renderer.setVideo(assetURL(assets.video));}
        if(style.assets?.mark){assets.mark=style.assets.mark;await renderer.setMark(assetURL(assets.mark));}
        for(const input of designInputs){
            const value=style.design[input.dataset.design];
            if(input.type==='checkbox')input.checked=value;else input.value=value;
        }
        for(const [k,v] of Object.entries(style.layout)){
            const input=$(k);if(input.type==='checkbox')input.checked=v;else input.value=v;
        }
        for(const k of effects){effectInputs[k].checked=!!style.effects[k];delete overrides[k];}
        Object.assign(overrides,style.effectIntensities);
        $('format').value=style.format;$('fps').value=style.fps;$('intensity').value=style.intensity;
        if(applyTrack&&doc.track){$('title').value=doc.track.title;$('artist').value=doc.track.artist;}
        $('preset').value='custom';resize();refresh();
        $('settingsMessage').textContent=warnings.length?warnings.join(' '):'Settings applied.';
    }
    async function refreshPresets(selected=$('savedPreset').value){
        const list=await json('/api/presets');
        $('savedPreset').replaceChildren(new Option('Select a saved preset',''),...list.map(p=>new Option(p.name,p.id)));
        $('savedPreset').value=selected;updateButtons();
    }
    $('savedPreset').addEventListener('change',updateButtons);
    $('savePreset').addEventListener('click',()=>settingsAction(async()=>{
        const name=$('presetName').value.trim();if(!name)throw new Error('Enter a preset name.');
        const result=await json('/api/presets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,document:await makeDocument()})});
        await refreshPresets(result.id);$('settingsMessage').textContent='Preset saved.';
    }));
    $('updatePreset').addEventListener('click',()=>settingsAction(async()=>{
        const id=$('savedPreset').value;if(!id||!confirm('Update this preset?'))return;
        const name=$('presetName').value.trim()||$('savedPreset').selectedOptions[0].textContent;
        const result=await json('/api/presets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,name,document:await makeDocument()})});
        await refreshPresets(result.id);$('settingsMessage').textContent='Preset updated.';
    }));
    $('loadPreset').addEventListener('click',()=>settingsAction(async()=>{
        if($('savedPreset').value)await applyDocument(await json('/api/presets/'+$('savedPreset').value));
    }));
    $('deletePreset').addEventListener('click',()=>{
        if(!$('savedPreset').value||!confirm('Delete this saved preset?'))return;
        settingsAction(async()=>{await json('/api/presets/'+$('savedPreset').value,{method:'DELETE'});await refreshPresets('');$('settingsMessage').textContent='Preset deleted.';});
    });
    $('exportSettings').addEventListener('click',()=>settingsAction(async()=>{
        const doc=await makeDocument($('includeTrack').checked);
        downloadBlob(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}),'liquid-glass-settings.json');
        $('settingsMessage').textContent='Settings exported.';
    }));
    async function importFile(file){
        if(!file)return;
        await settingsAction(async()=>{
            if(file.size>17*1024*1024)throw new Error('Settings file is too large.');
            await applyDocument(JSON.parse(await file.text()),$('includeTrack').checked);
        });
    }
    $('importSettings').addEventListener('click',()=>$('settingsInput').click());
    $('settingsInput').addEventListener('change',()=>{const file=$('settingsInput').files[0];$('settingsInput').value='';importFile(file);});
    window.addEventListener('dragover',event=>{if(Array.from(event.dataTransfer.types).includes('Files'))event.preventDefault();});
    window.addEventListener('drop',event=>{
        if(!event.dataTransfer.files.length)return;
        event.preventDefault();
        const file=Array.from(event.dataTransfer.files).find(f=>f.name.toLowerCase().endsWith('.json'));
        if(file)importFile(file);
    });
    $('saveFrame').addEventListener('click',()=>settingsAction(async()=>{
        if(!ready)return;
        const c=config();if(c.design.resolution==='custom'&&c.design.customWidth*c.design.customHeight>4096*2160)throw new Error('Custom resolution exceeds the pixel limit.');
        const [w,h]=outputSize(c),target=document.createElement('canvas'),scene=new window.MusicScene(target,w,h);
        scene.setConfig(c);scene.setAnalysis(renderer.analysis);
        await Promise.all([scene.setCover(coverUrl),scene.setBackground(backgroundUrl),scene.setVideo(assetURL(assets.video)),scene.setMark(assetURL(assets.mark))]);
        await scene.drawAt(audio.currentTime);
        const blob=await new Promise(resolve=>target.toBlob(resolve,'image/png'));
        if(!blob)throw new Error('Unable to save frame.');
        downloadBlob(blob,'liquid-glass-frame.png');$('settingsMessage').textContent='PNG frame saved.';
    }));

    // Configuration snapshots are coalesced after the last edit; large media are references.
    let past=[],future=[],current=null,historyTimer,draftTimer,restoring=false,draftEnabled=true,dragging=false;
    document.addEventListener('pointerdown',e=>{if(e.target.type==='range'&&e.target.id!=='seek'){commitHistory();dragging=true;}});
    for(const event of ['pointerup','pointercancel'])document.addEventListener(event,()=>{if(dragging){dragging=false;commitHistory();scheduleDraft();}});
    const snapshot=()=>({config:config(),clip:$('clip').checked,preset:$('preset').value});
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    function historyButtons(){$('undo').disabled=!past.length;$('redo').disabled=!future.length;}
    function commitHistory(){
        clearTimeout(historyTimer);if(restoring||!ready)return;
        const next=snapshot();
        if(current&&!same(next,current)){past.push(current);if(past.length>50)past.shift();future=[];}
        current=next;historyButtons();
    }
    function scheduleHistory(){
        if(!ready||restoring)return;
        clearTimeout(historyTimer);if(!dragging)historyTimer=setTimeout(commitHistory,350);
        scheduleDraft();
    }
    function scheduleDraft(){
        if(!draftEnabled||!ready||restoring||dragging)return;
        clearTimeout(draftTimer);draftTimer=setTimeout(saveDraft,900);
    }
    function draftBody(){return JSON.stringify({...snapshot(),position:Math.min(project.duration,audio.currentTime||0)});}
    function rememberDraft(remove=false){try{const key='liquid-glass-drafts',list=JSON.parse(localStorage.getItem(key)||'[]').filter(p=>p.id!==project.id);if(!remove)list.unshift({id:project.id,title:project.title});localStorage.setItem(key,JSON.stringify(list.slice(0,10)));}catch(_){} }
    async function saveDraft(){
        if(!draftEnabled||restoring)return;
        try{await json(api+'/draft',{method:'PUT',headers:{'Content-Type':'application/json'},body:draftBody()});rememberDraft();$('draftStatus').textContent='Draft saved on this installation.';}
        catch(e){$('draftStatus').textContent=e.message;}
    }
    async function restoreSnapshot(state){
        restoring=true;
        try{
            const c=state.config;
            assets={...c.assets};coverUrl=assetURL(assets.cover)||project.cover_url;backgroundUrl=assetURL(assets.background)||project.background_url;
            for(const input of designInputs){const value=c.design[input.dataset.design];if(input.type==='checkbox')input.checked=!!value;else if(value!==undefined)input.value=value;}
            for(const [k,v] of Object.entries(c.layout)){const input=$(k);if(input.type==='checkbox')input.checked=v;else input.value=v;}
            for(const k of effects){effectInputs[k].checked=!!c.effects[k];delete overrides[k];}
            Object.assign(overrides,c.effectIntensities);
            for(const k of ['title','artist','format','fps','intensity','start','end'])$(k).value=c[k];
            $('clip').checked=state.clip;$('preset').value=state.preset||'custom';
            await Promise.all([renderer.setCover(coverUrl),renderer.setBackground(backgroundUrl),renderer.setVideo(assetURL(assets.video)),renderer.setMark(assetURL(assets.mark))]);
            resize();refresh();
        }finally{restoring=false;}
    }
    async function historyMove(reverse){
        if(busy||coverBusy||settingsBusy||restoring)return;
        commitHistory();
        const from=reverse?past:future,to=reverse?future:past;if(!from.length)return;
        const next=from.pop();to.push(current);
        await restoreSnapshot(next);current=snapshot();historyButtons();scheduleDraft();
    }
    $('undo').addEventListener('click',()=>historyMove(true).catch(e=>$('draftStatus').textContent=e.message));
    $('redo').addEventListener('click',()=>historyMove(false).catch(e=>$('draftStatus').textContent=e.message));
    document.addEventListener('keydown',e=>{
        if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!(e.target.tagName==='TEXTAREA'||(e.target.tagName==='INPUT'&&['text','number','search','email','password','url','tel'].includes(e.target.type)))&&!e.target.isContentEditable){
            e.preventDefault();historyMove(!e.shiftKey).catch(err=>$('draftStatus').textContent=err.message);
        }
        if(document.fullscreenElement&&e.code==='Space'&&!['INPUT','BUTTON'].includes(e.target.tagName)){e.preventDefault();$('previewPlay').click();}
    });
    for(const button of document.querySelectorAll('[data-reset-group]'))button.addEventListener('click',()=>{
        for(const input of button.parentElement.querySelectorAll('[data-design]')){
            const value=initialDesign[input.dataset.design];if(input.type==='checkbox')input.checked=value;else input.value=value;
        }
        resize();refresh();
    });
    $('compare').addEventListener('click',()=>{comparison=!comparison;$('compare').setAttribute('aria-pressed',String(comparison));refresh();});
    $('cleanPreview').addEventListener('click',()=>document.querySelector('.preview-panel').requestFullscreen?.().catch(e=>$('previewStatus').textContent=e.message));
    document.addEventListener('fullscreenchange',drawPreview);
    $('discardDraft').addEventListener('click',async()=>{
        if(!confirm('Discard the saved draft? Current edits remain until you leave.'))return;
        draftEnabled=false;clearTimeout(draftTimer);await json(api+'/draft',{method:'DELETE'});rememberDraft(true);$('draftStatus').textContent='Draft discarded; automatic saving paused until reload.';
    });
    audio.addEventListener('seeked',scheduleDraft);audio.addEventListener('pause',scheduleDraft);
    let lastPositionSave=0;audio.addEventListener('timeupdate',()=>{if(Date.now()-lastPositionSave>5000){lastPositionSave=Date.now();scheduleDraft();}});
    window.addEventListener('pagehide',()=>{
        if(ready&&draftEnabled&&!restoring){rememberDraft();fetch(api+'/draft',{method:'PUT',headers:{'Content-Type':'application/json'},body:draftBody(),keepalive:true}).catch(()=>{});}
    });
    async function initialize(){
        try{
            resize();refresh();
            const [features]=await Promise.all([json(project.analysis_url),renderer.setCover(coverUrl),renderer.setBackground(backgroundUrl)]);
            renderer.setAnalysis(features);
            const draft=await json(api+'/draft');
            if(draft){try{await restoreSnapshot(draft);audio.currentTime=draft.position;$('draftStatus').textContent='Saved draft restored.';}catch(e){$('draftStatus').textContent='Draft media unavailable; relink missing assets. '+e.message;}}
            current=snapshot();ready=true;updateButtons();
            const tempo=features.tempo||{};$('tempoStatus').textContent=tempo.bpm?'Estimated '+tempo.bpm+' BPM · confidence '+Math.round(tempo.confidence*100)+'%':'Tempo unknown · manual correction available';
            $('previewStatus').textContent='Preview uses the same audio analysis as export.';
            refresh();await poll();try{await refreshPresets();}catch(e){$('settingsMessage').textContent=e.message;}
        }catch(e){$('previewStatus').textContent='Unable to load preview.';$('error').textContent=e.message;}
    }
    initialize();
})();