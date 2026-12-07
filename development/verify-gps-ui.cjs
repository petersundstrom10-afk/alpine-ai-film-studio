const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const nodes=new Map(),events={};let requests=[],refreshes=0,renders=0;
const $=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',hidden:false,disabled:false,style:{},value:'80',showModal(){this.open=true;}});return nodes.get(id);};
const overlay={speed:[{from:0,to:2,speed:90}],place:'<Nära test>',placeAt:.25,placeUntil:3};
const context={$,window:{},document:{hidden:false},location:{protocol:'file:'},busy:false,autoEditBusy:false,projectBusy:false,mediaBusy:false,previewMode:'direct',head:1,setInterval(){},
 video:{readyState:1,seeking:false,getAttribute(){return '/source';},addEventListener(e,fn){events[e]=fn;}},
 api:{state:{revision:7,clips:[{time:0,from:0,to:5,gpsOverlay:overlay}]},async refresh(){refreshes++;},async request(route,opts){requests.push({route,opts});return{state:'ready',revision:8,message:'GPS klar',errors:[]};}},render(){renders++;}};
vm.createContext(context);vm.runInContext(fs.readFileSync(__dirname+'/gps-ui.js','utf8'),context);
context.window.paintGps();assert.equal($('gpsPlace').textContent,'<Nära test>');assert.equal($('gpsSpeed').textContent,'90 km/h GPS');assert.equal($('gpsOverlay').hidden,false);
context.head=4;events.timeupdate();assert.equal($('gpsSpeed').hidden,true);assert.equal($('gpsPlace').hidden,true);
context.previewMode='rendered';context.window.paintGps();assert.equal($('gpsOverlay').hidden,true);
context.previewMode='direct';context.head=1;context.window.colorDisplayState=()=>({});context.window.paintGps();assert.equal($('gpsOverlay').hidden,true);
context.window.colorDisplayState=()=>null;context.video.seeking=true;context.window.paintGps();assert.equal($('gpsOverlay').hidden,true);
context.video.seeking=false;
(async()=>{await $('scanGps').onclick();assert.equal(requests[0].route,'/tidslinje/gps');assert.equal(requests[0].opts.body.revision,7);assert.equal(requests[0].opts.body.threshold,80);assert.equal(refreshes,1);assert.equal(renders,1);
 const ui=fs.readFileSync(__dirname+'/ui.js','utf8'),signature=vm.createContext({});vm.runInContext(ui.slice(ui.indexOf('function previewSequence('),ui.indexOf("const video=$('video');")),signature);
 const a={sourceId:0,sourceStart:0,length:10,from:0,to:10};const sig=(clips,gpsVersion)=>signature.previewSequence({clips,gpsVersion});
 assert.equal(sig([a],'a'),sig([{...a,to:5},{...a,from:5}],'a'));assert.notEqual(sig([a],'a'),sig([a],'b'));
 console.log('PASS GPS UI: current project/revision, refresh, timed labels, no HTML injection, hide during seek/raw review/rendered preview, split keeps preview and GPS change invalidates it. DOM/HTTP simulated.');
})().catch(e=>{console.error(e);process.exitCode=1;});
