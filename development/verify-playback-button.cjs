const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/ui.js','utf8');
const label={},button={setAttribute(k,v){this[k]=v;}};
const context=vm.createContext({$:id=>id==='directPlay'?button:label});
vm.runInContext(source.split('\n').find(l=>l.startsWith('function showPlaybackState')),context);
for(const playing of [true,false,true,false]){
 vm.runInContext('showPlaybackState('+playing+')',context);
 assert.equal(button['data-playing'],String(playing));
 assert.equal(button['aria-label'],playing?'Pausa tidslinjen':'Spela tidslinjen');
 assert.equal(button.title,button['aria-label']);assert.equal(label.textContent,playing?'Pausa':'Spela');
}
const html=fs.readFileSync(__dirname+'/timeline.html','utf8');
assert.match(html,/id="directPlay"[^>]+aria-label="Spela tidslinjen"/);
assert.match(html,/class="play-symbol"[^>]+aria-hidden="true"/);
assert.match(html,/class="pause-symbol"[^>]+aria-hidden="true"/);
assert.match(html,/min-height:60px/);assert.match(html,/onPlaying:showPlaybackState/);
for(const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(script[1]);
console.log('PASS large play/pause button states, accessible labels, static SVG icons and generated script syntax. DOM mocked.');
