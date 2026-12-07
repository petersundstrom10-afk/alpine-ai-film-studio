let newProjectFiles=[],extraMediaFiles=[];
'use strict';
let aiOptionsLoaded=false;
let updateInfo=null,updateBusy=false,projectBusy=false,projectPicking=false,mediaBusy=false,autoEditBusy=false,aiStartError='';
const $=id=>document.getElementById(id),api=new BraGrusBridge(),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let exportState='idle',exportBusy=false;
let scrub=null,previewContentKey=null;
let head=0,scale=10,busy=false,drag=null,previewRevision=-1,previewId='',previewState='idle',previewBusy=false,lastRevision=-1;

function previewSequence(state){
 const spans=[];
 for(const c of state.clips.filter(c=>!c.omit)){
  const identity=JSON.stringify([c.sourceId,c.sourceStart,c.length,c.scene,c.place]);
  const from=Math.round(c.from*25),to=Math.round(c.to*25),last=spans.at(-1);
  if(last&&last[0]===identity&&last[2]===from)last[2]=to;else spans.push([identity,from,to]);
 }
 return JSON.stringify(spans);
}
const video=$('video');
let previewMode='direct';
function showPlaybackState(playing){const button=$('directPlay');button.setAttribute('data-playing',String(playing));button.setAttribute('aria-label',playing?'Pausa tidslinjen':'Spela tidslinjen');button.title=playing?'Pausa tidslinjen':'Spela tidslinjen';$('playbackLabel').textContent=playing?'Pausa':'Spela';}
const direct=new DirectTimelinePlayer(video,{url:(index,key)=>api.base+'/tidslinje/forhandsfilm/kalla/'+index+(key?'/'+key:''),onTime:time=>{head=time;paintHead();},onStatus:message=>{$('previewNotice').textContent=message;},onPlaying:showPlaybackState});
direct.enable();
function pausePlayback(){if(previewMode==='direct')direct.pause();else video.pause();}
function directMode(){previewMode='direct';direct.enable();$('previewPlaceholder').hidden=true;direct.setState(displayState(),head);$('directPlay').hidden=false;}
function renderedMode(){window.leaveColorReview?.();if(previewMode==='rendered')return;direct.disable();previewMode='rendered';$('directPlay').hidden=true;previewId='';invalidatePreview();}
$('directMode').onclick=()=>{if(api.state)directMode();};
$('directPlay').onclick=()=>{if(direct.wanted)direct.pause();else direct.play();};
function invalidatePreview(){previewContentKey=null;pausePlayback();previewRevision=-1;video.removeAttribute('src');video.load();$('previewPlaceholder').hidden=false;$('previewNotice').textContent='Förhandsfilmen behöver kontrolleras för den här tidslinjen.';}
async function refreshPreview(){if(previewMode==='direct')return;if(!api.state||previewBusy)return;previewBusy=true;const revision=api.state.revision;try{const info=await api.request('/tidslinje/forhandsfilm');if(previewMode==='direct'||api.state.revision!==revision)return;previewState=info.state;if(info.state==='ready'){previewContentKey=previewSequence(api.state);if(previewId!==info.id||previewRevision!==revision){previewId=info.id;previewRevision=revision;video.src=api.base+'/tidslinje/forhandsfilm/video/'+info.id;video.load();} $('previewPlaceholder').hidden=true;$('previewNotice').textContent='Förhandsfilm för aktuell tidslinje';}else{if(previewRevision!==revision&&video.getAttribute('src'))invalidatePreview();const names={idle:'Ingen förhandsfilm för denna klippning ännu.',encoding:'Skapar förhandsfilm: '+info.done+' av '+info.total+' delar.',assembling:'Sätter ihop förhandsfilmen…',failed:'Förhandsfilmen kunde inte skapas. Klicka på Visa felinformation eller Starta om förhandsfilm.'};$('previewNotice').textContent=previewRevision===revision&&video.getAttribute('src')?'Befintlig förhandsfilm behålls: bildföljden är oförändrad. Skapa en ny för att kontrollera överlägg och ljud efter delningen.':names[info.state]||'Förhandsfilm ej tillgänglig.';}}catch(e){$('previewNotice').textContent=e.message;}finally{previewBusy=false;controls();}}
function seekVideo(){if(previewMode==='direct'){direct.pause();direct.seek(head);return;}if(previewRevision===api.state?.revision&&video.readyState){video.currentTime=Math.max(0,Math.min(head,video.duration||head));}}
video.addEventListener('loadedmetadata',()=>{if(previewMode==='rendered')seekVideo();});
video.addEventListener('timeupdate',()=>{if(previewMode==='direct')return;if(previewRevision!==api.state?.revision||drag||scrub)return;head=video.currentTime;paintHead();});
video.addEventListener('error',()=>{if(previewMode==='direct')return;$('previewNotice').textContent='Förhandsfilmen gick inte att läsa. Uppdatera sidan eller kontrollera renderingen.';});
$('previewStart').onclick=async()=>{if(previewBusy||busy)return;renderedMode();previewBusy=true;controls();try{await api.request('/tidslinje/forhandsfilm',{method:'POST'});}catch(e){say(e.message);}finally{previewBusy=false;await refreshPreview();}};
const clock=t=>Math.floor(t/60).toString().padStart(2,'0')+':'+(t%60).toFixed(2).padStart(5,'0');
const say=t=>$('status').textContent=t;
function chosen(){return api.state?.clips.find(c=>c.id===api.selectedClipId);}
function controls(){document.querySelectorAll('button').forEach(b=>b.disabled=busy);$('exportFilm').disabled=busy||exportBusy||!api.state||['encoding','assembling'].includes(exportState);$('undo').disabled=busy||!api.state?.canUndo;$('redo').disabled=busy||!api.state?.canRedo;$('split').disabled=busy||!chosen()||chosen().omit;$('remove').disabled=busy||!chosen();$('applyInspector')&&($('applyInspector').disabled=busy);$('send').disabled=busy||!api.state;$('previewStart').disabled=busy||previewBusy||!api.state||['encoding','assembling','failed'].includes(previewState);$('previewStart').textContent='Renderad förhandsfilm';$('directPlay').disabled=busy||!api.state;updateControls();$('saveProject').disabled=busy||projectBusy||mediaBusy||!api.state;$('deleteProjectButton').disabled=busy||projectBusy||mediaBusy;$('loadMediaButton').disabled=busy||projectBusy||mediaBusy;$('importMedia').disabled=mediaBusy;$('chooseMoreMedia').disabled=mediaBusy;$('chooseMediaFiles').disabled=mediaBusy;$('chooseProjectFiles').disabled=projectBusy||projectPicking;$('closeMedia').disabled=mediaBusy;$('newProjectButton').disabled=busy||projectBusy||mediaBusy;$('projectList').querySelectorAll('button').forEach(b=>b.disabled=busy||projectBusy);$('archivedProjects').querySelectorAll('button').forEach(b=>b.disabled=busy||projectBusy);$('startAiCut').disabled=busy||projectBusy||mediaBusy||autoEditBusy||!api.state;$('cancelAiCut').hidden=!autoEditBusy;$('aiMinutes').disabled=autoEditBusy;$('aiScope').disabled=autoEditBusy;$('aiSamples').disabled=autoEditBusy;$('createProject').disabled=projectBusy||projectPicking;$('closeProjects').disabled=projectBusy;$('chooseProjectSource').disabled=projectBusy||projectPicking;window.updateColorButtons?.();window.updateCameraButtons?.();window.updateRegisterButtons?.();}
function displayState(){return window.colorDisplayState?.()||api.state;}
function render(){const s=displayState();if(!s)return;if(lastRevision!==s.revision){lastRevision=s.revision;if(previewMode==='direct'){direct.setState(s,Math.min(head,s.duration));$('previewPlaceholder').hidden=true;}else if(previewContentKey!==null&&previewContentKey===previewSequence(s)&&video.getAttribute('src')){previewRevision=s.revision;}else{invalidatePreview();}previewState='idle';}head=Math.min(head,s.duration);$('trackContent').style.width=Math.max($('scroll').clientWidth,s.duration*scale+130)+'px';let html='',audio='';for(const c of s.clips.filter(c=>!c.omit)){const name=c.scene||c.place||'Klipp '+c.id;const pos='left:'+c.time*scale+'px;width:'+Math.max(4,(c.to-c.from)*scale)+'px';html+='<div class="clip '+(api.selectedClipId===c.id?'selected':'')+'" role="button" tabindex="0" data-id="'+c.id+'" style="'+pos+'"><span class="clip-label">#'+c.id+' '+esc(name)+'</span><span class="duration">'+(c.to-c.from).toFixed(2)+' s</span><span class="handle left" data-edge="left"></span><span class="handle right" data-edge="right"></span></div>';audio+='<div class="clip motor" style="'+pos+'"><span class="clip-label">Originalets ljud · #'+c.id+'</span></div>';}$('videoLane').innerHTML=html;$('motorLane').innerHTML=audio;$('total').textContent='/ '+clock(s.duration);$('revision').textContent='Sparad version '+s.revision;
const real=api.state;const visible=real.clips.filter(c=>!c.omit),excluded=real.clips.filter(c=>c.omit);$('library').innerHTML='<p class="subtle">'+visible.length+' aktiva klipp · '+excluded.length+' borttagna</p>'+real.clips.map(c=>'<button class="asset" data-select="'+c.id+'"><span class="name">#'+c.id+' '+esc(c.scene||c.place||'Klipp')+(c.omit?' · borttaget':'')+'</span></button>').join('');
const c=chosen();$('inspect').innerHTML=c?'<h3>Klipp #'+c.id+'</h3><p class="subtle">'+esc(c.place||c.scene||'')+'</p><div class="fields"><div><label for="from">Från (sekunder i klippet)</label><input id="from" type="number" step="0.04" value="'+c.from+'"></div><div><label for="to">Till (sekunder i klippet)</label><input id="to" type="number" step="0.04" value="'+c.to+'"></div></div><div class="actions"><button id="applyInspector" class="primary">Spara klipptider</button><button id="clearSelection">Avmarkera</button></div>':'<p class="subtle">Markera ett klipp för att koppla dialogen till det.</p>';
if(c){$('applyInspector').onclick=()=>run(()=>api.trim(c.id,Number($('from').value),Number($('to').value)));$('clearSelection').onclick=()=>{api.select(undefined);render();};}$('remove').textContent=c?.omit?'Återställ klipp':'Ta bort';$('chatSelection').textContent=c?'Dialogen gäller klipp #'+c.id:'Inget klipp markerat';window.paintColorTimeline?.();controls();ruler();paintHead();}
function ruler(){if(!api.state)return;const sc=$('scroll'),step=[.5,1,2,5,10,30,60,120,300,600,1800].find(x=>x*scale>=80)||3600;let html='';for(let t=Math.floor(sc.scrollLeft/scale/step)*step;t<(sc.scrollLeft+sc.clientWidth)/scale+step;t+=step)html+='<span class="tick" style="left:'+t*scale+'px">'+clock(t)+'</span>';$('ruler').innerHTML=html;}
function paintHead(){$('playhead').style.left=head*scale+'px';$('clock').textContent=clock(head);$('playheadGrip').setAttribute('aria-valuenow',head.toFixed(2));$('playheadGrip').setAttribute('aria-valuemax',displayState()?.duration||0);$('playheadGrip').setAttribute('aria-valuetext',clock(head));}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();render();await refreshPreview();say('Ändringen är sparad i programmets tidslinje. En färdig film behöver exporteras på nytt.');}catch(error){render();say(error.message);}finally{busy=false;controls();}}
function showMessages(data){const box=$('messages');box.replaceChildren();for(const m of (data.messages||[]).slice(-12)){const p=document.createElement('p');p.style.cssText='white-space:pre-wrap;padding:10px;border-radius:6px;background:'+(m.role==='user'?'#324334':'#1b2b20');p.textContent=(m.role==='user'?'Du: ':'Bra Grus: ')+m.text;box.append(p);}box.scrollTop=box.scrollHeight;}
$('chat').onsubmit=async e=>{e.preventDefault();if(busy)return;const text=$('question').value.trim();if(!text)return;busy=true;controls();say('GPT läser tidslinjen, markeringen och de sparade klippinstruktionerna…');try{showMessages(await api.chat(text));$('question').value='';await api.refresh();render();say('Svar mottaget. Ett förslag ändrar inget förrän du skriver ”verkställ”.');}catch(error){say(error.message);}finally{busy=false;controls();}};
$('saveInstructions').onclick=()=>run(async()=>{await api.saveInstructions($('instructions').value);$('instructions').value=api.instructions;});
$('library').onclick=e=>{const b=e.target.closest('[data-select]');if(!b||busy)return;window.leaveColorReview?.();api.select(Number(b.dataset.select));head=chosen().time;render();seekVideo();};
$('undo').onclick=()=>run(()=>api.history('undo'));$('redo').onclick=()=>run(()=>api.history('redo'));$('remove').onclick=()=>{const c=chosen();if(c)run(()=>api.omit(c.id,!c.omit));};$('split').onclick=()=>{if(chosen())run(()=>api.split(chosen().id,head));};
let viewTimer,viewQueue=Promise.resolve();
function viewValue(){return window.colorSavedView?.()||{scale,head,left:$('scroll').scrollLeft/scale};}
function saveView(){clearTimeout(viewTimer);viewTimer=setTimeout(()=>{const value=viewValue();viewQueue=viewQueue.then(()=>api.request('/tidslinje/vy',{method:'PUT',body:value})).catch(()=>say('Zoominställningen kunde inte sparas.'));},200);}
function zoomValue(){$('zoom').value=Math.max(0,Math.min(100,(Math.log(scale)+4)/9*100));}
function findPlayhead(){if(!api.state)return;pausePlayback();head=0;$('scroll').scrollLeft=0;paintHead();seekVideo();ruler();saveView();}
$('findHead').onclick=findPlayhead;
$('zoom').oninput=()=>{const sc=$('scroll'),offset=head*scale-sc.scrollLeft;const anchor=offset>=0&&offset<=sc.clientWidth?offset:sc.clientWidth/2;scale=Math.exp(-4+$('zoom').value/100*9);render();sc.scrollLeft=Math.max(0,head*scale-anchor);ruler();saveView();};
$('fit').onclick=()=>{scale=Math.min(150,Math.max(.0001,($('scroll').clientWidth-50)/Math.max(1,displayState()?.duration||1)));zoomValue();render();$('scroll').scrollLeft=0;ruler();saveView();};
$('scroll').onscroll=()=>{ruler();saveView();};
window.addEventListener('pagehide',()=>{if(api.state)fetch(api.base+'/tidslinje/vy',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(viewValue()),keepalive:true}).catch(()=>{});});
const pointerTime=e=>(e.clientX-$('scroll').getBoundingClientRect().left+$('scroll').scrollLeft)/scale;

