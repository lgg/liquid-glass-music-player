/* Shared deterministic Canvas renderer. No microphone, timers, or playback state. */
(() => {
    const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
    const coverDraw = (ctx, image, x, y, w, h, contain=false) => {
        const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
        const scale = contain ? Math.min(w/iw,h/ih) : Math.max(w/iw,h/ih);
        const dw = iw*scale, dh = ih*scale;
        ctx.drawImage(image,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
    };
    function rounded(ctx,x,y,w,h,r) {
        ctx.beginPath();
        ctx.roundRect(x,y,w,h,Math.min(r,w/2,h/2));
    }
    function timestamp(t) {
        const s=Math.floor(Math.max(0,t));
        return String(Math.floor(s/60)).padStart(2,'0') + ':' + String(s%60).padStart(2,'0');
    }
    function wrapText(ctx,text,maxWidth,lines) {
        const result=[];
        let current='';
        for (const word of String(text || '').split(/\s+/)) {
            const candidate=current ? current+' '+word : word;
            if (ctx.measureText(candidate).width<=maxWidth) { current=candidate; continue; }
            if (current) { result.push(current); current=''; }
            if (result.length>=lines) break;
            for (const letter of Array.from(word)) {
                if (current && ctx.measureText(current+letter).width>maxWidth) {
                    result.push(current); current='';
                    if (result.length>=lines) break;
                }
                current+=letter;
            }
            if (result.length>=lines) break;
        }
        if (current && result.length<lines) result.push(current);
        if (!result.length) return [''];
        const last=result.length-1;
        if (result.join(' ').replace(/\s/g,'') !== String(text).replace(/\s/g,'')) {
            let line=result[last];
            while (line && ctx.measureText(line+'…').width>maxWidth) line=Array.from(line).slice(0,-1).join('');
            result[last]=line+'…';
        }
        return result;
    }
    const defaults={titlePosition:'original',artistPosition:'original',progressPosition:'original',
        showTimestamps:true,timestampSize:100,waveformPosition:'center',waveformHeight:100,
        waveformThickness:100,waveformOpacity:78};
    const designDefaults={"coverFit":"cover","coverAlignX":"center","coverAlignY":"center","coverZoom":100,"coverOffsetX":0,"coverOffsetY":0,"titleFont":"Arial","artistFont":"Arial","timeFont":"Arial","titleScale":100,"artistScale":100,"titleWeight":"600","artistWeight":"400","timeWeight":"400","titleColor":"#f9f8fb","artistColor":"#efebf6","timeColor":"#f6f2fc","titleOpacity":100,"artistOpacity":83,"timeOpacity":90,"titleSpacing":0,"artistSpacing":0,"timeSpacing":0,"showCard":true,"glassMode":"classic","cardScale":100,"cardX":0,"cardY":0,"coverSize":100,"cardRadius":3.5,"coverRadius":2.3,"cardOpacity":100,"glassBlur":0,"refraction":65,"borderWidth":100,"borderOpacity":23,"cardPadding":100,"showProgress":true,"barColor":"#faf8ff","barTrackColor":"#ffffff","barWidth":100,"barThickness":100,"barOpacity":100,"barTrackOpacity":28,"barRadius":100,"backgroundSource":"cover","backgroundColor":"#14131c","backgroundColor2":"#101018","backgroundFit":"cover","backgroundBlur":19,"backgroundBrightness":74,"backgroundSaturation":120,"backgroundZoom":109,"backgroundOpacity":100,"resolution":"1080","quality":"high","encoder":"cpu"};
    const newEffects=['bgRibbons','bgCaustics','bgRings','bgVelvet','bgTrails','bgSweep'];
    Object.assign(designDefaults,{alignX:'original',alignY:'original',lensThickness:100,edgeHighlight:0,
        chromatic:0,magnification:100,fresnel:0,backgroundAlignX:'center',backgroundAlignY:'center',
        backgroundOffsetX:0,backgroundOffsetY:0,videoLoop:true,videoSpeed:100,videoOffset:0,
        beatMode:'auto',bpm:120,beatPhase:0,dynamicsAmount:0,dynamicsSmoothness:60,
        visualFadeIn:0,visualFadeOut:0,progressReference:'track',markMode:'off',markText:'',
        markFont:'Arial',markWeight:'400',markSpacing:0,markColor:'#ffffff',markSize:5,
        markOpacity:80,markX:90,markY:90});
    const coverZones=['coverTop','coverCenter','coverBottom'];
    const gap=h=>({kind:'gap',height:h});
    const rowsHeight=rows=>rows.reduce((sum,row)=>sum+row.height,0);
    function font(size,weight='400',family='Arial',italic=false){
        const generic=['sans-serif','serif','monospace'].includes(family);
        return (italic?'italic ':'')+weight+' '+Math.max(1,Math.round(size))+'px '+(generic?family:JSON.stringify(family)+', Arial, sans-serif');
    }
    function typography(ctx,d,key,size){
        ctx.font=font(size,d[key+'Weight'],d[key+'Font'],d[key+'Italic']);
        ctx.letterSpacing=(size*d[key+'Spacing']/100)+'px';
    }
    function styledText(ctx,d,key,text,x,y,size){
        ctx.fillText(text,x,y);
        if(!d[key+'Underline']&&!d[key+'Strike'])return;
        const metrics=ctx.measureText(text),w=metrics.width;
        const left=ctx.textAlign==='center'?x-w/2:ctx.textAlign==='right'?x-w:x;
        const top=ctx.textBaseline==='bottom'?y-size:y;
        ctx.fillRect(left,top+size*.91,w,Math.max(1,size*.055)*Number(!!d[key+'Underline']));
        ctx.fillRect(left,top+size*.52,w,Math.max(1,size*.055)*Number(!!d[key+'Strike']));
    }
    function imageFit(ctx,image,x,y,w,h,mode='cover',ax='center',ay='center',zoom=1,dx=0,dy=0,originalScale=1){
        const iw=image.videoWidth||image.naturalWidth||image.width,ih=image.videoHeight||image.naturalHeight||image.height;
        if(!iw||!ih)return;
        let dw,dh;
        if(mode==='stretch'){dw=w;dh=h;}
        else{
            const factor=mode==='original'?originalScale:mode==='fit'?Math.min(w/iw,h/ih):Math.max(w/iw,h/ih);
            dw=iw*factor;dh=ih*factor;
        }
        dw*=zoom;dh*=zoom;
        const xFactor=ax==='left'?0:ax==='right'?1:.5,yFactor=ay==='top'?0:ay==='bottom'?1:.5;
        ctx.drawImage(image,x+(w-dw)*xFactor+dx,y+(h-dh)*yFactor+dy,dw,dh);
    }
    const loadedFonts=new Map();
    class MusicScene {
        constructor(canvas,width,height) {
            this.canvas=canvas;
            this.ctx=canvas.getContext('2d',{alpha:false});
            this.config={effects:{},intensity:0,title:'',artist:'',duration:1};
            this.cover=null;
            this.backgroundImage=null;
            this.analysis=null;
            this.resize(width,height);
        }
        resize(width,height) {
            this.canvas.width=width; this.canvas.height=height;
            this.cachedLayout=null;
            this.makeBackground();
        }
        design(){
            const d={...designDefaults,...this.config.design};
            for(const [key,face] of Object.entries(this.fontFaces||{})){
                if(d[key+'Font']===face.family&&String(d[key+'Weight'])===face.weight&&!!d[key+'Italic']===face.italic)d[key+'Font']=face.alias;
            }
            return d;
        }
        async setFonts(manifest){
            const faces=manifest?.faces||{};
            for(const face of Object.values(faces)){
                const id=face.alias+'|'+face.weight+'|'+face.italic;
                if(!loadedFonts.has(id)){
                    const font=new FontFace(face.alias,'url(data:font/ttf;base64,'+face.data+')',{weight:face.weight,style:face.italic?'italic':'normal'});
                    loadedFonts.set(id,font.load().then(f=>{document.fonts.add(f);return f;}).catch(e=>{loadedFonts.delete(id);throw e;}));
                }
                const promise=loadedFonts.get(id);await promise;
                loadedFonts.delete(id);loadedFonts.set(id,promise);
            }
            const keep=new Set(Object.values(faces).map(face=>face.alias+'|'+face.weight+'|'+face.italic));
            for(const [id,promise] of loadedFonts){
                if(loadedFonts.size<=24)break;
                if(!keep.has(id)){loadedFonts.delete(id);promise.then(font=>document.fonts.delete(font)).catch(()=>{});}
            }
            this.fontFaces=faces;this.cachedLayout=null;
        }
        setConfig(config) {
            const previous=this.design(),previousOutputWidth=this.config.outputWidth;
            this.config=config;this.cachedLayout=null;
            const next=this.design();
            if((next.backgroundFit==='original'&&previousOutputWidth!==config.outputWidth)||['backgroundSource','backgroundColor','backgroundColor2','backgroundFit','backgroundBlur','backgroundBrightness','backgroundSaturation','backgroundAlignX','backgroundAlignY'].some(k=>previous[k]!==next[k]))this.makeBackground();
        }
        async setBackground(url){
            if(!url){this.backgroundImage=null;this.makeBackground();return;}
            const image=new Image();image.src=url;await image.decode();
            this.backgroundImage=image;this.makeBackground();
        }
        setAnalysis(analysis) { this.analysis=analysis; this.responseCache={}; }
        clearVideo(){
            if(this.video){this.video.pause();this.video.removeAttribute('src');this.video.load();}
            this.video=null;this.videoURL=null;
        }
        async setVideo(url){
            if(url&&url===this.videoURL&&this.video)return;
            if(!url){this.clearVideo();this.makeBackground();return;}
            const video=document.createElement('video');video.muted=true;video.preload='auto';video.playsInline=true;
            try{
                await new Promise((resolve,reject)=>{
                    const done=err=>{clearTimeout(timer);video.onloadeddata=null;video.onerror=null;err?reject(err):resolve();};
                    const timer=setTimeout(()=>done(new Error('Video loading timed out')),15000);
                    video.onloadeddata=()=>done();video.onerror=()=>done(new Error('Cannot decode background video'));
                    video.src=url;
                });
            }catch(e){video.removeAttribute('src');video.load();throw e;}
            this.clearVideo();this.video=video;this.videoURL=url;this.makeBackground();
        }
        dispose(){
            this.clearVideo();
            if(this.gpuOptics){
                this.gpuOptics.gl.getExtension('WEBGL_lose_context')?.loseContext();
                this.gpuOptics=null;
            }
            this.lensMap=null;this.lensImage=null;this.sampleCanvas=null;this.refractCanvas=null;
            this.canvas.width=1;this.canvas.height=1;
        }
        async setMark(url){
            if(!url){this.mark=null;return;}
            const im=new Image();im.src=url;await im.decode();this.mark=im;
        }
        async prepare(t){
            const d=this.design(),v=this.video;
            if(d.backgroundSource!=='video'||!v||!Number.isFinite(v.duration))return;
            const raw=Math.max(0,t*d.videoSpeed/100+d.videoOffset);
            const target=Math.min(Math.max(0,v.duration-.001),d.videoLoop?raw%v.duration:raw);
            if(Math.abs(target-v.currentTime)>.0005 || v.seeking){
                await new Promise((resolve,reject)=>{
                    const timer=setTimeout(()=>{clear();reject(new Error('Video seek timed out'));},10000);
                    const clear=()=>{clearTimeout(timer);v.removeEventListener('seeked',done);v.removeEventListener('error',fail);};
                    const done=()=>{clear();resolve();},fail=()=>{clear();reject(new Error('Video seek failed'));};
                    v.addEventListener('seeked',done);v.addEventListener('error',fail);
                    v.currentTime=target;
                });
            }
            if(this.video===v)this.makeBackground();
        }
        async drawAt(t){const start=performance.now();await this.prepare(t);this.decodeMs=performance.now()-start;this.draw(t);}
        responseSource(key){
            return this.design()[key+'Source']??(key==='bgRings'?'bass':newEffects.includes(key)?'full':'legacy');
        }
        originalResponse(key){
            const d=this.design();
            return !newEffects.includes(key)&&this.responseSource(key)==='legacy'&&(d[key+'Sensitivity']??100)===100&&
                (d[key+'Attack']??0)===0&&(d[key+'Release']??100)===100&&
                (d[key+'Minimum']??0)===0&&(d[key+'Maximum']??100)===100;
        }
        legacyValue(key,row){
            const k=row[0]/255,b=row[1]/255,m=row[2]/255,h=row[3]/255;
            return ({pulse:.75*k+.25*b,glow:.55*k+.35*b+.1*m,ripple:.7*k+.3*m,
                coverRipple:.65*k+.35*m,coverLight:.65*k+.35*b,shimmer:.28+.47*k+.25*h,
                bgPulse:.7*k+.3*b,bgLight:.65*k+.35*b,bgRipple:.6*k+.4*m,
                bgShimmer:.25+.5*k+.25*h,bgRays:.23+.6*k+.17*m,
                bgBokeh:.5*k+.5*b,coverMotion:k,bgMotion:(k+b)/2,
                spectrum:(b+m+h)/3,waveform:(b+m+h)/3,bgRibbons:(b+m+h)/3,bgCaustics:(b+m+h)/3,bgRings:b,bgVelvet:(b+m+h)/3,bgTrails:(b+m+h)/3,bgSweep:(b+m+h)/3})[key]??0;
        }
        beatIndices(key,frames,fps){
            const d=this.design(),tempo=this.analysis?.tempo||{},idx=[];
            const division=Number(d[key+'Division']??1),phase=d.beatPhase??0;
            if(d.beatMode==='manual'){
                const interval=60/d.bpm*division;
                // Integer beat ordinal -> a single rounded feature sample. Never use
                // floating remainder windows (which can fire twice on one beat).
                const first=Math.max(0,Math.ceil(-phase/interval));
                for(let n=first;n<first+frames.length+1;n++){
                    const i=Math.round((phase+n*interval)*fps);
                    if(i>=frames.length)break;
                    if(i>=0&&idx[idx.length-1]!==i)idx.push(i);
                }
            }else if(tempo.bpm&&tempo.beats?.length){
                for(let n=0;n<tempo.beats.length;n++){
                    if((tempo.ordinals?.[n]??n)%division!==0)continue;
                    const i=Math.round((tempo.beats[n]+phase)*fps);
                    if(i>=0&&i<frames.length&&idx[idx.length-1]!==i)idx.push(i);
                }
            }
            return idx;
        }
        response(key,t){
            const d=this.design(),source=this.responseSource(key);
            if(this.originalResponse(key))return null;
            if(source==='static'||!this.analysis?.frames?.length||!(d[key+'Sensitivity']??100))return 0;
            const fps=this.analysis.fps,frames=this.analysis.frames;
            const cacheKey=[key,source,d[key+'Sensitivity'],d[key+'Attack'],d[key+'Release'],d[key+'Minimum'],d[key+'Maximum'],d[key+'Division'],d.beatMode,d.bpm,d.beatPhase].join('|');
            this.responseCache??={};
            if(!this.responseCache[key]||this.responseCache[key].key!==cacheKey){
                const values=new Float32Array(frames.length),attack=d[key+'Attack']??0,release=d[key+'Release']??100;
                const sensitivity=(d[key+'Sensitivity']??100)/100,min=(d[key+'Minimum']??0)/100,max=(d[key+'Maximum']??100)/100;
                const beats=source==='beat'?new Set(this.beatIndices(key,frames,fps)):null;
                const events=[];let last=0,lastRaw=0,lastEvent=-fps;
                for(let i=0;i<frames.length;i++){
                    const row=frames[i],energy=Math.max(row[1],row[2],row[3])/255;
                    let raw=source==='beat'?(beats.has(i)&&energy>0?1:0):
                        source==='legacy'?this.legacyValue(key,row):
                        ({kick:row[0],bass:row[1],mid:row[2],high:row[3],full:(row[1]+row[2]+row[3])/3}[source]||0)/255;
                    if(energy<=0&&row[0]<=0)raw=0;
                    const target=raw>0?min+clamp(raw*sensitivity,0,1)*Math.max(0,max-min):0;
                    if(target>0&&(source==='beat'||(raw>.18&&raw-lastRaw>.06&&i-lastEvent>=Math.round(fps*.16)))){
                        events.push({time:i/fps,amplitude:target});lastEvent=i;
                    }
                    lastRaw=raw;
                    const tau=target>last?attack:release;
                    last=tau?target+(last-target)*Math.exp(-1000/(fps*tau)):target;
                    values[i]=last;
                }
                this.responseCache[key]={key:cacheKey,values,events};
            }
            const values=this.responseCache[key].values,pos=clamp(t*fps,0,values.length-1),i=Math.floor(pos);
            return values[i]+(values[Math.min(i+1,values.length-1)]-values[i])*(pos-i);
        }
        ringEvents(t){
            if(this.responseSource("bgRings")==="static"||!(this.design().bgRingsSensitivity??100)||!this.analysis?.frames?.length)return [];
            this.response('bgRings',t);
            const events=this.responseCache?.bgRings?.events||[];
            const speed=(this.design().bgRingsSpeed??40)/100;
            const life=clamp(.9/Math.max(.25,speed),.65,3.2);
            // Binary-search time-indexed triggers, then draw only active pulses.
            let lo=0,hi=events.length;
            while(lo<hi){const mid=(lo+hi)>>1;if(events[mid].time<t-life)lo=mid+1;else hi=mid;}
            return events.slice(lo,Math.min(events.length,lo+40)).filter(e=>e.time<=t).map(e=>({...e,age:t-e.time,life}));
        }
        featureMod(key,t,original){
            return this.originalResponse(key)?original:(this.response(key,t)??0);
        }
        arc(t){
            const d=this.design(),arc=this.analysis?.musicalArc?.envelope||this.analysis?.arc;
            if(!d.dynamicsAmount||!arc?.length)return 1;
            const radius=1+Math.round(d.dynamicsSmoothness/10);
            let sum=0,weights=0;
            for(let i=-radius;i<=radius;i++){
                const w=radius+1-Math.abs(i),p=clamp(t+i,0,arc.length-1),k=Math.floor(p);
                sum+=w*(arc[k]+(arc[Math.min(k+1,arc.length-1)]-arc[k])*(p-k));weights+=w;
            }
            return 1-d.dynamicsAmount/100*(1-.35-.65*sum/weights);
        }
        async setCover(url) {
            if (!url) { this.cover=null;this.coverAccent=null;this.paletteCover=null; this.makeBackground(); return; }
            const image=new Image();
            image.src=url;
            await image.decode();
            this.cover=image;
            this.makeBackground();
        }
        makeBackground() {
            const w=this.canvas.width,h=this.canvas.height,d=this.design();
            if(!w||!h)return;
            this.bg??=document.createElement('canvas');
            const scale=d.backgroundBlur===0?1:Math.min(1,Math.max(420,800-d.backgroundBlur*20)/Math.max(w,h));
            const wantedW=Math.max(1,Math.round(w*scale)),wantedH=Math.max(1,Math.round(h*scale));
            if(this.bg.width!==wantedW||this.bg.height!==wantedH){this.bg.width=wantedW;this.bg.height=wantedH;}
            const c=this.bg.getContext('2d'),bw=this.bg.width,bh=this.bg.height;
            c.filter='brightness('+(d.backgroundBrightness/100)+') saturate('+(d.backgroundSaturation/100)+')';
            c.fillStyle=d.backgroundSource==='black'?'#000':d.backgroundColor;c.fillRect(0,0,bw,bh);
            const image=d.backgroundSource==='video'?(this.video||this.cover):d.backgroundSource==='image'?(this.backgroundImage||this.cover):d.backgroundSource==='cover'?this.cover:null;
            if(image){
                const blur=d.backgroundBlur*Math.max(bw,bh)/420;
                const bleed=Math.max(0,blur*3);
                c.filter='blur('+blur+'px) brightness('+(d.backgroundBrightness/100)+') saturate('+(d.backgroundSaturation/100)+')';
                imageFit(c,image,-bleed,-bleed,bw+2*bleed,bh+2*bleed,d.backgroundFit,d.backgroundAlignX,d.backgroundAlignY,1,0,0,scale*w/(this.config.outputWidth||w));
                c.filter='none';
            }else if(d.backgroundSource==='gradient'||d.backgroundSource==='cover'||d.backgroundSource==='image'){
                const g=c.createLinearGradient(0,0,bw,bh);
                g.addColorStop(0,d.backgroundSource==='cover'?'#51425f':d.backgroundColor);g.addColorStop(1,d.backgroundColor2);
                c.fillStyle=g;c.fillRect(0,0,bw,bh);
            }
            c.filter='none';
            const rgb=c.getImageData(Math.floor(bw*.55),Math.floor(bh*.45),1,1).data;
            this.accent=[Math.max(100,rgb[0]),Math.max(90,rgb[1]),Math.max(100,rgb[2])];
            if(this.cover&&this.paletteCover!==this.cover){this.paletteCover=this.cover;const palette=document.createElement('canvas');palette.width=palette.height=1;const pc=palette.getContext('2d');pc.drawImage(this.cover,0,0,1,1);this.coverAccent=Array.from(pc.getImageData(0,0,1,1).data.slice(0,3)).map(v=>Math.max(90,v));}
        }
        features(t) {
            const frames=this.analysis?.frames;
            if (!frames?.length) return new Array(60).fill(0).map((v,i)=>i>=28 ? .5 : 0);
            const pos=clamp(t*this.analysis.fps,0,frames.length-1);
            const i=Math.floor(pos),f=pos-i,a=frames[i],b=frames[Math.min(i+1,frames.length-1)];
            return a.map((v,j)=>(v+(b[j]-v)*f)/255);
        }
        effectStrength(key) {
            if (!this.config.effects?.[key]) return 0;
            const override=this.config.effectIntensities?.[key];
            const base=clamp(Number(override??this.config.intensity)||0,0,100)/100;
            return base;
        }
        motion(key,legacy,t){
            const base=this.effectStrength(key);if(!base)return 0;
            const response=this.response(key,t);
            if(response===null)return base*this.arc(t)*legacy;
            const ambient=({coverMotion:.65,bgMotion:.65,bgBokeh:.30,shimmer:.28,bgShimmer:.25,bgRays:.23,spectrum:.15})[key]??0;
            return base*this.arc(t)*(ambient+(1-ambient)*response);
        }
        blendAlpha(key,value){
            if(this.design()[key+'Blend']!=='lighter')return value;
            let load=0;const d=this.design();
            for(const k of Object.keys(this.config.effects||{}))if(d[k+'Blend']==='lighter')
                load+=this.effectStrength(k)*(d[k+'Opacity']??100)/100;
            return value*Math.min(1,.8/Math.max(.8,load));
        }
        getLayout() {
            if(this.cachedLayout)return this.cachedLayout;
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,d=this.design(),scale=d.cardScale/100,u=Math.min(W,H)*scale;
            const config=this.config,l={...defaults,...config.layout},e=config.effects||{};
            const portrait=H>W*1.25,landscape=W>H*1.25;
            const cx=(portrait?W*.465:W*.5)+W*d.cardX/100,cy=(portrait?H*.44:H*.5)+H*d.cardY/100;
            const hasOriginalText=(l.titlePosition==='original'&&String(config.title||'').trim())||
                (l.artistPosition==='original'&&String(config.artist||'').trim());
            // Keep the upstream wide two-column composition unless track info is moved off that column.
            const side=landscape&&!!hasOriginalText;
            const cardW=(side?W*.78:portrait?W*.78:landscape?H*.72:W*.65)*scale;
            const artSize=(side?H*.46*scale:cardW*.79)*d.coverSize/100;
            const pad=(side?u*.06:u*.055)*d.cardPadding/100,inner=Math.min(u*.035,artSize*.15);
            const leftPad=u*.095*d.cardPadding/100,rightPad=u*.075*d.cardPadding/100;
            const textW=Math.max(1,side?cardW-leftPad-artSize-u*.065-rightPad:cardW-pad*2);
            const baseArtist=u*(side ? .028 : .024);
            const titleSize=u*(side ? .052 : .036)*d.titleScale/100,artistSize=baseArtist*d.artistScale/100;
            const timestampSize=baseArtist*l.timestampSize/100;
            const barH=Math.max(.5,u*.004*d.barThickness/100),timeH=l.showTimestamps?timestampSize*1.12+u*.009:0;
            const progressRow={kind:'progress',height:timeH+barH,barH,timeH,timestampSize};
            const amplitude=u*.055*l.waveformHeight/100*this.effectStrength('waveform');
            const lineWidth=Math.max(.2,u*.002*l.waveformThickness/100);
            const waveRow={kind:'wave',height:Math.max(u*.027,amplitude+lineWidth+u*.008),amplitude,lineWidth};
            const textRow=(kind,width)=>{
                const isTitle=kind==='title',value=String(config[kind]||'');
                if(!value.trim())return null;
                const size=isTitle?titleSize:artistSize;
                c.save();typography(c,d,kind,size);
                const lines=wrapText(c,value,width,isTitle?2:1);c.restore();
                return {kind,size,lines,height:lines.length*size*1.12};
            };
            const textRows=(zone,width)=>{
                const rows=[];
                for(const key of ['title','artist']){
                    if(l[key+'Position']!==zone)continue;
                    const row=textRow(key,width);
                    if(row){if(rows.length)rows.push(gap(u*.009));rows.push(row);}
                }
                return rows;
            };
            const append=(target,items,spacing=u*.012)=>{
                if(!items.length)return;
                if(target.length&&spacing)target.push(gap(spacing));
                target.push(...items);
            };
            const aboveRows=textRows('above',artSize);
            const overlayGroups={};
            for(const zone of coverZones){
                const rows=textRows(zone,artSize-inner*2);
                if(e.waveform&&(l.waveformPosition===zone||
                    (d.showProgress&&l.waveformPosition==='aboveProgress'&&l.progressPosition===zone)))append(rows,[waveRow]);
                if(d.showProgress&&l.progressPosition===zone)append(rows,[progressRow]);
                overlayGroups[zone]=rows;
            }
            const directRows=[];
            if(d.showProgress&&l.progressPosition==='belowCover'){
                if(e.waveform&&l.waveformPosition==='aboveProgress')directRows.push(waveRow,gap(u*.008));
                directRows.push(progressRow);
            }
            const infoRows=textRows('original',textW);
            const progressOriginal=d.showProgress&&l.progressPosition==='original';
            const waveOutside=e.waveform&&!coverZones.includes(l.waveformPosition)&&
                !(d.showProgress&&l.waveformPosition==='aboveProgress'&&l.progressPosition!=='original');
            const free=infoRows.length?u*.07:u*.018;
            if(waveOutside){
                if(l.waveformPosition==='underTitle')append(infoRows,[waveRow],u*.009);
                else if(l.waveformPosition==='center')append(infoRows,[waveRow],free/2);
                else append(infoRows,[waveRow],free);
            }
            if(progressOriginal){
                let space=free;
                if(waveOutside&&l.waveformPosition==='center')space=free/2;
                if(waveOutside&&l.waveformPosition==='aboveProgress')space=u*.006;
                append(infoRows,[progressRow],space);
            }
            const overlays=[],placed=[];
            const place=(rows,x,y,width,align,target=placed)=>{
                for(const row of rows){
                    if(row.kind!=='gap') target.push({...row,x,y,width,align});
                    y+=row.height;
                }
                return y;
            };
            let artX,artY,cardH;
            const aboveHeight=rowsHeight(aboveRows)+(aboveRows.length?u*.02:0);
            const directHeight=rowsHeight(directRows)+(directRows.length?u*.021:0);
            const artGroupHeight=aboveHeight+artSize+directHeight;
            if(side){
                const infoHeight=rowsHeight(infoRows);
                cardH=Math.max(u*.65,artGroupHeight+pad*2,infoHeight+pad*2);
                artX=cx-cardW/2+leftPad;
                artY=cy-artGroupHeight/2+aboveHeight;
                place(aboveRows,artX,artY-aboveHeight,artSize,'center');
                place(directRows,artX,artY+artSize+(directRows.length?u*.021:0),artSize,'center');
                place(infoRows,artX+artSize+u*.065,cy-infoHeight/2,textW,'left');
            }else{
                const infoHeight=rowsHeight(infoRows);
                const infoGap=infoRows.length?(hasOriginalText?u*.055:u*.024):0;
                cardH=pad*2+artGroupHeight+infoGap+infoHeight;
                artX=cx-artSize/2;
                artY=cy-cardH/2+pad+aboveHeight;
                place(aboveRows,artX,artY-aboveHeight,artSize,'center');
                place(directRows,artX,artY+artSize+(directRows.length?u*.021:0),artSize,'center');
                place(infoRows,cx-textW/2,artY+artSize+directHeight+infoGap,textW,'center');
            }
            // Overlay rows are positioned relative to the animated square, not the canvas viewport.
            for(const zone of coverZones){
                const rows=overlayGroups[zone],height=rowsHeight(rows);
                if(rows.length)overlays.push({zone,rows,height,pad:inner});
            }
            // Use the bounding rectangle of the actual content when the optional card is hidden.
            let minX=artX,maxX=artX+artSize,minY=artY,maxY=artY+artSize;
            for(const row of placed){
                let left=row.x,right=row.x+row.width;
                if(row.kind==='title'||row.kind==='artist'){
                    c.save();typography(c,d,row.kind,row.size);
                    const width=Math.max(...row.lines.map(line=>c.measureText(line).width));c.restore();
                    left=row.align==='left'?row.x:row.x+(row.width-width)/2;right=left+width;
                }else if(row.kind==='progress'){
                    left=row.x+row.width*(1-d.barWidth/100)/2;right=left+row.width*d.barWidth/100;
                }
                minX=Math.min(minX,left);maxX=Math.max(maxX,right);minY=Math.min(minY,row.y);maxY=Math.max(maxY,row.y+row.height);
            }
            if(d.showCard&&d.cardOpacity>0){minX=Math.min(minX,cx-cardW/2);maxX=Math.max(maxX,cx+cardW/2);minY=Math.min(minY,cy-cardH/2);maxY=Math.max(maxY,cy+cardH/2);}
            const delta=(mode,lo,hi,size,offset)=>mode==='center'?size/2-(lo+hi)/2+offset:mode==='left'||mode==='top'?-lo+offset:mode==='right'||mode==='bottom'?size-hi+offset:0;
            const dx=delta(d.alignX,minX,maxX,W,W*d.cardX/100),dy=delta(d.alignY,minY,maxY,H,H*d.cardY/100);
            artX+=dx;artY+=dy;for(const row of placed){row.x+=dx;row.y+=dy;}
            return this.cachedLayout={bounds:{left:minX+dx,right:maxX+dx,top:minY+dy,bottom:maxY+dy},unit:u,cardW,cardH,artSize,ax:artX,ay:artY,cx:cx+dx,cy:cy+dy,placed,overlays,settings:l};
        }
        animatedLayout(t,f,pulse,spectrumStrength){
            const a=this.getLayout(),d=this.design(),W=this.canvas.width,H=this.canvas.height;
            if(d.alignX==='original'&&d.alignY==='original')return a;
            const pulseMargin=a.artSize*pulse*.045/2;
            let left=a.ax-pulseMargin,right=a.ax+a.artSize+pulseMargin,top=a.ay-pulseMargin,bottom=a.ay+a.artSize+pulseMargin;
            if(spectrumStrength>0){
                const signal=this.originalResponse('spectrum')?Math.max(...f.slice(4,28)):(this.response('spectrum',t)??0);
                const margin=a.unit*.008+a.artSize*.013*spectrumStrength+signal*spectrumStrength*a.unit*.032+a.unit*.00125;
                left=Math.min(left,a.ax-margin);right=Math.max(right,a.ax+a.artSize+margin);
                top=Math.min(top,a.ay-margin);bottom=Math.max(bottom,a.ay+a.artSize+margin);
            }
            const b={left,right,top,bottom};
            const include=(l,r,t,bottom)=>{b.left=Math.min(b.left,l);b.right=Math.max(b.right,r);b.top=Math.min(b.top,t);b.bottom=Math.max(b.bottom,bottom);};
            if(d.showCard&&d.cardOpacity>0)include(a.cx-a.cardW/2,a.cx+a.cardW/2,a.cy-a.cardH/2,a.cy+a.cardH/2);
            for(const row of a.placed){
                if(row.kind==='wave'){
                    const mod=(this.response('waveform',t)??1)*this.arc(t),center=row.y+row.height/2;
                    const values=f.slice(28,60).map(v=>center+(v-.5)*row.amplitude*mod);
                    include(row.x-row.lineWidth/2,row.x+row.width+row.lineWidth/2,Math.min(...values)-row.lineWidth/2,Math.max(...values)+row.lineWidth/2);
                }else if(row.kind==='progress'){
                    const width=row.width*d.barWidth/100,x=row.x+(row.width-width)/2;
                    include(x,x+width,row.y,row.y+row.height);
                }else{
                    const c=this.ctx;c.save();typography(c,d,row.kind,row.size);
                    const width=Math.max(...row.lines.map(line=>c.measureText(line).width));c.restore();
                    const x=row.align==='left'?row.x:row.x+(row.width-width)/2;
                    include(x,x+width,row.y,row.y+row.height);
                }
            }
            const delta=(mode,lo,hi,size,offset)=>mode==='center'?size/2+offset-(lo+hi)/2:mode==='left'||mode==='top'?offset-lo:mode==='right'||mode==='bottom'?size+offset-hi:0;
            const dx=delta(d.alignX,b.left,b.right,W,W*d.cardX/100),dy=delta(d.alignY,b.top,b.bottom,H,H*d.cardY/100);
            return {...a,ax:a.ax+dx,ay:a.ay+dy,cx:a.cx+dx,cy:a.cy+dy,
                placed:a.placed.map(r=>({...r,x:r.x+dx,y:r.y+dy})),
                bounds:{left:b.left+dx,right:b.right+dx,top:b.top+dy,bottom:b.bottom+dy}};
        }
        drawRow(row,t,f,overlay=false) {
            const c=this.ctx,u=this.getLayout().unit,l={...defaults,...this.config.layout},d=this.design();
            const {x,y,width,height}=row;
            c.save();
            if(overlay){
                c.shadowColor='rgba(0,0,0,.8)';c.shadowBlur=u*.007;c.shadowOffsetY=u*.001;
            }
            if(row.kind==='title'||row.kind==='artist'){
                c.textAlign=row.align;c.textBaseline='top';
                const title=row.kind==='title',textX=row.align==='left'?x:x+width/2;
                c.fillStyle=d[row.kind+'Color'];c.globalAlpha=d[row.kind+'Opacity']/100;
                typography(c,d,row.kind,row.size);
                row.lines.forEach((s,i)=>styledText(c,d,row.kind,s,textX,y+i*row.size*1.12,row.size));
            }else if(row.kind==='wave'){
                const center=y+height/2,mod=(this.response('waveform',t)??1)*this.arc(t);
                c.strokeStyle='rgba(244,239,254,'+(l.waveformOpacity/100)+')';
                c.lineWidth=row.lineWidth;c.lineCap='round';c.lineJoin='round';c.beginPath();
                for(let i=0;i<32;i++){
                    const vx=x+width*i/31,vy=center+((f[28+i]??.5)-.5)*row.amplitude*mod;
                    if(i===0)c.moveTo(vx,vy);else c.lineTo(vx,vy);
                }
                c.stroke();
            }else if(row.kind==='progress'){
                const barY=y+row.timeH,clip=d.progressReference==='clip',duration=clip?Math.max(.001,this.config.end-this.config.start):Number(this.config.duration)||1;
                if(clip)t=clamp(t-this.config.start,0,duration);
                const progress=clamp(t/duration,0,1);
                const barW=width*d.barWidth/100,barX=x+(width-barW)/2,radius=row.barH/2*d.barRadius/100;
                c.globalAlpha=d.barOpacity*d.barTrackOpacity/10000;
                rounded(c,barX,barY,barW,row.barH,radius);c.fillStyle=d.barTrackColor;c.fill();
                if(progress>0){
                    c.globalAlpha=d.barOpacity/100;
                    rounded(c,barX,barY,barW*progress,row.barH,radius);c.fillStyle=d.barColor;c.fill();
                }
                if(l.showTimestamps){
                    c.globalAlpha=d.timeOpacity/100;typography(c,d,'time',row.timestampSize);c.textBaseline='bottom';c.fillStyle=d.timeColor;
                    c.textAlign='left';styledText(c,d,'time',timestamp(t),barX,barY-u*.009,row.timestampSize);
                    c.textAlign='right';styledText(c,d,'time',timestamp(duration),barX+barW,barY-u*.009,row.timestampSize);
                }
            }
            c.restore();
        }
        drawCover(t,f,artX,artY,artW) {
            const c=this.ctx,u=this.getLayout().unit,d=this.design();
            const kick=f[0]||0,bass=f[1]||0,mid=f[2]||0,high=f[3]||0;
            const motion=this.motion('coverMotion',1,t);
            const refraction=this.motion('coverRipple',.65*kick+.35*mid,t);
            const light=this.motion('coverLight',.65*kick+.35*bass,t);
            const shimmer=this.motion('shimmer',.28+.47*kick+.25*high,t);
            const [r,g,b]=this.accent;
            const drawImage=(ctx,x,y,size)=>{
                if(!this.cover){
                    ctx.fillStyle='#ffffff50';ctx.font=font(u*.11,'600');ctx.textAlign='center';ctx.textBaseline='middle';
                    ctx.fillText('♫',x+size/2,y+size/2);
                    return;
                }
                const zoom=d.coverZoom/100*(1+motion*(.055+.045*(.5+.5*Math.sin(t*.43))+.015*this.featureMod('coverMotion',t,kick)));
                const dx=size*(d.coverOffsetX/100+motion*.015*Math.sin(t*.31)),dy=size*(d.coverOffsetY/100+motion*.014*Math.cos(t*.27));
                const originalScale=this.canvas.width/(this.config.outputWidth||this.canvas.width);
                imageFit(ctx,this.cover,x,y,size,size,d.coverFit,d.coverAlignX,d.coverAlignY,zoom,dx,dy,originalScale);
            };
            drawImage(c,artX,artY,artW);
            // Refract narrow edge-biased strips of the rendered artwork; the source image is unchanged.
            if(this.cover&&refraction>.001){
                const n=Math.max(1,Math.ceil(this.getLayout().artSize));
                if(!this.artBuffer)this.artBuffer=document.createElement('canvas');
                if(this.artBuffer.width!==n||this.artBuffer.height!==n){this.artBuffer.width=n;this.artBuffer.height=n;}
                const temp=this.artBuffer.getContext('2d');
                temp.fillStyle='#15141b';temp.fillRect(0,0,n,n);drawImage(temp,0,0,n);
                const strip=Math.max(2,Math.round(n/58));
                for(let sy=0;sy<n;sy+=strip){
                    const h=Math.min(strip,n-sy),rel=(sy+h/2)/n;
                    const edge=Math.pow(Math.abs(rel*2-1),2.1);
                    const offset=Math.sin(rel*18+t*5)*edge*refraction*artW*.024;
                    c.drawImage(this.artBuffer,0,sy,n,h,artX+offset,artY+sy/n*artW,artW,h/n*artW+.12);
                }
            }
            if(light>.001){
                c.save();c.globalCompositeOperation=d.coverLightBlend||'screen';c.globalAlpha=this.blendAlpha('coverLight',(d.coverLightOpacity??100)/100);
                const gx=artX+artW*(.69+.14*Math.sin(t*.47)),gy=artY+artW*.32;
                const g1=c.createRadialGradient(gx,gy,0,gx,gy,artW*.7);
                g1.addColorStop(0,'rgba('+r+','+g+','+b+','+(light*.33)+')');g1.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                c.fillStyle=g1;c.fillRect(artX,artY,artW,artW);c.restore();
            }
            if(shimmer>.001){
                c.save();c.globalCompositeOperation=d.shimmerBlend||'screen';c.globalAlpha=this.blendAlpha('shimmer',(d.shimmerOpacity??100)/100);
                c.translate(artX+artW/2,artY+artW/2);
                c.rotate(-.43);
                const sweep=((t*.19)%1.65-0.825)*artW*1.85,width=artW*.23;
                const shine=c.createLinearGradient(sweep-width,0,sweep+width,0);
                shine.addColorStop(0,'rgba(255,255,255,0)');
                shine.addColorStop(.45,'rgba(255,249,239,'+(shimmer*.12)+')');
                shine.addColorStop(.58,'rgba(255,255,255,'+(shimmer*.2)+')');
                shine.addColorStop(1,'rgba(255,255,255,0)');
                c.fillStyle=shine;c.fillRect(-artW*1.6,-artW*1.5,artW*3.2,artW*3);c.restore();
            }
        }
        drawBackground(t,f){
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,u=Math.min(W,H),d=this.design();
            const kick=f[0]||0,bass=f[1]||0,mid=f[2]||0,high=f[3]||0;
            const pulse=this.motion('bgPulse',.7*kick+.3*bass,t);
            const glow=this.motion('glow',.55*kick+.35*bass+.1*mid,t),light=this.motion('bgLight',.65*kick+.35*bass,t);
            const motion=this.motion('bgMotion',1,t);
            const bend=this.motion('bgRipple',.6*kick+.4*mid,t);
            const zoom=d.backgroundZoom/100+.045*pulse+.025*motion*(1+Math.sin(t*.2));
            const dx=Math.sin(t*.14)*u*.065*motion,dy=Math.cos(t*.11)*u*.05*motion;
            const x=(W-W*zoom)/2+dx+W*d.backgroundOffsetX/100,y=(H-H*zoom)/2+dy+H*d.backgroundOffsetY/100,w=W*zoom,h=H*zoom;
            c.fillStyle=d.backgroundSource==='black'?'#000':'#0c0b10';c.fillRect(0,0,W,H);
            c.save();c.globalAlpha=d.backgroundOpacity/100;
            c.drawImage(this.bg,x,y,w,h);
            if(bend>.001){
                const sh=this.bg.height,step=Math.max(1,Math.round(sh/55));
                for(let sy=0;sy<sh;sy+=step){
                    const count=Math.min(step,sh-sy),offset=Math.sin(sy/sh*14+t*4)*u*.045*bend;
                    c.drawImage(this.bg,0,sy,this.bg.width,count,x+offset,y+sy/sh*h,w,count/sh*h+.5);
                }
            }
            c.restore();
            const cx=W*.5,cy=H*.44,[r,g,b]=this.accent;
            if(d.backgroundSource==='cover'||d.backgroundSource==='image'||d.backgroundSource==='video'){
                const v=c.createRadialGradient(cx,cy,u*.1,cx,cy,Math.max(W,H)*.72);
                v.addColorStop(0,'rgba(7,6,12,.05)');v.addColorStop(1,'rgba(3,3,7,.82)');
                c.fillStyle=v;c.fillRect(0,0,W,H);
            }
            const legacyGlow=(d.glowBlend??'source-over')==='source-over'&&(d.bgLightBlend??'source-over')==='source-over'&&(d.glowOpacity??100)===100&&(d.bgLightOpacity??100)===100;
            for(const [key,value] of legacyGlow?[['glow',glow+light]]:[['glow',glow],['bgLight',light]])if(value>0){
                c.save();c.globalCompositeOperation=d[key+'Blend']||'source-over';c.globalAlpha=this.blendAlpha(key,(d[key+'Opacity']??100)/100);
                const aura=c.createRadialGradient(cx,cy,0,cx,cy,u*.9);
                aura.addColorStop(0,'rgba('+r+','+g+','+b+','+Math.min(.7,value*.4)+')');
                aura.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                c.fillStyle=aura;c.fillRect(0,0,W,H);c.restore();
            }
            const shimmer=this.motion('bgShimmer',.25+.5*kick+.25*high,t);
            if(shimmer>0){
                c.save();c.globalCompositeOperation=d.bgShimmerBlend||'source-over';c.globalAlpha=this.blendAlpha('bgShimmer',(d.bgShimmerOpacity??100)/100);
                const p=((t*.12)%1.6-.3)*W;
                const g1=c.createLinearGradient(p-u*.25,0,p+u*.25,H*.35);
                g1.addColorStop(0,'rgba(255,255,255,0)');g1.addColorStop(.5,'rgba(255,240,225,'+(shimmer*.12)+')');g1.addColorStop(1,'rgba(255,255,255,0)');
                c.fillStyle=g1;c.fillRect(0,0,W,H);c.restore();
            }
            const bokeh=this.motion('bgBokeh',1,t);
            if(bokeh>0){
                c.save();c.globalCompositeOperation=d.bgBokehBlend||'source-over';c.globalAlpha=this.blendAlpha('bgBokeh',(d.bgBokehOpacity??100)/100);
                for(let i=0;i<18;i++){
                    const fx=((i*.618033+t*.011*(1+i%3))%1)*W;
                    const fy=(.5+.5*Math.sin(i*2.39+t*.11))*H;
                    const rad=u*(.025+(i%5)*.017)*(1+this.featureMod('bgBokeh',t,kick)*.1);
                    const g1=c.createRadialGradient(fx,fy,0,fx,fy,rad);
                    g1.addColorStop(0,'rgba('+r+','+g+','+b+','+(bokeh*(.05+this.featureMod('bgBokeh',t,bass)*.14))+')');g1.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                    c.fillStyle=g1;c.fillRect(fx-rad,fy-rad,rad*2,rad*2);
                }
                c.restore();
            }
            const rays=this.motion('bgRays',.23+.6*kick+.17*mid,t);
            if(rays>0){
                c.save();c.globalCompositeOperation=d.bgRaysBlend||'source-over';c.globalAlpha=this.blendAlpha('bgRays',(d.bgRaysOpacity??100)/100);c.translate(W*.5,H*.14);c.rotate(Math.sin(t*.23)*.23);
                for(let i=-1;i<=1;i++){
                    c.save();c.rotate(i*.36);
                    const grad=c.createLinearGradient(-u*.14,0,u*.14,0);
                    grad.addColorStop(0,'rgba(255,255,255,0)');grad.addColorStop(.5,'rgba('+r+','+g+','+b+','+(rays*.12)+')');grad.addColorStop(1,'rgba(255,255,255,0)');
                    c.fillStyle=grad;c.fillRect(-u*.14,-u*.25,u*.28,H*1.6);c.restore();
                }
                c.restore();
            }
        }
        drawNewEffects(t,f){
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,u=Math.min(W,H),d=this.design();
            for(const key of newEffects){
                const strength=this.effectStrength(key);if(!strength)continue;
                const response=this.response(key,t,f)??0;
                const alpha=this.blendAlpha(key,strength*(d[key+'Opacity']??70)/100*this.arc(t)*(key==='bgRings'?1:.25+.75*response));
                if(alpha<=0)continue;
                const phase=t*(d[key+'Speed']??40)/100,scale=(d[key+'Scale']??100)/100;
                const rgb=d[key+'Palette']==='custom'?(d[key+'Color']||'#e7b6a0').slice(1).match(/../g).map(x=>parseInt(x,16)):(this.coverAccent||this.accent);
                const rgba=a=>'rgba('+rgb.join(',')+','+clamp(a,0,1)+')';
                c.save();c.globalCompositeOperation=d[key+'Blend']||'screen';c.globalAlpha=Math.min(.65,alpha);
                if(key==='bgCaustics'){
                    // Interference of two drifting wave families produces soft,
                    // interlocking curved light ridges instead of parallel ribbons.
                    c.lineWidth=Math.max(1,u*.006*scale);c.shadowBlur=u*.022;
                    c.strokeStyle=rgba(.44);c.shadowColor=rgba(.6);
                    for(let i=-1;i<10;i++){
                        c.beginPath();
                        for(let j=0;j<=42;j++){
                            const v=j/42,y=v*H,x=(i+.5)*W/8+u*.085*scale*Math.sin(v*11+i+phase*.65)+u*.035*Math.sin(v*23-i*1.7-phase*.4);
                            if(j===0)c.moveTo(x,y);else c.lineTo(x,y);
                        }c.stroke();
                    }
                    for(let i=-1;i<8;i++){
                        c.beginPath();
                        for(let j=0;j<=42;j++){
                            const v=j/42,x=v*W,y=(i+.5)*H/6+u*.08*scale*Math.cos(v*10+i*1.3-phase*.53);
                            if(j===0)c.moveTo(x,y);else c.lineTo(x,y);
                        }c.stroke();
                    }
                }else if(key==='bgVelvet'){
                    // Broad satin folds, not luminous line ribbons. Each layer
                    // has its own moving trough, diffuse highlight and shadow.
                    for(let i=0;i<5;i++){
                        const y=H*(i+.48)/5,band=u*(.17+.025*i)*scale;
                        const center=x=>y+u*.16*scale*Math.sin(x/u*2.7+i*.82+phase*.21)+u*.035*Math.sin(x/u*5.2-phase*.14+i);
                        c.beginPath();
                        const n=48;
                        for(let k=0;k<=n;k++){const x=k*W/n;const yy=center(x)-band/2;if(!k)c.moveTo(x,yy);else c.lineTo(x,yy);}
                        for(let k=n;k>=0;k--){const x=k*W/n;c.lineTo(x,center(x)+band/2);}
                        c.closePath();
                        const g=c.createLinearGradient(W*.12,y-band*.85,W*.88,y+band*.85);
                        g.addColorStop(0,rgba(.025));g.addColorStop(.24,rgba(.26));g.addColorStop(.53,rgba(.08));g.addColorStop(.72,rgba(.33));g.addColorStop(1,rgba(.02));
                        c.fillStyle=g;c.shadowColor=rgba(.25);c.shadowBlur=u*.055;c.fill();
                        c.beginPath();
                        for(let k=0;k<=n;k++){const x=k*W/n,yy=center(x)-band*.19;if(!k)c.moveTo(x,yy);else c.lineTo(x,yy);}
                        c.lineWidth=Math.max(1,band*.12);c.strokeStyle=rgba(.095);c.stroke();
                    }
                }else if(key==='bgRibbons'){
                    for(let i=0;i<3;i++){
                        c.beginPath();const y=H*(i+.5)/3;
                        for(let x=-u*.1;x<=W+u*.1;x+=Math.max(4,u/60)){
                            const yy=y+u*.12*scale*Math.sin(x/u*5+i*1.7+phase*.6)+u*.07*Math.cos(x/u*3-phase*.43);
                            if(x===-u*.1)c.moveTo(x,yy);else c.lineTo(x,yy);
                        }
                        c.lineWidth=u*scale*.025;c.strokeStyle=rgba(.8);c.shadowColor=rgba(.55);c.shadowBlur=u*.035;c.stroke();
                    }
                }else if(key==='bgRings'){
                    const staticMode=this.responseSource(key)==='static';
                    const events=staticMode?[{age:0,life:1,amplitude:.35},{age:.5,life:1,amplitude:.20}]:this.ringEvents(t);
                    for(const e of events){
                        const p=clamp(e.age/e.life,0,1),r=u*(.32+p*.95*(staticMode?1:Math.min(1,(d.bgRingsSpeed??40)/40)))*scale;
                        c.beginPath();c.arc(W*.5,H*.48,r,0,Math.PI*2);const attack=(d.bgRingsAttack??0)/1000,ramp=attack?Math.min(1,(e.age+1/(this.analysis?.fps||60))/attack):1;
                        c.strokeStyle=rgba((1-p)*e.amplitude*ramp*(.55+.45*response));
                        c.lineWidth=u*.012*scale;c.shadowColor=rgba(.7);c.shadowBlur=u*.02;c.stroke();
                    }
                }else if(key==='bgTrails'){
                    // Deterministic curved particle paths, with tapered soft
                    // tails and a small luminous head. No simulation/history.
                    const position=(i,p)=>({x:W*(.5+.47*Math.sin(i*2.399+p*(.19+.03*(i%4)))),y:H*(.5+.46*Math.cos(i*1.618+p*(.13+.02*(i%5))))});
                    for(let i=0;i<20;i++){
                        const head=position(i,phase),radius=Math.max(1,u*.0025*scale);
                        c.lineCap='round';c.shadowColor=rgba(.36);c.shadowBlur=u*.012*scale;
                        for(let k=8;k>=1;k--){
                            const a=position(i,phase-k*.095*scale),b=position(i,phase-(k-1)*.095*scale);
                            c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);
                            c.lineWidth=radius*(.6+(9-k)*.15);c.strokeStyle=rgba(.65*Math.pow((9-k)/8,1.8));c.stroke();
                        }
                        c.beginPath();c.arc(head.x,head.y,radius,0,Math.PI*2);c.fillStyle=rgba(.85);c.fill();
                    }
                }else{
                    const x=(.25+phase*.15)%1.3*W,width=u*.075*scale;
                    c.translate(x,H*.5);c.rotate(-.28);
                    const g=c.createLinearGradient(-width,0,width,0);
                    g.addColorStop(0,rgba(0));g.addColorStop(.38,rgba(.18));g.addColorStop(.5,rgba(.64));g.addColorStop(.62,rgba(.18));g.addColorStop(1,rgba(0));
                    c.fillStyle=g;c.fillRect(-width,-H*1.5,width*2,H*3);
                }
                c.restore();
            }
        }
        // Screen-space optical model: signed distance & normals of a rounded glass
        // bevel, Snell-law bend plus magnification, sampling actual background pixels.
        // Cached displacement field; bounded scratch resolution for constant export cost.
        opticalGPU(sample,map,ow,oh,sw,sh,d,strength){
            if(!this.gpuOptics){
                const canvas=document.createElement('canvas'),gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true,premultipliedAlpha:false});
                if(!gl)throw new Error('WebGL2 unavailable');
                const compile=(type,source)=>{
                    const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
                    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));
                    return shader;
                };
                const vertex=compile(gl.VERTEX_SHADER,`#version 300 es
                    void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0.0,1.0); }`);
                const fragment=compile(gl.FRAGMENT_SHADER,`#version 300 es
                    precision highp float; precision highp sampler2D;
                    uniform sampler2D sourceTex;uniform sampler2D fieldTex;uniform sampler2D edgeTex;
                    uniform ivec2 sourceSize;uniform int outHeight;uniform float chroma;uniform float reflectance;uniform float highlight;
                    out vec4 color;
                    vec3 bilinear(vec2 p){
                        p=clamp(p,vec2(0),vec2(sourceSize-1));
                        ivec2 a=ivec2(floor(p)),b=min(a+ivec2(1),sourceSize-1);vec2 f=fract(p);
                        return mix(mix(texelFetch(sourceTex,a,0).rgb,texelFetch(sourceTex,ivec2(b.x,a.y),0).rgb,f.x),
                                   mix(texelFetch(sourceTex,ivec2(a.x,b.y),0).rgb,texelFetch(sourceTex,b,0).rgb,f.x),f.y);
                    }
                    void main(){
                        ivec2 pos=ivec2(int(gl_FragCoord.x),outHeight-1-int(gl_FragCoord.y));
                        vec4 m=texelFetch(fieldTex,pos,0);float edge=texelFetch(edgeTex,pos,0).r;
                        vec3 base=vec3(bilinear(m.xy+vec2(-chroma,0)).r,bilinear(m.xy).g,bilinear(m.xy+vec2(chroma,0)).b);
                        vec3 reflected=bilinear(m.zw);float lum=dot(reflected,vec3(.2126,.7152,.0722));
                        color=vec4(clamp(mix(base,reflected,edge*reflectance*.72)+edge*highlight*(.025+.20*lum),0.0,1.0),1.0);
                    }`);
                const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
                gl.deleteShader(vertex);gl.deleteShader(fragment);
                if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
                gl.useProgram(program);
                const vao=gl.createVertexArray();gl.bindVertexArray(vao);
                const texture=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
                    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
                    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return t;};
                this.gpuOptics={canvas,gl,program,vao,source:texture(),field:texture(),edge:texture(),mapKey:null};
            }
            const g=this.gpuOptics,{canvas,gl,program}=g;
            if(gl.isContextLost())throw new Error('WebGL context lost');
            if(canvas.width!==ow||canvas.height!==oh){canvas.width=ow;canvas.height=oh;}
            gl.viewport(0,0,ow,oh);gl.useProgram(program);gl.bindVertexArray(g.vao);
            const uniform=(name)=>gl.getUniformLocation(program,name);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
            gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.source);
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,sample);
            gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,g.field);
            if(g.mapKey!==map.key)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,ow,oh,0,gl.RGBA,gl.FLOAT,map.field);
            gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,g.edge);
            if(g.mapKey!==map.key)gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,ow,oh,0,gl.RED,gl.FLOAT,map.edge);
            g.mapKey=map.key;
            gl.uniform1i(uniform('sourceTex'),0);gl.uniform1i(uniform('fieldTex'),1);gl.uniform1i(uniform('edgeTex'),2);
            gl.uniform2i(uniform('sourceSize'),sw,sh);gl.uniform1i(uniform('outHeight'),oh);
            gl.uniform1f(uniform('chroma'),d.chromatic/100*2*strength/100);
            gl.uniform1f(uniform('reflectance'),d.fresnel/100);gl.uniform1f(uniform('highlight'),d.edgeHighlight/100);
            gl.drawArrays(gl.TRIANGLES,0,3);gl.finish();
            if(gl.getError()!==gl.NO_ERROR)throw new Error('WebGL optical sampling failed');
            return canvas;
        }
        opticalCPU(sc,map,ow,oh,sw,sh,d,strength){
            this.refractCanvas??=document.createElement('canvas');const dest=this.refractCanvas;
            if(dest.width!==ow||dest.height!==oh){dest.width=ow;dest.height=oh;}
            const rc=dest.getContext('2d'),src=sc.getImageData(0,0,sw,sh).data;
            if(!this.lensImage||this.lensImage.width!==ow||this.lensImage.height!==oh)this.lensImage=rc.createImageData(ow,oh);
            const {field,edge}=map,out=this.lensImage.data,chroma=d.chromatic/100*2*strength/100;
            const channel=(fx,fy,j)=>{
                fx=clamp(fx,0,sw-1);fy=clamp(fy,0,sh-1);
                const ix=Math.floor(fx),iy=Math.floor(fy),a=fx-ix,b=fy-iy;
                const i00=(iy*sw+ix)*4,i01=(iy*sw+Math.min(sw-1,ix+1))*4;
                const i10=(Math.min(sh-1,iy+1)*sw+ix)*4,i11=(Math.min(sh-1,iy+1)*sw+Math.min(sw-1,ix+1))*4;
                return (src[i00+j]*(1-a)+src[i01+j]*a)*(1-b)+(src[i10+j]*(1-a)+src[i11+j]*a)*b;
            };
            if(!chroma&&!d.fresnel&&!d.edgeHighlight){
                for(let k=0,p=0;k<edge.length;k++,p+=4){
                    const fx=field[p],fy=field[p+1],ix=Math.floor(fx),iy=Math.floor(fy),a=fx-ix,b=fy-iy;
                    const x2=Math.min(sw-1,ix+1),y2=Math.min(sh-1,iy+1);
                    const i00=(iy*sw+ix)*4,i01=(iy*sw+x2)*4,i10=(y2*sw+ix)*4,i11=(y2*sw+x2)*4;
                    for(let c=0;c<3;c++)out[p+c]=(src[i00+c]*(1-a)+src[i01+c]*a)*(1-b)+(src[i10+c]*(1-a)+src[i11+c]*a)*b;
                    out[p+3]=255;
                }
                rc.putImageData(this.lensImage,0,0);return dest;
            }
            for(let k=0,p=0;k<edge.length;k++,p+=4){
                let r=0,g=0,b=0,shine=0,reflect=0;
                if(d.fresnel||d.edgeHighlight){
                    r=channel(field[p+2],field[p+3],0);g=channel(field[p+2],field[p+3],1);b=channel(field[p+2],field[p+3],2);
                    reflect=edge[k]*d.fresnel/100*.72;
                    shine=edge[k]*d.edgeHighlight/100*(6.375+.20*(.2126*r+.7152*g+.0722*b));
                }
                for(let j=0;j<3;j++){
                    const base=channel(field[p]+(j-1)*chroma,field[p+1],j);
                    out[p+j]=base*(1-reflect)+[r,g,b][j]*reflect+shine;
                }out[p+3]=255;
            }
            rc.putImageData(this.lensImage,0,0);return dest;
        }
        opticalBackdrop(x,y,w,h,r,strength,blur){
            const d=this.design(),W=this.canvas.width,H=this.canvas.height,scale=Math.min(1,1000/Math.max(W,H));
            const sw=Math.max(1,Math.round(W*scale)),sh=Math.max(1,Math.round(H*scale));
            this.sampleCanvas??=document.createElement('canvas');const sample=this.sampleCanvas;
            if(sample.width!==sw||sample.height!==sh){sample.width=sw;sample.height=sh;}
            const sc=sample.getContext('2d',{willReadFrequently:true});
            sc.filter=blur?'blur('+blur*scale+'px)':'none';sc.clearRect(0,0,sw,sh);sc.drawImage(this.canvas,0,0,sw,sh);sc.filter='none';
            const sx=sw/W,sy=sh/H,left=Math.max(0,Math.floor(x*sx)),top=Math.max(0,Math.floor(y*sy));
            const right=Math.min(sw,Math.ceil((x+w)*sx)),bottom=Math.min(sh,Math.ceil((y+h)*sy));
            const ow=right-left,oh=bottom-top;if(ow<=0||oh<=0)return null;
            const key=[sw,sh,x,y,w,h,r,strength,d.lensThickness,d.magnification,left,top,ow,oh].join(',');
            if(this.lensMap?.key!==key){
                const field=new Float32Array(ow*oh*4),edge=new Float32Array(ow*oh);
                const radius=Math.min(r,w/2,h/2),bevel=Math.max(1,Math.min(w,h)*.15*d.lensThickness/100),power=strength/100;
                for(let j=0,k=0;j<oh;j++)for(let i=0;i<ow;i++,k++){
                    const px=(left+i+.5)/sx,py=(top+j+.5)/sy,ax=px-x-w/2,ay=py-y-h/2;
                    const qx=Math.abs(ax)-(w/2-radius),qy=Math.abs(ay)-(h/2-radius);
                    const ox=Math.max(qx,0),oy=Math.max(qy,0),len=Math.hypot(ox,oy);
                    const distance=radius-len-Math.min(Math.max(qx,qy),0);
                    let nx=0,ny=0;
                    if(len>0){nx=ox/len*Math.sign(ax);ny=oy/len*Math.sign(ay);}
                    else if(qx>=qy)nx=Math.sign(ax);else ny=Math.sign(ay);
                    const slope=clamp(distance/bevel,0,1),taper=Math.min(1,slope*2);
                    const angle=Math.sin(Math.PI*slope)*.95*power;
                    const refracted=Math.asin(Math.sin(angle)/1.46);
                    const shift=Math.tan(angle-refracted)*bevel*2.4*d.lensThickness/100;
                    const mag=.085*power*taper*d.magnification/100;
                    field[4*k]=clamp((px-nx*shift-ax*mag)*sx-.5,0,sw-1);
                    field[4*k+1]=clamp((py-ny*shift-ay*mag)*sy-.5,0,sh-1);
                    // Schlick-style grazing reflectance across the rounded bevel.
                    // Reflect actual nearby background light, independent of refraction.
                    edge[k]=distance>=0&&slope<1?Math.pow(1-slope,5):0;
                    field[4*k+2]=clamp((px+nx*bevel*.45)*sx-.5,0,sw-1);
                    field[4*k+3]=clamp((py+ny*bevel*.45)*sy-.5,0,sh-1);
                }this.lensMap={key,field,edge};
            }
            const cpu=()=>this.opticalCPU(sc,this.lensMap,ow,oh,sw,sh,d,strength);
            const gpu=()=>this.opticalGPU(sample,this.lensMap,ow,oh,sw,sh,d,strength);
            const requested=d.opticsBackend||'auto',choiceKey=[requested,sw,sh].join(':');
            let dest;
            if(requested==='cpu'){this.opticsBackendUsed='cpu';dest=cpu();}
            else{
                // Readback comparison on actual glass pixels; a capability probe is
                // insufficient. Include GPU upload, sampling and transfer to Canvas.
                if(this.opticsChoice?.key!==choiceKey){
                    this.opticsChoice={key:choiceKey,backend:'cpu'};
                    try{
                        const probe=document.createElement('canvas');probe.width=ow;probe.height=oh;
                        const pc=probe.getContext('2d',{willReadFrequently:true});
                        const capture=(fn)=>{
                            const begin=performance.now(),canvas=fn();
                            pc.drawImage(canvas,0,0);const data=pc.getImageData(0,0,ow,oh).data;
                            return {data,ms:performance.now()-begin};
                        };
                        gpu(); // warm shader and texture allocation
                        const a=capture(cpu),b=capture(gpu);let max=0,total=0;
                        for(let i=0;i<a.data.length;i++){const diff=Math.abs(a.data[i]-b.data[i]);max=Math.max(max,diff);total+=diff;}
                        const equivalent=max<=4&&total/a.data.length<=.6;
                        const use=equivalent&&(requested==='gpu'||b.ms<a.ms*.90);
                        this.opticsChoice={key:choiceKey,backend:use?'gpu':'cpu',cpuMs:a.ms,gpuMs:b.ms,maxError:max,meanError:total/a.data.length,equivalent};
                    }catch(err){this.opticsChoice.reason=String(err.message||err);}
                }
                try{dest=this.opticsChoice.backend==='gpu'?gpu():cpu();this.opticsBackendUsed=this.opticsChoice.backend;}
                catch(err){this.opticsChoice.backend='cpu';this.opticsChoice.reason=String(err.message||err);dest=cpu();this.opticsBackendUsed='cpu';}
            }
            return {canvas:dest,x:left/sx,y:top/sy,w:ow/sx,h:oh/sy};
        }
        draw(t) {
            this.time=t;
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,d=this.design(),f=this.features(t);
            const kick=f[0]||0,bass=f[1]||0,mid=f[2]||0;
            const pulse=this.motion('pulse',.75*kick+.25*bass,t);
            const ripple=this.motion('ripple',.7*kick+.3*mid,t);
            const bgStart=performance.now();this.drawBackground(t,f);this.drawNewEffects(t,f);this.backgroundMs=performance.now()-bgStart;this.opticsMs=0;
            const spectrumStrength=this.motion('spectrum',1,t);
            const layout=this.animatedLayout(t,f,pulse,spectrumStrength),{cardW,cardH,artSize,ax,ay,cx,cy,unit}=layout;this.lastDrawLayout=layout;
            const x=cx-cardW/2,y=cy-cardH/2,rad=unit*d.cardRadius/100;
            if(d.showCard&&d.cardOpacity>0){
                const opacity=d.cardOpacity/100;
                let optical=null;
                if(d.glassMode==='refract'){
                    const start=performance.now();optical=this.opticalBackdrop(x,y,cardW,cardH,rad,d.refraction,d.glassBlur*Math.min(W,H)/1080);this.opticsMs=performance.now()-start;
                }
                c.save();
                c.shadowColor='rgba(0,0,0,'+(.4*opacity)+')';c.shadowBlur=unit*.04;c.shadowOffsetY=unit*.018;
                rounded(c,x,y,cardW,cardH,rad);c.fillStyle='rgba(25,23,32,'+((optical ? .16 : .76)*opacity)+')';c.fill();
                c.restore();
                c.save();rounded(c,x,y,cardW,cardH,rad);c.clip();
                if(optical){
                    c.globalAlpha=opacity;c.drawImage(optical.canvas,optical.x,optical.y,optical.w,optical.h);c.globalAlpha=1;
                }else{
                    const displacement=ripple*unit*.045;
                    c.globalAlpha=.48*opacity;
                    c.filter=d.glassBlur?'blur('+(d.glassBlur*Math.min(W,H)/1080)+'px)':'none';
                    c.drawImage(this.bg,-W*.09+Math.sin(t*1.7)*displacement,-H*.09+Math.cos(t*1.3)*displacement,W*1.18,H*1.18);
                    c.filter='none';c.globalAlpha=1;
                }
                const tint=c.createLinearGradient(x,y,x+cardW,y+cardH);
                tint.addColorStop(0,'rgba(255,255,255,'+(.16*opacity)+')');
                tint.addColorStop(.45,'rgba(255,255,255,'+(.045*opacity)+')');
                tint.addColorStop(1,'rgba(0,0,0,'+(.24*opacity)+')');
                c.fillStyle=tint;c.fillRect(x,y,cardW,cardH);
                if(ripple>.001){
                    const rr=unit*(.14+.48*(1-this.featureMod('ripple',t,kick)));
                    const wave=c.createRadialGradient(cx,cy,Math.max(0,rr-unit*.07),cx,cy,rr+unit*.075);
                    wave.addColorStop(0,'rgba(255,255,255,0)');wave.addColorStop(.52,'rgba(255,255,255,'+(ripple*.17*opacity)+')');wave.addColorStop(1,'rgba(255,255,255,0)');
                    c.fillStyle=wave;c.fillRect(x,y,cardW,cardH);
                }
                c.restore();
                if(d.borderWidth>0&&d.borderOpacity>0){
                    rounded(c,x,y,cardW,cardH,rad);c.lineWidth=Math.max(.2,unit*.0015*d.borderWidth/100);
                    c.strokeStyle='rgba(255,255,255,'+(d.borderOpacity/100)+')';c.stroke();
                }
            }
            // The spectrum remains independently selectable around the square.
            if(spectrumStrength>0){
                const space=unit*.008,base=artSize*.013*spectrumStrength,step=artSize/24;
                c.strokeStyle='rgba(245,242,255,.75)';c.lineWidth=unit*.0025;c.lineCap='round';c.beginPath();
                for(let i=0;i<24;i++){
                    const a=base+(this.originalResponse('spectrum')?(f[4+i]||0):(this.response('spectrum',t)??0))*spectrumStrength*unit*.032,pos=(i+.5)*step;
                    c.moveTo(ax+pos,ay-space);c.lineTo(ax+pos,ay-space-a);
                    c.moveTo(ax+artSize+space,ay+pos);c.lineTo(ax+artSize+space+a,ay+pos);
                    c.moveTo(ax+pos,ay+artSize+space);c.lineTo(ax+pos,ay+artSize+space+a);
                    c.moveTo(ax-space,ay+pos);c.lineTo(ax-space-a,ay+pos);
                }
                c.stroke();
            }
            const scale=1+pulse*.045,artW=artSize*scale;
            const artX=ax+(artSize-artW)/2,artY=ay+(artSize-artW)/2;
            c.save();
            c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=unit*.02;c.shadowOffsetY=unit*.01;
            rounded(c,artX,artY,artW,artW,unit*d.coverRadius/100);c.fillStyle='#15141b';c.fill();
            c.shadowColor='transparent';c.clip();
            this.drawCover(t,f,artX,artY,artW);
            for(const group of layout.overlays){
                const width=artW-group.pad*2;
                let top=group.zone==='coverTop'?artY+group.pad:
                    group.zone==='coverBottom'?artY+artW-group.pad-group.height:artY+(artW-group.height)/2;
                if(group.rows.some(row=>row.kind!=='gap'&&row.kind!=='wave')){
                    const bg=c.createLinearGradient(0,top-unit*.025,0,top+group.height+unit*.025);
                    bg.addColorStop(0,'rgba(0,0,0,0)');bg.addColorStop(.25,'rgba(0,0,0,.26)');
                    bg.addColorStop(.75,'rgba(0,0,0,.26)');bg.addColorStop(1,'rgba(0,0,0,0)');
                    c.fillStyle=bg;c.fillRect(artX,top-unit*.025,artW,group.height+unit*.05);
                }
                for(const row of group.rows){
                    if(row.kind!=='gap')this.drawRow({...row,x:artX+group.pad,y:top,width,align:'center'},t,f,true);
                    top+=row.height;
                }
            }
            c.restore();
            for(const row of layout.placed)this.drawRow(row,t,f);
            if(d.markMode!=='off'){
                c.save();c.globalAlpha=d.markOpacity/100;const size=Math.min(W,H)*d.markSize/100,mx=W*d.markX/100,my=H*d.markY/100;
                if(d.markMode==='image'&&this.mark){const width=size*this.mark.width/this.mark.height;c.drawImage(this.mark,mx-width/2,my-size/2,width,size);}
                else if(d.markMode==='text'){typography(c,d,'mark',size);c.textAlign='center';c.textBaseline='top';c.fillStyle=d.markColor;styledText(c,d,'mark',d.markText,mx,my-size/2,size);}
                c.restore();
            }
            const start=this.config.start??0,end=this.config.end??this.config.duration;
            const fade=Math.min(d.visualFadeIn?clamp((t-start)/d.visualFadeIn,0,1):1,d.visualFadeOut?clamp((end-t)/d.visualFadeOut,0,1):1);
            if(fade<1){c.save();c.globalAlpha=1-fade;c.fillStyle='#000';c.fillRect(0,0,W,H);c.restore();}
        }
    }
    window.MusicScene=MusicScene;
})();