'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),https=require('node:https');
const {createHash,verify,randomUUID}=require('node:crypto');
const ALLOWED=new Set(['studio-server.cjs','timeline.cjs','dialog.cjs','index.html','timeline.html','preview-film.cjs','export-timeline.cjs','updates.cjs','alperna-engine/render-from-app.py']);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
async function optional(file){try{return await fs.readFile(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function atomic(file,data){const temp=file+'.'+randomUUID();const fd=await fs.open(temp,'wx',0o600);try{await fd.writeFile(data);await fd.sync();}finally{await fd.close();}await fs.rename(temp,file);}

module.exports=function updates(root,{isBusy=async()=>false,download}={}){
 const base=path.join(root,'tmp','studio-updates'),configFile=path.join(root,'update-config.json');
 const stateFile=path.join(base,'state.json'),journalFile=path.join(base,'journal.json');
 let working=false,restartRequired=false;
 async function config(){const bytes=await optional(configFile);if(!bytes)return null;const c=JSON.parse(bytes);c.feedUrl=c.protectedFeedUrl??c.feedUrl;if(!c.feedUrl||!c.publicKey)return null;url(c.feedUrl,c);if(!Number.isInteger(c.release)||c.release<0)throw fail('Ogiltig installerad version.');return c;}
 function url(raw,c){const u=new URL(raw);const hosts=new Set(['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com',...(c.allowedHosts||[])]);if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.has(u.hostname))throw fail('Uppdateringsadressen är inte godkänd.');return u;}
 async function get(raw,c,limit,redirects=0){
  const u=url(raw,c);if(download){const data=Buffer.from(await download(u.href));if(data.length>limit)throw fail('Uppdateringsfilen är för stor.');return data;}
  return new Promise((resolve,reject)=>{
   const req=https.get(u,{headers:{'User-Agent':'Alpine-Film-Studio-Updater','Accept':'application/octet-stream'}},res=>{
    if([301,302,303,307,308].includes(res.statusCode)){res.resume();if(redirects>=4||!res.headers.location)return reject(fail('För många omdirigeringar.'));get(new URL(res.headers.location,u).href,c,limit,redirects+1).then(resolve,reject);return;}
    if(res.statusCode!==200){res.resume();return reject(fail('Uppdateringsservern svarade med '+res.statusCode+'.'));}
    let length=0;const chunks=[];res.on('data',chunk=>{length+=chunk.length;if(length>limit){req.destroy(fail('Uppdateringsfilen är för stor.'));return;}chunks.push(chunk);});res.on('end',()=>resolve(Buffer.concat(chunks)));res.on('error',reject);res.on('aborted',()=>reject(fail('Hämtningen avbröts.')));
   });req.setTimeout(30000,()=>req.destroy(fail('Uppdateringsservern svarar inte. Försök igen senare.')));req.on('error',reject);
  });
 }
 function manifest(envelope,c){
  if(typeof envelope?.payload!=='string'||typeof envelope.signature!=='string')throw fail('Uppdateringen saknar signatur.');
  const payload=Buffer.from(envelope.payload,'base64');if(payload.length>256000)throw fail('Versionsinformationen är för stor.');
  if(!verify(null,payload,c.publicKey,Buffer.from(envelope.signature,'base64')))throw fail('Uppdateringens signatur stämmer inte. Inget har ändrats.');
  const m=JSON.parse(payload);if(m.schema!==1||!Number.isInteger(m.release)||m.release<1||typeof m.version!=='string'||m.version.length>64||!Array.isArray(m.files)||!m.files.length||m.files.length>ALLOWED.size)throw fail('Ogiltigt uppdateringspaket.');
  const names=new Set();let total=0;
  for(const file of m.files){if(!ALLOWED.has(file.path)||names.has(file.path)||!Number.isInteger(file.size)||file.size<1||file.size>10*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256))throw fail('Uppdateringen innehåller en otillåten fil.');url(file.url,c);names.add(file.path);total+=file.size;}
  if(total>25*1024*1024)throw fail('Uppdateringen är för stor.');return m;
 }
 async function state(){const raw=await optional(stateFile);return raw?JSON.parse(raw):{};}
 async function save(s){await atomic(stateFile,JSON.stringify(s));}
 async function safe(file){let here=root;for(const part of file.split('/')){here=path.join(here,part);try{const info=await fs.lstat(here);if(info.isSymbolicLink())throw fail('En programfil är en länk. Uppdateringen avbryts.');}catch(e){if(e.code!=='ENOENT')throw e;}}return here;}
 async function hash(file){const bytes=await optional(await safe(file));return bytes?sha(bytes):null;}
 function installedHashes(c,s){
  return s.programHashes??{
   ...(s.release===undefined||s.release===c.release?c.programHashes:{}),
   ...Object.fromEntries((s.backup?.files??[]).map(file=>[file.path,file.newHash]))
  };
 }
 async function checkLocalFiles(c,s,m){
  const baseline=installedHashes(c,s);
  const incoming=new Map(m.files.map(file=>[file.path,file.sha256]));
  const originals={};
  for(const file of ALLOWED){
   if(!incoming.has(file)&&!Object.hasOwn(baseline,file))continue;
   const current=await hash(file),known=Object.hasOwn(baseline,file);
   const changed=known?current!==baseline[file]:current!==null;
   if(changed&&current!==incoming.get(file)){
    throw fail('OTA '+m.version+' är spärrad. Den matchar inte den lokala programfilen '+file+'. Vänta på en OTA som innehåller den lokala ändringen.',409);
   }
   if(incoming.has(file))originals[file]=current;
  }
  return originals;
 }
 function matches(bytes,file){if(!bytes||bytes.length!==file.size||sha(bytes)!==file.sha256)throw fail('Kontrollsumman stämmer inte för '+file.path+'.');}
 function syntax(bytes,file){const vm=require('node:vm');if(file.path.endsWith('.cjs'))new vm.Script(bytes.toString(),{filename:file.path});if(file.path.endsWith('.html'))for(const match of bytes.toString().matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(match[1],{filename:file.path});}
 async function recover(){
  const bytes=await optional(journalFile);if(!bytes)return;
  const j=JSON.parse(bytes);
  if(j.phase==='committed'){await fs.rm(journalFile);return;}
  for(const item of j.files){if(!ALLOWED.has(item.path))throw fail('Ogiltig återställningsjournal.');const target=await safe(item.path);if(item.oldHash===null){await fs.rm(target,{force:true});}else{const old=await fs.readFile(path.join(base,'backups',j.id,item.path));if(sha(old)!==item.oldHash)throw fail('Säkerhetskopian är skadad. Automatisk återställning avbröts.');await atomic(target,old);}}
  await save(j.oldState);await fs.rm(journalFile);restartRequired=true;
 }
 async function exclusive(fn){if(working)throw fail('En uppdatering behandlas redan.',409);working=true;try{await fs.mkdir(base,{recursive:true});await recover();return await fn();}finally{working=false;}}
 async function status(){const c=await config(),s=await state();return {configured:Boolean(c),version:s.version||c?.version||'Förberedd OTA-version',release:s.release??c?.release??0,available:s.available?{version:s.available.version,release:s.available.release,notes:s.available.notes||''}:null,updateBlocked:s.updateBlocked??null,staged:Boolean(s.stage),canRollback:Boolean(s.backup),restartRequired,working};}
 async function check(){return exclusive(async()=>{
  const c=await config();if(!c)throw fail('Uppdateringskanalen är inte ansluten ännu.');
  const envelope=JSON.parse((await get(c.feedUrl,c,512000)).toString()),m=manifest(envelope,c),s=await state();
  delete s.updateBlocked;
  if(m.release>(s.release??c.release)){
   try{
    await checkLocalFiles(c,s,m);
    s.available={version:m.version,release:m.release,notes:String(m.notes||'').slice(0,4000)};
    if(s.stage?.envelope?.payload!==envelope.payload)delete s.stage;
    s.envelope=envelope;
   }catch(error){
    if(error.status!==409)throw error;
    s.updateBlocked=error.message;
   }
  }
  if(s.updateBlocked||m.release<=(s.release??c.release)){
   delete s.available;delete s.envelope;delete s.stage;
  }
  await save(s);return status();
 });}
 async function stage(){return exclusive(async()=>{const c=await config(),s=await state();if(!c||!s.envelope)throw fail(s.updateBlocked??'Sök efter uppdateringar först.');const m=manifest(s.envelope,c);if(m.release<=(s.release??c.release))throw fail('Den här versionen är redan installerad.');const originals=await checkLocalFiles(c,s,m);const id=randomUUID(),dir=path.join(base,'staging',id);await fs.mkdir(dir,{recursive:true});
  try{for(const file of m.files){const bytes=await get(file.url,c,file.size);matches(bytes,file);syntax(bytes,file);const target=path.join(dir,file.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes,{flag:'wx',mode:0o600});}s.stage={id,envelope:s.envelope,originals};await save(s);}catch(e){await fs.rm(dir,{recursive:true,force:true});throw e;}return status();});}
 async function install(){return exclusive(async()=>{
  if(await isBusy())throw fail('Vänta tills rendering och redigering är klara innan du uppdaterar.',409);
  const c=await config(),s=await state();if(!c||!s.stage)throw fail(s.updateBlocked??'Hämta uppdateringen först.');const m=manifest(s.stage.envelope,c);if(m.release<=(s.release??c.release))throw fail('Den här versionen är redan installerad.');
  await checkLocalFiles(c,s,m);
  const id=randomUUID(),backup=path.join(base,'backups',id),contents=new Map(),files=[];
  for(const file of m.files){const bytes=await fs.readFile(path.join(base,'staging',s.stage.id,file.path));matches(bytes,file);contents.set(file.path,bytes);const oldHash=await hash(file.path);if(oldHash!==s.stage.originals[file.path])throw fail('Programfilerna har ändrats efter hämtningen. Hämta uppdateringen igen.');files.push({path:file.path,oldHash,newHash:file.sha256});}
  for(const file of files){await safe(file.path);if(file.oldHash!==null){const destination=path.join(backup,file.path);await fs.mkdir(path.dirname(destination),{recursive:true});await fs.copyFile(path.join(root,file.path),destination);if(sha(await fs.readFile(destination))!==file.oldHash)throw fail('Säkerhetskopieringen kunde inte verifieras.');}}
  const journal={id,files,oldState:s,phase:'installing'};await atomic(journalFile,JSON.stringify(journal));
  try{for(const file of files){const target=await safe(file.path);await fs.mkdir(path.dirname(target),{recursive:true});await atomic(target,contents.get(file.path));}const previous={version:s.version||c.version,release:s.release??c.release,programHashes:installedHashes(c,s)};const programHashes={...previous.programHashes,...Object.fromEntries(files.map(file=>[file.path,file.newHash]))};await save({version:m.version,release:m.release,programHashes,backup:{id,files,previous}});journal.phase='committed';await atomic(journalFile,JSON.stringify(journal));await fs.rm(journalFile);restartRequired=true;}
  catch(e){await recover();throw fail('Uppdateringen avbröts och den gamla versionen återställdes. '+e.message,500);}return status();
 });}
 async function rollback(){return exclusive(async()=>{
  if(await isBusy())throw fail('Vänta tills rendering och redigering är klara.',409);const s=await state();if(!s.backup)throw fail('Det finns ingen tidigare version att återställa.');
  const old=s.backup,contents=new Map(),files=[],id=randomUUID();
  for(const item of old.files){if(!ALLOWED.has(item.path))throw fail('Ogiltig säkerhetskopia.');if(await hash(item.path)!==item.newHash)throw fail('Programfilerna har ändrats. Automatisk återställning avbröts.');if(item.oldHash!==null){const bytes=await fs.readFile(path.join(base,'backups',old.id,item.path));if(sha(bytes)!==item.oldHash)throw fail('Säkerhetskopian är skadad.');contents.set(item.path,bytes);}files.push({path:item.path,oldHash:item.newHash});const destination=path.join(base,'backups',id,item.path);await fs.mkdir(path.dirname(destination),{recursive:true});await fs.copyFile(path.join(root,item.path),destination);}
  const journal={id,files,oldState:s,phase:'restoring'};await atomic(journalFile,JSON.stringify(journal));try{for(const item of old.files){const target=await safe(item.path);if(item.oldHash===null)await fs.rm(target,{force:true});else await atomic(target,contents.get(item.path));}await save({...old.previous});journal.phase='committed';await atomic(journalFile,JSON.stringify(journal));await fs.rm(journalFile);restartRequired=true;}catch(e){await recover();throw e;}return status();
 });}
 async function handle(req,send,route){try{
  if(req.method==='GET'&&route==='/uppdateringar/status')return send(200,await status());
  if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
  if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
  const action={'/uppdateringar/sok':check,'/uppdateringar/hamta':stage,'/uppdateringar/installera':install,'/uppdateringar/aterstall':rollback}[route];if(!action)return send(404,{error:'Sidan hittades inte.'});return send(200,await action());
 }catch(e){return send(e.status||500,{error:e.message});}}
 return {handle,status,recover,rollback,blocked:()=>working||restartRequired};
};