function scrubTo(e){head=Math.max(0,Math.min(displayState().duration,pointerTime(e)-(scrub?.offset||0)));paintHead();seekVideo();}
function startScrub(e){
 if(scrub||drag||busy||!api.state||e.button!==0)return;
 pausePlayback();
 scrub={pointerId:e.pointerId,offset:e.target.closest('#playheadGrip')?pointerTime(e)-head:0};
 $('trackContent').setPointerCapture(e.pointerId);
 $('playheadGrip').classList.add('dragging');
 e.preventDefault();scrubTo(e);
}
function finishScrub(e){
 if(!scrub||(e?.pointerId!==undefined&&e.pointerId!==scrub.pointerId))return;
 const pointerId=scrub.pointerId;scrub=null;
 $('playheadGrip').classList.remove('dragging');
 if($('trackContent').hasPointerCapture(pointerId))$('trackContent').releasePointerCapture(pointerId);
}
$('playheadGrip').onkeydown=e=>{
 if(busy||scrub||drag||!api.state)return;
 const step=e.shiftKey?1:1/25;
 const positions={ArrowLeft:head-step,ArrowRight:head+step,Home:0,End:displayState().duration};
 if(!(e.key in positions))return;
 e.preventDefault();pausePlayback();head=Math.max(0,Math.min(displayState().duration,positions[e.key]));paintHead();seekVideo();
};
$('trackContent').addEventListener('lostpointercapture',finishScrub);
$('trackContent').onpointerdown=e=>{if(busy||scrub||e.button!==0||!api.state)return;if(window.colorPointer?.(e))return;if(e.target.closest('#playheadGrip, #ruler')){startScrub(e);return;}const node=e.target.closest('[data-id]');if(!node){pausePlayback();head=Math.max(0,Math.min(displayState().duration,pointerTime(e)));paintHead();seekVideo();return;}pausePlayback();api.select(Number(node.dataset.id));const c={...chosen()},edge=e.target.dataset.edge;drag={c,edge,x:e.clientX,revision:api.state.revision};render();e.preventDefault();};
window.addEventListener('pointermove',e=>{if(scrub){if(e.pointerId===scrub.pointerId)scrubTo(e);return;}if(!drag)return;const delta=(e.clientX-drag.x)/scale,node=$('videoLane').querySelector('[data-id="'+drag.c.id+'"]');if(!node)return;if(drag.edge){const from=drag.edge==='left'?Math.max(drag.c.first,Math.min(drag.c.to-.2,drag.c.from+delta)):drag.c.from;const to=drag.edge==='right'?Math.min(drag.c.last,Math.max(drag.c.from+.2,drag.c.to+delta)):drag.c.to;node.style.left=(drag.c.time+from-drag.c.from)*scale+'px';node.style.width=Math.max(4,(to-from)*scale)+'px';say('Förslag: '+from.toFixed(2)+'–'+to.toFixed(2)+' s. Släpp för att spara.');}else node.style.transform='translateX('+(e.clientX-drag.x)+'px)';});
window.addEventListener('pointerup',e=>{if(scrub){if(e.pointerId===scrub.pointerId){scrubTo(e);finishScrub(e);}return;}if(!drag)return;const d=drag;drag=null;if(Math.abs(e.clientX-d.x)<3){render();return;}if(api.state.revision!==d.revision){render();say('Tidslinjen har ändrats under dragningen. Försök igen.');return;}const delta=(e.clientX-d.x)/scale;if(d.edge){const from=d.edge==='left'?Math.max(d.c.first,Math.min(d.c.to-.2,d.c.from+delta)):d.c.from;const to=d.edge==='right'?Math.min(d.c.last,Math.max(d.c.from+.2,d.c.to+delta)):d.c.to;run(()=>api.trim(d.c.id,from,to));}else{const center=d.c.time+(d.c.to-d.c.from)/2+delta;const before=api.state.clips.filter(c=>!c.omit&&c.id!==d.c.id).find(c=>c.time+(c.to-c.from)/2>center);run(()=>api.move(d.c.id,before?.id??null));}});
window.addEventListener('pointercancel',e=>{finishScrub(e);drag=null;render();});window.addEventListener('blur',()=>{finishScrub();if(drag){drag=null;render();}});
$('videoLane').onkeydown=e=>{if(window.colorKey?.(e))return;const node=e.target.closest('[data-id]');if(node&&(e.key==='Enter'||e.key===' ')){e.preventDefault();api.select(Number(node.dataset.id));render();}};
$('exportLink').href=api.base+'/export';$('reviewLink').href=api.base+'/granskning';
(async()=>{if(location.protocol==='file:'){say('Den här vyn ska öppnas via Bra Grus-servern. Den är inte en fristående HTML-fil.');return;}try{await api.refresh();let saved;try{saved=await api.request('/tidslinje/vy');}catch{}if(saved&&Number.isFinite(saved.scale)&&saved.scale>=.0001&&saved.scale<=150){scale=saved.scale;head=Math.max(0,Math.min(saved.head||0,api.state.duration));zoomValue();render();$('scroll').scrollLeft=Math.max(0,(saved.left||0)*scale);ruler();}else{render();$('fit').click();}await refreshPreview();}catch(e){say(e.message);}try{$('instructions').value=await api.readInstructions();$('saveInstructions').disabled=false;}catch(e){say(e.message);}try{showMessages(await api.messages());}catch(e){say(e.message);}})();
setInterval(async()=>{if(busy||drag||scrub||!api.state||document.hidden)return;try{const old=api.state.revision;await api.refresh();if(old!==api.state.revision)render();await refreshPreview();await refreshExport();}catch{}},2500);

