const fs = require('node:fs/promises');
const childProcess = require('node:child_process');
const {spawn} = childProcess;
const {createHash,randomUUID} = require('node:crypto');
const path = require('node:path');
const {promisify} = require('node:util');
const streamVideo = require('./stream-video.cjs');

const thumbnailCache = new Map(), thumbnailQueue = [];
const thumbnailRotations = {0:[],90:['transpose=clock'],180:['hflip','vflip'],270:['transpose=cclock']};
let activeThumbnails = 0;

function resumeThumbnails(){
  while(activeThumbnails<2 && thumbnailQueue.length){
    const {work,resolve,reject}=thumbnailQueue.shift();
    activeThumbnails++;
    work().then(resolve,reject).finally(()=>{activeThumbnails--;resumeThumbnails();});
  }
}

async function thumbnail(ffmpeg,file,ms,rotation){
  const stat=await fs.stat(file);
  const key=JSON.stringify([file,stat.size,stat.mtimeMs,ms,rotation]);
  const cached=thumbnailCache.get(key);
  if(cached){thumbnailCache.delete(key);thumbnailCache.set(key,cached);return cached;}
  const filters=[...thumbnailRotations[rotation],
    'scale=192:108:force_original_aspect_ratio=decrease:force_divisible_by=2','setsar=1'];
  const {stdout}=await promisify(childProcess.execFile)(ffmpeg,[
    '-nostdin','-v','error','-ss',String(ms/1000),'-threads','1','-i',file,
    '-map','0:V:0','-frames:v','1','-filter_threads','1','-vf',filters.join(','),
    '-c:v','mjpeg','-threads','1','-q:v','5','-f','image2pipe','pipe:1'
  ],{encoding:'buffer',timeout:8000,maxBuffer:128*1024});
  if(!stdout.length)return null;
  thumbnailCache.set(key,stdout);
  if(thumbnailCache.size>384)thumbnailCache.delete(thumbnailCache.keys().next().value);
  return stdout;
}

const filename = 'Alperna V3.0 - forhandsfilm.mp4';
function previewHash(plan, film, cues){
 const hash=createHash('sha256').update(plan).update('camera-bass-v2');
 if(film.plan.some(segment=>segment.titles?.length))hash.update('place-title-style');
 if(cues.length||film.channelIntro)hash.update('music-fade-v3').update(JSON.stringify(cues));
 return hash;
}

