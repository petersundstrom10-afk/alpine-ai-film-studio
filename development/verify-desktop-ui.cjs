'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
(async()=>{const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',disabled:false});return nodes.get(id);};let calls=0,resolve,fail=false;
 const ctx=vm.createContext({document:{getElementById:node},api:{request:async(route,opts)=>{calls++;assert.equal(route,'/skrivbord/skapa');assert.equal(opts.method,'POST');if(fail)throw Error('Desktop access denied');return new Promise(r=>resolve=r);}}});
 vm.runInContext(fs.readFileSync(__dirname+'/desktop-ui.js','utf8'),ctx);const button=node('createDesktopIcon');const pending=button.onclick();assert.equal(button.disabled,true);await button.onclick();assert.equal(calls,1);resolve({message:'Icon created'});await pending;assert.equal(button.disabled,false);assert.equal(node('desktopIconStatus').textContent,'Icon created');
 fail=true;await button.onclick();assert.equal(button.disabled,false);assert.equal(node('desktopIconStatus').textContent,'Desktop access denied');
 const html=fs.readFileSync(__dirname+'/timeline.html','utf8');assert.ok(html.indexOf('id="createDesktopIcon"')>html.indexOf('id="settingsDialog"'));assert.ok(html.includes('En fast ikon som öppnar den här installationen.'));
 console.log('PASS desktop settings action, duplicate-click suppression, success/error status and retry. DOM/HTTP mocked.');})().catch(e=>{console.error(e);process.exitCode=1;});
