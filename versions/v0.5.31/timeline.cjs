const fs = require('node:fs/promises');
const {randomUUID,createHash} = require('node:crypto');
const path = require('node:path');
const gpsOverlays=(function(){const module={exports:{}};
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

return module.exports;})();
const gpsService=(function(){const module={exports:{}};
'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto'),{promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);
const overlays=(function(){const module={exports:{}};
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

return module.exports;})();
module.exports=function({root,codeRoot,load,sources,save,telemetry,run=execFile,timeoutMs}){
 const file=path.join(root,'gps-status.json');let running=false,current=null;
 function bounded(work, limit=timeoutMs??45000){return new Promise((resolve,reject)=>{
  let settled=false;const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);};
  const timer=setTimeout(()=>{try{work.child?.kill('SIGKILL');}catch{}finish(Object.assign(Error('GPS-läsningen överskred tidsgränsen. Källfilen har inte ändrats.'),{code:'GPS_READ_TIMEOUT'}));},limit);
  Promise.resolve(work).then(value=>finish(null,value),error=>finish(error));
 });}
 async function persist(){const pending=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(pending,JSON.stringify(current),{flag:'wx',mode:0o600});await fs.rename(pending,file);}finally{await fs.rm(pending,{force:true});}}
 async function status(){if(current)return current;try{const prior=JSON.parse(await fs.readFile(file,'utf8'));return prior.state==='running'?{...prior,state:'interrupted',message:'GPS-läsningen avbröts. Tidigare sparade överlägg finns kvar. Du kan försöka igen.'}:prior;}catch(e){if(e.code==='ENOENT')return {state:'idle',message:'GPS har inte lästs för detta projekt.'};throw e;}}
 async function start(revision,threshold=80){
  if(running)throw Object.assign(Error('GPS-läsning pågår redan.'),{status:409});
  running=true;
  try{
   const state=await load();if(state.revision!==revision)throw Object.assign(Error('Tidslinjen har ändrats. Ladda om och försök igen.'),{status:409});
   if(!Number.isFinite(threshold)||threshold<0||threshold>180)throw Object.assign(Error('Välj en hastighetsgräns mellan 0 och 180 km/h.'),{status:400});
   const reader=telemetry||require(path.join(codeRoot,'telemetri.cjs'));
   const inventory=await sources(state),segments=[...state.film.plan,...(state.imports?.plan||[])];
   const indices=[...new Set(segments.map(s=>s.index))];
   current={state:'running',started:new Date().toISOString(),done:0,total:indices.length,withGps:0,errors:[],threshold,revision,message:'Läser kamerornas GPS-data…'};await persist();
   const task=async()=>{
    let places=[];
    try{places=await bounded(reader.loadPlaces(codeRoot));if(!Array.isArray(places))throw Error('Ortslistan har ogiltigt format.');}
    catch(e){places=[];current.errors.push({sourceName:'Ortslista',code:e.code||'PLACES_UNAVAILABLE',message:'Ortsnamn kan inte läsas. GPS-position, fart och höjd undersöks ändå.'});}
    current.placesAvailable=places.length>0;
    // Merge successful measurements only. Unreadable sources retain prior overlays.
    const gps={...(state.gps||{})};let changed=0;
    for(const index of indices){
     const clip=inventory[index];current.sourceName=path.basename(clip?.file||String(index));await persist();
     try{
      if(!clip?.file)throw Error('Källfilen saknas i projektet.');
      // Long DJI recordings can contain a timed metadata packet for every frame.
      const duration=Number(clip.duration);
      const limit=timeoutMs??Math.min(900000,Math.max(180000,Math.ceil((Number.isFinite(duration)?duration:150)*3000)));
      const boundedRun=(command,args,options)=>bounded(run(command,args,{...options,timeout:limit,killSignal:'SIGKILL'}),limit);
      const fixes=overlays.prepare(await bounded(reader.readFixes(boundedRun,path.join(codeRoot,'verktyg','exiftool-master','exiftool'),clip.file),limit));
      if(!fixes.length){current.errors.push({sourceName:current.sourceName,message:'Inga användbara tidsatta GPS-punkter. Befintliga överlägg behålls.'});}
      else {current.withGps++;for(const s of segments.filter(s=>s.index===index)){const data=overlays.segment(s,fixes,places,{threshold});if(data.fixes<2&&!data.speed.length)continue;gps[overlays.key(s)]={...data,threshold};changed++;}}
     }catch(e){current.errors.push({sourceName:current.sourceName,code:e.code||null,message:e.killed?'GPS-läsningen tog för lång tid.':String(e.message).slice(0,500)});}
     current.done++;current.message='GPS läst för '+current.done+' av '+current.total+' källfiler.';await persist();
    }
    if(changed){const result=await save({revision,gps});current.revision=result.revision;current.state='ready';current.message='GPS sparad för '+current.withGps+' av '+current.total+' källfiler. Överläggen kan ångras i ett steg.';}
    else {current.state='no-data';current.message='Inga nya GPS-överlägg kunde skapas. Tidslinjen är oförändrad.';}
    if(!places.length)current.message+=' Ortslistan saknas eller är tom; inga ortsnamn har gissats.';
    current.finished=new Date().toISOString();await persist();
   };
   task().catch(async e=>{const committed=current.state==='ready';current.state=committed?'ready':'failed';current.message=committed?'GPS är sparad, men statusrapporten kunde inte sparas.':e.status===409?'Tidslinjen ändrades under GPS-läsningen. Inga nya överlägg har lagts till. Försök igen.':String(e.message);current.finished=new Date().toISOString();try{await persist();}catch{current.logWarning='Rapporten kunde inte sparas på disken.';}}).finally(()=>{running=false;});
   return current;
  }catch(e){running=false;throw e;}
 }
 return {status,start};
};

