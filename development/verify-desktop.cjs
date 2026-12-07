'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const run=promisify(execFile),create=require('./desktop-launcher.cjs');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'desktop-icon-'));try{
 const root=tmp+"/Namnlös & Peter's $(echo BAD) `noop`",desktop=tmp+'/Desktop';await fs.mkdir(root);await fs.mkdir(desktop);await fs.mkdir(root+'/tmp');
 for(const name of ['Starta.command','studio.cjs','studio-server.cjs'])await fs.writeFile(root+'/'+name,'fixture-v1');
 const icon=Buffer.from(await fs.readFile(__dirname+'/assets/Alpine.icns.base64','utf8'),'base64'),launcher=create(root,{desktop,platform:'darwin',icon});
 const first=await launcher();assert.equal(first.ok,true);const bundle=first.path,exe=bundle+'/Contents/MacOS/AlpineLauncher';
 assert.equal((await fs.stat(exe)).mode&0o777,0o755);assert.deepEqual(await fs.readFile(bundle+'/Contents/Resources/Alpine.icns'),icon);assert.equal(await fs.readFile(bundle+'/Contents/Resources/installation.txt','utf8'),await fs.realpath(root)+'\n');
 await run('/bin/bash',['-n',exe]);await run('/usr/bin/plutil',['-lint',bundle+'/Contents/Info.plist']);
 const saved=await fs.readFile(exe,'utf8');await fs.writeFile(root+'/studio-server.cjs','fixture-v2');assert.equal((await launcher()).path,bundle);assert.equal(await fs.readFile(exe,'utf8'),saved);assert.equal((await fs.readdir(desktop)).length,1);
 // Exercise the real shell script with only macOS UI/HTTP executables substituted.
 const mock=tmp+'/mock';await fs.mkdir(mock);const log=tmp+'/calls';
 await fs.writeFile(mock+'/open','#!'+process.execPath+'\nrequire("fs").writeFileSync('+JSON.stringify(log)+',JSON.stringify(process.argv.slice(2)));',{mode:0o755});
 await fs.writeFile(mock+'/curl','#!'+process.execPath+'\nif(process.env.LIVE==="1")process.stdout.write(\'{"launcher":"alpine-ai-film-studio"}\');else process.exit(1);',{mode:0o755});
 await fs.writeFile(mock+'/osascript','#!'+process.execPath+'\nrequire("fs").writeFileSync('+JSON.stringify(log)+',JSON.stringify(process.argv.slice(2)));',{mode:0o755});
 const testExe=bundle+'/Contents/MacOS/TestLauncher';await fs.writeFile(testExe,saved.replaceAll('/usr/bin/open',mock+'/open').replaceAll('/usr/bin/curl',mock+'/curl').replaceAll('/usr/bin/osascript',mock+'/osascript'),{mode:0o755});
 await run('/bin/bash',[testExe]);assert.deepEqual(JSON.parse(await fs.readFile(log)),['-a','Terminal',await fs.realpath(root)+'/Starta.command']);
 const url='http://127.0.0.1:12345/test-key';await fs.writeFile(root+'/tmp/studio-address',url+'\n');await run('/bin/bash',[testExe],{env:{...process.env,LIVE:'1'}});assert.deepEqual(JSON.parse(await fs.readFile(log)),[url]);
 await fs.writeFile(root+'/tmp/studio-address','https://unrelated.example\n');await run('/bin/bash',[testExe],{env:{...process.env,LIVE:'1'}});assert.deepEqual(JSON.parse(await fs.readFile(log)),['-a','Terminal',await fs.realpath(root)+'/Starta.command']);
 await fs.rename(root,root+' moved');await assert.rejects(run('/bin/bash',[testExe]));assert.match(JSON.parse(await fs.readFile(log)).at(-1),/Anslut disken/);
 const rebound=create(root+' moved',{desktop,platform:'darwin',icon});assert.equal((await rebound()).path,bundle);assert.equal(await fs.readFile(bundle+'/Contents/Resources/installation.txt','utf8'),await fs.realpath(root+' moved')+'\n');
 // Unrelated apps and symlinks are preserved, with one clearly named alternative.
 await fs.rename(bundle,desktop+'/Saved.app');await fs.symlink(desktop+'/Saved.app',bundle);const other=await rebound();assert.match(other.path,/– Start.app$/);assert.ok((await fs.lstat(bundle)).isSymbolicLink());
 await fs.writeFile(other.path+'/Contents/Info.plist','UNRELATED');await assert.rejects(rebound(),/andra appar/);assert.equal(await fs.readFile(other.path+'/Contents/Info.plist','utf8'),'UNRELATED');
 console.log('PASS desktop bundle/icon/plist; stable root after version change; repeated creation; path quoting; reuse live app; reject stale/external URL; missing disk message; moved installation rebinding; preserve unrelated apps/symlinks. macOS open/dialog calls mocked; no real Desktop changed.');
 }finally{await fs.rm(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
