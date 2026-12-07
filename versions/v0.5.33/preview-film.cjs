const fs = require('node:fs/promises');
const {spawn} = require('node:child_process');
const {createHash,randomUUID} = require('node:crypto');
const path = require('node:path');
const streamVideo = require('./stream-video.cjs');

const filename = 'Alperna V3.0 - forhandsfilm.mp4';

module.exports = function previewFilm(root, timeline, codeRoot=root) {
  const engine = path.join(codeRoot,'alperna-engine');
  const sourcesFile=path.join(root,'alperna-engine','clips.json');
  const current = path.join(root,'tmp','alperna-app-run');
  let resetting=false;
  const optional=async file=>{try{return await fs.readFile(file,'utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}};
  async function running(dir){const pid=Number(await optional(path.join(dir,'process.pid')));if(!Number.isInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}

  async function project(edited,waitForGps=false) {
    const snapshot = edited ? await timeline.snapshot(waitForGps) : null;
    const original = await fs.readFile(path.join(current,'filmplan.json'));
    const previewId = bytes => createHash('sha256').update(bytes).digest('hex').slice(0,16);
    const plan = snapshot?.plan ?? original;
    const attemptFile=path.join(root,'tmp','forhandsfilm-omstart-'+previewId(plan)+'.json');
    const attempt=edited?await optional(attemptFile):null;
    const id = attempt&&/^[a-f0-9]{16}$/.test(attempt)?attempt:previewId(plan);
    const dir = path.join(root,'tmp','forhandsfilm-'+id);
    const originalDir = path.join(root,'tmp','forhandsfilm-'+previewId(original));
    return {id,snapshot,plan,dir,originalDir,attemptFile,total:JSON.parse(plan).plan.length};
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
    const {dir,plan,snapshot,originalDir} = item;
    try { await fs.mkdir(dir); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return status(item);
    }
    try {
      await fs.writeFile(path.join(dir,'filmplan.json'),plan,{flag:'wx'});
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
    const sourceRoute=/^\/tidslinje\/forhandsfilm\/kalla\/(\d+)(?:\/([a-f0-9-]{36}))?$/.exec(route);
    if(sourceRoute && ['GET','HEAD'].includes(req.method)){
      const index=Number(sourceRoute[1]);
      if(!Number.isSafeInteger(index))return send(404,{error:'Klippet finns inte i projektet.'});
      const source=await timeline.source(index);
      if(sourceRoute[2]&&sourceRoute[2]!==source?.sourceKey)return send(404,{error:'Källfilen har ändrats. Läs in projektet igen.'});
      const file=source?.file;
      if(typeof file!=='string'||!path.isAbsolute(file)||! /\.(mp4|mov|m4v)$/i.test(file))return send(404,{error:'Källfilen saknas i projektet.'});
      try{await fs.access(file);}catch{return send(404,{error:'Källfilen kan inte läsas. Kontrollera att filmdisken är ansluten.'});}
      return streamVideo(req,res,file);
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
      item.dir = path.join(root,'tmp','forhandsfilm-'+item.id);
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