module.exports = function previewFilm(root, timeline, codeRoot=root, storage=null) {
  const engine = path.join(codeRoot,'alperna-engine');
  const sourcesFile=path.join(root,'alperna-engine','clips.json');
  const current = path.join(root,'tmp','alperna-app-run');
  const localBase=storage?path.join(root,'tmp','lokala-forhandsfilmer'):path.join(root,'tmp');
  const externalBase=storage?path.join(storage.renders,root===codeRoot?'Studio':path.basename(root)):null;
  const renderDir=(base,id)=>path.join(base,'forhandsfilm-'+id);
  async function renderLocation(id){
    const local=renderDir(localBase,id);
    if(externalBase){
      const existing=await fs.stat(local).catch(error=>{if(error.code!=='ENOENT')throw error;});
      if(!existing){
        try{
          await storage.requireFolder(storage.renders);
          return {base:externalBase,dir:renderDir(externalBase,id)};
        }catch{/* Work locally when the external preview disk is unavailable. */}
      }
    }
    return {base:localBase,dir:local};
  }
  let resetting=false;
  const optional=async file=>{try{return await fs.readFile(file,'utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}};
  async function running(dir){const pid=Number(await optional(path.join(dir,'process.pid')));if(!Number.isInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}

  async function project(edited,waitForGps=false) {
    const snapshot = edited ? await timeline.snapshot(waitForGps) : null;
    const original = await fs.readFile(path.join(current,'filmplan.json'));
    const originalCues=JSON.parse(await fs.readFile(path.join(current,'cues.json'),'utf8'));
    const previewId = (bytes,cues) => previewHash(bytes,JSON.parse(bytes),cues).digest('hex').slice(0,16);
    const plan = snapshot?.plan ?? original;
    const plannedId=previewId(plan,snapshot?.cues??originalCues);
    const attemptFile=path.join(root,'tmp','forhandsfilm-omstart-'+plannedId+'.json');
    const attempt=edited?await optional(attemptFile):null;
    const id = attempt&&/^[a-f0-9]{16}$/.test(attempt)?attempt:plannedId;
    const location=await renderLocation(id);
    const originalDir=renderDir(location.base,previewId(original,originalCues));
    return {id,snapshot,plan,...location,originalDir,attemptFile,total:JSON.parse(plan).plan.length};
  }

  async function shortProject(head){
    const snapshot=await timeline.snapshot(false,{includeOutro:false});
    const original=await fs.readFile(path.join(current,'filmplan.json'));
    const film=JSON.parse(snapshot?.plan??original);
    delete film.channelIntro;
    const duration=film.plan.reduce((sum,s)=>sum+s.end-s.start,0);
    const from=Math.round(Math.max(0,Math.min(head-5,duration-30))*25)/25;
    const to=Math.min(duration,from+30);
    let elapsed=0;
    film.plan=film.plan.flatMap(s=>{
      const length=s.end-s.start,start=elapsed;
      elapsed+=length;
      const a=Math.max(0,from-start),b=Math.min(length,to-start);
      if(b-a<.02)return [];
      const speed=(s.speed||[]).flatMap(sample=>{
        const begin=Math.max(a,sample.from),end=Math.min(b,sample.to);
        return end>begin?[{...sample,from:begin-a,to:end-a,...(sample.gaugeEnd!==undefined?{gaugeEnd:sample.gaugeEnd-a}:{}),...(sample.gaugeStart!==undefined?{gaugeStart:sample.gaugeStart-a}:{})}]:[];
      });
      const placeStart=s.placeAt??.25;
      const windows=(s.placeWindows??[[placeStart,s.placeUntil??Math.min(length-.25,placeStart+5.8)]])
        .flatMap(([start,end])=>{
          const begin=Math.max(a,start),stop=Math.min(b,end);
          return stop>begin?[[begin-a,stop-a]]:[];
        });
      const placeCaptions=s.placeCaptions?.flatMap(caption=>{
        const begin=Math.max(a,caption.from),end=Math.min(b,caption.to);
        return end>begin?[{from:begin-a,to:end-a,text:caption.text}]:[];
      });
      const titles=s.titles?.flatMap(title=>{
        const begin=Math.max(a,title.from),end=Math.min(b,title.to);
        return end>begin?[{...title,from:begin-a,to:end-a}]:[];
      });
      const fadeOffset=(s.edgeFadeOffset??0)+a;
      const edgeFades=s.edgeFades?.filter(edge=>edge.direction==='in'
        ?edge.start+edge.duration>fadeOffset:edge.start<fadeOffset+b-a);
      return [{...s,start:s.start+a,end:s.start+b,filmTime:Math.max(0,start-from),reuse:false,
        edgeFades,edgeFadeOffset:edgeFades?.length?fadeOffset:undefined,
        speed,titles,placeCaptions,place:placeCaptions?(placeCaptions[0]?.text??null):windows.length?s.place:null,placeAt:placeCaptions?.[0]?.from??windows[0]?.[0],
        placeUntil:windows.at(-1)?.[1],placeWindows:windows}];
    });
    const cues=snapshot?.cues??JSON.parse(await fs.readFile(path.join(current,'cues.json')));
    const shortCues=cues.flatMap(([start,length,bpm,musicId,style,offset=0,originalLength=length,...source],index)=>{
      const a=Math.max(from,start),b=Math.min(to,start+length);
      const fades=source[2];
      if(fades)source[2]={...fades,elapsed:(fades.elapsed??0)+a-start};
      return b>a?[[a-from,b-a,bpm,musicId??index+1,style??'',offset+a-start,originalLength,...source]]:[];
    });
    const plan=Buffer.from(JSON.stringify(film));
    const id=previewHash(plan,film,shortCues).update(JSON.stringify([from,to])).digest('hex').slice(0,16);
    const range={from,to};
    return {id,plan,range,...await renderLocation(id),originalDir:'',
      total:film.plan.length,snapshot:{sources:snapshot?.sources??JSON.parse(await fs.readFile(sourcesFile)),
        chapters:[[0,'Kort förhandsfilm']],cues:shortCues}};
  }

  async function status({dir,total,id}) {
    const ready = await fs.stat(path.join(dir,filename)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (ready?.size) return {id,state:'ready',total,done:total};
    const log = await fs.readFile(path.join(dir,'render.log'),'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const error=await optional(path.join(dir,'start-error.txt'));
    const ended=await optional(path.join(dir,'exit.json'));
    const pid=await optional(path.join(dir,'process.pid'));
    if(error||ended||(pid&&!await running(dir)))return {id,state:'failed',total,done:0,error:(error||log||'Renderingen avslutades utan en färdig film.').slice(-2000)};
    if (log === null) return {id,state:'idle',total,done:0};
    const done = new Set([...log.matchAll(/^(?:Klar|Redan klar|Återbruk) (\d+)\/\d+$/gm)].map(match=>match[1])).size;
    const state = log.includes('Traceback') ? 'failed' :
      log.includes('Sätter ihop slutfilmen') ? 'assembling' : 'encoding';
    return {id,state,total,done,...(state==='failed'?{error:log.slice(-2000)}:{})};
  }

  async function start(item) {
    const {dir,plan,snapshot,originalDir,range} = item;
    await fs.mkdir(item.base,{recursive:true});
    if(item.base===externalBase)await storage.requireFolder(item.base);
    try { await fs.mkdir(dir); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return status(item);
    }
    try {
      await fs.writeFile(path.join(dir,'filmplan.json'),plan,{flag:'wx'});
      if(range)await fs.writeFile(path.join(dir,'kort.json'),JSON.stringify({range,total:item.total}),{flag:'wx'});
      await fs.writeFile(path.join(dir,'clips.json'),JSON.stringify(snapshot?.sources??JSON.parse(await fs.readFile(sourcesFile,'utf8'))),{flag:'wx'});
      for (const name of ['chapters','cues']) {
        const destination = path.join(dir,name+'.json');
        if (snapshot) await fs.writeFile(destination,JSON.stringify(snapshot[name]),{flag:'wx'});
        else await fs.copyFile(path.join(current,name+'.json'),destination);
      }
      const log = await fs.open(path.join(dir,'render.log'),'wx');
      try {
        const job = spawn('/usr/bin/caffeinate',['-i','/usr/bin/nice','-n','10','/usr/bin/python3','-B',
          path.join(engine,'render-from-app.py')],{
          cwd:engine,detached:true,
          env:{...process.env,BRA_GRUS_STUDIO:codeRoot,BRA_GRUS_RUN:dir,BRA_GRUS_PREVIEW:'1',BRA_GRUS_PREVIEW_BASE:originalDir},
          stdio:['ignore',log.fd,log.fd],
        });
        job.once('exit',(code,signal)=>{fs.writeFile(path.join(dir,'exit.json'),JSON.stringify({code,signal})).catch(()=>{});});
        await new Promise((resolve,reject) => {
          job.once('spawn',resolve);
          job.once('error',reject);
        });
        await fs.writeFile(path.join(dir,'process.pid'),String(job.pid));
        job.unref();
      } finally {
        await log.close();
      }
    } catch (error) {
      await fs.writeFile(path.join(dir,'start-error.txt'),error.message);
      throw error;
    }
    return status(item);
  }

  return async function handle(req,res,send,route) {
    if (req.method==='POST' && req.headers.origin!==`http://${req.headers.host}`) {
      return send(403,{error:'Ogiltigt ursprung.'});
    }
    if(route==='/tidslinje/forhandsfilm/bilder'&&req.method==='GET')return send(200,{available:true});
    const sourceRoute=/^\/tidslinje\/forhandsfilm\/kalla\/(\d+)(?:\/([a-f0-9-]{36}))?(?:\/bild\/(\d+)\/(0|90|180|270))?$/.exec(route);
    if(sourceRoute && ['GET','HEAD'].includes(req.method)){
      const index=Number(sourceRoute[1]);
      if(!Number.isSafeInteger(index))return send(404,{error:'Klippet finns inte i projektet.'});
      const source=await timeline.source(index);
      if(sourceRoute[2]&&sourceRoute[2]!==source?.sourceKey)return send(404,{error:'Källfilen har ändrats. Läs in projektet igen.'});
      const file=source?.file;
      if(typeof file!=='string'||!path.isAbsolute(file)||! /\.(mp4|mov|m4v)$/i.test(file))return send(404,{error:'Källfilen saknas i projektet.'});
      if(sourceRoute[3]){
        const ms=Number(sourceRoute[3]),rotation=Number(sourceRoute[4]);
        if(!Number.isSafeInteger(ms)||Number.isFinite(source.duration)&&ms>=source.duration*1000){
          return send(404,{error:'Bildrutan ligger utanför källfilen.'});
        }
        if(thumbnailQueue.length>=32)return send(503,{error:'Bildrutorna laddas. Försök igen.'});
        const image=await new Promise((resolve,reject)=>{
          const work=async()=>res.destroyed?null:thumbnail(path.join(codeRoot,'verktyg','ffmpeg'),file,ms,rotation);
          thumbnailQueue.push({work,resolve,reject});
          resumeThumbnails();
        }).catch(()=>null);
        if(res.destroyed)return;
        if(!image)return send(404,{error:'Bildrutan kunde inte läsas.'});
        res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':image.length,'X-Content-Type-Options':'nosniff',
          'Cache-Control':sourceRoute[2]?'private, max-age=3600':'private, no-store'});
        return res.end(req.method==='HEAD'?undefined:image);
      }
      try{await fs.access(file);}catch{return send(404,{error:'Källfilen kan inte läsas. Kontrollera att filmdisken är ansluten.'});}
      return streamVideo(req,res,file);
    }
    if(route==='/tidslinje/forhandsfilm/kort'&&req.method==='POST'){
      let body='';
      for await(const part of req){body+=part;if(body.length>1024)return send(413,{error:'För stor begäran.'});}
      let head;try{head=JSON.parse(body).head;}catch{return send(400,{error:'Ogiltig position.'});}
      if(!Number.isFinite(head)||head<0)return send(400,{error:'Ogiltig position.'});
      const item=await shortProject(head);
      if(!item.total)return send(400,{error:'Det finns inga klipp att rendera.'});
      return send(202,{...await start(item),range:item.range});
    }
    const short=/^\/tidslinje\/forhandsfilm\/kort\/([a-f0-9]{16})(\/(?:logg|video))?$/.exec(route);
    if(short&&['GET','HEAD'].includes(req.method)){
      const id=short[1],{dir}=await renderLocation(id);
      const meta=await optional(path.join(dir,'kort.json'));
      if(!meta)return send(404,{error:'Förhandsfilmen finns inte.'});
      const {range,total}=JSON.parse(meta);
      if(short[2]==='/video'){
        if((await status({id,dir,total})).state!=='ready')return send(404,{error:'Förhandsfilmen är inte klar.'});
        return streamVideo(req,res,path.join(dir,filename));
      }
      if(short[2]==='/logg'){
        const log=await optional(path.join(dir,'render.log'));
        const error=await optional(path.join(dir,'start-error.txt'));
        return send(200,{text:((error?error+'\n':'')+(log||'Ingen renderingslogg finns ännu.')).slice(-8000)});
      }
      return send(200,{...await status({id,dir,total}),range});
    }
    const edited = route.startsWith('/tidslinje/');
    const endpoint = edited ? '/tidslinje/forhandsfilm' : '/forhandsfilm';
    const video = new RegExp('^'+endpoint+'/video(?:/([a-f0-9]{16}))?$').exec(route);
    const item = await project(edited,req.method==='POST');
    if(edited&&route===endpoint+'/logg'&&req.method==='GET'){
      const log=await optional(path.join(item.dir,'render.log'));
      const error=await optional(path.join(item.dir,'start-error.txt'));
      return send(200,{text:((error?error+'\n':'')+(log||'Ingen renderingslogg finns ännu.')).slice(-8000)});
    }
    if(edited&&route===endpoint+'/aterstall'&&req.method==='POST'){
      if(resetting)return send(409,{error:'En omstart förbereds redan.'});
      resetting=true;
      try{
        if(await running(item.dir))return send(409,{error:'Förhandsfilmen arbetar fortfarande. Visa felinformationen för mer information.'});
        const id=randomUUID().replace(/-/g,'').slice(0,16),pending=item.attemptFile+'.'+randomUUID();
        await fs.writeFile(pending,id,{flag:'wx'});await fs.rename(pending,item.attemptFile);
        return send(202,await start(await project(true,true)));
      }finally{resetting=false;}
    }
    if (video?.[1] && edited) {
      item.id = video[1];
      Object.assign(item,await renderLocation(item.id));
    }
    if (route===endpoint && req.method==='GET') return send(200,await status(item));
    if (route===endpoint && req.method==='POST') return send(202,await start(item));
    if (video && ['GET','HEAD'].includes(req.method)) {
      if ((await status(item)).state!=='ready') return send(404,{error:'Förhandsfilmen är inte klar.'});
      return streamVideo(req,res,path.join(item.dir,filename));
    }
    return send(404,{error:'Sidan hittades inte.'});
  };
};
