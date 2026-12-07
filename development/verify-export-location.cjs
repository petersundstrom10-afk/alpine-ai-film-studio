const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),assert=require('node:assert/strict'),{Readable}=require('node:stream'),{EventEmitter}=require('node:events'),{createRequire}=require('node:module');
(async()=>{
 const tmp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'export-location-')));let choice,spawned,revision=1,holdCopy=null,childRef=null,active=0;
 try{
  const root=tmp+'/project',code=tmp+'/code',dest=tmp+'/Mina filmer åäö';await fs.mkdir(root+'/tmp',{recursive:true});await fs.mkdir(code);await fs.mkdir(dest);
  const mod={exports:{}},native=createRequire(__filename);
  vm.runInThisContext('(function(require,module){'+await fs.readFile(__dirname+'/export-timeline.cjs','utf8')+'\n})')(name=>name==='node:child_process'?{...native(name),spawn:(file,args,options)=>{spawned={file,args,options};const child=new EventEmitter();childRef=child;child.pid=process.pid;child.unref=()=>{};setImmediate(()=>child.emit('spawn'));return child;}}:native(name),mod);
  const timeline={handle:async(_req,send)=>send(200,{revision}),snapshot:async()=>({plan:JSON.stringify({plan:[{start:0,end:5,index:0}]}),chapters:[],cues:[],sources:[{file:'ORIGINAL'}]})};
  const make=()=>mod.exports(root,timeline,code,{busy:delta=>{active+=delta;},chooseFolder:async()=>choice,copyFile:async(...args)=>{if(holdCopy)await holdCopy;return fs.copyFile(...args);}});let handle=make();
  async function call(input,origin='http://local'){let response;const req=Object.assign(Readable.from(input?[JSON.stringify(input)]:[]),{method:input?'POST':'GET',headers:{host:'local',origin}});await handle(req,(status,body)=>response={status,body});return response;}
  const choose=async()=>{choice=dest;const r=await call({action:'chooseFolder'});assert.equal(r.status,200);assert.equal(r.body.folder,dest);return r.body.token;};
  assert.equal((await call()).body.defaultFolder,root+'/Export');assert.equal((await call({action:'chooseFolder'},'http://foreign')).status,403);
  choice=null;assert.deepEqual((await call({action:'chooseFolder'})).body,{cancelled:true});assert.equal(spawned,undefined);
  assert.equal((await call({revision:1,destinationToken:'forged'})).status,400);
  const token=await choose();assert.equal((await call({revision:0,destinationToken:token})).status,409);
  const started=await call({revision:1,destinationToken:token});assert.equal(started.status,202);const item=started.body;
  assert.ok(item.output.startsWith(dest+'/'));assert.equal(spawned.options.env.BRA_GRUS_TARGET,item.renderOutput);assert.equal(spawned.options.env.BRA_GRUS_JOB,item.run);assert.equal((await call()).body.state,'encoding');
  const bytes=Buffer.from('SYNTHETIC ENCODED FILM BYTES');await fs.writeFile(item.renderOutput,bytes);
  let release;holdCopy=new Promise(r=>release=r);childRef.emit('exit',0);await new Promise(r=>setTimeout(r,10));assert.equal(active,1);assert.equal((await call()).body.state,'copying');assert.equal((await call({revision:1})).status,409);
  release();holdCopy=null;
  for(let i=0;i<100&&(await call()).body.state==='copying';i++)await new Promise(r=>setTimeout(r,5));
  assert.equal((await call()).body.state,'ready');assert.equal(active,0);assert.deepEqual(await fs.readFile(item.output),bytes);assert.deepEqual(await fs.readFile(item.renderOutput),bytes);
  // A concurrent file appearing at the final name is preserved, and never reported ready.
  const next=await call({revision:1,destinationToken:token});assert.equal(next.status,202);await fs.writeFile(next.body.output,'EXISTING USER FILM');await fs.writeFile(next.body.renderOutput,bytes);await call();
  for(let i=0;i<100&&(await call()).body.state==='copying';i++)await new Promise(r=>setTimeout(r,5));
  assert.equal((await call()).body.state,'failed');assert.equal(await fs.readFile(next.body.output,'utf8'),'EXISTING USER FILM');assert.deepEqual(await fs.readFile(next.body.renderOutput),bytes);
  // Missing destination is rejected before rendering starts and is not recreated.
  await fs.rename(dest,dest+' moved');assert.equal((await call({revision:1,destinationToken:token})).status,500);await assert.rejects(fs.stat(dest),{code:'ENOENT'});await fs.rename(dest+' moved',dest);
  // Restart during delivery cannot mistake a partial copy for a finished film.
  await fs.writeFile(root+'/tmp/timeline-export.json',JSON.stringify({...next.body,delivery:'copying'}));handle=make();assert.equal((await call()).body.state,'failed');
  // Default export remains compatible and still directs the renderer to the existing Export path.
  const legacy=await call({revision:1});assert.equal(legacy.status,202);assert.ok(legacy.body.output.startsWith(root+'/Export/'));assert.equal(spawned.options.env.BRA_GRUS_TARGET,legacy.body.output);
  console.log('PASS export folder choice/cancel/origin/token/revision; byte-identical delivery; copying lock; collision protection; missing disk; interrupted delivery; default export. Renderer and native picker mocked; real filesystem copy.');
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
