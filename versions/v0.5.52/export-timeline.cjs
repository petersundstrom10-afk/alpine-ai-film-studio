const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
function estimateSeconds(elapsed,finished,total){
 if(elapsed<5||finished<=0||finished>=total)return undefined;
 const remaining=elapsed*(total-finished)/finished;
 return Number.isFinite(remaining)?Math.max(1,Math.round(remaining)):undefined;
}

async function assemblyProgress(file,totalSeconds){
 if(!Number.isFinite(totalSeconds)||totalSeconds<=0)return {};
 const handle=await fs.open(file,'r');
 try{
  const {size,mtimeMs}=await handle.stat();
  const buffer=Buffer.alloc(Math.min(size,8192));
  const {bytesRead}=await handle.read(buffer,0,buffer.length,size-buffer.length);
  const log=buffer.toString('utf8',0,bytesRead);
  const blocks=log.split(/^progress=(end|continue)\r?\n/m);
  const block=blocks.at(-3);
  const stamp=Number(block?.match(/^out_time_us=(\d+)$/m)?.[1])/1_000_000;
  if(!(stamp>=0))return {};
  const seconds=Math.min(stamp,totalSeconds);
  const current=Date.now()-mtimeMs<15000;
  const left=totalSeconds-seconds;
  const finalizing=blocks.at(-2)==='end'||left<=.5||(!current&&seconds>0&&left<=Math.min(5,totalSeconds*.01));
  const speed=Number(block.match(/^speed=\s*([\d.]+)x$/m)?.[1]);
  const remainingSeconds=!finalizing&&current&&seconds>=5&&speed>0?Math.ceil(left/speed):undefined;
  return {assembly:{seconds,totalSeconds,finalizing},remainingSeconds};
 }finally{await handle.close();}
}

async function chooseExportFolder(){
 const execute=require('node:util').promisify(execFile);
 const script='var a=Application.currentApplication();a.includeStandardAdditions=true;try{a.activate();JSON.stringify(a.chooseFolder({withPrompt:"Välj var den exporterade filmen ska sparas"}).toString());}catch(e){if(e.errorNumber===-128){JSON.stringify(null);}else{throw e;}}';
 const result=await execute('/usr/bin/osascript',['-l','JavaScript','-e',script],{timeout:180000,killSignal:'SIGKILL',maxBuffer:65536});
 return JSON.parse(result.stdout.trim());
}

