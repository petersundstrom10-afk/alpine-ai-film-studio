'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const create=require('./auto-editor.cjs');
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'run-log-'));try{
 const raw=path.join(root,'original.mov');await fs.writeFile(raw,'ORIGINAL');await fs.writeFile(path.join(root,'redigeringsregister.txt'),'PRIVATE DIRECTIVES NEVER LOGGED');
 let revision=0,applied=0;
 const state=()=>({revision,clips:[{id:13,mediaIndex:0,sourceStart:0,from:0,to:10,omit:false}],duration:10});
 const timeline={sources:async()=>[{file:raw}],handle:async(req,send)=>send(200,state()),applyAI:async()=>{applied++;revision++;return state();}};
 const good={extract:async(file,time,out)=>fs.writeFile(out,Buffer.from([255,216,255,217])),model:async()=>({score:1,keep:true,from:1,to:8,observations:'mock',reason:'mock',imageIndices:[0,1,2]})};
 let editor=create(root,root,timeline,{...good,extract:async()=>{throw Object.assign(Error('Kan inte läsa bildprov'),{code:'ENOENT'});}});
 await editor.start(0);await editor.finished();let result=await editor.status();assert.equal(result.state,'failed');assert.equal(result.clipId,13);assert.equal(result.clipNumber,1);assert.equal(result.sample,1);assert.equal(result.step,'Skapar bildprov');assert.equal(result.error.code,'NO_READABLE_CLIPS');assert.equal(result.skipped[0].code,'ENOENT');assert.equal(result.sourceName,'original.mov');assert.equal(applied,0);
 const first=path.join(result.analysisDir,'run-log.json'),saved=JSON.parse(await fs.readFile(first));assert.equal(saved.error.code,'NO_READABLE_CLIPS');assert.equal(saved.skipped[0].code,'ENOENT');assert.ok(saved.finishedAt);assert.match(result.runReport,/Kan inte läsa bildprov/);assert.ok(!result.runReport.includes('PRIVATE DIRECTIVES'));
 editor=create(root,root,timeline,good);assert.match((await editor.status()).runReport,/ENOENT/);
 await editor.start(0);await editor.finished();result=await editor.status();assert.equal(result.state,'ready');assert.equal(result.committed,true);assert.equal(result.commitUncertain,false);assert.equal(applied,1);assert.notEqual(path.join(result.analysisDir,'run-log.json'),first);assert.equal(JSON.parse(await fs.readFile(first)).state,'failed');
 const complete=result;
 // Simulate process loss using its persisted last status, not a running child.
 await fs.writeFile(path.join(root,'auto-edit.json'),JSON.stringify({...complete,state:'running',phase:'analysis',step:'Väntar på GPT:s bildanalys',committed:false,commitUncertain:false}));
 editor=create(root,root,timeline,good);result=await editor.status();assert.equal(result.state,'failed');assert.equal(result.error.code,'PROCESS_INTERRUPTED');assert.equal(JSON.parse(await fs.readFile(path.join(root,'auto-edit.json'))).state,'failed');assert.equal(applied,1);
 await fs.writeFile(path.join(root,'auto-edit.json'),JSON.stringify({...complete,state:'running',committed:false,phase:'applying',commitUncertain:true}));
 editor=create(root,root,timeline,good);assert.match((await editor.status()).runReport,/okänt – kontrollera tidslinjen/);
 editor=create(root,root,timeline,{...good,model:async()=>{throw Object.assign(Error('GPT svarade inte inom 180 sekunder.'),{code:'MODEL_TIMEOUT'});}});await editor.start(1);await editor.finished();result=await editor.status();assert.equal(result.attempt,1);assert.equal(result.step,'Väntar på GPT:s bildanalys');assert.equal(result.error.code,'MODEL_TIMEOUT');assert.equal(applied,1);
 editor=create(root,root,timeline,{...good,model:async()=>({...await good.model(),from:99,to:100})});await editor.start(1);await editor.finished();result=await editor.status();assert.equal(result.attempt,3);assert.equal(result.state,'failed');assert.match(result.runReport,/efter tre försök/);
 editor=create(root,root,timeline,{...good,model:async()=>{editor.cancel();return good.model();}});await editor.start(1);await editor.finished();assert.equal((await editor.status()).state,'cancelled');assert.equal(applied,1);
 assert.equal(await fs.readFile(raw,'utf8'),'ORIGINAL');
 console.log('PASS persistent AI reports: failed frame/clip/file/step, error code, restart recovery, previous-run preservation, success commit, uncertain interrupted commit, timeout, 3 retries, cancellation and original preservation. Model/extraction mocked.');
}finally{await fs.rm(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
