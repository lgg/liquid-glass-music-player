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
        design(){return {...designDefaults,...this.config.design};}
        setConfig(config) {
            const previous=this.design();
            this.config=config;this.cachedLayout=null;
            const next=this.design();
            if(['backgroundSource','backgroundColor','backgroundColor2','backgroundFit','backgroundBlur','backgroundBrightness','backgroundSaturation','backgroundAlignX','backgroundAlignY'].some(k=>previous[k]!==next[k]))this.makeBackground();
        }
        async setBackground(url){
            if(!url){this.backgroundImage=null;this.makeBackground();return;}
            const image=new Image();image.src=url;await image.decode();
            this.backgroundImage=image;this.makeBackground();
        }
        setAnalysis(analysis) { this.analysis=analysis; this.responseCache={}; }
        async setVideo(url){
            if(this.video){this.video.pause();this.video.removeAttribute('src');this.video.load();}
            this.video=null;
            if(!url){this.makeBackground();return;}
            const video=document.createElement('video');video.muted=true;video.preload='auto';video.playsInline=true;
            await new Promise((resolve,reject)=>{
                video.onloadeddata=resolve;video.onerror=()=>reject(new Error('Cannot decode background video'));
                video.src=url;
            });
            this.video=video;this.makeBackground();
        }
        async setMark(url){
            this.mark=null;if(!url)return;
            const im=new Image();im.src=url;await im.decode();this.mark=im;
        }
        async prepare(t){
            const d=this.design(),v=this.video;
            if(d.backgroundSource!=='video'||!v||!Number.isFinite(v.duration))return;
            const raw=Math.max(0,t*d.videoSpeed/100+d.videoOffset);
            const target=Math.min(Math.max(0,v.duration-.017),d.videoLoop?raw%v.duration:raw);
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
        response(key,t,f){
            const d=this.design(),source=d[key+'Source']??(newEffects.includes(key)?'full':'legacy');
            if(source==='legacy')return null;
            if(source==='static'||!this.analysis?.frames?.length||!(d[key+'Sensitivity']??100))return 0;
            const tempo=this.analysis.tempo||{},manual=d.beatMode==='manual';
            const fps=this.analysis.fps,frames=this.analysis.frames;
            const cacheKey=[key,source,d[key+'Sensitivity'],d[key+'Attack'],d[key+'Release'],d[key+'Minimum'],d[key+'Maximum'],d[key+'Division'],d.beatMode,d.bpm,d.beatPhase].join('|');
            this.responseCache??={};
            if(!this.responseCache[key]||this.responseCache[key].key!==cacheKey){
                const values=new Float32Array(frames.length),attack=d[key+'Attack']??0,release=d[key+'Release']??100;
                const sensitivity=(d[key+'Sensitivity']??100)/100,min=(d[key+'Minimum']??0)/100,max=(d[key+'Maximum']??100)/100;
                const division=Number(d[key+'Division']??1),period=60/(manual?d.bpm:tempo.bpm||120);
                let pointer=0,last=0;
                for(let i=0;i<frames.length;i++){
                    const row=frames[i],time=i/fps,energy=Math.max(row[1],row[2],row[3])/255;
                    let raw=0;
                    if(source==='beat'){
                        if(manual){
                            const relative=time-d.beatPhase;
                            if(relative>=0&&energy>0&&relative%(period*division)<1/fps)raw=1;
                        }else if(tempo.bpm&&tempo.beats?.length){
                            while(pointer<tempo.beats.length&&tempo.beats[pointer]+d.beatPhase<time-1/fps)pointer++;
                            if(pointer<tempo.beats.length&&pointer%division===0&&Math.abs(tempo.beats[pointer]+d.beatPhase-time)<.5/fps)raw=1;
                        }
                    }else raw=({kick:row[0],bass:row[1],mid:row[2],high:row[3],full:(row[1]+row[2]+row[3])/3}[source]||0)/255;
                    const target=energy>0||raw>0?clamp(raw*sensitivity,0,1)*Math.max(0,max-min)+(raw>0?min:0):0;
                    const tau=target>last?attack:release;
                    last=tau?target+(last-target)*Math.exp(-1000/(fps*tau)):target;
                    values[i]=last;
                }
                this.responseCache[key]={key:cacheKey,values};
            }
            const values=this.responseCache[key].values,pos=clamp(t*fps,0,values.length-1),i=Math.floor(pos);
            return values[i]+(values[Math.min(i+1,values.length-1)]-values[i])*(pos-i);
        }
        arc(t){
            const d=this.design(),arc=this.analysis?.arc;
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
            if (!url) { this.cover=null; this.makeBackground(); return; }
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
            const scale=Math.min(1,(d.backgroundBlur===0?1600:Math.max(420,800-d.backgroundBlur*20))/Math.max(w,h));
            this.bg.width=Math.max(1,Math.round(w*scale));this.bg.height=Math.max(1,Math.round(h*scale));
            const c=this.bg.getContext('2d'),bw=this.bg.width,bh=this.bg.height;
            c.filter='brightness('+(d.backgroundBrightness/100)+') saturate('+(d.backgroundSaturation/100)+')';
            c.fillStyle=d.backgroundSource==='black'?'#000':d.backgroundColor;c.fillRect(0,0,bw,bh);
            const image=d.backgroundSource==='video'?this.video:d.backgroundSource==='image'?this.backgroundImage:d.backgroundSource==='cover'?this.cover:null;
            if(image){
                const blur=d.backgroundBlur*Math.max(bw,bh)/420;
                const bleed=Math.max(0,blur*3);
                c.filter='blur('+blur+'px) brightness('+(d.backgroundBrightness/100)+') saturate('+(d.backgroundSaturation/100)+')';
                imageFit(c,image,-bleed,-bleed,bw+2*bleed,bh+2*bleed,d.backgroundFit,d.backgroundAlignX,d.backgroundAlignY);
                c.filter='none';
            }else if(d.backgroundSource==='gradient'||d.backgroundSource==='cover'||d.backgroundSource==='image'){
                const g=c.createLinearGradient(0,0,bw,bh);
                g.addColorStop(0,d.backgroundSource==='cover'?'#51425f':d.backgroundColor);g.addColorStop(1,d.backgroundColor2);
                c.fillStyle=g;c.fillRect(0,0,bw,bh);
            }
            c.filter='none';
            const rgb=c.getImageData(Math.floor(bw*.55),Math.floor(bh*.45),1,1).data;
            this.accent=[Math.max(100,rgb[0]),Math.max(90,rgb[1]),Math.max(100,rgb[2])];
            if(this.cover){const palette=document.createElement('canvas');palette.width=palette.height=1;const pc=palette.getContext('2d');pc.drawImage(this.cover,0,0,1,1);this.coverAccent=Array.from(pc.getImageData(0,0,1,1).data.slice(0,3)).map(v=>Math.max(90,v));}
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
            return base*this.arc(t)*(response===null?legacy:response);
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
            if(d.showCard){minX=cx-cardW/2;maxX=cx+cardW/2;minY=cy-cardH/2;maxY=cy+cardH/2;}
            const delta=(mode,lo,hi,size,offset)=>mode==='center'?size/2-(lo+hi)/2+offset:mode==='left'||mode==='top'?-lo+offset:mode==='right'||mode==='bottom'?size-hi+offset:0;
            const dx=delta(d.alignX,minX,maxX,W,W*d.cardX/100),dy=delta(d.alignY,minY,maxY,H,H*d.cardY/100);
            artX+=dx;artY+=dy;for(const row of placed){row.x+=dx;row.y+=dy;}
            return this.cachedLayout={bounds:{left:minX+dx,right:maxX+dx,top:minY+dy,bottom:maxY+dy},unit:u,cardW,cardH,artSize,ax:artX,ay:artY,cx:cx+dx,cy:cy+dy,placed,overlays,settings:l};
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
                const center=y+height/2,mod=this.response('waveform',t)??1;
                c.strokeStyle='rgba(244,239,254,'+(l.waveformOpacity/100)+')';
                c.lineWidth=row.lineWidth;c.lineCap='round';c.lineJoin='round';c.beginPath();
                for(let i=0;i<32;i++){
                    const vx=x+width*i/31,vy=center+((f[28+i]??.5)-.5)*row.amplitude*mod;
                    if(i===0)c.moveTo(vx,vy);else c.lineTo(vx,vy);
                }
                c.stroke();
            }else if(row.kind==='progress'){
                const barY=y+row.timeH,clip=d.progressReference==='clip',duration=clip?Math.max(.001,this.config.end-this.config.start):Number(this.config.duration)||1;
                if(clip)t=Math.max(0,t-this.config.start);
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
                const zoom=d.coverZoom/100*(1+motion*(.055+.045*(.5+.5*Math.sin(t*.43))+.015*kick));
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
                c.save();c.globalCompositeOperation=d.coverLightBlend||'screen';c.globalAlpha=(d.coverLightOpacity??100)/100;
                const gx=artX+artW*(.69+.14*Math.sin(t*.47)),gy=artY+artW*.32;
                const g1=c.createRadialGradient(gx,gy,0,gx,gy,artW*.7);
                g1.addColorStop(0,'rgba('+r+','+g+','+b+','+(light*.33)+')');g1.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                c.fillStyle=g1;c.fillRect(artX,artY,artW,artW);c.restore();
            }
            if(shimmer>.001){
                c.save();c.globalCompositeOperation=d.shimmerBlend||'screen';c.globalAlpha=(d.shimmerOpacity??100)/100;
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
                c.save();c.globalCompositeOperation=d[key+'Blend']||'source-over';c.globalAlpha=(d[key+'Opacity']??100)/100;
                const aura=c.createRadialGradient(cx,cy,0,cx,cy,u*.9);
                aura.addColorStop(0,'rgba('+r+','+g+','+b+','+Math.min(.7,value*.4)+')');
                aura.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                c.fillStyle=aura;c.fillRect(0,0,W,H);c.restore();
            }
            const shimmer=this.motion('bgShimmer',.25+.5*kick+.25*high,t);
            if(shimmer>0){
                c.save();c.globalCompositeOperation=d.bgShimmerBlend||'source-over';c.globalAlpha=(d.bgShimmerOpacity??100)/100;
                const p=((t*.12)%1.6-.3)*W;
                const g1=c.createLinearGradient(p-u*.25,0,p+u*.25,H*.35);
                g1.addColorStop(0,'rgba(255,255,255,0)');g1.addColorStop(.5,'rgba(255,240,225,'+(shimmer*.12)+')');g1.addColorStop(1,'rgba(255,255,255,0)');
                c.fillStyle=g1;c.fillRect(0,0,W,H);c.restore();
            }
            const bokeh=this.motion('bgBokeh',1,t);
            if(bokeh>0){
                c.save();c.globalCompositeOperation=d.bgBokehBlend||'source-over';c.globalAlpha=(d.bgBokehOpacity??100)/100;
                for(let i=0;i<18;i++){
                    const fx=((i*.618033+t*.011*(1+i%3))%1)*W;
                    const fy=(.5+.5*Math.sin(i*2.39+t*.11))*H;
                    const rad=u*(.025+(i%5)*.017)*(1+kick*.1);
                    const g1=c.createRadialGradient(fx,fy,0,fx,fy,rad);
                    g1.addColorStop(0,'rgba('+r+','+g+','+b+','+(bokeh*(.05+bass*.14))+')');g1.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                    c.fillStyle=g1;c.fillRect(fx-rad,fy-rad,rad*2,rad*2);
                }
                c.restore();
            }
            const rays=this.motion('bgRays',.23+.6*kick+.17*mid,t);
            if(rays>0){
                c.save();c.globalCompositeOperation=d.bgRaysBlend||'source-over';c.globalAlpha=(d.bgRaysOpacity??100)/100;c.translate(W*.5,H*.14);c.rotate(Math.sin(t*.23)*.23);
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
                const alpha=strength*(d[key+'Opacity']??70)/100*this.arc(t)*(.25+.75*response);
                if(alpha<=0)continue;
                const phase=t*(d[key+'Speed']??40)/100,scale=(d[key+'Scale']??100)/100;
                const rgb=d[key+'Palette']==='custom'?(d[key+'Color']||'#e7b6a0').slice(1).match(/../g).map(x=>parseInt(x,16)):(this.coverAccent||this.accent);
                const rgba=a=>'rgba('+rgb.join(',')+','+clamp(a,0,1)+')';
                c.save();c.globalCompositeOperation=d[key+'Blend']||'screen';c.globalAlpha=Math.min(.65,alpha);
                if(key==='bgRibbons'||key==='bgVelvet'||key==='bgCaustics'){
                    const n=key==='bgCaustics'?9:key==='bgVelvet'?5:3;
                    for(let i=0;i<n;i++){
                        c.beginPath();
                        const y=H*(i+.5)/n;
                        for(let x=-u*.1;x<=W+u*.1;x+=Math.max(4,u/60)){
                            const yy=y+u*.12*scale*Math.sin(x/u*(key==='bgCaustics'?13:5)+i*1.7+phase*.6)+u*.07*Math.cos(x/u*3-phase*.43);
                            if(x===-u*.1)c.moveTo(x,yy);else c.lineTo(x,yy);
                        }
                        c.lineWidth=u*scale*(key==='bgVelvet'?.17:key==='bgRibbons'?.025:.007);
                        c.strokeStyle=rgba(key==='bgVelvet'?.32:.8);c.shadowColor=rgba(.55);c.shadowBlur=u*.035;c.stroke();
                    }
                }else if(key==='bgRings'){
                    for(let i=0;i<4;i++){const p=(phase*.4+i/4)%1,r=u*(.06+p*.8)*scale;
                        c.beginPath();c.arc(W*.5,H*.48,r,0,Math.PI*2);c.strokeStyle=rgba((1-p)*(.25+.75*response));
                        c.lineWidth=u*.012*scale;c.shadowColor=rgba(.7);c.shadowBlur=u*.02;c.stroke();}
                }else if(key==='bgTrails'){
                    for(let i=0;i<22;i++){
                        const p=(i*.618+phase*.035)%1,x=p*W,y=(.5+.45*Math.sin(i*2.39+phase*.26))*H;
                        const length=u*.05*scale,grad=c.createLinearGradient(x-length,y,x,y);
                        grad.addColorStop(0,rgba(0));grad.addColorStop(1,rgba(.85));
                        c.strokeStyle=grad;c.lineWidth=Math.max(1,u*.004*scale);c.lineCap='round';c.beginPath();c.moveTo(x-length,y);c.lineTo(x,y);c.stroke();
                    }
                }else{
                    const x=(phase*.15%1.6-.3)*W,width=u*.075*scale;
                    const g=c.createLinearGradient(x-width,0,x+width,H*.2);
                    g.addColorStop(0,rgba(0));g.addColorStop(.5,rgba(.8));g.addColorStop(1,rgba(0));c.fillStyle=g;c.fillRect(0,0,W,H);
                }
                c.restore();
            }
        }
        // Screen-space optical model: signed distance & normals of a rounded glass
        // bevel, Snell-law bend plus magnification, sampling actual background pixels.
        // Cached displacement field; bounded scratch resolution for constant export cost.
        opticalBackdrop(x,y,w,h,r,strength,blur){
            const d=this.design(),W=this.canvas.width,H=this.canvas.height,scale=Math.min(1,1000/Math.max(W,H));
            const sw=Math.max(1,Math.round(W*scale)),sh=Math.max(1,Math.round(H*scale));
            if(!this.sampleCanvas)this.sampleCanvas=document.createElement('canvas');
            const sample=this.sampleCanvas;
            if(sample.width!==sw||sample.height!==sh){sample.width=sw;sample.height=sh;}
            const sc=sample.getContext('2d',{willReadFrequently:true});
            sc.filter=blur?'blur('+blur*scale+'px)':'none';sc.clearRect(0,0,sw,sh);sc.drawImage(this.canvas,0,0,sw,sh);sc.filter='none';
            const sx=sw/W,sy=sh/H,left=Math.max(0,Math.floor(x*sx)),top=Math.max(0,Math.floor(y*sy));
            const right=Math.min(sw,Math.ceil((x+w)*sx)),bottom=Math.min(sh,Math.ceil((y+h)*sy));
            const ow=right-left,oh=bottom-top;
            if(ow<=0||oh<=0)return null;
            const key=[sw,sh,x,y,w,h,r,strength,d.lensThickness,d.magnification,left,top,ow,oh].join(',');
            if(this.lensMap?.key!==key){
                const u=new Float32Array(ow*oh),v=new Float32Array(ow*oh);
                const radius=Math.min(r,w/2,h/2),bevel=Math.max(1,Math.min(w,h)*.15*d.lensThickness/100),power=strength/100;
                for(let j=0,k=0;j<oh;j++)for(let i=0;i<ow;i++,k++){
                    const px=(left+i+.5)/sx,py=(top+j+.5)/sy,ax=px-x-w/2,ay=py-y-h/2;
                    const qx=Math.abs(ax)-(w/2-radius),qy=Math.abs(ay)-(h/2-radius);
                    const ox=Math.max(qx,0),oy=Math.max(qy,0),len=Math.hypot(ox,oy);
                    const distance=radius-len-Math.min(Math.max(qx,qy),0);
                    let nx=0,ny=0;
                    if(len>0){nx=ox/len*Math.sign(ax);ny=oy/len*Math.sign(ay);}
                    else if(qx>=qy)nx=Math.sign(ax);else ny=Math.sign(ay);
                    const edge=clamp(distance/bevel,0,1),taper=Math.min(1,edge*2);
                    const angle=Math.sin(Math.PI*edge)*.95*power;
                    const refracted=Math.asin(Math.sin(angle)/1.46);
                    const shift=Math.tan(angle-refracted)*bevel*2.4*d.lensThickness/100;
                    const mag=.085*power*taper*d.magnification/100;
                    u[k]=clamp((px-nx*shift-ax*mag)*sx-.5,0,sw-1);
                    v[k]=clamp((py-ny*shift-ay*mag)*sy-.5,0,sh-1);
                }
                this.lensMap={key,u,v};
            }
            if(!this.refractCanvas)this.refractCanvas=document.createElement('canvas');
            const dest=this.refractCanvas;
            if(dest.width!==ow||dest.height!==oh){dest.width=ow;dest.height=oh;}
            const rc=dest.getContext('2d'),src=sc.getImageData(0,0,sw,sh).data;
            if(!this.lensImage||this.lensImage.width!==ow||this.lensImage.height!==oh)this.lensImage=rc.createImageData(ow,oh);
            const image=this.lensImage,out=image.data,{u,v}=this.lensMap;
            // Bilinear sampling reduces visible steps at the glass edge.
            for(let k=0,p=0;k<u.length;k++,p+=4){
                const fx=u[k],fy=v[k],ix=Math.floor(fx),iy=Math.floor(fy),a=fx-ix,b=fy-iy;
                const i00=(iy*sw+ix)*4,i01=(iy*sw+Math.min(sw-1,ix+1))*4;
                const i10=(Math.min(sh-1,iy+1)*sw+ix)*4,i11=(Math.min(sh-1,iy+1)*sw+Math.min(sw-1,ix+1))*4;
                for(let j=0;j<3;j++){
                    const offset=j===1?0:Math.round((j-1)*d.chromatic/100*2*strength/100);
                    if(offset){out[p+j]=src[(iy*sw+clamp(ix+offset,0,sw-1))*4+j];}
                    else out[p+j]=(src[i00+j]*(1-a)+src[i01+j]*a)*(1-b)+(src[i10+j]*(1-a)+src[i11+j]*a)*b;
                }
                out[p+3]=255;
            }
            rc.putImageData(image,0,0);
            return {canvas:dest,x:left/sx,y:top/sy,w:ow/sx,h:oh/sy};
        }
        draw(t) {
            this.time=t;
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,d=this.design(),f=this.features(t);
            const kick=f[0]||0,bass=f[1]||0,mid=f[2]||0;
            const pulse=this.motion('pulse',.75*kick+.25*bass,t);
            const ripple=this.motion('ripple',.7*kick+.3*mid,t);
            const bgStart=performance.now();this.drawBackground(t,f);this.drawNewEffects(t,f);this.backgroundMs=performance.now()-bgStart;this.opticsMs=0;
            const layout=this.getLayout(),{cardW,cardH,artSize,ax,ay,cx,cy,unit}=layout;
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
                    const rr=unit*(.14+.48*(1-kick));
                    const wave=c.createRadialGradient(cx,cy,Math.max(0,rr-unit*.07),cx,cy,rr+unit*.075);
                    wave.addColorStop(0,'rgba(255,255,255,0)');wave.addColorStop(.52,'rgba(255,255,255,'+(ripple*.17*opacity)+')');wave.addColorStop(1,'rgba(255,255,255,0)');
                    c.fillStyle=wave;c.fillRect(x,y,cardW,cardH);
                }
                c.restore();
                if(d.glassMode==='refract'&&(d.edgeHighlight||d.fresnel)){
                    c.save();rounded(c,x,y,cardW,cardH,rad);
                    const g=c.createLinearGradient(x,y,x+cardW,y+cardH);
                    g.addColorStop(0,'rgba(255,255,255,'+(.55*d.edgeHighlight/100)+')');
                    g.addColorStop(.5,'rgba(255,255,255,'+(.07*d.fresnel/100)+')');
                    g.addColorStop(1,'rgba(255,255,255,'+(.45*d.fresnel/100)+')');
                    c.strokeStyle=g;c.lineWidth=Math.max(1,unit*.006);c.stroke();c.restore();
                }
                if(d.borderWidth>0&&d.borderOpacity>0){
                    rounded(c,x,y,cardW,cardH,rad);c.lineWidth=Math.max(.2,unit*.0015*d.borderWidth/100);
                    c.strokeStyle='rgba(255,255,255,'+(d.borderOpacity/100)+')';c.stroke();
                }
            }
            // The spectrum remains independently selectable around the square.
            const spectrumStrength=this.motion('spectrum',1,t);
            if(spectrumStrength>0){
                const space=unit*.008,base=artSize*.013*spectrumStrength,step=artSize/24;
                c.strokeStyle='rgba(245,242,255,.75)';c.lineWidth=unit*.0025;c.lineCap='round';c.beginPath();
                for(let i=0;i<24;i++){
                    const a=base+(f[4+i]||0)*spectrumStrength*unit*.032,pos=(i+.5)*step;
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
                c.save();c.globalAlpha=d.markOpacity/100;const size=unit*d.markSize/100,mx=W*d.markX/100,my=H*d.markY/100;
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