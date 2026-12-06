'use strict';
const fs=require('node:fs');
const file=__dirname+'/dialog.cjs',marker='module.exports.createAutoEditor=(function(){const module={exports:{}};';
const source=fs.readFileSync(file,'utf8'),start=source.indexOf(marker);
if(start<0)throw Error('Embedded AI engine marker missing');
const planner=fs.readFileSync(__dirname+'/global-selection.cjs','utf8');
const editor=fs.readFileSync(__dirname+'/auto-editor.cjs','utf8').replace("require('./global-selection.cjs')",'(function(){const module={exports:{}};\n'+planner+'\nreturn module.exports;})()');
fs.writeFileSync(file,source.slice(0,start)+marker+'\n'+editor+'\nreturn module.exports;})();\n');
