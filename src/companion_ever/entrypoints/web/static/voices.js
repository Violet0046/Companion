/* Shared character voice picker. Public samples never call the synthesis API. */
window.CompanionVoices=(()=>{
  const $=id=>document.getElementById(id);
  const playIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 9 6-9 6Z" fill="currentColor"/></svg>';
  const pauseIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 6h4v12H7Zm6 0h4v12h-4Z" fill="currentColor"/></svg>';
  function init({toast,identity}){
    const box=$('voice-picker'),list=$('voice-picker-list'),confirm=$('voice-picker-use'),hint=$('voice-picker-status');
    let active=null,audio=null,playing='',playback=0;
    const current=state=>active===state && state.actor===identity() && state.current();
    function paint(){
      if(!active)return;
      for(const row of list.children){
        const chosen=row.dataset.voice===active.selected,button=row.querySelector('.voice-preview');
        row.classList.toggle('is-selected',chosen);
        row.querySelector('.voice-option').setAttribute('aria-checked',String(chosen));
        const isPlaying=row.dataset.voice===playing;
        button.innerHTML=isPlaying?pauseIcon:playIcon;
        button.setAttribute('aria-label',(isPlaying?'停止试听':'试听')+row.dataset.name);
        button.classList.toggle('is-playing',isPlaying);
      }
      confirm.disabled=active.busy || !active.voices.some(v=>v.id===active.selected);
    }
    function stop(){
      playback++;playing='';
      if(audio){audio.pause();audio.removeAttribute('src');audio.load();audio.remove();audio=null;}
      paint();
    }
    function close(force=false){
      if(active?.busy && !force)return;
      const state=active;stop();active=null;box.classList.add('hidden');list.replaceChildren();
      if(!force && state?.focus?.isConnected && state.current())state.focus.focus({preventScroll:true});
    }
    function play(voice){
      if(playing===voice.id){stop();hint.textContent='点选音色试听，选好后点击使用';return;}
      stop();
      if(!voice.preview_url){hint.textContent='这款音色暂未提供试听，仍可选择使用';return;}
      const state=active,token=playback,player=document.createElement('audio');audio=player;
      player.id='voice-preview-audio';player.preload='none';player.hidden=true;player.src=voice.preview_url;
      box.appendChild(player);playing=voice.id;hint.textContent='正在加载试听…';paint();
      const valid=()=>current(state) && audio===player && playback===token;
      player.onplaying=()=>{if(valid())hint.textContent='正在试听 · '+voice.name;};
      player.onended=()=>{if(valid()){playing='';hint.textContent='试听结束，可再次播放';paint();}};
      const failed=()=>{if(valid()){playing='';hint.textContent='示例音频暂时无法播放，请稍后再试';paint();}};
      player.onerror=failed;
      player.play().catch(failed);
    }
    function open({voices,selected,onSelect,current:ownerCurrent=()=>true}){
      close(true);
      const focus=document.activeElement;focus?.blur?.();
      const state={voices,selected,onSelect,current:ownerCurrent,actor:identity(),focus,busy:false};active=state;
      hint.textContent='点选音色试听，选好后点击使用';confirm.textContent='使用';list.replaceChildren();
      for(const voice of voices){
        const row=document.createElement('div');row.className='voice-picker-row';row.dataset.voice=voice.id;row.dataset.name=voice.name;
        const option=document.createElement('button');option.type='button';option.className='voice-option';option.setAttribute('role','radio');
        const mark=document.createElement('span');mark.className='voice-choice-mark';mark.setAttribute('aria-hidden','true');mark.textContent='✓';
        const name=document.createElement('span');name.textContent=voice.name;option.append(mark,name);
        option.onclick=()=>{if(!current(state) || state.busy)return;state.selected=voice.id;paint();play(voice);};
        const preview=document.createElement('button');preview.type='button';preview.className='voice-preview';preview.disabled=!voice.preview_url;
        preview.onclick=()=>{if(current(state) && !state.busy)play(voice);};
        row.append(option,preview);list.appendChild(row);
      }
      box.classList.remove('hidden');paint();$('voice-picker-close').focus({preventScroll:true});
      const selectedRow=Array.from(list.children).find(row=>row.dataset.voice===selected);
      if(selectedRow)list.scrollTop=Math.max(0,selectedRow.offsetTop-list.offsetTop-80);
      confirm.onclick=async()=>{
        if(!current(state) || state.busy || confirm.disabled)return;
        state.busy=true;confirm.textContent='保存中…';paint();
        try{await state.onSelect(state.selected);if(current(state)){state.busy=false;close();}}
        catch(error){if(current(state)){state.busy=false;confirm.textContent='使用';paint();toast(error.message || '音色保存失败');}}
      };
    }
    $('voice-picker-close').onclick=()=>close();
    box.onclick=event=>{if(event.target===box)close();};
    document.addEventListener('keydown',event=>{
      if(!active)return;
      if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close();}
      if(event.key==='Tab'){
        const items=Array.from(box.querySelectorAll('button:not(:disabled)')),first=items[0],last=items.at(-1);
        if(event.shiftKey && document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first?.focus();}
      }
      if(['ArrowUp','ArrowDown'].includes(event.key) && event.target.matches('.voice-option')){
        event.preventDefault();const items=Array.from(list.querySelectorAll('.voice-option')),index=items.indexOf(event.target);
        const target=items[(index+(event.key==='ArrowDown'?1:items.length-1))%items.length];target?.focus();target?.click();
      }
    },true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
    window.addEventListener('pagehide',()=>close(true));
    return {open,close};
  }
  return {init};
})();
