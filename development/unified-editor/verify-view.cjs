const fs=require('node:fs/promises'),vm=require('node:vm'),assert=require('node:assert/strict'),os=require('node:os'),path=require('node:path'),{Readable}=require('node:stream');
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'view-test-'));try{
 await fs.mkdir(root+'/tmp/alperna-app-run',{recursive:true});let timeline=require('./timeline.cjs')(root);
 const call=async(method,body,origin='http://local')=>{let result;const req=Readable.from(body?[JSON.stringify(body)]:[]);Object.assign(req,{method,headers:{host:'local',origin}});await timeline.handle(req,(code,body)=>result={code,body},'/tidslinje/vy');return result;};
 assert.equal((await call('GET')).body,null);const view={scale:12,head:320,left:300};assert.equal((await call('PUT',view)).code,200);timeline=require('./timeline.cjs')(root);assert.deepEqual((await call('GET')).body,view);assert.equal((await call('PUT',view,'https://foreign')).code,403);assert.equal((await call('PUT',{...view,scale:0})).code,400);assert.deepEqual((await call('GET')).body,view);
 const el={scroll:{scrollLeft:900,clientWidth:500},zoom:{value:60},findHead:{},fit:{}};let rendered=0;
 const ctx=vm.createContext({$:id=>el[id],api:{state:{duration:1000}},render(){rendered++;},pausePlayback(){},paintHead(){},seekVideo(){},ruler(){},say(){},setTimeout(){},clearTimeout(){},window:{addEventListener(){}},fetch(){}});vm.runInContext('let head=100,scale=10;',ctx);
 const ui=await fs.readFile(__dirname+'/ui.js','utf8');vm.runInContext(ui.slice(ui.indexOf('let viewTimer,'),ui.indexOf('const pointerTime=')),ctx);
 el.zoom.oninput();let scale=vm.runInContext('scale',ctx);assert.ok(Math.abs((100*scale-el.scroll.scrollLeft)-100)<.001);assert.equal(vm.runInContext('head',ctx),100);
 el.scroll.scrollLeft=0;el.findHead.onclick();assert.equal(el.scroll.scrollLeft,0);assert.equal(vm.runInContext('head',ctx),0);assert.equal(vm.runInContext('scale',ctx),scale);vm.runInContext('head=100',ctx);
 el.zoom.value=70;el.scroll.scrollLeft=1000;el.zoom.oninput();scale=vm.runInContext('scale',ctx);assert.ok(Math.abs((100*scale-el.scroll.scrollLeft)-250)<.001);
 console.log('PASS zoom anchor, return to 00:00 with unchanged zoom, offscreen recenter, persisted view across server reload, validation and origin.');
 }finally{await fs.rm(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});

