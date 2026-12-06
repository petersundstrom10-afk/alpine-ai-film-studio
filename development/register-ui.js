(()=>{
 let loaded=false,dirty=false,saving=false,expected='',catalog={revision:0,templates:[]};
 const starters=[['Adventure','Prioritera varierande landskap, kurviga vägar och resans miljöer. Bevara ordningen och undvik upprepade transportsträckor.'],['Enduro','Prioritera varierande terräng, tekniska partier och tydliga körsekvenser. Bevara sammanhang och undvik långa upprepningar.'],['Skidåkning','Prioritera varierande åkning, fjällmiljöer och tydliga sekvenser. Korta väntan och upprepningar.'],['Bilkörning','Prioritera intressanta vägar, miljöer och variation. Korta stillastående och monotona transportsträckor.'],['Sol & bad','Prioritera miljöer, aktiviteter och variation. Skapa ett lugnt flöde och korta upprepningar.']].map(([name,text],i)=>({id:'starter-'+i,name,text}));
 let choices=[];
 function list(){choices=[...catalog.templates,...starters];$('registerTemplate').innerHTML=choices.map((t,i)=>'<option value="'+i+'">'+esc(t.name)+(t.id.startsWith('starter-')?' · förslag':'')+'</option>').join('');}
 function changed(){dirty=true;$('registerStatus').textContent='Osparade ändringar. Spara instruktionerna innan du startar AI.';}
 $('registerBase').oninput=changed;$('registerAddition').oninput=changed;
 async function open(){ $('registerDialog').showModal();if(loaded)return;$('registerStatus').textContent='Läser sparade instruktioner…';try{
  const text=await api.readInstructions(),profile=await api.request('/register/profil');catalog=await api.request('/register/mallar');expected=text;$('instructions').value=text;
  $('registerBase').value=profile?.base||'';$('registerAddition').value=profile?.addition??text;list();loaded=true;$('saveInstructions').disabled=false;$('registerStatus').textContent='Sparade instruktioner inlästa. Befintliga instruktioner finns kvar i projektets tillägg.';
 }catch(e){$('registerStatus').textContent=e.message;}}
 async function save(){if(!loaded)throw Error('Öppna Klippregister och kontrollera instruktionerna först.');if(saving)throw Error('Instruktionerna sparas redan.');saving=true;try{const result=await api.request('/register/profil',{method:'PUT',body:{base:$('registerBase').value,addition:$('registerAddition').value,expected}});expected=result.instructions;api.instructions=expected;$('instructions').value=expected;dirty=false;$('registerStatus').textContent='Instruktionerna är sparade för denna film.';}finally{saving=false;}}
 $('openRegister').onclick=open;$('closeRegister').onclick=()=>$('registerDialog').close();
 $('useTemplate').onclick=()=>{const t=choices[Number($('registerTemplate').value)];if(t){$('registerBase').value=t.text;$('templateName').value=t.name;changed();}};
 $('saveInstructions').onclick=async()=>{try{await save();}catch(e){$('registerStatus').textContent=e.message;}};
 $('saveTemplate').onclick=async()=>{if(saving)return;saving=true;try{catalog=await api.request('/register/mallar',{method:'PUT',body:{revision:catalog.revision,name:$('templateName').value,text:$('registerBase').value}});list();$('registerStatus').textContent='Mallen är sparad gemensamt. Spara även instruktionerna för filmen om du har ändrat dem.';}catch(e){$('registerStatus').textContent=e.message;}finally{saving=false;}};
 window.ensureRegisterSaved=async()=>{if(dirty)await save();if(!$('instructions').value.trim())throw Error('Öppna Klippregister och spara instruktioner först.');};
})();
