const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function bridge() {
  let message, observer, request, timer, scans = 0, parses = 0;
  let nodes = [];
  const ctx = {
    location: new URL('https://www.douyin.com/jingxuan'), innerWidth:1280, innerHeight:720,
    URL:class extends URL {constructor(...args){super(...args); parses++;}},
    document: {documentElement:{}, addEventListener(){}, querySelectorAll(selector){
      if (selector !== 'video, img') return [];
      scans++;
      return nodes;
    }},
    MutationObserver:class { constructor(fn) { observer = fn; } observe(){} },
    setTimeout(fn){timer=fn; return 1;}, clearTimeout(){},
    addEventListener(name,fn){if(name==='message') message=fn;},
    chrome:{runtime:{onMessage:{addListener(fn){request=fn;}},async sendMessage(){}},
      storage:{local:{get(d,cb){cb(d);}},onChanged:{addListener(){}}}}
  };
  ctx.window=ctx;
  vm.createContext(ctx);
  for(const file of ['shared/core-isolated.js','content/bridge.js']) {
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,'..',file),'utf8'),ctx);
  }
  ctx.emit=message;
  const records = Array.from({length:200},(_,i)=>({id:String(100000000+i),
    videos:[{url:'https://v3.douyinvod.com/clip/'+i+'.mp4'}],thumb:'https://p3.douyinpic.com/img/'+i+'.jpg'}));
  ctx.items=records;
  vm.runInContext("emit({source:window, origin:location.origin, data:{__mimi_dl_v2__:true, pageUrl:location.href,site:'douyin',items}})",ctx);
  function run(){ const fn=timer; timer=null; fn?.(); }
  function current(){let page; request({type:'get_items'}, {}, p=>page=p); return page;}
  function video(i,top,paused){ return {tagName:'VIDEO',paused,readyState:4,currentSrc:records[i].videos[0].url,
    getAttribute:k=>k==='data-aweme-id'? records[i].id:null,
    getBoundingClientRect:()=>({left:60,right:660,top,bottom:top+500,width:600,height:500})}; }
  return { current, video, run, observer, ctx, set:n=>{nodes=n;}, reset(){parses=scans=0;}, counts:()=>({scans,parses}) };
}
test('an offscreen player never wins over a paused visible work and current selection scans once',()=>{
  const b=bridge();
  b.set([b.video(0,-700,false),b.video(1,30,true)]);
  b.reset(); // Count the popup request independently of initial discovery.
  assert.equal(b.current().activeItemId,'100000001');
  assert.equal(b.counts().scans,1);
});
test('a known player ID wins over stale media URL, and an older page cannot supply items',()=>{
  const b=bridge(), media=b.video(0,20,false);
  media.getAttribute=k=>k==='data-aweme-id'?'999999999':null;
  b.set([media]);
  assert.equal(b.current().activeItemId,'999999999');
  b.ctx.location = new URL('https://www.douyin.com/video/123456789');
  assert.equal(b.current().items.length,0);
});
test('no page scan or address parsing for removed text, and thumbnails are size-filtered first',()=>{
  const b=bridge();
  const icons=Array.from({length:100},()=>({tagName:'IMG',src:'https://p3.douyinpic.com/avatar/a.jpg',
    getAttribute(){return null;},getBoundingClientRect:()=>({width:36,height:36})}));
  b.set(icons);
  b.reset(); b.run();
  assert.equal(b.counts().parses,0);
  b.reset();
  b.observer([{type:'childList',addedNodes:[],removedNodes:[{nodeType:3}]}]);
  b.run();
  assert.deepEqual(b.counts(),{scans:0,parses:0});
});