async function refreshExport(){try{const item=await api.request('/tidslinje/export');exportState=item.state;const version=item.revision===undefined?'':' · klippning '+item.revision;const labels={idle:'Ingen tidslinjeexport startad.',encoding:'Exporterar '+item.done+' av '+item.total+' klipp'+version,assembling:'Sätter ihop slutfilmen'+version,ready:'Filmen är klar'+version+': '+item.output,failed:'Exporten misslyckades'+version+'. '+(item.error||'Loggen finns i '+item.run+'/render.log')};$('exportNotice').textContent=labels[item.state]||'Okänd exportstatus';controls();}catch(e){$('exportNotice').textContent=e.message;}}
$('exportFilm').onclick=async()=>{if(exportBusy||busy)return;exportBusy=true;controls();try{await api.request('/tidslinje/export',{method:'POST',body:{revision:api.state.revision}});await refreshExport();}catch(e){$('exportNotice').textContent=e.message;}finally{exportBusy=false;controls();}};
if(location.protocol!=='file:')refreshExport();

$('restartPreview').onclick=async()=>{if(previewBusy||busy)return;renderedMode();previewBusy=true;controls();try{await api.request('/tidslinje/forhandsfilm/aterstall',{method:'POST'});invalidatePreview();say('Ett nytt försök har startats. Dina klippändringar finns kvar.');}catch(e){say(e.message);}finally{previewBusy=false;await refreshPreview();}};
$('previewLog').onclick=async()=>{try{const info=await api.request('/tidslinje/forhandsfilm/logg');$('previewDetails').hidden=false;$('previewDetails').textContent=info.text;}catch(e){say(e.message);}};

