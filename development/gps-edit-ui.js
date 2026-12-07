(()=>{
 const lane=$('gpsLane'),bar=$('gpsEditBar'),from=$('gpsEditFrom'),to=$('gpsEditTo');
 let revision=null,gesture=null;
 const snap=n=>Math.round(n*25)/25;
 function range(){
  return {from:from.valueAsNumber,to:to.valueAsNumber,kind:$('gpsEditKind').value};
 }
 function close(){
  revision=null;gesture=null;bar.hidden=true;
  lane.querySelector('.gps-range')?.remove();
 }
 function draw(){
  lane.querySelector('.gps-range')?.remove();
  if(bar.hidden)return;
  const r=range(),valid=Number.isFinite(r.from)&&Number.isFinite(r.to)&&r.from>=0&&r.from<r.to&&r.to<=api.state.duration+.00001;
  $('gpsCutRange').disabled=busy||!valid;$('gpsShowRange').disabled=busy||!valid;
  if(!valid)return;
  const box=document.createElement('span');box.className='gps-range';
  box.style.left=r.from*scale+'px';box.style.width=(r.to-r.from)*scale+'px';lane.append(box);
 }
 function setRange(a,b){
  from.value=snap(a).toFixed(2);to.value=snap(b).toFixed(2);draw();
 }
 function open(){
  if(!api.state||busy||displayState()!==api.state)return false;
  revision=api.state.revision;bar.hidden=false;
  from.max=to.max=String(api.state.duration);
  return true;
 }
 window.paintGpsRange=(state)=>{
  if(state!==api.state||(!bar.hidden&&state.revision!==revision))close();
  $('gpsTrackEdit').disabled=state!==api.state||busy;
  draw();
 };
 window.updateGpsEditControls=()=>{
  $('gpsTrackEdit').disabled=busy||!api.state||displayState()!==api.state;
  if(!bar.hidden){
   $('split').disabled=true;$('remove').disabled=true;
   draw();
  }
 };
 $('gpsTrackEdit').onclick=()=>{
  if(!open())return;
  const start=Math.min(head,Math.max(0,api.state.duration-1));
  setRange(start,Math.min(api.state.duration,start+1));controls();from.focus();
 };
 $('gpsCloseEdit').onclick=()=>{close();controls();};
 from.oninput=to.oninput=draw;
 const time=e=>snap(Math.max(0,Math.min(api.state.duration,pointerTime(e))));
 lane.addEventListener('pointerdown',e=>{
  if(e.button!==0||gesture||!open())return;
  e.stopPropagation();e.preventDefault();pausePlayback();
  const t=time(e),mark=e.target.closest('.gps-mark');
  if(mark){
   $('gpsEditKind').value=mark.classList.contains('gps-speed-mark')?'speed':'place';
   setRange(Number(mark.dataset.from),Number(mark.dataset.to));
  }else{
   $('gpsEditKind').value='all';setRange(t,Math.min(t+1,api.state.duration));
  }
  controls();gesture={id:e.pointerId,start:t,x:e.clientX,scale,scrollLeft:$('scroll').scrollLeft};
  lane.setPointerCapture(e.pointerId);head=t;paintHead();seekVideo();
 });
 lane.addEventListener('pointermove',e=>{
  if(!gesture||gesture.id!==e.pointerId||Math.abs(e.clientX-gesture.x)<3)return;
  const delta=e.clientX-gesture.x+$('scroll').scrollLeft-gesture.scrollLeft;
  const t=snap(Math.max(0,Math.min(api.state.duration,gesture.start+delta/gesture.scale)));
  setRange(Math.min(t,gesture.start),Math.max(t,gesture.start));
 });
 lane.addEventListener('lostpointercapture',()=>{gesture=null;});
 lane.addEventListener('pointerup',e=>{if(gesture?.id===e.pointerId){gesture=null;lane.releasePointerCapture(e.pointerId);}});
 lane.addEventListener('pointercancel',()=>{gesture=null;});
 async function apply(hide){
  if(busy||bar.hidden||revision!==api.state.revision)return;
  const selection=range();pausePlayback();
  await run(async()=>{
   const next=await api.request('/tidslinje/data',{method:'PUT',body:{revision,gpsRange:{...selection,hide}}});
   revision=next.revision;api.adopt(next);
  });
  draw();
 }
 $('gpsCutRange').onclick=()=>apply(true);
 $('gpsShowRange').onclick=()=>apply(false);
})();
