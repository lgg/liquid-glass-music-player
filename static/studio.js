(() => {
    const $=id=>document.getElementById(id);
    const project=JSON.parse($('project').textContent);
    const api='/api/projects/'+project.id;
    const sizes={916:[1080,1920],169:[1920,1080],11:[1080,1080]};
    const effects=['pulse','glow','ripple','waveform','spectrum','coverLight','shimmer','coverRipple','coverMotion','bgPulse','bgLight','bgRipple','bgMotion','bgShimmer','bgBokeh','bgRays'];
    const overrides={};
    const presets={
        classic:[0,[]],liquid:[35,['pulse','glow','ripple']],
        deep:[22,['pulse','glow','ripple','waveform']],
        club:[75,['pulse','glow','ripple','spectrum']],
        spectrum:[52,['glow','spectrum','waveform']],
        luxury:[35,['pulse','glow','ripple','waveform','coverLight','shimmer','coverMotion']]
    };
    const effectInputs=Object.fromEntries(effects.map(k=>[k,document.querySelector('[data-effect="'+k+'"]')]));
    const designInputs=Array.from(document.querySelectorAll('[data-design]'));
    function readDesign(){return Object.fromEntries(designInputs.map(input=>[input.dataset.design,input.type==='checkbox'?input.checked:input.type==='range'?Number(input.value):input.value]));}
    let coverUrl=project.cover_url,backgroundUrl=project.background_url;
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
            intensity:Number($('intensity').value),effectIntensities:{...overrides},design,outputWidth:sizes[$('format').value][0]*(design.resolution==='2160'?2:1),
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
    function outputSize(c=config()){return sizes[c.format].map(n=>n*(c.design.resolution==='2160'?2:1));}
    function drawPreview(){
        renderer.draw(audio.currentTime);
        if(!$('safeZones').checked)return;
        const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
        c.save();c.strokeStyle='rgba(255,255,255,.75)';c.lineWidth=1;c.setLineDash([6,6]);
        if(w<h)c.strokeRect(w*.08,h*.12,w*.76,h*.64);
        else c.strokeRect(w*.06,h*.08,w*.88,h*.84);
        c.restore();
    }
    function resize() {
        const [w,h]=sizes[$('format').value];
        renderer.resize(w/2,h/2);
        // Keep the entire scene visible; the canvas's intrinsic aspect ratio is unchanged.
        canvas.style.aspectRatio=w+' / '+h;
        canvas.style.width='auto';canvas.style.height='auto';
        $('resolution').textContent=outputSize().join(' × ');
    }
    function refresh() {
        const c=config();
        renderer.setConfig(c);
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
    }
    function tick() {
        drawPreview();
        $('previewTime').textContent=formatTime(audio.currentTime);
        $('seek').value=audio.currentTime;
        if(!audio.paused&&!audio.ended)animation=requestAnimationFrame(tick);
    }
    $('seek').max=project.duration;
    $('start').max=project.duration;
    $('end').max=project.duration;
    $('end').value=project.duration;
    $('previewPlay').disabled=true;
    $('previewPlay').addEventListener('click',async()=>{
        if(audio.paused) {try{await audio.play();}catch(e){$('error').textContent=e.message;}}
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
    for(const input of designInputs)input.addEventListener('input',()=>{$('preset').value='custom';refresh();});
    $('safeZones').addEventListener('change',drawPreview);
    $('format').addEventListener('change',()=>{resize();refresh();});
    $('chooseCover').addEventListener('click',()=>$('coverInput').click());
    $('coverInput').addEventListener('change',async()=>{
        const file=$('coverInput').files[0];
        if(!file||busy||coverBusy||settingsBusy)return;
        coverBusy=true;updateButtons();$('error').textContent='';
        try{
            const form=new FormData();form.append('cover',file);
            const data=await json(api+'/cover',{method:'POST',body:form});
            coverUrl=data.cover_url;await renderer.setCover(coverUrl);
            refresh();
        }catch(e){$('error').textContent=e.message;}
        finally{coverBusy=false;updateButtons();$('coverInput').value='';}
    });
    function updateButtons(){
        const locked=busy||coverBusy||settingsBusy;
        for(const id of ['exportBtn','testExport','saveFrame'])$(id).disabled=!ready||locked;
        for(const id of ['chooseCover','chooseBackground','savePreset','loadPreset','deletePreset','exportSettings','importSettings'])$(id).disabled=locked;
        $('loadPreset').disabled=locked||!$('savedPreset').value;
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
    async function uploadBackground(file){
        const form=new FormData();form.append('background',file,'background.png');
        const result=await json(api+'/background',{method:'POST',body:form});
        backgroundUrl=result.background_url;await renderer.setBackground(backgroundUrl);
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
        return {version:1,settings:style,background,track};
    }
    async function applyDocument(raw,applyTrack=false){
        const doc=await json('/api/settings/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(raw)});
        const style=doc.settings,warnings=doc.warnings||[];
        if(style.design.backgroundSource==='image'){
            if(doc.background){const response=await fetch(doc.background);await uploadBackground(await response.blob());}
            else{style.design.backgroundSource='cover';warnings.push('Custom background is missing. Using cover.');}
        }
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
        const c=config(),[w,h]=outputSize(c),target=document.createElement('canvas'),scene=new window.MusicScene(target,w,h);
        scene.setConfig(c);scene.setAnalysis(renderer.analysis);
        await Promise.all([scene.setCover(coverUrl),scene.setBackground(backgroundUrl)]);
        scene.draw(audio.currentTime);
        const blob=await new Promise(resolve=>target.toBlob(resolve,'image/png'));
        if(!blob)throw new Error('Unable to save frame.');
        downloadBlob(blob,'liquid-glass-frame.png');$('settingsMessage').textContent='PNG frame saved.';
    }));

    async function initialize(){
        try{
            resize();refresh();
            const [features]=await Promise.all([json(project.analysis_url),renderer.setCover(coverUrl),renderer.setBackground(backgroundUrl)]);
            renderer.setAnalysis(features);
            ready=true;updateButtons();
            $('previewStatus').textContent='Preview uses the same audio analysis as export.';
            refresh();await poll();try{await refreshPresets();}catch(e){$('settingsMessage').textContent=e.message;}
        }catch(e){$('previewStatus').textContent='Unable to load preview.';$('error').textContent=e.message;}
    }
    initialize();
})();