function updateControls(){for(const [id,allowed] of [['updateCheck',updateInfo?.configured],['updateDownload',updateInfo?.available],['updateInstall',updateInfo?.staged],['updateRollback',updateInfo?.canRollback]])$(id).disabled=busy||updateBusy||!allowed||Boolean(updateInfo?.restartRequired);}
function showUpdate(info){updateInfo=info;$('updateNotes').textContent=info.available?.notes||'';$('updateStatus').textContent=info.restartRequired?'Uppdateringen är klar. Avsluta och öppna programmet igen med din vanliga ikon.':!info.configured?'Uppdateringskanalen är ännu inte ansluten. Inga uppdateringar hämtas.':info.staged?'Uppdateringen är hämtad och verifierad. Klar att installera.':info.available?'Version '+info.available.version+' finns tillgänglig. Installerad: '+info.version:'Installerad version: '+info.version;updateControls();}
async function updateAction(action){if(updateBusy||busy)return;updateBusy=true;updateControls();$('updateStatus').textContent={sok:'Söker efter uppdateringar…',hamta:'Hämtar och verifierar uppdateringen…',installera:'Säkerhetskopierar och installerar…',aterstall:'Återställer föregående version…'}[action];try{const info=await api.request('/uppdateringar/'+action,{method:'POST'});showUpdate(info);if(info.restartRequired)await restartUpdatedApp();}catch(e){$('updateStatus').textContent=e.message;}finally{updateBusy=false;updateControls();}}
$('updateCheck').onclick=()=>updateAction('sok');$('updateDownload').onclick=()=>updateAction('hamta');$('updateInstall').onclick=()=>updateAction('installera');$('updateRollback').onclick=()=>updateAction('aterstall');
if(location.protocol!=='file:')api.request('/uppdateringar/status').then(showUpdate).catch(e=>{$('updateStatus').textContent=e.message;});

