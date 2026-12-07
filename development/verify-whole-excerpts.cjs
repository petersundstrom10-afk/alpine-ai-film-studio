'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {select}=require('./global-selection.cjs');
const c=(id,from,to,theme='road',priority=1)=>({id,from,to,theme,priority,score:priority,section:id,lengthFrames:Math.round((to-from)*25)});
function verify(input,budget){const out=select(input,budget);let seconds=0;for(const [id,p] of out){const original=input.find(c=>c.id===id);assert.deepEqual(p,{from:original.from,to:original.to});seconds+=p.to-p.from;}assert.ok(seconds<=[...budget.values()].reduce((a,b)=>a+b,0)/25+1e-8);return out;}
(async()=>{
 let result=verify([c(0,0,40),c(1,0,40),c(2,1,16)],new Map([['road',60*25]]));assert.deepEqual([...result.keys()],[0,2]);assert.equal(result.get(2).to,16);
 result=verify([c(0,0,10),c(1,0,10)],new Map([['road',10*25+5]]));assert.equal(result.size,1); // No new 0.2-second flash.
 result=verify([c(0,0,40,'road'),c(1,0,20,'town')],new Map([['road',30*25],['town',30*25]]));assert.equal(result.size,2); // Whole excerpt borrows unused share.
 result=verify([c(0,0,40,'road'),c(1,0,20,'town')],new Map([['road',60*25],['town',0]]));assert.ok(!result.has(1));
 result=verify([c(0,0,40,'road',0)],new Map([['road',60*25]]));assert.equal(result.size,0);
 result=verify([c(0,.01,1.02),c(1,.01,1.02)],new Map([['road',50]]));assert.equal(result.size,1); // Rounded duration must not overflow target.
 assert.equal(verify([c(0,0,40)],new Map([['road',25]])).size,0);
 let seed=1;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
 for(let i=0;i<200;i++){const input=Array.from({length:100},(_,id)=>c(id,random()*2,3+random()*48,'t'+id%4,random()));const budget=new Map(Array.from({length:4},(_,j)=>['t'+j,Math.floor(random()*10000)]));verify(input,budget);}
 // Sample mode uses the same no-truncation rule and preserves atomic apply.
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'whole-excerpts-'));
 try{
  const file=root+'/raw.mov';await fs.writeFile(file,'ORIGINAL');await fs.writeFile(root+'/redigeringsregister.txt','Synthetic instructions');let applied;
  const clips=[0,1,2].map(id=>({id,mediaIndex:0,sourceStart:0,from:0,to:50,omit:false}));
  const timeline={sources:async()=>[{file}],handle:async(_req,send)=>send(200,{revision:0,clips,duration:150}),applyAI:async input=>{applied=input;return{revision:1,duration:55};}};
  let calls=0;const editor=require('./dialog.cjs').createAutoEditor(root,root,timeline,{extract:async(_f,_t,out)=>fs.writeFile(out,Buffer.from([255,216,255,217])),model:async()=>({score:1,keep:true,from:0,to:++calls===3?15:40,observations:'Synthetic samples',reason:'Synthetic',imageIndices:[0,1,2]})});
  await editor.start(0,{minutes:1,scope:'sample'});await editor.finished();assert.equal((await editor.status()).state,'ready');assert.deepEqual(applied.batch.map(x=>[x.id,x.to,x.omit]),[[0,40,false],[1,50,true],[2,15,false]]);assert.equal(applied.revision,0);assert.equal(await fs.readFile(file,'utf8'),'ORIGINAL');
 }finally{await fs.rm(root,{recursive:true,force:true});}
 console.log('PASS whole-excerpt boundaries, no budget-created flashes, unused share redistribution, excluded themes/priorities, off-grid safety, 200 randomized caps and embedded sample integration. No real media/model.');
})().catch(e=>{console.error(e);process.exitCode=1;});
