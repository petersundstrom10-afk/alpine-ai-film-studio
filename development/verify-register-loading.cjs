const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/register-ui.js','utf8');
function fixture(){
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',disabled:false,showModal(){},close(){},focus(){}});return nodes.get(id);};
 const data={catalog:{revision:7,templates:[{id:'one',name:'Road test',text:'Fictional road rules'},{id:'two',name:'Snow test',text:'Fictional snow rules'}]},projectText:'Unchanged project instructions',profile:null,failInstructions:false,failProfile:false,failCatalog:false,writes:[]};
 const api={readInstructions:async()=>{if(data.failInstructions)throw Error('Project read failed');return data.projectText;},request:async(route,options)=>{
  if(route==='/register/mallar'){
   if(data.failCatalog)throw Error('Catalog read failed');
   if(!options)return structuredClone(data.catalog);
   const input=options.body;data.writes.push(input);if(input.revision!==data.catalog.revision)throw Object.assign(Error('Changed elsewhere'),{status:409});
   const item={id:input.id||'new-'+data.catalog.revision,name:input.name,text:input.text};const i=data.catalog.templates.findIndex(t=>t.id===item.id);if(i<0)data.catalog.templates.push(item);else data.catalog.templates[i]=item;data.catalog.revision++;return structuredClone(data.catalog);
  }
  if(data.failProfile)throw Error('Project profile read failed');return data.profile;
 }};
 const ctx={$,api,window:{},esc:String,busy:false};vm.createContext(ctx);vm.runInContext(source,ctx);return{$,data,ctx};
}
(async()=>{
 for(const failure of ['failInstructions','failProfile']){
  const {$,data}=fixture();data[failure]=true;await $('openRegister').onclick();assert.match($('registerTemplate').innerHTML,/Road test/);assert.match($('profileListStatus').textContent,/2 sparade/);assert.equal($('templateText').value,'Fictional road rules');assert.equal($('saveInstructions').disabled,true);assert.equal($('saveTemplate').disabled,false);assert.equal(data.writes.length,0);assert.match($('registerStatus').textContent,/kunde inte läsas/);
  $('templateText').value='Edited independently';$('templateText').oninput();await $('saveTemplate').onclick();assert.equal(data.catalog.templates[0].text,'Edited independently');assert.equal(data.projectText,'Unchanged project instructions');
 }
 const {$,data,ctx}=fixture();data.failCatalog=true;await $('openRegister').onclick();assert.match($('profileListStatus').textContent,/kunde inte läsas/);assert.equal($('saveTemplate').disabled,true);assert.equal($('saveInstructions').disabled,false);
 data.failCatalog=false;await $('reloadProfiles').onclick();assert.match($('profileListStatus').textContent,/2 sparade/);assert.equal($('saveTemplate').disabled,false);
 data.catalog.templates.push({id:'three',name:'Added elsewhere',text:'Other fictional rules'});data.catalog.revision++;await $('openRegister').onclick();assert.match($('profileListStatus').textContent,/3 sparade/);
 $('registerTemplate').value='two';$('registerTemplate').onchange();await $('openRegister').onclick();assert.equal($('registerTemplate').value,'two');
 $('templateText').value='Unsaved text';$('templateText').oninput();await $('reloadProfiles').onclick();assert.equal($('templateText').value,'Unsaved text');assert.match($('profileListStatus').textContent,/Osparade/);
 data.catalog.templates[1].text='Someone else changed it';data.catalog.revision++;await $('saveTemplate').onclick();assert.equal($('templateText').value,'Unsaved text');assert.match($('templateStatus').textContent,/separat kopia/);await $('saveTemplate').onclick();assert.equal(data.catalog.templates[1].text,'Someone else changed it');assert.equal(data.catalog.templates.at(-1).text,'Unsaved text');
 data.failCatalog=true;await $('reloadProfiles').onclick();assert.equal($('saveTemplate').disabled,true);assert.match($('profileListStatus').textContent,/Tidigare hämtad lista/);ctx.busy=true;ctx.window.updateRegisterButtons();assert.equal($('reloadProfiles').disabled,true);
 const other=fixture();other.data.catalog={revision:0,templates:[]};await other.$('openRegister').onclick();assert.match(other.$('profileListStatus').textContent,/Inga sparade profiler/);assert.equal(other.data.writes.length,0);
 other.data.catalog={revision:1,templates:[null]};await other.$('reloadProfiles').onclick();assert.match(other.$('profileListStatus').textContent,/oväntat format/);assert.equal(other.$('saveTemplate').disabled,true);
 console.log('PASS profile loading: shared profiles survive either project-read failure; independent edits; catalog error versus empty; retry/reopen refresh; drafts preserved; stale save becomes explicit separate copy; corrupt catalog blocked. Synthetic data only, no live private register touched.');
})().catch(e=>{console.error(e);process.exitCode=1;});