async function restartUpdatedApp(){
 $('updateStatus').textContent='Startar om programmet med den installerade versionen…';
 await api.request('/uppdateringar/starta-om',{method:'POST'});
 for(let attempt=0;attempt<30;attempt++){await new Promise(resolve=>setTimeout(resolve,1000));try{const info=await api.request('/uppdateringar/status');if(!info.restartRequired){location.reload();return;}}catch{}}
 $('updateStatus').textContent='Omstarten tar längre tid än väntat. Öppna programmet igen med din vanliga ikon.';
}


$('openSettings').onclick=()=>$('settingsDialog').showModal();
$('closeSettings').onclick=()=>$('settingsDialog').close();
$('applyProposal').onclick=()=>{if(busy)return;$('question').value='verkställ';$('chat').requestSubmit();};
$('cancelProposal').onclick=()=>{if(busy)return;$('question').value='avbryt';$('chat').requestSubmit();};


const projectBase=api.base.replace(/\/p\/[a-f0-9-]{36}$/,'');

async function projectRequest(route,body){const r=await fetch(projectBase+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error||'Projektet kunde inte öppnas.');return data;}
const currentProjectId=()=>api.base===projectBase?'legacy':api.base.split('/').at(-1);
async function readProjects(){
 const data=await projectRequest('/projekt'),id=currentProjectId(),current=data.projects.find(p=>p.id===id);
 $('projectName').textContent=current?.name||'Projekt';showImportWarnings(current?.skipped||[]);
 const row=p=>'<div class="actions"><a href="'+esc(projectBase+(p.id==='legacy'?'':'/p/'+p.id))+'">'+esc(p.name)+(p.id===id?' · öppet':'')+'</a><button type="button" data-project="'+esc(p.id)+'" data-action="'+(p.archived?'aterstall':'radera')+'">'+(p.archived?'Återställ projekt':'Radera projekt')+'</button><small>'+(p.savedAt?'Sparat '+esc(new Date(p.savedAt).toLocaleString('sv-SE')):'')+'</small></div>';
 $('projectList').innerHTML=data.projects.filter(p=>!p.archived).map(row).join('')||'<p>Inga aktiva projekt. Skapa ett nytt nedan.</p>';
 $('archivedProjects').innerHTML=data.projects.filter(p=>p.archived).map(row).join('')||'<p>Inga raderade projekt.</p>';
 for(const area of ['projectList','archivedProjects'])$(area).onclick=async e=>{
  const button=e.target.closest('button[data-project]');if(!button||busy||projectBusy)return;
  const action=button.dataset.action,projectId=button.dataset.project,name=data.projects.find(p=>p.id===projectId)?.name||'projektet';
  if(action==='radera'&&!await confirmProjectDeletion(name))return;
  projectBusy=true;controls();try{await projectRequest('/projekt/'+action,{id:projectId});if(projectId===id){location.href=projectBase+(action==='radera'?'#nytt-projekt':'');if(api.base===projectBase)location.reload();return;}await readProjects();$('projectStatus').textContent=action==='radera'?'Projektet har flyttats till Raderade projekt.':'Projektet är återställt.';}catch(err){$('projectStatus').textContent=err.message;}finally{projectBusy=false;controls();}
 };
 if(current?.archived||location.hash==='#nytt-projekt'){openProjectPanel('new');$('deleteProjectButton').disabled=Boolean(current?.archived);$('projectStatus').textContent='Börja ett nytt projekt här. Tidigare projekt finns under Öppna projekt.';}
}
$('saveProject').onclick=async()=>{
 if(busy||projectBusy||!api.state)return;pausePlayback();projectBusy=true;controls();
 try{await window.ensureRegisterSaved?.();await projectRequest('/projekt/spara',{id:currentProjectId(),revision:api.state.revision,instructions:$('instructions').value});say('Projektet är sparat. Originalfilmerna ligger kvar på sin plats.');await readProjects();}catch(e){say('Kunde inte spara projektet: '+e.message);}finally{projectBusy=false;controls();}
};
function openProjectPanel(mode){pausePlayback();$('projectBrowser').hidden=mode==='new';$('newProjectPanel').hidden=mode!=='new';$('projectDialogTitle').textContent=mode==='new'?'Nytt projekt':'Öppna projekt';if(!$('projectsDialog').open)$('projectsDialog').showModal();if(mode==='new')$('newProjectName').focus();}
$('openProjects').onclick=async()=>{try{await readProjects();openProjectPanel('list');}catch(e){openProjectPanel('list');$('projectStatus').textContent=e.message;}};
$('newProjectButton').onclick=()=>openProjectPanel('new');$('newProjectFromList').onclick=()=>openProjectPanel('new');
$('closeProjects').onclick=()=>{if(!projectBusy)$('projectsDialog').close();};
$('projectsDialog').addEventListener('cancel',e=>{if(projectBusy)e.preventDefault();});
$('chooseProjectSource').onclick=async()=>{if(projectBusy||projectPicking)return;try{projectPicking=true;$('chooseProjectSource').disabled=true;const data=await projectRequest('/projekt/valj-mapp',{});if(data.source){newProjectFiles=[];$('projectFilesStatus').textContent='';$('projectSource').required=true;$('projectSource').value=data.source;}}catch(e){$('projectStatus').textContent=e.message;}finally{projectPicking=false;$('chooseProjectSource').disabled=false;}};
$('newProject').onsubmit=async e=>{e.preventDefault();if(projectBusy||projectPicking)return;projectBusy=true;$('createProject').disabled=true;$('closeProjects').disabled=true;$('projectStatus').textContent='Läser filmernas längd och skapar projektet. En stor mapp kan ta flera minuter…';try{const p=await projectRequest('/projekt',{name:$('newProjectName').value,source:$('projectSource').value,...(newProjectFiles.length?{files:newProjectFiles}:{}),minutes:Number($('projectMinutes').value),instructions:$('projectInstructions').value});location.href=projectBase+'/p/'+p.id;}catch(e){$('projectStatus').textContent=e.message;}finally{projectBusy=false;$('createProject').disabled=false;$('closeProjects').disabled=false;}};
readProjects().catch(()=>{});

