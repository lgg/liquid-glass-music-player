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
    const coverZones=['coverTop','coverCenter','coverBottom'];
    const gap=h=>({kind:'gap',height:h});
    const rowsHeight=rows=>rows.reduce((sum,row)=>sum+row.height,0);
    function font(size,weight='400'){return weight+' '+Math.round(size)+'px Arial,sans-serif';}
    class MusicScene {
        constructor(canvas,width,height) {
            this.canvas=canvas;
            this.ctx=canvas.getContext('2d',{alpha:false});
            this.config={effects:{},intensity:0,title:'',artist:'',duration:1};
            this.cover=null;
            this.analysis=null;
            this.resize(width,height);
        }
        resize(width,height) {
            this.canvas.width=width; this.canvas.height=height;
            this.cachedLayout=null;
            this.makeBackground();
        }
        setConfig(config) { this.config=config; this.cachedLayout=null; }
        setAnalysis(analysis) { this.analysis=analysis; }
        async setCover(url) {
            if (!url) { this.cover=null; this.makeBackground(); return; }
            const image=new Image();
            image.src=url;
            await image.decode();
            this.cover=image;
            this.makeBackground();
        }
        makeBackground() {
            const w=this.canvas.width,h=this.canvas.height;
            if (!w || !h) return;
            this.bg=document.createElement('canvas');
            const scale=420/Math.max(w,h);
            this.bg.width=Math.max(1,Math.round(w*scale));this.bg.height=Math.max(1,Math.round(h*scale));
            const c=this.bg.getContext('2d'),bw=this.bg.width,bh=this.bg.height;
            c.fillStyle='#14131c';c.fillRect(0,0,bw,bh);
            if (this.cover) {
                c.filter='blur(19px) brightness(0.74) saturate(1.2)';
                coverDraw(c,this.cover,-60,-60,bw+120,bh+120);
                c.filter='none';
            } else {
                const g=c.createRadialGradient(bw*.25,bh*.25,0,bw*.4,bh*.5,Math.max(bw,bh));
                g.addColorStop(0,'#51425f');g.addColorStop(1,'#101018');c.fillStyle=g;c.fillRect(0,0,bw,bh);
            }
            // Sample the softened palette for light effects; keep artwork untouched.
            const rgb=c.getImageData(Math.floor(bw*.55),Math.floor(bh*.45),1,1).data;
            this.accent=[Math.max(100,rgb[0]),Math.max(90,rgb[1]),Math.max(100,rgb[2])];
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
            return clamp(Number(override??this.config.intensity)||0,0,100)/100;
        }
        getLayout() {
            if(this.cachedLayout)return this.cachedLayout;
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,u=Math.min(W,H);
            const config=this.config,l={...defaults,...config.layout},e=config.effects||{};
            const portrait=H>W*1.25,landscape=W>H*1.25;
            const cx=portrait?W*.465:W*.5,cy=portrait?H*.44:H*.5;
            const hasOriginalText=(l.titlePosition==='original'&&String(config.title||'').trim())||
                (l.artistPosition==='original'&&String(config.artist||'').trim());
            // Keep the upstream wide two-column composition unless track info is moved off that column.
            const side=landscape&&!!hasOriginalText;
            const cardW=side?W*.78:portrait?W*.78:landscape?H*.72:W*.65;
            const artSize=side?H*.46:cardW*.79;
            const pad=side?u*.06:u*.055,inner=u*.035;
            const textW=side?cardW-u*.095-artSize-u*.065-u*.075:cardW-pad*2;
            const titleSize=u*(side ? .052 : .036),artistSize=u*(side ? .028 : .024);
            const timestampSize=artistSize*l.timestampSize/100;
            const barH=Math.max(2,u*.004),timeH=l.showTimestamps?timestampSize*1.12+u*.009:0;
            const progressRow={kind:'progress',height:timeH+barH,barH,timeH,timestampSize};
            const amplitude=u*.055*l.waveformHeight/100*this.effectStrength('waveform');
            const lineWidth=Math.max(.2,u*.002*l.waveformThickness/100);
            const waveRow={kind:'wave',height:Math.max(u*.027,amplitude+lineWidth+u*.008),amplitude,lineWidth};
            const textRow=(kind,width)=>{
                const isTitle=kind==='title',value=String(config[kind]||'');
                if(!value.trim())return null;
                const size=isTitle?titleSize:artistSize;
                c.font=font(size,isTitle?'600':'400');
                const lines=wrapText(c,value,width,isTitle?2:1);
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
                    (l.waveformPosition==='aboveProgress'&&l.progressPosition===zone)))append(rows,[waveRow]);
                if(l.progressPosition===zone)append(rows,[progressRow]);
                overlayGroups[zone]=rows;
            }
            const directRows=[];
            if(l.progressPosition==='belowCover'){
                if(e.waveform&&l.waveformPosition==='aboveProgress')directRows.push(waveRow,gap(u*.008));
                directRows.push(progressRow);
            }
            const infoRows=textRows('original',textW);
            const progressOriginal=l.progressPosition==='original';
            const waveOutside=e.waveform&&!coverZones.includes(l.waveformPosition)&&
                !(l.waveformPosition==='aboveProgress'&&l.progressPosition!=='original');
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
                artX=cx-cardW/2+u*.095;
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
            return this.cachedLayout={cardW,cardH,artSize,ax:artX,ay:artY,cx,cy,placed,overlays,settings:l};
        }
        drawRow(row,t,f,overlay=false) {
            const c=this.ctx,u=Math.min(this.canvas.width,this.canvas.height),l={...defaults,...this.config.layout};
            const {x,y,width,height}=row;
            c.save();
            if(overlay){
                c.shadowColor='rgba(0,0,0,.8)';c.shadowBlur=u*.007;c.shadowOffsetY=u*.001;
            }
            if(row.kind==='title'||row.kind==='artist'){
                c.textAlign=row.align;c.textBaseline='top';
                const title=row.kind==='title',textX=row.align==='left'?x:x+width/2;
                c.fillStyle=title?'#f9f8fb':'rgba(239,235,246,.83)';
                c.font=font(row.size,title?'600':'400');
                row.lines.forEach((s,i)=>c.fillText(s,textX,y+i*row.size*1.12));
            }else if(row.kind==='wave'){
                const center=y+height/2;
                c.strokeStyle='rgba(244,239,254,'+(l.waveformOpacity/100)+')';
                c.lineWidth=row.lineWidth;c.lineCap='round';c.lineJoin='round';c.beginPath();
                for(let i=0;i<32;i++){
                    const vx=x+width*i/31,vy=center+((f[28+i]??.5)-.5)*row.amplitude;
                    if(i===0)c.moveTo(vx,vy);else c.lineTo(vx,vy);
                }
                c.stroke();
            }else if(row.kind==='progress'){
                const barY=y+row.timeH,duration=Number(this.config.duration)||1;
                const progress=clamp(t/duration,0,1);
                rounded(c,x,barY,width,row.barH,row.barH/2);c.fillStyle='rgba(255,255,255,.28)';c.fill();
                if(progress>0){
                    rounded(c,x,barY,width*progress,row.barH,row.barH/2);
                    c.fillStyle='#faf8ff';c.fill();
                }
                if(l.showTimestamps){
                    c.font=font(row.timestampSize);c.textBaseline='bottom';c.fillStyle='rgba(246,242,252,.9)';
                    c.textAlign='left';c.fillText(timestamp(t),x,barY-u*.009);
                    c.textAlign='right';c.fillText(timestamp(duration),x+width,barY-u*.009);
                }
            }
            c.restore();
        }
        drawCover(t,f,artX,artY,artW) {
            const c=this.ctx,u=Math.min(this.canvas.width,this.canvas.height);
            const kick=f[0]||0,bass=f[1]||0,mid=f[2]||0,high=f[3]||0;
            const motion=this.effectStrength('coverMotion');
            const refraction=this.effectStrength('coverRipple')*(.65*kick+.35*mid);
            const light=this.effectStrength('coverLight')*(.65*kick+.35*bass);
            const shimmer=this.effectStrength('shimmer')*(.28+.47*kick+.25*high);
            const [r,g,b]=this.accent;
            const drawImage=(ctx,x,y,size)=>{
                if(!this.cover){
                    ctx.fillStyle='#ffffff50';ctx.font=font(u*.11,'600');ctx.textAlign='center';ctx.textBaseline='middle';
                    ctx.fillText('♫',x+size/2,y+size/2);
                    return;
                }
                const zoom=1+motion*(.055+.045*(.5+.5*Math.sin(t*.43))+.015*kick);
                const dx=motion*size*.015*Math.sin(t*.31),dy=motion*size*.014*Math.cos(t*.27);
                coverDraw(ctx,this.cover,x+(size-size*zoom)/2+dx,y+(size-size*zoom)/2+dy,size*zoom,size*zoom,true);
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
                c.save();c.globalCompositeOperation='screen';
                const gx=artX+artW*(.69+.14*Math.sin(t*.47)),gy=artY+artW*.32;
                const g1=c.createRadialGradient(gx,gy,0,gx,gy,artW*.7);
                g1.addColorStop(0,'rgba('+r+','+g+','+b+','+(light*.33)+')');g1.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                c.fillStyle=g1;c.fillRect(artX,artY,artW,artW);c.restore();
            }
            if(shimmer>.001){
                c.save();c.globalCompositeOperation='screen';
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
        draw(t) {
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,unit=Math.min(W,H);
            const f=this.features(t),kick=f[0]||0,bass=f[1]||0,mid=f[2]||0;
            const pulse=this.effectStrength('pulse')*(.75*kick+.25*bass);
            const glow=this.effectStrength('glow')*(.55*kick+.35*bass+.1*mid);
            const ripple=this.effectStrength('ripple')*(.7*kick+.3*mid);
            const portrait=H>W*1.25;
            const cx=portrait?W*.465:W*.5, cy=portrait?H*.44:H*.5;
            const driftX=Math.sin(t*.14)*unit*.016,driftY=Math.cos(t*.11)*unit*.012;
            c.fillStyle='#0c0b10';c.fillRect(0,0,W,H);
            const zoom=1.09+glow*.028;
            c.drawImage(this.bg,(W-W*zoom)/2+driftX,(H-H*zoom)/2+driftY,W*zoom,H*zoom);
            const vignette=c.createRadialGradient(cx,cy,unit*.1,cx,cy,Math.max(W,H)*.72);
            vignette.addColorStop(0,'rgba(7,6,12,.05)');vignette.addColorStop(1,'rgba(3,3,7,.82)');
            c.fillStyle=vignette;c.fillRect(0,0,W,H);
            const [r,g,b]=this.accent;
            if (glow>0) {
                const aura=c.createRadialGradient(cx,cy,0,cx,cy,unit*.75);
                aura.addColorStop(0,'rgba('+r+','+g+','+b+','+(glow*.4)+')');
                aura.addColorStop(1,'rgba('+r+','+g+','+b+',0)');
                c.fillStyle=aura;c.fillRect(0,0,W,H);
            }
            const layout=this.getLayout();
            const {cardW,cardH,artSize,ax,ay}=layout;
            const x=cx-cardW/2,y=cy-cardH/2,rad=unit*.035;
            c.save();
            c.shadowColor='rgba(0,0,0,.4)';c.shadowBlur=unit*.04;c.shadowOffsetY=unit*.018;
            rounded(c,x,y,cardW,cardH,rad);c.fillStyle='rgba(25,23,32,.76)';c.fill();
            c.restore();
            c.save();rounded(c,x,y,cardW,cardH,rad);c.clip();
            // Soft refracted light inside the glass (independent of the artwork effects).
            const displacement=ripple*unit*.045;
            c.globalAlpha=.48;
            c.drawImage(this.bg,-W*.09+Math.sin(t*1.7)*displacement,-H*.09+Math.cos(t*1.3)*displacement,W*1.18,H*1.18);
            c.globalAlpha=1;
            const tint=c.createLinearGradient(x,y,x+cardW,y+cardH);
            tint.addColorStop(0,'rgba(255,255,255,.16)');tint.addColorStop(.45,'rgba(255,255,255,.045)');tint.addColorStop(1,'rgba(0,0,0,.24)');
            c.fillStyle=tint;c.fillRect(x,y,cardW,cardH);
            if (ripple>.001) {
                const rr=unit*(.14+.48*(1-kick));
                const wave=c.createRadialGradient(cx,cy,Math.max(0,rr-unit*.07),cx,cy,rr+unit*.075);
                wave.addColorStop(0,'rgba(255,255,255,0)');wave.addColorStop(.52,'rgba(255,255,255,'+(ripple*.17)+')');wave.addColorStop(1,'rgba(255,255,255,0)');
                c.fillStyle=wave;c.fillRect(x,y,cardW,cardH);
            }
            c.restore();
            rounded(c,x,y,cardW,cardH,rad);c.lineWidth=Math.max(1,unit*.0015);c.strokeStyle='rgba(255,255,255,.23)';c.stroke();
            // The spectrum remains independently selectable around the square.
            const spectrumStrength=this.effectStrength('spectrum');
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
            rounded(c,artX,artY,artW,artW,unit*.023);c.fillStyle='#15141b';c.fill();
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
        }
    }
    window.MusicScene=MusicScene;
})();