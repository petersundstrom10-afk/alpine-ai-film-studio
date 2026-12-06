const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
(async()=>{const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'project-http-')),root=path.join(tmp,'app'),source=path.join(tmp,'media');let child;
try{
 await fs.mkdir(root);await fs.mkdir(source);await fs.writeFile(source+'/synthetic.mov','SYNTHETIC MEDIA');
 for(const name of ['studio-server.cjs','updates.cjs','timeline.cjs','dialog.cjs','preview-film.cjs','export-timeline.cjs','timeline.html','index.html'])await fs.copyFile(path.join(__dirname,name),path.join(root,name));
 await fs.mkdir(root+'/tmp');await fs.mkdir(root+'/verktyg');
 for(const name of ['telemetri','render-start','render-clock','review'])await fs.writeFile(root+'/'+name+'.cjs','module.exports=()=>()=>{};');
 await fs.writeFile(root+'/stream-video.cjs',"module.exports=async(req,res,file)=>{res.end(await require('node:fs/promises').readFile(file));};");
 await fs.writeFile(root+'/verktyg/ffprobe','#!'+process.execPath+'\nconsole.log(JSON.stringify({streams:[{codec_type:"video",width:640,height:360,duration:12}],format:{duration:12}}));',{mode:0o755});
 let output='';child=spawn(process.execPath,[root+'/studio-server.cjs','--app'],{env:{...process.env,BRA_GRUS_SESSION_KEY:'fixture'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
 const url=await new Promise((resolve,reject)=>{let n=0;const timer=setInterval(()=>{const match=output.match(/http:\/\/127\.0\.0\.1:\d+\/fixture/);if(match){clearInterval(timer);resolve(match[0]);}else if(++n>80||child.exitCode!==null){clearInterval(timer);reject(Error(output));}},100);});
 const call=async(route,body,origin=new URL(url).origin,method=body===undefined?'GET':'POST')=>{const r=await fetch(url+route,{method,headers:{origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,text:await r.text()};};
 assert.equal((await call('/projekt',{},'http://foreign')).status,403);
 const create=async name=>{const r=await call('/projekt',{name,source,minutes:1,instructions:'Testvillkor'});assert.equal(r.status,201,r.text);return JSON.parse(r.text);};
 const a=await create('Testfilm A'),b=await create('Testfilm B');
 assert.equal(JSON.parse((await call('/projekt')).text).projects.length,3);
 for(const p of [a,b]){assert.match((await call('/p/'+p.id)).text,/id="openProjects"/);assert.equal((await call('/p/'+p.id+'/tidslinje/forhandsfilm/kalla/0')).text,'SYNTHETIC MEDIA');}
 assert.equal((await call('/p/'+a.id+'/tidslinje/data',{revision:0,id:0,from:1,to:8,omit:false},undefined,'PUT')).status,200);
 assert.equal(JSON.parse((await call('/p/'+b.id+'/tidslinje/data')).text).revision,0);
 assert.equal((await call('/p/'+a.id+'/export')).status,409);
 assert.equal((await call('/p/'+a.id+'/uppdateringar/status')).status,200);
 assert.equal((await call('/projekt/spara',{id:a.id,revision:1,instructions:'Saved through HTTP'})).status,200);
 assert.equal((await call('/projekt/radera',{id:a.id})).status,200);
 assert.notEqual((await call('/p/'+a.id+'/tidslinje/data',{revision:1,id:0,from:1,to:7,omit:false},undefined,'PUT')).status,200);
 assert.equal((await call('/p/'+a.id)).status,200);
 assert.equal((await call('/projekt/aterstall',{id:a.id})).status,200);
 assert.equal(JSON.parse((await call('/p/'+a.id+'/tidslinje/data')).text).revision,1);
 assert.equal((await call('/projekt/radera',{id:'legacy'})).status,200);assert.equal((await call('')).status,200);assert.equal((await call('/projekt')).status,200);
 assert.equal((await call('/projekt/aterstall',{id:'legacy'})).status,200);
 console.log('PASS HTTP scoped project create/list, source playback route, independent revisions, legacy tools isolation, update route and origin checks. ffprobe/streaming dependencies mocked.');
 if(process.argv.includes('--serve')){console.log('BROWSER_URL='+url+'/p/'+a.id);console.log('SOURCE='+source);await new Promise(()=>{});}
}finally{child?.kill();await fs.rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