let deletionPending=false;
function confirmProjectDeletion(name){if(deletionPending)return Promise.resolve(false);deletionPending=true;$('deleteProjectName').textContent='”'+name+'”';$('deleteProjectError').textContent='';$('deleteProjectDialog').showModal();return new Promise(resolve=>{const done=value=>{$('deleteProjectDialog').close();deletionPending=false;resolve(value);};$('confirmDeleteProject').onclick=()=>done(true);$('cancelDeleteProject').onclick=()=>done(false);$('deleteProjectDialog').oncancel=e=>{e.preventDefault();done(false);};});}
$('deleteProjectButton').onclick=async()=>{if(busy||projectBusy)return;pausePlayback();if(!await confirmProjectDeletion($('projectName').textContent))return;projectBusy=true;controls();try{await projectRequest('/projekt/radera',{id:currentProjectId()});location.href=projectBase+'#nytt-projekt';if(api.base===projectBase)location.reload();}catch(e){openProjectPanel('list');$('projectStatus').textContent=e.message;}finally{projectBusy=false;controls();}};

$('loadMediaButton').onclick=()=>{pausePlayback();if(!api.state){openProjectPanel('new');return;}$('mediaDialog').showModal();};
$('closeMedia').onclick=()=>{if(!mediaBusy)$('mediaDialog').close();};$('mediaDialog').oncancel=e=>{if(mediaBusy)e.preventDefault();};
$('chooseMoreMedia').onclick=async()=>{if(mediaBusy)return;mediaBusy=true;controls();try{const data=await projectRequest('/projekt/valj-mapp',{});if(data.source){extraMediaFiles=[];$('mediaFilesStatus').textContent='';$('mediaSource').value=data.source;}}catch(e){$('mediaStatus').textContent=e.message;}finally{mediaBusy=false;controls();}};
$('importMedia').onclick=async()=>{if(mediaBusy||!api.state)return;mediaBusy=true;controls();$('mediaStatus').textContent='Läser filmerna och lägger till dem i projektet…';try{const result=await projectRequest('/projekt/media',{id:currentProjectId(),revision:api.state.revision,source:$('mediaSource').value,...(extraMediaFiles.length?{files:extraMediaFiles}:{})});api.adopt(result);render();showImportWarnings(result.skipped||[]);$('mediaDialog').close();say('Media har lagts till sist i tidslinjen. Importen kan ångras i ett steg.');}catch(e){$('mediaStatus').textContent=e.message;}finally{mediaBusy=false;controls();}};

