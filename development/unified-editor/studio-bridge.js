(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.BraGrusBridge=factory();})(globalThis,()=>{
'use strict';
class StudioBridge {
 constructor({base,fetch:fetcher=globalThis.fetch,href=globalThis.location?.href}={}) {
  const here=new URL(href||'http://localhost/');
  const endpoint=new URL(base||here.pathname.replace(/\/(tidslinje|dialog|granskning)\/?$/,''),here);
  if(endpoint.origin!==here.origin)throw Error('Anslutningen måste vara till samma program.');
  this.base=endpoint.pathname.replace(/\/$/,'');this.fetch=fetcher.bind(globalThis);this.state=null;this.instructions='';this.selectedClipId=undefined;
 }
 async request(route,{method='GET',body,text=false}={}) {
  const options={method,cache:'no-store',credentials:'same-origin'};
  if(body!==undefined){options.headers={'Content-Type':text?'text/plain; charset=utf-8':'application/json'};options.body=text?body:JSON.stringify(body);}
  const response=await this.fetch(this.base+route,options);
  const raw=await response.text();let data;
  try{data=raw?JSON.parse(raw):null;}catch{data=raw;}
  if(!response.ok){const error=new Error(data?.error||'Programmet svarade med fel '+response.status+'.');error.status=response.status;throw error;}
  return data;
 }
 adopt(data){if(!data||!Number.isInteger(data.revision)||!Array.isArray(data.clips)||!Number.isFinite(data.duration))throw Error('Programmet gav en ogiltig tidslinje.');this.state=data;if(!data.clips.some(c=>c.id===this.selectedClipId))this.selectedClipId=undefined;return data;}
 async refresh(){return this.adopt(await this.request('/tidslinje/data'));}
 select(id){if(id===undefined){this.selectedClipId=undefined;return;}if(!this.state?.clips.some(c=>c.id===id))throw Error('Markera ett klipp som finns i tidslinjen.');this.selectedClipId=id;}
 async mutate(input){if(!this.state)throw Error('Läs tidslinjen först.');const revision=this.state.revision;try{return this.adopt(await this.request('/tidslinje/data',{method:'PUT',body:{...input,revision}}));}catch(error){if(error.status===409){await this.refresh();error.message='Tidslinjen uppdaterades av en annan ändring. Den senaste versionen är nu inläst; försök igen.';}throw error;}}
 trim(id,from,to){const c=this.state?.clips.find(c=>c.id===id);if(!c)throw Error('Klippet finns inte.');return this.mutate({id,from,to,omit:c.omit});}
 omit(id,omit=true){const c=this.state?.clips.find(c=>c.id===id);if(!c)throw Error('Klippet finns inte.');return this.mutate({id,from:c.from,to:c.to,omit});}
 move(id,beforeId=null){return this.mutate({id,move:beforeId});}
 split(id,filmTime){const c=this.state?.clips.find(c=>c.id===id);if(!c||c.omit)throw Error('Markera ett synligt klipp.');return this.mutate({id,split:c.from+filmTime-c.time});}
 history(action){if(!['undo','redo'].includes(action))throw Error('Okänd historikåtgärd.');return this.mutate({history:action});}
 async readInstructions(){const data=await this.request('/register');if(typeof data?.instructions!=='string')throw Error('Redigeringsvillkoren kunde inte läsas.');this.instructions=data.instructions;return this.instructions;}
 async saveInstructions(text){if(typeof text!=='string'||text.length>8000)throw Error('Villkoren får innehålla högst 8 000 tecken.');await this.request('/register',{method:'PUT',body:text,text:true});return this.readInstructions();}
 messages(){return this.request('/dialog/meddelanden');}
 async chat(text){if(!this.state)await this.refresh();await this.readInstructions();const body={text,instructions:this.instructions,timelineRevision:this.state.revision};if(this.selectedClipId!==undefined)body.selectedClipId=this.selectedClipId;return this.request('/dialog/meddelanden',{method:'POST',body});}
}
return StudioBridge;
});

