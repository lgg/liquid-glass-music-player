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
            this.makeBackground();
        }
        setConfig(config) { this.config=config; }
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
        draw(t) {
            const c=this.ctx,W=this.canvas.width,H=this.canvas.height,unit=Math.min(W,H);
            const config=this.config,e=config.effects||{},strength=clamp(Number(config.intensity)||0,0,100)/100;
            const f=this.features(t),kick=f[0]||0,bass=f[1]||0,mid=f[2]||0,high=f[3]||0;
            const pulse=e.pulse?strength*(.75*kick+.25*bass):0;
            const glow=e.glow?strength*(.55*kick+.35*bass+.1*mid):0;
            const ripple=e.ripple?strength*(.7*kick+.3*mid):0;
            const portrait=H>W*1.25, landscape=W>H*1.25;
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
            let cardW,cardH,artSize,ax,ay,tx,ty,textW,progressY;
            const spectrumSpace=e.waveform?unit*.065:0;
            if (landscape) {
                cardW=W*.78;cardH=H*.65;artSize=H*.46;
                ax=cx-cardW/2+H*.095;ay=cy-artSize/2;
                tx=ax+artSize+H*.065;textW=cx+cardW/2-tx-H*.075;
                ty=cy-H*.145;progressY=cy+H*.17;
            } else {
                cardW=portrait?W*.78:W*.65;
                artSize=cardW*.79;cardH=artSize+unit*.34+spectrumSpace;
                ax=cx-artSize/2;ay=cy-cardH/2+unit*.055;
                tx=cx-cardW/2+unit*.055;textW=cardW-unit*.11;
                ty=ay+artSize+unit*.055;progressY=cy+cardH/2-unit*.045;
            }
            const x=cx-cardW/2,y=cy-cardH/2,rad=unit*.035;
            c.save();
            c.shadowColor='rgba(0,0,0,.4)';c.shadowBlur=unit*.04;c.shadowOffsetY=unit*.018;
            rounded(c,x,y,cardW,cardH,rad);c.fillStyle='rgba(25,23,32,.76)';c.fill();
            c.restore();
            c.save();rounded(c,x,y,cardW,cardH,rad);c.clip();
            // Soft refracted light inside the glass (the cover itself is never distorted).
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
            // Spectrum follows the artwork's square silhouette, not the text.
            if (e.spectrum) {
                const space=unit*.008,base=artSize*.013,step=artSize/24;
                c.strokeStyle='rgba(245,242,255,.75)';c.lineWidth=unit*.0025;c.lineCap='round';
                c.beginPath();
                for(let i=0;i<24;i++) {
                    const a=base+(f[4+i]||0)*strength*unit*.032;
                    const pos=(i+.5)*step;
                    c.moveTo(ax+pos,ay-space);c.lineTo(ax+pos,ay-space-a);
                    c.moveTo(ax+artSize+space,ay+pos);c.lineTo(ax+artSize+space+a,ay+pos);
                    c.moveTo(ax+pos,ay+artSize+space);c.lineTo(ax+pos,ay+artSize+space+a);
                    c.moveTo(ax-space,ay+pos);c.lineTo(ax-space-a,ay+pos);
                }
                c.stroke();
            }
            c.save();
            const scale=1+pulse*.045;
            const artW=artSize*scale,artX=ax+(artSize-artW)/2,artY=ay+(artSize-artW)/2;
            c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=unit*.02;c.shadowOffsetY=unit*.01;
            rounded(c,artX,artY,artW,artW,unit*.023);c.fillStyle='#15141b';c.fill();
            c.shadowColor='transparent';c.clip();
            if (this.cover) {
                coverDraw(c,this.cover,artX,artY,artW,artW,true);
            } else {
                c.fillStyle='#ffffff50';c.font='600 '+Math.round(unit*.11)+'px Arial,sans-serif';c.textAlign='center';c.textBaseline='middle';
                c.fillText('♫',artX+artW/2,artY+artW/2);
            }
            c.restore();
            const titleSize=unit*(landscape?.052:.036),artistSize=unit*(landscape?.028:.024);
            c.textAlign=landscape?'left':'center';c.textBaseline='top';
            const textX=landscape?tx:tx+textW/2;
            c.fillStyle='#f9f8fb';c.font='600 '+Math.round(titleSize)+'px Arial,sans-serif';
            const lines=wrapText(c,config.title,textW,2);
            lines.forEach((s,i)=>c.fillText(s,textX,ty+i*titleSize*1.12));
            const artistY=ty+lines.length*titleSize*1.12+unit*.009;
            c.fillStyle='rgba(239,235,246,.83)';c.font='400 '+Math.round(artistSize)+'px Arial,sans-serif';
            c.fillText(wrapText(c,config.artist,textW,1)[0],textX,artistY);
            if (e.waveform) {
                const center=Math.min(progressY-unit*.03,artistY+artistSize+unit*.025);
                c.strokeStyle='rgba(244,239,254,.78)';c.lineWidth=unit*.002;c.lineCap='round';c.lineJoin='round';c.beginPath();
                for(let i=0;i<32;i++) {
                    const vx=tx+textW*i/31,vy=center+((f[28+i]??.5)-.5)*unit*.055*strength;
                    if(i===0)c.moveTo(vx,vy);else c.lineTo(vx,vy);
                }
                c.stroke();
            }
            const duration=Number(config.duration)||1,barH=Math.max(2,unit*.004);
            const progress=clamp(t/duration,0,1);
            rounded(c,tx,progressY,textW,barH,barH/2);c.fillStyle='rgba(255,255,255,.23)';c.fill();
            if(progress>0){rounded(c,tx,progressY,textW*progress,barH,barH/2);c.fillStyle='#faf8ff';c.fill();}
            c.font='400 '+Math.round(unit*.014)+'px Arial,sans-serif';c.fillStyle='rgba(246,242,252,.85)';c.textBaseline='bottom';c.textAlign='left';
            c.fillText(timestamp(t),tx,progressY-unit*.009);c.textAlign='right';c.fillText(timestamp(duration),tx+textW,progressY-unit*.009);
        }
    }
    window.MusicScene=MusicScene;
})();