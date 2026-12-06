(()=>{
 let data=null,selected=null,loading=false,raw=false,finishedView=null,rawView=null;
 const snapshot=()=>({head,scale,left:$('scroll').scrollLeft/scale});
 window.colorSavedView=()=>raw?finishedView:null;
 window.colorDisplayState=()=>raw&&data?{...api.state,revision:'raw-'+data.revision,duration:data.metrics.raw,clips:data.segments.map(s=>({...s,omit:false}))}:null;
 window.updateColorButtons=()=>{
  const blocked=busy||loading||autoEditBusy;
  $('openColor').disabled=blocked||!api.state;$('closeColor').disabled=blocked||!api.state;
  $('openColor').setAttribute('aria-pressed',String(raw));$('closeColor').setAttribute('aria-pressed',String(!raw));
  $('colorKeep').disabled=blocked||!selected||selected.kept;$('colorOmit').disabled=blocked||!selected||!selected.kept;
  if(raw){for(const id of ['split','remove','applyInspector','send','applyProposal','previewStart','restartPreview'])if($(id))$(id).disabled=true;}
 };
 window.paintColorTimeline=()=>{
  if(!data)return;const m=data.metrics;
  $('colorMetrics').textContent='Hela materialet: '+clock(m.raw)+' · Färdig film: '+clock(m.current)+'\nAI bedömde: '+clock(m.analyzed)+' · Behöll: '+clock(m.aiKept)+' · Valde bort: '+clock(m.aiOmitted)+'\nDu återställde: '+clock(m.restored)+' · Du valde bort: '+clock(m.removed)+' · Ej AI-bedömt: '+clock(m.unassessed);
  $('colorReviewActions').hidden=!raw;
  if(raw){
   $('videoLane').innerHTML=data.segments.map((s,i)=>'<div class="clip '+s.color+(s===selected?' reviewSelected':'')+'" role="button" tabindex="0" data-segment="'+i+'" aria-label="'+esc(s.label+' klipp '+s.id)+'" title="'+esc(s.label)+'" style="left:'+s.time*scale+'px;width:'+Math.max(1,(s.to-s.from)*scale)+'px"><span class="clip-label">#'+s.id+' '+esc(s.label)+'</span><span class="duration">'+clock(s.to-s.from)+'</span></div>').join('');
   $('inspect').innerHTML='<p>Välj en färgad del på tidslinjen. Behåll eller ta bort delen med knapparna ovanför tidslinjen. Finjustera klipptider i Färdig film.</p>';
  }else if(data.revision===api.state.revision){for(const n of $('videoLane').querySelectorAll('[data-id]')){const spans=data.segments.filter(s=>s.id===Number(n.dataset.id)&&s.kept);if(spans.some(s=>s.color==='manual'))n.classList.add('reviewManual');else if(spans.length&&spans.every(s=>s.color==='kept'))n.classList.add('reviewKept');else n.classList.add('unknown');}}
  $('revision').textContent='Sparad version '+api.state.revision;
 };
 async function refresh(){if(loading)return false;loading=true;window.updateColorButtons();try{
  const next=await api.request('/tidslinje/farg');if(next.revision!==api.state.revision){await api.refresh();if(next.revision!==api.state.revision)return false;}
  if(data&&next.revision!==data.revision){selected=null;$('colorSelection').textContent='Tidslinjen uppdaterades. Välj en del på nytt.';}
  data=next;if(raw)render();else window.paintColorTimeline();return true;
 }catch(e){$('colorStatus').textContent=e.message;return false;}finally{loading=false;window.updateColorButtons();}}
 function restore(v){head=Math.min(v.head,displayState().duration);scale=v.scale;zoomValue();lastRevision=-1;render();$('scroll').scrollLeft=v.left*scale;ruler();}
 window.leaveColorReview=()=>{if(!raw)return;pausePlayback();rawView=snapshot();raw=false;selected=null;$('colorReviewActions').hidden=true;restore(finishedView);};
 $('closeColor').onclick=()=>window.leaveColorReview();
 $('openColor').onclick=async()=>{if(raw||busy)return;pausePlayback();if(!await refresh())return;finishedView=snapshot();raw=true;selected=null;previewMode='direct';direct.enable();$('directPlay').hidden=false;restore(rawView||{head:0,scale,left:0});$('colorSelection').textContent='Välj en del på tidslinjen. Även bortvalda delar spelas här. Exporten använder alltid Färdig film.';};
 function select(i){if(loading||busy||data.revision!==api.state.revision)return;selected=data.segments[i];if(!selected)return;pausePlayback();head=selected.time;api.select(selected.id);render();seekVideo();const s=selected;$('colorSelection').textContent=s.label+' · #'+s.id+' · '+clock(s.sourceStart+s.from)+'–'+clock(s.sourceStart+s.to)+' i källfilmen\nBildobservationer: '+(s.observations||'Inget verifierat AI-underlag.')+'\nMotivering: '+(s.reason||'Ingen sparad AI-motivering.');}
 window.colorPointer=e=>{if(!raw||e.target.closest('#playheadGrip, #ruler'))return false;const n=e.target.closest('[data-segment]');if(n){e.preventDefault();select(Number(n.dataset.segment));return true;}return false;};
 window.colorKey=e=>{if(!raw)return false;const n=e.target.closest('[data-segment]');if(n&&['Enter',' '].includes(e.key)){e.preventDefault();select(Number(n.dataset.segment));}return true;};
 async function change(keep){if(!selected||loading||busy||autoEditBusy)return;loading=true;window.updateColorButtons();pausePlayback();try{const next=await api.request('/tidslinje/data',{method:'PUT',body:{revision:data.revision,id:selected.id,reviewRange:{from:selected.from,to:selected.to,keep}}});api.adopt(next);selected=null;$('colorSelection').textContent='Ändringen är sparad. Ångra återställer den.';}catch(e){$('colorStatus').textContent=e.message;}finally{loading=false;await refresh();}}
 $('colorKeep').onclick=()=>change(true);$('colorOmit').onclick=()=>change(false);
 setInterval(()=>{if(!document.hidden&&!busy&&!drag&&!scrub&&api.state&&(!data||data.revision!==api.state.revision))refresh();},1500);
})();
