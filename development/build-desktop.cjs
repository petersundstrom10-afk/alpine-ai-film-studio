'use strict';
const fs=require('node:fs'),path=require('node:path');
const file=path.join(__dirname,'studio-server.cjs'),marker='// BEGIN EMBEDDED DESKTOP LAUNCHER';
let server=fs.readFileSync(file,'utf8').split(marker)[0].trimEnd();
if(!server.includes('const desktopLauncher=createDesktopLauncher(root);'))server=server.replace('  const contexts=new Map();','  const desktopLauncher=createDesktopLauncher(root);\n  const contexts=new Map();');
if(!server.includes("/skrivbord/status"))server=server.replace("      if(req.url.startsWith(`/${key}/gopro/`)){",`      if(req.url===\`/\${key}/skrivbord/status\`&&req.method==='GET')return send(200,{launcher:'alpine-ai-film-studio'});
      if(req.url===\`/\${key}/skrivbord/skapa\`){
        if(req.method!=='POST')return send(405,{error:'Metoden stöds inte.'});
        if(req.headers.origin!==\`http://\${req.headers.host}\`)return send(403,{error:'Ogiltigt ursprung.'});
        try{return send(200,await desktopLauncher());}catch(e){return send(409,{error:e.message});}
      }
      if(req.url.startsWith(\`/\${key}/gopro/\`)){`);
const moduleSource=fs.readFileSync(path.join(__dirname,'desktop-launcher.cjs'),'utf8').replace("'__ALPINE_ICON_BASE64__'",JSON.stringify(fs.readFileSync(path.join(__dirname,'assets/Alpine.icns.base64'),'utf8').trim()));
fs.writeFileSync(file,server+'\n\n'+marker+'\nfunction createDesktopLauncher(...args){const module={exports:{}};\n'+moduleSource+'\nreturn module.exports(...args);}\n');
