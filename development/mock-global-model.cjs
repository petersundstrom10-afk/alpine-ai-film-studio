'use strict';
// Test-only text model, no inference or network traffic.
module.exports=function globalReply(prompt){
 if(prompt.startsWith('HELHETSURVAL_GRUPPERING')){
  const rows=JSON.parse(prompt.split('\nKLIPP_JSON\n')[1].split('\nRätta föregående svar:')[0]);
  return {assignments:rows.map(r=>({id:r.id,theme:'syntetiskt test',priority:1,reason:'Synthetic comparison'}))};
 }
 if(prompt.startsWith('HELHETSURVAL_TIDSPLAN')){
  const groups=JSON.parse(prompt.split('\nGRUPPER_JSON\n')[1].split('\nRätta föregående svar:')[0]);
  return {summary:'Synthetic global plan',themes:groups.map(g=>({theme:g.theme,weight:1,reason:'Synthetic allocation'}))};
 }
 throw Error('Unexpected non-image model request');
};