function showSelectedFiles(id,files){$(id).textContent=files.length+' filmfiler valda: '+files.map(f=>f.split('/').pop()).join(', ');}
$('chooseProjectFiles').onclick=async()=>{if(projectBusy||projectPicking)return;projectPicking=true;controls();try{const data=await projectRequest('/projekt/valj-filer',{});if(data.files?.length){newProjectFiles=data.files;$('projectSource').value='';$('projectSource').required=false;showSelectedFiles('projectFilesStatus',newProjectFiles);}}catch(e){$('projectStatus').textContent=e.message;}finally{projectPicking=false;controls();}};
$('chooseMediaFiles').onclick=async()=>{if(mediaBusy)return;mediaBusy=true;controls();try{const data=await projectRequest('/projekt/valj-filer',{});if(data.files?.length){extraMediaFiles=data.files;$('mediaSource').value='';showSelectedFiles('mediaFilesStatus',extraMediaFiles);}}catch(e){$('mediaStatus').textContent=e.message;}finally{mediaBusy=false;controls();}};
$('projectSource').oninput=()=>{newProjectFiles=[];$('projectFilesStatus').textContent='';$('projectSource').required=true;};
$('mediaSource').oninput=()=>{extraMediaFiles=[];$('mediaFilesStatus').textContent='';};

