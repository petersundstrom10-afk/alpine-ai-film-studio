'use strict';
// Derived solely from camera GPS fixes. No model guesses or network lookups.
const finite=Number.isFinite;
const radians=x=>x*Math.PI/180;
function distance(a,b){
 const dlat=radians(b.lat-a.lat),dlon=radians(b.lon-a.lon);
 const h=Math.sin(dlat/2)**2+Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dlon/2)**2;
 return 6371*2*Math.atan2(Math.sqrt(Math.max(0,Math.min(1,h))),Math.sqrt(Math.max(0,1-h)));
}
function valid(f){return f&&finite(f.t)&&f.t>=0&&finite(f.lat)&&finite(f.lon)&&Math.abs(f.lat)<=90&&Math.abs(f.lon)<=180&&(f.lat!==0||f.lon!==0)&&finite(f.utc);}
function key(s){return JSON.stringify([s.index,s.sourceKey??null,s.start,s.end]);}
function prepare(fixes){return fixes.filter(valid).sort((a,b)=>a.t-b.t).filter((f,i,a)=>!i||f.t>a[i-1].t);}
function segment(s,fixes,places,{threshold=80}={}){
 if(!finite(threshold)||threshold<0||threshold>180)throw Error('Ogiltig hastighetsgräns.');
 const speed=[],inside=fixes.filter(f=>f.t>=s.start&&f.t<s.end);
 for(let i=1;i<fixes.length;i++){
  const a=fixes[i-1],b=fixes[i],dt=(b.utc-a.utc)/1000,mediaDt=b.t-a.t;
  if(a.t>=s.end)break;
  if(b.t<=s.start||dt<.7||dt>3||mediaDt<.7||mediaDt>3||Math.abs(dt-mediaDt)>.25)continue;
  const kph=distance(a,b)*3600/dt;
  if(!finite(kph)||kph<=threshold||kph>180)continue;
  speed.push({from:Math.max(s.start,a.t)-s.start,to:Math.min(s.end,b.t)-s.start,speed:Math.round(kph),display:String(Math.round(kph))});
 }
 const current=inside[0];let place=null;
 if(current){
  let best=2.5,name='';
  for(const p of places){if(!p||typeof p.name!=='string'||!finite(p.lat)||!finite(p.lon)||Math.abs(p.lat)>90||Math.abs(p.lon)>180)continue;if(Math.abs(p.lat-current.lat)>.025||Math.abs(p.lon-current.lon)>1)continue;const km=distance(current,p);if(km<best){best=km;name=p.name;}}
  const parts=[];if(name)parts.push('Nära '+name);
  if(finite(current.alt)&&current.alt>=-500&&current.alt<=10000)parts.push('GPS-höjd '+Math.round(current.alt)+' m');
  if(parts.length)place=parts.join(' · ');
 }
 // Keep captions within actual sampled coverage; never extrapolate across a GPS gap.
 let coverage=current?.t??s.start;
 if(current)for(const f of inside.slice(1)){if(f.t-coverage>3)break;coverage=f.t;}
 const placeAt=current?Math.max(.25,current.t-s.start):.25;
 const placeUntil=place?Math.min(s.end-s.start-.25,placeAt+5.8,coverage-s.start):0;
 return {speed,place:placeUntil>placeAt?place:null,placeAt,placeUntil,fixes:inside.length};
}
function trim(segment,from,to){
 const speed=(segment.speed||[]).flatMap(p=>{const a=Math.max(p.from,from),b=Math.min(p.to,to);return b>a?[{...p,from:a-from,to:b-from}]:[];});
 const begin=segment.placeAt??.25,end=segment.placeUntil??Math.min(segment.end-segment.start-.25,begin+5.8);
 const placeAt=Math.max(0,begin-from),placeUntil=Math.min(to-from,end-from);
 return {speed,place:segment.place&&placeUntil>placeAt?segment.place:null,placeAt,placeUntil};
}
module.exports={key,prepare,segment,trim,distance};
