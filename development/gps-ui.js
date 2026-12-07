(()=>{
 let scanning=false,seenRevision=null;
 const box=$('gpsOverlay'),place=$('gpsPlace'),speed=$('gpsSpeed');
 window.updateGpsButtons=()=>{$('scanGps').disabled=scanning||busy||autoEditBusy||projectBusy||mediaBusy||!api.state;};
 window.paintGpsLane=(state,pixelsPerSecond)=>{
  const lane=$('gpsLane'), marks=document.createDocumentFragment();
  function mark(clip,from,to,text,style){
   if(!Number.isFinite(from)||!Number.isFinite(to))return;
   const start=Math.max(0,from),end=Math.min(clip.to-clip.from,to);
   if(end<=start)return;
   const node=document.createElement('span');
   node.className='gps-mark '+style;
   node.style.left=(clip.time+start)*pixelsPerSecond+'px';
   node.style.width=Math.max(1,(end-start)*pixelsPerSecond)+'px';
   node.textContent=text;
   node.dataset.from=String(clip.time+start);node.dataset.to=String(clip.time+end);
   node.title=text+' · '+clock(clip.time+start)+'–'+clock(clip.time+end);
   marks.append(node);
  }
  const raw=state!==api.state;
  if(!raw)for(const clip of state.clips){
   const overlay=clip.gpsOverlay;
   if(clip.omit||!overlay)continue;
   if(overlay.place)for(const [a,b] of overlay.placeWindows||[[overlay.placeAt,overlay.placeUntil]])mark(clip,a,b,overlay.place,'gps-place-mark');
   let span=null;
   function finish(){
    if(!span)return;
    const label=span.min===span.max?String(span.min):span.min+'–'+span.max;
    mark(clip,span.from,span.to,label+' km/h','gps-speed-mark');
   }
   for(const point of overlay.speed||[]){
    if(!Number.isFinite(point.speed)||!Number.isFinite(point.from)||!Number.isFinite(point.to)||point.from>=point.to)continue;
    if(!span||point.from>span.to+.000001){
     finish();span={from:point.from,to:point.to,min:point.speed,max:point.speed};
    }else{
     span.to=Math.max(span.to,point.to);span.min=Math.min(span.min,point.speed);span.max=Math.max(span.max,point.speed);
    }
   }
   finish();
  }
  if(!marks.childNodes.length){
   const hint=document.createElement('span');
   hint.className='lane-hint';
   hint.textContent=raw?'Visa GPS-spåret i Färdig film.':state.gpsVersion?'Inga GPS-överlägg i den här klippningen.':'Öppna GPS & hastighet för att läsa kamerans GPS.';
   marks.append(hint);
  }
  lane.replaceChildren(marks);
  window.paintGpsRange?.(state,pixelsPerSecond);
 };
 window.paintGps=()=>{
  // Raw-material review has another time base. Hide instead of showing the wrong data.
  const c=!window.colorDisplayState?.()?api.state?.clips.find(c=>!c.omit&&head>=c.time&&head<c.time+c.to-c.from):null;
  const overlay=c?.gpsOverlay,t=c?head-c.time:0;
  const label=overlay?.place&&(overlay.placeWindows||[[overlay.placeAt,overlay.placeUntil]]).some(([a,b])=>t>=a&&t<b)?overlay.place:'';
  const p=overlay?.speed?.find(point=>t>=point.from&&t<point.to);
  const readout=$('gpsTrackReadout');
  const current=[p?p.speed+' km/h':'',label].filter(Boolean).join(' · ');
  if(readout.textContent!==current){readout.textContent=current;readout.title=current;}
  box.hidden=previewMode!=='direct'||!overlay||video.readyState<1||video.seeking||!video.getAttribute('src');
  if(box.hidden)return;
  place.textContent=label;place.hidden=!label;
  speed.hidden=!p;$('gpsGauge').hidden=!p;
  if(p){$('gpsNeedle').style.transformOrigin='60px 57px';$('gpsNeedle').style.transform='rotate('+Math.max(0,Math.min(180,p.speed*180/160))+'deg)';speed.textContent=p.speed+' km/h GPS';const points=overlay.speed;let a=points.indexOf(p),b=a;while(a>0&&points[a].from-points[a-1].to<.05)a--;while(b+1<points.length&&points[b+1].from-points[b].to<.05)b++;const first=points[a].from,last=points[b].to;$('gpsGauge').style.opacity=String(Math.max(0,Math.min(1,(t-first)/.14,(last-t)/.58)));}
 };
 async function refresh(){
  try{
   const info=await api.request('/tidslinje/gps');scanning=info.state==='running';
   $('gpsStatus').textContent=info.message||'GPS-status saknas.';
   $('gpsReport').textContent=(info.errors||[]).map(e=>e.sourceName+': '+e.message).join('\n');
   if(info.state==='ready'&&seenRevision!==info.revision){seenRevision=info.revision;await api.refresh();render();}
  }catch(e){$('gpsStatus').textContent=e.message;}finally{window.updateGpsButtons();}
 }
 $('openGps').onclick=()=>{$('settingsDialog').showModal();$('gpsPanel').open=true;refresh();};
 $('gpsTrackSettings').onclick=$('openGps').onclick;
 $('scanGps').onclick=async()=>{
  if(scanning||!api.state)return;
  scanning=true;window.updateGpsButtons();$('gpsStatus').textContent='Startar GPS-läsning…';
  try{await api.request('/tidslinje/gps',{method:'POST',body:{revision:api.state.revision,threshold:Number($('gpsThreshold').value)}});await refresh();}
  catch(e){scanning=false;$('gpsStatus').textContent=e.message;window.updateGpsButtons();}
 };
 for(const event of ['timeupdate','seeking','seeked','loadedmetadata','emptied'])video.addEventListener(event,()=>window.paintGps());
 setInterval(()=>{if(scanning&&!document.hidden)refresh();},1500);
 if(location.protocol!=='file:')refresh();
})();