async function refreshAutoEdit(){try{const info=await api.request('/dialog/autoklipp');autoEditBusy=info.state==='running';if($('aiRunLog'))$('aiRunLog').textContent=info.runReport||info.message||'Ingen detaljerad logg för denna äldre körning.';if(!aiOptionsLoaded){if([3,10].includes(info.samples))$('aiSamples').value=String(info.samples);aiOptionsLoaded=true;}$('aiRemaining').textContent=autoEditBusy?(info.phase==='applying'?'Sparar resultatet…':['grouping','planning'].includes(info.phase)?'Helhetsurval pågår. Tiden för detta steg varierar.':Number.isFinite(info.remainingSeconds)?'Bildanalys · uppskattad tid kvar: cirka '+aiTime(info.remainingSeconds):'Beräknar återstående tid efter de första klippen…'):'';$('aiEvidence').textContent=globalPlanText(info.globalPlan)+(info.assessments||[]).map(e=>'Klipp '+e.clipId+' – '+(e.kept?'behållet':'bortvalt')+'\nBildprov: '+e.times.map(t=>t.toFixed(2)+' s').join(', ')+'\nObserverat: '+e.observations+'\nMotivering: '+e.reason).join('\n\n');$('autoEditStatus').textContent=autoEditBusy?(info.phase==='instructions'?'AI läser klippregistret…':info.phase==='applying'?'Sparar första klippningen…':info.phase==='grouping'?'Jämför klippens innehåll: '+info.planningDone+' av '+info.planningTotal+' delar.':info.phase==='planning'?'Planerar filmens helhet och fördelar filmtiden…':'AI analyserar bildprov: '+info.done+' analyserade av '+info.total+' klipp'+(info.skipped?.length?' · '+info.skipped.length+' överhoppade':'')+'.'):aiStartError||info.message||'Redo att skapa en första klippning.';if(info.state==='ready'&&api.state?.revision!==info.revision){await api.refresh();render();}controls();}catch(e){$('autoEditStatus').textContent=e.message;}}
$('startAiCut').onclick=async()=>{if(busy||projectBusy||autoEditBusy||!api.state)return;pausePlayback();busy=true;aiStartError='';controls();try{const minutes=Number($('aiMinutes').value);if(!Number.isFinite(minutes)||minutes<1||minutes>600)throw Error('Ange en slutlängd mellan 1 och 600 minuter.');await window.ensureRegisterSaved?.();if(!$('instructions').value.trim())throw Error('Öppna Klippregister och spara instruktioner först.');await api.saveInstructions($('instructions').value);await api.request('/dialog/autoklipp',{method:'POST',body:{revision:api.state.revision,minutes:Number($('aiMinutes').value),scope:$('aiScope').value,samples:Number($('aiSamples').value)}});autoEditBusy=true;await refreshAutoEdit();}catch(e){aiStartError=e.message;$('autoEditStatus').textContent=e.message;}finally{busy=false;controls();}};
$('cancelAiCut').onclick=async()=>{try{await api.request('/dialog/autoklipp/avbryt',{method:'POST',body:{}});$('autoEditStatus').textContent='Avbryter när det pågående bildprovet är klart…';}catch(e){say(e.message);}};
setInterval(()=>{if(!document.hidden)refreshAutoEdit();},3000);refreshAutoEdit();

function showImportWarnings(items){const box=document.getElementById('importWarnings');box.hidden=!items.length;document.getElementById('importWarningSummary').textContent=items.length+' filer eller mappar hoppades över vid import';document.getElementById('importWarningList').textContent=items.map(x=>x.file+' — '+x.reason).join('\n');}

function aiTime(seconds){const minutes=Math.max(1,Math.ceil(seconds/60));return minutes>=60?Math.floor(minutes/60)+" tim "+(minutes%60)+" min":minutes+" min";}

function globalPlanText(plan){if(!plan)return '';return 'Helhetsurval utifrån bildobservationer – ingen ny bild- eller ljudanalys.\n'+plan.summary+'\n'+plan.selected+' av '+plan.candidates+' föreslagna klipp valdes.\n'+plan.groups.map(g=>g.theme+': '+Math.round(g.usedSeconds)+' s – '+g.reason).join('\n')+'\n\n';}

$('showAiLog').onclick=async()=>{if(!$('settingsDialog').open)$('settingsDialog').showModal();$('aiLogPanel').open=true;await refreshAutoEdit();$('aiRunLog').focus();};
$('copyAiLog').onclick=async()=>{try{await navigator.clipboard.writeText($('aiRunLog').textContent);$('aiLogCopyStatus').textContent='Rapporten är kopierad. Klistra in den i chatten.';}catch{$('aiLogCopyStatus').textContent='Markera texten i rapporten och välj Kopiera.';}};
