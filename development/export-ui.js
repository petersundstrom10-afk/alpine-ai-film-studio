(()=>{
 let destination=null,defaultFolder='',choosing=false,loading=false,revision=null,projectBase=null;
 function draw(){
  $('exportFolder').textContent=(destination?'Vald mapp: ':'Standardmapp: ')+(destination?.folder||defaultFolder);
  const locked=choosing||loading||exportBusy;
  $('chooseExportFolder').disabled=locked;$('defaultExportFolder').disabled=locked;
  $('cancelExportDialog').disabled=locked;
  $('confirmExport').disabled=locked||!defaultFolder||['encoding','assembling','copying'].includes(exportState);
 }
 window.updateExportButtons=draw;
 $('exportFilm').onclick=async()=>{
  if(exportBusy||busy||choosing||loading||!api.state)return;
  destination=null;defaultFolder='';revision=api.state.revision;projectBase=api.base;loading=true;
  $('exportDialogStatus').textContent='Läser exportplats…';$('exportDialog').showModal();draw();
  try{const item=await api.request('/tidslinje/export');defaultFolder=item.defaultFolder;exportState=item.state;$('exportDialogStatus').textContent='';}
  catch(e){$('exportDialogStatus').textContent=e.message;}finally{loading=false;draw();}
 };
 $('chooseExportFolder').onclick=async()=>{
  if(choosing||exportBusy)return;choosing=true;draw();$('exportDialogStatus').textContent='Välj mapp i Macens mappväljare…';
  try{const choice=await api.request('/tidslinje/export',{method:'POST',body:{action:'chooseFolder'}});if(!choice.cancelled)destination=choice;$('exportDialogStatus').textContent=choice.cancelled?'Mappvalet avbröts. Tidigare val är kvar.':'';}
  catch(e){$('exportDialogStatus').textContent=e.message;}finally{choosing=false;draw();}
 };
 $('defaultExportFolder').onclick=()=>{destination=null;draw();};
 $('cancelExportDialog').onclick=()=>{if(!exportBusy&&!choosing&&!loading)$('exportDialog').close();};
 $('exportDialog').addEventListener('cancel',e=>{if(exportBusy||choosing||loading)e.preventDefault();});
 $('confirmExport').onclick=async()=>{
  if(exportBusy||choosing||loading)return;
  if(api.base!==projectBase){$('exportDialogStatus').textContent='Projektet har ändrats. Öppna exporten igen.';return;}
  exportBusy=true;controls();draw();$('exportDialogStatus').textContent='Förbereder export…';
  try{await api.request('/tidslinje/export',{method:'POST',body:{revision,...(destination?{destinationToken:destination.token}:{})}});$('exportDialog').close();await refreshExport();}
  catch(e){$('exportDialogStatus').textContent=e.message;}finally{exportBusy=false;controls();draw();}
 };
})();
