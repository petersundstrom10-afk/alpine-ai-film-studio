'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto'),{promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);
const overlays=require('./gps-overlays.cjs');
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