return module.exports;})();
const read = async file => JSON.parse(await fs.readFile(file,'utf8'));

module.exports = function timeline(root, codeRoot=root) {
  const run = path.join(root,'tmp','alperna-app-run');
  const editFile = path.join(run,'timeline-edits.json');
  const gps=gpsService({root,codeRoot,load,sources,save});
  const lock = editFile + '.lock';

  async function load() {
    const [film,review,saved] = await Promise.all([
      read(path.join(run,'filmplan.json')),
      read(path.join(root,'review-project.json')),
      read(editFile).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return {revision:0,edits:{}};
      }),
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

  function compile(state) {
    const edits=state.edits,visible=[...state.visible,...(state.imports?.review||[])],film={...state.film,plan:[...state.film.plan,...(state.imports?.plan||[])]};
    const plan = [];
    const clips = [];
    const mapping = [];
    let duration = 0;
    for (const entry of entries(state)) {
      const {id,index}=entry;
      const original=film.plan[index];
      const measured=state.gps?.[gpsOverlays.key(original)];
      const segment=measured?{...original,...measured}:original;
      const clip = visible[index];
      const length = Math.round((segment.end-segment.start)*25)/25;
      const first=entry.first ?? 0;
      const last=entry.last ?? length;
      const edit = edits[id];
      const from = edit?.from ?? first;
      const to = edit?.to ?? last;
      const omit = edit?.omit ?? false;
      clips.push({id,mediaIndex:segment.index,sourceKey:segment.sourceKey,sourceId:clip.id,scene:clip.scene,place:clip.place,sourceStart:clip.start,
        length,first,last,from,to,omit,time:duration});
      if (!omit) mapping.push({first:segment.filmTime+from,last:segment.filmTime+to,time:duration});
      if (omit) continue;
      const speed = segment.speed.flatMap(point => {
        const first = Math.max(point.from,from);
        const last = Math.min(point.to,to);
        return last > first ? [{...point,from:first-from,to:last-from}] : [];
      });
      const placeFrom = segment.placeAt ?? .25;
      const placeAt = Math.max(.25,placeFrom-from);
      const place = segment.place && placeFrom+5.8>from && placeAt<to-from-.25 ? segment.place : null;
      const originalOverlay=measured?gpsOverlays.trim(segment,from,to):{
        speed:speed.some(point=>point.speed>=90)?speed:[],place,placeAt,placeUntil:Math.min(to-from-.25,placeAt+5.8)
      };
      const overlay=gpsOverlays.applyMasks(originalOverlay,state.gpsMasks?.[clip.id],from);
      plan.push({...segment,start:segment.start+from,end:segment.start+to,filmTime:duration,reuse:false,...overlay});
      clips.at(-1).gpsOverlay=overlay;
      duration = Math.round((duration+to-from)*25)/25;
    }
    const retime = value => {
      const match=mapping.find(item=>value>=item.first && value<item.last);
      if (match) return match.time+value-match.first;
      const next=mapping.reduce((best,item)=>item.first>=value && (!best || item.first<best.first) ? item : best,null);
      return next?.time ?? duration;
    };
    return {film:{...film,plan},clips,duration,retime};
  }

  async function snapshot() {
    const data = await load();
    if (!Object.keys(data.edits).length && !data.order && !data.imports && !data.gps && !data.gpsMasks) return null;
    const {film,duration,retime} = compile(data);
    const [chapters,cues] = await Promise.all(['chapters.json','cues.json'].map(name=>read(path.join(run,name))));
    const retimedChapters = [];
    const anchors=chapters.map(([start,title])=>[Math.round(retime(start)*1000)/1000,title]).sort((a,b)=>a[0]-b[0]);
    if (anchors[0]?.[0]>0) anchors.unshift([0,'Alperna V3.0']);
    for (const [time,title] of anchors) {
      if (time>=duration) continue;
      if (retimedChapters.at(-1)?.[0]===time) retimedChapters.pop();
      retimedChapters.push([time,title]);
    }
    return {
      plan:Buffer.from(JSON.stringify(film)),
      sources:await sources(data),
      chapters:retimedChapters,
      cues:cues.map(([start,length,bpm,musicId],i)=>[retime(start),length,bpm,musicId??i+1]).filter(([start])=>start<duration),
    };
  }

  function describe(state) {
    const {clips,duration} = compile(state);
    return {revision:state.revision,gpsVersion:(state.gps||state.gpsMasks)?createHash('sha256').update(JSON.stringify([state.gps,state.gpsMasks])).digest('hex'):null,clips,duration,canUndo:Boolean(state.undo?.length),canRedo:Boolean(state.redo?.length)};
  }

  async function save(input,largeAI=false) {
    let fd;
    try { fd = await fs.open(lock,'wx'); }
    catch (error) {
      if (error.code==='EEXIST') throw Object.assign(new Error('Tidslinjen sparas redan. Försök igen.'),{status:409});
      throw error;
    }
    const pending = editFile+'.'+randomUUID()+'.tmp';
    try {
      const state = await load();
      if (state.revision!==input.revision) {
        throw Object.assign(new Error('Tidslinjen har ändrats. Ladda om sidan innan du sparar.'),{status:409});
      }
      const checkpoint = () => JSON.parse(JSON.stringify({edits:state.edits,order:state.order,pieces:state.pieces,imports:state.imports,gps:state.gps,gpsMasks:state.gpsMasks,aiReview:state.aiReview}));
      const previous = checkpoint();
      state.undo ??= [];
      state.redo ??= [];
      if (input.history !== undefined) {
        if (!['undo','redo'].includes(input.history)) throw Object.assign(new Error('Okänd historikåtgärd.'),{status:400});
        const source = input.history === 'undo' ? state.undo : state.redo;
        const destination = input.history === 'undo' ? state.redo : state.undo;
        if (!source.length) throw Object.assign(new Error('Det finns ingen ändring att återställa.'),{status:400});
        const restored=source.pop();
        destination.push(previous);
        if (destination.length>50) destination.shift();
        state.edits=restored.edits;
        state.order=restored.order;
        state.pieces=restored.pieces;state.imports=restored.imports;state.aiReview=restored.aiReview;state.gps=restored.gps;state.gpsMasks=restored.gpsMasks;
      } else {
      if(input.gpsRange){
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
        for(const segment of input.mediaImport.plan.filter(s=>s.index===i)){const item={...segment,index,sourceKey,filmTime:time};state.imports.plan.push(item);state.imports.review.push({id,start:item.start,end:item.end,timeline:time,scene:item.scene,excluded:false});previousOrder.push(id++);time+=item.end-item.start;}
       }
       state.imports.sources.push(...added);state.order=previousOrder;
      }else{
      const changes=input.batch ?? [input];
      if(!Array.isArray(changes)||changes.length<1||changes.length>(largeAI?compile(state).clips.length:400)||new Set(changes.map(c=>c?.id)).size!==changes.length)throw Object.assign(new Error('Ogiltig grupp av klippändringar.'),{status:400});
      const isBatch=Boolean(input.batch);
      for(const change of changes){
      if(!change||!Number.isInteger(change.id)||(isBatch&&(change.move!==undefined||change.split!==undefined||change.reset!==undefined||change.history!==undefined)))throw Object.assign(new Error('Gruppändringar får bara korta eller ta bort klipp.'),{status:400});
      const input=change;
      const current=describe(state).clips.find(clip=>clip.id===input.id);
      if (!current) throw Object.assign(new Error('Klippet finns inte.'),{status:400});
      if(input.reviewRange!==undefined){
        const r=input.reviewRange,from=Math.round(r?.from*25)/25,to=Math.round(r?.to*25)/25;
        if(!r||!Number.isFinite(r.from)||!Number.isFinite(r.to)||from<current.first||to>current.last||to-from<.0399||typeof r.keep!=='boolean')throw Object.assign(Error('Ogiltigt granskningsintervall.'),{status:400});
        const points=[...new Set([current.first,current.last,current.from,current.to,from,to])].sort((a,b)=>a-b),order=entries(state).map(e=>e.id),ids=[];let nextId=Math.min(0,...order)-1;
        state.pieces??={};
        for(let i=1;i<points.length;i++){const first=points[i-1],last=points[i],mid=(first+last)/2;if(last-first<.001)continue;const id=ids.length?nextId--:current.id;ids.push(id);
          const keep=mid>=from&&mid<to?r.keep:!current.omit&&mid>=current.from&&mid<current.to;
          state.pieces[id]={sourceId:current.sourceId,first,last};state.edits[id]={from:first,to:last,omit:!keep};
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
        state.pieces[input.id]={sourceId:current.sourceId,first:current.first,last:point};
        state.pieces[pieceId]={sourceId:current.sourceId,first:point,last:current.last};
        state.edits[input.id]={from:current.from,to:point,omit:false};
        state.edits[pieceId]={from:point,to:current.to,omit:false};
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
        const before=compile({...state,...previous}).clips,after=compile(state).clips;
        const records=evidence.map(e=>{const b=before.find(c=>c.id===e.id),c=after.find(c=>c.id===e.id);if(!b||!c||b.omit||typeof e.reason!=='string'||typeof e.observations!=='string'||e.reason.length>4000||e.observations.length>4000)throw Object.assign(Error('Ogiltig AI-motivering.'),{status:400});return {sourceId:c.sourceId,mediaIndex:c.mediaIndex,sourceKey:c.sourceKey,first:b.from,last:b.to,from:c.from,to:c.to,omit:c.omit,reason:e.reason,observations:e.observations};});
        state.aiReview={revision:state.revision+1,targetSeconds:input.targetSeconds,records};
      }
      state.undo.push(previous);
      if (state.undo.length>50) state.undo.shift();
      state.redo=[];
      }
      const next = describe(state);
      if (!next.duration) throw Object.assign(new Error('Behåll minst ett klipp.'),{status:400});
      state.revision++;
      await fs.writeFile(pending,JSON.stringify({revision:state.revision,edits:state.edits,order:state.order,pieces:state.pieces,imports:state.imports,gps:state.gps,gpsMasks:state.gpsMasks,aiReview:state.aiReview,undo:state.undo,redo:state.redo}),{flag:'wx'});
      await fs.rename(pending,editFile);
      return {...next,revision:state.revision};
    } finally {
      await fd.close();
      await fs.rm(lock,{force:true});
      await fs.rm(pending,{force:true});
    }
  }

  async function handle(req,send,route) {
    if(route==='/tidslinje/gps'){
      if(req.method==='GET')return send(200,await gps.status());
      if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
      if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
      let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'För stor begäran.'});}
      let input;try{input=JSON.parse(body);}catch{return send(400,{error:'Ogiltig GPS-begäran.'});}
      if(!Number.isInteger(input?.revision))return send(400,{error:'Ogiltig tidslinjeversion.'});
      try{return send(202,await gps.start(input.revision,input.threshold));}catch(e){return send(e.status||500,{error:e.message});}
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
    if(route==='/tidslinje/farg'&&req.method==='GET'){const data=await load();return send(200,{revision:data.revision,...colorReview(compile(data).clips,data.aiReview)});}
    if (route!=='/tidslinje/data') return send(404,{error:'Sidan hittades inte.'});
    if (req.method==='GET') return send(200,describe(await load()));
    if (req.method!=='PUT') return send(405,{error:'Metoden stöds inte.'});
    if (req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'Ogiltigt ursprung.'});
    let body='';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body+=chunk;
      if (body.length>65536) return send(413,{error:'För stor begäran.'});
    }
    let input;
    try { input=JSON.parse(body); } catch { return send(400,{error:'Ogiltig klippändring.'}); }
    if(input?.gpsRange!==undefined){
      if(!input.gpsRange||!Number.isInteger(input.revision)||Object.keys(input).some(k=>k!=='revision'&&k!=='gpsRange'))return send(400,{error:'Ogiltig GPS-ändring.'});
      try{return send(200,await save(input));}catch(e){if(e.status)return send(e.status,{error:e.message});throw e;}
    }
    if (!input || input.mediaImport!==undefined || input.gps!==undefined || !Number.isInteger(input.revision) || (input.batch!==undefined ? (!Array.isArray(input.batch)||input.history!==undefined) : (input.history === undefined ? !Number.isInteger(input.id) : !['undo','redo'].includes(input.history)))) return send(400,{error:'Ogiltig klippändring.'});
    try { return send(200,await save(input)); }
    catch (error) { if (error.status) return send(error.status,{error:error.message}); throw error; }
  }

  async function sources(state){state??=await load();return [...await read(path.join(root,'alperna-engine','clips.json')),...(state.imports?.sources||[])];}
  async function importMedia(mediaImport,revision){return save({mediaImport,revision});}
  async function source(index){const state=await load();if(![...state.film.plan,...(state.imports?.plan||[])].some(s=>s.index===index))return null;return (await sources(state))[index];}
  async function applyAI(input){if(!input||!Number.isInteger(input.revision)||!Array.isArray(input.batch)||!Array.isArray(input.aiEvidence)||new Set(input.aiEvidence.map(e=>e.id)).size!==input.aiEvidence.length)throw Error('Ogiltigt AI-underlag.');return save({revision:input.revision,batch:input.batch,aiEvidence:input.aiEvidence,targetSeconds:input.targetSeconds},true);}
  return {handle,snapshot,sources,source,importMedia,applyAI};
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
    const files=['project.json','alperna-engine/clips.json','review-project.json','redigeringsregister.txt','studio-dialog.json','studio-dialog-proposal.json','studio-dialog-undo.json','tmp/alperna-app-run/filmplan.json','tmp/alperna-app-run/timeline-edits.json','tmp/alperna-app-run/timeline-view.json','tmp/alperna-app-run/chapters.json','tmp/alperna-app-run/cues.json'];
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
 async function create(input,{prepareOnly=false}={}){
  if(importing)throw Error('Ett projekt importeras redan. Vänta tills det är klart.');
  if(!input||typeof input.name!=='string'||!input.name.trim()||input.name.length>100||/[\x00-\x1f]/.test(input.name)||(typeof input.source!=='string'&&!Array.isArray(input.files))||typeof input.instructions!=='string'||input.instructions.length>7800||!Number.isFinite(input.minutes)||input.minutes<1||input.minutes>600)throw Error('Ange projektnamn, källmapp, önskad längd (1–600 minuter) och klippdirektiv.');
  importing=true;
  try{
   const explicit=input.files!==undefined,app=await fs.realpath(root);let source='';const files=[],skipped=[];const skip=(file,reason)=>skipped.push({file,reason});
   if(explicit){
    if(!Array.isArray(input.files)||!input.files.length||input.files.length>10000||input.files.some(f=>typeof f!=='string'||!path.isAbsolute(f)))throw Error('Välj en eller flera filmfiler.');
    for(const selected of input.files){try{const file=await fs.realpath(selected);if(!/\.(mp4|mov|m4v)$/i.test(file)||!(await fs.stat(file)).isFile()){skip(selected,'Filtypen stöds inte.');continue;}if(!files.includes(file))files.push(file);}catch(e){if(!['ENOENT','EACCES','EPERM','ELOOP'].includes(e.code))throw e;skip(selected,'Filen saknas eller går inte att läsa.');}}
    source=path.dirname(files[0]||input.files[0]);
   }else{
    source=await fs.realpath(input.source);if(source===app||source.startsWith(app+path.sep))throw Error('Välj en filmmapp utanför programmappen, eller välj enskilda filmer med Välj filmfiler.');
    if(!(await fs.stat(source)).isDirectory())throw Error('Välj en mapp med filmer eller använd Välj filmfiler.');
   }
   async function walk(dir){let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(e){if(dir===source||!['ENOENT','EACCES','EPERM'].includes(e.code))throw e;skip(dir,'Undermappen går inte att läsa.');return;}for(const e of entries){
    if(e.name.startsWith('.'))continue;
    const file=path.join(dir,e.name);if(file===app)continue;
    if(e.isDirectory())await walk(file);else if(e.isFile()&&/\.(mp4|mov|m4v)$/i.test(e.name)){files.push(file);if(files.length>10000)throw Error('Välj en mindre filmmapp (högst 10 000 filer).');}
   }}
   if(!explicit)await walk(source);files.sort();if(!files.length)throw Error('Inga läsbara filmfiler hittades. '+skipped.length+' filer eller mappar hoppades över. Inget har ändrats.');
   const clips=[],plan=[],review=[];let time=0;
   for(const file of files){
    let data;try{await fs.access(file,fs.constants.R_OK);data=await probe(file);}catch(e){if(e.code==='ENOENT'&&e.syscall?.startsWith('spawn'))throw Error('Videoverktyget ffprobe saknas.');skip(file,'Filen saknas, är oläsbar eller kunde inte analyseras.');continue;}const video=data?.streams?.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
    const duration=Math.floor(Number(video?.duration||data?.format?.duration)*25)/25;
    if(!video||!Number.isFinite(duration)||duration<.2||!video.width||!video.height){skip(file,'Ingen läsbar video med giltig längd.');continue;}
    const index=clips.length;clips.push({file,duration,video,audio:data.streams.some(s=>s.codec_type==='audio')});
    for(let start=0;start<duration;){
     let end=Math.min(duration,start+50);if(duration-end<.2)end=duration;
     const scene=path.basename(file),id=plan.length;
     plan.push({index,start,end,filmTime:time,scene,speed:[],place:null,reuse:false});
     review.push({id,start,end,timeline:time,scene,excluded:false});
     time=Math.round((time+end-start)*25)/25;start=end;
     if(plan.length>20000)throw Error('För mycket material i ett projekt. Välj en mindre mapp.');
    }
   }
   if(!clips.length)throw Error('Inga läsbara filmfiler hittades. '+skipped.length+' filer hoppades över. Inget har ändrats.');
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
   if(route==='/projekt/media'){const input=JSON.parse(body),dir=await resolve(input.id);if(!Number.isInteger(input.revision))throw Error('Ogiltig projektversion.');const media=await create({name:'Mediaimport',source:input.source,files:input.files,minutes:1,instructions:''},{prepareOnly:true});const result=await module.exports(dir).importMedia(media,input.revision);return send(200,{...result,skipped:media.skipped});}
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
