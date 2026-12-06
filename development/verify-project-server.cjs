const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'project-http-')),root=path.join(tmp,'app'),source=path.join(tmp,'media');let child;
try{
 await fs.mkdir(root);await fs.mkdir(source);await fs.writeFile(source+'/synthetic.mov','SYNTHETIC MEDIA');
 for(const name of ['studio-server.cjs','updates.cjs','timeline.cjs','dialog.cjs','preview-film.cjs','export-timeline.cjs','timeline.html','index.html'])await fs.copyFile(path.join(__dirname,name),path.join(root,name));
 await fs.mkdir(root+'/tmp');await fs.mkdir(root+'/verktyg');
 for(const name of ['telemetri','render-start','render-clock','review'])await fs.writeFile(root+'/'+name+'.cjs','module.exports=()=>()=>{};');
 await fs.writeFile(root+'/stream-video.cjs',"module.exports=async(req,res,file)=>{res.end(await require('node:fs/promises').readFile(file));};");
 await fs.writeFile(root+'/verktyg/ffprobe','#!'+process.execPath+'\nconsole.log(JSON.stringify({streams:[{codec_type:"video",width:640,height:360,duration:12}],format:{duration:12}}));',{mode:0o755});
 let output='';child=spawn(process.execPath,[root+'/studio-server.cjs','--app'],{env:{...process.env,BRA_GRUS_SESSION_KEY:'fixture'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>{output+=x;if(process.argv.includes('--serve'))process.stderr.write(x);});
 const url=await new Promise((resolve,reject)=>{let n=0;const timer=setInterval(()=>{const match=output.match(/http:\/\/127\.0\.0\.1:\d+\/fixture/);if(match){clearInterval(timer);resolve(match[0]);}else if(++n>80||child.exitCode!==null){clearInterval(timer);reject(Error(output));}},100);});
 const call=async(route,body,origin=new URL(url).origin,method=body===undefined?'GET':'POST')=>{const r=await fetch(url+route,{method,headers:{origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,text:await r.text()};};
 assert.equal((await call('/projekt',{},'http://foreign')).status,403);
 const create=async name=>{const r=await call('/projekt',{name,source,minutes:1,instructions:'Testvillkor'});assert.equal(r.status,201,r.text);return JSON.parse(r.text);};
 const a=await create('Testfilm A'),b=await create('Testfilm B');
 assert.equal(JSON.parse((await call('/projekt')).text).projects.length,3);
 const tp='/p/'+b.id+'/register';
 const oldRules=JSON.parse((await call(tp)).text).instructions;
 assert.equal((await call(tp+'/mallar',{revision:0,name:'Enduro',text:'Synthetic shared instructions'},'http://foreign','PUT')).status,403);
 assert.equal((await call(tp+'/mallar',{revision:0,name:'Enduro',text:'Synthetic shared instructions'},undefined,'PUT')).status,200);
 const templates=JSON.parse((await call('/p/'+a.id+'/register/mallar')).text);assert.equal(templates.templates[0].name,'Enduro');
 assert.equal((await call(tp+'/mallar',{revision:0,name:'Stale',text:'Test'},undefined,'PUT')).status,409);
 assert.equal((await call(tp+'/profil',{base:'Synthetic shared instructions',addition:'Synthetic project addition',expected:oldRules},undefined,'PUT')).status,200);
 const stored=JSON.parse((await call(tp)).text).instructions;assert.match(stored,/Synthetic project addition/);assert.match(stored,/Synthetic shared instructions/);
 assert.equal((await call(tp+'/profil',{base:'Overwrite',addition:'',expected:oldRules},undefined,'PUT')).status,409);
 assert.equal(await fs.readFile(root+'/Projekt/'+b.id+'/redigeringsregister.txt.previous.txt','utf8'),oldRules);
 assert.equal(JSON.parse((await call(tp+'/profil')).text).addition,'Synthetic project addition');
 assert.ok(!JSON.parse((await call('/p/'+a.id+'/register')).text).instructions.includes('Synthetic project addition'));
 console.log('PASS shared templates, isolated project additions, previous instructions backup, stale-write and origin protection.');

 for(const p of [a,b]){assert.match((await call('/p/'+p.id)).text,/id="openProjects"/);assert.equal((await call('/p/'+p.id+'/tidslinje/forhandsfilm/kalla/0')).text,'SYNTHETIC MEDIA');}
 assert.equal((await call('/p/'+a.id+'/tidslinje/data',{revision:0,id:0,from:1,to:8,omit:false},undefined,'PUT')).status,200);
 assert.equal(JSON.parse((await call('/p/'+b.id+'/tidslinje/data')).text).revision,0);
 assert.equal((await call('/p/'+a.id+'/export')).status,409);
 assert.equal((await call('/p/'+a.id+'/uppdateringar/status')).status,200);
 assert.equal((await call('/projekt/spara',{id:a.id,revision:1,instructions:'Saved through HTTP'})).status,200);
 assert.equal((await call('/projekt/radera',{id:a.id})).status,200);
 assert.notEqual((await call('/p/'+a.id+'/tidslinje/data',{revision:1,id:0,from:1,to:7,omit:false},undefined,'PUT')).status,200);
 assert.equal((await call('/p/'+a.id)).status,200);
 assert.equal((await call('/projekt/aterstall',{id:a.id})).status,200);
 assert.equal(JSON.parse((await call('/p/'+a.id+'/tidslinje/data')).text).revision,1);
 // Appending is a single revision, keeps prior trim/split/order and freezes sources for export.
 const more=path.join(tmp,'more');await fs.mkdir(more);await fs.writeFile(more+'/extra.mov','EXTRA SYNTHETIC MEDIA');
 const timelinePath='/p/'+a.id+'/tidslinje/data';
 const mutate=async input=>{const before=JSON.parse((await call(timelinePath)).text);const r=await call(timelinePath,{...input,revision:before.revision},undefined,'PUT');assert.equal(r.status,200,r.text);return JSON.parse(r.text);};
 await mutate({id:0,split:4});await mutate({id:-1,move:0});
 const aiPath='/p/'+a.id+'/dialog/autoklipp';
 assert.equal(JSON.parse((await call(aiPath)).text).state,'idle');
 assert.equal((await call(aiPath,{revision:0,minutes:0,scope:'sample'})).status,409);
 assert.equal((await call(aiPath,{revision:0,minutes:2,scope:'sample'},'http://foreign')).status,403);
 assert.equal(JSON.parse((await call('/p/'+b.id+'/dialog/autoklipp')).text).state,'idle');
 console.log('PASS AI HTTP endpoint wiring, target validation, origin protection and project isolation. No model called.');
 const before=JSON.parse((await call(timelinePath)).text),base=path.join(root,'Projekt',a.id),editPath=base+'/tmp/alperna-app-run/timeline-edits.json';
 const originals=await Promise.all(['alperna-engine/clips.json','tmp/alperna-app-run/filmplan.json','review-project.json'].map(f=>fs.readFile(base+'/'+f,'utf8')));
 const timeline=require('./timeline.cjs')(base);
 let result=await call('/projekt/media',{id:a.id,revision:before.revision,source:more});assert.equal(result.status,200,result.text);
 const imported=JSON.parse(result.text);assert.deepEqual(imported.clips.slice(0,2),before.clips);assert.equal(imported.clips.length,3);assert.equal(imported.duration,before.duration+12);
 assert.equal((await call('/p/'+a.id+'/tidslinje/forhandsfilm/kalla/1')).text,'EXTRA SYNTHETIC MEDIA');
 const key=imported.clips.at(-1).sourceKey;assert.match(key,/^[a-f0-9-]{36}$/);
 assert.equal((await call('/p/'+a.id+'/tidslinje/forhandsfilm/kalla/1/'+key)).text,'EXTRA SYNTHETIC MEDIA');
 assert.equal((await call('/p/'+a.id+'/tidslinje/forhandsfilm/kalla/1/00000000-0000-0000-0000-000000000000')).status,404);
 const snapshot=await timeline.snapshot();assert.equal(snapshot.sources[1].file,await fs.realpath(more+'/extra.mov'));assert.equal(JSON.parse(snapshot.plan).plan.at(-1).index,1);
 const stable=await fs.readFile(editPath,'utf8');
 assert.equal((await call('/projekt/media',{id:a.id,revision:before.revision,source:more})).status,409);assert.equal(await fs.readFile(editPath,'utf8'),stable);
 assert.equal((await call('/projekt/media',{id:a.id,revision:imported.revision,source:more})).status,400);assert.equal(await fs.readFile(editPath,'utf8'),stable);
 assert.equal((await call(timelinePath,{revision:imported.revision,id:0,mediaImport:{clips:[]}},undefined,'PUT')).status,400);
 const undone=await mutate({history:'undo'});assert.deepEqual(undone.clips,before.clips);assert.equal((await timeline.sources()).length,1);assert.equal((await call('/p/'+a.id+'/tidslinje/forhandsfilm/kalla/1')).status,404);
 const redone=await mutate({history:'redo'});assert.deepEqual(redone.clips,imported.clips);assert.equal((await timeline.sources()).length,2);
 assert.equal(JSON.parse((await call('/p/'+b.id+'/tidslinje/data')).text).revision,0);
 assert.deepEqual(await Promise.all(['alperna-engine/clips.json','tmp/alperna-app-run/filmplan.json','review-project.json'].map(f=>fs.readFile(base+'/'+f,'utf8'))),originals);
 assert.equal(await fs.readFile(more+'/extra.mov','utf8'),'EXTRA SYNTHETIC MEDIA');
 console.log('PASS append media: preserved split/trim/order, direct-source route, frozen render sources, duplicate/stale rejection, atomic undo/redo, other project and originals untouched.');

 // Explicit file selection must never scan unselected siblings.
 const selected=path.join(tmp,'selected');await fs.mkdir(selected);
 const first=selected+'/Åktur med mellanslag.mov',second=more+'/andra.mp4';
 await fs.writeFile(first,'FIRST');await fs.writeFile(second,'SECOND');await fs.writeFile(selected+'/unselected.mov','UNSELECTED');
 const created=await call('/projekt',{name:'Valda filmer',files:[first],minutes:1,instructions:'Privata direktiv'});
 assert.equal(created.status,201,created.text);const c=JSON.parse(created.text),ct='/p/'+c.id+'/tidslinje/data';
 const croot=path.join(root,'Projekt',c.id),engine=require('./timeline.cjs')(croot);
 assert.equal((await engine.sources()).length,1);assert.equal((await engine.sources())[0].file,await fs.realpath(first));
 let add=await call('/projekt/media',{id:c.id,revision:0,files:[second,second]});assert.equal(add.status,200,add.text);
 assert.equal((await engine.sources()).length,2);const after=JSON.parse(add.text);
 assert.equal((await call(ct,{revision:after.revision,history:'undo'},undefined,'PUT')).status,200);assert.equal((await engine.sources()).length,1);
 const revision=JSON.parse((await call(ct)).text).revision;
 for(const files of [[],[first,selected+'/missing.mov'],[selected],[first,selected+'/wrong.txt']]){
  const invalid=await call('/projekt/media',{id:c.id,revision,files});assert.equal(invalid.status,400,invalid.text);
  assert.equal(JSON.parse((await call(ct)).text).revision,revision);assert.equal((await engine.sources()).length,1);
 }
 const multi=await call('/projekt',{name:'Flera valda',files:[first,second,first],minutes:1,instructions:''});assert.equal(multi.status,201,multi.text);assert.equal(JSON.parse(multi.text).files,2);
 assert.equal(await fs.readFile(first,'utf8'),'FIRST');assert.equal(await fs.readFile(second,'utf8'),'SECOND');
 console.log('PASS explicit single/multiple files in new/existing projects, cross-folder selection, Unicode/spaces, deduplication, no sibling scanning, invalid selection atomicity and undo.');
 assert.equal((await call('/projekt/radera',{id:'legacy'})).status,200);assert.equal((await call('')).status,200);assert.equal((await call('/projekt')).status,200);
 assert.equal((await call('/projekt/aterstall',{id:'legacy'})).status,200);
 console.log('PASS HTTP scoped project create/list, source playback route, independent revisions, legacy tools isolation, update route and origin checks. ffprobe/streaming dependencies mocked.');
 if(process.argv.includes('--serve')){console.log('BROWSER_URL='+url+'/p/'+a.id);console.log('SOURCE='+source);console.log('MORE='+more);await new Promise(()=>{});}
}finally{child?.kill();await fs.rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
