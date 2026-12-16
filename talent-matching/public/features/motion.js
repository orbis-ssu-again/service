const preference=matchMedia('(prefers-reduced-motion: reduce)');
const easing='cubic-bezier(.2,.72,.21,1)';

// Keep unchanged rows stationary while filtering or adding another page.
export function animateRows(list,rows) {
  if (preference.matches || !list.animate) return list.replaceChildren(...rows);
  const position = node=>[node.querySelector('a').href,node.getBoundingClientRect().top];
  const prior = new Map([...list.querySelectorAll('article')].map(position));
  list.replaceChildren(...rows);
  const layout=rows.map(position);
  let entering=0;
  rows.forEach((row,index)=>{
    const [url,top]=layout[index];
    if (top>innerHeight+120||top< -200) return;
    if(!prior.has(url)) {
      row.animate([{opacity:0,transform:'translateY(9px)'},{opacity:1,transform:'translateY(0)'}],
        {duration:300,delay:Math.min(entering++*34,160),easing,fill:'backwards'});
    } else {
      const delta=prior.get(url)-top;
      if(Math.abs(delta)>1) row.animate([{transform:'translateY('+Math.max(-64,Math.min(64,delta))+'px)'},{transform:'none'}],{duration:290,easing});
    }
  });
}

export function revealOnScroll(root) {
  if(preference.matches || !root.animate || !window.IntersectionObserver) return;
  const observer=new IntersectionObserver(entries=>{
    let index=0;
    for (const {target,isIntersecting} of entries) {
      if(!isIntersecting) continue;
      observer.unobserve(target);
      if(preference.matches) continue;
      target.animate([{opacity:0,transform:'translateY(20px)'},{opacity:1,transform:'translateY(0)'}],
        {duration:550,delay:index++*54,easing,fill:'backwards'});
    }
  },{rootMargin:'0px 0px -6% 0px'});
  for(const item of root.querySelectorAll('.section-head,.live-posts a,.how > div,.how li'))observer.observe(item);
}
