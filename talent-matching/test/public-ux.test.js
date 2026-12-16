import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageShell } from '../src/page-shell.js';
import { browseOrder } from '../public/features/browse-order.js';
import { recommend } from '../public/features/recommend.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const visitor = { pilot:true, subscriptions:true, hasSession:false };

test('첫 HTML부터 방문자 메뉴와 현재 탭이 일치하며 운영 메뉴가 노출되지 않는다', () => {
  for (const path of ['/', '/jobs', '/recommend', '/subscribe', '/pilot', '/candidate', '/matches', '/company']) {
    const doc = pageShell(html, path, visitor);
    const menu = doc.match(/<nav[^>]*>(.*)<\/nav>/)[1];
    assert.deepEqual([...menu.matchAll(/href="([^"]+)"/g)].map(m=>m[1]), ['/','/jobs','/recommend','/subscribe','/pilot']);
    assert.equal(menu.match(/aria-current/g).length, 1);
    const active = ['/', '/jobs','/recommend','/subscribe'].includes(path) ? path : '/pilot';
    assert.ok(menu.includes(`href="${active}" aria-current="page"`));
    assert.doesNotMatch(doc, /자동화 대시보드|구직자 구독 신청/);
  }
});

test('상담 중지와 세션 확인 전에는 사용할 수 없는 메뉴를 미리 표시하지 않는다', () => {
  assert.doesNotMatch(pageShell(html,'/jobs',{...visitor, subscriptions:false}), /href="\/subscribe"/);
  assert.match(pageShell(html,'/jobs',{...visitor, hasSession:true}), /<nav[^>]*><\/nav>/);
  assert.match(pageShell(html,'/',{...visitor, pilot:false}), /data-mode="local_demo"/);
});

test('기본 탐색 순서는 기업을 번갈아 노출하며 원본과 공고 수를 보존한다', () => {
  const rows = ['A','A','B','A','C'].map((company,id)=>({job:{company,id,years:[0,null],skills:[]}}));
  const sorted = browseOrder(rows);
  assert.deepEqual(sorted.map(r=>r.job.id), [0,2,4,1,3]);
  assert.deepEqual(rows.map(r=>r.job.id), [0,1,2,3,4]);
  assert.deepEqual(browseOrder([]),[]);
});

test('띄어쓰기가 있는 기술과 단일 키워드를 함께 입력해도 일치한다', () => {
  const job = { title:'Engineer',checked:new Date().toISOString(),skills:['Computer Vision','데이터 분석','Python','SQL'],years:[0,null] };
  const [item] = recommend([job],{skills:'computer vision, 데이터 분석, Python SQL'});
  assert.deepEqual(item.matches,job.skills);
});
