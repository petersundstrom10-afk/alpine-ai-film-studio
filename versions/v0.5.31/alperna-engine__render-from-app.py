import concurrent.futures as cf
import json
import os
import pathlib
import subprocess
from graphics import subtitle as legacy_subtitle

def subtitle(segment, number, directory):
    # Legacy graphics.py reuses its segment number inside the needle loop.
    # Isolate output per segment so concurrent renders cannot overwrite captions.
    folder = directory / f'overlay-{number:06}'
    folder.mkdir(exist_ok=True)
    name = legacy_subtitle(segment, number, folder)
    if not name:
        return None
    target = folder / name
    until = segment.get('placeUntil')
    if until is not None:
        def seconds(value):
            hours, minutes, seconds_part = value.split(':')
            return int(hours) * 3600 + int(minutes) * 60 + float(seconds_part)
        def stamp(value):
            ticks = max(0, round(value * 100))
            return f'{ticks//360000}:{ticks//6000%60:02}:{ticks//100%60:02}.{ticks%100:02}'
        lines = []
        for line in target.read_text().splitlines():
            if line.startswith('Dialogue: '):
                fields = line.split(',', 9)
                if len(fields) == 10 and fields[3] == 'Place':
                    end = min(seconds(fields[2]), until)
                    if end <= seconds(fields[1]):
                        continue
                    for start_at, end_at in segment.get('placeWindows', [(seconds(fields[1]), end)]):
                        start_at, end_at = max(start_at, seconds(fields[1])), min(end_at, end)
                        if end_at > start_at:
                            clipped = fields.copy()
                            clipped[1:3] = [stamp(start_at), stamp(end_at)]
                            lines.append(','.join(clipped))
                    continue
            lines.append(line)
        target.write_text('\n'.join(lines) + '\n')
    return str(target.relative_to(directory))

source_work=pathlib.Path(__file__).parent
work=pathlib.Path(os.environ.get('BRA_GRUS_RUN',source_work))
studio=pathlib.Path(os.environ['BRA_GRUS_STUDIO'])
disk=studio.parent
preview=os.environ.get('BRA_GRUS_PREVIEW') == '1'
width,height,fps,tag=(480,270,25,'avc1') if preview else (3840,2160,50,'hvc1')
job=work if preview else studio/'tmp'/('bra-grus-alperna-app' if work!=source_work else 'bra-grus-alperna-v3')
if not preview and os.environ.get('BRA_GRUS_JOB'):
    job=pathlib.Path(os.environ['BRA_GRUS_JOB'])
job.mkdir(exist_ok=True)
old_job=studio/'tmp'/'bra-grus-alperna-v2'
target=(job/'Alperna V3.0 - forhandsfilm.mp4') if preview else disk/'Alperna V3.0.mp4'
if not preview and os.environ.get('BRA_GRUS_TARGET'):
    target=pathlib.Path(os.environ['BRA_GRUS_TARGET'])
clips=json.loads(((work/'clips.json') if (work/'clips.json').is_file() else (source_work/'clips.json')).read_text())
gps=json.loads((work/'filmplan.json').read_text())
plan=gps['plan']
total=sum(s['end']-s['start'] for s in plan)
burn=bool(os.environ.get('BRA_GRUS_JOB')) or any(s['speed'] or s['place'] or s.get('rotation') for s in plan)
assert 0<total and max(s['end']-s['start'] for s in plan)<=55
if gps.get('projectSchema') == 1 and not preview:
    video=clips[plan[0]['index']]['video']
    width,height=int(video['width'])//2*2,int(video['height'])//2*2
    if abs(next((x.get('rotation',0) for x in video.get('side_data_list',[]) if 'rotation' in x),0))%180==90:
        width,height=height,width
    fps=25

def tool(name,args,**kwargs):
    return subprocess.run([studio/'verktyg'/name,*map(str,args)],cwd=job,check=True,**kwargs)

def probe(p):
    data=json.loads(tool('ffprobe',['-v','error','-show_format','-show_streams','-of','json',p],
                         capture_output=True,text=True).stdout)
    return data,next(v for v in data['streams'] if v['codec_type']=='video')

def continuous(left,right):
    return left['index']==right['index'] and abs(left['end']-right['start'])<.001

def fade_edges(segments,index):
    current=segments[index]
    return (index==0 or not continuous(segments[index-1],current),
            index==len(segments)-1 or not continuous(current,segments[index+1]))

