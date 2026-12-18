(() => {
    const input = document.getElementById('fileInput');
    const button = document.getElementById('chooseFile');
    const status = document.getElementById('uploadStatus');
    let busy = false, depth = 0;
    async function upload(file) {
        if (!file || busy) return;
        busy = true;
        button.disabled = true;
        document.querySelectorAll('input[name=mode]').forEach(x => x.disabled = true);
        status.textContent = 'Preparing ' + file.name + '…';
        const form = new FormData();
        form.append('file', file);
        form.append('mode', document.querySelector('input[name=mode]:checked').value);
        try {
            const response = await fetch('/upload', {method:'POST', body:form});
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Upload failed');
            location.assign(data.url);
        } catch (error) {
            status.textContent = error.message || 'Upload failed. Try another file.';
            busy = false;
            button.disabled = false;
            document.querySelectorAll('input[name=mode]').forEach(x => x.disabled = false);
            input.value = '';
        }
    }
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => upload(input.files[0]));
    const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');
    window.addEventListener('dragenter', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth++;
        if (!busy) document.body.classList.add('dropping');
    });
    window.addEventListener('dragover', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    });
    window.addEventListener('dragleave', e => {
        if (!hasFiles(e)) return;
        depth = Math.max(0, depth - 1);
        if (!depth) document.body.classList.remove('dropping');
    });
    window.addEventListener('drop', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth = 0;
        document.body.classList.remove('dropping');
        if (e.dataTransfer.files.length > 1) {
            if (!busy) status.textContent = 'Please drop one track at a time.';
            return;
        }
        upload(e.dataTransfer.files[0]);
    });
    window.addEventListener('blur', () => {
        depth = 0;
        document.body.classList.remove('dropping');
    });
})();
try{const items=JSON.parse(localStorage.getItem('liquid-glass-drafts')||'[]').filter(p=>/^[a-f0-9]{32}$/.test(p.id));if(items.length){document.getElementById('savedDrafts').hidden=false;for(const item of items){const a=document.createElement('a');a.href='/studio/'+item.id;a.textContent=item.title;const p=document.createElement('p');p.append(a);document.getElementById('draftLinks').append(p);}}}catch(_){}
