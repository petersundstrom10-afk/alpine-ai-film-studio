'use strict';
const fs=require('node:fs'),path=require('node:path');
const file=path.join(__dirname,'studio-server.cjs'),marker='// BEGIN EMBEDDED GOPRO IMPORT';
const source=fs.readFileSync(file,'utf8').split(marker)[0].trimEnd();
// Function declaration is hoisted; runtime needs no tenth file in the OTA allowlist.
fs.writeFileSync(file,source+'\n\n'+marker+'\nfunction createGoPro(...args){const module={exports:{}};\n'+fs.readFileSync(path.join(__dirname,'gopro-import.cjs'),'utf8')+'\nreturn module.exports(...args);}\n');

require('./build-desktop.cjs');
