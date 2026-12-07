'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{Readable}=require('node:stream'),{execFile,spawn}=require('node:child_process'),{promisify}=require('node:util');
const run=promisify(execFile),hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const globalSelection=require('./global-selection.cjs');
const codex='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
async function model(prompt,images,dir){
 return new Promise((resolve,reject)=>{
  const args=['--ask-for-approval','never','exec','--ignore-user-config','--disable','shell_tool','-c','web_search="disabled"','-s','read-only','--ephemeral','--skip-git-repo-check','-C',dir,'--json'];
  for(const image of images)args.push('--image',image);args.push('-');
  const child=spawn(codex,args,{cwd:dir,stdio:['pipe','pipe','ignore']});let output='',over=false,stopCode='MODEL_TIMEOUT';
  const timer=setTimeout(()=>{over=true;child.kill('SIGKILL');},180000);
  child.stdout.setEncoding('utf8');child.stdout.on('data',s=>{output+=s;if(output.length>1000000){over=true;stopCode='MODEL_OUTPUT_LIMIT';child.kill('SIGKILL');}});child.stdin.on('error',()=>{});child.stdin.end(prompt);
  child.once('error',()=>{clearTimeout(timer);reject(Object.assign(Error('Kunde inte starta bildanalys via det befintliga ChatGPT-kontot.'),{code:'MODEL_START_FAILED'}));});
  child.once('close',(code,signal)=>{clearTimeout(timer);if(code!==0||over)return reject(Object.assign(Error(over?(stopCode==='MODEL_TIMEOUT'?'GPT svarade inte inom 180 sekunder.':'GPT:s svar överskred storleksgränsen.'):'GPT-processen avslutades med fel.'),{code:over?stopCode:'MODEL_EXIT',exitCode:code,signal}));let text;for(const line of output.split('\n'))try{const e=JSON.parse(line);if(e.type==='item.completed'&&e.item?.type==='agent_message')text=e.item.text;}catch{}
   try{resolve(JSON.parse((text||'').replace(/^\s*```(?:json)?\s*/,'').replace(/\s*```\s*$/,'')));}catch{reject(Object.assign(Error('AI svarade inte med ett giltigt analysresultat.'),{code:'MODEL_INVALID_JSON'}));}
  });
 });
}
module.exports=function createAutoEditor(root,codeRoot,timeline,hooks={}){
 const statusFile=path.join(root,'auto-edit.json'),rulesFile=path.join(root,'redigeringsregister.txt');let busy=false,cancelled=false,current=null,task=null;
 const ask=hooks.model||model;
 const extract=hooks.extract||((file,time,out)=>run(path.join(codeRoot,'verktyg','ffmpeg'),['-v','error','-nostdin','-n','-ss',String(time),'-i',file,'-frames:v','1','-vf','scale=640:640:force_original_aspect_ratio=decrease',out],{maxBuffer:1000000,killSignal:'SIGKILL'}));
 const frameTimeout=hooks.frameTimeoutMs??45000;
 let interruptRead=null;
 function cancel(){cancelled=true;interruptRead?.();}
 // Reject on our own deadline even when a blocked decoder never emits close.
 function bounded(work,code){return new Promise((resolve,reject)=>{
  let done=false,timer;
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);if(interruptRead===abort)interruptRead=null;error?reject(error):resolve(value);};
  const stop=()=>{try{work.child?.kill('SIGKILL');}catch{}};
  const abort=()=>{stop();finish(Object.assign(Error('AI-klippningen avbröts. Tidslinjen har inte ändrats.'),{code:'AI_CANCELLED'}));};
  interruptRead=abort;
  timer=setTimeout(()=>{stop();finish(Object.assign(Error('Läsningen överskred tidsgränsen '+Math.round(frameTimeout/1000)+' sekunder.'),{code}));},frameTimeout);
  Promise.resolve(work).then(value=>finish(null,value),error=>finish(error));
 });}
 function skipError(error,code){
  if(cancelled||error.code==='AI_CANCELLED'||['ENOSPC','EDQUOT','EROFS','EMFILE','ENFILE'].includes(error.code)||/No space left|Read-only file system|Disk quota exceeded/i.test(error.stderr||''))throw error;
  return Object.assign(Error(String(error.message||error).slice(0,1000)),{code:code||error.code||'FRAME_READ_FAILED',skipClip:true});
 }
 async function atomic(file,data){const tmp=file+'.'+randomUUID();try{await fs.writeFile(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});await fs.rename(tmp,file);}finally{await fs.rm(tmp,{force:true});}}
 async function update(data){
  current={...current,...data,updatedAt:Date.now()};
  // A bounded event tail in each persistent run report; no prompts or model replies.
  const event={at:current.updatedAt,state:current.state,phase:current.phase,step:current.step,clipId:current.clipId,clipNumber:current.clipNumber,sample:current.sample,attempt:current.attempt,done:current.done,total:current.total,planningDone:current.planningDone};
  current.events=[...(current.events||[]),event].slice(-160);
  if(current.analysisDir)await atomic(path.join(current.analysisDir,'run-log.json'),current);
  await atomic(statusFile,current);
 }
 function report(value){
  if(!value.startedAt)return 'Ingen sparad AI-körning i detta projekt.';
  const date=t=>Number.isFinite(t)?new Date(t).toISOString():'–';
  const rows=['AI-körningsrapport', 'Körning: '+(value.runId||'äldre körning'), 'Start: '+date(value.startedAt), 'Senast sparat: '+date(value.updatedAt), 'Slut: '+date(value.finishedAt), 'Status: '+value.state,
   'Fas: '+(value.phase||'okänd'), 'Steg: '+(value.step||value.phase||'okänt'), 'Helhetsurval: '+(value.planningDone??'–')+' / '+(value.planningTotal??'–'), 'Analyserade klipp: '+(value.done??0)+' / '+(value.total??'?'),
   'Aktuellt klipp: '+(value.clipNumber??'–')+' (id '+(value.clipId??'–')+')', 'Källfilm: '+(value.sourceName||'–'), 'Bildprov: '+(value.sample??'–')+' / '+(value.samples??'?'), 'Försök: '+(value.attempt??'–'),
   'Mål: '+value.minutes+' minuter', 'Tidslinjen sparad av körningen: '+(value.committed===true?'ja':value.commitUncertain?'okänt – kontrollera tidslinjen':'nej'),
   'Meddelande: '+(value.message||'')];
  rows.push('Överhoppade klipp: '+(value.skipped?.length||0));
  for(const item of value.skipped||[])rows.push('Överhoppat klipp '+item.clipNumber+' (id '+item.clipId+') · '+(item.sourceName||'okänd källfil')+' · bild '+(item.sample??'–')+' · '+item.code+' · '+item.message);
  if(value.error)rows.push('Fel: '+value.error.message,'Felkod: '+value.error.code,'Processkod: '+(value.error.exitCode??'–'),'Signal: '+(value.error.signal??'–'));
  rows.push('Händelser (senaste 160):',...(value.events||[]).map(e=>date(e.at)+' · '+e.state+' · '+(e.step||e.phase)+' · klipp '+(e.clipNumber??'–')+' · bild '+(e.sample??'–')+' · försök '+(e.attempt??'–')+' · klart '+(e.done??0)+'/'+(e.total??'?')));
  return rows.join('\n');
 }
 async function readState(){let result;await timeline.handle({method:'GET'},(code,data)=>{if(code!==200)throw Error(data.error);result=data;},'/tidslinje/data');return result;}
 async function apply(input){if(timeline.applyAI)return timeline.applyAI(input);const req=Object.assign(Readable.from([JSON.stringify(input)]),{method:'PUT',headers:{host:'local',origin:'http://local'}});let result;await timeline.handle(req,(code,data)=>{result={code,data};},'/tidslinje/data');if(result.code!==200)throw Error(result.data.error);return result.data;}
 function check(){if(cancelled)throw Error('AI-klippningen avbröts. Tidslinjen har inte ändrats.');}
 async function execute(initial,rules,dir,options){
  await update({step:'Läser källfiler'});const inventory=await timeline.sources();
  const policy={targetSeconds:options.minutes*60,fadeSeconds:0};
  const active=initial.clips.filter(c=>!c.omit),clips=options.scope==='sample'?active.slice(0,3):options.scope==='sample10'?active.slice(0,10):active,evidence=[],sourceStats=new Map();
  if(!hooks.extract)await fs.access(path.join(codeRoot,'verktyg','ffmpeg'),require('node:fs').constants.X_OK);
  const skipped=[];let processed=0;
  await update({phase:'analysis',total:clips.length,done:0,processed:0,skipped:[],targetSeconds:policy.targetSeconds});
  for(const [clipIndex,clip] of clips.entries()){
   check();await update({step:'Kontrollerar källfil',clipId:clip.id,clipNumber:clipIndex+1,sourceName:null,sample:null,attempt:null});const source=inventory[clip.mediaIndex]?.file;
   const images=[];let signature;
   try{
    if(typeof source!=='string'||!path.isAbsolute(source))throw skipError(Error('Källfil saknas för klippet.'),'SOURCE_MISSING');
    await update({sourceName:path.basename(source)});
    let stat;try{stat=await bounded(fs.stat(source),'SOURCE_READ_TIMEOUT');}catch(e){throw skipError(e,e.code==='ENOENT'?'SOURCE_MISSING':e.code);}
    if(!stat.isFile()||!stat.size)throw skipError(Error('Källfilen är tom eller inte en vanlig filmfil.'),'SOURCE_INVALID');
    signature={size:stat.size,mtimeMs:stat.mtimeMs};if(sourceStats.has(source)&&hash(sourceStats.get(source))!==hash(signature))throw Error('En källfilm ändrades under analysen.');
    for(const fraction of (options.samples===10?Array.from({length:10},(_,i)=>(i+.5)/10):[.15,.5,.85])){
     check();const time=clip.sourceStart+clip.from+(clip.to-clip.from)*fraction,file=path.join(dir,'frame-'+clip.id+'-'+images.length+'.jpg');await update({step:'Skapar bildprov',sample:images.length+1});
     try{await bounded(extract(source,time,file),'FRAME_TIMEOUT');}catch(e){
      // A missing decoder is a program error; never label every film unreadable.
      if(!hooks.extract&&e.code==='ENOENT'&&e.syscall?.startsWith('spawn'))throw e;
      throw skipError(e,typeof e.code==='string'?e.code:'FRAME_DECODE_FAILED');
     }
     let bytes;try{bytes=await bounded(fs.readFile(file),'FRAME_READ_TIMEOUT');}catch(e){throw skipError(e,'FRAME_OUTPUT_MISSING');}
     if(bytes.length<4||bytes[0]!==255||bytes[1]!==216)throw skipError(Error('Ett giltigt bildprov kunde inte skapas.'),'FRAME_INVALID');
     images.push({file,sourceTime:time,relativeTime:time-clip.sourceStart,sha256:createHash('sha256').update(bytes).digest('hex')});
    }
   }catch(e){
    check();if(!e.skipClip)throw e;
    skipped.push({clipId:clip.id,clipNumber:clipIndex+1,sourceName:typeof source==='string'?path.basename(source):null,sample:current.sample,code:e.code,message:e.message});processed++;
    await update({processed,skipped:[...skipped],message:'Hoppar över klipp '+(clipIndex+1)+': bildproven kunde inte läsas. Fortsätter med nästa klipp.'});
    continue;
   }
   let analysis,from,to;for(let attempt=0;attempt<3;attempt++){check();await update({step:'Väntar på GPT:s bildanalys',attempt:attempt+1});analysis=await ask((attempt?'Föregående svar hade ogiltiga tider. Använd ENDAST tider inom det angivna intervallet, inte absoluta filmtider. ':'')+'Du får '+options.samples+' verkliga stillbilder ur ett filmklipp, i den ordning som anges. Bedöm ENDAST dessa bilder. Påstå inte att du sett hela klippet, hört ljud eller observerat en kontinuerlig rörelse. Filnamn/scenmetadata är inte visuella bevis. Klippregistret styr vad som prioriteras. Svara JSON {"score":tal 0–1,"keep":boolean,"from":sekunder,"to":sekunder,"observations":"vad som syns i bildproven","reason":"motivering utifrån registret","imageIndices":'+JSON.stringify(Array.from({length:options.samples},(_,i)=>i))+'}. from/to är relativa tider inom källklippet i samma tidsbas som intervallet nedan; föreslå endast ett grovt utdrag runt de bildprov som stödjer valet, aldrig exakta händelsegränser som inte kan ses. Alla angivna bilder måste bedömas.\nRegister:\n'+rules+'\nÖnskad slutlängd för körningen: '+policy.targetSeconds+' sekunder. Aktivt material: '+clips.reduce((n,c)=>n+c.to-c.from,0)+' sekunder.\nIntervall: '+JSON.stringify({from:clip.from,to:clip.to})+'\nBildtider: '+JSON.stringify(images.map(x=>x.relativeTime)),images.map(x=>x.file),dir);
   await update({step:'Kontrollerar AI-svaret'});if(!analysis||!Number.isFinite(analysis.score)||analysis.score<0||analysis.score>1||typeof analysis.keep!=='boolean'||typeof analysis.observations!=='string'||!analysis.observations.trim()||typeof analysis.reason!=='string'||JSON.stringify(analysis.imageIndices)!==JSON.stringify(Array.from({length:options.samples},(_,i)=>i))||!Number.isFinite(analysis.from)||!Number.isFinite(analysis.to))throw Error('Ofullständig bildanalys för klipp '+clip.id);
   from=Math.round(analysis.from*25)/25;to=Math.round(analysis.to*25)/25;
   // Only tolerate one frame of numerical boundary error. Never reinterpret absolute timestamps.
   if(from>=clip.from-.040001&&from<clip.from)from=clip.from;
   if(to<=clip.to+.040001&&to>clip.to)to=clip.to;
   if(from>=clip.from&&to<=clip.to&&to-from>=.1999)break;
   if(attempt===2)throw Error('Bildanalysen gav ogiltiga klipptider för klipp '+clip.id+' efter tre försök. Tidslinjen är oförändrad.');
   await update({message:'Kontrollerar klipptider för klipp '+clip.id+' igen ('+(attempt+2)+'/3).'});
   }

   sourceStats.set(source,signature);processed++;
   evidence.push({clipId:clip.id,source,images,analysis:{...analysis,from,to}});await atomic(path.join(dir,'analysis.json'),{basis:'sampled-still-images',rulesHash:hash(rules),revision:initial.revision,policy,evidence,skipped});await update({done:evidence.length,processed});
  }
  if(!evidence.length)throw Object.assign(Error('Inga klipp kunde analyseras. Tidslinjen är oförändrad. Se listan över överhoppade klipp i AI-körningsloggen.'),{code:'NO_READABLE_CLIPS'});
  check();await update({step:'Väljer filmens innehåll',sourceName:null,clipId:null,clipNumber:null,sample:null,attempt:null});let chosen,globalPlan=null;
  if(options.scope==='all'){
   globalPlan=await globalSelection.plan(evidence,clips.filter(c=>evidence.some(e=>e.clipId===c.id)),rules,policy.targetSeconds,{ask,check,update,dir,
    save:(name,data)=>atomic(path.join(dir,name),{...data,revision:initial.revision,rulesHash:hash(rules),evidenceHash:hash(evidence)})});
   chosen=globalPlan.chosen;
  }else{
   const budget=Math.floor(policy.targetSeconds*25)/25;chosen=new Map();let remaining=budget;
   for(const item of [...evidence].filter(e=>e.analysis.keep).sort((a,b)=>b.analysis.score-a.analysis.score||a.clipId-b.clipId)){
    const length=Math.floor(Math.min(item.analysis.to-item.analysis.from,remaining)*25)/25;if(length<.2)continue;
    chosen.set(item.clipId,{from:item.analysis.from,to:Math.round((item.analysis.from+length)*25)/25});remaining=Math.round((remaining-length)*25)/25;
   }
  }
  if(!chosen.size)throw Error('Bildanalysen gav inget användbart filmurval. Tidslinjen är oförändrad.');
  const batch=clips.flatMap(c=>{const pick=chosen.get(c.id),next={id:c.id,from:pick?.from??c.from,to:pick?.to??c.to,omit:!pick};return next.from===c.from&&next.to===c.to&&next.omit===c.omit?[]:[next];});
  await update({step:'Kontrollerar projekt och original'});if(hash(await readState())!==hash(initial)||hash(await fs.readFile(rulesFile,'utf8'))!==hash(rules))throw Error('Projektet eller klippregistret har ändrats under analysen. Inga AI-ändringar har lagts till.');
  for(const [file,before] of sourceStats){const now=await bounded(fs.stat(file),'SOURCE_READ_TIMEOUT');if(now.size!==before.size||now.mtimeMs!==before.mtimeMs)throw Error('En källfilm har ändrats under analysen.');}
  check();await update({phase:'applying',step:'Sparar tidslinjen',commitUncertain:true});

  const next=await apply({revision:initial.revision,aiEvidence:evidence.map(e=>({id:e.clipId,reason:(e.analysis.reason.slice(0,2000)+(globalPlan?"\nHelhetsurval: "+globalPlan.reasons.get(e.clipId):"" )).slice(0,4000),observations:e.analysis.observations.slice(0,4000)})),targetSeconds:policy.targetSeconds,batch:batch.length?batch:[{id:clips[0].id,from:clips[0].from,to:clips[0].to,omit:false}]});
  await update({state:'ready',phase:'review',step:'Klar',committed:true,commitUncertain:false,finishedAt:Date.now(),globalPlan:globalPlan?{summary:globalPlan.report.summary,groups:globalPlan.report.groups,candidates:globalPlan.report.candidates,selected:globalPlan.report.selected,basis:globalPlan.report.basis}:null,revision:next.revision,duration:next.duration,analysisDir:dir,scope:options.scope,minutes:options.minutes,message:(options.scope==='sample'?'Provklippning av högst tre klipp är sparad. Resten är orört. ':options.scope==='sample10'?'Provklippning av högst tio klipp är sparad. Resten är orört. ':'AI-klippningen med helhetsurval är sparad. ')+ (skipped.length?skipped.length+' klipp hoppades över eftersom bildprov inte kunde läsas. De har uteslutits ur utkastet, utan att originalen ändras. Se AI-körningsloggen. ':'')+ ' Bedömningen bygger på '+options.samples+' bildprov per klipp, inte hela filmen. Granska resultatet och finputsa vid behov. Hela klippningen kan ångras i ett steg.'});
 }
 function timed(value){if(value.state!=='running')return value;const elapsedSeconds=Math.max(0,(Date.now()-value.startedAt)/1000),processed=value.processed??value.done;return {...value,elapsedSeconds,remainingSeconds:value.phase==='analysis'&&processed>=2?Math.ceil(elapsedSeconds/processed*Math.max(0,value.total-processed)):null};}
 async function status(){
  if(!current){let saved;try{saved=JSON.parse(await fs.readFile(statusFile,'utf8'));}catch(e){if(e.code==='ENOENT')return {state:'idle',runReport:report({})};throw e;}
   current=saved;
   if(saved.state==='running'){
    current={...saved,state:'failed',finishedAt:Date.now(),error:{code:'PROCESS_INTERRUPTED',message:'Programmet stängdes eller processen avbröts. Orsaken kan inte fastställas från loggen.'},message:'AI-körningen avbröts innan den blev klar. Ingen automatisk fortsättning har gjorts. Kontrollera körningsloggen och tidslinjen.'};
    try{await update({});}catch{current.message+=' Körningsrapporten kunde inte sparas på disken.';}
   }
  }
  return {...timed(current),runReport:report(current)};
 }
 async function start(revision,options={minutes:60,scope:'sample'}){options={...options,samples:options.samples??3};if(![3,10].includes(options.samples))throw Error('Välj 3 eller 10 bildprov per klipp.');if(!Number.isFinite(options.minutes)||options.minutes<1||options.minutes>600||!['sample','sample10','all'].includes(options.scope))throw Error('Ange 1–600 minuter och välj prov eller hela tidslinjen.');if(busy)throw Error('AI arbetar redan med projektet.');busy=true;cancelled=false;hooks.busy?.(1);try{
  const initial=await readState();if(initial.revision!==revision)throw Error('Tidslinjen har ändrats. Ladda om innan AI-klippningen startas.');if(!initial.clips.some(c=>!c.omit))throw Error('Ladda in minst ett aktivt klipp först.');
  const rules=await fs.readFile(rulesFile,'utf8');if(!rules.trim())throw Error('Skriv klippdirektiv i registret först.');
  const dir=path.join(root,'tmp','ai-analysis-'+randomUUID());await fs.mkdir(dir,{recursive:true});current={runId:randomUUID(),events:[],committed:false,commitUncertain:false,state:'running',phase:'analysis',step:'Startar',startedAt:Date.now(),samples:options.samples,revision,minutes:options.minutes,scope:options.scope,done:0,processed:0,skipped:[],total:Math.min(options.scope==='sample'?3:options.scope==='sample10'?10:Infinity,initial.clips.filter(c=>!c.omit).length),analysisDir:dir};await update({});
  task=execute(initial,rules,dir,options).catch(async e=>{current=current?.state==='ready'?{...current,message:current.message+' Status kunde inte sparas: '+e.message}:{...current,state:cancelled?'cancelled':'failed',finishedAt:Date.now(),error:{code:typeof e.code==='string'?e.code:'AI_RUN_FAILED',message:String(e.message||e).slice(0,2000),exitCode:Number.isInteger(e.exitCode)?e.exitCode:null,signal:typeof e.signal==='string'?e.signal:null},message:String(e.message||e).slice(0,2000)};try{await update({});}catch{current.message+=' Status kunde inte sparas på disken.';}}).finally(()=>{busy=false;hooks.busy?.(-1);});return current;
 }catch(e){busy=false;hooks.busy?.(-1);throw e;}}
 async function handle(req,send,route){if(req.method==='GET')return send(200,await status());if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});if(route.endsWith('/avbryt')){cancel();return send(200,{state:busy?'cancelling':'idle'});}req.setEncoding('utf8');let body='';for await(const s of req){body+=s;if(body.length>1024)return send(413,{error:'För stor begäran.'});}try{const input=JSON.parse(body);if(!Number.isInteger(input.revision))throw Error('Ogiltig projektversion.');return send(202,await start(input.revision,{minutes:input.minutes,scope:input.scope,samples:input.samples}));}catch(e){return send(409,{error:e.message});}}
 return {start,status,handle,finished:()=>task,isBusy:()=>busy,cancel};
};
