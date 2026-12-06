const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
(async()=>{const temp=await fs.mkdtemp(path.join(os.tmpdir(),'projects-test-'));try{
 const root=path.join(temp,'app'),source=path.join(temp,'media');await fs.mkdir(root);await fs.mkdir(source);await fs.writeFile(source+'/a.mov','ORIGINAL A');await fs.writeFile(source+'/b.mp4','ORIGINAL B');
 const probe=async()=>({streams:[{codec_type:'video',width:1920,height:1080,duration:75.5}],format:{}});
 const projects=require('./timeline.cjs').projects(root,{probe});
 const a=await projects.create({name:'Film A',source,minutes:20,instructions:'Behåll motorljud'}),b=await projects.create({name:'Film B',source,minutes:10,instructions:'Korta transport'});
 assert.equal((await projects.list()).length,3);assert.notEqual(a.id,b.id);assert.equal(a.duration,150.96);
 const ar=await projects.resolve(a.id),br=await projects.resolve(b.id);
 const req=(method,body)=>Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{method,headers:{host:'local',origin:'http://local'}});
 async function call(t,method,body,route='/tidslinje/data'){let r;await t.handle(req(method,body),(code,data)=>r={code,data},route);return r;}
 const ta=require('./timeline.cjs')(ar,__dirname),tb=require('./timeline.cjs')(br,__dirname);
 const before=(await call(tb,'GET')).data;
 assert.equal(before.clips.length,4);assert.equal((await call(ta,'PUT',{revision:0,id:0,from:1,to:8,omit:false})).code,200);
 assert.deepEqual((await call(tb,'GET')).data,before);
 assert.equal((await call(ta,'PUT',{revision:0,id:0,from:0,to:10,omit:false})).code,409);
 assert.equal((await call(ta,'PUT',{revision:1,history:'undo'})).data.duration,a.duration);
 await call(ta,'PUT',{scale:2,head:5,left:1},'/tidslinje/vy');assert.equal((await call(tb,'GET',null,'/tidslinje/vy')).data,null);
 assert.match(await fs.readFile(ar+'/redigeringsregister.txt','utf8'),/Behåll/);assert.match(await fs.readFile(br+'/redigeringsregister.txt','utf8'),/Korta/);
 await fs.writeFile(ar+'/studio-dialog.json','[{"text":"Only A"}]');assert.equal(await fs.readFile(br+'/studio-dialog.json','utf8'),'[]');
 const plan=JSON.parse(await fs.readFile(ar+'/tmp/alperna-app-run/filmplan.json'));assert.ok(plan.plan.every(s=>s.end-s.start<=50));assert.match(plan.summary,/Inga bilder/);
 assert.equal(await fs.readFile(source+'/a.mov','utf8'),'ORIGINAL A');assert.deepEqual(await fs.readdir(root),['Projekt']);
 await assert.rejects(projects.resolve('../escape'));await assert.rejects(projects.create({name:'Bad',source:root,minutes:1,instructions:''}));
 const empty=path.join(temp,'empty');await fs.mkdir(empty);await assert.rejects(projects.create({name:'Empty',source:empty,minutes:1,instructions:''}));assert.equal((await projects.list()).length,3);
 console.log('PASS isolated projects, original bytes preserved, imports/segment bounds, undo/revision, independent views/directives/dialogue, invalid paths and empty source. ffprobe mocked.');
 }finally{await fs.rm(temp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
