const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'color-review-'));try{
 const root=tmp+'/app',file=tmp+'/original.mov';await fs.mkdir(root);await fs.writeFile(file,'ORIGINAL');
 const project= require('./timeline.cjs').projects(root,{probe:async()=>({streams:[{codec_type:'video',width:640,height:360,duration:20}]})});
 const p=await project.create({name:'Color',files:[file],minutes:60,instructions:'Test only'}),dir=await project.resolve(p.id),t=require('./timeline.cjs')(dir);
 const request=async(route,input)=>{let r;await t.handle(input?Object.assign(Readable.from([JSON.stringify(input)]),{method:'PUT',headers:{host:'x',origin:'http://x'}}):{method:'GET'},(code,data)=>r={code,data},route);return r;};
 const get=async()=>{const r=await request('/tidslinje/farg');assert.equal(r.code,200);return r.data;};
 const put=async input=>{const r=await request('/tidslinje/data',input);assert.equal(r.code,200,JSON.stringify(r.data));return r.data;};
 assert.equal((await get()).metrics.unassessed,20);
 await put({revision:0,batch:[{id:0,from:5,to:15,omit:false}],aiEvidence:[{id:0,reason:'test reason',observations:'mock image observation'}],targetSeconds:10});
 let c=await get();assert.deepEqual(c.segments.map(s=>s.color),['omitted','kept','omitted']);assert.equal(c.metrics.aiKept,10);assert.equal(c.metrics.aiOmitted,10);assert.equal(c.metrics.current,10);
 await put({revision:1,id:0,reviewRange:{from:0,to:5,keep:true}});c=await get();assert.equal(c.metrics.restored,5);assert.equal(c.metrics.current,15);assert.equal(c.metrics.aiKept,10);assert.equal(c.metrics.raw,20);
 const center=c.segments.find(s=>s.from===5&&s.to===15);await put({revision:2,id:center.id,reviewRange:{from:7,to:9,keep:false}});c=await get();assert.equal(c.metrics.removed,2);assert.equal(c.metrics.current,13);assert.equal(c.metrics.raw,20);
 assert.equal((await request('/tidslinje/data',{revision:2,id:center.id,reviewRange:{from:5,to:6,keep:false}})).code,409);
 await put({revision:3,history:'undo'});assert.equal((await get()).metrics.current,15);assert.equal((await get()).metrics.removed,0);
 await put({revision:4,history:'undo'});assert.equal((await get()).metrics.current,10);assert.equal((await get()).metrics.restored,0);
 await put({revision:5,history:'redo'});assert.equal((await get()).metrics.restored,5);
 const reloaded=require('./timeline.cjs')(dir);let persisted;await reloaded.handle({method:'GET'},(code,data)=>persisted=data,'/tidslinje/farg');assert.equal(persisted.metrics.restored,5);
 assert.equal(await fs.readFile(file,'utf8'),'ORIGINAL');
 // Legacy 0.5.9 result may be recovered only at its matching revision.
 const q=await project.create({name:'Legacy AI',files:[file],minutes:60,instructions:'Test'}),qdir=await project.resolve(q.id),qt=require('./timeline.cjs')(qdir);
 await qt.handle(Object.assign(Readable.from([JSON.stringify({revision:0,id:0,from:3,to:12,omit:false})]),{method:'PUT',headers:{host:'x',origin:'http://x'}}),()=>{},'/tidslinje/data');
 await fs.writeFile(qdir+'/auto-edit.json',JSON.stringify({state:'ready',revision:1,minutes:2,assessments:[{clipId:0,reason:'Old result',observations:'Mock'}]}));
 let legacy;await qt.handle({method:'GET'},(code,data)=>legacy=data,'/tidslinje/farg');assert.equal(legacy.metrics.aiKept,9);assert.equal(legacy.metrics.aiOmitted,11);
 await fs.writeFile(qdir+'/auto-edit.json',JSON.stringify({state:'ready',revision:0,assessments:[{clipId:0}]}));await qt.handle({method:'GET'},(code,data)=>legacy=data,'/tidslinje/farg');assert.equal(legacy.metrics.unassessed,20);
 console.log('PASS color evidence and exact trim intervals, restored/removed metrics, partial keep/remove without collateral changes, atomic undo/redo, stale revisions, reload, legacy matching-revision recovery, no fabricated provenance and original preservation.');
}finally{await fs.rm(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
