'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const {fixture}=require('./verify-gopro.cjs');
(async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'gopro-http-')),root=path.join(tmp,'app'),f=await fixture();let child;
 try{
  await fs.mkdir(root);await fs.mkdir(root+'/tmp');await fs.mkdir(root+'/verktyg');
  await fs.mkdir(tmp+'/Desktop');await fs.writeFile(root+'/Starta.command','fixture');await fs.writeFile(root+'/studio.cjs','fixture');
  for(const name of ['studio-server.cjs','updates.cjs','timeline.cjs','dialog.cjs','preview-film.cjs','export-timeline.cjs','timeline.html','index.html'])await fs.copyFile(path.join(__dirname,name),path.join(root,name));
  let server=await fs.readFile(root+'/studio-server.cjs','utf8');
  server=server.replace('const desktopLauncher=createDesktopLauncher(root);','const desktopLauncher=createDesktopLauncher(root,{desktop:'+JSON.stringify(tmp+'/Desktop')+'});');
  assert.ok(server.includes('return module.exports(...args);'));
  // Only test dependency injection. Published runtime has no port/IP override.
  server=server.replace('return module.exports(...args);',`args[1].addresses=()=>['fixture'];args[1].connect=()=>module.exports.transport('127.0.0.1',{port:${f.server.address().port},timeout:1000});return module.exports(...args);`);
  await fs.writeFile(root+'/studio-server.cjs',server);
  for(const name of ['telemetri','render-start','render-clock','review'])await fs.writeFile(root+'/'+name+'.cjs','module.exports=()=>()=>{};');
  await fs.writeFile(root+'/stream-video.cjs',"module.exports=async(req,res,file)=>res.end(await require('node:fs/promises').readFile(file));");
  await fs.writeFile(root+'/verktyg/ffprobe','#!'+process.execPath+'\nconsole.log(JSON.stringify({streams:[{codec_type:"video",width:640,height:360,duration:12}],format:{duration:12}}));',{mode:0o755});
  let output='';child=spawn(process.execPath,[root+'/studio-server.cjs','--app'],{env:{...process.env,BRA_GRUS_SESSION_KEY:'goprofixture'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
  const url=await new Promise((resolve,reject)=>{let n=0;const timer=setInterval(()=>{const match=output.match(/http:\/\/127\.0\.0\.1:\d+\/goprofixture/);if(match){clearInterval(timer);resolve(match[0]);}else if(++n>80||child.exitCode!==null){clearInterval(timer);reject(Error(output));}},100);});
  const call=async(route,body,origin=new URL(url).origin,method=body===undefined?'GET':'POST')=>{const r=await fetch(url+route,{method,headers:{origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  assert.equal((await call('/skrivbord/status')).body.launcher,'alpine-ai-film-studio');
  assert.equal((await call('/skrivbord/skapa',{},'http://foreign')).status,403);assert.equal((await fs.readdir(tmp+'/Desktop')).length,0);
  assert.equal((await call('/skrivbord/skapa')).status,405);
  const iconResult=await call('/skrivbord/skapa',{});assert.equal(iconResult.status,200,JSON.stringify(iconResult));assert.equal((await fs.readdir(tmp+'/Desktop')).length,1);
  const wait=async()=>{for(let i=0;i<200;i++){const s=(await call('/gopro/status')).body;if(!['copying','discovering','importing'].includes(s.state))return s;await new Promise(r=>setTimeout(r,25));}throw Error('Camera job timed out');};
  assert.equal((await call('/gopro/sok',{},'http://foreign')).status,403);
  assert.equal((await call('/gopro/sok',{})).status,202);let s=await wait();assert.equal(s.state,'ready',s.message);
  const input={cameraId:s.cameras[0].id,ids:s.catalogs[0].files.map(f=>f.id),target:{mode:'new',name:'GoPro fixture',minutes:60}};
  f.config.slow=true;assert.equal((await call('/gopro/import',input)).status,202);
  assert.equal((await call('/gopro/sok',{})).status,409);
  assert.equal((await call('/projekt',{name:'Conflict'})).status,409);
  assert.equal((await call('/gopro/avbryt',{},'http://foreign')).status,403);
  s=await wait();assert.equal(s.state,'done',s.message);f.config.slow=false;
  const id=s.result.projectId,route='/p/'+id+'/tidslinje/data',engine=require('./timeline.cjs')(root+'/Projekt/'+id);
  assert.equal((await call('/p/'+id+'/skrivbord/skapa',{})).body.path,iconResult.body.path);
  const before=(await call(route)).body;assert.equal(before.clips.length,3);assert.equal(before.revision,0);
  assert.equal((await engine.sources()).length,3);assert.equal((await call('/p/'+id+'/gopro/status')).body.state,'done');
  // Importing the same selected files does not append duplicates or create an undo step.
  input.target={mode:'existing',id,revision:0};assert.equal((await call('/gopro/import',input)).status,202);s=await wait();assert.equal(s.state,'done',s.message);assert.equal(s.result.added,0);assert.equal((await call(route)).body.revision,0);
  // Preserve a manual trim and bring in only the newly added camera file.
  const trim=await call(route,{revision:0,id:0,from:1,to:8,omit:false},undefined,'PUT');assert.equal(trim.status,200);
  f.files.set('100GOPRO/GX010003.MP4',{created:300,body:Buffer.from('New test movie')});
  await call('/gopro/sok',{});s=await wait();input.ids=s.catalogs[0].files.map(f=>f.id);input.target.revision=1;
  await call('/gopro/import',input);s=await wait();assert.equal(s.state,'done',s.message);assert.equal(s.result.added,1);
  const after=(await call(route)).body;assert.equal(after.revision,2);assert.equal(after.clips.length,4);assert.deepEqual(after.clips.slice(0,3),trim.body.clips);
  const undone=await call(route,{revision:2,history:'undo'},undefined,'PUT');assert.equal(undone.status,200);assert.deepEqual(undone.body.clips,trim.body.clips);
  const redo=await call(route,{revision:3,history:'redo'},undefined,'PUT');assert.equal(redo.status,200);assert.equal(redo.body.clips.length,4);
  // Bytes, including any embedded metadata, pass unchanged into direct playback.
  assert.equal(await (await fetch(url+'/p/'+id+'/tidslinje/forhandsfilm/kalla/3')).text(),'New test movie');
  input.target.revision=0;await call('/gopro/import',input);s=await wait();assert.equal(s.state,'error');assert.equal((await call(route)).body.revision,4);
  assert.ok(!f.calls.some(c=>/delete|format|shutter/.test(c)));
  console.log('PASS embedded OTA server + actual project routes: USB import creates project, appends in one revision, preserves trim, deduplicates, undo/redo, direct-source playback, stale revision, origin and concurrent-operation guards. Camera HTTP and ffprobe simulated.');
  if(process.argv.includes('--serve')){console.log('FIXTURE_URL='+url+'/p/'+id);await new Promise(r=>{process.on('SIGINT',r);process.on('SIGTERM',r);});}
 }finally{if(child){child.kill('SIGTERM');await new Promise(r=>{if(child.exitCode!==null)return r();child.once('exit',r);});}f.server.closeAllConnections();await new Promise(r=>f.server.close(r));await fs.rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
