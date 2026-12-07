const fs=require('node:fs');
const dir=__dirname,wrap=src=>'(function(){const module={exports:{}};\n'+src+'\nreturn module.exports;})()';
const overlay=wrap(fs.readFileSync(dir+'/gps-overlays.cjs','utf8'));
const service=wrap(fs.readFileSync(dir+'/gps-service.cjs','utf8').replace("require('./gps-overlays.cjs')",overlay));
const file=dir+'/timeline.cjs';
let text=fs.readFileSync(dir+'/timeline-gps-source.cjs','utf8');
text=text.replace("require('./gps-overlays.cjs')",overlay).replace("require('./gps-service.cjs')",service);
fs.writeFileSync(file,text);
