(()=>{
 let loaded=false,catalogLoaded=false,dirty=false,saving=false,reading=false,expected='',catalog={revision:0,templates:[]};
 let choices=[],selected='',drafts=new Map();
 function cache(){const value={name:$('templateName').value,text:$('templateText').value},original=choices.find(t=>t.id===selected)||{name:'',text:''};if(value.name===original.name&&value.text===original.text)drafts.delete(selected);else drafts.set(selected,value);}
 function list(){choices=[...catalog.templates];$('registerTemplate').innerHTML=choices.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('');$('registerTemplate').value=selected;}
 function choose(id){selected=id;const item=drafts.get(id)||choices.find(t=>t.id===id)||{name:'',text:''};$('templateName').value=item.name;$('templateText').value=item.text;$('registerTemplate').value=id;$('templateStatus').textContent=id?'Profilen är öppnad. Du kan ändra och spara den.':'Skriv ett namn och instruktioner för den nya profilen.';}
 function changed(){dirty=true;$('registerStatus').textContent='Osparade ändringar för filmen.';}
 window.updateRegisterButtons=()=>{const blocked=saving||reading||busy;$('saveTemplate').disabled=blocked||!catalogLoaded;$('newTemplate').disabled=blocked||!catalogLoaded;$('reloadProfiles').disabled=blocked;$('useTemplate').disabled=blocked||!catalogLoaded||!loaded;$('saveInstructions').disabled=blocked||!loaded;};
 function controls(){window.updateRegisterButtons();}
 function validate(value){if(!value||!Number.isInteger(value.revision)||value.revision<0||!Array.isArray(value.templates)||value.templates.length>100||value.templates.some(t=>!t||typeof t.id!=='string'||!t.id||typeof t.name!=='string'||typeof t.text!=='string')||new Set(value.templates.map(t=>t.id)).size!==value.templates.length)throw Error('Registerfilen har ett oväntat format. Inget har ändrats.');return value;}
 $('registerBase').oninput=changed;$('registerAddition').oninput=changed;
 $('templateName').oninput=$('templateText').oninput=()=>{cache();$('templateStatus').textContent='Osparat profilutkast. Sparas inte i filmen automatiskt.';};
 $('registerTemplate').onchange=()=>{cache();choose($('registerTemplate').value);};
 $('newTemplate').onclick=()=>{cache();drafts.delete('');choose('');$('templateName').focus();};
 async function readCatalog(){
  if(drafts.size){$('profileListStatus').textContent='Osparade profiländringar behålls. Spara dem innan du läser om listan.';return;}
  $('profileListStatus').textContent='Läser sparade profiler…';
  try{const next=validate(await api.request('/register/mallar'));catalog=next;catalogLoaded=true;list();choose(choices.some(t=>t.id===selected)?selected:choices.find(t=>t.text===$('registerBase').value)?.id||choices[0]?.id||'');$('profileListStatus').textContent=choices.length?choices.length+' sparade profiler är inlästa.':'Inga sparade profiler hittades i den här programinstallationen. Om du tidigare hade profiler: kontrollera att rätt programkopia är öppnad.';}
  catch(e){catalogLoaded=false;$('profileListStatus').textContent='Profilerna kunde inte läsas: '+e.message+(choices.length?' Tidigare hämtad lista visas.':'');}
 }
 async function readProject(){
  if(loaded)return;
  $('registerStatus').textContent='Läser filmens instruktioner…';
  const [textResult,profileResult]=await Promise.allSettled([api.readInstructions(),api.request('/register/profil')]);
  if(textResult.status==='fulfilled'){const text=textResult.value;expected=text;$('instructions').value=text;$('registerAddition').value=text;}
  if(textResult.status==='rejected'||profileResult.status==='rejected'){$('registerStatus').textContent='Filmens instruktioner kunde inte läsas: '+(textResult.reason||profileResult.reason).message+'. Sparade profiler läses separat.';return;}
  const text=textResult.value,profile=profileResult.value;
  if(profile!==null&&(!profile||typeof profile.base!=='string'||typeof profile.addition!=='string')){$('registerStatus').textContent='Filmens profil har ett oväntat format. Sparade profiler läses separat.';return;}
  $('registerBase').value=profile?.base||'';$('registerAddition').value=profile?.addition??text;loaded=true;$('registerStatus').textContent='Filmens sparade instruktioner är inlästa.';
 }
 async function open(){ $('registerDialog').showModal();if(reading||saving)return;reading=true;controls();const projectWasLoaded=loaded;try{
  // Shared profiles stay available even when project instructions fail to load.
  await Promise.all([readProject(),readCatalog()]);
  if(!projectWasLoaded&&!drafts.size&&loaded&&catalogLoaded){const match=choices.find(t=>t.text===$('registerBase').value);if(match)choose(match.id);}
 }finally{reading=false;controls();}}
 async function save(){if(!loaded)throw Error('Filmens instruktioner måste kunna läsas innan de kan sparas.');if(saving)throw Error('Registret sparas redan.');saving=true;controls();try{const result=await api.request('/register/profil',{method:'PUT',body:{base:$('registerBase').value,addition:$('registerAddition').value,expected}});expected=result.instructions;api.instructions=expected;$('instructions').value=expected;dirty=false;$('registerStatus').textContent='Instruktionerna är sparade för denna film.';}finally{saving=false;controls();}}
 $('openRegister').onclick=open;$('closeRegister').onclick=()=>$('registerDialog').close();
 $('reloadProfiles').onclick=async()=>{if(reading||saving)return;reading=true;controls();try{await readCatalog();}finally{reading=false;controls();}};
 $('useTemplate').onclick=()=>{if(!loaded){$('registerStatus').textContent='Filmens instruktioner måste först kunna läsas.';return;}if(!$('templateText').value.trim()){$('templateStatus').textContent='Skriv profilens instruktioner först.';return;}$('registerBase').value=$('templateText').value;changed();$('registerStatus').textContent='Profilen '+$('templateName').value+' är kopierad till filmen. Projektets tillägg är kvar. Spara instruktionerna för filmen.';};
 $('saveInstructions').onclick=async()=>{try{await save();}catch(e){$('registerStatus').textContent=e.message;}};
 async function saveProfile(){if(saving||reading||!catalogLoaded)return;saving=true;controls();const id=catalog.templates.some(t=>t.id===selected)?selected:undefined;try{
  catalog=validate(await api.request('/register/mallar',{method:'PUT',body:{revision:catalog.revision,...(id?{id}:{}),name:$('templateName').value,text:$('templateText').value}}));
  const saved=id?catalog.templates.find(t=>t.id===id):catalog.templates.at(-1);drafts.delete(selected);selected=saved.id;list();choose(selected);$('profileListStatus').textContent=catalog.templates.length+' sparade profiler är inlästa.';$('templateStatus').textContent='Profilen ”'+saved.name+'” är sparad. Filmens instruktioner är oförändrade.';
  }catch(e){
  $('templateStatus').textContent=e.message;
  if(e.status===409){const draft={name:$('templateName').value,text:$('templateText').value},prior=selected;try{const next=validate(await api.request('/register/mallar'));catalog=next;drafts.delete(prior);list();choose('');$('templateName').value=draft.name;$('templateText').value=draft.text;cache();$('templateStatus').textContent='Registret ändrades i ett annat fönster. Ditt utkast finns kvar här. Spara profil skapar nu en separat kopia och bevarar den andra ändringen.';}catch(error){$('templateStatus').textContent='Ditt utkast finns kvar. Registret kunde inte läsas om: '+error.message;}}
 }finally{saving=false;controls();}}
 $('saveTemplate').onclick=()=>saveProfile();
 window.ensureRegisterSaved=async()=>{if(dirty)await save();if(!$('instructions').value.trim())throw Error('Öppna Klippregister och spara instruktioner först.');};
 controls();
})();
