const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const nodes=new Map(),calls=[];const $=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',disabled:false,open:false,showModal(){this.open=true;},close(){this.open=false;},addEventListener(){}});return nodes.get(id);};
let choice={folder:'/External/Films',token:'chosen'},failure=false;
const context=vm.createContext({$,window:{},controls(){},refreshExport:async()=>{},api:{base:'/project-A',state:{revision:7},request:async(route,options)=>{calls.push(options);if(!options)return {state:'idle',defaultFolder:'/Project/Export'};if(options.body.action==='chooseFolder')return choice;if(failure)throw Error('Disk unavailable');return {state:'encoding'};}}});
vm.runInContext("let exportBusy=false,busy=false,exportState='idle';"+fs.readFileSync(__dirname+'/export-ui.js','utf8'),context);
(async()=>{
 await $('exportFilm').onclick();assert.equal($('exportDialog').open,true);assert.match($('exportFolder').textContent,/Project\/Export/);assert.equal(calls.filter(x=>x?.body?.revision).length,0);
 await $('chooseExportFolder').onclick();assert.match($('exportFolder').textContent,/External\/Films/);choice={cancelled:true};await $('chooseExportFolder').onclick();assert.match($('exportFolder').textContent,/External\/Films/);
 await $('confirmExport').onclick();assert.equal(calls.at(-1).body.destinationToken,'chosen');assert.equal(calls.at(-1).body.revision,7);assert.equal($('exportDialog').open,false);
 await $('exportFilm').onclick();failure=true;await $('confirmExport').onclick();assert.equal($('exportDialog').open,true);assert.match($('exportDialogStatus').textContent,/Disk unavailable/);assert.equal(calls.at(-1).body.destinationToken,undefined);
 $('cancelExportDialog').onclick();assert.equal($('exportDialog').open,false);
 await $('exportFilm').onclick();context.api.base='/project-B';const count=calls.length;await $('confirmExport').onclick();assert.equal(calls.length,count);assert.match($('exportDialogStatus').textContent,/Projektet har ändrats/);
 console.log('PASS export dialog choice, cancellation, explicit start, selected revision, error visibility, default destination and project-switch guard. DOM/API mocked.');
})().catch(e=>{console.error(e);process.exitCode=1;});