def segment_key(segments,index):
    segment=segments[index]
    place=segment.get('place')
    return json.dumps([segment['index'],segment['start'],segment['end'],segment.get('rotation'),
                       segment.get('speed'),place,segment.get('placeAt',.25) if place else None,segment.get('placeUntil') if place else None, segment.get('placeWindows') if place else None,
                       fade_edges(segments,index)],sort_keys=True)

reuse_segments={}
base_preview=os.environ.get('BRA_GRUS_PREVIEW_BASE')
if preview and base_preview:
    base=pathlib.Path(base_preview)
    if base!=work and (base/target.name).is_file():
        original=json.loads((base/'filmplan.json').read_text())['plan']
        reuse_segments={segment_key(original,i):base/f'del-{i:03}.mp4' for i in range(len(original))}

def render(item):
    n,s=item
    ready=job/f'del-{n:03}.mp4'
    if ready.exists() and ready.stat().st_size:
        print(f'Redan klar {n+1}/{len(plan)}',flush=True)
        return
    if reuse_segments:
        cached=reuse_segments.get(segment_key(plan,n))
        if cached and cached.is_file():
            os.link(cached,ready)
            print(f'Återbruk {n+1}/{len(plan)}',flush=True)
            return
    pending=job/f'del-{n:03}.partial.mp4'
    if not preview and s.get('reuse') and 'previous' in s and not (s['speed'] or s['place']):
        previous=old_job/f"del-{s['previous']:03}.mp4"
        length=round(s['end']-s['start'],3)
        _,prior=probe(previous)
        if abs(float(prior['duration'])-length)<.005:
            os.link(previous,ready)
            print(f'Återbruk {n+1}/{len(plan)}',flush=True)
            return
    source=clips[s['index']]
    duration=s['end']-s['start']
    original=pathlib.Path(source['file'])
    proxy=original.with_suffix('.LRF')
    input_file=proxy if preview and gps.get('projectSchema') != 1 and proxy.is_file() else original
    args=['-v','error','-xerror','-nostdin','-y','-ss',s['start'],'-threads',2 if preview else 4,'-i',input_file,
          '-t',round(duration,3),'-map','0:V:0','-map','0:a:0' if source.get('audio',True) else '1:a:0','-map_metadata','-1','-map_chapters','-1','-tag:v',tag]
    if not source.get('audio',True):
        insert=args.index('-t')
        args[insert:insert]=['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']
    if burn or preview:
        filters=[]
        if s.get('rotation'):filters.append(s['rotation'])
        filters.extend([f'scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2',f'pad={width}:{height}:(ow-iw)/2:(oh-ih)/2'] if preview or os.environ.get('BRA_GRUS_JOB') or abs(next((x.get('rotation',0) for x in source['video'].get('side_data_list',[]) if 'rotation' in x),0))==90 else [])
        filters.extend(['setsar=1',f'fps={fps}'])
        text=subtitle(s,n,job)
        if text:filters.append('ass='+text)
        fade_in,fade_out=fade_edges(plan,n)
        audio_filters=['apad']
        if fade_in:audio_filters.append('afade=t=in:d=0.035')
        if fade_out:audio_filters.append(f'afade=t=out:st={duration-.045}:d=0.045')
        codec=['-c:v','libx264','-preset','ultrafast','-crf',24,'-threads',2,'-pix_fmt','yuv420p'] if preview else [
                     '-c:v','libx265','-preset','ultrafast','-crf',19,
                     '-maxrate','95M','-bufsize','190M','-pix_fmt','yuv420p10le','-x265-params',
                     'pools=4:frame-threads=3:bframes=0:rc-lookahead=5:log-level=error','-color_range','tv','-colorspace','bt709',
                     '-color_trc','bt709','-color_primaries','bt709','-chroma_sample_location','left']
        args.extend(['-filter_threads',1,'-vf',','.join(filters),*codec,
                     '-af',','.join(audio_filters),
                     '-c:a','aac','-b:a','192k','-ac','2','-ar','48000'])
    else:
        args.extend(['-c','copy','-avoid_negative_ts','disabled'])
    tool('ffmpeg',[*args,pending])
    _,video=probe(pending)
    assert abs(int(video['nb_frames'])-round(fps*duration))<=(1 if preview else 0),(n,video.get('nb_frames'),duration)
    pending.rename(ready)
    print(f'Klar {n+1}/{len(plan)}',flush=True)

if target.exists():
    raise FileExistsError(target)
print(f'{len(plan)} klipp, {total} sekunder, GPS: {gps["summary"]}, videokodning: {burn}',flush=True)
with cf.ThreadPoolExecutor(2) as pool:
    list(pool.map(render,enumerate(plan)))

