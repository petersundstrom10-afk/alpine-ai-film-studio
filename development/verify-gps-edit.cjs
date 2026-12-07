'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),{Readable}=require('node:stream');
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gps-edits-'));
 try{
  const dir=path.join(root,'tmp/alperna-app-run');await fs.mkdir(dir,{recursive:true});
  await fs.mkdir(path.join(root,'alperna-engine'));
  const speeds=[{from:0,to:10,speed:94}],plan=[0,1].map(i=>({index:i,start:0,end:10,filmTime:i*10,speed:speeds,place:'Testort',placeAt:.25}));
  async function write(file,data){await fs.writeFile(path.join(root,file),JSON.stringify(data));}
  await write('tmp/alperna-app-run/filmplan.json',{plan});await write('review-project.json',{clips:plan.map((s,id)=>({id,start:0,end:10,timeline:s.filmTime}))});
  await write('tmp/alperna-app-run/cues.json',[]);await write('tmp/alperna-app-run/chapters.json',[]);await write('alperna-engine/clips.json',[{},{}]);
  const tl=require('./timeline.cjs')(root);
  async function request(body,expected=200){
   const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{method:body?'PUT':'GET',headers:{host:'local',origin:'http://local'}});
   let result;await tl.handle(req,(code,data)=>{assert.equal(code,expected,JSON.stringify(data));result=data},'/tidslinje/data');return result;
  }
  let state=await request();
  const cut=(from,to,kind,hide=true)=>request({revision:state.revision,gpsRange:{from,to,kind,hide}});
  state=await cut(2,4,'all');const overlay=state.clips[0].gpsOverlay;
  assert.deepEqual(overlay.placeWindows,[[.25,2],[4,6.05]]);
  assert.deepEqual(overlay.speed.map(p=>[p.from,p.to]),[[0,2],[4,10]]);
  const snapshot=JSON.parse((await tl.snapshot()).plan);assert.deepEqual(snapshot.plan[0].placeWindows,overlay.placeWindows);
  assert.equal(state.duration,20);assert.equal(state.clips.length,2);
  await request({revision:0,gpsRange:{from:0,to:1,kind:'all',hide:true}},409);
  await request({revision:state.revision,gpsRange:{from:-1,to:2,kind:'all',hide:true}},400);
  state=await cut(8,12,'speed');assert.equal(state.clips[1].gpsOverlay.speed[0].from,2);
  assert.equal(state.clips[1].gpsOverlay.place,'Testort');
  state=await cut(2.5,3,'all',false);assert.deepEqual(state.clips[0].gpsOverlay.placeWindows,[[.25,2],[2.52,3],[4,6.05]]);
  state=await request({revision:state.revision,history:'undo'});assert.deepEqual(state.clips[0].gpsOverlay.placeWindows,overlay.placeWindows);
  state=await request({revision:state.revision,history:'redo'});assert.equal(state.clips[0].gpsOverlay.placeWindows.length,3);
  state=await request({revision:state.revision,id:0,split:3});const right=state.clips[1];
  assert.equal(right.sourceId,0);assert.equal(right.from,3);assert.equal(right.gpsOverlay.speed[0].from,1);
  state=await request({revision:state.revision,id:right.id,move:null});assert.equal(state.clips.at(-1).gpsOverlay.speed[0].from,1);
  console.log('PASS independent GPS range edits, cross-clip cuts, speed-only edit, caption gap, export snapshot, restore, undo/redo, stale writes and video splits/moves.');
 }finally{await fs.rm(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
