const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
async function chooseExportFolder(){
 const execute=require('node:util').promisify(execFile);
 const script='var a=Application.currentApplication();a.includeStandardAdditions=true;try{a.activate();JSON.stringify(a.chooseFolder({withPrompt:"Välj var den exporterade filmen ska sparas"}).toString());}catch(e){if(e.errorNumber===-128){JSON.stringify(null);}else{throw e;}}';
 const result=await execute('/usr/bin/osascript',['-l','JavaScript','-e',script],{timeout:180000,killSignal:'SIGKILL',maxBuffer:65536});
 return JSON.parse(result.stdout.trim());
}

module.exports=function(root,timeline,codeRoot=root,{chooseFolder=chooseExportFolder,copyFile=fs.copyFile,busy=()=>{}}={}){
 const tmp=path.join(root,'tmp'),current=path.join(tmp,'alperna-app-run'),record=path.join(tmp,'timeline-export.json');
 let starting=false,picking=false,selected=null,delivery=null;
 async function folderInfo(folder){
  if(typeof folder!=='string'||!path.isAbsolute(folder))throw Error('Välj en giltig exportmapp.');
  const resolved=await fs.realpath(folder);if(!(await fs.stat(resolved)).isDirectory())throw Error('Exportplatsen är inte en mapp.');
  await fs.access(resolved,require('node:fs').constants.W_OK);return resolved;
 }
 async function deliver(item){
  item.delivery='copying';await save(item);
  try{
   // The renderer completes on its original disk. COPYFILE_EXCL also works across disks
   // and cannot overwrite a file that already exists at the chosen destination.
   if(await folderInfo(path.dirname(item.output))!==item.destination)throw Error('Exportmappen har ändrats.');
   await copyFile(item.renderOutput,item.output,require('node:fs').constants.COPYFILE_EXCL);
   const [source,target]=await Promise.all([fs.stat(item.renderOutput),fs.stat(item.output)]);
   if(source.size!==target.size)throw Error('Den sparade filmens storlek stämmer inte.');
   item.delivery='ready';await save(item);
  }catch(error){item.delivery='failed';item.error='Filmen renderades men kunde inte sparas på vald plats: '+error.message+'. Renderad kopia finns i '+item.renderOutput;await save(item);}
 }
 async function save(item){const pending=record+'.'+randomUUID();await fs.writeFile(pending,JSON.stringify(item),{flag:'wx'});await fs.rename(pending,record);}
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
  if(ready?.size)return {...item,state:'ready',done:item.total};
  const log=await fs.readFile(path.join(item.run,'render.log'),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;});
  const done=new Set([...log.matchAll(/^(?:Klar|Redan klar|Återbruk) (\d+)\/\d+$/gm)].map(x=>x[1])).size;
  let alive=false;if(item.pid)try{process.kill(item.pid,0);alive=true;}catch(e){if(e.code!=='ESRCH')alive=true;}
  const state=item.error||log.includes('Traceback')||!alive?'failed':log.includes('Sätter ihop slutfilmen')?'assembling':'encoding';
  return {...item,state,done};
 }
 async function readState(){let state;await timeline.handle({method:'GET'},(code,data)=>{if(code!==200)throw Error('Tidslinjen kunde inte läsas.');state=data;},'/tidslinje/data');return state;}
 async function start(revision,destinationToken){
  if(starting)throw Object.assign(Error('En export håller redan på att starta.'),{status:409});
  starting=true;
  try{
   const prior=await status();if(['encoding','assembling','copying'].includes(prior.state)||delivery)throw Object.assign(Error('En filmexport pågår redan.'),{status:409});
   let destination=null;
   if(destinationToken!==undefined){
    if(!selected||destinationToken!==selected.token)throw Object.assign(Error('Välj exportmapp igen.'),{status:400});
    destination=await folderInfo(selected.folder);
    if(destination!==selected.folder)throw Error('Exportmappen har ändrats. Välj den igen.');
   }
   const before=await readState();if(before.revision!==revision)throw Object.assign(Error('Tidslinjen har ändrats. Uppdatera vyn innan du exporterar.'),{status:409});
   const snapshot=await timeline.snapshot();
   const film=JSON.parse(snapshot?.plan??await fs.readFile(path.join(current,'filmplan.json')));
   film.plan=film.plan.map(segment=>({...segment,reuse:false}));
   const plan=Buffer.from(JSON.stringify(film));
   const chapters=snapshot?.chapters??JSON.parse(await fs.readFile(path.join(current,'chapters.json'),'utf8'));
   const cues=snapshot?.cues??JSON.parse(await fs.readFile(path.join(current,'cues.json'),'utf8'));
   if((await readState()).revision!==revision)throw Object.assign(Error('Tidslinjen ändrades under förberedelsen. Försök igen.'),{status:409});
   const id=randomUUID(),run=path.join(tmp,'tidslinje-export-'+id);
   await fs.mkdir(run);
   await fs.writeFile(path.join(run,'filmplan.json'),plan,{flag:'wx'});
   await fs.writeFile(path.join(run,'chapters.json'),JSON.stringify(chapters),{flag:'wx'});
   await fs.writeFile(path.join(run,'cues.json'),JSON.stringify(cues),{flag:'wx'});
   const outputFolder=destination||(root===codeRoot?path.dirname(root):path.join(root,'Export'));
   if(!destination)await fs.mkdir(outputFolder,{recursive:true});
   await fs.writeFile(path.join(run,'clips.json'),JSON.stringify(snapshot?.sources??await timeline.sources()),{flag:'wx'});
   const output=path.join(outputFolder,'Bra Grus - klippning '+revision+' - '+id.slice(0,8)+'.mp4');
   const item={id,run,output,revision,total:JSON.parse(plan).plan.length,started:new Date().toISOString(),...(destination?{destination,renderOutput:path.join(run,'fardig-film.mp4'),delivery:'pending'}:{})};
   const log=await fs.open(path.join(run,'render.log'),'wx');
   try{
    await save(item);
    const env={...process.env,BRA_GRUS_STUDIO:codeRoot,BRA_GRUS_RUN:run,BRA_GRUS_JOB:run,BRA_GRUS_TARGET:item.renderOutput||output,BRA_GRUS_PREVIEW:'0'};
    delete env.BRA_GRUS_PREVIEW_BASE;
    const child=spawn('/usr/bin/caffeinate',['-i','/usr/bin/python3','-B',path.join(codeRoot,'alperna-engine','render-from-app.py')],{cwd:path.join(codeRoot,'alperna-engine'),detached:true,env,stdio:['ignore',log.fd,log.fd]});
    child.once('exit',()=>{status().catch(()=>{});});
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
    item.pid=child.pid;await save(item);child.unref();
    return {...item,state:'encoding',done:0};
   }catch(error){item.error=error.message;await save(item);throw error;}finally{await log.close();}
  }finally{starting=false;}
 }
 return async function(req,send){
  if(req.method==='GET')return send(200,{...await status(),defaultFolder:root===codeRoot?path.dirname(root):path.join(root,'Export')});
  if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
  if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
  req.setEncoding('utf8');let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)return send(413,{error:'För stor begäran.'});}
  let input;try{input=JSON.parse(body);}catch{return send(400,{error:'Ogiltig exportbegäran.'});}
  if(input?.action==='chooseFolder'){
   if(picking)return send(409,{error:'Mappväljaren är redan öppen.'});
   picking=true;
   try{const folder=await chooseFolder();if(folder===null)return send(200,{cancelled:true});selected={folder:await folderInfo(folder),token:randomUUID()};return send(200,selected);}
   catch(e){return send(500,{error:'Kunde inte välja exportmapp: '+e.message});}finally{picking=false;}
  }
  if(!Number.isInteger(input?.revision)||input.revision<0)return send(400,{error:'Ogiltig tidslinjeversion.'});
  try{return send(202,await start(input.revision,input.destinationToken));}catch(e){return send(e.status||500,{error:e.message});}
 };
};
