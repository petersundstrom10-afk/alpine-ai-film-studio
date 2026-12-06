const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {Readable}=require('node:stream');
const Bridge=require('./studio-bridge.js');
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'bra-grus-integration-'));
 try{
  const run=path.join(root,'tmp','alperna-app-run');await fs.mkdir(run,{recursive:true});
  const write=(name,value)=>fs.writeFile(name,JSON.stringify(value));
  await write(path.join(run,'filmplan.json'),{plan:[{start:0,end:10,filmTime:0,speed:[{from:2,to:8,speed:100}],place:'Lysekil'},{start:20,end:30,filmTime:10,speed:[],place:'Alperna'}]});
  await write(path.join(root,'review-project.json'),{clips:[{id:10,start:0,end:10,timeline:0},{id:20,start:20,end:30,timeline:10}]});
  await write(path.join(run,'chapters.json'),[[0,'Start'],[10,'Berg']]);await write(path.join(run,'cues.json'),[[4,2,100]]);
  await fs.mkdir(path.join(root,'alperna-engine'));await write(path.join(root,'alperna-engine','clips.json'),[{file:'synthetic.mov'}]);
  let timeline=require('./timeline.cjs')(root),rules='Behåll inbromsningen',chat;
  const fetch=async(url,options)=>{
   let status,body;
   const send=(s,b)=>{status=s;body=b;};
   if(url==='/key/register'){if(options.method==='PUT')rules=options.body;send(200,{instructions:rules});}
   else if(url==='/key/dialog/meddelanden'){chat=JSON.parse(options.body);send(200,{messages:[]});}
   else{assert.equal(url,'/key/tidslinje/data');const req=Readable.from(options.body?[options.body]:[]);Object.assign(req,{method:options.method,headers:{host:'localhost',origin:'http://localhost'}});await timeline.handle(req,send,'/tidslinje/data');}
   return {ok:status<400,status,text:async()=>JSON.stringify(body)};
  };
  const client=new Bridge({href:'http://localhost/key/tidslinje',fetch});
  assert.throws(()=>new Bridge({href:'http://localhost/key',base:'http://foreign/key',fetch}),/samma/);
  await client.refresh();assert.equal(client.state.duration,20);client.select(10);
  await client.chat('Korta detta klipp');assert.equal(chat.selectedClipId,10);assert.equal(chat.instructions,rules);assert.equal(chat.timelineRevision,0);
  await client.trim(10,4,10);assert.equal(client.state.duration,16);
  let snapshot=await timeline.snapshot(),plan=JSON.parse(snapshot.plan).plan;
  assert.equal(plan[0].start,4);assert.deepEqual(plan[0].speed,[{from:0,to:4,speed:100}]);assert.equal(plan[1].filmTime,6);assert.deepEqual(snapshot.chapters,[[0,'Start'],[6,'Berg']]);assert.deepEqual(snapshot.cues,[[0,2,100,1]]);
  await client.split(10,3);assert.equal(client.state.clips.length,3);assert.equal(client.state.clips[1].from,7);
  timeline=require('./timeline.cjs')(root);await client.history('undo');assert.equal(client.state.clips.length,2);await client.history('redo');assert.equal(client.state.clips.length,3);
  await client.move(20,10);assert.equal(client.state.clips[0].id,20);
  await client.omit(20);assert.equal(client.state.duration,6);await client.history('undo');assert.equal(client.state.duration,16);
  const other=new Bridge({href:'http://localhost/key',fetch});await other.refresh();await other.trim(20,1,10);
  await assert.rejects(client.trim(10,5,7),/senaste versionen/);assert.equal(client.state.revision,other.state.revision);
  await client.history('undo');await client.trim(20,2,10);assert.equal(client.state.canRedo,false);
  const before=client.state.revision;await assert.rejects(client.trim(20,-1,10));assert.equal((await client.refresh()).revision,before);
  await client.saveInstructions('Spara motorljudet');assert.equal(rules,'Spara motorljudet');
  const {createRequire}=require('node:module'),{EventEmitter}=require('node:events');
  let spawned;const mod={exports:{}};const native=createRequire(path.join(__dirname,'export-timeline.cjs'));
  vm.runInThisContext('(function(require,module){'+await fs.readFile(path.join(__dirname,'export-timeline.cjs'),'utf8')+'\n})')(name=>name==='node:child_process'?{spawn:(file,args,options)=>{spawned={file,args,options};const child=new EventEmitter();child.pid=process.pid;child.unref=()=>{};setImmediate(()=>child.emit('spawn'));return child;}}:native(name),mod);
  const exporter=mod.exports(root,timeline);
  async function exportRequest(method,body,origin='http://localhost'){const req=Readable.from(body?[JSON.stringify(body)]:[]);Object.assign(req,{method,headers:{host:'localhost',origin}});let result;await exporter(req,(status,body)=>{result={status,body};});return result;}
  assert.equal((await exportRequest('POST',{revision:client.state.revision},'https://foreign')).status,403);
  assert.equal((await exportRequest('POST',{revision:0})).status,409);
  const exported=await exportRequest('POST',{revision:client.state.revision});assert.equal(exported.status,202);
  assert.equal(spawned.options.env.BRA_GRUS_JOB,exported.body.run);assert.equal(spawned.options.env.BRA_GRUS_PREVIEW,'0');assert.equal(spawned.options.env.BRA_GRUS_TARGET,exported.body.output);
  const frozen=await fs.readFile(path.join(exported.body.run,'filmplan.json'),'utf8');assert.equal(frozen,(await timeline.snapshot()).plan.toString());
  assert.equal((await exportRequest('POST',{revision:client.state.revision})).status,409);
  await client.trim(20,3,10);assert.equal(await fs.readFile(path.join(exported.body.run,'filmplan.json'),'utf8'),frozen);
  await fs.writeFile(exported.body.output,'mock completed video');assert.equal((await exportRequest('GET')).body.state,'ready');
  const second=await exportRequest('POST',{revision:client.state.revision});assert.equal(second.status,202);assert.notEqual(second.body.run,exported.body.run);assert.notEqual(second.body.output,exported.body.output);
  await fs.rm(exported.body.output);
  const html=await fs.readFile(path.join(__dirname,'timeline.html'),'utf8');for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(match[1]);
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
  const ui=await fs.readFile(path.join(__dirname,'ui.js'),'utf8');for(const m of ui.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1])||['from','to','applyInspector','clearSelection'].includes(m[1]),m[1]);
  console.log('PASS: real timeline + browser bridge, clip selection, rules, trim, split, move, persistent undo/redo, stale writes, export snapshot timing, inline scripts and DOM IDs.');
 }finally{await fs.rm(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
