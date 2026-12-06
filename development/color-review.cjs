'use strict';
// Pure interval comparison; no inference from filenames or missing AI evidence.
module.exports=function colorReview(clips,review){
 const records=review?.records||[],segments=[];
 const metrics={raw:0,current:0,analyzed:0,aiKept:0,aiOmitted:0,restored:0,removed:0,unassessed:0};
 for(const c of clips){
  const refs=records.filter(r=>r.sourceId===c.sourceId&&r.mediaIndex===c.mediaIndex&&r.sourceKey===c.sourceKey);
  const points=[c.first,c.last,c.from,c.to];for(const r of refs)points.push(r.first,r.last,r.from,r.to);
  const bounds=[...new Set(points.map(x=>Math.round(x*25)/25).filter(x=>x>=c.first&&x<=c.last))].sort((a,b)=>a-b);
  for(let i=1;i<bounds.length;i++){
   const from=bounds[i-1],to=bounds[i],mid=(from+to)/2,len=to-from;if(len<.001)continue;
   const r=refs.find(r=>mid>=r.first&&mid<r.last),kept=!c.omit&&mid>=c.from&&mid<c.to;
   const aiKept=r?!r.omit&&mid>=r.from&&mid<r.to:null;
   const color=r?(kept!==aiKept?'manual':aiKept?'kept':'omitted'):'unknown';
   const label=color==='manual'?(kept?'Du har återställt':'Du har valt bort'):color==='kept'?'AI behöll':color==='omitted'?'AI valde bort':'Ej bedömt i senaste AI-körningen';
   segments.push({id:c.id,sourceId:c.sourceId,mediaIndex:c.mediaIndex,sourceKey:c.sourceKey,sourceStart:c.sourceStart,from,to,time:metrics.raw,kept,aiKept,color,label,reason:r?.reason||'',observations:r?.observations||'',scene:c.scene||''});
   metrics.raw+=len;if(kept)metrics.current+=len;
   if(r){metrics.analyzed+=len;metrics[aiKept?'aiKept':'aiOmitted']+=len;if(kept&&!aiKept)metrics.restored+=len;if(!kept&&aiKept)metrics.removed+=len;}else metrics.unassessed+=len;
  }
 }
 for(const key of Object.keys(metrics))metrics[key]=Math.round(metrics[key]*25)/25;
 return {segments,metrics,targetSeconds:review?.targetSeconds??null,aiRevision:review?.revision??null};
};
