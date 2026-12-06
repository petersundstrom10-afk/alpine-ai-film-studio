const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),assert=require('node:assert/strict');
const {createRequire}=require('node:module'),{EventEmitter}=require('node:events');
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'preview-reset-'));try{
 const run=path.join(root,'tmp/alperna-app-run');await fs.mkdir(run,{recursive:true});
 await fs.mkdir(root+'/alperna-engine');await fs.writeFile(root+'/alperna-engine/clips.json','[]');
 const plan=JSON.stringify({plan:[{start:0,end:10}]});await fs.writeFile(path.join(run,'filmplan.json'),plan);
 for(const name of ['chapters','cues'])await fs.writeFile(path.join(run,name+'.json'),'[]');
 await fs.writeFile(path.join(run,'timeline-edits.json'),'DO NOT CHANGE');
 const file=path.join(__dirname,'preview-film.cjs'),native=createRequire(file),mod={exports:{}};let shouldFail=false;
 vm.runInThisContext('(function(require,module){'+await fs.readFile(file,'utf8')+'\n})')(name=>name==='./stream-video.cjs'?()=>{}:name==='node:child_process'?{spawn:()=>{const child=new EventEmitter();child.pid=process.pid;child.unref=()=>{};setImmediate(()=>child.emit(shouldFail?'error':'spawn',...(shouldFail?[Error('Startfel för test')]:[])));return child;}}:native(name),mod);
 let handler=mod.exports(root,{snapshot:async()=>null});
 async function request(route,method='GET',origin='http://localhost'){let result;await handler({method,headers:{host:'localhost',origin}},null,(status,body)=>{result={status,body};},'/tidslinje/forhandsfilm'+route);return result;}
 const original=(await request('')).body;const oldDir=path.join(root,'tmp/forhandsfilm-'+original.id);await fs.mkdir(oldDir);await fs.writeFile(path.join(oldDir,'render.log'),'gammal fastnad logg');
 assert.equal((await request('/aterstall','POST','https://foreign')).status,403);
 const restarted=await request('/aterstall','POST');assert.equal(restarted.status,202);assert.notEqual(restarted.body.id,original.id);
 const dir=path.join(root,'tmp/forhandsfilm-'+restarted.body.id);
 assert.equal(await fs.readFile(path.join(oldDir,'render.log'),'utf8'),'gammal fastnad logg');assert.equal(await fs.readFile(path.join(run,'timeline-edits.json'),'utf8'),'DO NOT CHANGE');
 assert.equal((await request('/aterstall','POST')).status,409);
 handler=mod.exports(root,{snapshot:async()=>null});assert.equal((await request('')).body.id,restarted.body.id);
 await fs.writeFile(path.join(dir,'render.log'),'python: testfel');await fs.writeFile(path.join(dir,'exit.json'),'{"code":1}');await fs.rm(path.join(dir,'process.pid'));
 assert.equal((await request('')).body.state,'failed');assert.match((await request('/logg')).body.text,/testfel/);
 shouldFail=true;await assert.rejects(request('/aterstall','POST'),/Startfel/);assert.equal((await request('')).body.state,'failed');assert.match((await request('/logg')).body.text,/Startfel/);
 assert.equal(await fs.readFile(path.join(run,'filmplan.json'),'utf8'),plan);
 console.log('PASS: preview reset preserves project and previous attempts, persists across restart, blocks active renders, enforces origin and reports startup/exit failures. No renderer started.');
}finally{await fs.rm(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
