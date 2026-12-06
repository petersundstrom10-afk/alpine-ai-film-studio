const fs = require('node:fs/promises');
const {randomUUID} = require('node:crypto');
const path = require('node:path');
const read = async file => JSON.parse(await fs.readFile(file,'utf8'));

module.exports = function timeline(root) {
  const run = path.join(root,'tmp','alperna-app-run');
  const editFile = path.join(run,'timeline-edits.json');
  const lock = editFile + '.lock';

  async function load() {
    const [film,review,saved] = await Promise.all([
      read(path.join(run,'filmplan.json')),
      read(path.join(root,'review-project.json')),
      read(editFile).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return {revision:0,edits:{}};
      }),
    ]);
    const visible = review.clips.filter(clip=>!clip.excluded);
    if (visible.length !== film.plan.length || visible.some((clip,i) =>
        clip.start !== film.plan[i].start || clip.end !== film.plan[i].end ||
        clip.timeline !== film.plan[i].filmTime)) throw new Error('Klippplanen och klippgranskningen behöver synkas.');
    return {film,visible,...saved};
  }

  function entries({visible,order,pieces={}}) {
    const byId = new Map(visible.map((clip,i)=>[clip.id,i]));
    return (order ?? visible.map(clip=>clip.id)).map(id=>{
      const piece=pieces[id];
      return {id,index:byId.get(piece?.sourceId ?? id),first:piece?.first,last:piece?.last};
    });
  }

  function compile(state) {
    const {film,visible,edits}=state;
    const plan = [];
    const clips = [];
    const mapping = [];
    let duration = 0;
    for (const entry of entries(state)) {
      const {id,index}=entry;
      const segment=film.plan[index];
      const clip = visible[index];
      const length = Math.round((segment.end-segment.start)*25)/25;
      const first=entry.first ?? 0;
      const last=entry.last ?? length;
      const edit = edits[id];
      const from = edit?.from ?? first;
      const to = edit?.to ?? last;
      const omit = edit?.omit ?? false;
      clips.push({id,mediaIndex:segment.index,sourceId:clip.id,scene:clip.scene,place:clip.place,sourceStart:clip.start,
        length,first,last,from,to,omit,time:duration});
      if (!omit) mapping.push({first:segment.filmTime+from,last:segment.filmTime+to,time:duration});
      if (omit) continue;
      const speed = segment.speed.flatMap(point => {
        const first = Math.max(point.from,from);
        const last = Math.min(point.to,to);
        return last > first ? [{...point,from:first-from,to:last-from}] : [];
      });
      const placeFrom = segment.placeAt ?? .25;
      const placeAt = Math.max(.25,placeFrom-from);
      const place = segment.place && placeFrom+5.8>from && placeAt<to-from-.25 ? segment.place : null;
      plan.push({...segment,start:segment.start+from,end:segment.start+to,filmTime:duration,
        speed:speed.some(point=>point.speed>=90) ? speed : [],place,placeAt,reuse:false});
      duration = Math.round((duration+to-from)*25)/25;
    }
    const retime = value => {
      const match=mapping.find(item=>value>=item.first && value<item.last);
      if (match) return match.time+value-match.first;
      const next=mapping.reduce((best,item)=>item.first>=value && (!best || item.first<best.first) ? item : best,null);
      return next?.time ?? duration;
    };
    return {film:{...film,plan},clips,duration,retime};
  }

  async function snapshot() {
    const data = await load();
    if (!Object.keys(data.edits).length && !data.order) return null;
    const {film,duration,retime} = compile(data);
    const [chapters,cues] = await Promise.all(['chapters.json','cues.json'].map(name=>read(path.join(run,name))));
    const retimedChapters = [];
    const anchors=chapters.map(([start,title])=>[Math.round(retime(start)*1000)/1000,title]).sort((a,b)=>a[0]-b[0]);
    if (anchors[0]?.[0]>0) anchors.unshift([0,'Alperna V3.0']);
    for (const [time,title] of anchors) {
      if (time>=duration) continue;
      if (retimedChapters.at(-1)?.[0]===time) retimedChapters.pop();
      retimedChapters.push([time,title]);
    }
    return {
      plan:Buffer.from(JSON.stringify(film)),
      chapters:retimedChapters,
      cues:cues.map(([start,length,bpm,musicId],i)=>[retime(start),length,bpm,musicId??i+1]).filter(([start])=>start<duration),
    };
  }

  function describe(state) {
    const {clips,duration} = compile(state);
    return {revision:state.revision,clips,duration,canUndo:Boolean(state.undo?.length),canRedo:Boolean(state.redo?.length)};
  }

  async function save(input) {
    let fd;
    try { fd = await fs.open(lock,'wx'); }
    catch (error) {
      if (error.code==='EEXIST') throw Object.assign(new Error('Tidslinjen sparas redan. Försök igen.'),{status:409});
      throw error;
    }
    const pending = editFile+'.'+randomUUID()+'.tmp';
    try {
      const state = await load();
      if (state.revision!==input.revision) {
        throw Object.assign(new Error('Tidslinjen har ändrats. Ladda om sidan innan du sparar.'),{status:409});
      }
      const checkpoint = () => JSON.parse(JSON.stringify({edits:state.edits,order:state.order,pieces:state.pieces}));
      const previous = checkpoint();
      state.undo ??= [];
      state.redo ??= [];
      if (input.history !== undefined) {
        if (!['undo','redo'].includes(input.history)) throw Object.assign(new Error('Okänd historikåtgärd.'),{status:400});
        const source = input.history === 'undo' ? state.undo : state.redo;
        const destination = input.history === 'undo' ? state.redo : state.undo;
        if (!source.length) throw Object.assign(new Error('Det finns ingen ändring att återställa.'),{status:400});
        const restored=source.pop();
        destination.push(previous);
        if (destination.length>50) destination.shift();
        state.edits=restored.edits;
        state.order=restored.order;
        state.pieces=restored.pieces;
      } else {
      const changes=input.batch ?? [input];
      if(!Array.isArray(changes)||changes.length<1||changes.length>400||new Set(changes.map(c=>c?.id)).size!==changes.length)throw Object.assign(new Error('Ogiltig grupp av klippändringar.'),{status:400});
      const isBatch=Boolean(input.batch);
      for(const change of changes){
      if(!change||!Number.isInteger(change.id)||(isBatch&&(change.move!==undefined||change.split!==undefined||change.reset!==undefined||change.history!==undefined)))throw Object.assign(new Error('Gruppändringar får bara korta eller ta bort klipp.'),{status:400});
      const input=change;
      const current=describe(state).clips.find(clip=>clip.id===input.id);
      if (!current) throw Object.assign(new Error('Klippet finns inte.'),{status:400});
      if (input.move !== undefined) {
        const order=entries(state).map(item=>item.id);
        const from=order.indexOf(input.id);
        const before=input.move===null ? order.length : order.indexOf(input.move);
        if (before<0) throw Object.assign(new Error('Klippets nya plats finns inte.'),{status:400});
        if (from!==before) {
          order.splice(from,1);
          order.splice(before-(from<before ? 1 : 0),0,input.id);
          state.order=order;
        }
      } else if (input.split !== undefined) {
        const point=Math.round(input.split*25)/25;
        if (!Number.isFinite(input.split) || current.omit || point-current.from<.1999 || current.to-point<.1999) {
          throw Object.assign(new Error('Flytta spelhuvudet längre in i klippet för att dela det.'),{status:400});
        }
        const order=entries(state).map(item=>item.id);
        const pieceId=Math.min(0,...order)-1;
        state.pieces ??= {};
        state.pieces[input.id]={sourceId:current.sourceId,first:current.first,last:point};
        state.pieces[pieceId]={sourceId:current.sourceId,first:point,last:current.last};
        state.edits[input.id]={from:current.from,to:point,omit:false};
        state.edits[pieceId]={from:point,to:current.to,omit:false};
        order.splice(order.indexOf(input.id)+1,0,pieceId);
        state.order=order;
      } else {
        const from=Math.round(input.from*25)/25;
        const to=Math.round(input.to*25)/25;
        const valid=Number.isFinite(input.from) && Number.isFinite(input.to) &&
          from>=current.first && to<=current.last &&
          Math.round((to-from)*25)>=Math.min(5,Math.round((current.last-current.first)*25)) &&
          typeof input.omit==='boolean';
        if (!input.reset && !valid) throw Object.assign(new Error('Välj en start och ett slut inom klippet.'),{status:400});
        if (input.reset || (from===current.first && to===current.last && !input.omit)) delete state.edits[input.id];
        else state.edits[input.id]={from,to,omit:input.omit};
      }
      }
      state.undo.push(previous);
      if (state.undo.length>50) state.undo.shift();
      state.redo=[];
      }
      const next = describe(state);
      if (!next.duration) throw Object.assign(new Error('Behåll minst ett klipp.'),{status:400});
      state.revision++;
      await fs.writeFile(pending,JSON.stringify({revision:state.revision,edits:state.edits,order:state.order,pieces:state.pieces,undo:state.undo,redo:state.redo}),{flag:'wx'});
      await fs.rename(pending,editFile);
      return {...next,revision:state.revision};
    } finally {
      await fd.close();
      await fs.rm(lock,{force:true});
      await fs.rm(pending,{force:true});
    }
  }

  async function handle(req,send,route) {
    if (req.method==='GET' && route==='/tidslinje') return send(200,await fs.readFile(path.join(root,'timeline.html'),'utf8'),'text/html');
    if (req.method==='GET' && route==='/tidslinje.js') return send(200,await fs.readFile(path.join(root,'timeline.js'),'utf8'),'text/javascript');
    if(route==='/tidslinje/vy'){
      const file=path.join(run,'timeline-view.json');
      if(req.method==='GET'){try{return send(200,await read(file));}catch(e){if(e.code==='ENOENT')return send(200,null);throw e;}}
      if(req.method!=='PUT')return send(405,{error:'Metoden stöds inte.'});
      if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
      let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'För stor begäran.'});}
      let v;try{v=JSON.parse(body);}catch{return send(400,{error:'Ogiltig vy.'});}
      if(!v||!Number.isFinite(v.scale)||v.scale<.0001||v.scale>150||!Number.isFinite(v.head)||v.head<0||!Number.isFinite(v.left)||v.left<0)return send(400,{error:'Ogiltig vy.'});
      const value={scale:v.scale,head:v.head,left:v.left},pending=file+'.'+randomUUID();
      try{await fs.writeFile(pending,JSON.stringify(value),{flag:'wx'});await fs.rename(pending,file);}finally{await fs.rm(pending,{force:true});}
      return send(200,value);
    }
    if (route!=='/tidslinje/data') return send(404,{error:'Sidan hittades inte.'});
    if (req.method==='GET') return send(200,describe(await load()));
    if (req.method!=='PUT') return send(405,{error:'Metoden stöds inte.'});
    if (req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'Ogiltigt ursprung.'});
    let body='';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body+=chunk;
      if (body.length>65536) return send(413,{error:'För stor begäran.'});
    }
    let input;
    try { input=JSON.parse(body); } catch { return send(400,{error:'Ogiltig klippändring.'}); }
    if (!input || !Number.isInteger(input.revision) || (input.batch!==undefined ? (!Array.isArray(input.batch)||input.history!==undefined) : (input.history === undefined ? !Number.isInteger(input.id) : !['undo','redo'].includes(input.history)))) return send(400,{error:'Ogiltig klippändring.'});
    try { return send(200,await save(input)); }
    catch (error) { if (error.status) return send(error.status,{error:error.message}); throw error; }
  }

  return {handle,snapshot};
};


