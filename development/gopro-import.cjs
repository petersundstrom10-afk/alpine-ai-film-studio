'use strict';
// USB HTTP only. No camera deletion, formatting, shutter or Wi-Fi commands.
const fs=require('node:fs/promises'),nativeFS=require('node:fs'),path=require('node:path'),os=require('node:os');
const http=require('node:http'),{createHash,randomUUID}=require('node:crypto');
const digest=value=>createHash('sha256').update(value).digest('hex');
const cancelled=()=>Object.assign(Error('Importen avbröts. Projektet har inte ändrats.'),{code:'ABORT_ERR'});
function check(signal){if(signal?.aborted)throw cancelled();}
function usbAddresses(interfaces=os.networkInterfaces()){
 const result=new Set();
 for(const entries of Object.values(interfaces))for(const item of entries||[]){
  if(item.internal||!['IPv4',4].includes(item.family))continue;
  const match=/^(172\.2\d\.1\d\d)\.\d{1,3}$/.exec(item.address);
  if(match)result.add(match[1]+'.51');
 }
 return [...result].slice(0,16);
}
function catalog(data){
 if(!Array.isArray(data?.media))throw Error('Kamerans fillista kunde inte läsas.');
 const files=[],seen=new Set();let ignored=0;
 for(const folder of data.media){
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(folder.d)||!Array.isArray(folder.fs)){ignored++;continue;}
  for(const entry of folder.fs){
   if(typeof entry.n!=='string'||!/^[A-Za-z0-9_-]{1,160}\.mp4$/i.test(entry.n)){ignored++;continue;}
   const remote=folder.d+'/'+entry.n,created=Number(entry.cre);
   if(!Number.isSafeInteger(created)||created<0||created>9999999999||seen.has(remote)){ignored++;continue;}
   seen.add(remote);files.push({id:digest(remote),remote,name:entry.n,created});
   if(files.length>10000)throw Error('Kameran innehåller fler än 10 000 filmfiler. Importera ett mindre urval via Ladda in media.');
  }
 }
 files.sort((a,b)=>a.created-b.created||a.remote.localeCompare(b.remote));
 return {files,ignored};
}
function transport(address,{port=8080,timeout=15000}={}){
 function response(route,signal){
  return new Promise((resolve,reject)=>{
   check(signal);
   const req=http.get({hostname:address,port,path:route,agent:false,signal,headers:{'Accept-Encoding':'identity'}},res=>{
    // Redirects are deliberately not followed: all traffic stays on this USB address.
    if(res.statusCode!==200){res.resume();reject(Object.assign(Error('Kameran svarade med HTTP '+res.statusCode+'.'),{status:res.statusCode}));return;}
    resolve(res);
   });
   req.setTimeout(timeout,()=>req.destroy(Object.assign(Error('Kameran slutade svara. Kontrollera USB-kabeln och försök igen.'),{code:'ETIMEDOUT'})));
   req.on('error',reject);
  });
 }
 return {
  async json(route,signal){const res=await response(route,signal);let size=0;const chunks=[];for await(const chunk of res){size+=chunk.length;if(size>8*1024*1024){res.destroy();throw Error('Kamerans svar är för stort.');}chunks.push(chunk);}const text=Buffer.concat(chunks).toString('utf8');return text.trim()?JSON.parse(text):{};},
  async download(remote,file,expected,signal,progress){
   const res=await response('/videos/DCIM/'+remote.split('/').map(encodeURIComponent).join('/'),signal);
   const declared=res.headers['content-length'];
   if(declared!==undefined&&Number(declared)!==expected){res.destroy();throw Error('Filstorleken på kameran ändrades. Sök efter kameran igen.');}
   const fd=await fs.open(file,'wx',0o600).catch(e=>{res.destroy();throw e;});let bytes=0;const hash=createHash('sha256');
   try{for await(const chunk of res){check(signal);bytes+=chunk.length;if(bytes>expected)throw Error('Kamerafilen blev större än väntat.');hash.update(chunk);let offset=0;while(offset<chunk.length){const written=await fd.write(chunk,offset,chunk.length-offset);if(!written.bytesWritten)throw Error('Kunde inte skriva filmfilen.');offset+=written.bytesWritten;}progress(bytes);}if(bytes!==expected)throw Error('Överföringen blev ofullständig. Försök igen.');await fd.sync();return hash.digest('hex');}
   finally{res.destroy();await fd.close();}
  }
 };
}
async function fileHash(file,signal){const hash=createHash('sha256');for await(const chunk of nativeFS.createReadStream(file)){check(signal);hash.update(chunk);}return hash.digest('hex');}
async function safeDirectory(parent,name){
 const dir=path.join(parent,name);await fs.mkdir(dir,{recursive:false}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const stat=await fs.lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink()||await fs.realpath(dir)!==dir)throw Error('Importmappen måste vara en vanlig mapp på disken.');return dir;
}
function mediaInfo(info){
 const size=Number(info?.s),created=Number(info?.cre),duration=Number(info?.dur);
 if(!Number.isSafeInteger(size)||size<=0||size>1e12||!Number.isSafeInteger(created)||created<0||typeof info.gumi!=='string'||!info.gumi||info.gumi.length>200||!Number.isFinite(duration)||duration<=0)throw Object.assign(Error('Kameran gav inte giltiga uppgifter om filmfilen.'),{skip:true});
 return {size,created,duration,gumi:info.gumi};
}
function cameraInfo(info){
 if(!info||typeof info.model_name!=='string'||!/MISSION|HERO|MAX|GoPro/i.test(info.model_name)||typeof info.serial_number!=='string'||!/^[A-Za-z0-9_-]{4,80}$/.test(info.serial_number))throw Error('Enheten kunde inte identifieras som en GoPro.');
 return {model:info.model_name.slice(0,100),serial:info.serial_number,firmware:String(info.firmware_version||'').slice(0,100)};
}
module.exports=function createGoPro(root,{probe,validateTarget,commit,busy=()=>{},addresses=usbAddresses,connect=transport,space=dir=>fs.statfs(dir)}={}){
 let cameras=new Map(),catalogs=new Map(),controller=null,task=null;
 let state={state:'idle',message:'Anslut och slå på din GoPro med en USB-C-kabel som stöder data.'};
 const destination=path.join(root,'GoPro-import');
 const snapshot=()=>({...state,destination,cameras:[...cameras].map(([id,c])=>({id,model:c.info.model,firmware:c.info.firmware})),catalogs:[...catalogs].map(([cameraId,c])=>({cameraId,...c}))});
 function launch(operation,work){
  if(controller)throw Error('En kameraåtgärd pågår redan.');
  controller=new AbortController();const signal=controller.signal;busy(1);
  state={state:operation,jobId:randomUUID(),done:0,total:0,bytes:0,totalBytes:0,skipped:[],message:operation==='discovering'?'Söker efter GoPro via USB…':'Förbereder import…'};
  task=(async()=>{try{await work(signal);}catch(e){state.state=signal.aborted?'cancelled':'error';state.message=signal.aborted?'Importen avbröts. Projektet har inte ändrats. Färdigkopierade filmer finns kvar för nästa försök.':(e.code==='ENOSPC'?'Disken är full. Frigör utrymme eller välj färre filmer och försök igen.':e.message);}finally{controller=null;busy(-1);}})();
  return snapshot();
 }
 async function ready(client,signal){
  const data=await client.json('/gopro/camera/state',signal),s=data?.status;
  if(!s||![0,1,false,true].includes(s[8])||![0,1,false,true].includes(s[10]))throw Error('Kamerans inspelningsstatus kunde inte kontrolleras.');
  if(s[8]||s[10])throw Error('Kameran spelar in eller arbetar. Avsluta inspelningen på kameran och försök igen.');
 }
 async function withCamera(c,signal,work){
  let enabled=false,timer;
  try{
   await c.client.json('/gopro/camera/control/wired_usb?p=1',signal);enabled=true;
   const version=await c.client.json('/gopro/version',signal);if(!/^2\./.test(String(version.version)))throw Error('Kamerans Open GoPro-version stöds inte av denna import.');
   const info=cameraInfo(await c.client.json('/gopro/camera/info',signal));if(c.info&&info.serial!==c.info.serial)throw Error('En annan kamera är ansluten. Sök efter kameran igen.');c.info=info;
   timer=setInterval(()=>c.client.json('/gopro/camera/keep_alive',signal).catch(()=>{}),2500);timer.unref?.();
   await ready(c.client,signal);return await work();
  }finally{clearInterval(timer);if(enabled)await c.client.json('/gopro/camera/control/wired_usb?p=0').catch(()=>{});}
 }
 function discover(){return launch('discovering',async signal=>{
  cameras=new Map();catalogs=new Map();const errors=[];
  for(const address of addresses()){
   check(signal);
   const client=connect(address),camera={client,info:null};
   try{const items=await withCamera(camera,signal,async()=>catalog(await client.json('/gopro/media/list',signal))),id=digest(camera.info.serial).slice(0,24);cameras.set(id,camera);catalogs.set(id,items);}catch(e){errors.push(e.message);}
  }
  check(signal);if(!cameras.size)throw Error(errors[0]||'Ingen GoPro hittades. Slå på kameran, anslut en USB-C-datakabel och godkänn anslutningen på kameran om den frågar. Du kan också använda Ladda in media med ett minneskort.');
  state.state='ready';state.message='Välj filmer och vilket projekt de ska läggas i.';
 });}
 async function verifyVideo(file){
  let data;try{data=await probe(file);}catch(e){if(e.code==='ENOENT'&&e.syscall?.startsWith('spawn'))throw Error('Videoverktyget ffprobe saknas.');throw Object.assign(Error('Filmfilen går inte att läsa.'),{skip:true});}
  const video=data?.streams?.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic),duration=Number(video?.duration||data?.format?.duration);
  if(!video||!video.width||!video.height||!Number.isFinite(duration)||duration<.2)throw Object.assign(Error('Filen saknar läsbar video.'),{skip:true});
 }
 async function copy(camera,item,base,signal){
  const infoPath='/gopro/media/info?path='+encodeURIComponent(item.remote);
  const info=mediaInfo(await camera.client.json(infoPath,signal));
  if(info.created!==item.created)throw Error('Kamerans innehåll ändrades. Sök efter kameran igen.');
  const identity=digest(JSON.stringify([camera.info.serial,item.remote,info]));
  const folder=await safeDirectory(base,String(info.created).padStart(14,'0')+'-'+item.name.replace(/\.mp4$/i,'')+'-'+identity.slice(0,20));
  const receiptPath=path.join(folder,'import.json');let receipt;
  try{const s=await fs.lstat(receiptPath);if(!s.isSymbolicLink()&&s.size<20000)receipt=JSON.parse(await fs.readFile(receiptPath,'utf8'));}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
  if(receipt?.identity===identity&&/^[A-Za-z0-9_.-]+\.mp4$/i.test(receipt.name)&&/^[a-f0-9]{64}$/.test(receipt.sha256)){
   const saved=path.join(folder,receipt.name),stat=await fs.lstat(saved).catch(()=>null);
   state.phase='verifying';state.message='Kontrollerar tidigare kopia: '+item.name;
   if(stat?.isFile()&&!stat.isSymbolicLink()&&stat.size===info.size&&await fileHash(saved,signal)===receipt.sha256){await verifyVideo(saved);return {file:saved,reused:true};}
  }
  const available=await space(folder);if(Number(available.bavail)*Number(available.bsize)<info.size+64*1024*1024)throw Object.assign(Error('Det finns inte tillräckligt med ledigt utrymme för '+item.name+'.'),{code:'ENOSPC'});
  const part=path.join(folder,'.part-'+randomUUID());
  let final=path.join(folder,item.name);if(await fs.lstat(final).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))final=path.join(folder,item.name.replace(/\.mp4$/i,'')+'-'+randomUUID()+'.MP4');
  try{
   state.phase='copying';state.message='Kopierar '+item.name;state.bytes=0;state.totalBytes=info.size;
   const sha256=await camera.client.download(item.remote,part,info.size,signal,n=>{state.bytes=n;});check(signal);
   state.phase='verifying';state.message='Kontrollerar kopian: '+item.name;
   const stat=await fs.lstat(part);if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==info.size||await fileHash(part,signal)!==sha256)throw Error('Kopian klarade inte storleks- och läskontrollen.');
   await verifyVideo(part);check(signal);
   if(JSON.stringify(mediaInfo(await camera.client.json(infoPath,signal)))!==JSON.stringify(info))throw Error('Kamerafilen ändrades under överföringen.');
   await fs.link(part,final);
   const pending=receiptPath+'.'+randomUUID();
   try{await fs.writeFile(pending,JSON.stringify({schema:1,identity,name:path.basename(final),sha256,size:info.size,copiedAt:new Date().toISOString()}),{flag:'wx',mode:0o600});await fs.rename(pending,receiptPath);}finally{await fs.rm(pending,{force:true});}
   return {file:final,reused:false};
  }finally{await fs.rm(part,{force:true});}
 }
 function start(input){
  const camera=cameras.get(input?.cameraId),list=catalogs.get(input?.cameraId)?.files;
  if(!camera||!Array.isArray(input.ids)||!input.ids.length||input.ids.length>10000||input.ids.some(id=>typeof id!=='string'||!list.some(f=>f.id===id)))throw Error('Sök efter kameran och välj en eller flera filmer.');
  const wanted=new Set(input.ids),items=list.filter(f=>wanted.has(f.id));
  // Capture a private copy: neither browser changes nor later requests can retarget this job.
  const target=JSON.parse(JSON.stringify(input.target));
  return launch('copying',async signal=>{
   await validateTarget(target);check(signal);
   const real=await fs.realpath(root),home=await safeDirectory(real,'GoPro-import'),base=await safeDirectory(home,input.cameraId);
   const copied=[];state.total=items.length;state.reused=0;state.target=target.mode==='new'?{mode:'new',name:target.name}:{mode:'existing',id:target.id};
   await withCamera(camera,signal,async()=>{
    for(const item of items){check(signal);await ready(camera.client,signal);try{const result=await copy(camera,item,base,signal);copied.push(result.file);if(result.reused)state.reused++;}catch(e){if(signal.aborted)throw e;if(e.skip||e.status===404){state.skipped.push({file:item.name,reason:e.message});}else throw e;}state.done++;}
   });
   check(signal);if(!copied.length)throw Error('Inga läsbara filmer kunde importeras. Projektet har inte ändrats.');
   await validateTarget(target);check(signal);state.state='importing';state.message='Lägger filmerna i projektet…';
   // Cancellation is closed at the atomic project commit boundary.
   const result=await commit(target,copied);state.result=result;state.state='done';state.message=result.added===0?'Alla valda filmer finns redan i projektet.':result.added+' filmfiler har lagts till. Du kan nu välja klippinstruktioner och starta AI-redigering.';
  });
 }
 return {snapshot,discover,start,cancel(){if(controller&&state.state!=='importing')controller.abort();return snapshot();},settled:()=>task};
};
module.exports.usbAddresses=usbAddresses;module.exports.catalog=catalog;module.exports.transport=transport;
