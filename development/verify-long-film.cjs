const globalReply=require('./mock-global-model.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'ten-clips-'));try{
 const root=tmp+'/app';await fs.mkdir(root);const file=tmp+'/Raw.mov';await fs.writeFile(file,'ORIGINAL');
 const projects=require('./timeline.cjs').projects(root,{probe:async()=>({streams:[{codec_type:'video',width:640,height:360,duration:30050}]})});
 const p=await projects.create({name:'Test',files:[file],minutes:60,instructions:'Synthetic landscape priority.'});const dir=await projects.resolve(p.id),timeline=require('./timeline.cjs')(dir);
 async function state(){let s;await timeline.handle({method:'GET'},(code,data)=>{assert.equal(code,200);s=data},'/tidslinje/data');return s;}
 async function undo(){const s=await state();await timeline.handle(Object.assign(Readable.from([JSON.stringify({revision:s.revision,history:'undo'})]),{method:'PUT',headers:{host:'x',origin:'http://x'}}),(code)=>assert.equal(code,200),'/tidslinje/data');}
 let frames=0,models=0,comparisons=0;const editor=require('./dialog.cjs').createAutoEditor(dir,root,timeline,{extract:async(file,time,out)=>{frames++;await fs.writeFile(out,Buffer.from([255,216,255,217]));},model:async(prompt,images)=>{if(!images.length){comparisons++;return globalReply(prompt);}models++;assert.equal(images.length,3);return {score:.8,keep:true,from:0,to:40,observations:'Synthetic mock only',reason:'Synthetic priority '.repeat(30),imageIndices:[0,1,2]};}});
 const before=await state();assert.equal(before.clips.length,601);await editor.start(before.revision,{minutes:1,scope:'all'});await editor.finished();const status=await editor.status();assert.equal(status.state,'ready',status.message);assert.equal(status.total,601);assert.equal(status.done,601);assert.equal(models,601);assert.equal(comparisons,12);assert.ok(status.globalPlan);assert.equal(frames,1803);
 const after=await state();assert.equal(after.duration,60);let color;await timeline.handle({method:'GET'},(code,data)=>color=data,'/tidslinje/farg');assert.equal(color.metrics.analyzed,30050);assert.equal(color.metrics.unassessed,0);
 await undo();assert.equal((await state()).duration,30050);await assert.rejects(editor.start((await state()).revision,{minutes:1,scope:'sample100'}));assert.equal(await fs.readFile(file,'utf8'),'ORIGINAL');
 const html=await fs.readFile(__dirname+'/timeline.html','utf8');assert.match(html,/<option value="sample10">Prova de första tio klippen/);assert.match(html,/<option value="sample">/);
 console.log('PASS whole film: 601 clips, 1803 samples, 11 comparison batches + global allocation, evidence over HTTP size threshold, full coverage, target60s, atomic undo and originals preserved. Model/extraction mocked.');
}finally{await fs.rm(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
