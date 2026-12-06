(()=>{
 let loaded=false,dirty=false,saving=false,expected='',catalog={revision:0,templates:[]};

 let choices=[],selected='',drafts=new Map();
 function cache(){drafts.set(selected,{name:$('templateName').value,text:$('templateText').value});}
 function list(){choices=[...catalog.templates];$('registerTemplate').innerHTML=''+choices.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('');$('registerTemplate').value=selected;}
 function choose(id){selected=id;const item=drafts.get(id)||choices.find(t=>t.id===id)||{name:'',text:''};$('templateName').value=item.name;$('templateText').value=item.text;$('registerTemplate').value=id;$('templateStatus').textContent=id?'Profilen är öppnad. Du kan ändra och spara den.':'Skriv ett namn och instruktioner för den nya profilen.';}
 function changed(){dirty=true;$('registerStatus').textContent='Osparade ändringar för filmen.';}
 $('registerBase').oninput=changed;$('registerAddition').oninput=changed;
 $('templateName').oninput=$('templateText').oninput=()=>{cache();$('templateStatus').textContent='Osparat profilutkast. Sparas inte i filmen automatiskt.';};
 $('registerTemplate').onchange=()=>{cache();choose($('registerTemplate').value);};
 $('newTemplate').onclick=()=>{cache();drafts.delete('');choose('');$('templateName').focus();};
 async function open(){ $('registerDialog').showModal();if(loaded)return;$('registerStatus').textContent='Läser sparade instruktioner…';try{
  const text=await api.readInstructions(),profile=await api.request('/register/profil');catalog=await api.request('/register/mallar');expected=text;$('instructions').value=text;
  $('registerBase').value=profile?.base||'';$('registerAddition').value=profile?.addition??text;list();choose(catalog.templates.find(t=>t.text===profile?.base)?.id||'');loaded=true;$('saveInstructions').disabled=false;$('registerStatus').textContent='Filmens sparade instruktioner är inlästa.';
 }catch(e){$('registerStatus').textContent=e.message;}}
 async function save(){if(!loaded)throw Error('Öppna Klippregister och kontrollera instruktionerna först.');if(saving)throw Error('Registret sparas redan.');saving=true;try{const result=await api.request('/register/profil',{method:'PUT',body:{base:$('registerBase').value,addition:$('registerAddition').value,expected}});expected=result.instructions;api.instructions=expected;$('instructions').value=expected;dirty=false;$('registerStatus').textContent='Instruktionerna är sparade för denna film.';}finally{saving=false;}}
 $('openRegister').onclick=open;$('closeRegister').onclick=()=>$('registerDialog').close();
 $('useTemplate').onclick=()=>{if(!$('templateText').value.trim()){$('templateStatus').textContent='Skriv profilens instruktioner först.';return;}$('registerBase').value=$('templateText').value;changed();$('registerStatus').textContent='Profilen '+$('templateName').value+' är kopierad till filmen. Projektets tillägg är kvar. Spara instruktionerna för filmen.';};
 $('saveInstructions').onclick=async()=>{try{await save();}catch(e){$('registerStatus').textContent=e.message;}};
 async function saveProfile(){if(saving||!loaded)return;saving=true;const id=catalog.templates.some(t=>t.id===selected)?selected:undefined;try{
  catalog=await api.request('/register/mallar',{method:'PUT',body:{revision:catalog.revision,...(id?{id}:{}),name:$('templateName').value,text:$('templateText').value}});
  const saved=id?catalog.templates.find(t=>t.id===id):catalog.templates.at(-1);drafts.delete(selected);selected=saved.id;list();choose(selected);$('templateStatus').textContent='Profilen ”'+saved.name+'” är sparad. '+catalog.templates.length+' egna profiler finns i registret. Filmens instruktioner är oförändrade.';
 }catch(e){$('templateStatus').textContent=e.message;}finally{saving=false;}}
 $('saveTemplate').onclick=()=>saveProfile();
 window.ensureRegisterSaved=async()=>{if(dirty)await save();if(!$('instructions').value.trim())throw Error('Öppna Klippregister och spara instruktioner först.');};
})();
