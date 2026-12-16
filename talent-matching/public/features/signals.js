import { categories } from './recommend.js';

// Only these labels leave the browser when a LinkedIn profile is imported.
export const skills = ['PyTorch','Python','Rust','Linux','NPU','C++','Verilog','FPGA','Go','Kubernetes','LLM','데이터 분석','Docker','TensorFlow','JAX','영상','Figma','디자인','FastAPI','콘텐츠','TypeScript','React','RAG','세일즈','B2B','SaaS','JavaScript','CRM','고객 경험','마케팅','영업','MLOps','SQL','AWS','브랜딩','Java','Kotlin','Node.js','프로젝트 관리','Computer Vision','CUDA','Spring','Swift','OpenCV','Data Analysis'];
const aliases = {Python:'파이썬',React:'리액트|reactjs',Java:'자바(?!스크립트)',JavaScript:'자바스크립트',TypeScript:'타입스크립트',Go:'golang',Kubernetes:'쿠버네티스|k8s','Node.js':'nodejs|노드',Figma:'피그마',SQL:'mysql|postgresql',SaaS:'서비스형 소프트웨어',LLM:'대규모 언어 모델'};
const patterns = skills.map(s=>[s,new RegExp('(?:^|[^a-z0-9])(?:'+s.replace(/[+.]/g,'\\$&')+(aliases[s]?'|'+aliases[s]:'')+')(?![a-z0-9])','i')]);
export function signals(text) {
  const normalized=text.normalize('NFKC').replace(/\s+/g,' ').replace(/\b(?:www\.)?linkedin\.com\/\S+/gi,' ').replace(/https?:\/\/\S+/gi,' ').replace(/서버\s*개발|백앤드|백엔드/g,'백엔드').replace(/프론트(?!엔드)/g,'프론트엔드').replace(/서비스\s*기획/g,'기획');
  const roles=categories.filter(([,pattern])=>pattern.test(normalized)).map(([name])=>name);
  const experience=normalized.match(/(?:경력\s*|총\s*)(\d{1,2})\s*년|(\d{1,2})\s*년\s*(?:차|경력)|(\d{1,2})\+?\s*years? (?:of )?experience/i);
  const years=experience?.slice(1).find(Boolean) ?? (/신입|무경력|경력\s*없|new grad/i.test(normalized)?'0':'');
  return {roles:roles.filter(name=>name!=='소프트웨어'||roles.length===1),
    skills:patterns.filter(([,pattern])=>pattern.test(normalized)).map(([name])=>name),years};
}
