const fs = require('node:fs/promises');
const {randomUUID,createHash} = require('node:crypto');
const path = require('node:path');
const probeMedia=require('node:util').promisify(require('node:child_process').execFile);
const gpsOverlays=(function(){const module={exports:{}};
'use strict';
// Derived solely from camera GPS fixes. No model guesses or network lookups.
const finite=Number.isFinite;
const altitudeText=/^(-?\d+(?:[.,]\d+)?)\s*m\s*ö\.h\.$/i;
const altitudeLimit=200;
function filterAltitude(text,limit=altitudeLimit){
 if(!text)return null;
 return text.split(/\s*·\s*/).filter(part=>{
  const match=altitudeText.exec(part);
  return !match||Number(match[1].replace(',','.'))>limit;
 }).join(' · ')||null;
}
const radians=x=>x*Math.PI/180;
function distance(a,b){
 const dlat=radians(b.lat-a.lat),dlon=radians(b.lon-a.lon);
 const h=Math.sin(dlat/2)**2+Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dlon/2)**2;
 return 6371*2*Math.atan2(Math.sqrt(Math.max(0,Math.min(1,h))),Math.sqrt(Math.max(0,1-h)));
}
function valid(f){return f&&finite(f.t)&&f.t>=0&&finite(f.lat)&&finite(f.lon)&&Math.abs(f.lat)<=90&&Math.abs(f.lon)<=180&&(f.lat!==0||f.lon!==0)&&finite(f.utc);}
function key(s){return JSON.stringify([s.index,s.sourceKey??null,s.start,s.end]);}
function prepare(fixes){return fixes.filter(valid).sort((a,b)=>a.t-b.t).filter((f,i,a)=>!i||f.t>a[i-1].t);}
// A caption is selected again when the editor trims or splits a clip.
function captionForCut(labels, from, to) {
 const first=labels.findIndex(label=>label.to>from+.25 && label.from<to-.25);
 if(first<0)return {place:null,placeAt:.25,placeUntil:0};
 const label=labels[first], start=Math.max(from+.25,label.from);
 const limit=Math.min(to-.25,start+5.8);
 let end=label.to, text=label.text;
 for(let i=first+1;i<labels.length&&labels[i].from<=end+.001&&labels[i].from<limit&&end<limit;i++){
  const next=labels[i];
  if(!next.text.split(' · ').some(part=>altitudeText.test(part))){
   const nameOnly=filterAltitude(text,Infinity);
   if(!nameOnly)break;
   text=nameOnly;
  }
  end=next.to;
 }
 end=Math.min(limit,end);
 return {place:end>start?text:null,placeAt:start-from,placeUntil:end-from};
}
function labelAt(current,places,minAltitude){
 let best=2.5,name='';
 for(const p of places){const km=distance(current,p);if(km<best){best=km;name=p.name;}}
 const parts=[];if(name)parts.push(name);
 const height=Math.round(current.alt);
 if(finite(current.alt)&&height>minAltitude&&current.alt<=10000)parts.push(height+' m ö.h.');
 return parts.join(' · ');
}
function segment(s,fixes,places,{threshold=80,hold=3,minAltitude=altitudeLimit}={}){
 if(!finite(threshold)||threshold<0||threshold>180)throw Error('Ogiltig hastighetsgräns.');
 const speed=[],stops=[],inside=fixes.filter(f=>f.t>=s.start&&f.t<s.end);
 let holdUntil=-Infinity;
 for(let i=1;i<fixes.length;i++){
  const a=fixes[i-1],b=fixes[i],dt=(b.utc-a.utc)/1000,mediaDt=b.t-a.t;
  if(a.t>=s.end)break;
  if(b.t<=s.start-hold)continue;
  // Some cameras store GPS UTC in whole seconds while keeping precise video timestamps.
  const wholeSeconds=a.utc%1000===0&&b.utc%1000===0;
  if(dt<.7||dt>3||mediaDt<.7||mediaDt>3||Math.abs(dt-mediaDt)>(wholeSeconds?.999:.25)){holdUntil=-Infinity;continue;}
  const kph=distance(a,b)*3600/(wholeSeconds?mediaDt:dt);
  if(!finite(kph)||kph>180){holdUntil=-Infinity;continue;}
  if(kph<=3){
   const from=Math.max(s.start,a.t)-s.start,to=Math.min(s.end,b.t)-s.start;
   if(to>from){
    const last=stops.at(-1);
    if(last&&Math.abs(last.to-from)<.001)last.to=to;
    else stops.push({from,to});
   }
  }
  if(kph>=threshold)holdUntil=b.t+hold;
  const from=Math.max(s.start,a.t),to=Math.min(s.end,b.t,holdUntil);
  if(to>from)speed.push({from:from-s.start,to:to-s.start,speed:Math.round(kph),display:String(Math.round(kph))});
 }
 const labels=[];
 if(inside.length>1){
  const south=inside.reduce((v,p)=>Math.min(v,p.lat),90)-.025,north=inside.reduce((v,p)=>Math.max(v,p.lat),-90)+.025;
  const nearby=places.filter(p=>p&&typeof p.name==='string'&&finite(p.lon)&&p.lat>=south&&p.lat<=north);
  for(let i=1;i<inside.length;i++){
   const prev=inside[i-1],next=inside[i],gap=next.t-prev.t,dt=(next.utc-prev.utc)/1000;
   if(gap>3||dt<=0||Math.abs(dt-gap)>.25)continue;
   const text=labelAt(prev,nearby,minAltitude);
   if(!text)continue;
   const last=labels.at(-1),start=prev.t-s.start,end=next.t-s.start;
   if(last&&last.text===text&&Math.abs(last.to-start)<.001)last.to=end;
   else labels.push({from:start,to:end,text});
  }
 }
 return {speed,stops,labels,...captionForCut(labels,0,s.end-s.start),fixes:inside.length};
}
function trim(segment,from,to,minAltitude=altitudeLimit){
 const speed=(segment.speed||[]).flatMap(p=>{const a=Math.max(p.from,from),b=Math.min(p.to,to);return b>a?[{...p,from:a-from,to:b-from}]:[];});
 if(segment.labels){
  const labels=segment.labels.flatMap(label=>{
   const text=filterAltitude(label.text,minAltitude);
   return text?[{...label,text}]:[];
  });
  return {speed,...captionForCut(labels,from,to)};
 }
 const begin=segment.placeAt??.25,end=segment.placeUntil??Math.min(segment.end-segment.start-.25,begin+5.8);
 const placeAt=Math.max(0,begin-from),placeUntil=Math.min(to-from,end-from);
 return {speed,place:placeUntil>placeAt?filterAltitude(segment.place,minAltitude):null,placeAt,placeUntil};
}
module.exports={key,prepare,segment,trim,distance,filterAltitude,altitudeLimit};

// Masks use seconds in the original clip so they follow video trims, splits and moves.
function outsideMasks(start,end,masks){
 let cursor=start;
 const spans=[];
 for(const [a,b] of masks){
  if(b<=cursor)continue;
  if(a>=end)break;
  if(a>cursor)spans.push([cursor,a]);
  cursor=Math.max(cursor,b);
 }
 if(cursor<end)spans.push([cursor,end]);
 return spans;
}
function editMasks(state,clips,range,duration){
 const bad=()=>Object.assign(Error('Välj ett GPS-intervall inom den färdiga filmen.'),{status:400});
 if(!range||!Number.isFinite(range.from)||!Number.isFinite(range.to)||typeof range.hide!=='boolean'||!['all','speed','place'].includes(range.kind))throw bad();
 const from=Math.round(range.from*25)/25,to=Math.round(range.to*25)/25;
 if(from<0||to>duration+.00001||from>=to)throw bad();
 state.gpsMasks??={};
 for(const c of clips){
  if(c.omit)continue;
  const start=Math.round((Math.max(from,c.time)-c.time+c.from)*25)/25;
  const end=Math.round((Math.min(to,c.time+c.to-c.from)-c.time+c.from)*25)/25;
  if(end<=start)continue;
  const masks=state.gpsMasks[c.sourceId]??{};
  for(const kind of range.kind==='all'?['speed','place']:[range.kind]){
   const prior=masks[kind]||[];
   if(range.hide){
    const sorted=[...prior,[start,end]].sort((a,b)=>a[0]-b[0]),merged=[];
    for(const [a,b] of sorted){
     const last=merged.at(-1);
     if(last&&a<=last[1])last[1]=Math.max(last[1],b);
     else merged.push([a,b]);
    }
    masks[kind]=merged;
   }else{
    masks[kind]=prior.flatMap(([a,b])=>outsideMasks(a,b,[[start,end]]));
    if(!masks[kind].length)delete masks[kind];
   }
  }
  if(Object.keys(masks).length)state.gpsMasks[c.sourceId]=masks;
  else delete state.gpsMasks[c.sourceId];
 }
}
function applyMasks(overlay,masks,offset){
 if(!masks)return overlay;
 const visible=(from,to,kind)=>outsideMasks(offset+from,offset+to,masks[kind]||[]).map(([a,b])=>[a-offset,b-offset]);
 const result={...overlay};
 if(masks.speed)result.speed=overlay.speed.flatMap(p=>visible(p.from,p.to,'speed').map(([from,to])=>({...p,from,to})));
 if(masks.place&&overlay.place){
  result.placeWindows=visible(overlay.placeAt,overlay.placeUntil,'place');
  if(!result.placeWindows.length)result.place=null;
 }
 return result;
}
module.exports.editMasks=editMasks;
module.exports.applyMasks=applyMasks;

const placeDuration=5.8;
function placeName(text){
 const first=text?.split(' · ')[0].trim();
 return first&&!altitudeText.test(first)?first:null;
}

function schedulePlaces(clips,duration,masks){
 const scheduled=[];
 for(const clip of clips){
  const cue=clip.placeCue;
  if(!cue)continue;
  const previous=scheduled.at(-1),start=clip.time+cue.placeAt,observedUntil=clip.time+cue.placeUntil;
  const named=placeName(cue.place);
  if(named&&start<(previous?.to??0)-.00001&&placeName(previous?.text)===named)continue;
  const from=Math.max(start,previous?.to??0);
  const to=named?from+placeDuration:observedUntil;
  if(from>=observedUntil-.00001||to<=from+.00001||to>duration+.00001)continue;
  scheduled.push({from,to,text:cue.place});
 }
 let first=0;
 return clips.map(clip=>{
  const end=clip.time+clip.to-clip.from;
  while(first<scheduled.length&&scheduled[first].to<=clip.time+.00001)first++;
  const hidden=masks?.[clip.sourceId]?.place||[];
  const result=[];
  for(let i=first;i<scheduled.length&&scheduled[i].from<end-.00001;i++){
   const cue=scheduled[i];
   const start=Math.max(cue.from,clip.time)-clip.time+clip.from;
   const stop=Math.min(cue.to,end)-clip.time+clip.from;
   for(const [a,b] of outsideMasks(start,stop,hidden)){
    if(b>a+.00001)result.push({from:Number((a-clip.from).toFixed(6)),to:Number((b-clip.from).toFixed(6)),text:cue.text});
   }
  }
  return result;
 });
}
module.exports.schedulePlaces=schedulePlaces;

function filterGaugeWindows(clips){
 const filtered=clips.map(()=>[]);
 let window=[],end=0;
 function finish(){
  if(window.length&&end-window[0].start>=5-.00001){
   for(const {index,offset,point} of window){
    filtered[index].push({...point,gaugeStart:Number((window[0].start-offset).toFixed(6)),
     gaugeEnd:Number((end-offset).toFixed(6))});
   }
  }
  window=[];
 }
 for(const [index,clip] of clips.entries()){
  for(const point of clip.gpsOverlay.speed){
   const start=clip.time+point.from,stop=clip.time+point.to;
   if(start>end+.00001)finish();
   window.push({index,offset:clip.time,point,start});
   end=stop;
  }
 }
 finish();
 return filtered;
}
module.exports.filterGaugeWindows=filterGaugeWindows;



// Old projects may have only the measurements used by an earlier overlay.
function filterRecordedSpeed(points,threshold,hold=3){
 let holdUntil=-Infinity,lastEnd=-Infinity;
 return points.flatMap(point=>{
  if(!finite(point.from)||!finite(point.to)||point.to<=point.from||!finite(point.speed)||point.speed<0||point.speed>180)return [];
  if(point.from>lastEnd+.001)holdUntil=-Infinity;
  if(point.speed>=threshold)holdUntil=point.to+hold;
  lastEnd=point.to;
  const to=Math.min(point.to,holdUntil);
  return to>point.from?[{...point,to}]:[];
 });
}
module.exports.filterRecordedSpeed=filterRecordedSpeed;

return module.exports;})();
const gpsService=(function(){const module={exports:{}};
'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const overlays=(function(){const module={exports:{}};
'use strict';
// Derived solely from camera GPS fixes. No model guesses or network lookups.
const finite=Number.isFinite;
const altitudeText=/^(-?\d+(?:[.,]\d+)?)\s*m\s*ö\.h\.$/i;
const altitudeLimit=200;
function filterAltitude(text,limit=altitudeLimit){
 if(!text)return null;
 return text.split(/\s*·\s*/).filter(part=>{
  const match=altitudeText.exec(part);
  return !match||Number(match[1].replace(',','.'))>limit;
 }).join(' · ')||null;
}
const radians=x=>x*Math.PI/180;
function distance(a,b){
 const dlat=radians(b.lat-a.lat),dlon=radians(b.lon-a.lon);
 const h=Math.sin(dlat/2)**2+Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dlon/2)**2;
 return 6371*2*Math.atan2(Math.sqrt(Math.max(0,Math.min(1,h))),Math.sqrt(Math.max(0,1-h)));
}
function valid(f){return f&&finite(f.t)&&f.t>=0&&finite(f.lat)&&finite(f.lon)&&Math.abs(f.lat)<=90&&Math.abs(f.lon)<=180&&(f.lat!==0||f.lon!==0)&&finite(f.utc);}
function key(s){return JSON.stringify([s.index,s.sourceKey??null,s.start,s.end]);}
function prepare(fixes){return fixes.filter(valid).sort((a,b)=>a.t-b.t).filter((f,i,a)=>!i||f.t>a[i-1].t);}
// A caption is selected again when the editor trims or splits a clip.
function captionForCut(labels, from, to) {
 const first=labels.findIndex(label=>label.to>from+.25 && label.from<to-.25);
 if(first<0)return {place:null,placeAt:.25,placeUntil:0};
 const label=labels[first], start=Math.max(from+.25,label.from);
 const limit=Math.min(to-.25,start+5.8);
 let end=label.to, text=label.text;
 for(let i=first+1;i<labels.length&&labels[i].from<=end+.001&&labels[i].from<limit&&end<limit;i++){
  const next=labels[i];
  if(!next.text.split(' · ').some(part=>altitudeText.test(part))){
   const nameOnly=filterAltitude(text,Infinity);
   if(!nameOnly)break;
   text=nameOnly;
  }
  end=next.to;
 }
 end=Math.min(limit,end);
 return {place:end>start?text:null,placeAt:start-from,placeUntil:end-from};
}
function labelAt(current,places,minAltitude){
 let best=2.5,name='';
 for(const p of places){const km=distance(current,p);if(km<best){best=km;name=p.name;}}
 const parts=[];if(name)parts.push(name);
 const height=Math.round(current.alt);
 if(finite(current.alt)&&height>minAltitude&&current.alt<=10000)parts.push(height+' m ö.h.');
 return parts.join(' · ');
}
function segment(s,fixes,places,{threshold=80,hold=3,minAltitude=altitudeLimit}={}){
 if(!finite(threshold)||threshold<0||threshold>180)throw Error('Ogiltig hastighetsgräns.');
 const speed=[],stops=[],inside=fixes.filter(f=>f.t>=s.start&&f.t<s.end);
 let holdUntil=-Infinity;
 for(let i=1;i<fixes.length;i++){
  const a=fixes[i-1],b=fixes[i],dt=(b.utc-a.utc)/1000,mediaDt=b.t-a.t;
  if(a.t>=s.end)break;
  if(b.t<=s.start-hold)continue;
  // Some cameras store GPS UTC in whole seconds while keeping precise video timestamps.
  const wholeSeconds=a.utc%1000===0&&b.utc%1000===0;
  if(dt<.7||dt>3||mediaDt<.7||mediaDt>3||Math.abs(dt-mediaDt)>(wholeSeconds?.999:.25)){holdUntil=-Infinity;continue;}
  const kph=distance(a,b)*3600/(wholeSeconds?mediaDt:dt);
  if(!finite(kph)||kph>180){holdUntil=-Infinity;continue;}
  if(kph<=3){
   const from=Math.max(s.start,a.t)-s.start,to=Math.min(s.end,b.t)-s.start;
   if(to>from){
    const last=stops.at(-1);
    if(last&&Math.abs(last.to-from)<.001)last.to=to;
    else stops.push({from,to});
   }
  }
  if(kph>=threshold)holdUntil=b.t+hold;
  const from=Math.max(s.start,a.t),to=Math.min(s.end,b.t,holdUntil);
  if(to>from)speed.push({from:from-s.start,to:to-s.start,speed:Math.round(kph),display:String(Math.round(kph))});
 }
 const labels=[];
 if(inside.length>1){
  const south=inside.reduce((v,p)=>Math.min(v,p.lat),90)-.025,north=inside.reduce((v,p)=>Math.max(v,p.lat),-90)+.025;
  const nearby=places.filter(p=>p&&typeof p.name==='string'&&finite(p.lon)&&p.lat>=south&&p.lat<=north);
  for(let i=1;i<inside.length;i++){
   const prev=inside[i-1],next=inside[i],gap=next.t-prev.t,dt=(next.utc-prev.utc)/1000;
   if(gap>3||dt<=0||Math.abs(dt-gap)>.25)continue;
   const text=labelAt(prev,nearby,minAltitude);
   if(!text)continue;
   const last=labels.at(-1),start=prev.t-s.start,end=next.t-s.start;
   if(last&&last.text===text&&Math.abs(last.to-start)<.001)last.to=end;
   else labels.push({from:start,to:end,text});
  }
 }
 return {speed,stops,labels,...captionForCut(labels,0,s.end-s.start),fixes:inside.length};
}
function trim(segment,from,to,minAltitude=altitudeLimit){
 const speed=(segment.speed||[]).flatMap(p=>{const a=Math.max(p.from,from),b=Math.min(p.to,to);return b>a?[{...p,from:a-from,to:b-from}]:[];});
 if(segment.labels){
  const labels=segment.labels.flatMap(label=>{
   const text=filterAltitude(label.text,minAltitude);
   return text?[{...label,text}]:[];
  });
  return {speed,...captionForCut(labels,from,to)};
 }
 const begin=segment.placeAt??.25,end=segment.placeUntil??Math.min(segment.end-segment.start-.25,begin+5.8);
 const placeAt=Math.max(0,begin-from),placeUntil=Math.min(to-from,end-from);
 return {speed,place:placeUntil>placeAt?filterAltitude(segment.place,minAltitude):null,placeAt,placeUntil};
}
module.exports={key,prepare,segment,trim,distance,filterAltitude,altitudeLimit};

// Masks use seconds in the original clip so they follow video trims, splits and moves.
function outsideMasks(start,end,masks){
 let cursor=start;
 const spans=[];
 for(const [a,b] of masks){
  if(b<=cursor)continue;
  if(a>=end)break;
  if(a>cursor)spans.push([cursor,a]);
  cursor=Math.max(cursor,b);
 }
 if(cursor<end)spans.push([cursor,end]);
 return spans;
}
function editMasks(state,clips,range,duration){
 const bad=()=>Object.assign(Error('Välj ett GPS-intervall inom den färdiga filmen.'),{status:400});
 if(!range||!Number.isFinite(range.from)||!Number.isFinite(range.to)||typeof range.hide!=='boolean'||!['all','speed','place'].includes(range.kind))throw bad();
 const from=Math.round(range.from*25)/25,to=Math.round(range.to*25)/25;
 if(from<0||to>duration+.00001||from>=to)throw bad();
 state.gpsMasks??={};
 for(const c of clips){
  if(c.omit)continue;
  const start=Math.round((Math.max(from,c.time)-c.time+c.from)*25)/25;
  const end=Math.round((Math.min(to,c.time+c.to-c.from)-c.time+c.from)*25)/25;
  if(end<=start)continue;
  const masks=state.gpsMasks[c.sourceId]??{};
  for(const kind of range.kind==='all'?['speed','place']:[range.kind]){
   const prior=masks[kind]||[];
   if(range.hide){
    const sorted=[...prior,[start,end]].sort((a,b)=>a[0]-b[0]),merged=[];
    for(const [a,b] of sorted){
     const last=merged.at(-1);
     if(last&&a<=last[1])last[1]=Math.max(last[1],b);
     else merged.push([a,b]);
    }
    masks[kind]=merged;
   }else{
    masks[kind]=prior.flatMap(([a,b])=>outsideMasks(a,b,[[start,end]]));
    if(!masks[kind].length)delete masks[kind];
   }
  }
  if(Object.keys(masks).length)state.gpsMasks[c.sourceId]=masks;
  else delete state.gpsMasks[c.sourceId];
 }
}
function applyMasks(overlay,masks,offset){
 if(!masks)return overlay;
 const visible=(from,to,kind)=>outsideMasks(offset+from,offset+to,masks[kind]||[]).map(([a,b])=>[a-offset,b-offset]);
 const result={...overlay};
 if(masks.speed)result.speed=overlay.speed.flatMap(p=>visible(p.from,p.to,'speed').map(([from,to])=>({...p,from,to})));
 if(masks.place&&overlay.place){
  result.placeWindows=visible(overlay.placeAt,overlay.placeUntil,'place');
  if(!result.placeWindows.length)result.place=null;
 }
 return result;
}
module.exports.editMasks=editMasks;
module.exports.applyMasks=applyMasks;

const placeDuration=5.8;
function placeName(text){
 const first=text?.split(' · ')[0].trim();
 return first&&!altitudeText.test(first)?first:null;
}

function schedulePlaces(clips,duration,masks){
 const scheduled=[];
 for(const clip of clips){
  const cue=clip.placeCue;
  if(!cue)continue;
  const previous=scheduled.at(-1),start=clip.time+cue.placeAt,observedUntil=clip.time+cue.placeUntil;
  const named=placeName(cue.place);
  if(named&&start<(previous?.to??0)-.00001&&placeName(previous?.text)===named)continue;
  const from=Math.max(start,previous?.to??0);
  const to=named?from+placeDuration:observedUntil;
  if(from>=observedUntil-.00001||to<=from+.00001||to>duration+.00001)continue;
  scheduled.push({from,to,text:cue.place});
 }
 let first=0;
 return clips.map(clip=>{
  const end=clip.time+clip.to-clip.from;
  while(first<scheduled.length&&scheduled[first].to<=clip.time+.00001)first++;
  const hidden=masks?.[clip.sourceId]?.place||[];
  const result=[];
  for(let i=first;i<scheduled.length&&scheduled[i].from<end-.00001;i++){
   const cue=scheduled[i];
   const start=Math.max(cue.from,clip.time)-clip.time+clip.from;
   const stop=Math.min(cue.to,end)-clip.time+clip.from;
   for(const [a,b] of outsideMasks(start,stop,hidden)){
    if(b>a+.00001)result.push({from:Number((a-clip.from).toFixed(6)),to:Number((b-clip.from).toFixed(6)),text:cue.text});
   }
  }
  return result;
 });
}
module.exports.schedulePlaces=schedulePlaces;

function filterGaugeWindows(clips){
 const filtered=clips.map(()=>[]);
 let window=[],end=0;
 function finish(){
  if(window.length&&end-window[0].start>=5-.00001){
   for(const {index,offset,point} of window){
    filtered[index].push({...point,gaugeStart:Number((window[0].start-offset).toFixed(6)),
     gaugeEnd:Number((end-offset).toFixed(6))});
   }
  }
  window=[];
 }
 for(const [index,clip] of clips.entries()){
  for(const point of clip.gpsOverlay.speed){
   const start=clip.time+point.from,stop=clip.time+point.to;
   if(start>end+.00001)finish();
   window.push({index,offset:clip.time,point,start});
   end=stop;
  }
 }
 finish();
 return filtered;
}
module.exports.filterGaugeWindows=filterGaugeWindows;



// Old projects may have only the measurements used by an earlier overlay.
function filterRecordedSpeed(points,threshold,hold=3){
 let holdUntil=-Infinity,lastEnd=-Infinity;
 return points.flatMap(point=>{
  if(!finite(point.from)||!finite(point.to)||point.to<=point.from||!finite(point.speed)||point.speed<0||point.speed>180)return [];
  if(point.from>lastEnd+.001)holdUntil=-Infinity;
  if(point.speed>=threshold)holdUntil=point.to+hold;
  lastEnd=point.to;
  const to=Math.min(point.to,holdUntil);
  return to>point.from?[{...point,to}]:[];
 });
}
module.exports.filterRecordedSpeed=filterRecordedSpeed;

return module.exports;})();
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const services=new Map();

