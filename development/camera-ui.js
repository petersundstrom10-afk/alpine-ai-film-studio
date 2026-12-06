'use strict';
(()=>{
 let info=null,working=false,pending=false,rendered='',finished='',polling=false,localError='';
 const dlg=$('cameraDialog'),isWorking=s=>['discovering','copying','importing'].includes(s?.state);
 function controlsCamera(){
  const lock=working||pending;
  $('cameraSearch').disabled=lock||busy||autoEditBusy||projectBusy;
  $('cameraImport').disabled=lock||busy||autoEditBusy||projectBusy||!$('cameraFiles').querySelector('input:checked');
  $('cameraCancel').hidden=!working;$('cameraCancel').disabled=pending||info?.state==='importing';
  for(const id of ['cameraSelect','cameraTarget','cameraName','cameraMinutes','cameraAll','cameraNone'])$(id).disabled=lock;
  $('cameraFiles').querySelectorAll('input').forEach(e=>e.disabled=lock);
  if(working)for(const id of ['startAiCut','newProjectButton','loadMediaButton','saveProject','deleteProjectButton','exportFilm','undo','redo','split','remove'])$(id).disabled=true;
 }
 window.updateCameraButtons=controlsCamera;
 function showFiles(){
  const list=info?.catalogs?.find(c=>c.cameraId===$('cameraSelect').value);
  $('cameraFiles').innerHTML='';
  for(const file of list?.files||[]){
   const label=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');
   input.type='checkbox';input.value=file.id;input.checked=true;input.onchange=controlsCamera;
   text.textContent=file.name+' · '+new Date(file.created*1000).toLocaleString('sv-SE');label.append(input,text);$('cameraFiles').append(label);
  }
  $('cameraCount').textContent=(list?.files.length||0)+' filmfiler'+(list?.ignored?' · '+list.ignored+' andra eller ogiltiga filer visas inte.':'.');controlsCamera();
 }
 function paint(data){
  info=data;working=isWorking(data);
  $('cameraStatus').textContent=localError||data.message||'';$('cameraDestination').textContent='Filmerna sparas här: '+data.destination;
  $('cameraProgress').hidden=!['copying','importing'].includes(data.state);
  $('cameraProgress').max=Math.max(1,data.total||1);$('cameraProgress').value=data.done||0;
  $('cameraDetails').textContent=data.total?(data.done||0)+' av '+data.total+' filer'+(data.phase==='copying'&&data.totalBytes?' · '+Math.floor(100*data.bytes/data.totalBytes)+' % av aktuell fil':''):'';
  $('cameraErrors').textContent=[...(data.skipped||[]),...(data.result?.skipped||[])].map(e=>e.file+': '+e.reason).join('\n');
  const signature=JSON.stringify([data.cameras,data.catalogs]);
  if(signature!==rendered){const selected=$('cameraSelect').value;rendered=signature;$('cameraSelect').innerHTML='';for(const c of data.cameras||[]){const o=document.createElement('option');o.value=c.id;o.textContent=c.model+(data.cameras.length>1?' · '+c.id.slice(-4):'');$('cameraSelect').append(o);}if((data.cameras||[]).some(c=>c.id===selected))$('cameraSelect').value=selected;showFiles();}
  $('cameraOpen').hidden=data.state!=='done'||!data.result?.projectId;
  if(data.state==='done'&&finished!==data.jobId){finished=data.jobId;if(data.result.projectId===currentProjectId())api.refresh().then(()=>{render();say(data.message);}).catch(e=>{$('cameraStatus').textContent=e.message;});}
  controls();
 }
 async function refresh(){if(polling)return;polling=true;try{paint(await projectRequest('/gopro/status'));}catch(e){$('cameraStatus').textContent=e.message;}finally{polling=false;}}
 async function action(route,input){if(pending)return;pending=true;localError='';controlsCamera();try{paint(await projectRequest(route,input||{}));}catch(e){localError=e.message;$('cameraStatus').textContent=e.message;}finally{pending=false;controlsCamera();}}
 function targetChange(){$('cameraNew').hidden=$('cameraTarget').value!=='new';}
 $('openCamera').onclick=async()=>{pausePlayback();$('cameraExisting').disabled=!api.state;if(!api.state)$('cameraTarget').value='new';targetChange();dlg.showModal();await refresh();};
 $('closeCamera').onclick=()=>dlg.close();
 $('cameraSearch').onclick=()=>action('/gopro/sok');
 $('cameraSelect').onchange=showFiles;$('cameraTarget').onchange=targetChange;
 $('cameraAll').onclick=()=>{$('cameraFiles').querySelectorAll('input').forEach(e=>e.checked=true);controlsCamera();};
 $('cameraNone').onclick=()=>{$('cameraFiles').querySelectorAll('input').forEach(e=>e.checked=false);controlsCamera();};
 $('cameraCancel').onclick=()=>action('/gopro/avbryt');
 $('cameraImport').onclick=async()=>{
  if(working||pending)return;
  const ids=[...$('cameraFiles').querySelectorAll('input:checked')].map(e=>e.value);
  const target=$('cameraTarget').value==='new'?{mode:'new',name:$('cameraName').value,minutes:Number($('cameraMinutes').value)}:{mode:'existing',id:currentProjectId(),revision:api.state?.revision};
  if(target.mode==='new'&&(!target.name.trim()||!Number.isFinite(target.minutes)||target.minutes<1||target.minutes>600)){localError='Ange projektnamn och önskad längd (1–600 minuter).';$('cameraStatus').textContent=localError;return;}
  await action('/gopro/import',{cameraId:$('cameraSelect').value,ids,target});
 };
 $('cameraOpen').onclick=()=>{const id=info?.result?.projectId;if(id)location.href=projectBase+(id==='legacy'?'':'/p/'+id);};
 setInterval(()=>{if(dlg.open||working)refresh();},1500);
 refresh();
})();
