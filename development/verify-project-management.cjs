const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'project-management-'));try{
 const root=tmp+'/app',source=tmp+'/media';await fs.mkdir(root);await fs.mkdir(source);await fs.writeFile(source+'/a.mov','ORIGINAL');
 const m=require('./timeline.cjs').projects(root,{probe:async()=>({streams:[{codec_type:'video',width:640,height:360,duration:12}],format:{}})});
 const a=await m.create({name:'Film A',source,minutes:1,instructions:'First'}),b=await m.create({name:'Film B',source,minutes:1,instructions:'Second'}),dir=await m.resolve(a.id);
 const save=await m.manage('spara',{id:a.id,revision:0,instructions:'Saved directives'});
 const checkpoint=JSON.parse(await fs.readFile(dir+'/Sparade-projekt/'+save.checkpoint));assert.equal(checkpoint.revision,0);assert.equal(checkpoint.files['redigeringsregister.txt'],'Saved directives');
 await assert.rejects(m.manage('spara',{id:a.id,revision:99,instructions:'STALE'}),/ändrats/);assert.equal(await fs.readFile(dir+'/redigeringsregister.txt','utf8'),'Saved directives');
 await fs.mkdir(dir+'/Export');await fs.writeFile(dir+'/Export/test.mp4','EXPORTED');await m.manage('radera',{id:a.id});
 assert.ok((await m.list()).find(p=>p.id===a.id).archived);await assert.rejects(m.resolve(a.id),/raderade/);assert.equal(await fs.readFile(dir+'/Export/test.mp4','utf8'),'EXPORTED');assert.equal(await fs.readFile(source+'/a.mov','utf8'),'ORIGINAL');assert.ok(await m.resolve(b.id));
 const again=require('./timeline.cjs').projects(root);await assert.rejects(again.resolve(a.id),/raderade/);await again.manage('aterstall',{id:a.id});assert.equal(await again.resolve(a.id),dir);assert.equal((await again.list()).find(p=>p.id===a.id).checkpoint,save.checkpoint);
 await again.manage('radera',{id:'legacy'});await assert.rejects(again.resolve('legacy'));assert.ok(await again.resolve(b.id));await again.manage('aterstall',{id:'legacy'});assert.equal(await again.resolve('legacy'),root);
 assert.deepEqual(JSON.parse(await fs.readFile(dir+'/Sparade-projekt/'+save.checkpoint)),checkpoint);
 console.log('PASS saved checkpoint and directives, stale-save rejection without overwrite, reversible deletion/restart/restore, original and exported media preservation, independent projects and legacy restore.');
 }finally{await fs.rm(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
