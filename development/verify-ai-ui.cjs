const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/ui.js','utf8'),nodes=new Map(),calls=[];
const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',disabled:false,hidden:false});return nodes.get(id);};
let fail=false;
const ctx=vm.createContext({$,window:{},pausePlayback(){},controls(){},render(){},say(){},api:{state:{revision:12,clips:[{id:1},{id:2},{id:3}]},saveInstructions:async text=>calls.push({instructions:text}),request:async(route,options)=>{calls.push({route,options});if(fail)throw Error('Testfel vid AI-start');return options?{state:'running'}:{state:'idle'};},refresh:async()=>{}},Number});
const lines=source.split('\n').filter(l=>l.startsWith('async function refreshAutoEdit')||l.startsWith("$('startAiCut')")||l.startsWith("$('cancelAiCut')"));
vm.runInContext("let busy=false,projectBusy=false,autoEditBusy=false,aiStartError='';\n"+lines.join('\n'),ctx);
(async()=>{
 $('instructions').value='Private fixture rules';$('aiMinutes').value='2';$('aiScope').value='sample';
 await $('startAiCut').onclick();const start=calls.find(c=>c.options?.method==='POST');
 assert.equal(start.route,'/dialog/autoklipp');assert.equal(start.options.body.revision,12);assert.equal(start.options.body.minutes,2);assert.equal(start.options.body.scope,'sample');assert.ok(calls.some(c=>c.instructions==='Private fixture rules'));
 $('aiScope').value='sample10';await $('startAiCut').onclick();assert.equal(calls.filter(c=>c.options?.method==='POST').at(-1).options.body.scope,'sample10');
 fail=true;await $('startAiCut').onclick();fail=false;await vm.runInContext('refreshAutoEdit()',ctx);assert.equal($('autoEditStatus').textContent,'Testfel vid AI-start');
 $('aiMinutes').value='0';const before=calls.length;await $('startAiCut').onclick();assert.equal(calls.length,before);assert.match($('autoEditStatus').textContent,/1 och 600/);
 const html=fs.readFileSync(__dirname+'/timeline.html','utf8');assert.match(html,/Starta AI-redigering/);assert.match(html,/id="aiMinutes"[^>]*value="60"/);assert.ok(html.includes('<option value="all">'));
 console.log('PASS AI UI uses current project/revision and saved directives, numeric target, sample scope, persistent startup error, invalid-duration guard, default 60; DOM and HTTP mocked.');
})().catch(e=>{console.error(e);process.exitCode=1;});
