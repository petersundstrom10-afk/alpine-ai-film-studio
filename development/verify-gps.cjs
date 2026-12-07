const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{Readable}=require('node:stream');
const gps=require('./gps-overlays.cjs'),service=require('./gps-service.cjs');
const fixes=Array.from({length:11},(_,i)=>({t:i,lat:58,lon:11+i*.00042,alt:123,utc:Date.UTC(2026,0,1)+i*1000}));
const base={index:0,start:0,end:10,filmTime:0,speed:[],place:null};
const locations=[{name:'Testort',lat:58,lon:11}];
async function wait(s){for(let i=0;i<200;i++){const state=await s();if(state.state!=='running')return state;await new Promise(r=>setTimeout(r,5));}throw Error('test timeout');}
(async()=>{
 const points=gps.prepare([...fixes,{t:2,lat:0,lon:0,utc:2},{...fixes[0]}, {t:3,lat:Infinity,lon:1,utc:2}]);assert.equal(points.length,11);
 const caption=gps.segment(base,points,locations);assert.ok(caption.speed.length);assert.equal(caption.place,'Testort · 123 m ö.h.');assert.equal(caption.placeAt,.25);
 assert.deepEqual(gps.segment(base,points,locations,{threshold:100}).speed,[]);
 assert.equal(gps.segment(base,[],locations).place,null);
 assert.equal(gps.segment(base,[{...fixes[0],alt:NaN}],[]).place,null);
 assert.deepEqual(gps.segment(base,[fixes[0],{...fixes[1],utc:fixes[0].utc}],[]).speed,[]);
 assert.deepEqual(gps.segment(base,[fixes[0],{...fixes[1],lat:60}],[]).speed,[]);
 assert.deepEqual(gps.segment(base,[fixes[0],fixes[5]],[]).speed,[]);
 // Above the threshold for one second, then three seconds of measured low speed.
 const tail=Array.from({length:7},(_,i)=>({...fixes[i],lon:11+(i?0.00042:0)}));
 const held=gps.segment(base,tail,locations,{threshold:80}).speed;
 assert.deepEqual(held.map(p=>[p.from,p.to]),[[0,1],[1,2],[2,3],[3,4]]);
 assert.equal(held.at(-1).speed,0);
 assert.equal(gps.segment(base,[tail[0],tail[1],tail[6]],locations,{threshold:80}).speed.length,1);
 const cut=gps.trim({...base,...caption},4,8);assert.ok(cut.speed.every(p=>p.from>=0&&p.to<=4));assert.equal(cut.placeUntil,3.75);
 assert.equal(gps.trim({...base,...caption},7,10).place,caption.place);
 assert.notEqual(gps.key(base),gps.key({...base,sourceKey:'different'}));
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gps-test-'));
 try{
  const run=root+'/tmp/alperna-app-run';await fs.mkdir(run,{recursive:true});await fs.mkdir(root+'/alperna-engine');
  const write=(f,v)=>fs.writeFile(root+'/'+f,JSON.stringify(v));
  await write('tmp/alperna-app-run/filmplan.json',{plan:[base,{...base,index:1,filmTime:10}]});
  await write('review-project.json',{clips:[{id:0,start:0,end:10,timeline:0},{id:1,start:0,end:10,timeline:10}]});
  await write('alperna-engine/clips.json',[{file:'/original/one.mp4'},{file:'/original/missing.mp4'}]);
  await write('tmp/alperna-app-run/chapters.json',[[0,'Test']]);await write('tmp/alperna-app-run/cues.json',[]);
  // Dependency stub, not camera data: never touches a real movie or disk.
  await fs.writeFile(root+'/telemetri.cjs','module.exports={loadPlaces:async()=>'+JSON.stringify(locations)+',readFixes:async(_r,_e,f)=>{if(f.endsWith("missing.mp4"))throw Object.assign(Error("Saknas"),{code:"ENOENT"});return '+JSON.stringify(fixes)+';}};');
  const timeline=require('./timeline.cjs')(root);
  const call=async(route,method='GET',body)=>{const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{method,headers:{host:'local',origin:'http://local'}});let response;await timeline.handle(req,(code,data)=>response={code,data},route);return response;};
  assert.equal((await call('/tidslinje/gps','POST',{revision:0,threshold:80})).code,202);
  const done=await wait(async()=>(await call('/tidslinje/gps')).data);assert.equal(done.state,'ready');assert.equal(done.withGps,1);assert.equal(done.errors[0].code,'ENOENT');
  let state=(await call('/tidslinje/data')).data;assert.equal(state.revision,1);assert.equal(state.duration,20);assert.ok(state.clips[0].gpsOverlay.speed.length);
  const snap=JSON.parse((await timeline.snapshot()).plan);assert.ok(snap.plan[0].speed.length);assert.equal(snap.plan[0].place,caption.place);assert.equal(snap.plan[1].place,null);
  const saved=await fs.readFile(run+'/timeline-edits.json','utf8');assert.ok(saved.includes('m ö.h.'));
  await call('/tidslinje/data','PUT',{revision:1,history:'undo'});state=(await call('/tidslinje/data')).data;assert.equal(state.clips[0].gpsOverlay.speed.length,0);
  await call('/tidslinje/data','PUT',{revision:2,history:'redo'});assert.equal((await call('/tidslinje/data')).data.clips[0].gpsOverlay.place,caption.place);
  await call('/tidslinje/data','PUT',{revision:3,id:0,split:4});state=(await call('/tidslinje/data')).data;assert.equal(state.clips.length,3);assert.ok(state.clips[0].gpsOverlay.speed.every(p=>p.to<=4));assert.ok(state.clips[1].gpsOverlay.speed.every(p=>p.to<=6));
  await call('/tidslinje/data','PUT',{revision:4,id:state.clips[1].id,from:7,to:10,omit:false});state=(await call('/tidslinje/data')).data;assert.equal(state.clips[1].gpsOverlay.place,caption.place);
  assert.equal((await call('/tidslinje/data','PUT',{revision:5,gps:{},id:0,from:0,to:4,omit:false})).code,400);
  assert.equal((await call('/tidslinje/gps','POST',{revision:0})).code,409);
  // A concurrent edit makes the final GPS commit fail rather than overwrite it.
  let revision=0,release;const gate=new Promise(r=>release=r);let saves=0;
  const runner=service({root,codeRoot:root,load:async()=>({revision,film:{plan:[base]}}),sources:async()=>[{file:'one.mp4'}],save:async input=>{if(input.revision!==revision)throw Object.assign(Error('stale'),{status:409});saves++;return{revision:++revision};},telemetry:{loadPlaces:async()=>locations,readFixes:async()=>{await gate;return fixes;}}});
  await runner.start(0);revision=1;release();const conflict=await wait(runner.status);assert.equal(conflict.state,'failed');assert.match(conflict.message,/ändrades/);assert.equal(saves,0);
  const noData=service({root,codeRoot:root,load:async()=>({revision:0,film:{plan:[base]}}),sources:async()=>[{file:'one.mp4'}],save:async()=>{throw Error('must not save');},telemetry:{loadPlaces:async()=>[],readFixes:async()=>[]}});await noData.start(0);assert.equal((await wait(noData.status)).state,'no-data');
  const restarted=service({root,codeRoot:root});await write('gps-status.json',{state:'running'});assert.equal((await restarted.status()).state,'interrupted');
  // Missing placenames must not suppress measured speed/height or delete a film.
  let savedGps;const missingPlaces=service({root,codeRoot:root,load:async()=>({revision:0,film:{plan:[base]}}),sources:async()=>[{file:'one.mp4'}],save:async input=>{savedGps=input.gps;return{revision:1};},telemetry:{loadPlaces:async()=>{throw Object.assign(Error('Missing list'),{code:'ENOENT'});},readFixes:async()=>fixes}});
  await missingPlaces.start(0);const speedOnly=await wait(missingPlaces.status);assert.equal(speedOnly.state,'ready');assert.equal(speedOnly.placesAvailable,false);assert.equal(speedOnly.errors[0].sourceName,'Ortslista');assert.equal(savedGps[gps.key(base)].place,'123 m ö.h.');assert.ok(savedGps[gps.key(base)].speed.length);
  let killed=false;const hung=new Promise(()=>{});hung.child={kill(signal){assert.equal(signal,'SIGKILL');killed=true;}};
  const timed=service({root,codeRoot:root,timeoutMs:20,load:async()=>({revision:0,film:{plan:[base,{...base,index:1}]}}),sources:async()=>[{file:'stalled.mp4'},{file:'good.mp4'}],save:async()=>({revision:1}),run:()=>hung,telemetry:{loadPlaces:async()=>locations,readFixes:async(run,_exif,file)=>file==='stalled.mp4'?run('fixture',[]):fixes}});
  await timed.start(0);const timedResult=await wait(timed.status);assert.equal(timedResult.state,'ready');assert.equal(timedResult.done,2);assert.equal(timedResult.withGps,1);assert.equal(timedResult.errors[0].code,'GPS_READ_TIMEOUT');assert.ok(killed);
 }finally{await fs.rm(root,{recursive:true,force:true});}
 console.log('PASS GPS: measured distance/speed, gaps/outliers, no invented data, missing source skip, export snapshot, split/trim timing, undo/redo, stale revision, interrupted scan. Camera input simulated.');
})().catch(e=>{console.error(e);process.exitCode=1;});
