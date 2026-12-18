(() => {
    const $=id=>document.getElementById(id);
    const project=JSON.parse($('project').textContent);
    const api='/api/projects/'+project.id;
    const sizes={916:[1080,1920],169:[1920,1080],11:[1080,1080]};
    const effects=['pulse','glow','ripple','waveform','spectrum','coverLight','shimmer','coverRipple','coverMotion'];
    const overrides={};
    const presets={
        classic:[0,[]],liquid:[35,['pulse','glow','ripple']],
        deep:[22,['pulse','glow','ripple','waveform']],
        club:[75,['pulse','glow','ripple','spectrum']],
        spectrum:[52,['glow','spectrum','waveform']],
        luxury:[35,['pulse','glow','ripple','waveform','coverLight','shimmer','coverMotion']]
    };
    const effectInputs=Object.fromEntries(effects.map(k=>[k,document.querySelector('[data-effect="'+k+'"]')]));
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
        return {
            title:$('title').value,artist:$('artist').value,duration:project.duration,
            effects:Object.fromEntries(effects.map(k=>[k,effectInputs[k].checked])),
            intensity:Number($('intensity').value),effectIntensities:{...overrides},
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
    function resize() {
        const [w,h]=sizes[$('format').value];
        renderer.resize(w/2,h/2);
        // Keep the entire scene visible; the canvas's intrinsic aspect ratio is unchanged.
        canvas.style.aspectRatio=w+' / '+h;
        canvas.style.width='auto';canvas.style.height='auto';
        $('resolution').textContent=w+' × '+h;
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
        $('exportSummary').textContent=sizes[c.format].join(' × ')+' · '+c.fps+' FPS · '+formatTime(Math.max(0,c.end-c.start))+' · MP4';
        renderer.draw(audio.currentTime);
        $('previewTime').textContent=formatTime(audio.currentTime);
        $('seek').value=audio.currentTime;
    }
    function tick() {
        renderer.draw(audio.currentTime);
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
    $('format').addEventListener('change',()=>{resize();refresh();});
    $('chooseCover').addEventListener('click',()=>$('coverInput').click());
    $('coverInput').addEventListener('change',async()=>{
        const file=$('coverInput').files[0];
        if(!file||busy||coverBusy)return;
        coverBusy=true;updateButtons();$('error').textContent='';
        try{
            const form=new FormData();form.append('cover',file);
            const data=await json(api+'/cover',{method:'POST',body:form});
            await renderer.setCover(data.cover_url);
            refresh();
        }catch(e){$('error').textContent=e.message;}
        finally{coverBusy=false;updateButtons();$('coverInput').value='';}
    });
    function updateButtons(){
        $('exportBtn').disabled=!ready||busy||coverBusy;
        $('chooseCover').disabled=busy||coverBusy;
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
    $('exportBtn').addEventListener('click',async()=>{
        if(busy||!ready||coverBusy)return;
        const c=config();
        if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end>project.duration+.02||c.end-c.start<.1){
            $('error').textContent='Choose a valid segment of at least 0.1 seconds.';return;
        }
        $('error').textContent='';audio.pause();
        setJob({state:'queued',progress:0,message:'Preparing video'});
        try{
            const job=await json(api+'/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(c)});
            setJob(job);if(busy)schedulePoll();
        }catch(e){setJob({state:'idle'});$('error').textContent=e.message;}
    });
    $('cancelBtn').addEventListener('click',async()=>{
        try{setJob(await json(api+'/cancel',{method:'POST'}));if(busy)schedulePoll();}
        catch(e){$('error').textContent=e.message;}
    });
    async function initialize(){
        try{
            resize();refresh();
            const [features]=await Promise.all([json(project.analysis_url),renderer.setCover(project.cover_url)]);
            renderer.setAnalysis(features);
            ready=true;updateButtons();
            $('previewStatus').textContent='Preview uses the same audio analysis as export.';
            refresh();await poll();
        }catch(e){$('previewStatus').textContent='Unable to load preview.';$('error').textContent=e.message;}
    }
    initialize();
})();