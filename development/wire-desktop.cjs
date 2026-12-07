'use strict';
const fs=require('node:fs');
const file=__dirname+'/make-view.cjs';let s=fs.readFileSync(file,'utf8');
if(!s.includes('id="createDesktopIcon"'))s=s.replace('<details id="aiLogPanel">','<section aria-labelledby="desktopIconTitle"><h3 id="desktopIconTitle">Skrivbordsikon</h3><p>En fast ikon som öppnar den här installationen. Den följer installerade OTA-uppdateringar. Anslut programdisken innan du startar.</p><button id="createDesktopIcon">Skapa skrivbordsikon</button><p id="desktopIconStatus" role="status" aria-live="polite"></p></section><details id="aiLogPanel">');
if(!s.includes("'/desktop-ui.js'"))s=s.replace('</body></html>',"<script>${fs.readFileSync(__dirname+'/desktop-ui.js','utf8')}</script></body></html>");
fs.writeFileSync(file,s);
const camera=__dirname+'/build-camera.cjs';let c=fs.readFileSync(camera,'utf8');if(!c.includes("require('./build-desktop.cjs')"))fs.writeFileSync(camera,c+"\nrequire('./build-desktop.cjs');\n");
require('./build-desktop.cjs');require('./make-view.cjs');
