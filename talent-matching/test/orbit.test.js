import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pageShell} from '../src/page-shell.js';
import {afterSignIn} from '../public/features/google.js';
import {createScene} from '../public/features/orbit-scene.js';
import {createServer} from '../src/server.js';

test('로그인 후 이동은 ORBIS 공개 화면으로 제한한다',()=>{
  for (const path of ['/jobs','/subscribe','/recommend']) assert.equal(afterSignIn(path),path);
  for (const path of ['//example.org','https://example.org','/login','/pilot','/subscribe?payment=ok',null]) {
    assert.equal(afterSignIn(path),'/recommend');
  }
});

test('3D 장면과 모션은 같은 서버에서 제공하고 WebGL이 없으면 대체 화면을 유지한다',async t=>{
  const server=createServer({});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  for(const path of ['/vendor/three.js','/features/orbit-scene.js','/features/motion.css','/features/motion.js']) {
    const res=await fetch(origin+path);
    assert.equal(res.status,200);
    assert.match(res.headers.get('content-type'),/javascript|css/);
    await res.body.cancel();
  }
  const html=readFileSync('public/index.html','utf8');
  assert.match(pageShell(html,'/',{pilot:true,subscriptions:true}),/motion.css/);
  const prior=globalThis.document;
  try {
    globalThis.document={createElement:()=>({getContext:()=>null})};
    assert.equal(createScene({},false),undefined);
  } finally {
    if(prior) globalThis.document=prior;
    else delete globalThis.document;
  }
});