module.exports=function gpsService({root,codeRoot}){
 const key=path.resolve(root);
 if(services.has(key))return services.get(key);
 const dir=path.join(root,'tmp','gps-sources-v1');
 let context=null,queue=Promise.resolve();
 let status={state:'idle',done:0,total:0,withGps:0,errors:[],message:'Väntar på projektets källfiler.'};

 async function bounded(work,ms){
  let timer;
  try{return await Promise.race([work,new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Object.assign(Error('GPS-läsningen överskred tidsgränsen.'),{code:'GPS_READ_TIMEOUT'})),ms);
  })]);}finally{clearTimeout(timer);}
 }
 async function readSource(source,force){
  const before=await bounded(fs.stat(source.file),45000);
  const stamp=stat=>[stat.size,stat.mtimeMs,stat.ctimeMs];
  const signature=digest([source.file,stamp(before)]);
  const cache=path.join(dir,signature+'.json');
  if(!force){
   try{
    const found=JSON.parse(await fs.readFile(cache,'utf8'));
    if(found.signature===signature&&Array.isArray(found.fixes))return found;
   }catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  }
  const reader=require(path.join(codeRoot,'telemetri.cjs'));
  const limit=Math.min(900000,Math.max(180000,Math.ceil((Number(source.duration)||150)*3000)));
  const run=(cmd,args,opts)=>execFile(cmd,args,{...opts,timeout:limit,killSignal:'SIGKILL'});
  const fixes=overlays.prepare(await bounded(reader.readFixes(run,path.join(codeRoot,'verktyg','exiftool-master','exiftool'),source.file),limit));
  if(digest(stamp(await bounded(fs.stat(source.file),45000)))!==digest(stamp(before)))throw Error('Källfilen ändrades under GPS-läsningen.');
  const result={signature,fixes};
  const pending=cache+'.'+randomUUID()+'.tmp';
  try{
   await fs.writeFile(pending,JSON.stringify(result),{flag:'wx',mode:0o600});
   await fs.rename(pending,cache);
  }finally{await fs.rm(pending,{force:true});}
  return result;
 }
 async function collect(job,sources,force){
  if(context!==job)return;
  await fs.mkdir(dir,{recursive:true});
  try{job.places=await bounded(require(path.join(codeRoot,'telemetri.cjs')).loadPlaces(codeRoot),45000);}
  catch{job.places=[];}
  if(!Array.isArray(job.places))job.places=[];
  for(const [index,source] of sources.entries()){
   if(context!==job)return;
   try{
    const result=await readSource(source,force);
    if(context!==job)return;
    job.byIndex.set(index,{...result,sourceKey:source.sourceKey});
    if(result.fixes.length)job.report.withGps++;
   }catch(error){
    if(context!==job)return;
    job.report.errors.push({sourceName:path.basename(source.file||String(index)),code:error.code||null,message:String(error.message).slice(0,350)});
   }
   job.report.done++;
   job.report.message='GPS läst för '+job.report.done+' av '+sources.length+' källfiler.';
  }
  if(context!==job)return;
  job.version=digest([job.places,...[...job.byIndex].map(([index,r])=>[index,r.signature,digest(r.fixes)])]);
  job.report.state=job.report.withGps?'ready':job.report.errors.length===sources.length&&sources.length?'failed':'no-data';
  job.report.message='GPS hittades i '+job.report.withGps+' av '+sources.length+' källfiler.'+(job.report.errors.length?' Se läsfelen nedan.':'');
  if(!job.places.length&&job.report.withGps)job.report.message+=' Ortslistan saknas.';
 }
 function ensure(sources,{force=false,verify=false}={}){
  const identity=digest(sources.map(s=>[s.file,s.sourceKey??null,s.duration]));
  if(context?.identity===identity&&((!force&&!verify)||status.state==='running'))return queue;
  status={state:'running',done:0,total:sources.length,withGps:0,errors:[],message:'Läser GPS från källfilmerna…'};
  const job={identity,report:status,byIndex:new Map(),places:[],derived:new Map(),clipPlaces:new Map(),version:null,threshold:null};
  context=job;
  queue=queue.then(()=>collect(job,sources,force)).catch(error=>{
   if(context===job){status.state='failed';status.message='GPS kunde inte läsas: '+String(error.message).slice(0,350);}
  });
  return queue;
 }
 function view(threshold,hold=3,minAltitude=overlays.altitudeLimit,peers=[]){
  const job=context;
  if(!job?.version)return null;
  const peerKey=JSON.stringify(peers);
  if(job.threshold!==threshold||job.hold!==hold||job.minAltitude!==minAltitude||job.peerKey!==peerKey){
   job.derived=new Map();job.clipPlaces=new Map();job.borrowed=new Map();
   job.threshold=threshold;job.hold=hold;job.minAltitude=minAltitude;job.peerKey=peerKey;
  }
  const derived=job.derived;
  const peerByIndex=new Map(peers),borrowed=job.borrowed;
  function fixesFor(original){
   const own=job.byIndex.get(original.index);
   if(own?.sourceKey!==original.sourceKey)return [];
   if(own?.fixes.length)return own.fixes;
   if(!borrowed.has(original.index)){
    const fixes=(peerByIndex.get(original.index)??[]).flatMap(({index,offset})=>
     (job.byIndex.get(index)?.fixes??[]).map(fix=>({...fix,t:fix.t+offset})));
    borrowed.set(original.index,overlays.prepare(fixes));
   }
   return borrowed.get(original.index);
  }
  return {
   version:job.report.withGps?job.version+'-'+threshold+'-'+hold+'-'+minAltitude+'-'+digest(peers):null,
   nearbyPlace(original,from,to){
    const fixes=fixesFor(original);
    if(!fixes.length)return null;
    const start=original.start+from,end=original.start+to,midpoint=(start+end)/2;
    const k=JSON.stringify([original.index,start,end]);
    if(job.clipPlaces.has(k))return job.clipPlaces.get(k);
    let point;
    for(const fix of fixes){
     if(fix.t<start)continue;
     if(fix.t>=end)break;
     if(!point||Math.abs(fix.t-midpoint)<Math.abs(point.t-midpoint))point=fix;
     if(fix.t>=midpoint)break;
    }
    let nearest=null,maxKm=15;
    if(point)for(const place of job.places){
     if(!place.name||Math.abs(point.lat-place.lat)>.14)continue;
     const km=overlays.distance(point,place);
     if(km<=maxKm){nearest=place.name;maxKm=km;}
    }
    job.clipPlaces.set(k,nearest?(maxKm>2.5?'Nära ':'')+nearest:null);
    return job.clipPlaces.get(k);
   },
   fixesFor,
   segment(original){
    const fixes=fixesFor(original);
    if(!fixes.length)return null;
    const k=overlays.key(original);
    if(!derived.has(k))derived.set(k,overlays.segment(original,fixes,job.places,{threshold,hold,minAltitude}));
    return derived.get(k);
   }
  };
 }
 const service={ensure,view,status:()=>({...status,version:context?.version??null})};
 services.set(key,service);return service;
};

