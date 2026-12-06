const globalReply=require('./mock-global-model.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'ai-import-test-'));try{
 const root=tmp+'/app';await fs.mkdir(root);const first=tmp+'/Original.mov',added=tmp+'/Tillagd film.mp4';await fs.writeFile(first,'FIRST');await fs.writeFile(added,'ADDED');
 const projects=require('./timeline.cjs').projects(root,{probe:async()=>({streams:[{codec_type:'video',width:640,height:360,duration:100}]})});
 const p=await projects.create({name:'Test',files:[first],minutes:60,instructions:'Max 60 minuter. Behåll landskap. Musik och GPS vid senare bearbetning.'});
 const dir=await projects.resolve(p.id),timeline=require('./timeline.cjs')(dir);
 const media=await projects.create({name:'Media',files:[added],minutes:60,instructions:''},{prepareOnly:true});await timeline.importMedia(media,0);
 async function state(){let s;await timeline.handle({method:'GET'},(code,data)=>s=data,'/tidslinje/data');return s;}
 async function undo(){const s=await state();await timeline.handle(Object.assign(Readable.from([JSON.stringify({revision:s.revision,history:'undo'})]),{method:'PUT',headers:{host:'x',origin:'http://x'}}),(code)=>assert.equal(code,200),'/tidslinje/data');}
 const seen=[],hooks={extract:async(file,time,out)=>{seen.push(file);await fs.writeFile(out,Buffer.from([255,216,255,217]));},model:async(prompt,images)=>{if(!images.length)return globalReply(prompt);assert.equal(images.length,3);assert.match(prompt,/Musik och GPS/);return {score:.8,keep:true,from:0,to:40,observations:'Synthetic mock only',reason:'Synthetic landscape priority',imageIndices:[0,1,2]};}};
 const editor=require('./dialog.cjs').createAutoEditor(dir,root,timeline,hooks);
 await editor.start(1,{minutes:1,scope:'sample'});await editor.finished();assert.equal((await editor.status()).state,'ready');
 let s=await state();assert.equal(s.clips[3].from,0);assert.equal(s.clips[3].to,50);assert.equal(s.clips[3].omit,false);assert.equal(s.duration,110);assert.ok(seen.includes(await fs.realpath(added)));
 await undo();assert.equal((await state()).duration,200);
 await editor.start((await state()).revision,{minutes:1,scope:'all'});await editor.finished();assert.equal((await editor.status()).state,'ready');s=await state();assert.equal(s.duration,60);assert.deepEqual(s.clips.map(c=>c.id),[0,1,2,3]);
 await undo();await editor.start((await state()).revision,{minutes:2,scope:'all'});await editor.finished();assert.equal((await state()).duration,120);
 await assert.rejects(editor.start((await state()).revision,{minutes:0,scope:'all'}),/1–600/);
 assert.equal(await fs.readFile(first,'utf8'),'FIRST');assert.equal(await fs.readFile(added,'utf8'),'ADDED');
 console.log('PASS embedded AI: imported source inventory, three-clip sample preserves rest, explicit variable duration overrides old register length, stable order, whole-cut undo, originals unchanged. Extraction/model mocked.');
}finally{await fs.rm(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
