import { revealOnScroll } from './motion.js';
import { el } from '../ui.js';
import { icon } from './icons.js';
import { monthlyLabel } from './pricing.js';
import { discovery } from '../api-client.js';
import { logos } from './jobs.js';

function svg(tag,attrs,...children) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
  node.append(...children);
  return node;
}

function sky() {
  const rings = svg('svg',{viewBox:'-500 -500 1000 1000',class:'rings'},
    svg('mask',{id:'shadow'},svg('rect',{x:-500,y:-500,width:1000,height:1000,fill:'white'}),svg('circle',{r:241,fill:'black'})));
  for(const [rx,ry,angle,color,width] of [
    [473,143,-31,'#ffc19c61',.6],[383,98,-26,'#ffe9d9bb',.76],[332,85,-21,'#ff864c99',.73]
  ]){
    const group = svg('g',{transform:'rotate('+angle+')',fill:'none',stroke:color,'stroke-width':width});
    const half = sweep=>'M-'+rx+' 0 A'+rx+' '+ry+' 0 0 '+sweep+' '+rx+' 0';
    group.append(svg('path',{d:half(1),mask:'url(#shadow)'}),svg('path',{d:half(0)}));
    if(rx!==332) {
      const node = svg('g',{stroke:'none'},
        svg('circle',{r:11,fill:'none',stroke:'#ffd5ba88','stroke-width':.7}),
        svg('circle',{r:4.2,fill:rx===383?'#ff782e':'#fff4de',class:'ember'}));
      const position=t=>[rx*Math.cos(t),ry*Math.sin(t)];
      const t=rx===383?2.52:.69;
      node.setAttribute('transform','translate('+position(t).join(' ')+')');
      group.append(node);
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        node.append(svg('animateTransform',{attributeName:'transform',type:'translate',dur:rx===383?'18s':'23s',repeatCount:'indefinite',
          values:Array.from({length:121},(_,i)=>position(t+.34*Math.sin(i*Math.PI/60)).join(' ')).join(';')}));
      }
    }
    rings.append(group);
  }
  return el('div',{class:'world','aria-hidden':'true'},el('img',{src:'/eclipse.jpg',alt:'',fetchpriority:'high',width:2250,height:2250}),rings);
}

export function mount(root) {
  const strip=el('div',{class:'live-posts'});
  const skyLayer=sky();
  let scene,paused=false;
  const animation=skyLayer.querySelector('svg');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function sync(){
    if (paused||reduced.matches||skyLayer.classList.contains('is-3d')) animation.pauseAnimations();
    else animation.unpauseAnimations();
    scene?.pause(paused);
  }
  reduced.addEventListener('change',sync);
  new MutationObserver(sync).observe(skyLayer,{attributes:true,attributeFilter:['class']});
  Promise.all([import('./orbit-scene.js'),skyLayer.querySelector('img').decode()]).then(([module])=>{
    if(skyLayer.isConnected) scene=module.createScene(skyLayer,paused);
    sync();
  }).catch(()=>sync());
  const control=el('button',{class:'orbit-pause',type:'button','aria-label':'궤도 애니메이션 일시 정지',onclick:()=>{
    paused=!paused;sync();
    control.setAttribute('aria-label',paused?'궤도 애니메이션 재생':'궤도 애니메이션 일시 정지');
    control.classList.toggle('paused',paused);
  }});
  root.replaceChildren(el('section',{class:'space'},
    el('div',{class:'hero-inner'},skyLayer,
      el('div',{class:'hero-copy'},
        el('span',{class:'overline'},'STARTUP CAREERS'),
        el('h1',{},'채용의',el('br'),'새로운 궤도',el('span',{},'.')),
        el('p',{},'내 경험과 일하고 싶은 조건을 알려주세요.',el('br'),'ORBIS가 나를 찾는 스타트업과 연결해 드립니다.'),
        el('div',{class:'hero-links'},
          el('a',{class:'sun',href:'/recommend'},'추천받기',icon('external',21)),
          el('a',{href:'/jobs'},'공고 둘러보기',icon('arrow',19)))),
      el('div',{class:'foot-line'}, el('a',{href:'#openings'},icon('down',15),'SCROLL'),control))),
    el('section',{class:'live-section',id:'openings'},
      el('div',{class:'section-head'},el('h2',{},'지금 채용 중인 스타트업'),el('a',{href:'/jobs'},'공고 보기',icon('arrow',18))),
      strip),
    el('section',{class:'how'},el('div',{},el('span',{class:'overline'},'HOW IT WORKS'),el('h2',{},'다음 회사,',el('br'),'한 문장으로 찾아보세요.'),
      el('a',{class:'sun',href:'/recommend'},'맞춤 추천받기',icon('external',19))),
      el('ol',{},[
        ['원하는 팀을 설명하세요','“서울에서 Python을 쓰는 백엔드 팀에서 일하고 싶어요.”처럼 적어 보세요.'],
        ['경험을 더해 보세요','LinkedIn 프로필을 붙여넣거나 PDF를 올리면 직무와 기술을 분석합니다.'],
        ['내게 맞는 회사를 확인하세요','서로 다른 스타트업을 최대 세 곳까지 고릅니다. 추천 이유를 확인하고 기업 공고에서 직접 지원하세요.'],
      ].map(([heading,body],i)=>el('li',{},el('span',{},'0'+(i+1)),el('div',{},el('h3',{},heading),el('p',{},body)))))));
  if(document.body.dataset.subscriptions==='true') root.append(
    el('section',{class:'membership-banner'},el('div',{},el('h2',{},'구직자 구독 · '+monthlyLabel),el('p',{},'모든 공고를 열고, 횟수 제한 없이 내게 맞는 팀을 찾아보세요.')),
      el('a',{href:'/subscribe',class:'sun'},'구독 알아보기',icon('arrow'))));
  void discovery('feed').then(({jobs})=>{
    const unique = new Map();
    for (const j of jobs) if (!unique.has(j.company)) unique.set(j.company,j);
    strip.replaceChildren(...[...unique.values()].slice(0,4).map(job=>el('a',{href:job.url,target:'_blank',rel:'noopener noreferrer'},
      el('img',{src:'/companies/'+logos[job.company],width:38,height:38,alt:''}),
      el('strong',{},job.company),el('span',{},job.title),icon('external',17))));
    if (!unique.size) strip.append(el('p',{},'새 공고를 확인하고 있습니다.'));
  }).catch(()=>strip.replaceChildren(el('a',{href:'/jobs'},'채용 공고 확인하기'))).finally(()=>revealOnScroll(root));
}
