const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../shared/core.js');
const source = fs.readFileSync(path.resolve(__dirname, '../background.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const photo = n => ({ site: 'douyin', kind: 'image', url: 'https://p3.douyinpic.com/' + n + '.jpg?sig=private', filename: n + '.jpg' });
const note = 'https://www.xiaohongshu.com/explore/note1234?xsec_token=private';
const creator = 'https://www.tiktok.com/@creator/photo/123456789';
const popup = { id: 'mimi', url: 'chrome-extension://mimi/popup/popup.html' };

function harness(options = {}) {
  const listener = () => {
    const set = new Set();
    return { addListener: f => set.add(f), removeListener: f => set.delete(f),
      fire(...args) { for (const f of [...set]) f(...args); } };
  };
  const local = options.local || {}, session = {}, submitted = [], closed = [], opened = [], states = new Map();
  const store = obj => ({ async get() { return structuredClone(obj); },
    async set(value) { Object.assign(obj, structuredClone(value)); }, async remove(key) { delete obj[key]; } });
  const runtime = { id: 'mimi', getURL: x => 'chrome-extension://mimi/' + x, onMessage: listener() };
  const downloads = {
    onChanged: listener(), async search({ id }) { return [{ state: states.get(id) || options.lookup || 'in_progress' }]; },
    download({ url }, cb) {
      const id = submitted.push(url);
      states.set(id, options.status?.(id) || 'complete');
      cb(id);
    }
  };
  const tabs = { async create({url}) { opened.push(url); return { id: 10 }; },
    async get() { return { id: 10, active:options.active, url: options.redirect || opened.at(-1), status: 'complete' }; },
    async remove(id) { closed.push(id); } };
  const chrome = { runtime, downloads, tabs, storage: { local: store(local), session: store(session) },
    scripting: { async executeScript() { return [{ result: options.capture }]; } } };
  const timers = new Set();
  const ctx = { chrome, crypto, URL, self: { MimiCore: Core }, importScripts() {},
    setTimeout(fn, ms) { const timer = { fn, ms }; if (ms < 1000) queueMicrotask(fn); else timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); } };
  vm.runInNewContext(source, ctx);
  const send = (msg, who = popup) => new Promise(resolve => runtime.onMessage.fire(msg, who, resolve));
  const direct = items => send({ type: 'download_many', items });
  const state = () => local.mimi_batch;
  const change = (id, value) => {
    states.set(id, value);
    downloads.onChanged.fire({ id, state: { current: value } });
  };
  const publish = (n, complete, pageUrl = note) => runtime.onMessage.fire({
    type: 'mimi_items', site: 'xhs', pageUrl, items: [{ id: 'note1234', mediaType: 'image', imagesComplete: complete,
      imageCount: 3, images: Array.from({length: n}, (_,i) => ({url:'https://image.xhscdn.com/' + i + '.jpg'})) }]
  }, { id: 'mimi', frameId: 0, tab: { id: 10, url: pageUrl }, url: pageUrl }, () => {});
  async function finish() { for (let i=0; i<20 && state()?.running; i++) await tick(); assert.equal(state()?.running, false); }
  return { state, send, direct, change, publish, finish, timers, submitted, closed, opened, local, session };
}

test('210 interrupted files are all submitted and none are reported as saved', async () => {
  const h = harness({ status: () => 'interrupted' });
  assert.ok((await h.direct(Array.from({length:210}, (_, i) => photo(i)))).ok);
  await h.finish();
  assert.equal(h.submitted.length, 210);
  assert.equal(h.state().total, 210);
  assert.equal(h.state().done, 210);
  assert.equal(h.state().failed, 210);
  assert.equal(h.state().succeeded, 0);
  assert.doesNotMatch(JSON.stringify(h.local), /private/);
});

test('no duplicate starts, terminal events and retries affect only the right files', async () => {
  const h = harness({status: id => id === 1 ? 'in_progress' : 'complete'});
  const results = await Promise.all([h.direct([photo(1),photo(2)]), h.direct([photo(3)])]);
  assert.equal(results.filter(r => r.ok).length, 1);
  await tick();
  assert.equal(h.state().running, true);
  h.change(1200, 'complete');
  h.change(1, 'interrupted');
  await h.finish();
  const jobId = h.state().id;
  assert.equal(h.state().failed, 1);
  assert.equal(h.state().succeeded, 1);
  assert.equal(h.state().retryable, 1);
  assert.equal((await h.send({type:'retry_batch',jobId:'stale'})).ok, false);
  assert.ok((await h.send({type:'retry_batch',jobId})).ok);
  await h.finish();
  assert.deepEqual(h.submitted,[photo(1).url,photo(2).url,photo(1).url]);
  assert.equal(h.state().succeeded,1);
  assert.doesNotMatch(JSON.stringify(h.session), /private/);
});

test('partial gallery waits for definitive list and stores no private parameters', async () => {
  const h = harness();
  await h.send({ type: 'batch', urls: [note] });
  await tick();
  h.publish(1, false);
  await tick();
  assert.deepEqual(h.closed, []);
  assert.deepEqual(h.submitted, []);
  h.publish(3, true);
  await h.finish();
  assert.equal(h.submitted.length, 3);
  assert.equal(h.state().succeeded, 3);
  assert.deepEqual(h.closed, [10]);
  assert.doesNotMatch(JSON.stringify(h.local), /private|xsec_token/);
});

test('TikTok links are captured in the same job as direct media, without re-downloading earlier files', async () => {
  const h = harness({capture:{site:'tiktok', pageUrl:creator, items:[{id:'123456789',imagesComplete:true,
    images:[{url:'https://p16.tiktokcdn.com/1.jpg'}, {url:'https://p16.tiktokcdn.com/2.jpg'}]}]}});
  const direct = {site:'tiktok',kind:'video',url:'https://v.tiktokcdn.com/clip.mp4',filename:'clip.mp4'};
  await h.direct([direct,{site:'tiktok',pageUrl:creator,id:'123456789'}]);
  await h.finish();
  assert.equal(h.state().succeeded, 3);
  assert.equal(h.state().total, 3);
  assert.equal(h.submitted.length, 3);
  assert.deepEqual(h.closed,[10]);
});

test('untrusted or unsupported batch requests fail atomically', async () => {
  const h = harness();
  for (const url of [note.replace('https:', 'http:'), 'https://www.douyin.com/follow', 'https://x.com/a/status/123',
    'https://www.youtube.com/watch?v=offlineTest', 'https://fake.tiktok.com/@name/photo/12345678', 'https://user@www.douyin.com/video/11223344']) {
    assert.equal((await h.send({type:'batch',urls:[note, url]})).ok, false, url);
  }
  assert.equal((await h.direct([photo(1), {...photo(2),url:'https://unrelated.test/clip.mp4'}])).ok,false);
  assert.equal((await h.direct([{site:'tiktok',pageUrl:creator,id:'222222222'}])).ok,false);
  assert.equal((await h.direct(Array(2001).fill(photo(0)))).ok,false);
  assert.equal((await h.send({type:'batch',urls:[note]}, {id:'mimi',url:note,tab:{url:note}})).ok,false);
  assert.deepEqual(h.submitted, []);
  assert.deepEqual(h.opened, []);
});

test('worker restart checks existing IDs, marks unresolved work, and never submits a duplicate', async () => {
  const h = harness({status: () => 'in_progress'});
  await h.direct([photo(1),photo(2),photo(3),photo(4)]);
  await tick();
  const restart = harness({local: structuredClone(h.local),lookup:'complete'});
  await restart.send({type:'refresh_batch'});
  const job = restart.state();
  assert.equal(job.running,false);
  assert.equal(job.succeeded,h.submitted.length);
  assert.ok(job.error || job.done === job.total);
  assert.deepEqual(restart.submitted,[]);
});

test('a late interruption stays retryable, a completed file is never retried',async()=>{
  const h = harness({status:id=>id===1?'in_progress':'complete'});
  await h.direct([photo(1),photo(2)]);
  await tick();
  for(let i=0;i<4;i++){
    const [timer]=h.timers;
    h.timers.delete(timer);
    timer.fn();
    await tick();
  }
  await h.finish();
  assert.equal(h.state().pending,1);
  assert.equal(h.state().retryable,0);
  h.change(1,'interrupted');
  await tick();
  assert.equal(h.state().failed,1);
  assert.equal(h.state().retryable,1);
  assert.ok((await h.send({type:'retry_batch',jobId:h.state().id})).ok);
  await h.finish();
  assert.deepEqual(h.submitted,[photo(1).url,photo(2).url,photo(1).url]);
});

test('an adopted tab is never closed and an unrelated redirect cannot supply a batch file', async()=>{
  for (const opts of [{active:true},{redirect:'https://www.xiaohongshu.com/explore/other123'}]) {
    const h=harness(opts);
    await h.send({type:'batch',urls:[note]});
    await tick();
    h.publish(3,true);
    await h.finish();
    assert.deepEqual(h.closed,[]);
    assert.equal(h.submitted.length,opts.active ? 3 : 0);
  }
});

test('only a single trusted top-level gallery can use the floating gallery action',async()=>{
  const h=harness();
  const url='https://www.douyin.com/note/123456789';
  const sender={id:'mimi',tab:{url},url,frameId:0};
  const images=[1,2].map(n=>({...photo(n),id:'123456789'}));
  const message={type:'download_gallery',site:'douyin',items:images};
  assert.equal((await h.send(message,{...sender,frameId:1})).ok,false);
  assert.equal((await h.send({...message,items:[images[0],{...images[1],id:'543210987'}]},sender)).ok,false);
  assert.equal((await h.send({...message,items:[{...images[1],kind:'video'}]},sender)).ok,false);
  assert.equal((await h.send(message,sender)).ok,true);
  await h.finish();
  assert.equal(h.state().succeeded,2);
  assert.equal(h.state().postCount,1);
});

test('legacy results are preserved as unverified, with private URLs removed', async()=>{
  const old={results:[{filename:'test.jpg',url:note,status:'成功'}],total:1,running:false};
  const h=harness({local:{mimi_batch:old}});
  await h.send({type:'refresh_batch'});
  assert.equal(h.state().results[0].filename,'test.jpg');
  assert.equal(h.state().succeeded,0);
  assert.doesNotMatch(JSON.stringify(h.state()),/private|xsec_token/);
});
