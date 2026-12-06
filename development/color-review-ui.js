(()=>{
 let data=null,selected=null,loading=false;
 const dlg=$('colorDialog'),player=new DirectTimelinePlayer($('colorVideo'),{url:(i,key)=>api.base+'/tidslinje/forhandsfilm/kalla/'+i+(key?'/'+key:''),onStatus:message=>$('colorPlaybackStatus').textContent=message,onPlaying:playing=>$('colorPlay').textContent=playing?'Pausa':'Spela vald del'});
 const lengths=s=>clock(s);
 window.updateColorButtons=()=>{ $('colorKeep').disabled=!selected||selected.kept||loading||autoEditBusy||busy;$('colorOmit').disabled=!selected||!selected.kept||loading||autoEditBusy||busy;$('colorPlay').disabled=!selected||loading;$('colorUndo').disabled=loading||autoEditBusy||busy||!api.state?.canUndo;};
 function paint(){if(!data)return;
  const m=data.metrics;
  $('colorMetrics').textContent='Hela materialet: '+lengths(m.raw)+' · Färdig film: '+lengths(m.current)+(data.targetSeconds?' · AI-mål: '+lengths(data.targetSeconds):'')+'\nAI bedömde: '+lengths(m.analyzed)+' · AI behöll: '+lengths(m.aiKept)+' · AI valde bort: '+lengths(m.aiOmitted)+'\nDu återställde: '+lengths(m.restored)+' · Du valde bort av AI:s urval: '+lengths(m.removed)+' · Ej bedömt i senaste körningen: '+lengths(m.unassessed);
  const pixels=Math.max(800,$('colorScroll').clientWidth)*Number($('colorZoom').value)/Math.max(1,m.raw);
  $('colorTrack').innerHTML=data.segments.map((s,i)=>'<button class="colorSegment '+s.color+'" data-segment="'+i+'" style="width:'+Math.max(8,(s.to-s.from)*pixels)+'px" title="'+esc(s.label+' · #'+s.id+' · '+lengths(s.to-s.from))+'" aria-label="'+esc(s.label+' klipp '+s.id+' från '+s.from+' till '+s.to+' sekunder')+'">'+esc('#'+s.id)+'</button>').join('');
  $('colorKeep').disabled=!selected||selected.kept||loading||autoEditBusy;
  $('colorOmit').disabled=!selected||!selected.kept||loading||autoEditBusy;
 }
 function markFinished(){if(!data)return;for(const node of $('videoLane').querySelectorAll('[data-id]')){const spans=data.segments.filter(s=>s.id===Number(node.dataset.id)&&s.kept);node.classList.remove('reviewKept','reviewManual');if(spans.some(s=>s.color==='manual'))node.classList.add('reviewManual');else if(spans.length&&spans.every(s=>s.color==='kept'))node.classList.add('reviewKept');}}
 async function refresh(){if(loading)return;loading=true;try{const next=await api.request('/tidslinje/farg');if(data&&data.revision!==next.revision){selected=null;player.disable();$('colorSelection').textContent='Tidslinjen har uppdaterats. Välj en del på nytt.';}data=next;if(dlg.open)paint();markFinished();}catch(e){$('colorStatus').textContent=e.message;}finally{loading=false;if(dlg.open)paint();window.updateColorButtons();}}
 $('openColor').onclick=async()=>{pausePlayback();selected=null;$('colorSelection').textContent='Välj en färgad del för att spela upp och granska den.';$('colorStatus').textContent='';dlg.showModal();await refresh();};
 function close(){player.disable();$('colorVideo').removeAttribute('src');$('colorVideo').load();selected=null;}
 $('closeColor').onclick=()=>dlg.close();dlg.addEventListener('close',close);
 $('colorZoom').oninput=paint;
 $('colorTrack').onclick=e=>{const b=e.target.closest('[data-segment]');if(!b||loading)return;selected=data.segments[Number(b.dataset.segment)];if(!selected)return;
  const s=selected;$('colorSelection').textContent=s.label+' · Klipp #'+s.id+'\n'+clock(s.sourceStart+s.from)+'–'+clock(s.sourceStart+s.to)+' i källfilmen\n'+(s.kept?'Ingår i färdig film.':'Ingår inte i färdig film.')+'\n\nBildobservationer: '+(s.observations||'Inget verifierat AI-underlag för denna del.')+'\nMotivering: '+(s.reason||'Ingen sparad AI-motivering.');
  player.enable();player.setState({duration:s.to-s.from,clips:[{...s,time:0,omit:false}]},0);paint();
 };
 $('colorPlay').onclick=()=>{if(!selected)return;if(player.wanted)player.pause();else player.play();};
 async function change(keep){if(!selected||loading||autoEditBusy)return;loading=true;player.pause();paint();try{
   const next=await api.request('/tidslinje/data',{method:'PUT',body:{revision:data.revision,id:selected.id,reviewRange:{from:selected.from,to:selected.to,keep}}});
   api.adopt(next);selected=null;render();$('colorSelection').textContent='Ändringen är sparad. Välj en del för att granska mer.';$('colorStatus').textContent='Sparat som ett steg. Ångra återställer ändringen.';
  }catch(e){$('colorStatus').textContent=e.message;}finally{loading=false;await refresh();}}
 $('colorKeep').onclick=()=>change(true);$('colorOmit').onclick=()=>change(false);
 $('colorUndo').onclick=async()=>{if(loading||autoEditBusy)return;player.pause();await run(()=>api.history('undo'));selected=null;await refresh();};
 setInterval(()=>{if(!document.hidden&&api.state&&(!data||data.revision!==api.state.revision))refresh();else if(data)markFinished();},1500);
})();
