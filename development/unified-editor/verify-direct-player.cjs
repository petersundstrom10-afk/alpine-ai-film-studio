const assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const Player=require('./direct-player.js');
class Video extends EventEmitter{
 constructor(){super();this.attrs={};this.time=0;this.readyState=0;this.loads=0;this.plays=0;this.seeking=false;}
 addEventListener(name,fn){this.on(name,fn);}getAttribute(name){return this.attrs[name]||null;}
 set src(value){this.attrs.src=value;this.readyState=0;}load(){this.loads++;this.time=0;}pause(){}
 play(){this.plays++;return Promise.resolve();}
 get currentTime(){return this.time;}set currentTime(value){this.time=value;this.seeking=true;}
 ready(){this.readyState=1;this.emit('loadedmetadata');this.seeked();}seeked(){this.seeking=false;this.emit('seeked');}
}
(async()=>{
 let clock=0,frames=new Map(),seq=0;const video=new Video(),p=new Player(video,{url:i=>'/source/'+i,onTime:t=>clock=t,schedule:fn=>{frames.set(++seq,fn);return seq;},cancel:id=>frames.delete(id)});
 const a={id:1,mediaIndex:0,sourceStart:10,from:0,to:10,time:0},b={id:2,mediaIndex:1,sourceStart:30,from:2,to:7,time:10};
 p.enable();p.setState({clips:[a,b],duration:15},3);assert.equal(video.attrs.src,'/source/0');video.ready();assert.equal(video.currentTime,13);assert.equal(clock,3);
 p.play();await Promise.resolve();assert.ok(p.wanted);video.time=16;p.tick();assert.equal(clock,6);
 // Splitting the playing source retains its URL and position, with no media reload.
 p.setState({clips:[{...a,to:5},{...a,id:3,from:5,time:5},b],duration:15},6);video.seeked();assert.equal(video.loads,1);assert.equal(video.currentTime,16);assert.equal(p.spans.length,2);
 video.time=20;p.tick();assert.equal(video.attrs.src,'/source/1');assert.equal(clock,10);video.ready();assert.equal(video.currentTime,32);assert.ok(p.wanted);
 video.time=37;p.tick();assert.equal(clock,15);assert.equal(p.wanted,false);p.play();video.ready();assert.equal(clock,0);assert.equal(video.currentTime,10);
 // Trim, reorder and omit immediately change the played source/times.
 p.pause();p.setState({clips:[{...b,time:0},{...a,from:4,time:5}],duration:11},7);video.ready();assert.equal(video.currentTime,16);assert.equal(p.wanted,false);
 p.setState({clips:[{...b,omit:true},{...a,from:4,time:0}],duration:6},0);video.seeked();assert.equal(video.currentTime,14);
 p.seek(6);video.seeked();assert.ok(video.currentTime<20);p.disable();assert.equal(video.controls,true);video.time=100;video.emit('timeupdate');assert.equal(clock,6);
 console.log('PASS direct playback: trim, reorder, omit, split without reload, boundary source switch, end/replay, paused seeks and disabled events.');
})().catch(e=>{console.error(e);process.exitCode=1;});