manifest=job/'delar.txt'
manifest.write_text(''.join(f"file del-{i:03}.mp4\nduration {s['end']-s['start']}\n" for i,s in enumerate(plan)))
pending=job/'Alperna V3.0.partial.mp4'
cues=json.loads((work/'cues.json').read_text())
inputs=[]
filters=[]
duck=[]
for n,cue in enumerate(cues,1):
    start,length,bpm=cue[:3]
    music_id=cue[3] if len(cue)>3 else n
    inputs.extend(['-i',source_work/f'music-{music_id}.wav'])
    filters.append(f'[{n}:a]aresample=48000,volume=0.91,adelay={start*1000}:all=1[m{n}]')
    duck.append(f'max(0,min(1,min((t-{start})/2.5,({start+length}-t)/4)))')
amount='+'.join(duck) or '0'
filters.insert(0,"[0:a]aresample=async=1:first_pts=0,highpass=f=75,bass=g=-3:f=180,"
                 "dynaudnorm=f=500:g=15:m=1.8:p=0.86:r=0.13:t=0.005,"
                 f"volume='0.82-0.30*({amount})':eval=frame[cam]")
filters.append('[cam]'+''.join(f'[m{n}]' for n in range(1,len(cues)+1))+
               f'amix=inputs={len(cues)+1}:duration=first:dropout_transition=0:normalize=0,'
               'alimiter=limit=0.9:level=0:latency=1[a]')
chapters=json.loads((work/'chapters.json').read_text())
chapter_metadata=job/'kapitel.txt'
rows=[';FFMETADATA1']
for (start,name),(end,_) in zip(chapters,[*chapters[1:],(total,'')]):
    rows.extend(['[CHAPTER]','TIMEBASE=1/1000',f'START={round(start*1000)}',f'END={round(end*1000)}',f'title={name}'])
chapter_metadata.write_text(chr(10).join(rows)+chr(10))
print('Sätter ihop slutfilmen och mixar ljudet.',flush=True)
tool('ffmpeg',['-v','error','-xerror','-nostdin','-y','-f','concat','-safe','1','-i',manifest,*inputs,'-f','ffmetadata','-i',chapter_metadata,'-map_chapters',len(cues)+1,
              '-filter_complex',';'.join(filters),'-map','0:v:0','-map','[a]','-c:v','copy','-tag:v',tag,
              '-c:a','aac','-b:a','192k','-t',round(total,3),'-moov_size',16777216,'-progress',work/'export.progress',pending])
data,video=probe(pending)
audio=next(a for a in data['streams'] if a['codec_type']=='audio')
assert (video['codec_tag_string'],video['width'],video['height'],video['pix_fmt'],video['r_frame_rate'])==(tag,width,height,'yuv420p' if preview else 'yuv420p10le',f'{fps}/1')
assert abs(int(video['nb_frames'])-round(fps*total))<=(len(plan) if preview else 2) and audio['channels']==2
assert abs(float(data['format']['duration'])-total)<.25
checkpoints=[1,total-4,*[cue[0]+3 for cue in cues]]
for scene in ('Gardasjöns tunnlar och trånga klipppassager','sammanhängande bergtunnlar','grusvägen efter tunnlarna','toppstation'):
    representative=next((x for x in plan if x['scene']==scene),None)
    if representative:checkpoints.append(representative['filmTime']+5)
for s in plan:
    if s['place'] and 'place' not in locals():
        place=s['filmTime']+s.get('placeAt',.25)+.6
        checkpoints.append(place)
    if s['speed'] and 'meter' not in locals():
        meter=s['filmTime']+(s['speed'][0]['from']+s['speed'][0]['to'])/2
        checkpoints.append(meter)
    if 'red' not in locals():
        red_points=[p for p in s['speed'] if p.get('red')]
        if red_points:
            first=red_points[0]
            red=s['filmTime']+(first['from']+first['to'])/2
            checkpoints.append(red)
for t in sorted(set(checkpoints)):
    if not 0<=t<total: continue
    tool('ffmpeg',['-v','error','-xerror','-ss',t,'-i',pending,'-t',1,'-map','0:v:0','-map','0:a:0','-f','null','-'])
for label in ('place','meter','red'):
    if label in locals():
        tool('ffmpeg',['-v','error','-xerror','-ss',locals()[label],'-i',pending,'-frames:v',1,
                       '-vf','scale=768:-2','-y',work/f'{label}-check.jpg'])
os.link(pending,target)
print(f'Verifierad {total} s: {target}',flush=True)
