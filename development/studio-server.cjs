(async function server() {
  const fs = require('node:fs/promises'), path = require('node:path'), http = require('node:http');
  const {execFile} = require('node:child_process'), {promisify} = require('node:util');
  const telemetry = require('./telemetri.cjs');
  const {randomUUID} = require('node:crypto'), {pathToFileURL} = require('node:url');
  const run = promisify(execFile), root = __dirname, volume = path.dirname(root);
  let activeMutations=0,projectOperation=false,activeAutoEdits=0;
  const updates=require('./updates.cjs')(root,{isBusy:async()=>{
    if(activeMutations||activeAutoEdits||job?.busy)return true;
    // Detached renderers can outlive the app window. Do not replace their code.
    const processes=await run('/bin/ps',['-axo','command='],{maxBuffer:4e6});
    return processes.stdout.split('\n').some(line=>line.includes(path.join(root,'alperna-engine','render-from-app.py')));
  }});
  await updates.recover();
  const tool = (name, args, cwd) => run(path.join(root,'verktyg',name), args, {maxBuffer: 8e6,cwd,...(name==='ffprobe'?{timeout:30000}:{})});
  const probe = async input => JSON.parse((await tool('ffprobe',['-v','error','-show_format','-show_streams','-of','json',input])).stdout);
  const sourceDefault = path.join(volume,'EU2026','DJI_001'), outputDefault = path.join(root,'Export');
  const temporary = path.join(root,'tmp');
  const imageScript = path.join(root,'vision.js');
  const djiDate = /DJI_(\d{14})_/i;
  async function walk(folder) {
    const files = [];
    for (const entry of await fs.readdir(folder,{withFileTypes:true})) {
      const file = path.join(folder,entry.name);
      if (file === root || entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) files.push(...await walk(file));
      if (entry.isFile()) files.push(file);
    }
    return files.sort();
  }
  async function inventory(source, job, one, only) {
    const files = await walk(source), sidecars = files.filter(p => /\.(srt|gpx)$/i.test(p));
    const videos = files.filter(p => /\.(mp4|mov|m4v)$/i.test(p) && (!only || p===only));
    const clips = [], errors = [];
    for (const [i,file] of videos.entries()) {
      job.status = `Inventerar ${i+1} av ${videos.length}`;
      try {
        const data = await probe(file);
        const video = data.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
        const duration = Number(video?.duration || data.format.duration);
        if (!video || !Number.isFinite(duration) || duration <= 0) {
          errors.push({file,error:'Videofilen saknar läsbar video eller speltid.'});
          continue;
        }
        if (one && duration < 5) continue;
        const rotation = video.side_data_list?.find(x => x.rotation != null)?.rotation;
        const rotated = Math.abs(rotation || 0) % 180 === 90;
        clips.push({file,duration,width:rotated ? video.height : video.width,height:rotated ? video.width : video.height,
          audio:data.streams.some(s => s.codec_type === 'audio'), tags:data.format.tags,
          streams:data.streams.map(s => ({type:s.codec_type,codec:s.codec_name,fourcc:s.codec_tag_string,tags:s.tags})),
          date:djiDate.exec(path.basename(file))?.[1] || (data.format.tags?.creation_time || '').replace(/\D/g,'').slice(0,14)});
        if (one) break;
      } catch (error) { errors.push({file,error:error.stderr?.trim() || error.message}); if (error.code === 'ENOENT') throw new Error('ffprobe saknas i projektmappen.'); }
    }
    clips.sort((a,b) => (a.date || '9999').localeCompare(b.date || '9999') || a.file.localeCompare(b.file));
    return {clips,sidecars,proxies:files.filter(p => /\.lrf$/i.test(p)).length,errors};
  }
  async function enduroMotion(input, time) {
    const width=96,height=54, length=width*height;
    const {stdout}=await run(path.join(root,'verktyg','ffmpeg'),[
      '-v','error','-ss',String(Math.max(0,time-1.1)),'-i',input,'-t','2.2',
      '-an','-vf','fps=5,scale=96:54:flags=area,format=gray','-f','rawvideo','-'
    ],{encoding:'buffer',maxBuffer:200000,timeout:20000});
    const differences=[], shifts=[];
    for(let offset=length;offset+length<=stdout.length;offset+=length){
      let bestError=Infinity,bestShift=0,baseError=0;
      for(let dx=-5;dx<=5;dx++){
        let error=0;
        for(let y=8;y<height-7;y+=3){
          for(let x=10;x<width-10;x+=3){
            const index=y*width+x;
            error+=Math.abs(stdout[offset+index]-stdout[offset-length+index+dx]);
          }
        }
        if(dx===0)baseError=error;
        if(error<bestError){bestError=error;bestShift=dx;}
      }
      differences.push(baseError/((Math.ceil((height-15)/3))*Math.ceil((width-20)/3)));
      shifts.push(baseError>0 && bestError/baseError<0.92 ? bestShift : 0);
    }
    const count=Math.max(1,differences.length);
    return {motion:Math.min(1,differences.reduce((sum,n)=>sum+n,0)/(count*20)),
      pan:Math.min(1,Math.abs(shifts.reduce((sum,n)=>sum+n,0))/(count*3))};
  }
  async function analyze(clips, dir, job, enduro, errors) {
    const samples = [], time = clips.reduce((n,c) => n+c.duration,0);
    const step = Math.max(enduro ? 24 : 12,Math.ceil(time/(enduro ? 320 : 650)));
    let previous = new Map();
    for (const [index,clip] of clips.entries()) {
      job.status = `AI analyserar klipp ${index+1} av ${clips.length}`;
      let analysisInput=clip.file;
      if (enduro) {
        const name=path.basename(clip.file).replace(/\.mp4$/i,'.LRF');
        const proxy=path.join(volume,name);
        try {
          const info=await probe(proxy);
          const proxyVideo=info.streams.find(stream=>stream.codec_type==='video'&&!stream.disposition?.attached_pic);
          if(proxyVideo && Math.abs(Number(proxyVideo.duration||info.format.duration)-clip.duration)<0.25
            && info.format.tags?.creation_time===clip.tags?.creation_time && clip.tags?.creation_time) {
            analysisInput=proxy;
            clip.analysisProxy=proxy;
          }
        } catch { /* The original is available for analysis. */ }
      }
      for (let start=0; start<clip.duration; start+=step) {
        const duration = Math.min(enduro ? 24 : 9,clip.duration-start);
        if (duration < 2 && start > 0) continue;
        const frame = path.join(dir,'bild.jpg');
        let labels;
        try {
          await fs.rm(frame,{force:true});
          await tool('ffmpeg',['-v','error','-y','-ss',String(start+duration/2),'-i',analysisInput,'-vf','scale=448:448:force_original_aspect_ratio=decrease','-frames:v','1',frame]);
          const response = await run('/usr/bin/osascript',['-l','JavaScript',imageScript,frame],{timeout:45000});
          labels=JSON.parse(response.stdout);
        } catch(error) {
          if(!enduro)throw error;
          errors.push({file:clip.file,start,error:'Bildprov: '+(error.stderr?.trim()||error.message)});
          continue;
        }
        const score = Math.max(0,...labels.filter(l => (enduro ? /gravel|unpaved|dirt_road|off_road|trail|rocky|mountain|canyon|switchback|winding|hairpin|lake/ : /lake|reservoir|mountain|alps|city|village|town|switchback|winding|hairpin/).test(l.id)).map(l => l.confidence));
        const current = new Map(labels.map(l => [l.id,l.confidence]));
        const overlap = [...current].reduce((n,[id,confidence]) => n+Math.min(confidence,previous.get(id)||0),0);
        const total = [...current.values()].reduce((a,b)=>a+b,0);
        const novelty=1-(total ? overlap/total : 0);
        const sample={index,start,duration,labels,score:score + 0.35*novelty};
        if(enduro){
          const confidence=re=>Math.max(0,...labels.filter(label=>re.test(label.id)).map(label=>label.confidence));
          const center=start+duration/2;
          let motion={motion:0,pan:0};
          try { motion=await enduroMotion(analysisInput,center); }
          catch(error) { errors.push({file:clip.file,start,error:'Rörelseprov: '+(error.stderr?.toString().trim()||error.message)}); }
          const road=confidence(/road|trail|dirt_track|gravel|asphalt/);
          const terrain=confidence(/gravel|unpaved|dirt_road|off_road|trail|rocky/);
          const scenery=confidence(/lake|mountain|canyon|valley|cliff|waterfall|sunset|coast|viewpoint/);
          const curve=Math.max(confidence(/switchback|winding|hairpin|curved_road/),road*motion.pan);
          sample.enduro={motion:motion.motion,curve,scenery,terrain};
          sample.score=0.46*motion.motion+0.34*curve+0.43*scenery+0.19*terrain+0.16*novelty;
        }
        samples.push(sample);
        previous = current;
      }
    }
    return samples;
  }
  async function insideVolume(directory) {
    const resolved = await fs.realpath(directory);
    if (!resolved.startsWith(volume + path.sep)) throw new Error('Exportmappen måste ligga på Namnlös.');
    return resolved;
  }
  async function exportVideo(plan, clips, output, dir, options, job, music) {
    const first = clips[plan[0].index];
    const width = options.res === '1080' ? 1920 : first.width - first.width%2;
    const height = options.res === '1080' ? 1080 : first.height - first.height%2;
    for (const [i,s] of plan.entries()) {
      job.status = `Renderar del ${i+1} av ${plan.length}`;
      const c = clips[s.index], filters = [];
      if (options.stab) filters.push('deshake');
      if (options.color) filters.push('eq=contrast=1.04:saturation=1.08');
      filters.push(`scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2`,`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,'setsar=1',`fps=${options.fps || 30}`);
      if (s.caption) {
        const {text,from,to}=s.caption;
        const captionFile='text-'+i+'.txt';
        await fs.writeFile(path.join(dir,captionFile), text);
        const size=(Math.max(22,Math.round(height*0.022))*1.155).toFixed(1);
        filters.push("drawtext=fontfile=/System/Library/Fonts/Supplemental/Arial.ttf:textfile="+captionFile+
          ":expansion=none:fontsize="+size+":fontcolor=white:shadowcolor=black@0.8:shadowx=2:shadowy=2"+
          ":x='max(w*0.06,w*0.31-(t-"+from.toFixed(3)+")*w*0.08)':y=h-th-h*0.045"+
          ":enable='between(t,"+from.toFixed(3)+","+to.toFixed(3)+")'");
      }
      const args = ['-v','error','-nostdin','-n','-ss',String(s.start),'-i',c.file];
      if (options.hardwareDecode) args.splice(4,0,'-hwaccel','videotoolbox');
      if (!c.audio) args.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo');
      args.push('-t',String(s.duration),'-map','0:v:0','-map',c.audio?'0:a:0':'1:a:0','-map_metadata','-1',
        '-vf',filters.join(','),'-af','apad','-c:v','h264_videotoolbox','-b:v',width>=3000?'28M':'12M','-pix_fmt','yuv420p',
        '-c:a','aac','-ar','48000','-ac','2',path.join(dir,`del-${i}.mp4`));
      await tool('ffmpeg',args,dir);
    }
    const manifest = path.join(dir,'delar.txt'), pending = path.join(dir,'film.mp4');
    await fs.writeFile(manifest,plan.map((_,i)=>`file del-${i}.mp4`).join('\n')+'\n');
    const args = ['-v','error','-nostdin','-n','-f','concat','-safe','1','-i',manifest];
    if (music) {
      args.push('-stream_loop','-1','-i',music,'-filter_complex','[0:a]volume=0.85[motor];[1:a]volume=0.18[musik];[motor][musik]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]',
        '-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k');
    } else args.push('-c','copy');
    await tool('ffmpeg',[...args,'-t',String(plan.reduce((total,s)=>total+s.duration,0)),'-movflags','+faststart',pending]);
    const verified = await probe(pending);
    const video = verified.streams.find(s=>s.codec_type==='video');
    if (!video || video.width!==width || video.height!==height || !(Number(verified.format.duration)>0)) throw new Error('Exportfilen klarade inte videokontrollen.');
    await fs.link(pending,output);
    return {width,height,duration:Number(verified.format.duration)};
  }
  async function execute(options,job) {
    const source = await fs.realpath(options.source || sourceDefault);
    if (!source.startsWith(volume+path.sep) || source === root || source.startsWith(root+path.sep)) throw new Error('Välj en källmapp på Namnlös utanför projektmappen.');
    const requestedOutput = options.output || outputDefault;
    if (requestedOutput === outputDefault) await fs.mkdir(outputDefault,{recursive:true});
    const outputFolder = await insideVolume(requestedOutput);
    if (outputFolder === source || outputFolder.startsWith(source+path.sep)) throw new Error('Välj en exportmapp utanför källmappen.');
    const minutes = Number(options.minutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) throw new Error('Välj 1–60 minuter.');
    const only = options.only ? await fs.realpath(options.only) : undefined;
    if (only && !only.startsWith(source+path.sep)) throw new Error('Provklippet måste ligga i källmappen.');
    const report = await inventory(source,job,options.action === 'test',only);
    if(options.enduro) console.log( JSON.stringify({source,clips:report.clips.length,seconds:report.clips.reduce((n,c)=>n+c.duration,0),models:[...new Set(report.clips.map(c=>c.tags?.encoder).filter(Boolean))]}));
    const exiftool = path.join(root,'verktyg','exiftool-master','exiftool');
    report.telemetry = [];
    const candidates = report.clips.filter(c=>c.streams.some(s=>s.fourcc==='djmd'));
    const stride = Math.max(1,Math.floor(candidates.length/12));
    if (candidates.length && !options.enduro) {
      try {
        await fs.access(exiftool);
        for (const [i,c] of candidates.filter((_,index)=>index%stride===0).entries()) {
          job.status = 'Kontrollerar DJI-spår, prov '+(i+1);
          try {
            const response = await run('/usr/bin/perl',[exiftool,'-ee','-n','-j','-GPSLatitude','-GPSLongitude','-GPSAltitude','-GPSSpeed','-GPSDateTime',c.file],{timeout:20000,maxBuffer:2e6});
            const data = JSON.parse(response.stdout)[0] || {};
            report.telemetry.push({file:c.file,coordinates:Number.isFinite(data.GPSLatitude) && Number.isFinite(data.GPSLongitude),
              altitude:Number.isFinite(data.GPSAltitude),speed:Number.isFinite(data.GPSSpeed),time:Boolean(data.GPSDateTime)});
          } catch (error) {report.telemetry.push({file:c.file,error:error.message});}
        }
      } catch {report.telemetryNote='ExifTool saknas. DJI-spåren identifierades via ffprobe.';}
    }
    const dir = await fs.mkdtemp(path.join(temporary,'jobb-'));
    const stem = `${options.enduro ? 'Enduro Spanien 2026' : options.action}-${randomUUID().slice(0,12)}`;
    let saved = path.join(outputFolder,stem+'.json');
    try {
      if (!report.clips.length) {
        await fs.writeFile(saved,JSON.stringify(report,null,2),{flag:'wx'});
        throw new Error(`Hittade inga läsbara videofiler. Rapport: ${saved}`);
      }
      let plan, output, verified;
      if (options.action === 'film') {
        report.samples = await analyze(report.clips,dir,job,options.enduro,report.errors);
        let remaining = minutes*60 - 0.15;
        const ranked=[...report.samples].sort((a,b)=>b.score-a.score);
        if(options.enduro){
          let viewTime=minutes*60*0.22;
          const views=new Set();
          const scenic=ranked.filter(sample=>sample.enduro.scenery>=0.25)
            .sort((a,b)=>b.enduro.scenery-a.enduro.scenery||b.score-a.score);
          for(const sample of scenic){
            if(viewTime<=0)break;
            views.add(sample);
            viewTime-=sample.duration;
          }
          ranked.unshift(...views);
          plan=[...new Set(ranked)];
        } else {
          plan=ranked;
        }
        plan=plan.flatMap(sample=>{
          const duration=Math.min(sample.duration,remaining);
          if(duration<2)return [];
          remaining-=duration;
          return [{...sample,duration}];
        }).sort((a,b)=>a.index-b.index || a.start-b.start);
        if(options.enduro) {
          report.plan=plan;
          await fs.writeFile(saved,JSON.stringify(report,null,2),{flag:'wx'});
        }
        const places=await telemetry.loadPlaces(root);
        const selected=new Map();
        const shownPlaces=new Set();
        for(const sample of plan){
          const c=report.clips[sample.index];
          if(!c.streams.some(s=>s.fourcc==='djmd'))continue;
          if(!selected.has(sample.index)){
            job.status='Läser GPS för '+path.basename(c.file);
            try {
              selected.set(sample.index,await telemetry.readFixes(run,exiftool,c.file));
            } catch(error) {
              selected.set(sample.index,[]);
              report.errors.push({file:c.file,error:'GPS: '+error.message});
            }
          }
          sample.caption=telemetry.caption(sample,selected.get(sample.index),places,shownPlaces);
        }
        report.geoNames='GeoNames cities500 · CC BY 4.0 · https://www.geonames.org/';
        report.plan = plan;
      } else if (options.action === 'test') plan=[{index:0,start:0,duration:Math.min(5,report.clips[0].duration)}];
      if(options.enduro) {
        const updated=path.join(dir,'rapport.json');
        await fs.writeFile(updated,JSON.stringify(report,null,2),{flag:'wx'});
        await fs.rename(updated,saved);
      } else {
        await fs.writeFile(saved,JSON.stringify(report,null,2),{flag:'wx'});
      }
      if (plan) {
        if (!plan.length) throw new Error('Inga användbara bildavsnitt hittades.');
        output=path.join(outputFolder,stem+'.mp4');
        const music = options.music ? await fs.realpath(options.music) : '';
        if (music && !music.startsWith(volume+path.sep)) throw new Error('Musikfilen måste ligga på Namnlös.');
        verified=await exportVideo(plan,report.clips,output,dir,options,job,music);
      }
      return {saved,output,verified,clips:report.clips.length,proxies:report.proxies,sidecars:report.sidecars.length,
        captions:plan?.filter(s=>s.caption).length || 0,data:report.clips.filter(c=>c.streams.some(s=>['data','subtitle'].includes(s.type))).length,
        gpsChecks:report.telemetry.length,gpsHits:report.telemetry.filter(t=>t.coordinates).length,seconds:Math.round(report.clips.reduce((n,c)=>n+c.duration,0)),errors:report.errors.length};
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
  }
  if (process.argv[2] === '--enduro') {
    const job={set status(value){console.log(new Date().toISOString(),value);}};
    execute({action:'film',minutes:60,source:path.join(volume,'Enduro'),enduro:true},job)
      .then(result=>console.log(JSON.stringify(result,null,2)))
      .catch(error=>{console.error(error.stderr||error.stack);process.exitCode=1;});
    return;
  }
  async function finishEnduro(checkpoint,job) {
    const report=JSON.parse(await fs.readFile(checkpoint,'utf8'));
    const enduroRoot=path.join(volume,'Enduro')+path.sep;
    if(!report.clips.length || !report.clips.every(clip=>clip.file.startsWith(enduroRoot)))throw Error('Klippplanen gäller inte Enduro.');
    for (const sample of report.samples) {
      const match=re=>Math.max(0,...sample.labels.filter(label=>re.test(label.id)).map(label=>label.confidence));
      const landscape=match(/^(hill|forest|water|water_body|shore|river|snow|waterways|rocks)$/);
      sample.enduro.scenery=Math.max(sample.enduro.scenery,landscape*0.76);
      sample.viewScore=sample.enduro.scenery*(1-0.18*sample.enduro.motion)-0.25*match(/^(structure|apartment|domicile)$/);
    }
    const views=new Set();
    let remainingViews=720;
    for(const sample of [...report.samples].sort((a,b)=>b.viewScore-a.viewScore)){
      if(remainingViews<=0||sample.viewScore<0.14)break;
      views.add(sample);
      remainingViews-=sample.duration;
    }
    const ranked=report.samples.filter(sample=>!views.has(sample)).sort((a,b)=>b.score-a.score);
    let remaining=3599.85;
    const plan=[...views,...ranked].flatMap(sample=>{
      const duration=Math.min(sample.duration,remaining);
      if(duration<2)return [];
      remaining-=duration;
      return [{...sample,duration}];
    }).sort((a,b)=>a.index-b.index||a.start-b.start);
    report.plan=plan;
    const selected=[...new Set(plan.map(sample=>sample.index))];
    const places=await telemetry.loadPlaces(root);
    const fixes=new Map();
    const timeoutRun=(cmd,args,opts)=>run(cmd,args,{...opts,timeout:50000});
    const exiftool=path.join(root,'verktyg','exiftool-master','exiftool');
    let next=0,done=0;
    async function readTelemetry(){
      while(next<selected.length){
        const index=selected[next++];
        const clip=report.clips[index];
        try {
          if(clip.streams.some(stream=>stream.fourcc==='djmd')){
            let gpsInput=clip.analysisProxy || clip.file;
            if(gpsInput===clip.file){
              const proxy=path.join(volume,path.basename(clip.file).replace(/\.mp4$/i,'.LRF'));
              try {
                const info=await probe(proxy);
                const video=info.streams.find(stream=>stream.codec_type==='video'&&!stream.disposition?.attached_pic);
                if(video && clip.tags?.creation_time && info.format.tags?.creation_time===clip.tags.creation_time
                  && Math.abs(Number(video.duration||info.format.duration)-clip.duration)<0.8
                  && info.streams.some(stream=>stream.codec_tag_string==='djmd')) gpsInput=proxy;
              } catch { /* Continue with the original's telemetry. */ }
            }
            const points=await telemetry.readFixes(timeoutRun,exiftool,gpsInput);
            fixes.set(index,points);
            report.telemetry.push({file:clip.file,telemetrySource:gpsInput,coordinates:points.length>0,fixes:points.length});
          }
        } catch(error) {
          report.telemetry.push({file:clip.file,error:error.killed?'GPS-läsningen nådde 50 sekunder.':error.message});
        } finally {
          job.status='GPS klar för '+(++done)+' av '+selected.length+' källklipp';
        }
      }
    }
    job.status='Plan: '+plan.length+' avsnitt, '+(3600-remaining).toFixed(2)+' sekunder';
    await Promise.all(Array.from({length:4},readTelemetry));
    const seen=new Set();
    for(const sample of plan)sample.caption=telemetry.caption(sample,fixes.get(sample.index)||[],places,seen);
    report.geoNames='GeoNames cities500 · CC BY 4.0 · https://www.geonames.org/';
    report.outputSettings={fps:50,originalResolution:true,cameraAudio:true,scenicSelections:views.size};
    const stem='Enduro Spanien 2026 – helfilm';
    const saved=path.join(outputDefault,stem+'.json');
    const output=path.join(outputDefault,stem+'.mp4');
    const dir=await fs.mkdtemp(path.join(temporary,'jobb-'));
    try{
      await fs.writeFile(saved,JSON.stringify(report,null,2),{flag:'wx'});
      const verified=await exportVideo(plan,report.clips,output,dir,{fps:50,hardwareDecode:true},job,'');
      return {saved,output,verified,segments:plan.length,scenicSelections:views.size,captions:plan.filter(sample=>sample.caption).length,
        gpsClips:report.telemetry.filter(t=>t.coordinates).length,gpsErrors:report.telemetry.filter(t=>t.error).length};
    }finally{await fs.rm(dir,{recursive:true,force:true});}
  }
  if(process.argv[2]==='--enduro-plan'){
    const job={set status(value){console.log(new Date().toISOString(),value);}};
    finishEnduro(process.argv[3],job).then(result=>console.log(JSON.stringify(result,null,2)))
      .catch(error=>{console.error(error.stderr||error.stack);process.exitCode=1;});
    return;
  }
  let job = null;
  if (process.argv[2] === '--test' || process.argv[2] === '--inventera' || process.argv[2] === '--film') {
    const action = {'--test':'test','--inventera':'inventory','--film':'film'}[process.argv[2]];
    execute({action,minutes:60,source:process.argv[3],only:process.argv[4]},{}).then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{console.error(error.stderr || error.message);process.exitCode=1;});
    return;
  }
  const projects=require('./timeline.cjs').projects(root,{probe,chooseFiles:async()=>{
    try {const result=await run('/usr/bin/osascript',['-l','JavaScript','-e', 'var a=Application.currentApplication();a.includeStandardAdditions=true;JSON.stringify(a.chooseFile({withPrompt:"Välj en eller flera filmer",ofType:["public.movie"],multipleSelectionsAllowed:true}).map(function(f){return f.toString();}));'],{timeout:180000});const files=JSON.parse(result.stdout.trim());if(!Array.isArray(files)||files.some(f=>typeof f!=='string'))throw Error('Ogiltigt filval');return files;}
    catch(e){if(String(e.stderr).includes('-128'))return [];console.error('Film file picker failed:',e.stderr||e.message);throw Error('Filväljaren kunde inte öppnas. Prova Välj filmmapp.');}
  },chooseFolder:async()=>{
    try {const result=await run('/usr/bin/osascript',['-e','POSIX path of (choose folder with prompt "Välj mappen med filmer för det nya projektet")'],{timeout:180000});return result.stdout.trim();}
    catch(e){if(String(e.stderr).includes('-128'))return '';throw Error('Mappväljaren kunde inte öppnas. Ange mappens sökväg i fältet.');}
  }});
  const contexts=new Map();
  function context(id){
    if(!contexts.has(id))contexts.set(id,(async()=>{
      const dataRoot=await projects.resolve(id),timeline=require('./timeline.cjs')(dataRoot,root);
      return {autoEditor:require('./dialog.cjs').createAutoEditor(dataRoot,root,timeline,{busy:delta=>{activeAutoEdits+=delta;}}),timeline,exportTimeline:require('./export-timeline.cjs')(dataRoot,timeline,root),previewFilm:require('./preview-film.cjs')(dataRoot,timeline,root),dialog:require('./dialog.cjs')(dataRoot,root),registerFile:path.join(dataRoot,'redigeringsregister.txt')};
    })().catch(e=>{contexts.delete(id);throw e;}));
    return contexts.get(id);
  }
  const renderStart = require('./render-start.cjs')(root);
  const renderClock = require('./render-clock.cjs')(root,volume);
  const review = require('./review.cjs')(root,volume);
  let registerBusy=false;
  const key = process.env.BRA_GRUS_SESSION_KEY || randomUUID();
  const server=http.createServer(async(req,res)=>{
    let countedMutation=false;
    const send=(status,body,type='application/json')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(type==='application/json'?JSON.stringify(body):body);};
    try {
      if (req.headers.host !== `127.0.0.1:${server.address().port}`) return send(403,{error:'Ogiltig adress.'});
      let projectId='legacy';
      const scoped=req.url.match(new RegExp('^/'+key+'/p/([a-f0-9-]{36})(/.*)?$'));
      if(scoped){projectId=scoped[1];await projects.resolve(projectId,true);req.url='/'+key+(scoped[2]||'');}
      if(req.url===`/${key}/uppdateringar/starta-om`&&req.method==='POST'){
        if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
        if(!process.send)return send(409,{error:'Avsluta och öppna programmet med din vanliga ikon.'});
        if(!(await updates.status()).restartRequired)return send(409,{error:'Ingen installerad uppdatering väntar på omstart.'});
        send(202,{ok:true});process.send({type:'studio-restart'});return;
      }
      if(req.url.startsWith(`/${key}/uppdateringar/`))return await updates.handle(req,send,req.url.slice(key.length+1));
      if(['POST','PUT','DELETE','PATCH'].includes(req.method)){
        if(projectOperation)return send(409,{error:'Ett projekt sparas eller ändras. Försök igen om en stund.'});
        if(updates.blocked())return send(409,{error:'En uppdatering behandlas eller väntar på omstart. Avsluta och öppna programmet igen om installationen är klar.'});
        activeMutations++;countedMutation=true;
      }
      if(req.url===`/${key}/projekt`||req.url.startsWith(`/${key}/projekt/`)){
        const route=req.url.slice(key.length+1),exclusive=['/projekt/spara','/projekt/radera','/projekt/aterstall','/projekt/media'].includes(route)&&req.method==='POST';
        if(exclusive&&(activeMutations>1||activeAutoEdits||job?.busy))return send(409,{error:'Vänta tills pågående redigering eller arbete är klart och försök igen.'});
        if(exclusive)projectOperation=true;
        try{return await projects.handle(req,send,route);}finally{if(exclusive)projectOperation=false;}
      }
      if(req.method==='GET' && req.url===`/${key}`)return send(200,await fs.readFile(path.join(root,'timeline.html'),'utf8'),'text/html');
      await projects.resolve(projectId);
      const {autoEditor,timeline,exportTimeline,previewFilm,dialog,registerFile}=await context(projectId);
      if(req.url===`/${key}/dialog/autoklipp`||req.url===`/${key}/dialog/autoklipp/avbryt`)return await autoEditor.handle(req,send,req.url.slice(key.length+1));
      if(projectId!=='legacy'&&['/export','/jobb','/alperna-start','/render-clock','/granskning'].some(route=>req.url.startsWith('/'+key+route)))return send(409,{error:'Äldre verktyg hör till Befintligt projekt. Öppna det via Projekt.'});
      if(req.method==='GET' && req.url===`/${key}`) return send(200,await fs.readFile(path.join(root,'timeline.html'),'utf8'),'text/html');
      if(req.method==='GET' && req.url===`/${key}/export`) return send(200,await fs.readFile(path.join(root,'index.html'),'utf8'),'text/html');
      if(req.method==='POST' && req.url===`/${key}/alperna-start`) {
        if(req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'Ogiltigt ursprung.'});
        try { await renderStart(); return send(202,{ok:true}); }
        catch (error) { return send(409,{error:error.message}); }
      }
      if(req.method==='GET' && req.url===`/${key}/render-clock`) {
        try { return send(200,await renderClock()); }
        catch (error) {
          if (error.code==='ENOENT') return send(404,{error:'Ingen rendering att visa.'});
          throw error;
        }
      }
      if(req.method==='GET' && req.url===`/${key}/render-clock.js`)
        return send(200,await fs.readFile(path.join(root,'render-clock.js'),'utf8'),'text/javascript');
      if(req.url.startsWith(`/${key}/forhandsfilm`) || req.url.startsWith(`/${key}/tidslinje/forhandsfilm`)) return await previewFilm(req,res,send,req.url.slice(key.length+1));
      if(req.url===`/${key}/tidslinje/export`) return await exportTimeline(req,send);
      if(req.url.startsWith(`/${key}/tidslinje`)) return await timeline.handle(req,send,req.url.slice(key.length+1));
      if(req.method==='GET' && req.url===`/${key}/status`) return send(200,{job,sourceDefault,outputDefault});
      if(req.url===`/${key}/register/mallar`||req.url===`/${key}/register/profil`){
        const templates=req.url.endsWith('/mallar'),file=templates?path.join(root,'klippregister-mallar.json'):registerFile+'.profil.json';
        const readProfile=async()=>{try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;return templates?{revision:0,templates:[]}:null;}};
        if(req.method==='GET'){const saved=await readProfile();if(!templates&&saved&&saved.effective!==await fs.readFile(registerFile,'utf8'))return send(200,null);return send(200,saved);}
        if(req.method!=='PUT')return send(405,{error:'Metoden stöds inte.'});
        if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'Ogiltigt ursprung.'});
        if(registerBusy)return send(409,{error:'Registret sparas redan. Försök igen.'});
        req.setEncoding('utf8');let body='';for await(const part of req){body+=part;if(body.length>20000)return send(413,{error:'För stor begäran.'});}
        registerBusy=true;try{
          const input=JSON.parse(body),saved=await readProfile();
          const atomic=async(target,value)=>{const pending=target+'.'+randomUUID()+'.tmp';try{await fs.writeFile(pending,value,{flag:'wx',mode:0o600});await fs.rename(pending,target);}finally{await fs.rm(pending,{force:true});}};
          if(templates){
            if(input.revision!==saved.revision)return send(409,{error:'Mallregistret har ändrats. Öppna registret igen.'});
            if(typeof input.name!=='string'||!input.name.trim()||input.name.length>80||typeof input.text!=='string'||!input.text.trim()||input.text.length>7000)return send(400,{error:'Ange mallnamn och instruktioner, högst 7 000 tecken.'});
            const items=[...saved.templates],id=input.id||randomUUID(),index=items.findIndex(x=>x.id===id);
            if(input.id&&index<0)return send(400,{error:'Mallen finns inte.'});
            const item={id,name:input.name.trim(),text:input.text};if(index>=0)items[index]=item;else items.push(item);
            if(items.length>100)return send(400,{error:'Registret stöder högst 100 mallar.'});
            const next={revision:saved.revision+1,templates:items};await atomic(file,JSON.stringify(next));return send(200,next);
          }
          if(autoEditor.isBusy())return send(409,{error:'Vänta tills AI-körningen är klar innan du ändrar instruktionerna.'});
          if(typeof input.base!=='string'||typeof input.addition!=='string')return send(400,{error:'Ogiltiga instruktioner.'});
          const effective=[input.base.trim(),input.addition.trim()].filter(Boolean).join('\n\nProjektets tillägg:\n');
          if(!effective||effective.length>8000)return send(400,{error:'Skriv instruktioner, högst 8 000 tecken totalt.'});
          const previous=await fs.readFile(registerFile,'utf8');if(input.expected!==previous)return send(409,{error:'Projektets instruktioner har ändrats. Öppna registret igen innan du sparar.'});
          await atomic(registerFile+'.previous.txt',previous);await atomic(registerFile,effective);
          await atomic(file,JSON.stringify({base:input.base,addition:input.addition,effective}));return send(200,{instructions:effective});
        }catch(e){return send(400,{error:e.message});}finally{registerBusy=false;}
      }
      if(req.url===`/${key}/register` && req.method==='GET'){
        return send(200,{instructions:await fs.readFile(registerFile,'utf8')});
      }
      if(req.url===`/${key}/register` && req.method==='PUT'){
        if(req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'Ogiltigt ursprung.'});
        req.setEncoding('utf8');
        let instructions='';
        for await(const part of req){
          instructions+=part;
          if(instructions.length>8000) return send(413,{error:'Villkoren får innehålla högst 8 000 tecken.'});
        }
        if(!instructions.trim()) return send(400,{error:'Skriv in villkor innan du sparar.'});
        const pending=registerFile+'.'+randomUUID()+'.tmp';
        try{
          await fs.writeFile(pending,instructions,{flag:'wx'});
          await fs.rename(pending,registerFile);
        }finally{
          await fs.rm(pending,{force:true});
        }
        return send(200,{ok:true});
      }
      if(req.url.startsWith(`/${key}/dialog`)) return await dialog(req,send,req.url.slice(key.length+1));
      if(req.url.startsWith(`/${key}/granskning`)) return await review(req,res,send,req.url.slice(key.length+1));
      if(req.method!=='POST' || req.url!==`/${key}/jobb`) return send(404,{error:'Sidan hittades inte.'});
      if(req.headers.origin!==`http://${req.headers.host}`) return send(403,{error:'Ogiltigt ursprung.'});
      if(job?.busy) return send(409,{error:'Ett jobb körs redan.'});
      let body='';
      for await(const part of req){body+=part;if(body.length>16384)return send(413,{error:'För stor begäran.'});}
      const options=JSON.parse(body);
      if(!['inventory','test','film'].includes(options.action)) return send(400,{error:'Okänd åtgärd.'});
      job={busy:true,status:'Startar'};
      execute(options,job).then(result=>{job.result=result;job.status='Klart';}).catch(error=>{job.error=error.stderr?.trim()||error.message;job.status='Avbrutet';}).finally(()=>{job.busy=false;});
      send(202,{ok:true});
    } catch (error) {send(500,{error:error.message});}
    finally{if(countedMutation)activeMutations--;}
  });
  if (process.argv[2] === '--app') {
    process.once('SIGTERM', () => {
      server.close();
      if (!job?.busy) return;
      const waitForExport = setInterval(() => {
        if (!job?.busy) clearInterval(waitForExport);
      }, 1000);
    });
  }
  process.on('message',message=>{if(message?.type==='studio-shutdown'){server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),2000).unref();}});
  server.listen(Number(process.env.BRA_GRUS_PORT)||0,'127.0.0.1',async()=>{
    const url=`http://127.0.0.1:${server.address().port}/${key}`;
    const marker=path.join(temporary,'studio-address');
    const pending=marker+'.'+key+'.tmp';
    try {
      await fs.writeFile(pending,url+'\n',{flag:'wx',mode:0o600});
      await fs.rename(pending,marker);
    } catch (error) {
      console.error('Kunde inte spara Bra Grus startadress:',error.message);
    }
    console.log(url);
    if(process.send)process.send({type:'studio-ready',port:server.address().port});
    if(process.argv[2] !== '--app'&&!process.env.BRA_GRUS_PORT) require('node:child_process').execFile('/usr/bin/open',[url]);
  });
})();
