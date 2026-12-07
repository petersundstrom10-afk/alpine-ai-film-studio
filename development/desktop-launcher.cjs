'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {randomUUID,createHash}=require('node:crypto');
const ID='se.alpineai.filmstudio.launcher';
const NAME='Alpine AI Film Studio.app';
const PLIST=`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${ID}</string>
<key>CFBundleName</key><string>Alpine AI Film Studio</string>
<key>CFBundleDisplayName</key><string>Alpine AI Film Studio</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleExecutable</key><string>AlpineLauncher</string>
<key>CFBundleIconFile</key><string>Alpine.icns</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSUIElement</key><true/>
</dict></plist>\n`;
// No fixed version, server port, session key, embedded application copy, or shell-evaluated path.
const SCRIPT=String.raw`#!/bin/bash
set -u
contents="$(cd "${'${0%/*}'}/.." && pwd -P)" || exit 1
notice() {
 /usr/bin/osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "Alpine AI Film Studio" buttons {"OK"} default button "OK"' -e 'end run' "$1" >/dev/null 2>&1 || true
}
installation=''
IFS= read -r installation < "$contents/Resources/installation.txt" || true
if [[ "$installation" != /* || ! -d "$installation" ]]; then
 notice "Programmappen är inte tillgänglig. Anslut disken med Alpine AI Film Studio och försök igen. Om du har flyttat programmet: öppna det från den nya mappen och skapa skrivbordsikonen på nytt i Inställningar."
 exit 1
fi
address=''
if [[ -f "$installation/tmp/studio-address" ]]; then
 IFS= read -r address < "$installation/tmp/studio-address" || true
fi
if [[ "$address" =~ ^http://127\.0\.0\.1:[0-9]+/[a-zA-Z0-9_-]+$ ]]; then
 if [[ "$(/usr/bin/curl --noproxy '*' --fail --silent --max-time 2 "$address/skrivbord/status" 2>/dev/null)" == '{"launcher":"alpine-ai-film-studio"}' ]]; then
  /usr/bin/open "$address" && exit 0
 fi
fi
if [[ ! -f "$installation/Starta.command" ]]; then
 notice "Starta.command saknas i den kopplade programmappen. Öppna den fungerande installationen och skapa skrivbordsikonen på nytt i Inställningar."
 exit 1
fi
if ! /usr/bin/open -a Terminal "$installation/Starta.command"; then
 notice "Kunde inte öppna programmets startfil. Öppna Starta.command i programmappen och kontrollera felmeddelandet."
 exit 1
fi
`;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function regular(file){const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink())throw Error('En startfil är inte en vanlig fil: '+path.basename(file));}
async function directory(file){const s=await fs.lstat(file);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Skrivbordsikonen innehåller en oväntad länk eller fil. Den har inte ändrats.');}
module.exports=function createDesktopLauncher(root,{desktop=path.join(os.homedir(),'Desktop'),platform=process.platform,icon=Buffer.from('__ALPINE_ICON_BASE64__','base64')}={}){
 let busy=false;
 return async function create(){
  if(platform!=='darwin')throw Error('Skrivbordsikonen stöds på Mac.');
  if(busy)throw Error('Skrivbordsikonen skapas redan. Vänta ett ögonblick.');
  busy=true;let staging;
  try{
   const installation=await fs.realpath(root);
   if(/[\r\n\x00]/.test(installation))throw Error('Programmappens sökväg innehåller ett ogiltigt radbyte.');
   for(const name of ['Starta.command','studio.cjs','studio-server.cjs'])await regular(path.join(installation,name));
   if(icon.subarray(0,4).toString()!=='icns'||icon.readUInt32BE(4)!==icon.length)throw Error('Programmets ikon kunde inte läsas.');
   // Follow the user's normal Desktop/iCloud location, but never replace an existing bundle.
   const targetDir=await fs.realpath(desktop);await directory(targetDir);
   let target=path.join(targetDir,NAME),existing;
   for(const name of [NAME,'Alpine AI Film Studio – Start.app']){
    target=path.join(targetDir,name);
    try{
     await directory(target);
     await directory(path.join(target,'Contents'));await directory(path.join(target,'Contents','Resources'));await directory(path.join(target,'Contents','MacOS'));
     for(const f of ['Contents/Resources/launcher.json','Contents/Resources/installation.txt','Contents/Info.plist','Contents/MacOS/AlpineLauncher','Contents/Resources/Alpine.icns'])await regular(path.join(target,f));
     const meta=JSON.parse(await fs.readFile(path.join(target,'Contents/Resources/launcher.json'),'utf8'));
     if(meta.id===ID&&meta.schema===1&&await fs.readFile(path.join(target,'Contents/Info.plist'),'utf8')===PLIST&&await fs.readFile(path.join(target,'Contents/MacOS/AlpineLauncher'),'utf8')===SCRIPT&&digest(await fs.readFile(path.join(target,'Contents/Resources/Alpine.icns')))===digest(icon)){existing=true;break;}
    }catch(e){if(e.code==='ENOENT'){
      // Only a genuinely absent app is a free name; incomplete existing bundles are left intact.
      try{await fs.lstat(target);}catch(missing){if(missing.code==='ENOENT'){existing=false;break;}throw missing;}
     }else if(['EACCES','EPERM'].includes(e.code))throw e;}
    target=null;
   }
   if(!target)throw Error('Det finns redan andra appar med samma namn på skrivbordet. Byt namn på dem i Finder och försök igen. Inget har skrivits över.');
   if(existing){
    const config=path.join(target,'Contents/Resources/installation.txt'),old=await fs.readFile(config,'utf8');
    if(old!==installation+'\n'){
     const pending=config+'.'+randomUUID()+'.tmp';
     try{await fs.writeFile(pending,installation+'\n',{flag:'wx',mode:0o600});await fs.rename(pending,config);}finally{await fs.rm(pending,{force:true});}
    }
    return {ok:true,path:target,message:'Skrivbordsikonen är kopplad till den här installationen. Samma ikon fungerar efter installerade OTA-uppdateringar.'};
   }
   staging=await fs.mkdtemp(path.join(targetDir,'.alpine-ikon-'));
   const bundle=path.join(staging,path.basename(target));
   await fs.mkdir(path.join(bundle,'Contents/MacOS'),{recursive:true});await fs.mkdir(path.join(bundle,'Contents/Resources'));
   await fs.writeFile(path.join(bundle,'Contents/Info.plist'),PLIST);
   await fs.writeFile(path.join(bundle,'Contents/MacOS/AlpineLauncher'),SCRIPT,{mode:0o755});
   await fs.writeFile(path.join(bundle,'Contents/Resources/Alpine.icns'),icon);
   await fs.writeFile(path.join(bundle,'Contents/Resources/installation.txt'),installation+'\n',{mode:0o600});
   await fs.writeFile(path.join(bundle,'Contents/Resources/launcher.json'),JSON.stringify({id:ID,schema:1}));
   // rename does not replace a non-empty app directory. Recheck even empty destinations.
   try{await fs.lstat(target);throw Error('En fil med samma namn skapades under tiden. Försök igen.');}catch(e){if(e.code!=='ENOENT')throw e;}
   await fs.rename(bundle,target);
   return {ok:true,path:target,message:'Skrivbordsikonen är skapad. Öppna Alpine AI Film Studio på skrivbordet. Den följer den här installationen efter varje installerad OTA.'};
  }catch(e){
   if(['EACCES','EPERM'].includes(e.code))throw Error('Macen tillåter inte att ikonen sparas på skrivbordet. Ge programmet som startade Film Studio åtkomst till Skrivbord i Systeminställningar → Integritet och säkerhet → Filer och mappar, och försök igen.');
   if(e.code==='ENOENT')throw Error('Programmets startfiler eller skrivbordsmapp saknas. Öppna den fungerande installationen med Starta.command och försök igen.');
   throw e;
  }finally{if(staging)await fs.rm(staging,{recursive:true,force:true}).catch(()=>{});busy=false;}
 };
};
module.exports.script=SCRIPT;
module.exports.plist=PLIST;
