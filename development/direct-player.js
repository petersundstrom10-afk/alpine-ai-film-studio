(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.DirectTimelinePlayer=factory();})(globalThis,()=>{
'use strict';
class DirectTimelinePlayer{
 constructor(video,{url,onTime=()=>{},onStatus=()=>{},onPlaying=()=>{},schedule=fn=>requestAnimationFrame(fn),cancel=id=>cancelAnimationFrame(id)}){
  Object.assign(this,{video,url,onTime,onStatus,onPlaying,schedule,cancel});this.spans=[];this.duration=0;this.head=0;this.wanted=false;this.enabled=false;this.pending=false;this.frame=null;this.generation=0;
  video.addEventListener('loadedmetadata',()=>{if(this.enabled)this.applySeek();});
  video.addEventListener('seeked',()=>{if(!this.enabled||video.readyState<1)return;if(this.pending){this.pending=false;this.onStatus('Direktvisning · originalbild och originalljud');if(this.wanted)this.resume();}});
  video.addEventListener('timeupdate',()=>this.tick());
  video.addEventListener('ended',()=>{if(this.enabled&&!this.pending&&this.wanted)this.advance();});
  video.addEventListener('error',()=>{if(this.enabled){this.pause();this.onStatus('Originalklippet kunde inte spelas. Kontrollera filmdisken. Du kan också välja Renderad förhandsfilm.');}});
 }
 static spans(state){const result=[];for(const c of state.clips.filter(c=>!c.omit)){const start=c.sourceStart+c.from,end=c.sourceStart+c.to,last=result.at(-1);if(last&&last.mediaIndex===c.mediaIndex&&last.sourceKey===c.sourceKey&&Math.abs(last.end-start)<.001){last.end=end;}else result.push({mediaIndex:c.mediaIndex,sourceKey:c.sourceKey,start,end,time:c.time});}return result;}
 setState(state,head=this.head){this.spans=DirectTimelinePlayer.spans(state);this.duration=state.duration;this.seek(head);}
 enable(){this.enabled=true;this.video.controls=false;}
 disable(){this.pause();this.enabled=false;this.pending=false;this.active=null;this.generation++;this.video.controls=true;}
 pause(){this.wanted=false;this.video.pause();if(this.frame!==null)this.cancel(this.frame);this.frame=null;this.onPlaying(false);}
 async resume(){const generation=this.generation;try{await this.video.play();if(!this.enabled||!this.wanted||generation!==this.generation)return;this.onPlaying(true);this.loop();}catch(e){if(!this.enabled||!this.wanted||generation!==this.generation)return;this.pause();this.onStatus('Klicka på Spela tidslinjen för att fortsätta.');}}
 play(){if(!this.enabled||!this.spans.length)return;this.wanted=true;if(this.head>=this.duration)this.seek(0);this.onPlaying(true);if(!this.pending)this.resume();}
 loop(){if(this.frame!==null||!this.wanted)return;this.frame=this.schedule(()=>{this.frame=null;this.tick();if(this.wanted)this.loop();});}
 seek(time){if(!this.enabled)return;this.head=Math.max(0,Math.min(time,this.duration));this.onTime(this.head);const span=this.spans.find(s=>this.head<s.time+s.end-s.start-.000001)||this.spans.at(-1);if(!span)return;
  const target=span.start+Math.min(this.head-span.time,Math.max(0,span.end-span.start-.04));
  const src=this.url(span.mediaIndex,span.sourceKey);if(!Number.isInteger(span.mediaIndex)){this.pause();this.onStatus('Klippets källinformation saknas. Öppna programmet igen efter uppdateringen.');return;}
  this.active=span;this.target=target;this.pending=true;this.generation++;this.video.pause();
  if(this.video.getAttribute('src')!==src){this.video.src=src;this.video.load();}else if(this.video.readyState>=1)this.applySeek();
 }
 applySeek(){if(!this.active||!this.pending)return;try{if(Math.abs(this.video.currentTime-this.target)<.005){this.pending=false;this.onStatus('Direktvisning · originalbild och originalljud');if(this.wanted)this.resume();}else this.video.currentTime=this.target;}catch(e){this.pause();this.onStatus('Kunde inte söka i originalklippet. Prova renderad förhandsfilm.');}}
 tick(){if(!this.enabled||this.pending||!this.active||!this.wanted||this.video.seeking)return;const t=this.video.currentTime;if(t>=this.active.end-.015){this.advance();return;}this.head=Math.min(this.duration,this.active.time+Math.max(0,t-this.active.start));this.onTime(this.head);}
 advance(){const next=this.active.time+this.active.end-this.active.start;if(next>=this.duration-.001){this.head=this.duration;this.onTime(this.head);this.pause();return;}this.seek(next);}
}
return DirectTimelinePlayer;
});
