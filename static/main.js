(() => {
    const project = JSON.parse(document.getElementById('project').textContent);
    const audio = document.getElementById('audioPlayer');
    const button = document.getElementById('playToggle');
    const background = document.getElementById('background-blur');
    const glass = document.getElementById('player-ui-glass');
    const wrapper = document.getElementById('player-wrapper');
    const art = document.getElementById('albumArt');
    document.getElementById('songTitle').textContent = project.title;
    document.getElementById('artistName').textContent = project.artist;
    if (project.cover_url) {
        art.src = project.cover_url;
        art.hidden = false;
        document.getElementById('noArtwork').hidden = true;
        background.style.backgroundImage = 'url("' + project.cover_url + '")';
        document.getElementById('player-ui-distorted-bg').style.backgroundImage = background.style.backgroundImage;
        background.classList.add('active');
    }
    function format(s) {
        const sec = Math.max(0, Math.floor(s || 0));
        return String(Math.floor(sec/60)).padStart(2,'0') + ':' + String(sec%60).padStart(2,'0');
    }
    function update() {
        const duration = Number.isFinite(audio.duration) ? audio.duration : project.duration;
        document.getElementById('current-time').textContent = format(audio.currentTime);
        document.getElementById('duration').textContent = format(duration);
        document.getElementById('progress-bar-fill').style.width = (duration ? Math.min(100,audio.currentTime/duration*100):0) + '%';
        button.classList.toggle('playing', !audio.paused);
        button.setAttribute('aria-label', (audio.paused?'Play':'Pause') + ' track');
    }
    async function play() {
        try { await audio.play(); } catch (_) { update(); }
    }
    function toggle() { audio.paused ? play() : audio.pause(); }
    // Touch: first tap reveals this hit target, second tap activates it.
    // Mouse and keyboard keep single-activation semantics.
    const targets=[document.querySelector('.player-back'),button].filter(Boolean);
    let touchTarget=null,touchTimer;
    const hideTouch=()=>{clearTimeout(touchTimer);targets.forEach(el=>el.classList.remove('revealed'));touchTarget=null;};
    for(const target of targets){
        let touch=false;
        target.addEventListener('pointerdown',e=>{touch=e.pointerType==='touch';});
        target.addEventListener('click',e=>{
            if((e.pointerType==='touch'||touch)&&touchTarget!==target){
                e.preventDefault();e.stopImmediatePropagation();hideTouch();
                touchTarget=target;target.classList.add('revealed');
                touchTimer=setTimeout(hideTouch,3500);
            }else if(touchTarget===target){hideTouch();}
            touch=false;
        },true);
    }
    document.addEventListener('pointerdown',e=>{if(!targets.some(t=>t.contains(e.target)))hideTouch();});
    button.addEventListener('click', toggle);
    for (const event of ['timeupdate','loadedmetadata','play','pause','ended']) audio.addEventListener(event, update);
    document.addEventListener('keydown', e => {
        if (['INPUT','TEXTAREA','BUTTON','A'].includes(e.target.tagName)) return;
        if (e.code === 'Space') toggle();
        else if (e.key.toLowerCase() === 'r') { audio.currentTime=0; play(); }
        else if (e.key.toLowerCase() === 'f') {
            if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});
            else document.documentElement.requestFullscreen?.().catch(()=>{});
        } else if (e.key.toLowerCase() === 'v') {
            const enabled = glass.classList.toggle('minimal-mode');
            wrapper.classList.toggle('minimal-active', enabled);
            document.querySelector('.container').classList.toggle('minimal-active', enabled);
        } else if (e.key.toLowerCase() === 'h') document.body.classList.toggle('hide-player-ui');
        else return;
        e.preventDefault();
    });
    document.addEventListener('fullscreenchange', () => document.body.classList.toggle('full-player', !!document.fullscreenElement));
    update();
    play();
})();