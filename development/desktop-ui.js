(()=>{
 const button=document.getElementById('createDesktopIcon'),status=document.getElementById('desktopIconStatus');
 button.onclick=async()=>{
  if(button.disabled)return;
  button.disabled=true;status.textContent='Skapar skrivbordsikonen…';
  try{const result=await api.request('/skrivbord/skapa',{method:'POST'});status.textContent=result.message;}
  catch(e){status.textContent=e.message;}
  finally{button.disabled=false;}
 };
})();
