/* Incoming attachments: local drafts, durable upload IDs, viewer and PCM recording. */
window.CompanionMedia=(()=>{
  const $=id=>document.getElementById(id), uuid=()=>crypto.randomUUID();
  const voiceIcon='<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="37"/><path class="composer-symbol" d="m31 35-7 7 7 7a10 10 0 0 0 0-14Z"/><path class="voice-waves" d="M38 31a16 16 0 0 1 0 22M45 22a28 28 0 0 1 0 40"/></svg>';
  const keyboardIcon='<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="37"/><path class="composer-symbol" d="M20 26h8v8h-8ZM32 26h8v8h-8ZM44 26h8v8h-8ZM56 26h8v8h-8ZM20 38h8v8h-8ZM32 38h8v8h-8ZM44 38h8v8h-8ZM56 38h8v8h-8ZM30 55h24v8H30Z"/></svg>';
  let opening;
  function db(){return opening ||= new Promise((resolve,reject)=>{
    const request=indexedDB.open('companion-media',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files',{keyPath:'key'});
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });}
  async function store(action,value){
    // ArrayBuffer also works in WebKit versions that cannot persist Blob objects.
    if(action==='put' && value.blob){const {blob,...rest}=value;value={...rest,bytes:await blob.arrayBuffer(),mime:blob.type};}
    const database=await db();
    return new Promise((resolve,reject)=>{
      const transaction=database.transaction('files',action==='get'?'readonly':'readwrite');
      const request=transaction.objectStore('files')[action](value);
      transaction.oncomplete=()=>{
        const result=request.result;
        resolve(action==='get' && result?.bytes ? {...result,blob:new Blob([result.bytes],{type:result.mime})} : result);
      };
      transaction.onabort=transaction.onerror=()=>reject(transaction.error || request.error || new Error('本地附件保存失败'));
    });
  }
  function init({api,toast,send,identity,onCapabilities=()=>{},onVoiceReady=()=>{},onVoiceState=()=>{}}){
    let scope='',owner='',drafts=[],voice=false,settings=null,recording=null,loading=0;
    const urls=new Map();
    const draftKey=()=>`companion-media-draft:${owner}:${scope}`;
    function persist(){if(owner && scope)localStorage.setItem(draftKey(),JSON.stringify(drafts));}
    async function source(asset){
      const actor=identity();
      if(asset.url && /^\/api\/media\/[a-f0-9]{32}\/file(?:\?thumbnail=1)?$/.test(asset.url))return asset.url;
      if(!asset.key || !asset.key.startsWith(owner+':'))return '';
      if(urls.has(asset.key))return urls.get(asset.key);
      const item=await store('get',asset.key);
      if(!item?.blob || actor!==identity())return '';
      const url=URL.createObjectURL(item.blob);urls.set(asset.key,url);return url;
    }
    const speechStates=new Map(),watchers=new WeakMap(),transcripts=new Set();
    let playingAudio=null;
    const speechKey=id=>owner+':'+scope+':'+id;
    const waveIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.3" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path class="wave-one" d="M9 9a5 5 0 0 1 0 6"/><path class="wave-two" d="M13 6a9 9 0 0 1 0 12"/><path class="wave-three" d="M17 3a13 13 0 0 1 0 18"/></g></svg>';
    function pauseAudio(){if(playingAudio){playingAudio.pause();playingAudio=null;}}
    document.addEventListener('play',event=>{
      if(event.target.tagName!=='AUDIO')return;
      for(const audio of document.querySelectorAll('audio'))if(audio!==event.target && !audio.paused)audio.pause();
      playingAudio=event.target;
    },true);
    function renderAttachments(parent,assets,message=null){
      const grid=document.createElement('div');grid.className='message-attachments';parent.appendChild(grid);
      for(const asset of assets || []){
        if(asset.kind==='image'){
          const button=document.createElement('button');button.type='button';button.className='message-image';button.setAttribute('aria-label','查看图片');
          const img=document.createElement('img');img.alt='图片';img.loading='lazy';img.width=asset.width || 160;img.height=asset.height || 160;
          button.appendChild(img);grid.appendChild(button);
          source({...asset,url:asset.thumbnail_url || asset.url}).then(url=>{if(img.isConnected)img.src=url;}).catch(()=>{});
          button.onclick=async event=>{event.stopPropagation();const actor=identity(),savedScope=scope;try{const url=await source(asset);if(url && actor===identity() && savedScope===scope)openImage(url);}catch(_){if(actor===identity())toast('图片暂时无法加载');}};
        }else if(asset.kind==='audio'){
          const wrap=document.createElement('div');wrap.className='message-audio';
          const button=document.createElement('button');button.type='button';button.className='voice-bubble';button.innerHTML=waveIcon;
          const duration=document.createElement('span');duration.className='voice-duration';button.appendChild(duration);
          const audio=document.createElement('audio');audio.hidden=true;audio.preload='none';
          const updateDuration=seconds=>{
            seconds=Number.isFinite(seconds) && seconds>0 ? Math.ceil(seconds) : 0;
            duration.textContent=seconds ? seconds+'″' : '语音';
            button.style.setProperty('--voice-width',(110+Math.min(seconds*3,140))+'px');
            button.setAttribute('aria-label','播放语音'+(seconds?'，'+seconds+'秒':''));
          };
          updateDuration(asset.duration);
          if(asset.url && /^\/api\/media\/[a-f0-9]{32}\/file$/.test(asset.url))audio.src=asset.url;
          else{button.disabled=true;source(asset).then(url=>{if(audio.isConnected && url){audio.src=url;button.disabled=false;}}).catch(()=>{});}
          audio.onloadedmetadata=()=>updateDuration(audio.duration);
          audio.onplay=()=>{button.classList.add('is-playing');button.setAttribute('aria-pressed','true');};
          const ended=()=>{button.classList.remove('is-playing');button.setAttribute('aria-pressed','false');if(playingAudio===audio)playingAudio=null;};
          audio.onpause=ended;audio.onended=ended;
          button.onclick=event=>{
            event.stopPropagation();
            const bubble=parent.closest('.msg');
            if(Number(bubble?.dataset.voicePressUntil || 0)>Date.now())return;
            if(!audio.paused){audio.pause();return;}
            const actor=identity(),savedScope=scope;
            audio.play().catch(()=>{if(actor===identity() && savedScope===scope && button.isConnected)toast('语音暂时无法播放，请稍后重试');});
          };
          const text=asset.generated ? (message?.display_content ?? message?.content ?? '') : asset.description || '';
          const transcript=document.createElement('div');transcript.className='voice-transcript';transcript.textContent=text;transcript.hidden=true;
          if(message?.id && transcripts.has(speechKey(message.id)))transcript.hidden=false;
          wrap.append(button,audio,transcript);grid.appendChild(wrap);
        }
      }
      if(parent.classList.contains('msg') && assets?.length && assets.every(a=>a.kind==='audio') &&
         (assets.some(a=>a.generated) || !parent.querySelector('.body')?.textContent.trim()))parent.classList.add('voice-only');
    }
    function transcriptText(parent){return Array.from(parent.querySelectorAll('.voice-transcript')).map(el=>el.textContent).filter(Boolean).join('\n');}
    function canTranscribe(parent){return !!transcriptText(parent);}
    function transcriptShown(parent){return Array.from(parent.querySelectorAll('.voice-transcript')).some(el=>!el.hidden && el.textContent);}
    function toggleTranscript(parent,message){
      const show=!transcriptShown(parent);
      for(const el of parent.querySelectorAll('.voice-transcript'))if(el.textContent)el.hidden=!show;
      const key=speechKey(message.id);if(show)transcripts.add(key);else transcripts.delete(key);
    }
    function speechState(message){return speechStates.get(speechKey(message.id)) || message.voice;}
    function voiceAction(message,parent){
      if(message.role!=='assistant' || !Number.isSafeInteger(message.id) || message.pending || message.localOnly ||
         parent.querySelector('.voice-bubble') || (!settings?.tts_enabled && !speechState(message)))return null;
      const state=speechState(message),watch=watchers.get(parent),pending=watch?.busy || (!watch?.paused && ['queued','running'].includes(state?.status));
      return {label:pending?'语音生成中…':watch?.paused?'查看语音进度':state?.status==='failed'?'重试语音':'听语音',disabled:pending || (state?.status==='failed' && !state.can_retry)};
    }
    function renderVoice(parent,message){
      if(message.role!=='assistant' || !Number.isSafeInteger(message.id) || message.pending || message.localOnly)return;
      const key=speechKey(message.id);
      if(message.voice)speechStates.set(key,message.voice);
      const state=speechState(message);
      if(state?.status==='ready' && state.asset){
        if(!parent.querySelector('.voice-bubble'))renderAttachments(parent,[state.asset],message);
        parent.classList.add('voice-only');
      }
      if(state && ['queued','running'].includes(state.status))queueMicrotask(()=>{if(parent.isConnected)watchVoice(parent,message,state,false);});
    }
    async function watchVoice(parent,message,initial,manual){
      if(watchers.get(parent)?.busy)return;
      const watch={busy:true};watchers.set(parent,watch);
      const actor=identity(),savedScope=scope,key=speechKey(message.id);
      const current=()=>actor===identity() && savedScope===scope && parent.isConnected;
      const status=document.createElement('span');status.className='voice-status';status.setAttribute('role','status');status.textContent='语音生成中…';parent.appendChild(status);
      function update(state){
        if(!current())return;
        if(state){speechStates.set(key,state);message.voice=state;onVoiceState(message.id,state);}
        if(state?.status==='ready' && state.asset){
          status.remove();
          if(!parent.querySelector('.voice-bubble'))renderAttachments(parent,[state.asset],message);
          parent.classList.add('voice-only');onVoiceReady(message.id,state.asset);
        }else if(state?.status==='failed'){
          status.remove();if(manual)toast(state.error || '语音未生成，文字回复已保留',4500);
        }
      }
      try{
        let state=initial;
        if(!state){
          state=await api('/api/media/replies/'+message.id+'/voice');if(!current())return;
          if(!state || state.status==='failed'){
            if(state?.status==='failed' && !state.can_retry)throw new Error('这条回复已达到语音合成尝试上限');
            state=await api('/api/media/replies/'+message.id+'/voice',{method:'POST'});
          }
        }
        if(!current())return;update(state);
        for(let i=0;state && ['queued','running'].includes(state.status) && i<45;i++){
          await new Promise(resolve=>setTimeout(resolve,1500));if(!current())return;
          state=await api('/api/media/replies/'+message.id+'/voice');if(!current())return;update(state);
        }
      }catch(error){if(current() && manual)toast(error.message || '语音暂不可用',4500);}
      finally{status.remove();watch.busy=false;watch.paused=['queued','running'].includes(speechStates.get(key)?.status);}
    }
    function requestVoice(parent,message){return watchVoice(parent,message,null,true);}
    function render(){
      $('composer-media').replaceChildren();$('composer-media').classList.toggle('hidden',!drafts.length);
      for(const item of drafts){
        const tile=document.createElement('div');tile.className='draft-media';renderAttachments(tile,[item]);
        const remove=document.createElement('button');remove.type='button';remove.className='draft-remove';remove.textContent='×';remove.setAttribute('aria-label','移除附件');
        remove.onclick=()=>{drafts=drafts.filter(d=>d.key!==item.key);persist();render();store('delete',item.key).catch(()=>{});};
        tile.appendChild(remove);$('composer-media').appendChild(tile);
      }
    }
    async function setScope(newOwner,newScope){
      if(recording)finishRecord(true);
      pauseAudio();
      owner=newOwner || '';scope=newScope || '';drafts=[];voice=false;
      $('input').classList.remove('hidden');$('btn-record').classList.add('hidden');$('btn-input-mode').innerHTML=voiceIcon;
      $('btn-input-mode').setAttribute('aria-label','切换语音输入');
      try{drafts=JSON.parse(localStorage.getItem(draftKey()) || '[]');if(!Array.isArray(drafts))drafts=[];}catch(_){drafts=[];}
      render();const actor=identity();
      try{const result=await api('/api/media/config');if(actor===identity()){settings=result;onCapabilities();}}catch(_){if(actor===identity())settings=null;}
    }
    async function addImages(files){
      const actor=identity(),savedScope=scope,savedOwner=owner;
      loading++;
      try{
        for(const file of files){
          if(drafts.filter(d=>d.kind==='image').length>=4){toast('一次最多选择4张图片');break;}
          if(file.size>12*1024*1024)throw new Error('单张图片须小于12MB');
          // Safari can decode camera HEIC; send a portable, metadata-free JPEG.
          const url=URL.createObjectURL(file),image=new Image();
          let blob,width,height;
          try{
            image.src=url;await image.decode();const ratio=Math.min(1,2560/Math.max(image.width,image.height));
            width=Math.max(1,Math.round(image.width*ratio));height=Math.max(1,Math.round(image.height*ratio));
            const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
            const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0,width,height);
            blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));if(!blob)throw new Error('图片转换失败');
          }finally{URL.revokeObjectURL(url);}
          if(actor!==identity() || savedScope!==scope || savedOwner!==owner)return;
          const item={key:owner+':'+uuid(),kind:'image',width,height};
          await store('put',{key:item.key,blob,created_at:Date.now()});
          if(actor!==identity() || savedScope!==scope){await store('delete',item.key);return;}
          drafts.push(item);persist();render();
        }
      }catch(error){toast(error?.message || '无法选择图片');}
      finally{loading--;}
    }
    async function prepareEntry(entry,params){
      if(!entry.media_drafts?.length)return entry;
      const actor=identity(),check=()=>{if(actor!==identity())throw new Error('登录身份已变更');};
      const attachments=[];
      for(const draft of entry.media_drafts){
        check();if(!draft.key?.startsWith(owner+':'))throw Object.assign(new Error('附件不属于当前账号'),{status:403});
        let file=await store('get',draft.key);check();
        if(!file?.blob)throw Object.assign(new Error('本地附件已丢失，请重新选择'),{status:409});
        let asset=file.asset;
        const upload=async()=>{
          const query=new URLSearchParams({...params,kind:draft.kind});
          const result=await api('/api/media?'+query,{method:'POST',body:file.blob,headers:{'Content-Type':'application/octet-stream','X-Upload-Id':draft.key}});check();
          file={...file,asset:result};await store('put',file);return result;
        };
        if(!asset)asset=await upload();
        try{asset=await api(`/api/media/${asset.id}`);}catch(error){
          // Unsent server uploads expire; keep the local original until receipt.
          if(error.status!==404)throw error;check();asset=await upload();
        }
        check();
        if(asset.status!=='ready'){
          // The server owns the lease: this also recovers expired processing after a restart.
          asset=await api(`/api/media/${asset.id}/prepare`,{method:'POST',timeout:75000});
          for(let i=0;i<65 && asset.status==='processing';i++){
            await new Promise(resolve=>setTimeout(resolve,1500));check();asset=await api(`/api/media/${asset.id}`);
          }
          if(asset.status!=='ready')throw Object.assign(new Error(asset.error || '附件正在处理，请稍后重试'),{status:409});
        }
        check();attachments.push(asset);
      }
      return {...entry,attachment_ids:attachments.map(a=>a.id),attachments};
    }
    function take(){if(loading)throw new Error('图片正在准备，请稍等');const result=drafts;drafts=[];persist();render();return result;}
    function release(entry){for(const draft of entry.media_drafts || [])store('delete',draft.key).catch(()=>{});}
    function clear(){
      finishRecord(true);pauseAudio();closeImage(false);speechStates.clear();transcripts.clear();drafts=[];owner='';scope='';settings=null;render();
      for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();
      for(const key of Object.keys(localStorage))if(key.startsWith('companion-media-draft:'))localStorage.removeItem(key);
      return store('clear').catch(()=>{});
    }
    $('btn-media-menu').onclick=()=>{
      // Keep this inside the tap: iOS owns the library/camera/files source menu.
      $('input').blur();$('media-gallery-input').click();
    };
    $('media-gallery-input').onchange=event=>{const files=Array.from(event.target.files || []);event.target.value='';addImages(files);};
    $('btn-input-mode').onclick=async()=>{
      if(!voice && !settings?.audio_enabled){toast('语音识别尚未配置或已关闭，图片和文字可正常发送');return;}
      voice=!voice;$('input').classList.toggle('hidden',voice);$('btn-record').classList.toggle('hidden',!voice);
      $('btn-input-mode').innerHTML=voice?keyboardIcon:voiceIcon;$('btn-input-mode').setAttribute('aria-label',voice?'切换文字输入':'切换语音输入');
      if(voice)$('input').blur();else $('input').focus({preventScroll:true});
    };
    async function startRecord(event){
      if(recording || !voice)return;
      event.preventDefault();$('btn-record').setPointerCapture(event.pointerId);
      const rec={active:true,cancel:false,y:event.clientY,chunks:[],actor:identity(),scope,stream:null,context:null,started:0};recording=rec;
      try{
        const Audio=window.AudioContext || window.webkitAudioContext;
        if(!navigator.mediaDevices?.getUserMedia || !Audio)throw new Error('当前浏览器无法录音，请使用 HTTPS 打开');
        rec.context=new Audio();const resumed=rec.context.resume();
        rec.stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
        if(!rec.active){rec.stream.getTracks().forEach(t=>t.stop());return;}
        await resumed;await rec.context.audioWorklet.addModule('/recorder-worklet.js');
        if(!rec.active)return;
        rec.source=rec.context.createMediaStreamSource(rec.stream);rec.node=new AudioWorkletNode(rec.context,'companion-recorder');
        rec.node.port.onmessage=e=>{if(rec.active)rec.chunks.push(e.data);};
        rec.source.connect(rec.node);rec.node.connect(rec.context.destination);rec.started=performance.now();
        $('record-overlay').classList.remove('hidden','cancel');$('record-clock').textContent='0″';
        $('record-instruction').textContent='松开 发送，上滑 取消';
        rec.timer=setInterval(()=>{
          const seconds=Math.floor((performance.now()-rec.started)/1000);$('record-clock').textContent=seconds+'″';
          if(seconds>=60)finishRecord(rec.cancel);
        },100);
      }catch(error){if(rec.active)toast(error.name==='NotAllowedError'?'请允许麦克风权限':error.message);finishRecord(true);}
      finally{if(!rec.active){rec.stream?.getTracks().forEach(t=>t.stop());rec.context?.close().catch(()=>{});}}
    }
    async function finishRecord(cancel=false){
      const rec=recording;if(!rec)return;recording=null;rec.active=false;clearInterval(rec.timer);
      $('record-overlay').classList.add('hidden');rec.stream?.getTracks().forEach(t=>t.stop());
      rec.source?.disconnect();rec.node?.disconnect();rec.context?.close().catch(()=>{});
      if(cancel || rec.cancel || !rec.started || rec.actor!==identity() || rec.scope!==scope)return;
      const rate=rec.context.sampleRate,count=rec.chunks.reduce((n,c)=>n+c.length,0),length=Math.min(60*16000,Math.floor(count*16000/rate));
      if(length<6400){toast('说话时间太短');return;}
      const samples=new Float32Array(count);let offset=0;for(const chunk of rec.chunks){samples.set(chunk,offset);offset+=chunk.length;}
      const bytes=new ArrayBuffer(44+length*2),view=new DataView(bytes);
      const chars=(o,s)=>{for(let i=0;i<s.length;i++)view.setUint8(o+i,s.charCodeAt(i));};
      chars(0,'RIFF');view.setUint32(4,36+length*2,true);chars(8,'WAVE');chars(12,'fmt ');view.setUint32(16,16,true);
      view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);chars(36,'data');view.setUint32(40,length*2,true);
      for(let i=0;i<length;i++){
        const a=Math.floor(i*rate/16000),b=Math.min(count,Math.max(a+1,Math.floor((i+1)*rate/16000)));let total=0;
        for(let j=a;j<b;j++)total+=samples[j];const value=Math.max(-1,Math.min(1,total/(b-a)));view.setInt16(44+i*2,value<0?value*32768:value*32767,true);
      }
      const item={key:owner+':'+uuid(),kind:'audio',duration:length/16000};
      try{
        await store('put',{key:item.key,blob:new Blob([bytes],{type:'audio/wav'}),created_at:Date.now()});
        if(rec.actor!==identity() || rec.scope!==scope){await store('delete',item.key);return;}
        drafts=drafts.filter(d=>d.kind!=='audio');drafts.push(item);persist();render();send();
      }catch(_){toast('录音暂存失败，请重试');}
    }
    $('btn-record').onpointerdown=startRecord;
    $('btn-record').onpointermove=event=>{if(recording){recording.cancel=event.clientY<recording.y-65;$('record-instruction').textContent=recording.cancel?'松开 取消':'松开 发送，上滑 取消';$('record-overlay').classList.toggle('cancel',recording.cancel);}};
    $('btn-record').onpointerup=()=>finishRecord();$('btn-record').onpointercancel=()=>finishRecord(true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden){finishRecord(true);pauseAudio();}});
    window.addEventListener('pagehide',()=>{finishRecord(true);pauseAudio();});
    $('btn-input-mode').innerHTML=voiceIcon;
    return {setScope,take,prepareEntry,release,renderAttachments,renderVoice,voiceAction,requestVoice,speechState,canTranscribe,transcriptShown,toggleTranscript,transcriptText,clear,get drafts(){return drafts;}};
  }
  let zoom=1,x=0,y=0,timer=null,lastTap=null,gesture=null,focusBefore=null;
  const pointers=new Map();
  function paint(){const image=$('image-viewer-img');image.style.transform=`translate(${x}px,${y}px) scale(${zoom})`;}
  function closeImage(restoreFocus=true){const visible=!$('image-viewer').classList.contains('hidden');clearTimeout(timer);$('image-viewer').classList.add('hidden');$('image-viewer-img').removeAttribute('src');pointers.clear();lastTap=null;gesture=null;if(visible && restoreFocus)focusBefore?.focus?.({preventScroll:true});}
  function openImage(url){focusBefore=document.activeElement;focusBefore?.blur?.();zoom=1;x=0;y=0;paint();$('image-viewer-img').src=url;$('image-viewer').classList.remove('hidden');$('image-viewer-close').focus({preventScroll:true});}
  // Pointer Events keep double-tap and pinch independent from the page's viewport.
  function viewer(){
    const box=$('image-viewer');$('image-viewer-close').onclick=event=>{event.stopPropagation();closeImage();};
    box.onpointerdown=event=>{
      if(event.target.closest('button'))return;event.preventDefault();clearTimeout(timer);box.setPointerCapture(event.pointerId);pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
      const points=Array.from(pointers.values());gesture={x,y,zoom,start:points[0],moved:false,multi:points.length>1};
      if(points.length>1){gesture.distance=Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y);gesture.mid={x:(points[0].x+points[1].x)/2,y:(points[0].y+points[1].y)/2};lastTap=null;}
    };
    box.onpointermove=event=>{
      if(!pointers.has(event.pointerId) || !gesture)return;event.preventDefault();pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});const points=Array.from(pointers.values());
      if(points.length>1 && gesture.distance){
        zoom=Math.min(5,Math.max(1,gesture.zoom*Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y)/Math.max(1,gesture.distance)));
        const mid={x:(points[0].x+points[1].x)/2,y:(points[0].y+points[1].y)/2};
        x=mid.x-innerWidth/2-(gesture.mid.x-innerWidth/2-gesture.x)*zoom/gesture.zoom;y=mid.y-innerHeight/2-(gesture.mid.y-innerHeight/2-gesture.y)*zoom/gesture.zoom;gesture.moved=true;
      }else if(!gesture.multi){const dx=event.clientX-gesture.start.x,dy=event.clientY-gesture.start.y;if(Math.hypot(dx,dy)>8)gesture.moved=true;if(zoom>1){x=gesture.x+dx;y=gesture.y+dy;}}
      if(zoom===1){x=0;y=0;}paint();
    };
    box.onpointerup=event=>{
      if(!pointers.has(event.pointerId))return;pointers.delete(event.pointerId);if(!gesture || gesture.multi || gesture.moved)return;
      const now=performance.now();
      if(lastTap && now-lastTap.time<300 && Math.hypot(event.clientX-lastTap.x,event.clientY-lastTap.y)<40){
        clearTimeout(timer);if(zoom>1){zoom=1;x=0;y=0;}else{zoom=2.5;x=(innerWidth/2-event.clientX)*(zoom-1);y=(innerHeight/2-event.clientY)*(zoom-1);}lastTap=null;paint();
      }else{lastTap={time:now,x:event.clientX,y:event.clientY};timer=setTimeout(closeImage,300);}
    };
    box.onpointercancel=event=>{pointers.delete(event.pointerId);gesture=null;lastTap=null;clearTimeout(timer);};
    document.addEventListener('keydown',event=>{if(event.key==='Escape' && !box.classList.contains('hidden'))closeImage();});
  }
  viewer();return {init};
})();