module.exports=function(root,timeline,codeRoot=root,{chooseFolder=chooseExportFolder,copyFile=fs.copyFile,busy=()=>{},storage=null}={}){
 const tmp=path.join(root,'tmp'),current=path.join(tmp,'alperna-app-run'),record=path.join(tmp,'timeline-export.json');
 const defaultFolder=storage?.exports??(root===codeRoot?path.dirname(root):path.join(root,'Export'));
 let preparing=null,picking=false,selected=null,delivery=null;
 async function folderInfo(folder){
  if(typeof folder!=='string'||!path.isAbsolute(folder))throw Error('Välj en giltig exportmapp.');
  const resolved=await fs.realpath(folder),info=await fs.stat(resolved);
  if(!info.isDirectory())throw Error('Exportplatsen är inte en mapp.');
  await fs.access(resolved,require('node:fs').constants.W_OK);
  return {folder:resolved,device:info.dev,inode:info.ino};
 }
 async function defaultLocation(){
  if(!storage)return {defaultFolder};
  try{
   await Promise.all([storage.requireFolder(defaultFolder),storage.requireFolder(storage.renders)]);
   return {defaultFolder};
  }catch{
   return {defaultFolder:null,folderMessage:'Standardmappen är inte tillgänglig. Välj en exportmapp.'};
  }
 }
 async function deliver(item){
  item.delivery='copying';await save(item);
  try{
   // The renderer completes on its original disk. COPYFILE_EXCL also works across disks
   // and cannot overwrite a file that already exists at the chosen destination.
   if((await folderInfo(path.dirname(item.output))).folder!==item.destination)throw Error('Exportmappen har ändrats.');
   await copyFile(item.renderOutput,item.output,require('node:fs').constants.COPYFILE_EXCL);
   const [source,target]=await Promise.all([fs.stat(item.renderOutput),fs.stat(item.output)]);
   if(source.size!==target.size)throw Error('Den sparade filmens storlek stämmer inte.');
   item.delivery='ready';await save(item);
  }catch(error){item.delivery='failed';item.error='Filmen renderades men kunde inte sparas på vald plats: '+error.message+'. Renderad kopia finns i '+item.renderOutput;await save(item);}
 }
 async function save(item){const pending=record+'.'+randomUUID();await fs.writeFile(pending,JSON.stringify(item),{flag:'wx'});await fs.rename(pending,record);}
 let trackedId=null,lengths=[],introSeconds=0;
 async function exportProgress(item,state,completed){
  if(state!=='encoding'&&state!=='assembling')return {};
  if(trackedId!==item.id||!lengths.length){
   const plan=JSON.parse(await fs.readFile(path.join(item.run,'filmplan.json'),'utf8'));
   lengths=plan.plan.map(clip=>clip.end-clip.start);
   introSeconds=plan.channelIntro?13:0;
   trackedId=item.id;
  }
  const total=lengths.reduce((sum,length)=>sum+length,0);
  if(state==='encoding'){
   if(completed.size<Math.min(3,lengths.length))return {};
   const finished=[...completed].reduce((sum,number)=>sum+(lengths[Number(number)-1]||0),0);
   return {remainingSeconds:estimateSeconds((Date.now()-Date.parse(item.started))/1000,finished,total)};
  }
  return assemblyProgress(path.join(item.run,'export.progress'),total+introSeconds);
 }
 async function status(){
  let item;try{item=JSON.parse(await fs.readFile(record,'utf8'));}catch(e){if(e.code==='ENOENT')return {state:'idle'};throw e;}
  if(item.renderOutput){
   if(item.delivery==='failed')return {...item,state:'failed'};
   if(item.delivery==='copying')return {...item,state:delivery?'copying':'failed',error:delivery?undefined:'Sparandet avbröts när programmet stängdes. Renderad kopia finns i '+item.renderOutput};
   if(item.delivery!=='ready'){
    const staged=await fs.stat(item.renderOutput).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(staged?.size){
     if(!delivery){busy(1);delivery=deliver(item).catch(()=>{}).finally(()=>{delivery=null;busy(-1);});}
     return {...item,state:'copying',done:item.total};
    }
   }
  }
  const ready=(!item.renderOutput||item.delivery==='ready')&&await fs.stat(item.output).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(ready?.size){
   if(item.selectedWorkspace&&/^[a-f0-9-]{36}$/.test(item.id)&&item.run===path.join(path.dirname(item.output),'.alpine-export-'+item.id))
    await fs.rm(item.run,{recursive:true,force:true}).catch(()=>{});
   return {...item,state:'ready',done:item.total};
  }
  const log=await fs.readFile(path.join(item.run,'render.log'),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;});
  const completed=new Set([...log.matchAll(/^(?:Klar|Redan klar|Återbruk) (\d+)\/\d+$/gm)].map(x=>x[1]));
  let alive=false;if(item.pid)try{process.kill(item.pid,0);alive=true;}catch(e){if(e.code!=='ESRCH')alive=true;}
  const state=item.error||log.includes('Traceback')||!alive?'failed':log.includes('Sätter ihop slutfilmen')?'assembling':'encoding';
  const processError=log.match(/^Exportprocessen (?:avslutades|avbröts).+$/m)?.[0];
  const error=item.error||processError||(state==='failed'&&!log.trim()?'Exporten stannade innan första klippet. Du kan försöka igen.':undefined);
  let diagnostic;
  if(state==='failed'){
   const verification=log.match(/Kontrollen av renderat klipp (\d+)\/\d+ misslyckades/);
   const segment=log.match(/ffprobe[^\n]*del-(\d+)(?:\.retry)?\.partial\.mp4/);
   if(verification||segment){
    const number=verification?Number(verification[1]):Number(segment[1])+1;
    diagnostic='Den renderade mellanfilen för klipp '+number+' gick inte att verifiera. Försök exportera igen. Om samma klipp stannar igen, kontrollera källfilen och filmdisken.';
   }else if(/no space left on device|enospc/i.test(log))diagnostic='Disken fick slut på plats. Frigör utrymme före nästa export.';
   else if(!log.trim()&&storage&&!item.selectedWorkspace){
    try{await storage.requireFolder(storage.renders);}catch{diagnostic='Exportens arbetsmapp är inte tillgänglig. Anslut filmdisken och kontrollera exportstatusen igen.';}
   }
  }
  const progress=await exportProgress(item,state,completed).catch(()=>({}));
  return {...item,state,done:completed.size,error,diagnostic,...progress};
 }
 async function readState(){let state;await timeline.handle({method:'GET'},(code,data)=>{if(code!==200)throw Error('Tidslinjen kunde inte läsas.');state=data;},'/tidslinje/data');return state;}
 async function checkAiExport(state){
  let run;
  try{run=JSON.parse(await fs.readFile(path.join(root,'auto-edit.json'),'utf8'));}
  catch(e){if(e.code==='ENOENT')return;throw e;}
  const target=run.targetSeconds??run.minutes*60;
  if(run.scope!=='all'||!Number.isFinite(target)||target<=0||!Number.isFinite(state.duration)||state.duration<=target+.04)return;
  const running=run.state==='running';
  const failed=run.state==='failed'&&!run.committed&&run.revision===state.revision;
  if(!running&&!failed)return;
  const actual=(state.duration/60).toLocaleString('sv-SE',{maximumFractionDigits:1});
  const goal=(target/60).toLocaleString('sv-SE',{maximumFractionDigits:1});
  const cause=running?'AI-klippningen pågår. Vänta tills den har sparats.':'AI-klippningen misslyckades före sparning. Öppna den återställda klippningen eller slutför klippningen före export.';
  throw Object.assign(Error('Tidslinjen är '+actual+' min och målet är '+goal+' min. '+cause),{status:409});
 }
 async function start(revision,destinationToken,profile){
   if(preparing)throw Object.assign(Error('Förbereder redan en export. Följ statusen i tidslinjen.'),{status:409});
   preparing={state:'preparing',revision,phase:'location'};
   busy(1);
  try{
   const prior=await status();if(['encoding','assembling','copying'].includes(prior.state)||delivery)throw Object.assign(Error('En filmexport pågår redan.'),{status:409});
   let destination=null;
   if(destinationToken!==undefined){
    if(!selected||destinationToken!==selected.token)throw Object.assign(Error('Välj exportmapp igen.'),{status:400});
    const location=await folderInfo(selected.folder);
    if(location.folder!==selected.folder||location.device!==selected.device||location.inode!==selected.inode)
     throw Object.assign(Error('Exportmappen har ändrats. Välj mapp igen.'),{status:400});
    destination=location.folder;
   }
   let outputFolder=destination||defaultFolder,runParent=tmp;
   const selectedWorkspace=Boolean(storage&&destination);
   if(selectedWorkspace)runParent=destination;
   else if(storage){
    try{
     outputFolder=await storage.requireFolder(outputFolder);
     runParent=await storage.requireFolder(storage.renders);
    }catch{throw Object.assign(Error('Standardmappen är inte tillgänglig. Välj en exportmapp.'),{status:409});}
   }
   preparing.phase='timeline';
   const before=await readState();if(before.revision!==revision)throw Object.assign(Error('Tidslinjen har ändrats. Uppdatera vyn innan du exporterar.'),{status:409});
   await checkAiExport(before);
   preparing.phase='gps';
   const snapshot=await timeline.snapshot();
   preparing.phase='files';
   const film=JSON.parse(snapshot?.plan??await fs.readFile(path.join(current,'filmplan.json')));
   film.plan=film.plan.map(segment=>({...segment,reuse:false}));
   if(profile==='youtube')film.exportProfile=profile;
   const plan=Buffer.from(JSON.stringify(film));
   const chapters=snapshot?.chapters??JSON.parse(await fs.readFile(path.join(current,'chapters.json'),'utf8'));
   const cues=snapshot?.cues??JSON.parse(await fs.readFile(path.join(current,'cues.json'),'utf8'));
   const after=await readState();
   if(after.revision!==revision)throw Object.assign(Error('Tidslinjen ändrades under förberedelsen. Försök igen.'),{status:409});
   await checkAiExport(after);
   const id=randomUUID(),run=path.join(runParent,(selectedWorkspace?'.alpine-export-':'tidslinje-export-')+id);
   await fs.mkdir(run);
   await fs.writeFile(path.join(run,'filmplan.json'),plan,{flag:'wx'});
   await fs.writeFile(path.join(run,'chapters.json'),JSON.stringify(chapters),{flag:'wx'});
   await fs.writeFile(path.join(run,'cues.json'),JSON.stringify(cues),{flag:'wx'});
   if(!storage&&!destination)await fs.mkdir(outputFolder,{recursive:true});
   await fs.writeFile(path.join(run,'clips.json'),JSON.stringify(snapshot?.sources??await timeline.sources()),{flag:'wx'});
   const output=path.join(outputFolder,(profile==='youtube'?'Bra Grus - YouTube - klippning ':'Bra Grus - klippning ')+revision+' - '+id.slice(0,8)+'.mp4');
   const effects={speedClips:film.plan.filter(clip=>clip.speed?.length).length,musicParts:cues.length};
   const item={id,run,output,revision,total:film.plan.length,effects,started:new Date().toISOString(),...(selectedWorkspace?{selectedWorkspace}:{}),...(destination&&!storage?{destination,renderOutput:path.join(run,'fardig-film.mp4'),delivery:'pending'}:{})};
   const log=await fs.open(path.join(run,'render.log'),'wx');
   try{
    await save(item);
    const env={...process.env,BRA_GRUS_STUDIO:codeRoot,BRA_GRUS_RUN:run,BRA_GRUS_JOB:run,BRA_GRUS_TARGET:item.renderOutput||output,BRA_GRUS_PREVIEW:'0'};
    delete env.BRA_GRUS_PREVIEW_BASE;
    const child=spawn('/usr/bin/caffeinate',['-i','/usr/bin/python3','-B',path.join(codeRoot,'alperna-engine','render-from-app.py')],{cwd:path.join(codeRoot,'alperna-engine'),detached:true,env,stdio:['ignore',log.fd,log.fd]});
    child.once('exit',async(code,signal)=>{
     if(signal||code!==0){
      const reason=signal?'avbröts ('+signal+').':'avslutades med felkod '+code+'.';
      await fs.appendFile(path.join(run,'render.log'),'\nExportprocessen '+reason+'\n').catch(()=>{});
     }
     await status().catch(()=>{});
    });
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
    item.pid=child.pid;await save(item);child.unref();
    return {...item,state:'encoding',done:0};
   }catch(error){item.error=error.message;await save(item);throw error;}finally{await log.close();}
  }finally{preparing=null;busy(-1);}
 }
 return async function(req,send){
  if(req.method==='GET'){
   if(preparing)return send(200,{...preparing});
   const result={...await status(),...await defaultLocation()};
   return send(200,preparing?{...preparing}:result);
  }
  if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
  if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
  req.setEncoding('utf8');let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)return send(413,{error:'För stor begäran.'});}
  let input;try{input=JSON.parse(body);}catch{return send(400,{error:'Ogiltig exportbegäran.'});}
  if(input?.action==='chooseFolder'){
   if(picking)return send(409,{error:'Mappväljaren är redan öppen.'});
   picking=true;
   try{const folder=await chooseFolder();if(folder===null)return send(200,{cancelled:true});selected={...await folderInfo(folder),token:randomUUID()};return send(200,{folder:selected.folder,token:selected.token});}
   catch(e){return send(e.status||500,{error:'Kunde inte välja exportmapp: '+e.message});}finally{picking=false;}
  }
  if(!Number.isInteger(input?.revision)||input.revision<0)return send(400,{error:'Ogiltig tidslinjeversion.'});
  if(input.profile!==undefined&&input.profile!=='youtube')return send(400,{error:'Ogiltig exportprofil.'});
  try{return send(202,await start(input.revision,input.destinationToken,input.profile));}catch(e){return send(e.status||500,{error:e.message});}
 };
};