return module.exports;})();
const gpsThreshold=(function(){const module={exports:{}};
'use strict';
// Used by both the film-instructions form and the server. Later project
// additions take precedence over a threshold copied from a shared profile.
function gpsDisplayThreshold(text,fallback=80){
 let threshold=fallback;
 for(const line of String(text||'').split(/[\n;]+/)){
  const matches=line.matchAll(/\b(?:hasti(?:g)?het(?:s?[ -]?mätar(?:e|en)|en)?|fartmätar(?:e|en)|visa (?:gps[- ]?)?fart(?:en)?)[^.!?\n]{0,100}?(?<!\p{L})(?:i?från(?: och med)?|vid|minst|över)\s+(\d{1,3}(?:[.,]\d+)?)(?:\s*km(?:\s*\/\s*h)?\b|\s+och\s+uppåt\b)/giu);
  for(const match of matches){
   const value=Number(match[1].replace(',','.'));
   if(value>=0&&value<=180)threshold=value;
  }
 }
 return threshold;
}
// A later project instruction takes precedence over the shared profile.
gpsDisplayThreshold.styleLine=function(line){
 const value=line.trim().replace(/^(?:[-*•]\s+|(?:visa|använd)\s+(?:en\s+)?)/i,'').replace(/[.!]$/,'').trim();
 if(/^(?:BMW[ -]?(?:hastighets)?mätar(?:e|en)|Mätarstil\s*:\s*BMW(?:-stil)?)$/i.test(value))return 'bmw';
 if(/^(?:standard[ -]?mätar(?:e|en)|vanlig(?:a)?\s+mätar(?:e|en)|Mätarstil\s*:\s*(?:Klassisk|Standardmätare))$/i.test(value))return 'classic';
 return null;
};
gpsDisplayThreshold.style=function(text){
 let style='classic';
 for(const line of String(text||'').split(/[\n;.!]+/)){
  style=gpsDisplayThreshold.styleLine(line)??style;
 }
 return style;
};
gpsDisplayThreshold.channelIntro=function(text){
 const value={enabled:false,riders:'',place:'',date:''};
 const names={'bra grus-intro':'enabled','introåkare':'riders','introplats':'place','introdatum':'date'};
 for(const line of String(text||'').split('\n')){
  const match=line.match(/^\s*(Bra Grus-intro|Introåkare|Introplats|Introdatum)\s*:\s*(.*?)\s*$/i);
  if(!match)continue;
  const key=names[match[1].toLowerCase()];
  value[key]=key==='enabled'?/^på\.?$/i.test(match[2]):match[2];
 }
 return value;
};
gpsDisplayThreshold.channelOutro=function(text){
 let enabled=false;
 for(const line of String(text||'').split('\n')){
  const setting=line.match(/^\s*Reklamfilm som avslut\s*:\s*(På|Av)\.?\s*$/i);
  if(setting)enabled=/^på$/i.test(setting[1]);
 }
 return enabled;
};
gpsDisplayThreshold.motorcycleAudio=function(text){
 const settings=String(text||'').match(/^\s*Ljudprofil[ \t]*:[ \t]*(?:Motorcykel|Standard)\.?[ \t]*$/gim);
 return /motorcykel\.?$/i.test(settings?.at(-1)?.trim()||'');
};
gpsDisplayThreshold.dolby=function(text){
 let enabled=false;
 for(const sentence of String(text||'').split(/[\n;.!]+/)){
  if(/\bdolby digital\b|\bexport(?:era)?\s+med\s*dolby\b/i.test(sentence))
   enabled=!/\b(?:inget|ingen|utan|avaktivera|stäng av)\s+dolby(?: digital)?\b/i.test(sentence);
  if(/\bexport(?:era)?\s+utan\s+dolby\b/i.test(sentence))enabled=false;
 }
 return enabled;
};
if(typeof module!=='undefined'&&module.exports)module.exports=gpsDisplayThreshold;

return module.exports;})();
const read = async file => JSON.parse(await fs.readFile(file,'utf8'));

const personMusicPattern=/\b(?:människ(?:a|an|or|orna)|männinsk(?:a|an|or|orna)|person(?:en|er|erna)?|fotgängare(?:n)?|folk)\b/i;
const musicPatterns={
  calm:/rofull|stillsam|(?:lugn|lungn)\S*\s+(?:part|avsnitt|del|sträck|körning|tempo|sekvens|väg)/i,
  scenic:/utsikt(?:s?stopp|s(?:plats|punkt|vy))|panorama|rastplats med utsikt|vidsträckt utsikt/i,
  straight:/raksträck|rak(?:a)? (?:väg|landsväg|motorväg|parti|sträcka)|vägen (?:är|går) rakt/i
};
function musicCriteria(text){
  const criteria=Object.keys(musicPatterns).filter(kind=>musicPatterns[kind].test(text));
  if(personMusicPattern.test(text))criteria.push('person');
  return criteria;
}
function musicEvidence(record,criteria,length){
  const observed=record.observations||'';
  return criteria.some(kind=>{
    if(kind==='stop'||kind==='person')return false;
    if(kind==='calm'&&record.calm===true)return true;
    if(kind==='straight'&&length<12)return false;
    return musicPatterns[kind].test(observed);
  });
}

function musicRanges(record,criteria,from,to){
  if(to-from>=3&&musicEvidence(record,criteria,to-from))return [{from,to}];
  if(!criteria.includes('person'))return [];
  const ranges=[];
  for(const sample of record.personSamples??[]){
    if(sample.time<from||sample.time>=to)continue;
    const start=Math.max(from,sample.from),end=Math.min(to,sample.to);
    const previous=ranges.at(-1);
    if(previous&&start<=previous.to+.001)previous.to=Math.max(previous.to,end);
    else ranges.push({from:start,to:end});
  }
  return ranges.filter(range=>range.to-range.from>=.199999);
}

