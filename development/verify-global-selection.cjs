'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{Readable}=require('node:stream');
const {plan,allocate,validateAssignments,validateWeights}=require('./global-selection.cjs');
const globalReply=require('./mock-global-model.cjs');
const parse=(prompt,marker)=>JSON.parse(prompt.split('\n'+marker+'\n')[1].split('\nRätta föregående svar:')[0]);
(async()=>{
 // Different model weights must materially change the output, within capped capacities.
 const groups=[{theme:'väg',capacityFrames:2500},{theme:'stad',capacityFrames:250},{theme:'berg',capacityFrames:1500}];
 const budgets=allocate(groups,[{theme:'väg',weight:.2},{theme:'stad',weight:.4},{theme:'berg',weight:.4}],2500);
 assert.equal(budgets.get('stad'),250);assert.equal([...budgets.values()].reduce((a,b)=>a+b),2500);
 assert.equal(allocate(groups,[{theme:'väg',weight:0},{theme:'stad',weight:1},{theme:'berg',weight:0}],2500).get('väg'),0);
 assert.throws(()=>validateAssignments({assignments:[{id:999,theme:'x',priority:1,reason:'x'}]},[{id:1}],[]));
 assert.throws(()=>validateWeights({summary:'x',themes:[{theme:'väg',weight:Infinity,reason:'x'}]},[{theme:'väg'}]));
 const clips=Array.from({length:10},(_,i)=>({id:i===9?-5:i,from:0,to:50}));
 const evidence=clips.map((c,i)=>({clipId:c.id,analysis:{keep:true,from:2,to:42,score:i<8?1:.7,
   observations:i<8?'Väg med upprepade liknande vyer':i===8?'Bergspass med vidsträckt utsikt':'Stad med byggnader',reason:'Synthetic image assessment'}}));
 let saved={},updates=[],textCalls=0;
 const ask=async(prompt,images)=>{assert.deepEqual(images,[]);textCalls++;assert.match(prompt,/inga nya bilder|inte en ny film/);assert.match(prompt,/Prioritera variation/);
  if(prompt.startsWith('HELHETSURVAL_GRUPPERING'))return {assignments:parse(prompt,'KLIPP_JSON').map(r=>({id:r.id,theme:r.observations.startsWith('Väg')?'väg':r.id===8?'berg':'stad',priority:1,reason:'Synthetic content comparison'}))};
  return {summary:'Fördelar tiden mellan väg, berg och stad.',themes:parse(prompt,'GRUPPER_JSON').map(g=>({theme:g.theme,weight:1,reason:'Varierat innehåll enligt testregistret'}))};};
 const result=await plan(evidence,clips,'Prioritera variation',60,{ask,check(){},update:async x=>updates.push(x),save:async(n,d)=>saved[n]=d,dir:'/tmp'});
 assert.equal(textCalls,2);assert.equal(result.chosen.size,1);
 assert.equal(result.report.groups.reduce((n,g)=>n+g.usedSeconds,0),40);
 assert.deepEqual([...result.chosen.values()],[{from:2,to:42}]);
 assert.equal(result.report.unusedSeconds,20);assert.equal(result.report.selectionPolicy,'whole-proposed-excerpts');
 assert.equal(saved['global-plan.json'].basis,'comparison-of-sampled-image-descriptions');
 // Three complete 20-second excerpts can express the intended diversity within 60 seconds.
 const shorter=evidence.map(e=>({...e,analysis:{...e.analysis,to:22}}));
 const diverse=await plan(shorter,clips,'Prioritera variation',60,{ask,check(){},update:async()=>{},save:async()=>{},dir:'/tmp'});
 assert.deepEqual(diverse.report.selection.map(x=>x.id),[0,8,-5]); // Preserve timeline order, including split IDs.
 assert.ok(diverse.report.groups.every(g=>g.usedSeconds<=g.budgetSeconds));
 const late=await plan(evidence.slice(0,8),clips.slice(0,8),'Prioritera variation',80,{ask:async(p)=>globalReply(p),check(){},update:async()=>{},save:async()=>{},dir:'/tmp'});
 assert.ok(late.report.selection[1].id>0);assert.equal(late.report.selection.length,2);
 // A batch boundary must not prevent group reconciliation or omit any candidate.
 const many=Array.from({length:125},(_,id)=>({id,from:0,to:20})),manyEvidence=many.map(c=>({clipId:c.id,analysis:{...evidence[0].analysis,from:0,to:20}}));
 let batches=0;await plan(manyEvidence,many,'rules',60,{ask:async p=>{if(p.startsWith('HELHETSURVAL_GRUPPERING')){batches++;assert.ok(parse(p,'KLIPP_JSON').length<=60);if(batches>1)assert.match(p,/Befintliga grupper: \["syntetiskt test"\]/);}return globalReply(p);},check(){},update:async()=>{},save:async()=>{},dir:'/tmp'});assert.equal(batches,3);
 // A real isolated project exercises the embedded OTA engine and atomic timeline apply.
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'global-selection-'));
 try{
  const root=tmp+'/app',file=tmp+'/raw.mov';await fs.mkdir(root);await fs.writeFile(file,'ORIGINAL');
  const projects=require('./timeline.cjs').projects(root,{probe:async()=>({streams:[{codec_type:'video',width:640,height:360,duration:150}]})});
  async function fixture(){const p=await projects.create({name:'Test',files:[file],minutes:1,instructions:'Prioritera variation'});const dir=await projects.resolve(p.id);return {dir,timeline:require('./timeline.cjs')(dir)};}
  async function state(t){let s;await t.handle({method:'GET'},(_,x)=>s=x,'/tidslinje/data');return s;}
  const extract=async(f,t,out)=>fs.writeFile(out,Buffer.from([255,216,255,217]));
  const localModel=async(p,images)=>images.length?{score:.8,keep:true,from:2,to:42,observations:'Synthetic observations',reason:'Synthetic reason',imageIndices:[0,1,2]}:globalReply(p);
  const a=await fixture();let editor;
  editor=require('./dialog.cjs').createAutoEditor(a.dir,root,a.timeline,{extract,model:async(p,images)=>{if(!images.length){const s=await editor.status();assert.ok(['grouping','planning'].includes(s.phase));assert.equal(s.remainingSeconds,null);}return localModel(p,images);}});
  await editor.start(0,{minutes:1,scope:'all'});await editor.finished();let st=await editor.status();assert.equal(st.state,'ready',st.message);assert.ok(st.globalPlan);assert.equal((await state(a.timeline)).duration,40);
  let colors;await a.timeline.handle({method:'GET'},(_,x)=>colors=x,'/tidslinje/farg');assert.equal(colors.metrics.analyzed,150);assert.equal(colors.metrics.unassessed,0);
  const req=Object.assign(Readable.from([JSON.stringify({revision:1,history:'undo'})]),{method:'PUT',headers:{host:'x',origin:'http://x'}});await a.timeline.handle(req,c=>assert.equal(c,200),'/tidslinje/data');assert.equal((await state(a.timeline)).duration,150);
  for(const mode of ['invalid','cancel','rules','source','revision']){
   const f=await fixture();let e,textRequests=0;
   e=require('./dialog.cjs').createAutoEditor(f.dir,root,f.timeline,{extract,model:async(p,images)=>{
    if(!images.length){textRequests++;if(mode==='invalid')return {assignments:[]};
     if(mode==='cancel')e.cancel();
     if(mode==='rules')await fs.writeFile(f.dir+'/redigeringsregister.txt','Changed during planning');
     if(mode==='source')await fs.writeFile(file,'CHANGED SOURCE');
     if(mode==='revision'&&textRequests===1){const request=Object.assign(Readable.from([JSON.stringify({revision:0,id:0,from:1,to:20,omit:false})]),{method:'PUT',headers:{host:'x',origin:'http://x'}});await f.timeline.handle(request,c=>assert.equal(c,200),'/tidslinje/data');}
    }return localModel(p,images);
   }});await e.start(0,{minutes:1,scope:'all'});await e.finished();st=await e.status();assert.equal(st.state,mode==='cancel'?'cancelled':'failed',mode+': '+st.message);assert.equal((await state(f.timeline)).revision,mode==='revision'?1:0);
   if(mode==='invalid')assert.equal(textRequests,2);await fs.writeFile(file,'ORIGINAL');
  }
  assert.equal(await fs.readFile(file,'utf8'),'ORIGINAL');
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
 console.log('PASS global content diversity vs local score, capped frame budgets, zero weights, chronology incl split IDs, 125-clip batching, embedded runtime, ETA phase, color coverage, undo, invalid planner/cancel/rules/source/revision atomicity. Model and frames mocked.');
})().catch(e=>{console.error(e);process.exitCode=1;});
