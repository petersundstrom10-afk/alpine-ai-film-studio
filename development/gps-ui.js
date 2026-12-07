(()=>{
 let scanning=false,seenRevision=null;
 const box=$('gpsOverlay'),place=$('gpsPlace'),speed=$('gpsSpeed');
 window.updateGpsButtons=()=>{$('scanGps').disabled=scanning||busy||autoEditBusy||projectBusy||mediaBusy||!api.state;};
 window.paintGps=()=>{
  // Raw-material review has another time base. Hide instead of showing the wrong data.
  const c=previewMode==='direct'&&!window.colorDisplayState?.()?api.state?.clips.find(c=>!c.omit&&head>=c.time&&head<c.time+c.to-c.from):null;
  const overlay=c?.gpsOverlay,t=c?head-c.time:0;
  box.hidden=!overlay||video.readyState<1||video.seeking||!video.getAttribute('src');
  if(box.hidden)return;
  const label=overlay.place&&t>=overlay.placeAt&&t<overlay.placeUntil?overlay.place:'';
  place.textContent=label;place.hidden=!label;
  const p=overlay.speed?.find(p=>t>=p.from&&t<p.to);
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
