'use strict';
// Derived solely from camera GPS fixes. No model guesses or network lookups.
const finite=Number.isFinite;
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
 let end=label.to;
 for(let i=first+1;i<labels.length && labels[i].from<=end+.001 && end<start+5.8;i++)end=labels[i].to;
 end=Math.min(to-.25,start+5.8,end);
 return {place:end>start?label.text:null,placeAt:start-from,placeUntil:end-from};
}
function labelAt(current,places){
 let best=2.5,name='';
 for(const p of places){const km=distance(current,p);if(km<best){best=km;name=p.name;}}
 const parts=[];if(name)parts.push(name);
 if(finite(current.alt)&&current.alt>=-500&&current.alt<=10000)parts.push(Math.round(current.alt)+' m ö.h.');
 return parts.join(' · ');
}
function segment(s,fixes,places,{threshold=80}={}){
 if(!finite(threshold)||threshold<0||threshold>180)throw Error('Ogiltig hastighetsgräns.');
 const speed=[],inside=fixes.filter(f=>f.t>=s.start&&f.t<s.end);
 let holdUntil=-Infinity;
 for(let i=1;i<fixes.length;i++){
  const a=fixes[i-1],b=fixes[i],dt=(b.utc-a.utc)/1000,mediaDt=b.t-a.t;
  if(a.t>=s.end)break;
  if(b.t<=s.start-3)continue;
  if(dt<.7||dt>3||mediaDt<.7||mediaDt>3||Math.abs(dt-mediaDt)>.25){holdUntil=-Infinity;continue;}
  const kph=distance(a,b)*3600/dt;
  if(!finite(kph)||kph>180){holdUntil=-Infinity;continue;}
  if(kph>=threshold)holdUntil=b.t+3;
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
   const text=labelAt(prev,nearby);
   if(!text)continue;
   const last=labels.at(-1),start=prev.t-s.start,end=next.t-s.start;
   if(last&&last.text===text&&Math.abs(last.to-start)<.001)last.to=end;
   else labels.push({from:start,to:end,text});
  }
 }
 return {speed,labels,...captionForCut(labels,0,s.end-s.start),fixes:inside.length};
}
function trim(segment,from,to){
 const speed=(segment.speed||[]).flatMap(p=>{const a=Math.max(p.from,from),b=Math.min(p.to,to);return b>a?[{...p,from:a-from,to:b-from}]:[];});
 if(segment.labels)return {speed,...captionForCut(segment.labels,from,to)};
 const begin=segment.placeAt??.25,end=segment.placeUntil??Math.min(segment.end-segment.start-.25,begin+5.8);
 const placeAt=Math.max(0,begin-from),placeUntil=Math.min(to-from,end-from);
 return {speed,place:segment.place&&placeUntil>placeAt?segment.place:null,placeAt,placeUntil};
}
module.exports={key,prepare,segment,trim,distance};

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
