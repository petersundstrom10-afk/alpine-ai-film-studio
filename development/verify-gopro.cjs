'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const create=require('./gopro-import.cjs');
async function fixture(){
 const calls=[],files=new Map([
  ['100GOPRO/GX010002.MP4',{created:200,body:Buffer.from('video two')}],
  ['100GOPRO/GX020001.MP4',{created:101,body:Buffer.from('video chapter two')}],
  ['100GOPRO/GX010001.MP4',{created:100,body:Buffer.from('video chapter one')}]
 ]);
 const config={recording:false,corrupt:false,broken:false,disconnect:false,slow:false,changed:false};
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://fixture');calls.push(req.url);const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
  if(u.pathname==='/gopro/version')return json({version:'2.0'});
  if(u.pathname==='/gopro/camera/info')return json({model_name:'MISSION 1 PRO',serial_number:'TEST0000000000',firmware_version:'TEST'});
  if(u.pathname==='/gopro/camera/state')return json({status:{8:0,10:config.recording?1:0}});
  if(['/gopro/camera/control/wired_usb','/gopro/camera/keep_alive'].includes(u.pathname))return json({});
  if(u.pathname==='/gopro/media/list')return json({id:'fixture',media:[{d:'100GOPRO',fs:[...files].map(([key,f])=>({n:key.split('/')[1],cre:String(f.created),mod:String(f.created)})).concat([{n:'PHOTO.JPG',cre:'99'},{n:'../../unsafe.MP4',cre:'100'},{n:'proxy.LRV',cre:'100'}])}]});
  if(u.pathname==='/gopro/media/info'){
   const key=u.searchParams.get('path'),file=files.get(key);if(!file){res.statusCode=404;return res.end();}
   return json({gumi:key+'-unique',s:String(file.body.length),cre:String(file.created),dur:'10'});
  }
  if(u.pathname.startsWith('/videos/DCIM/')){
   const key=decodeURIComponent(u.pathname.slice('/videos/DCIM/'.length)),file=files.get(key);if(!file){res.statusCode=404;return res.end();}
   if(config.disconnect)return req.socket.destroy();
   res.setHeader('Content-Length',file.body.length);
   if(config.changed)file.created++;
   if(config.slow){res.write(file.body.subarray(0,1));const timer=setTimeout(()=>res.end(file.body.subarray(1)),500);res.on('close',()=>clearTimeout(timer));return;}
   if(config.broken){res.end(file.body.subarray(0,2));return;}
   return res.end(config.corrupt?Buffer.alloc(file.body.length,0):file.body);
  }
  res.statusCode=404;res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {calls,files,config,server,connect:()=>create.transport('127.0.0.1',{port:server.address().port,timeout:1000})};
}
async function main(){
 assert.deepEqual(create.usbAddresses({usb:[{family:'IPv4',address:'172.25.148.55',internal:false}],other:[{family:'IPv4',address:'192.168.1.20',internal:false},{family:'IPv4',address:'172.25.148.55',internal:false},{family:'IPv6',address:'::1',internal:true}]}),['172.25.148.51']);
 const parsed=create.catalog({media:[{d:'../outside',fs:[{n:'evil.MP4',cre:'1'}]},{d:'100GOPRO',fs:[{n:'../../evil.MP4',cre:'1'},{n:'A.MP4',cre:'2'},{n:'A.MP4',cre:'2'},{n:'B.MP4',cre:'1'},{n:'no.JPG',cre:'1'}]}]});assert.deepEqual(parsed.files.map(x=>x.name),['B.MP4','A.MP4']);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gopro-test-')),f=await fixture();
 const original=new Map([...f.files].map(([k,v])=>[k,Buffer.from(v.body)]));let busy=0,revision=7,commits=[],free=true;
 const probe=async file=>{const b=await fs.readFile(file);if(b[0]===0)throw Error('Unreadable video');return {streams:[{codec_type:'video',width:640,height:360,duration:10}],format:{duration:10}};};
 const dependencies={probe,addresses:()=>['fixture'],connect:f.connect,busy:n=>{busy+=n;},space:async()=>({bavail:free?1e9:0,bsize:4096}),validateTarget:async t=>{if(t.revision!==revision)throw Error('Projektet har ändrats.');},commit:async(t,files)=>{commits.push({t,files});revision++;return {projectId:'test',added:files.length};}};
 const app=create(root,dependencies);
 const discover=async()=>{app.discover();await app.settled();assert.equal(app.snapshot().state,'ready',app.snapshot().message);return app.snapshot();};
 const input=()=>{const s=app.snapshot();return {cameraId:s.cameras[0].id,ids:s.catalogs[0].files.map(x=>x.id),target:{mode:'existing',id:'test',revision}};};
 const start=async i=>{app.start(i||input());await app.settled();return app.snapshot();};
 try{
  await discover();assert.equal(busy,0);assert.equal(app.snapshot().catalogs[0].files.length,3);assert.equal(app.snapshot().catalogs[0].ignored,3);
  let state=await start();assert.equal(state.state,'done',state.message);assert.equal(commits.length,1);assert.equal(state.done,3);assert.equal(busy,0);
  assert.deepEqual(commits[0].files.map(x=>path.basename(x)),['GX010001.MP4','GX020001.MP4','GX010002.MP4']);
  for(let i=0;i<3;i++)assert.deepEqual(await fs.readFile(commits[0].files[i]),original.get('100GOPRO/'+path.basename(commits[0].files[i])));
  const downloads=()=>f.calls.filter(x=>x.startsWith('/videos/')).length;
  const priorDownloads=downloads();state=await start();assert.equal(state.reused,3);assert.equal(downloads(),priorDownloads);
  const old=commits[0].files[0];await fs.writeFile(old,'user change');state=await start();assert.equal(state.state,'done',state.message);assert.equal(state.reused,2);assert.equal(await fs.readFile(old,'utf8'),'user change');assert.notEqual(commits.at(-1).files[0],old);
  let prior=commits.length;f.config.recording=true;state=await start();assert.equal(state.state,'error');assert.match(state.message,/spelar in/);assert.equal(commits.length,prior);f.config.recording=false;
  state=await start({...input(),target:{mode:'existing',revision:-1}});assert.equal(state.state,'error');assert.equal(commits.length,prior);
  // Unknown paths must never be accepted from the browser.
  assert.throws(()=>app.start({...input(),ids:['../../elsewhere']}));
  // Fresh remote file; cancellation must not commit or leave a partial movie.
  f.files.set('100GOPRO/GX010003.MP4',{created:300,body:Buffer.from('new slow video')});await discover();f.config.slow=true;
  app.start(input());while(!f.calls.some(c=>c==='/videos/DCIM/100GOPRO/GX010003.MP4'))await new Promise(r=>setTimeout(r,10));app.cancel();await app.settled();state=app.snapshot();assert.equal(state.state,'cancelled');assert.equal(commits.length,prior);assert.equal(busy,0);f.config.slow=false;
  async function walk(p){let out=[];for(const e of await fs.readdir(p,{withFileTypes:true})){const n=path.join(p,e.name);if(e.isDirectory())out.push(...await walk(n));else out.push(n);}return out;}
  assert.ok(!(await walk(root)).some(f=>path.basename(f).startsWith('.part-')));
  state=await start();assert.equal(state.state,'done',state.message);assert.equal(state.reused,3);assert.equal(commits.length,++prior);
  // Unsupported or damaged video is skipped, valid selections still import.
  f.files.set('100GOPRO/GX010004.MP4',{created:400,body:Buffer.alloc(10)});await discover();state=await start();assert.equal(state.state,'done',state.message);assert.equal(state.skipped.length,1);assert.equal(state.result.added,4);prior=commits.length;
  f.files.set('100GOPRO/GX010005.MP4',{created:500,body:Buffer.from('future')});await discover();free=false;state=await start();assert.equal(state.state,'error');assert.equal(commits.length,prior);assert.match(state.message,/full/);free=true;
  f.config.disconnect=true;state=await start();assert.equal(state.state,'error');assert.equal(commits.length,prior);f.config.disconnect=false;
  // Revision changes outside this process must reject at commit boundary too.
  f.config.slow=true;app.start(input());setTimeout(()=>revision++,50);await app.settled();state=app.snapshot();assert.equal(state.state,'error');assert.match(state.message,/ändrats/);assert.equal(commits.length,prior);f.config.slow=false;
  // Restarts reuse verified disk copies, rather than relying on in-memory paths.
  const restarted=create(root,dependencies);restarted.discover();await restarted.settled();const s=restarted.snapshot();restarted.start({cameraId:s.cameras[0].id,ids:s.catalogs[0].files.filter(x=>x.name==='GX010005.MP4').map(x=>x.id),target:{mode:'existing',revision}});await restarted.settled();assert.equal(restarted.snapshot().reused,1);
  for(const [key,body] of original)assert.deepEqual(f.files.get(key).body,body);
  assert.ok(f.calls.every(c=>/^\/(gopro\/(version|camera\/(info|state|keep_alive|control\/wired_usb\?p=[01])|media\/(list|info\?path=))|videos\/DCIM\/)/.test(c)),JSON.stringify(f.calls));
  const empty=create(root,{...dependencies,addresses:()=>[]});empty.discover();await empty.settled();assert.equal(empty.snapshot().state,'error');assert.match(empty.snapshot().message,/Ingen GoPro/);
  console.log('PASS USB discovery address filtering, real HTTP transport, MP4 selection, chronological chapter order, exact copied bytes, verified-copy reuse across restart, no overwrite of changed files, cancellation/partial cleanup, read failures, disk full, disconnect, stale revision, non-destructive camera commands. Camera and ffprobe simulated.');
 }finally{f.server.closeAllConnections();await new Promise(r=>f.server.close(r));await fs.rm(root,{recursive:true,force:true});}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={fixture};
