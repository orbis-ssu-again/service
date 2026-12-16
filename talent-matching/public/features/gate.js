import { monthlyLabel } from './pricing.js';
import { el } from '../ui.js';
import { icon } from './icons.js';

export function gate(title,count,subscriptions) {
  return el('section',{class:'gate'},
    el('div',{'aria-hidden':'true',class:'veil'},Array.from({length:Math.min(count,2)},()=>el('div',{},el('i'),el('div',{},el('b'),el('span'),el('span'))))),
    el('div',{class:'unlock'},el('strong',{},icon('lock',17),title),subscriptions
      ?el('a',{class:'sun',href:'/subscribe'},monthlyLabel+' 구독 알아보기',icon('arrow',17))
      :el('p',{},'지금은 구독 신청을 받지 않습니다.')));
}