module.exports = function timeline(root, codeRoot=root) {
  const run = path.join(root,'tmp','alperna-app-run');
  const editFile = path.join(run,'timeline-edits.json');
  const gps=gpsService({root,codeRoot});
  const lock = editFile + '.lock';

  async function loadEdits(){
    try{return await read(editFile);}
    catch(error){if(error.code!=='ENOENT')throw error;return {revision:0,edits:{}};}
  }

  const rearFields=['order','edits','pieces','gpsMasks','clipNames','titles','transitions','musicOverride','musicIntro','musicParts','rearMoved'];

  async function gpsView(state,inventory){
    if(gps.status().state!=='ready')return gps.view(state.threshold,state.speedHold,state.minAltitude);
    inventory??=await sources(state);
    const mix=require('./dialog.cjs').createAutoEditor.cameraMix;
    const settings=await mix.cameraSettings(root,inventory);
    return gps.view(state.threshold,state.speedHold,state.minAltitude,mix.gpsPeers(settings,inventory));
  }

  async function rearTimeline(state){
    const inventory=await sources(state);
    const mix=require('./dialog.cjs').createAutoEditor.cameraMix;
    const settings=await mix.cameraSettings(root,inventory);
    const plan=[...state.film.plan,...(state.imports?.plan??[])];
    const visible=[...state.visible,...(state.imports?.review??[])];
    const originals=visible.filter((clip,i)=>settings.count===2&&mix.sourceRole(settings,inventory[plan[i].index])==='rear').map(clip=>clip.id);
    const eligible=new Set(originals),draft=state.rearTimeline??{};
    const order=(draft.order??[]).filter(id=>eligible.has(draft.pieces?.[id]?.sourceId??id));
    const present=new Set(order.map(id=>draft.pieces?.[id]?.sourceId??id));
    order.push(...originals.filter(id=>!present.has(id)));
    return {...state,...Object.fromEntries(rearFields.map(key=>[key,draft[key]])),
      order,edits:draft.edits??{},aiReview:undefined,channelIntro:undefined,channelOutro:false};
  }

  async function load(withDisplay=true) {
    const [film,review,saved] = await Promise.all([
      read(path.join(run,'filmplan.json')),
      read(path.join(root,'review-project.json')),
      loadEdits(),
    ]);
    const visible = review.clips.filter(clip=>!clip.excluded);
    if (visible.length !== film.plan.length || visible.some((clip,i) =>
        clip.start !== film.plan[i].start || clip.end !== film.plan[i].end ||
        clip.timeline !== film.plan[i].filmTime)) throw new Error('Klippplanen och klippgranskningen behöver synkas.');
    const data={film,visible,...saved};
    // Recover exact before/after ranges only when an older AI result still matches.
    if(!data.aiReview){try{const ai=await read(path.join(root,'auto-edit.json'));if(ai.state==='ready'&&ai.revision===saved.revision&&saved.undo?.length&&Array.isArray(ai.assessments)){
     const before=compile({...data,...saved.undo.at(-1)}).clips,after=compile(data).clips;
     data.aiReview={revision:ai.revision,targetSeconds:ai.minutes?ai.minutes*60:ai.targetSeconds,records:ai.assessments.flatMap(a=>{const b=before.find(c=>c.id===a.clipId),c=after.find(c=>c.id===a.clipId);return b&&c?[{sourceId:c.sourceId,mediaIndex:c.mediaIndex,sourceKey:c.sourceKey,first:b.from,last:b.to,from:c.from,to:c.to,omit:c.omit,reason:a.reason||'',observations:a.observations||''}]:[];})};
    }}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}}
    if(withDisplay){
      const selectedLoop=await read(path.join(root,'music-loop.json')).catch(error=>{
        if(error.code==='ENOENT')return null;
        throw error;
      });
      data.musicLoopId=selectedLoop?.id;
      let rules='';
      try{rules=await fs.readFile(path.join(root,'redigeringsregister.txt'),'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
      data.registerMusic=undefined;
      data.musicCriteria=[];
      for(const sentence of rules.split(/[\n;.!]+/)){
        if(/\b(?:bara|endast)\s+(?:motorljud|originalljud)|\b(?:ingen|utan|undvik)\s+musik|\b(?:spela|lägg|sätt)\s+inte\b.*\bmusik\b/i.test(sentence)){
          data.registerMusic=false;
          data.musicCriteria=[];
          continue;
        }
        const criteria=musicCriteria(sentence);
        if(/\b(?:stannar|står still(?:a)?|stillastående|motorcykelstopp|mc[- ]?stopp|vid (?:varje )?stopp)\b/i.test(sentence))criteria.push('stop');
        if(/\bmusik\b/i.test(sentence)&&criteria.length){
          data.registerMusic=true;
          data.musicCriteria=[...new Set([...data.musicCriteria,...criteria])];
        }
      }
      data.windReduction=false;
      data.dolbyDigital=gpsThreshold.dolby(rules);
      for(const sentence of rules.split(/[\n;.!]+/)){
        if(/\b(?:vinddämpning|vindbrus(?:et)?)\b/i.test(sentence))
          data.windReduction=!/\b(?:ingen|utan|avaktivera|stäng av)\s+vinddämpning\b|\bdämpa inte vindbrus(?:et)?\b/i.test(sentence);

      }
      data.fastExport=false;
      for(const sentence of rules.split(/[\n;.!]+/)){
        if(/^(?:använd )?(?:standardexport|standard export|mjukvarukodning)$/i.test(sentence.trim()))data.fastExport=false;
        if(/^(?:använd )?(?:snabb export|hårdvarukodning)$/i.test(sentence.trim()))data.fastExport=true;
      }
      const intro=gpsThreshold.channelIntro(rules);
      data.channelOutro=gpsThreshold.channelOutro(rules);
      data.motorcycleAudio=gpsThreshold.motorcycleAudio(rules);
      if(intro.enabled&&intro.riders&&intro.place&&intro.date)data.channelIntro={riders:intro.riders,place:intro.place,date:intro.date,designRevision:3};
      data.ruleThreshold=gpsThreshold(rules,null);
      data.gaugeStyle=gpsThreshold.style(rules);
      data.threshold=data.ruleThreshold??80;
      data.speedHold=6;
      data.autoGps=await gpsView(data);
    }
    return data;
  }

  function entries({visible,order,pieces={},imports}) {
    visible=[...visible,...(imports?.review||[])];
    const byId = new Map(visible.map((clip,i)=>[clip.id,i]));
    return (order ?? visible.map(clip=>clip.id)).map(id=>{
      const piece=pieces[id];
      return {id,index:byId.get(piece?.sourceId ?? id),first:piece?.first,last:piece?.last};
    });
  }

  function displayGps(state,original,sourceId,from,to){
      const automatic=state.autoGps?.segment(original);
      const measured=automatic??state.gps?.[gpsOverlays.key(original)];
      let segment=measured?{...original,...measured}:original;
      if(!automatic && state.ruleThreshold!=null)segment={...segment,speed:gpsOverlays.filterRecordedSpeed(segment.speed,state.ruleThreshold,state.speedHold)};
      const speed = segment.speed.flatMap(point => {
        const first = Math.max(point.from,from);
        const last = Math.min(point.to,to);
        return last > first ? [{...point,from:first-from,to:last-from}] : [];
      });
      const placeFrom = segment.placeAt ?? .25;
      const placeAt = Math.max(.25,placeFrom-from);
      const place = segment.place && placeFrom+5.8>from && placeAt<to-from-.25 ? gpsOverlays.filterAltitude(segment.place,state.minAltitude) : null;
      const originalOverlay=measured?gpsOverlays.trim(segment,from,to,state.minAltitude):{
        speed:state.ruleThreshold!=null||speed.some(point=>point.speed>=90)?speed:[],place,placeAt,placeUntil:Math.min(to-from-.25,placeAt+5.8)
      };
      const overlay=gpsOverlays.applyMasks(originalOverlay,state.gpsMasks?.[sourceId],from);
      if(state.gaugeStyle==='bmw'&&overlay.speed.length){overlay.gaugeStyle='bmw';overlay.gaugeRevision=6;}
      let placeCue=originalOverlay.place?originalOverlay:null;
      if(!placeCue){
        const label=(segment.labels??(segment.place?[{from:placeFrom,to:segment.placeUntil??placeFrom+5.8,text:segment.place}]:[]))
          .find(item=>item.from<to&&item.to>from&&gpsOverlays.filterAltitude(item.text,state.minAltitude));
        if(label)placeCue={place:gpsOverlays.filterAltitude(label.text,state.minAltitude),
          placeAt:Math.max(0,label.from-from),placeUntil:Math.min(to,label.to)-from};
      }
      return {segment,overlay,placeCue};
  }

  function gpsPlaceName(segment,from,to){
    const labels=segment.labels??(segment.place?[{
      from:segment.placeAt??.25,to:segment.placeUntil??(segment.placeAt??.25)+5.8,text:segment.place,
    }]:[]);
    for(const label of labels){
      if(label.from>=to||label.to<=from)continue;
      const name=label.text.split(' · ')[0].trim();
      if(name&&!/^-?\d+(?:[.,]\d+)?\s*m\s*ö\.h\./i.test(name))return name;
    }
  }

  function cutTransitions(entries,clips,plan,duration){
    const cuts=new Map();
    for(let i=0;i<=clips.length;i++){
      const left=clips[i-1]??null,right=clips[i]??null;
      cuts.set(JSON.stringify([left?.id??null,right?.id??null]),{i,left,right});
    }
    return (entries??[]).flatMap(entry=>{
      const match=cuts.get(JSON.stringify([entry.left,entry.right]));
      if(!match)return [];
      const {i,left,right}=match;
      const limit=clip=>clip?(clip.to-clip.from)/2:Infinity;
      const seconds=Math.min(entry.duration/(left&&right?2:1),limit(left),limit(right));
      if(seconds<.039)return [];
      const time=right?.time??duration;
      const attach=(index,direction,start)=>{
        const segment=plan[index];
        (segment.edgeFades??=[]).push({direction,start,duration:seconds,color:entry.color,audio:entry.audio});
      };
      if(left)attach(i-1,'out',left.to-left.from-seconds);
      if(right)attach(i,'in',0);
      return [{...entry,time,from:left?time-seconds:time,to:right?time+seconds:time}];
    });
  }

  function compile(state,withLocations=false) {
    const edits=state.edits,visible=[...state.visible,...(state.imports?.review||[])],film={...state.film,plan:[...state.film.plan,...(state.imports?.plan||[])]};
    const plan = [];
    const clips = [];
    const mapping = [];
    const activeClips=[],placeInputs=[];
    let duration = 0;
    for (const entry of entries(state)) {
      const {id,index}=entry;
      const angle=state.pieces?.[id]?.angle;
      const rotationDegrees=state.pieces?.[id]?.rotationDegrees;
      const rearHome=state.pieces?.[id]?.rearHome;
      const original=film.plan[index];
      const clip = visible[index];
      const length = Math.round((original.end-original.start)*25)/25;
      const first=entry.first ?? 0;
      const last=entry.last ?? length;
      const edit = edits[id];
      const from = edit?.from ?? first;
      const to = edit?.to ?? last;
      const moved=Boolean(state.rearMoved?.[id]);
      const omit = moved||(edit?.omit ?? false);
      clips.push({id,mediaIndex:original.index,sourceKey:original.sourceKey,sourceId:clip.id,scene:clip.scene,place:clip.place,sourceStart:clip.start,clipName:state.clipNames?.[id],
        length,first,last,from,to,omit,time:duration,...(angle?{angle}:{}),...(rotationDegrees!==undefined?{rotationDegrees}:{}),
        ...(rearHome!==undefined?{rearHome}:{})});
      if (!omit) mapping.push({first:original.filmTime+from,last:original.filmTime+to,time:duration});
      if (omit){
        if(moved)duration=Math.round((duration+to-from)*25)/25;
        if(withLocations){
          const recorded=state.autoGps?.segment(original)??state.gps?.[gpsOverlays.key(original)]??original;
          clips.at(-1).gpsPlaceName=gpsPlaceName(recorded,from,to)??state.autoGps?.nearbyPlace(original,from,to);
        }
        continue;
      }
      const {segment,overlay,placeCue}=displayGps(state,original,clip.id,from,to);
      if(withLocations)clips.at(-1).gpsPlaceName=gpsPlaceName(segment,from,to)??state.autoGps?.nearbyPlace(original,from,to);
      plan.push({...segment,start:segment.start+from,end:segment.start+to,filmTime:duration,reuse:false,...overlay,...(angle?{angle}:{}),...(rotationDegrees?{rotationDegrees}:{})});
      const active=clips.at(-1);
      active.gpsOverlay=overlay;
      if(state.musicCriteria?.includes('stop')&&segment.stops?.length)
        active.musicStops=segment.stops.flatMap(stop=>{
          const start=Math.max(from,stop.from),end=Math.min(to,stop.to);
          return end>start?[{start:duration+start-from,end:duration+end-from}]:[];
        });
      activeClips.push(active);
      placeInputs.push({sourceId:clip.id,from,to,time:duration,placeCue});
      duration = Math.round((duration+to-from)*25)/25;
    }
    const timedSpeed=gpsOverlays.filterGaugeWindows(activeClips);
    for(const [i,speed] of timedSpeed.entries()){
      if(activeClips[i].gpsOverlay.speed.length)activeClips[i].gpsOverlay.gaugeSpeed=speed;
      plan[i].speed=speed;
    }
    const timedPlaces=gpsOverlays.schedulePlaces(placeInputs,duration,state.gpsMasks);
    for(const [i,captions] of timedPlaces.entries()){
      const overlay=activeClips[i].gpsOverlay;
      if(!overlay.place&&!captions.length)continue;
      const first=captions[0];
      const fields={place:first?.text??null,placeAt:first?.from??0,placeUntil:first?.to??0,
        placeWindows:captions.filter(c=>c.text===first?.text).map(c=>[c.from,c.to]),placeCaptions:captions};
      Object.assign(overlay,fields);
      Object.assign(plan[i],fields);
    }
    const retime = value => {
      const match=mapping.find(item=>value>=item.first && value<item.last);
      if (match) return match.time+value-match.first;
      const next=mapping.reduce((best,item)=>item.first>=value && (!best || item.first<best.first) ? item : best,null);
      return next?.time ?? duration;
    };
    const transitions=state.transitions?.length?cutTransitions(state.transitions,activeClips,plan,duration):[];
    return {film:{...film,plan},clips,duration,retime,transitions};
  }

  async function prepareGps(wait=false){
    let state=await load();
    let task=gps.ensure(await sources(state));
    if(wait){
      const revision=state.revision;
      for(;;){
        await task;
        state=await load();
        if(state.revision!==revision)throw Object.assign(Error('Tidslinjen ändrades medan GPS lästes. Försök igen.'),{status:409});
        const latest=gps.ensure(await sources(state));
        if(latest===task)break;
        task=latest;
      }
    }
    state.autoGps=await gpsView(state,await sources(state));
    return state;
  }
  function musicCue(setting,clips,duration,music){
    let start=0,end=duration;
    const placed=Number.isFinite(setting.time);
    if(placed){
      start=setting.time;
      end=Math.min(duration,start+setting.duration);
    }else if(setting!==true){
      const clip=clips.find(c=>!c.omit&&c.sourceId===setting.sourceId&&c.to>setting.from&&c.from<setting.to);
      if(!clip)return null;
      start=clip.time+Math.max(0,setting.from-clip.from);
      end=clip.time+Math.min(clip.to,setting.to)-clip.from;
    }
    for(const cue of music){
      if(cue[0]<=start+.000001&&cue[0]+cue[1]>start+.000001)return null;
      if(cue[0]>start+.000001)end=Math.min(end,cue[0]);
    }
    const seconds=Math.min(placed?300:18,end-start);
    return seconds>=.199999?[start,seconds,0,1,'quiet-intro']:null;
  }

  function calmMusic(state,clips){
    if(state.registerMusic!==true)return [];
    const bySource=new Map();
    for(const record of state.aiReview?.records||[]){
      if(record.omit)continue;
      if(!bySource.has(record.sourceId))bySource.set(record.sourceId,[]);
      bySource.get(record.sourceId).push(record);
    }
    const stops=[];
    for(const clip of clips){
      for(const range of clip.musicStops||[]){
        const previous=stops.at(-1);
        if(previous&&range.start-previous.end<.05)previous.end=range.end;
        else stops.push({...range});
      }
    }
    const stopCues=stops.filter(({start,end})=>end-start>=3)
      .map(({start,end})=>[start,Math.min(18,end-start),0,1,state.motorcycleAudio?'scenic-stop':'quiet-intro']);
    const candidates=[...stopCues];
    for(const clip of clips){
      if(clip.omit)continue;
      const matches=bySource.get(clip.sourceId)||[];
      for(const record of matches){
        if(record.mediaIndex!==clip.mediaIndex||record.sourceKey!==clip.sourceKey)continue;
        const from=Math.max(record.from,clip.from),to=Math.min(record.to,clip.to);
        // Front-camera image evidence does not describe a replacement camera angle.
        const criteria=clip.angle?state.musicCriteria.filter(kind=>kind!=='person'):state.musicCriteria;
        for(const range of musicRanges(record,criteria,from,to)){
          const start=clip.time+range.from-clip.from,seconds=Math.min(18,range.to-range.from);
          if(!stopCues.some(([mark,length])=>start<mark+length&&mark<start+seconds))candidates.push([start,seconds,0,1,'quiet-intro']);
        }
      }
    }
    // Keep the number of FFmpeg inputs bounded and spread music across long films.
    candidates.sort((a,b)=>a[0]-b[0]);
    return candidates.length<=24?candidates:Array.from({length:24},(_,i)=>candidates[Math.round(i*(candidates.length-1)/23)]);
  }

  function manualMusic(state){
    return state.musicOverride||state.registerMusic===undefined?state.musicIntro:undefined;
  }

  function addDialogMusic(state,clips,duration,music,timelineMusic){
    for(const [index,setting] of (state.musicParts||[]).entries()){
      const cue=musicCue(setting,clips,duration,music);
      if(!cue)continue;
      if(setting.loopId!==undefined)cue.push(setting.offset??0,cue[1],setting.loopId);
      if(setting.time!==undefined)cue.push(true);
      const {fades,volume}=setting;
      if(fades||volume!==undefined){
        const fallback=Math.min(1.5,cue[1]/3);
        const timing=fades??{in:fallback,out:fallback};
        const scale=Math.min(1,cue[1]/(timing.in+timing.out||1));
        cue.push({in:timing.in*scale,out:timing.out*scale,...(volume!==undefined?{volume}:{})});
      }
      timelineMusic?.push({index,time:cue[0],duration:cue[1],offset:setting.offset??0,
        name:setting.name,fades,volume,loopId:setting.loopId===undefined?(state.musicLoopId??null):setting.loopId});
      music.push(cue);
    }
  }

  async function selectedMusic(loopId){
    if(loopId===null){
      await fs.access(path.join(codeRoot,'alperna-engine','music-1.wav')).catch(()=>{
        throw Object.assign(Error('Standardmusiken saknas i den här installationen.'),{status:404});
      });
      return 'Standardmusik';
    }
    const base=path.join(codeRoot,'Musikslingor',loopId);
    const track=await read(base+'.json').catch(error=>{if(error.code!=='ENOENT')throw error;});
    if(!track||track.id!==loopId||typeof track.name!=='string')
      throw Object.assign(Error('Den valda musikslingan saknas i registret.'),{status:404});
    await fs.access(base+'.wav').catch(()=>{
      throw Object.assign(Error('Ljudfilen för den valda musikslingan saknas.'),{status:404});
    });
    return track.name;
  }

  async function updateTimelineAudio(state,input){
    const {clips,duration,retime}=compile(state);
    const parts=[...(state.musicParts||[])];
    const {index,action}=input;
    if(index!==undefined&&!parts[index])throw Object.assign(Error('Ljudblocket finns inte längre.'),{status:404});
    if(action==='remove'){
      parts.splice(index,1);
      state.musicParts=parts;
      if(!parts.length&&state.musicIntro===undefined)state.musicOverride=undefined;
      return;
    }
    const original=state.registerMusic===false?[]:await read(path.join(run,'cues.json'));
    const occupied=original.map(([start,length])=>[retime(start),length]);
    const manual=manualMusic(state);
    const intro=manual&&musicCue(manual,clips,duration,occupied);
    if(intro)occupied.push(intro);
    const reserved=occupied.slice();
    const items=[];
    addDialogMusic(state,clips,duration,occupied,items);
    const current=items.find(item=>item.index===index);
    if(index!==undefined&&!current)throw Object.assign(Error('Ljudblocket har ingen giltig plats i filmen längre.'),{status:409});
    const savePart=async(time,length,offset,loopId,fades,volume)=>{
      if(time+length>duration+.000001)
        throw Object.assign(Error('Ljudet måste få plats inom filmen.'),{status:400});
      if(items.some(item=>item.index!==index&&item.time<time+length-.000001&&time<item.time+item.duration-.000001)
        ||reserved.some(([start,seconds])=>start<time+length-.000001&&time<start+seconds-.000001))
        throw Object.assign(Error('En del av intervallet är redan upptaget av musik.'),{status:409});
      return {time,duration:length,offset,loopId,name:await selectedMusic(loopId),...(fades?{fades}:{}),...(volume!==undefined?{volume}:{})};
    };
    if(action==='split'){
      const left=input.at-current.time,right=current.duration-left;
      if(left<.199999||right<.199999)
        throw Object.assign(Error('Sätt spelhuvudet minst 0,2 sekunder innanför ljudblockets kanter.'),{status:400});
      const a=await savePart(current.time,left,current.offset,current.loopId,current.fades&&{in:current.fades.in,out:.08},current.volume);
      const b=await savePart(input.at,right,current.offset+left,current.loopId,current.fades&&{in:.08,out:current.fades.out},current.volume);
      parts.splice(index,1,a,b);
    }else{
      const fades=input.fades===undefined?current?.fades:input.fades;
      const item=await savePart(input.time,input.duration,input.offset,input.loopId,fades,input.volume??current?.volume);
      if(index===undefined)parts.push(item);
      else parts[index]=item;
    }
    if(parts.length>96)throw Object.assign(Error('Projektet kan ha högst 96 placerade ljudblock.'),{status:409});
    state.musicParts=parts;
    state.musicOverride=true;
    if(state.musicIntro===false)state.musicIntro=undefined;
  }

  async function musicSuggestions(revision,criteria,ids){
    const state=await load();
    if(state.revision!==revision)throw Error('Tidslinjen har ändrats. Be om ett nytt musikförslag.');
    const {clips,duration,retime}=compile(state);
    const original=state.registerMusic===false?[]:await read(path.join(run,'cues.json'));
    const music=original.map(([start,length])=>[retime(start),length]);
    const manual=manualMusic(state);
    const manualCue=manual&&musicCue(manual,clips,duration,music);
    if(manualCue)music.push(manualCue);
    addDialogMusic(state,clips,duration,music);
    const records=new Map();
    for(const item of state.aiReview?.records||[]){
      if(!records.has(item.sourceId))records.set(item.sourceId,[]);
      records.get(item.sourceId).push(item);
    }
    const candidates=[];
    for(const clip of clips){
      if(clip.omit)continue;
      if(ids){
        if(ids.includes(clip.id)&&clip.to-clip.from>=3)candidates.push({clip,from:clip.from,to:clip.to});
        continue;
      }
      const relevant=clip.angle?criteria.filter(kind=>kind!=='person'):criteria;
      for(const item of records.get(clip.sourceId)||[]){
        if(item.mediaIndex!==clip.mediaIndex||item.sourceKey!==clip.sourceKey)continue;
        const ranges=musicRanges(item,relevant,Math.max(clip.from,item.first),Math.min(clip.to,item.last));
        for(const range of ranges)candidates.push({clip,...range});
        if(ranges.length)break;
      }
    }
    const spread=candidates.length<=12?candidates:Array.from({length:12},(_,i)=>candidates[Math.round(i*(candidates.length-1)/11)]);
    const minimum=!ids&&criteria.includes('person') ? .2 : 3;
    const suggestions=[];
    for(const {clip,from,to} of spread){
      const cue=musicCue({sourceId:clip.sourceId,from,to},clips,duration,music);
      if(!cue||cue[1]+.000001<minimum)continue;
      const end=from+Math.floor(cue[1]*25+.0001)/25;
      suggestions.push({clipId:clip.id,from,to:end,time:cue[0],name:clip.clipName||clip.scene||''});
      music.push(cue);
    }
    return suggestions;
  }

  function motorOnly(state){
    return state.musicOverride?state.musicIntro===false:state.registerMusic===false||manualMusic(state)===false;
  }

  let cachedOutro;
  async function outroSource(){
    const file=path.join(codeRoot,'alperna-engine','bra-grus-reklamfilm.mp4');
    const stat=await fs.stat(file).catch(error=>{if(error.code==='ENOENT')throw Error('Reklamfilmen för avslutet saknas i installationen.');throw error;});
    const stamp=stat.size+':'+stat.mtimeMs;
    if(cachedOutro?.stamp===stamp)return cachedOutro;
    const {stdout}=await probeMedia(path.join(codeRoot,'verktyg','ffprobe'),['-v','error','-show_format','-show_streams','-of','json',file],{timeout:10000,maxBuffer:256000});
    const info=JSON.parse(stdout),video=info.streams.find(stream=>stream.codec_type==='video'&&!stream.disposition?.attached_pic);
    const audio=info.streams.some(stream=>stream.codec_type==='audio');
    const duration=Math.floor(Number(video?.duration||info.format?.duration)*25+.001)/25;
    if(!video||!audio||!Number.isFinite(duration)||duration<.2||duration>55)throw Error('Reklamfilmen behöver vara en MP4 med bild och ljud på högst 55 sekunder.');
    cachedOutro={stamp,file,video,duration,audio};
    return cachedOutro;
  }

  async function snapshot(waitForGps=true,{includeOutro=true}={}) {
    const data = await prepareGps(waitForGps);
    if (!Object.keys(data.edits).length && !data.order && !data.imports && !data.gps && !data.gpsMasks && !data.autoGps?.version && data.ruleThreshold==null && data.gaugeStyle!=='bmw' && data.musicIntro===undefined && !data.musicParts?.length && !data.musicLoopId && data.registerMusic===undefined && !data.windReduction && !data.motorcycleAudio && !data.dolbyDigital && !data.fastExport && !data.channelIntro && !(includeOutro&&data.channelOutro) && !data.titles?.length && !data.transitions?.length && data.minAltitude===undefined && !Object.values(data.pieces??{}).some(piece=>piece.rotationDegrees) && !data.film.plan.some(segment=>segment.place||segment.speed?.length)) return null;
    const {film,clips,duration,retime} = compile(data);
    const [chapters,cues] = await Promise.all(['chapters.json','cues.json'].map(name=>read(path.join(run,name))));
    const retimedChapters = [];
    const anchors=chapters.map(([start,title])=>[Math.round(retime(start)*1000)/1000,title]).sort((a,b)=>a[0]-b[0]);
    if (anchors[0]?.[0]>0) anchors.unshift([0,'Alperna V3.0']);
    for (const [time,title] of anchors) {
      if (time>=duration) continue;
      if (retimedChapters.at(-1)?.[0]===time) retimedChapters.pop();
      retimedChapters.push([time,title]);
    }
    for(const segment of film.plan){
      const start=segment.filmTime,end=start+segment.end-segment.start;
      const titles=(data.titles||[]).flatMap(title=>{
        const from=Math.max(start,title.from),to=Math.min(end,title.to);
        return to-from>.001?[{text:title.text,from:from-start,to:to-start,
          ...(title.sizePercent===undefined?{}:{sizePercent:title.sizePercent})}]:[];
      });
      if(titles.length)segment.titles=titles;
    }
    const manual=manualMusic(data);
    const music=motorOnly(data)||data.registerMusic===false?[]:cues.map(([start,length,bpm,musicId],i)=>[retime(start),length,bpm,musicId??i+1]).filter(([start])=>start<duration);
    if(manual){
      const cue=musicCue(manual,clips,duration,music);
      if(cue)music.push(cue);
    }
    if(!motorOnly(data))addDialogMusic(data,clips,duration,music);
    for(const cue of motorOnly(data)?[]:calmMusic(data,clips)){
      const [start,length]=cue;
      if(music.some(([other,seconds])=>other<start+length&&start<other+seconds))continue;
      music.push(cue);
    }
    if(manual!==undefined)film.musicIntro=manual;
    if(motorOnly(data))film.musicIntro=false;
    if(data.registerMusic)film.registerMusic=music.filter(cue=>cue[4]==='quiet-intro'||cue[4]==='scenic-stop');
    if(data.musicLoopId&&music.length)film.musicLoopId=data.musicLoopId;
    if(data.windReduction||data.dolbyDigital||data.motorcycleAudio)film.audio={
      windReduction:Boolean(data.windReduction),dolbyDigital:Boolean(data.dolbyDigital),
      ...(data.motorcycleAudio?{motorcycle:true}:{})
    };
    if(data.fastExport)film.fastExport=true;
    if(data.channelIntro)film.channelIntro=data.channelIntro;
    const inventory=await sources(data);
    if(includeOutro&&data.channelOutro){
      const promo=await outroSource();
      film.channelOutro={start:duration,stamp:promo.stamp};
      film.plan.push({index:inventory.length,start:0,end:promo.duration,filmTime:duration,
        scene:'Bra Grus · reklamfilm',speed:[],place:null,reuse:false});
      inventory.push(promo);
      retimedChapters.push([duration,'Bra Grus · reklamfilm']);
    }
    return {
      plan:Buffer.from(JSON.stringify(film)),
      sources:inventory,
      chapters:retimedChapters,
      cues:music,
    };
  }

  function gpsVersion(state){
    const gpsKey=state.autoGps?.version||state.ruleThreshold!=null
      ?[state.gps,state.gpsMasks,state.autoGps?.version,state.ruleThreshold]:[state.gps,state.gpsMasks];
    if(state.minAltitude!==undefined)gpsKey.push(state.minAltitude);
    if(state.gaugeStyle==='bmw')gpsKey.push('bmw-6');
    return gpsKey.some(value=>value!=null)?createHash('sha256').update(JSON.stringify([...gpsKey,'speed-windows-2'])).digest('hex'):null;
  }

  function describe(state,withLocations=true) {
    const {clips,duration,transitions} = compile(state,withLocations);
    const dialogMusic=[],timelineMusic=[];
    if(!motorOnly(state))addDialogMusic(state,clips,duration,dialogMusic,timelineMusic);
    return {revision:state.revision,gpsVersion:gpsVersion(state),windReduction:Boolean(state.windReduction),motorcycleAudio:Boolean(state.motorcycleAudio),dolbyDigital:Boolean(state.dolbyDigital),fastExport:Boolean(state.fastExport),channelIntro:state.channelIntro,...(state.channelOutro?{channelOutro:true}:{}),musicIntro:manualMusic(state)??false,motorOnly:motorOnly(state),registerMusic:Boolean(state.registerMusic),calmMusic:motorOnly(state)?[]:calmMusic(state,clips),dialogMusic,timelineMusic,audioEditing:true,musicVolumeEditing:true,transitions,titles:state.titles??[],minAltitude:state.minAltitude??gpsOverlays.altitudeLimit,clips:clips.filter(clip=>!state.rearMoved?.[clip.id]),duration,canUndo:Boolean(state.undo?.length),canRedo:Boolean(state.redo?.length)};
  }

  async function registerDiagnostics(){
    const state=await prepareGps();
    const gpsState=gps.status().state;
    const {film,clips}=compile(state);
    return {
      revision:state.revision,gaugeStyle:state.gaugeStyle,explicitThreshold:state.ruleThreshold,
      gpsState,activeClips:film.plan.length,speedClips:film.plan.filter(clip=>clip.speed.length).length,
      motorOnly:motorOnly(state),registerMusic:state.registerMusic===true,
      automaticMusic:!motorOnly(state)?calmMusic(state,clips).length:0,
    };
  }

  // Operate on stable clip IDs, including split pieces, in the project's current order.
  function editGroup(state, group) {
    const invalid=()=>Object.assign(Error('Ogiltig grupp av klipp.'),{status:400});
    if(!group || !Array.isArray(group.ids) || !group.ids.length ||
       !group.ids.every(Number.isSafeInteger) || Object.keys(group).length!==2)throw invalid();
    const selected=new Set(group.ids);
    const clips=compile(state).clips;
    const picked=clips.filter(clip=>selected.has(clip.id));
    if(picked.length!==group.ids.length || selected.size!==group.ids.length)throw invalid();
    if(typeof group.omit==='boolean'){
      const changed=picked.filter(clip=>clip.omit!==group.omit);
      for(const clip of changed)state.edits[clip.id]={...state.edits[clip.id],from:clip.from,to:clip.to,omit:group.omit};
      return changed.length>0;
    }
    const before=group.before;
    if(before!==null && !Number.isSafeInteger(before))throw invalid();
    if(selected.has(before))return false;
    const rest=clips.filter(clip=>!selected.has(clip.id)).map(clip=>clip.id);
    const index=before===null?rest.length:rest.indexOf(before);
    if(index<0)throw invalid();
    const order=[...rest.slice(0,index),...picked.map(clip=>clip.id),...rest.slice(index)];
    if(order.every((id,i)=>id===clips[i].id))return false;
    state.order=order;
    return true;
  }

  function applyCameraCuts(state, clips, cuts) {
    const active=new Map(clips.filter(clip=>!clip.omit).map(clip=>[clip.id,clip]));
    if(cuts.order.length!==active.size||new Set(cuts.order).size!==active.size||cuts.order.some(id=>!active.has(id)))
      throw Error('Kameraklippningen stämmer inte med tidslinjen.');
    const swaps=new Map(cuts.switches.map(swap=>[swap.id,swap]));
    if(swaps.size!==cuts.switches.length||[...swaps].some(([id,swap])=>{
      const clip=active.get(id);
      return !clip||swap.from<clip.from||swap.to>clip.to||swap.to-swap.from<.1999;
    }))throw Error('En kameraväxling ligger utanför det valda klippet.');
    state.pieces??={};
    let nextId=clips.reduce((lowest,clip)=>Math.min(lowest,clip.id),0)-1;
    const groups=cuts.order.map(id=>{
      const swap=swaps.get(id);
      if(!swap)return [id];
      const clip=active.get(id), result=[];
      const ranges=[
        {first:clip.first,last:swap.from,from:clip.from,to:swap.from,angle:clip.angle},
        {first:swap.from,last:swap.to,from:swap.from,to:swap.to,angle:swap.video,changed:true},
        {first:swap.to,last:clip.last,from:swap.to,to:clip.to,angle:clip.angle}
      ];
      for(const {first,last,from,to,angle,changed} of ranges){
        if(to-from<.1999)continue;
        const pieceId=result.length?nextId--:id;
        const rotationDegrees=changed?(swap.manual?swap.rotationDegrees:state.pieces[swap.videoClipId]?.rotationDegrees):clip.rotationDegrees;
        state.pieces[pieceId]={sourceId:clip.sourceId,first,last,...(angle?{angle}:{}),
          ...(rotationDegrees!==undefined?{rotationDegrees}:{}),...(clip.rearHome!==undefined?{rearHome:clip.rearHome}:{})};
        state.edits[pieceId]={from,to,omit:false};
        if(clip.clipName)state.clipNames[pieceId]=clip.clipName;
        result.push(pieceId);
      }
      if(result.at(-1)!==id){
        state.transitions=state.transitions?.map(transition=>transition.left===id?
          {...transition,left:result.at(-1)}:transition);
      }
      return result;
    });
    let position=0;
    state.order=clips.flatMap(clip=>clip.omit?[clip.id]:groups[position++]);
  }

  function applySoftTransitions(state,plan,clips,cameraCuts,evidence){
    const active=cameraCuts?.order??clips.filter(clip=>!clip.omit).map(clip=>clip.id);
    const adjacent=new Map(active.slice(1).map((right,i)=>[right,active[i]]));
    const scope=new Set(evidence.map(entry=>entry.id));
    const next=(state.transitions??[]).filter(entry=>!entry.automatic||
      (!plan.all&&!(scope.has(entry.left)&&scope.has(entry.right))));
    const protectedCuts=new Map(next.map(entry=>[entry.right,entry.left]));
    for(const entry of plan.cuts){
      if(adjacent.get(entry.right)!==entry.left||protectedCuts.get(entry.right)===entry.left)continue;
      next.push({...entry,automatic:true});
    }
    if(next.length||state.transitions)state.transitions=next;
  }

  function insertCameraSource(state,{mediaIndex,from,to,before}){
    const frames=time=>Math.round(time*25);
    const start=frames(from),end=frames(to);
    const order=entries(state).map(entry=>entry.id);
    const position=before===null?order.length:order.indexOf(before);
    if(position<0)throw Object.assign(Error('Platsen i färdig film har ändrats. Välj kameraklippet igen.'),{status:409});
    const plan=[...state.film.plan,...(state.imports?.plan??[])];
    const visible=[...state.visible,...(state.imports?.review??[])];
    const sections=[];
    let next=start;
    for(const {segment,index} of plan.map((segment,index)=>({segment,index}))
      .filter(({segment})=>segment.index===mediaIndex).sort((a,b)=>a.segment.start-b.segment.start)){
      const base=frames(segment.start),finish=frames(segment.end);
      if(finish<=next||base>=end)continue;
      if(base>next)break;
      const last=Math.min(finish,end);
      sections.push({sourceId:visible[index].id,first:(next-base)/25,last:(last-base)/25,
        length:(finish-base)/25});
      next=last;
      if(next===end)break;
    }
    if(end-start<5||next!==end)
      throw Object.assign(Error('Välj minst 0,20 sekunder ur en sammanhängande del av originalet.'),{status:400});
    state.pieces??={};
    let id=order.reduce((min,item)=>Math.min(min,item),0)-1;
    const ids=sections.map(({sourceId,first,last,length})=>{
      const key=id--;
      state.pieces[key]={sourceId,first:0,last:length};
      state.edits[key]={from:first,to:last,omit:false};
      return key;
    });
    state.order=[...order.slice(0,position),...ids,...order.slice(position)];
  }

  function rotatePiece(state,clip,rotationDegrees){
    state.pieces??={};
    const piece=state.pieces[clip.id]??{sourceId:clip.sourceId,first:clip.first,last:clip.last};
    state.pieces[clip.id]={...piece,rotationDegrees};
  }

  const historyFields=['edits','order','pieces','imports','gps','gpsMasks','aiReview','clipNames','titles','transitions','rearTimeline',
    'minAltitude','musicOverride','musicIntro','musicParts'];
  const historyValues=state=>Object.fromEntries(historyFields.map(key=>[key,state[key]]));

  async function addRearCandidates(state){
    const rear=await rearTimeline(state);
    if(!rear.order.length)return [];
    const main=compile(state).clips,covered=new Map();
    for(const clip of main){
      if(clip.omit)continue;
      if(!covered.has(clip.sourceId))covered.set(clip.sourceId,[]);
      covered.get(clip.sourceId).push([clip.from,clip.to]);
    }
    for(const ranges of covered.values())ranges.sort((a,b)=>a[0]-b[0]);
    const order=main.map(clip=>clip.id);
    let id=order.reduce((min,key)=>Math.min(min,key),0)-1;
    const candidates=[];
    for(const clip of compile(rear).clips){
      if(clip.omit)continue;
      const ranges=covered.get(clip.sourceId)??[];
      let from=clip.from;
      for(const [first,last] of [...ranges,[clip.to,clip.to]]){
        if(from>=clip.to)break;
        if(last<=from)continue;
        const to=Math.min(first,clip.to);
        if(Math.round((to-from)*25)>=5)candidates.push({id:id--,sourceId:clip.sourceId,from,to,clip});
        from=Math.max(from,last);
      }
    }
    if(!candidates.length)return [];
    state.pieces={...state.pieces};
    state.edits={...state.edits};
    state.clipNames={...state.clipNames};
    for(const candidate of candidates){
      const {id,sourceId,from,to,clip}=candidate;
      state.pieces[id]={sourceId,first:from,last:to,rotationDegrees:clip.rotationDegrees};
      state.edits[id]={from,to,omit:false};
      if(clip.clipName)state.clipNames[id]=clip.clipName;
      order.push(id);
    }
    state.order=order;
    return candidates.map(c=>c.id);
  }

  async function analysisTrack(inventory){
    const view=gps.view(80);
    if(!view)return null;
    return clip=>{
      const index=clip.angle?.index??clip.mediaIndex;
      const fixes=view.fixesFor({index,sourceKey:inventory[index]?.sourceKey});
      if(!fixes.length)return [];
      const start=clip.sourceStart+clip.from+(clip.angle?.offset??0);
      let lo=0,hi=fixes.length;
      while(lo<hi){
        const mid=Math.floor((lo+hi)/2);
        if(fixes[mid].t<start)lo=mid+1;
        else hi=mid;
      }
      let end=lo;
      while(end<fixes.length&&fixes[end].t<=start+clip.to-clip.from)end++;
      return fixes.slice(lo,end);
    };
  }

  async function analysisState(revision,{includeRear=false}={}){
    const state=await load(false);
    if(revision===undefined||revision===state.revision){
      if(includeRear)await addRearCandidates(state);
      return describe(state,false);
    }
    if(!Number.isInteger(revision)||revision<0||revision>state.revision)return null;
    const offset=revision-state.revision,undo=state.undo??[];
    const historical=undo.at(offset);
    if(!historical)return null;
    // The analysis checkpoint verifies the historical state by its original hash.
    const original={...state,...historyValues(historical),revision,undo:undo.slice(0,offset),redo:[]};
    if(includeRear)await addRearCandidates(original);
    return describe(original,false);
  }

  function validPersonSamples(samples,clip){
    if(!Array.isArray(samples)||!samples.length||samples.length>20)return;
    const valid=samples.filter(sample=>sample&&
      [sample.from,sample.time,sample.to].every(Number.isFinite)&&sample.from>=clip.from&&
      sample.from<=sample.time&&sample.time<=sample.to&&sample.to<=clip.to);
    if(valid.length)return valid.sort((a,b)=>a.time-b.time);
  }

  function legacyTransferId(state,gapId,sourceId){
    const history=state.undo??[];
    let after=state;
    for(let i=history.length-1;i>=0;i--){
      const before=history[i];
      if(after.rearTimeline?.rearMoved?.[gapId]&&!before.rearTimeline?.rearMoved?.[gapId]){
        const added=(after.order??[]).filter(id=>id<0&&after.pieces?.[id]?.sourceId===sourceId&&!before.pieces?.[id]);
        return added.length===1?added[0]:undefined;
      }
      after=before;
    }
  }

  function rearReturnTargets(state,rear){
    if(!rear.rearMoved||!Object.keys(rear.rearMoved).length)return [];
    const gaps=new Map(),bySource=new Map();
    for(const gap of compile(rear).clips){
      if(rear.rearMoved[gap.id]){
        if(!gaps.has(gap.sourceId))gaps.set(gap.sourceId,[]);
        gaps.get(gap.sourceId).push(gap);
      }
    }
    for(const clip of compile(state).clips){
      if(clip.id<0&&!clip.omit&&!clip.angle&&gaps.has(clip.sourceId)){
        if(!bySource.has(clip.sourceId))bySource.set(clip.sourceId,[]);
        bySource.get(clip.sourceId).push(clip);
      }
    }
    return [...bySource.values()].flatMap(clips=>clips.flatMap(clip=>{
      const matches=gaps.get(clip.sourceId).filter(gap=>clip.first>=gap.from&&clip.last<=gap.to&&
        (clip.rearHome===undefined||clip.rearHome===(gap.rearHome??gap.id)));
      if(matches.length!==1)return [];
      const gap=matches[0];
      const overlaps=clip.rearHome===undefined&&clips.some(other=>
        other.id!==clip.id&&other.first<clip.last&&other.last>clip.first);
      if(overlaps&&legacyTransferId(state,gap.id,clip.sourceId)!==clip.id)return [];
      return [{clip,gap,time:gap.time+clip.first-gap.from}];
    }));
  }

  async function returnRearClip(state,id){
    const rear=await rearTimeline(state);
    const target=rearReturnTargets(state,rear).find(({clip})=>clip.id===id);
    if(!target)throw Object.assign(Error('Det klippet har inget glapp att återvända till på Kamera 2.'),{status:409});
    const {clip,gap}=target,home=gap.rearHome??gap.id;
    let nextId=rear.order.reduce((min,key)=>Math.min(min,key),0)-1;
    rear.pieces??={};
    rear.clipNames??={};
    const keep=gapId=>{
      const piece=rear.pieces[gapId];
      rear.rearMoved[gapId]=true;
      rear.edits[gapId]={from:piece.first,to:piece.last,omit:false};
      if(gap.clipName)rear.clipNames[gapId]=gap.clipName;
      return gapId;
    };
    const parts=[];
    if(clip.first>gap.from){
      rear.pieces[nextId]={sourceId:gap.sourceId,first:gap.from,last:clip.first,rearHome:home,rotationDegrees:gap.rotationDegrees};
      parts.push(keep(nextId--));
    }
    rear.pieces[gap.id]={sourceId:gap.sourceId,first:clip.first,last:clip.last,rotationDegrees:clip.rotationDegrees};
    rear.edits[gap.id]={from:clip.from,to:clip.to,omit:false};
    delete rear.rearMoved[gap.id];
    if(clip.clipName)rear.clipNames[gap.id]=clip.clipName;else delete rear.clipNames[gap.id];
    parts.push(gap.id);
    if(clip.last<gap.to){
      rear.pieces[nextId]={sourceId:gap.sourceId,first:clip.last,last:gap.to,rearHome:home,rotationDegrees:gap.rotationDegrees};
      parts.push(keep(nextId));
      rear.transitions=rear.transitions?.map(transition=>transition.left===gap.id?{...transition,left:nextId}:transition);
    }
    if(clip.first>gap.from)rear.transitions=rear.transitions?.map(transition=>
      transition.right===gap.id?{...transition,right:parts[0]}:transition);
    rear.order.splice(rear.order.indexOf(gap.id),1,...parts);
    state.rearTimeline=Object.fromEntries(rearFields.map(key=>[key,rear[key]]));
    state.order=entries(state).filter(entry=>entry.id!==id).map(entry=>entry.id);
    delete state.pieces[id];delete state.edits[id];
    if(state.clipNames)delete state.clipNames[id];
    if(state.gpsMasks)delete state.gpsMasks[id];
    state.transitions=state.transitions?.filter(transition=>transition.left!==id&&transition.right!==id);
  }

  async function save(input,largeAI=false,editingRear=false) {
    let fd;
    try { fd = await fs.open(lock,'wx'); }
    catch (error) {
      if (error.code==='EEXIST') throw Object.assign(new Error('Tidslinjen sparas redan. Försök igen.'),{status:409});
      throw error;
    }
    const pending = editFile+'.'+randomUUID()+'.tmp';
    try {
      const master = await load(!largeAI);
      if (master.revision!==input.revision) {
        throw Object.assign(new Error('Tidslinjen har ändrats. Ladda om sidan innan du sparar.'),{status:409});
      }
      const previous = JSON.parse(JSON.stringify(historyValues(master)));
      master.undo ??= [];
      master.redo ??= [];
      const state=editingRear&&input.history===undefined?await rearTimeline(master):master;
      const candidates=largeAI&&input.includeRear?await addRearCandidates(state):[];
      const aiClips=largeAI?new Map(compile(state).clips.map(clip=>[clip.id,clip])):null;
      if (input.history !== undefined) {
        if (!['undo','redo'].includes(input.history)) throw Object.assign(new Error('Okänd historikåtgärd.'),{status:400});
        const source = input.history === 'undo' ? state.undo : state.redo;
        const destination = input.history === 'undo' ? state.redo : state.undo;
        if (!source.length) throw Object.assign(new Error('Det finns ingen ändring att återställa.'),{status:400});
        const restored=source.pop();
        destination.push(previous);
        if (destination.length>50) destination.shift();
        Object.assign(state,historyValues(restored));
      } else {
      if(input.cameraMove){
       const rear=await rearTimeline(state),{id,before}=input.cameraMove;
       const clip=compile(rear).clips.find(clip=>clip.id===id&&!clip.omit);
       const order=entries(state).map(entry=>entry.id);
       const position=before===null?order.length:order.indexOf(before);
       if(!clip||position<0)throw Object.assign(Error('Klippet eller platsen i huvudspåret har ändrats.'),{status:409});
       const movedId=order.reduce((min,id)=>Math.min(min,id),0)-1;
       state.pieces??={};
       state.pieces[movedId]={sourceId:clip.sourceId,first:clip.from,last:clip.to,rotationDegrees:clip.rotationDegrees,rearHome:id};
       if(clip.clipName)(state.clipNames??={})[movedId]=clip.clipName;
       if(rear.gpsMasks?.[clip.sourceId]){
        const masks=(state.gpsMasks??={})[movedId]??{};
        state.gpsMasks[movedId]={...masks,...rear.gpsMasks[clip.sourceId]};
       }
       order.splice(position,0,movedId);
       state.order=order;
       (rear.rearMoved??={})[id]=true;
       state.rearTimeline=Object.fromEntries(rearFields.map(key=>[key,rear[key]]));
      }else if(input.cameraReturn!==undefined){
       await returnRearClip(state,input.cameraReturn);
      }else if(input.cameraSourceInsert){
       insertCameraSource(state,input.cameraSourceInsert);
      }else if(input.manualCameraAngle){
       const clips=compile(state).clips, angle=input.manualCameraAngle;
       const clip=clips.find(c=>c.id===angle.id&&!c.omit);
       const {from,to,video}=angle;
       if(!clip||from<clip.from||to>clip.to||to-from<.1999||
          from>clip.from&&from-clip.from<.1999||to<clip.to&&clip.to-to<.1999)
        throw Object.assign(Error('Välj minst 0,20 sekunder för varje del av klippet.'),{status:400});
       const replacement=video?{...video,baseRotation:clip.rotationDegrees}:undefined;
       applyCameraCuts(state,clips,{order:clips.filter(c=>!c.omit).map(c=>c.id),switches:[{
         id:clip.id,from,to,video:replacement,manual:true,rotationDegrees:video?undefined:clip.angle?.baseRotation
       }]});
      }else if(input.minAltitude!==undefined){
       if(input.minAltitude===(state.minAltitude??gpsOverlays.altitudeLimit))return describe(state);
       state.minAltitude=input.minAltitude;
       state.autoGps=await gpsView(state);
      }else if(input.transition!==undefined){
       const {left,right,remove,color,duration,audio}=input.transition;
       const entries=state.transitions??=[];
       const index=entries.findIndex(entry=>entry.left===left&&entry.right===right);
       if(remove===true){
        if(index<0)throw Object.assign(Error('Övergången finns inte längre.'),{status:404});
        entries.splice(index,1);
       }else{
        const clips=compile(state).clips.filter(clip=>!clip.omit);
        const rightIndex=right===null?clips.length:clips.findIndex(clip=>clip.id===right);
        if(rightIndex<0||left!==(clips[rightIndex-1]?.id??null))
         throw Object.assign(Error('Klippbytet har ändrats. Välj ett klippbyte på nytt.'),{status:409});
        const entry={left,right,color,duration,audio};
        if(index<0)entries.push(entry);else entries[index]=entry;
       }
      }else if(input.title!==undefined){
       const {id,remove,text,from,to,sizePercent}=input.title;
       const titles=state.titles??=[];
       const index=titles.findIndex(title=>title.id===id);
       if(id!==undefined&&index<0)throw Object.assign(Error('Texten finns inte längre.'),{status:404});
       if(remove===true)titles.splice(index,1);
       else {
        const start=Math.round(from*25)/25,end=Math.round(to*25)/25;
        if(start<0||end>compile(state).duration||end<=start)
         throw Object.assign(Error('Välj en start och en sluttid inom filmen.'),{status:400});
        if(titles.some(title=>title.id!==id&&title.from<end&&title.to>start))
         throw Object.assign(Error('En annan text visas redan under en del av den tiden.'),{status:400});
        const size=sizePercent??titles[index]?.sizePercent??100;
        const entry={id:id??randomUUID(),text:text.trim(),from:start,to:end,
          ...(size===100?{}:{sizePercent:size})};
        if(index<0)titles.push(entry);
        else titles[index]=entry;
        titles.sort((a,b)=>a.from-b.from);
       }
      }else if(input.clipRotation!==undefined){
       const {id,degrees}=input.clipRotation;
       const clip=compile(state).clips.find(clip=>clip.id===id);
       if(!clip)throw Object.assign(Error('Klippet finns inte.'),{status:404});
       if(clip.rotationDegrees===degrees)return describe(state);
       rotatePiece(state,clip,degrees);
      }else if(input.clipName!==undefined){
       const {id, name}=input.clipName;
       if(!entries(state).some(entry=>entry.id===id))throw Object.assign(Error('Klippet finns inte.'),{status:400});
       const label=name.trim();
       if((state.clipNames?.[id]||'')===label)return describe(state);
       state.clipNames??={};
       if(label)state.clipNames[id]=label;
       else delete state.clipNames[id];
      }else if(input.timelineAudio!==undefined){
       await updateTimelineAudio(state,input.timelineAudio);
      }else if(input.musicParts!==undefined){
       const {clips,duration,retime}=compile(state);
       const original=state.registerMusic===false?[]:await read(path.join(run,'cues.json'));
       const music=original.map(([start,length])=>[retime(start),length]);
       const manual=manualMusic(state);
       const cue=manual&&musicCue(manual,clips,duration,music);
       if(cue)music.push(cue);
       const parts=[...(state.musicParts||[])];
       if(parts.filter(part=>part.time===undefined).length+input.musicParts.length>24)throw Object.assign(Error('Projektet kan ha högst 24 manuella musikdelar.'),{status:409});
       addDialogMusic(state,clips,duration,music);
       for(const entry of input.musicParts){
        const clip=clips.find(c=>c.id===entry.clipId&&!c.omit);
        if(!clip||entry.from<clip.from||entry.to>clip.to)throw Object.assign(Error('Ett valt musikintervall har ändrats. Be om ett nytt förslag.'),{status:409});
        const setting={sourceId:clip.sourceId,from:entry.from,to:entry.to};
        if(entry.loopId!==undefined){
         setting.loopId=entry.loopId;
         setting.name=await selectedMusic(entry.loopId);
        }
        const addition=musicCue(setting,clips,duration,music);
        if(!addition||addition[1]+.001<entry.to-entry.from)throw Object.assign(Error('Tidsintervallet är redan upptaget av musik. Flytta spelhuvudet eller välj en kortare längd.'),{status:409});
        music.push(addition);
        parts.push(setting);
       }
       if(input.musicParts.some(entry=>entry.loopId===undefined))
        await fs.access(path.join(codeRoot,'alperna-engine','music-1.wav')).catch(()=>{
         throw Object.assign(Error('Standardmusiken saknas i den här installationen.'),{status:409});
        });
       state.musicParts=parts;state.musicOverride=true;
       if(state.musicIntro===false)state.musicIntro=undefined;
      }else if(input.musicIntro!==undefined){
       const {clips,duration,retime}=compile(state);
       const clip=clips.find(c=>c.id===input.musicIntro&&!c.omit);
       if(input.musicIntro!==null&&input.musicIntro!==true&&input.musicIntro!==false&&!clip)throw Object.assign(Error('Klippet finns inte i den färdiga filmen.'),{status:409});
       const from=input.musicFrom===undefined?clip?.from:Math.max(clip.from,Math.round(input.musicFrom*25)/25);
       if(clip&&from>=clip.to)throw Object.assign(Error('Flytta spelhuvudet längre från klippets slut.'),{status:409});
       const setting=clip?{sourceId:clip.sourceId,from,to:clip.to}:input.musicIntro;
       if(JSON.stringify(setting)===JSON.stringify(state.musicIntro)&&(!input.musicOverride||state.musicOverride)&&!(setting===false&&state.musicParts?.length))return describe(state);
       const cues=await read(path.join(run,'cues.json'));
       const music=state.registerMusic===false?[]:cues.map(([start,length])=>[retime(start),length]);
       if(setting!=null&&setting!==false&&!musicCue(setting,clips,duration,music))
        throw Object.assign(Error('Det finns inget ledigt musikintervall vid den valda placeringen.'),{status:409});
       if(setting!=null&&setting!==false)await fs.access(path.join(codeRoot,'alperna-engine','music-1.wav')).catch(()=>{
        throw Object.assign(Error('Musikspåret saknas i den här installationen.'),{status:409});
       });
       state.musicIntro=setting??undefined;
       if(setting===false)state.musicParts=undefined;
       if(input.musicOverride)state.musicOverride=setting!=null;
      }else if(input.clipGroup){
       if(!editGroup(state,input.clipGroup))return describe(state);
      }else if(input.gpsRange){
       const current=compile(state);
       gpsOverlays.editMasks(state,current.clips,input.gpsRange,current.duration);
      }else if(input.gps){state.gps=input.gps;}else if(input.mediaImport){
       const inventory=await sources(state),known=new Set(inventory.map(c=>c.file));
       const selected=input.mediaImport.clips.map((c,i)=>({c,i})).filter(({c})=>!known.has(c.file));
       if(!selected.length)throw Object.assign(Error('Alla filmer i mappen finns redan i projektet.'),{status:400});
       const previousOrder=entries(state).map(e=>e.id);state.imports??={sources:[],plan:[],review:[]};
       let time=Math.max(0,...[...state.film.plan,...state.imports.plan].map(s=>s.filmTime+s.end-s.start));
       let id=Math.max(-1,...state.visible.map(c=>c.id),...state.imports.review.map(c=>c.id))+1;const added=[];
       for(const {c,i} of selected){const index=inventory.length+added.length,sourceKey=randomUUID();added.push({...c,sourceKey});
        for(const segment of input.mediaImport.plan.filter(s=>s.index===i)){
         const item={...segment,index,sourceKey,filmTime:time};
         state.imports.plan.push(item);
         state.imports.review.push({id,start:item.start,end:item.end,timeline:time,scene:item.scene,excluded:false});
         if(input.mediaImport.cameraTrack!=='rear')previousOrder.push(id);
         id++;
         time+=item.end-item.start;
        }
       }
       state.imports.sources.push(...added);state.order=previousOrder;
      }else{
      const changes=input.batch ?? [input];
      if(!Array.isArray(changes)||changes.length<1||changes.length>(largeAI?aiClips.size:400)||new Set(changes.map(c=>c?.id)).size!==changes.length)throw Object.assign(new Error('Ogiltig grupp av klippändringar.'),{status:400});
      const isBatch=Boolean(input.batch);
      for(const change of changes){
      if(!change||!Number.isInteger(change.id)||(isBatch&&(change.move!==undefined||change.split!==undefined||change.reset!==undefined||change.history!==undefined)))throw Object.assign(new Error('Gruppändringar får bara korta eller ta bort klipp.'),{status:400});
      const input=change;
      const current=aiClips?aiClips.get(input.id):compile(state).clips.find(clip=>clip.id===input.id);
      if (!current) throw Object.assign(new Error('Klippet finns inte.'),{status:400});
      if(input.reviewRange!==undefined){
        const r=input.reviewRange,from=Math.round(r?.from*25)/25,to=Math.round(r?.to*25)/25;
        if(!r||!Number.isFinite(r.from)||!Number.isFinite(r.to)||from<current.first||to>current.last||to-from<.0399||typeof r.keep!=='boolean')throw Object.assign(Error('Ogiltigt granskningsintervall.'),{status:400});
        const points=[...new Set([current.first,current.last,current.from,current.to,from,to])].sort((a,b)=>a-b),order=entries(state).map(e=>e.id),ids=[];let nextId=Math.min(0,...order)-1;
        state.pieces??={};
        for(let i=1;i<points.length;i++){const first=points[i-1],last=points[i],mid=(first+last)/2;if(last-first<.001)continue;const id=ids.length?nextId--:current.id;ids.push(id);
          if(current.clipName)state.clipNames[id]=current.clipName;
          const keep=mid>=from&&mid<to?r.keep:!current.omit&&mid>=current.from&&mid<current.to;
          state.pieces[id]={...state.pieces[current.id],sourceId:current.sourceId,first,last,...(current.angle?{angle:current.angle}:{}),...(current.rotationDegrees!==undefined?{rotationDegrees:current.rotationDegrees}:{})};state.edits[id]={from:first,to:last,omit:!keep};
        }
        order.splice(order.indexOf(current.id),1,...ids);state.order=order;
      } else if (input.move !== undefined) {
        const order=entries(state).map(item=>item.id);
        const from=order.indexOf(input.id);
        const before=input.move===null ? order.length : order.indexOf(input.move);
        if (before<0) throw Object.assign(new Error('Klippets nya plats finns inte.'),{status:400});
        if (from!==before) {
          order.splice(from,1);
          order.splice(before-(from<before ? 1 : 0),0,input.id);
          state.order=order;
        }
      } else if (input.split !== undefined) {
        const point=Math.round(input.split*25)/25;
        if (!Number.isFinite(input.split) || current.omit || point-current.from<.1999 || current.to-point<.1999) {
          throw Object.assign(new Error('Flytta spelhuvudet längre in i klippet för att dela det.'),{status:400});
        }
        const order=entries(state).map(item=>item.id);
        const pieceId=Math.min(0,...order)-1;
        state.pieces ??= {};
        const piece={...state.pieces[input.id],sourceId:current.sourceId,...(current.angle?{angle:current.angle}:{}),...(current.rotationDegrees!==undefined?{rotationDegrees:current.rotationDegrees}:{})};
        state.pieces[input.id]={...piece,first:current.first,last:point};
        state.pieces[pieceId]={...piece,first:point,last:current.last};
        if(current.clipName)state.clipNames[pieceId]=current.clipName;
        state.edits[input.id]={from:current.from,to:point,omit:false};
        state.edits[pieceId]={from:point,to:current.to,omit:false};
        state.transitions=state.transitions?.map(transition=>transition.left===input.id?{...transition,left:pieceId}:transition);
        order.splice(order.indexOf(input.id)+1,0,pieceId);
        state.order=order;
      } else {
        const from=Math.round(input.from*25)/25;
        const to=Math.round(input.to*25)/25;
        const valid=Number.isFinite(input.from) && Number.isFinite(input.to) &&
          from>=current.first && to<=current.last &&
          Math.round((to-from)*25)>=Math.min(5,Math.round((current.last-current.first)*25)) &&
          typeof input.omit==='boolean';
        if (!input.reset && !valid) throw Object.assign(new Error('Välj en start och ett slut inom klippet.'),{status:400});
        if (input.reset || (from===current.first && to===current.last && !input.omit)) delete state.edits[input.id];
        else state.edits[input.id]={from,to,omit:input.omit};
      }
      }
      }
      if(input.aiEvidence!==undefined){
        const evidence=input.aiEvidence;
        if(!Array.isArray(evidence)||evidence.length>(largeAI?compile(state).clips.length:400)||!Number.isFinite(input.targetSeconds)||input.targetSeconds<=0||input.targetSeconds>36000)throw Object.assign(Error('Ogiltigt AI-underlag.'),{status:400});
        const before=aiClips??new Map(compile({...state,...previous}).clips.map(c=>[c.id,c])),after=compile(state).clips;
        const afterById=new Map(after.map(c=>[c.id,c]));
        const records=evidence.map(e=>{const b=before.get(e.id),c=afterById.get(e.id);if(!b||!c||b.omit||typeof e.reason!=='string'||typeof e.observations!=='string'||e.reason.length>4000||e.observations.length>4000)throw Object.assign(Error('Ogiltig AI-motivering.'),{status:400});return {sourceId:c.sourceId,mediaIndex:c.mediaIndex,sourceKey:c.sourceKey,first:b.from,last:b.to,from:c.from,to:c.to,omit:c.omit,calm:e.calm===true||undefined,personSamples:validPersonSamples(e.personSamples,b),reason:e.reason,observations:e.observations};});
        state.aiReview={revision:state.revision+1,targetSeconds:input.targetSeconds,records};
        for(const entry of evidence){
          const clip=afterById.get(entry.id);
          if([90,180,270].includes(entry.rotationDegrees)&&clip.rotationDegrees===undefined){
            rotatePiece(state,clip,entry.rotationDegrees);
            clip.rotationDegrees=entry.rotationDegrees;
          }
        }
        if(largeAI&&input.aiTransitions)applySoftTransitions(state,input.aiTransitions,after,input.cameraCuts,evidence);
        if(input.cameraCuts)applyCameraCuts(state,after,input.cameraCuts);
        const unused=new Set(candidates.filter(id=>afterById.get(id)?.omit));
        if(unused.size){
          state.order=state.order.filter(id=>!unused.has(id));
          for(const id of unused){delete state.pieces[id];delete state.edits[id];delete state.clipNames[id];}
        }
      }
      state.undo.push(previous);
      if (state.undo.length>50) state.undo.shift();
      master.redo=[];
      }
      if(input.history!==undefined)master.autoGps=await gpsView(master);
      if(state!==master)master.rearTimeline=Object.fromEntries(rearFields.map(key=>[key,state[key]]));
      const next = describe(editingRear?(state===master?await rearTimeline(master):state):master);
      if (!editingRear&&input.cameraReturn===undefined&&!next.duration&&next.clips.length) throw Object.assign(new Error('Behåll minst ett klipp.'),{status:400});
      master.revision++;
      await fs.writeFile(pending,JSON.stringify({revision:master.revision,...historyValues(master),undo:master.undo,redo:master.redo}),{flag:'wx'});
      await fs.rename(pending,editFile);
      return {...next,revision:master.revision};
    } finally {
      await fd.close();
      await fs.rm(lock,{force:true});
      await fs.rm(pending,{force:true});
    }
  }

  async function handle(req,send,route) {
    const editingRear=route==='/tidslinje/data/bak';
    const saveEdit=input=>save(input,false,editingRear);
    if(route==='/tidslinje/gps'){
      if(req.method==='GET'){const data=await prepareGps();return send(200,{...gps.status(),threshold:data.threshold});}
      if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
      if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
      let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'För stor begäran.'});}
      let input;try{input=JSON.parse(body);}catch{return send(400,{error:'Ogiltig GPS-begäran.'});}
      if(!Number.isInteger(input?.revision))return send(400,{error:'Ogiltig tidslinjeversion.'});
      const state=await load();
      if(state.revision!==input.revision)return send(409,{error:'Tidslinjen har ändrats. Ladda om projektet.'});
      gps.ensure(await sources(state),input.checkSources===true?{verify:true}:{force:true});
      return send(202,gps.status());
    }
    if (req.method==='GET' && route==='/tidslinje') return send(200,await fs.readFile(path.join(codeRoot,'timeline.html'),'utf8'),'text/html');
    if (req.method==='GET' && route==='/tidslinje.js') return send(200,await fs.readFile(path.join(codeRoot,'timeline.js'),'utf8'),'text/javascript');
    if(route==='/tidslinje/vy'){
      const file=path.join(run,'timeline-view.json');
      if(req.method==='GET'){try{return send(200,await read(file));}catch(e){if(e.code==='ENOENT')return send(200,null);throw e;}}
      if(req.method!=='PUT')return send(405,{error:'Metoden stöds inte.'});
      if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
      let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'För stor begäran.'});}
      let v;try{v=JSON.parse(body);}catch{return send(400,{error:'Ogiltig vy.'});}
      if(!v||!Number.isFinite(v.scale)||v.scale<.0001||v.scale>150||!Number.isFinite(v.head)||v.head<0||!Number.isFinite(v.left)||v.left<0)return send(400,{error:'Ogiltig vy.'});
      const value={scale:v.scale,head:v.head,left:v.left},pending=file+'.'+randomUUID();
      try{await fs.writeFile(pending,JSON.stringify(value),{flag:'wx'});await fs.rename(pending,file);}finally{await fs.rm(pending,{force:true});}
      return send(200,value);
    }
    if(route==='/tidslinje/farg'&&req.method==='GET'){
      const data=await prepareGps();
      const {clips}=compile(data);
      const review=colorReview(clips,data.aiReview);
      const originalPlan=[...data.film.plan,...(data.imports?.plan||[])];
      const byId=new Map([...data.visible,...(data.imports?.review||[])].map((clip,index)=>[clip.id,originalPlan[index]]));
      const clipRotations=new Map(clips.map(clip=>[clip.id,clip.rotationDegrees]));
      for(const span of review.segments){
        const {overlay}=displayGps(data,byId.get(span.sourceId),span.sourceId,span.from,span.to);
        span.gpsOverlay=overlay;
        const rotationDegrees=clipRotations.get(span.id);
        if(rotationDegrees!==undefined)span.rotationDegrees=rotationDegrees;
      }
      const filtered=gpsOverlays.filterGaugeWindows(review.segments);
      for(const [i,speed] of filtered.entries()){
        const overlay=review.segments[i].gpsOverlay;
        if(overlay.speed.length)overlay.gaugeSpeed=speed;
      }
      return send(200,{revision:data.revision,gpsVersion:gpsVersion(data),...review});
    }
    if (route!=='/tidslinje/data'&&!editingRear) return send(404,{error:'Sidan hittades inte.'});
    if (req.method==='GET'){
      const state=await prepareGps();
      return send(200,describe(editingRear?await rearTimeline(state):state));
    }
    if (req.method!=='PUT') return send(405,{error:'Metoden stöds inte.'});
    if (req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'Ogiltigt ursprung.'});
    let body='';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body+=chunk;
      if (body.length>1048576) return send(413,{error:'För stor begäran.'});
    }
    let input;
    try { input=JSON.parse(body); } catch { return send(400,{error:'Ogiltig klippändring.'}); }
    if(input?.minAltitude!==undefined){
      if(!Number.isInteger(input.revision)||Object.keys(input).length!==2||!Number.isInteger(input.minAltitude)||input.minAltitude<0||input.minAltitude>9999)
        return send(400,{error:'Ange en höjdgräns mellan 0 och 9 999 meter.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.transition!==undefined){
      const edit=input.transition;
      const clipId=id=>id===null||Number.isSafeInteger(id);
      if(!edit||!Number.isInteger(input.revision)||Object.keys(input).length!==2
         ||!clipId(edit.left)||!clipId(edit.right)||edit.left===edit.right
         ||(edit.remove!==true&&(!['black','white','transparent'].includes(edit.color)||edit.color==='transparent'&&!edit.audio||!Number.isFinite(edit.duration)
             ||edit.duration<.2||edit.duration>4||typeof edit.audio!=='boolean')))
        return send(400,{error:'Välj en övergång mellan 0,2 och 4 sekunder.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.title!==undefined){
      const title=input.title;
      const validId=typeof title?.id==='string'&&/^[a-f0-9-]{36}$/.test(title.id);
      if(!title||!Number.isInteger(input.revision)||Object.keys(input).length!==2
          ||(title.id!==undefined&&!validId)
          ||(title.remove===true?!validId:(
            typeof title.text!=='string'||!title.text.trim()||title.text.length>120
            ||/[\x00-\x09\x0b-\x1f\x7f]/.test(title.text)||title.text.split('\n').length>3
            ||!Number.isFinite(title.from)||!Number.isFinite(title.to))))
        return send(400,{error:'Ange upp till 120 tecken på högst tre rader och välj en tid.'});
      if(title.remove!==true&&title.sizePercent!==undefined&&
         (!Number.isInteger(title.sizePercent)||title.sizePercent<50||title.sizePercent>200))
        return send(400,{error:'Välj en teckenstorlek mellan 50 och 200 procent.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.clipRotation!==undefined){
      const rotation=input.clipRotation;
      if(!Number.isInteger(input.revision)||Object.keys(input).length!==2
          ||!rotation||!Number.isSafeInteger(rotation.id)||![0,90,180,270].includes(rotation.degrees))
        return send(400,{error:'Välj en giltig bildrotation.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.clipName!==undefined){
      const label=input.clipName;
      if(!label||!Number.isSafeInteger(label.id)||typeof label.name!=='string'||label.name.length>80
          ||/[\x00-\x1f\x7f]/.test(label.name)||!Number.isInteger(input.revision)||Object.keys(input).length!==2)
        return send(400,{error:'Ange ett klippnamn på högst 80 tecken.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.timelineAudio!==undefined){
      const edit=input.timelineAudio;
      const validIndex=Number.isSafeInteger(edit?.index)&&edit.index>=0;
      const validTime=value=>Number.isFinite(value)&&value>=0;
      const validLoop=value=>value===null||typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
      if(!Number.isInteger(input.revision)||Object.keys(input).length!==2
        ||!(edit?.action==='remove'&&validIndex||edit?.action==='split'&&validIndex&&validTime(edit.at)
          ||edit?.action==='save'&&(edit.index===undefined||validIndex)&&validTime(edit.time)&&validTime(edit.offset)&&edit.offset<=86400
            &&Number.isFinite(edit.duration)&&edit.duration>=.2&&edit.duration<=300&&validLoop(edit.loopId)
            &&(edit.fades===undefined||edit.fades===null||[edit.fades.in,edit.fades.out].every(t=>validTime(t)&&t<=10))
            &&(edit.volume===undefined||validTime(edit.volume)&&edit.volume<=1.25)))
        return send(400,{error:'Ogiltig ljudändring.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.musicParts!==undefined){
      const parts=input.musicParts;
      if(!Number.isInteger(input.revision)||Object.keys(input).length!==2||!Array.isArray(parts)||!parts.length||parts.length>12||
        !parts.every(part=>part&&Number.isSafeInteger(part.clipId)&&Number.isFinite(part.from)&&Number.isFinite(part.to)&&part.from>=0&&part.to-part.from>=(part.loopId===undefined?2.999:.199)&&part.to-part.from<=18.001&&
          (part.loopId===undefined||part.loopId===null||typeof part.loopId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(part.loopId))))
        return send(400,{error:'Ogiltigt musikförslag.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.musicIntro!==undefined){
      if((input.musicIntro!==null&&typeof input.musicIntro!=='boolean'&&!Number.isSafeInteger(input.musicIntro))||!Number.isInteger(input.revision)||(input.musicOverride!==undefined&&input.musicOverride!==true)||Object.keys(input).some(k=>!['revision','musicIntro','musicFrom','musicOverride'].includes(k))
         ||(input.musicFrom!==undefined&&(!Number.isFinite(input.musicFrom)||input.musicFrom<0||input.musicIntro===null||typeof input.musicIntro==='boolean')))
        return send(400,{error:'Ogiltig musikändring.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.clipGroup!==undefined){
      if(!input.clipGroup||!Number.isInteger(input.revision)||Object.keys(input).some(k=>k!=='revision'&&k!=='clipGroup'))return send(400,{error:'Ogiltig gruppändring.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if(input?.gpsRange!==undefined){
      if(!input.gpsRange||!Number.isInteger(input.revision)||Object.keys(input).some(k=>k!=='revision'&&k!=='gpsRange'))return send(400,{error:'Ogiltig GPS-ändring.'});
      try{return send(200,await saveEdit(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if (!input || input.mediaImport!==undefined || input.gps!==undefined || !Number.isInteger(input.revision) || (input.batch!==undefined ? (!Array.isArray(input.batch)||input.history!==undefined) : (input.history === undefined ? !Number.isInteger(input.id) : !['undo','redo'].includes(input.history)))) return send(400,{error:'Ogiltig klippändring.'});
    try { return send(200,await saveEdit(input)); }
    catch (error) { if (error.status) return send(error.status,{error:error.message}); throw error; }
  }

  async function sources(state){state??=await load();return [...await read(path.join(root,'alperna-engine','clips.json')),...(state.imports?.sources||[])];}
  async function cameraSources(){
    const state=await load(false),inventory=await sources(state),recordings=new Map();
    for(const segment of [...state.film.plan,...(state.imports?.plan??[])]){
      const {index,start,end}=segment;
      const range=recordings.get(index);
      if(range){range.from=Math.min(range.from,start);range.to=Math.max(range.to,end);}
      else recordings.set(index,{id:index,mediaIndex:index,sourceStart:0,from:start,to:end});
    }
    return {inventory,clips:[...recordings.values()]};
  }
  async function importMedia(mediaImport,revision){const result=await save({mediaImport,revision});await prepareGps();return result;}
  async function source(index){
    const [film,state]=await Promise.all([read(path.join(run,'filmplan.json')),loadEdits()]);
    if(!film.plan.some(s=>s.index===index)&&!state.imports?.plan?.some(s=>s.index===index))return null;
    return (await sources(state))[index];
  }
  async function applyAI(input){if(!input||!Number.isInteger(input.revision)||!Array.isArray(input.batch)||!Array.isArray(input.aiEvidence)||new Set(input.aiEvidence.map(e=>e.id)).size!==input.aiEvidence.length)throw Error('Ogiltigt AI-underlag.');return save({revision:input.revision,batch:input.batch,aiEvidence:input.aiEvidence,targetSeconds:input.targetSeconds,cameraCuts:input.cameraCuts,aiTransitions:input.aiTransitions,includeRear:input.includeRear===true},true);}
  return {handle,snapshot,sources,source,cameraSources,importMedia,applyAI,manualCameraAngle:(revision,angle)=>save({revision,manualCameraAngle:angle}),insertCameraSource:(revision,selection)=>save({revision,cameraSourceInsert:selection}),
    rearState:async()=>{
      const master=await prepareGps(),rear=await rearTimeline(master);
      return {...describe(rear),returnTargets:rearReturnTargets(master,rear).map(({clip,time})=>({id:clip.id,time,duration:clip.last-clip.first}))};
    },
    moveRearClip:(revision,selection)=>save({revision,cameraMove:selection}),
    returnRearClip:(revision,id)=>save({revision,cameraReturn:id}),musicSuggestions,musicCriteria,registerDiagnostics,analysisState,analysisTrack};
};



// Project storage lives alongside the app; original media is referenced, never moved.
module.exports.projects=function(root,{probe,chooseFolder,chooseFiles}={}){
 const home=path.join(root,'Projekt');
 const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
 async function state(dir){try{return await read(path.join(dir,'project-state.json'));}catch(e){if(e.code==='ENOENT')return {};throw e;}}
 async function resolve(id,includeArchived=false){
  if(id==='legacy'){if(!includeArchived&&(await state(root)).archived)throw Error('Projektet ligger bland raderade projekt. Återställ det via Projekt.');return root;}
  if(!valid(id))throw Error('Ogiltigt projekt.');
  const dir=path.join(home,id),real=await fs.realpath(dir);
  if((await fs.lstat(dir)).isSymbolicLink()||real!==path.join(await fs.realpath(home),id))throw Error('Projektmappen får inte vara en länk.');
  const meta=await read(path.join(dir,'project.json'));
  if(meta.id!==id||meta.schema!==1)throw Error('Projektet kunde inte läsas.');
  if(!includeArchived&&(await state(dir)).archived)throw Error('Projektet ligger bland raderade projekt. Återställ det via Projekt.');
  return dir;
 }
 async function list(){
  const items=[{id:'legacy',name:'Befintligt projekt',...await state(root)}];
  for(const entry of await fs.readdir(home,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){
   if(!entry.isDirectory()||!valid(entry.name))continue;
   try{const dir=await resolve(entry.name,true);items.push({...await read(path.join(dir,'project.json')),...await state(dir)});}catch{/* Incomplete imports are not selectable. */}
  }
  return items;
 }
 async function atomic(file,data){const pending=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(pending,JSON.stringify(data),{flag:'wx',mode:0o600});await fs.rename(pending,file);}finally{await fs.rm(pending,{force:true});}}
 let managing=false;
 async function manage(action,input){
  if(managing)throw Error('Ett projekt håller redan på att sparas eller ändras.');managing=true;
  try{
   if(!input||!['spara','radera','aterstall'].includes(action))throw Error('Ogiltig projektåtgärd.');
   const dir=await resolve(input.id,action==='aterstall'),prior=await state(dir);
   if(action==='spara'){
    const files=['project.json','alperna-engine/clips.json','review-project.json','redigeringsregister.txt','kameror.json','studio-dialog.json','studio-dialog-proposal.json','studio-dialog-undo.json','tmp/alperna-app-run/filmplan.json','tmp/alperna-app-run/timeline-edits.json','tmp/alperna-app-run/timeline-view.json','tmp/alperna-app-run/chapters.json','tmp/alperna-app-run/cues.json'];
    const contents={};for(const name of files){try{contents[name]=await fs.readFile(path.join(dir,name),'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}}
    if(!contents['tmp/alperna-app-run/filmplan.json'])throw Error('Projektet har ingen klippplan att spara.');
    const revision=contents['tmp/alperna-app-run/timeline-edits.json']?JSON.parse(contents['tmp/alperna-app-run/timeline-edits.json']).revision:0;
    if(!Number.isInteger(input.revision)||input.revision!==revision)throw Error('Projektet har ändrats i ett annat fönster. Ladda om och spara igen.');
    if(input.instructions!==undefined){if(typeof input.instructions!=='string'||!input.instructions.trim()||input.instructions.length>8000)throw Error('Skriv klippdirektiv (högst 8 000 tecken).');contents['redigeringsregister.txt']=input.instructions;}
    const savedAt=new Date().toISOString(),folder=path.join(dir,'Sparade-projekt');await fs.mkdir(folder,{recursive:true});
    const checkpoint=randomUUID()+'.json';await atomic(path.join(folder,checkpoint),{schema:1,projectId:input.id,revision,savedAt,files:contents});
    if(input.instructions!==undefined){const file=path.join(dir,'redigeringsregister.txt'),pending=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(pending,input.instructions,{flag:'wx',mode:0o600});await fs.rename(pending,file);}finally{await fs.rm(pending,{force:true});}}
    const next={...prior,savedAt,savedRevision:revision,checkpoint};await atomic(path.join(dir,'project-state.json'),next);return next;
   }
   const next={...prior,archived:action==='radera',archivedAt:action==='radera'?new Date().toISOString():null};
   await atomic(path.join(dir,'project-state.json'),next);return next;
  }finally{managing=false;}
 }
 let importing=false,picking=false;
 async function create(input,{prepareOnly=false,cameraIdentity}={}){
  if(importing)throw Error('Ett projekt importeras redan. Vänta tills det är klart.');
  const empty=!prepareOnly&&input?.files===undefined&&typeof input?.source==='string'&&!input.source.trim();
  if(!input||typeof input.name!=='string'||!input.name.trim()||input.name.length>100||/[\x00-\x1f]/.test(input.name)||(typeof input.source!=='string'&&!Array.isArray(input.files))||typeof input.instructions!=='string'||input.instructions.length>7800||!Number.isFinite(input.minutes)||input.minutes<1||input.minutes>600)throw Error('Ange projektnamn, önskad längd (1–600 minuter) och klippdirektiv.');
  importing=true;
  try{
   const explicit=input.files!==undefined,app=await fs.realpath(root);let source='';const files=[],skipped=[];const skip=(file,reason)=>skipped.push({file,reason});
   if(explicit){
    if(!Array.isArray(input.files)||!input.files.length||input.files.length>10000||input.files.some(f=>typeof f!=='string'||!path.isAbsolute(f)))throw Error('Välj en eller flera filmfiler.');
    for(const selected of input.files){try{const file=await fs.realpath(selected);if(!/\.(mp4|mov|m4v)$/i.test(file)||!(await fs.stat(file)).isFile()){skip(selected,'Filtypen stöds inte.');continue;}if(!files.includes(file))files.push(file);}catch(e){if(!['ENOENT','EACCES','EPERM','ELOOP'].includes(e.code))throw e;skip(selected,'Filen saknas eller går inte att läsa.');}}
    source=path.dirname(files[0]||input.files[0]);
   }else if(!empty){
    if(typeof input.source!=='string'||!input.source.trim())throw Error('Välj en filmmapp eller en eller flera filmfiler.');
    source=await fs.realpath(input.source);if(source===app||source.startsWith(app+path.sep))throw Error('Välj en filmmapp utanför programmappen, eller välj enskilda filmer med Välj filmfiler.');
    if(!(await fs.stat(source)).isDirectory())throw Error('Välj en mapp med filmer eller använd Välj filmfiler.');
   }
   async function walk(dir){let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(e){if(dir===source||!['ENOENT','EACCES','EPERM'].includes(e.code))throw e;skip(dir,'Undermappen går inte att läsa.');return;}for(const e of entries){
    if(e.name.startsWith('.'))continue;
    const file=path.join(dir,e.name);if(file===app)continue;
    if(e.isDirectory())await walk(file);else if(e.isFile()&&/\.(mp4|mov|m4v)$/i.test(e.name)){files.push(file);if(files.length>10000)throw Error('Välj en mindre filmmapp (högst 10 000 filer).');}
   }}
   if(!explicit&&!empty)await walk(source);files.sort();if(!empty&&!files.length)throw Error('Inga läsbara filmfiler hittades. '+skipped.length+' filer eller mappar hoppades över. Inget har ändrats.');
   const clips=[],plan=[],review=[];let time=0;
   for(const file of files){
    let data;try{await fs.access(file,fs.constants.R_OK);data=await probe(file);}catch(e){if(e.code==='ENOENT'&&e.syscall?.startsWith('spawn'))throw Error('Videoverktyget ffprobe saknas.');skip(file,'Filen saknas, är oläsbar eller kunde inte analyseras.');continue;}const video=data?.streams?.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
    const duration=Math.floor(Number(video?.duration||data?.format?.duration)*25)/25;
    if(!video||!Number.isFinite(duration)||duration<.2||!video.width||!video.height){skip(file,'Ingen läsbar video med giltig längd.');continue;}
    const index=clips.length;const timecode=data.streams.find(stream=>stream.codec_tag_string==='tmcd'&&stream.tags?.timecode);
    const cameraMetadata={format:{tags:data.format?.tags},streams:[{codec_type:'video',tags:video.tags,avg_frame_rate:video.avg_frame_rate},...(timecode?[timecode]:[])]};
    clips.push({file,duration,video,cameraMetadata,audio:data.streams.some(s=>s.codec_type==='audio'),...cameraIdentity});
    for(let start=0;start<duration;){
     let end=Math.min(duration,start+50);if(duration-end<.2)end=duration;
     const scene=path.basename(file),id=plan.length;
     plan.push({index,start,end,filmTime:time,scene,speed:[],place:null,reuse:false});
     review.push({id,start,end,timeline:time,scene,excluded:false});
     time=Math.round((time+end-start)*25)/25;start=end;
     if(plan.length>20000)throw Error('För mycket material i ett projekt. Välj en mindre mapp.');
    }
   }
   if(!empty&&!clips.length)throw Error('Inga läsbara filmfiler hittades. '+skipped.length+' filer hoppades över. Inget har ändrats.');
   if(prepareOnly)return {clips,plan,review,skipped};
   await fs.mkdir(home,{recursive:true});
   const id=randomUUID(),staging=path.join(home,'.import-'+id),dir=path.join(home,id),run=path.join(staging,'tmp','alperna-app-run');
   const meta={schema:1,id,name:input.name.trim(),created:new Date().toISOString(),source,minutes:input.minutes,files:clips.length,duration:time,skipped};
   await fs.mkdir(run,{recursive:true});await fs.mkdir(path.join(staging,'alperna-engine'));
   const write=(name,value)=>fs.writeFile(path.join(staging,name),JSON.stringify(value),{flag:'wx',mode:0o600});
   await write('alperna-engine/clips.json',clips);await write('review-project.json',{clips:review});
   await write('tmp/alperna-app-run/filmplan.json',{projectSchema:1,summary:'Inga bilder eller GPS-data har analyserats.',plan});
   await write('tmp/alperna-app-run/chapters.json',[[0,meta.name]]);await write('tmp/alperna-app-run/cues.json',[]);
   await write('studio-dialog.json',[]);
   await fs.writeFile(path.join(staging,'redigeringsregister.txt'),'Önskad slutlängd: '+input.minutes+' minuter.\n'+input.instructions,{flag:'wx',mode:0o600});
   await write('project.json',meta);await fs.rename(staging,dir);
   if(clips.length)gpsService({root:dir,codeRoot:root}).ensure(clips);
   return meta;
  }finally{importing=false;}
 }
 async function handle(req,send,route){
  if(route==='/projekt'&&req.method==='GET')return send(200,{projects:await list()});
  if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
  if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
  try{
   if(route==='/projekt/valj-filer'){
    if(picking)return send(409,{error:'Filväljaren är redan öppen.'});picking=true;
    try{return send(200,{files:await chooseFiles()});}finally{picking=false;}
   }
   if(route==='/projekt/valj-mapp'){
    if(picking)return send(409,{error:'Mappväljaren är redan öppen.'});picking=true;
    try{return send(200,{source:await chooseFolder()});}finally{picking=false;}
   }
   if(!['/projekt','/projekt/spara','/projekt/radera','/projekt/aterstall','/projekt/media'].includes(route))return send(404,{error:'Sidan hittades inte.'});
   req.setEncoding('utf8');let body='';for await(const chunk of req){body+=chunk;if(body.length>2000000)return send(413,{error:'För stor begäran.'});}
   if(route==='/projekt/media'){
    const input=JSON.parse(body),dir=await resolve(input.id);
    if(!Number.isInteger(input.revision))throw Error('Ogiltig projektversion.');
    const cameraTrack=input.cameraTrack;
    if(cameraTrack!==undefined&&!['front','rear'].includes(cameraTrack))throw Error('Välj Kamera 1 eller Kamera 2.');
    const cameraIdentity=cameraTrack?{cameraRole:cameraTrack}:undefined;
    const media=await create({name:'Mediaimport',source:input.source,files:input.files,minutes:1,instructions:''},{prepareOnly:true,cameraIdentity});
    const result=await module.exports(dir,root).importMedia({...media,cameraTrack},input.revision);
    return send(200,{...result,skipped:media.skipped});
   }
   if(route!=='/projekt')return send(200,await manage(route.split('/').at(-1),JSON.parse(body)));
   return send(201,await create(JSON.parse(body)));
  }catch(e){return send(e.status||400,{error:e.message});}
 }
 return {resolve,list,create,manage,handle};
};

const colorReview=(function(){const module={exports:{}};
'use strict';
// Pure interval comparison; no inference from filenames or missing AI evidence.
module.exports=function colorReview(clips,review){
 const records=review?.records||[],segments=[];
 const metrics={raw:0,current:0,analyzed:0,aiKept:0,aiOmitted:0,restored:0,removed:0,unassessed:0};
 for(const c of clips){
  const refs=records.filter(r=>r.sourceId===c.sourceId&&r.mediaIndex===c.mediaIndex&&r.sourceKey===c.sourceKey);
  const points=[c.first,c.last,c.from,c.to];for(const r of refs)points.push(r.first,r.last,r.from,r.to);
  const bounds=[...new Set(points.map(x=>Math.round(x*25)/25).filter(x=>x>=c.first&&x<=c.last))].sort((a,b)=>a-b);
  for(let i=1;i<bounds.length;i++){
   const from=bounds[i-1],to=bounds[i],mid=(from+to)/2,len=to-from;if(len<.001)continue;
   const r=refs.find(r=>mid>=r.first&&mid<r.last),kept=!c.omit&&mid>=c.from&&mid<c.to;
   const aiKept=r?!r.omit&&mid>=r.from&&mid<r.to:null;
   const color=r?(kept!==aiKept?'manual':aiKept?'kept':'omitted'):'unknown';
   const label=color==='manual'?(kept?'Du har återställt':'Du har valt bort'):color==='kept'?'AI behöll':color==='omitted'?'AI valde bort':'Ej bedömt i senaste AI-körningen';
   segments.push({id:c.id,sourceId:c.sourceId,mediaIndex:c.mediaIndex,sourceKey:c.sourceKey,sourceStart:c.sourceStart,from,to,time:metrics.raw,kept,aiKept,color,label,reason:r?.reason||'',observations:r?.observations||'',scene:c.scene||''});
   metrics.raw+=len;if(kept)metrics.current+=len;
   if(r){metrics.analyzed+=len;metrics[aiKept?'aiKept':'aiOmitted']+=len;if(kept&&!aiKept)metrics.restored+=len;if(!kept&&aiKept)metrics.removed+=len;}else metrics.unassessed+=len;
  }
 }
 for(const key of Object.keys(metrics))metrics[key]=Math.round(metrics[key]*25)/25;
 return {segments,metrics,targetSeconds:review?.targetSeconds??null,aiRevision:review?.revision??null};
};

return module.exports;})();
