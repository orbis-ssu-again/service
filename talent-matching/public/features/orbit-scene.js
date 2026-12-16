// Three.js r187, self-hosted subset. The eclipse plate provides the distant
// corona. Everything in front of it shares a depth buffer, including the moons.
import * as T from '../vendor/three.js';

const vertex = `
  varying vec3 vLocal, vNormal;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vLocal = position;
    vNormal = normalMatrix * normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

const terrain = `
  uniform sampler2D noiseMap;
  float sampleRock(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f*f*(3.-2.*f);
    vec2 st = i.xy + vec2(37.,17.)*i.z + f.xy;
    vec2 v = texture2D(noiseMap, (st+.5)/256.).rg;
    return mix(v.x,v.y,f.z);
  }
  float relief(vec3 p) {
    float a = .54, h = 0.;
    for(int i=0; i<6; i++) {
      h += a * sampleRock(p);
      a *= .52;
      p = p.yzx * 2.13 + vec3(17.1, 40., 1.6);
    }
    return h;
  }`;

const planet = terrain + `
  varying vec3 vLocal, vNormal;
  uniform float time;
  void main(){
    vec3 n = normalize(vNormal);
    vec3 p = normalize(vLocal);
    float d = max(0.,1.-length(n.xy));
    float l = dot(n.xy,vec2(-.81,.58643));
    float key = pow(max(0.,(l+1.)*.5),3.);
    float h = relief(6.*p);
    float dust = relief(77.*p+5.*h);
    float crags = exp(2.8*(h-.5)+1.65*(dust-.5));
    float ember = smoothstep(.62,.84,dust)*smoothstep(.52,.72,h);
    vec3 base = vec3(.019,.023,.037) + vec3(.018,.022,.032)*crags*(.28+.72*(1.-n.z));
    base += vec3(.65,.245,.074)*ember*.26;
    float air = (.22*exp(-d*7.)*crags+.45*exp(-d*21.)+.93*exp(-d*76.))*key;
    float glare = exp(-length(n.xy-vec2(-.81,.58643))*15.);
    float heat = key*(2.8*exp(-235.*d)+.6*exp(-55.*d)*crags);
    vec3 rgb = base + air*vec3(1.,.24,.055) + heat*vec3(.95,.60,.31);
    rgb += vec3(1.,.47,.14)*glare*2.;
    rgb += vec3(.14,.07,.035)*exp(-d*85.);
    gl_FragColor=vec4(rgb,1.);
  }`;

const moon = `
  varying vec3 vNormal;
  uniform float warm;
  void main() {
    vec3 n = normalize(vNormal);
    float rim=pow(1.-max(n.z,0.),2.);
    float s=dot(n,normalize(vec3(-.73,.58,.18)));
    vec3 surface=mix(vec3(.20,.21,.24),vec3(.92,.26,.075),warm);
    vec3 color=vec3(.05,.04,.05)+surface*(.21+max(0.,s))+
      vec3(1.,.72,.48)*(rim*.9+pow(max(s,0.),4.)*.86);
    gl_FragColor=vec4(color,1.);
  }`;

const corona = terrain + `
  varying vec3 vLocal;
  uniform float time;
  void main() {
    vec2 p = vLocal.xy;
    float edge=length(p)-1.;
    if(edge < 0. || edge > .65) discard;
    float key = pow((1.+dot(normalize(p),vec2(-.81,.58643)))*.5,4.);
    float gas = relief(vec3(p*11.,time*.071));
    float f = relief(vec3(p*34.+4.*gas,time*.11));
    float plume=pow(clamp((f+gas-.7),0.,1.),2.)*exp(-edge*8.);
    gl_FragColor=vec4(vec3(1.,.31,.07)*(plume+exp(-edge*56.)*.36),key);
  }`;

const glow = `
  varying vec2 vUv;
  uniform float flare;
  uniform float time;
  void main() {
    vec2 p = vUv-.5;
    float d=length(p);
    float b = exp(-d*12.)+.8*exp(-d*42.);
    b+=flare*(.46*exp(-abs(p.y)*260.-abs(p.x)*7.)+.24*exp(-d*8.))*(1.+.07*sin(time*1.5));
    gl_FragColor=vec4(vec3(1.,.50,.20)*b,(1.-smoothstep(.32,.5,d)));
  }`;

function noiseTexture(random) {
  const bytes = new Uint8Array(256*256*4);
  for(let i=0;i<65536;i++) bytes[i*4]=random()*256;
  for(let i=0;i<65536;i++){
    const neighbor=((i+37)&255)+(((i>>8)+17)&255)*256;
    bytes[4*i+1]=bytes[4*neighbor];
  }
  const texture=new T.DataTexture(bytes,256,256);
  texture.magFilter=texture.minFilter=T.LinearFilter;
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.needsUpdate=true;
  return texture;
}

// Construct a thin ribbon in projected space so even edge-on arcs stay smooth.
// Tail brightness is measured by angular distance to each satellite.
function track(radius,angle,inclination,phase,period,warm,scale,shared){
  const frame = new T.Group();
  frame.rotation.order='ZYX';
  frame.rotation.z=angle;
  frame.rotation.x=inclination;
  const steps=384, positions=[],coords=[],indices=[];
  for(let i=0;i<=steps;i++){
    const t=2*Math.PI*i/steps;
    for(const side of [-1,1]){
      positions.push(Math.cos(t)*radius,Math.sin(t)*radius,0);
      coords.push(t,side);
    }
    const k=i*2;
    if(i<steps) indices.push(k,k+1,k+2,k+2,k+1,k+3);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(positions),3));
  geometry.setAttribute('uv',new T.BufferAttribute(new Float32Array(coords),2));
  geometry.setIndex(indices);
  const orbit = {value:phase};
  const material=new T.ShaderMaterial({
    uniforms:{...shared,orbit,warm:{value:warm},size:{value:scale}},
    vertexShader:`
      varying vec2 v;
      uniform float pixel;
      void main(){
        vec3 tangent = normalMatrix * vec3(-sin(uv.x),cos(uv.x),0.);
        vec4 center=modelViewMatrix*vec4(position,1.);
        center.xy+=normalize(vec2(-tangent.y,tangent.x))*uv.y*pixel*2.;
        gl_Position=projectionMatrix*center;
        v=uv;
      }`,
    fragmentShader:`
      varying vec2 v;
      uniform float orbit,warm,size;
      void main(){
        float arc = mod(v.x-orbit+6.283185,6.283185);
        float tail = exp(-arc*3.9);
        float width=.36+tail*.39;
        float falloff=1.-smoothstep(.0,width,abs(v.y));
        vec3 tint=mix(vec3(.95,.83,.70),vec3(1.,.46,.20),warm);
        gl_FragColor=vec4(tint*(.8+.7*tail),falloff*(size+tail*.9));
      }`,
    transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending
  });
  frame.add(new T.Mesh(geometry,material));
  const pebble=new T.Mesh(new T.SphereGeometry(.036*scale,32,24),
    new T.ShaderMaterial({vertexShader:vertex,fragmentShader:moon,uniforms:{warm:{value:warm}}}));
  frame.add(pebble);
  const halo=light(.32*scale,0,shared);
  return {frame,halo,update(t,tilt){
    const a=phase-t*Math.PI*2/period;
    orbit.value=a;
    frame.rotation.x=inclination+tilt;
    pebble.position.set(radius*Math.cos(a),radius*Math.sin(a),0);
    pebble.getWorldPosition(halo.position);
  }};
}

function light(size,flare,shared){
  return new T.Mesh(new T.PlaneGeometry(size,size),new T.ShaderMaterial({
    uniforms:{...shared,flare:{value:flare}},vertexShader:vertex,fragmentShader:glow,
    transparent:true,depthWrite:false,blending:T.AdditiveBlending
  }));
}

function stars(random,shared){
  const points=[];
  for(let i=0;i<1450;i++)points.push(random()*4.1-2.05,random()*4.1-2.05,random()*1.6-4);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(points),3));
  return new T.Points(geometry,new T.ShaderMaterial({
    uniforms:shared,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`
      uniform float time,dpr;
      varying float intensity;
      void main(){
        float b=fract(97.73*position.z);
        intensity=(.16+.76*pow(b,5.))*(.77+.23*sin(time+position.x*260.));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=(1.25+1.8*pow(b,7.))*dpr;
      }`,
    fragmentShader:`
      varying float intensity;
      void main(){
        float a=1.-smoothstep(.0,.5,length(gl_PointCoord-.5));
        gl_FragColor=vec4(.99,.89,.79,intensity*a);
      }`
  }));
}

export function createScene(layer,paused) {
  const canvas=document.createElement('canvas');
  const context=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'});
  if(!context) return;
  const renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true});
  const scene=new T.Scene();
  const half=1/.48;
  const plate = new T.Texture(layer.querySelector('img'));
  plate.needsUpdate=true;
  const backdrop = new T.Mesh(new T.PlaneGeometry(half*2,half*2), new T.ShaderMaterial({
    uniforms:{plate:{value:plate}},vertexShader:vertex,
    fragmentShader:'uniform sampler2D plate; varying vec2 vUv; void main(){gl_FragColor=texture2D(plate,vUv);}'
  }));
  backdrop.position.z=-6;
  scene.add(backdrop);
  const camera=new T.OrthographicCamera(-half,half,half,-half,.1,15);
  camera.position.z=6;
  let seed=112;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const texture=noiseTexture(random);
  const shared={time:{value:0},noiseMap:{value:texture},pixel:{value:0},dpr:{value:1}};
  const body=new T.Mesh(new T.SphereGeometry(1,160,112),new T.ShaderMaterial({
    vertexShader:vertex,fragmentShader:planet,uniforms:shared
  }));
  const atmosphere=new T.Mesh(new T.PlaneGeometry(3.35,3.35),new T.ShaderMaterial({
    vertexShader:vertex,fragmentShader:corona,uniforms:shared,transparent:true,
    depthWrite:false,blending:T.AdditiveBlending
  }));
  atmosphere.position.z=-1.2;
  const sun=light(1.12,1,shared);
  sun.position.set(-.81,.58643,1.1);
  const dust=stars(random,shared);
  const system=new T.Group();
  const paths=[
    track(1.93,.56,-1.27,4.64,63,.2,.56,shared),
    track(1.60,.46,-1.32,3.83,41,.97,1.05,shared),
    track(1.36,.31,-1.28,5.25,32,.48,.74,shared)
  ];
  scene.add(body,atmosphere,sun,dust,system);
  for(const path of paths){system.add(path.frame);scene.add(path.halo);}
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const life=new AbortController();
  const listen=(node,event,fn)=>node.addEventListener(event,fn,{signal:life.signal,passive:true});
  let visible=true,done=false,id=0,previous=0,elapsed=0,x=0,y=0,tx=0,ty=0;
  const playing=()=>visible&&!document.hidden&&!paused&&!reduced.matches&&!done;
  const start=()=>{
    if(playing()&&!id) {previous=performance.now();id=requestAnimationFrame(tick);}
    if(!playing()&&id){cancelAnimationFrame(id);id=0;}
  };
  function tick(now){
    id=0;
    if(!playing())return;
    if(now-previous>=1000/60-1){
      const dt=Math.min((now-previous)*.001,.066);
      previous=now;
      elapsed+=dt;
      x+=(tx-x)*(1-Math.exp(-4*dt));
      y+=(ty-y)*(1-Math.exp(-4*dt));
      draw();
    }
    id=requestAnimationFrame(tick);
  }
  function draw(){
    shared.time.value=elapsed;
    body.rotation.y=elapsed*.043+x*.09;
    body.rotation.x=.28+y*.06;
    system.rotation.z=x*.065+.04*Math.sin(elapsed*.17);
    system.rotation.y=x*.085;
    dust.position.set(x*.064,-y*.045,0);
    for(const path of paths)path.update(elapsed,y*.083);
    renderer.render(scene,camera);
  }
  function resize(){
    const width=Math.max(1,layer.clientWidth);
    const size=Math.min(Math.round(width*devicePixelRatio),width<880?1120:1550);
    shared.pixel.value=2*half/width;
    shared.dpr.value=size/width;
    renderer.setSize(size,size,false);
    draw();
  }
  const observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;start();});
  const resizer=new ResizeObserver(resize);
  function dispose(){
    if(done)return;
    done=true;start();life.abort();observer.disconnect();resizer.disconnect();
    layer.classList.remove('is-3d');
    scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
    plate.dispose();texture.dispose();renderer.dispose();canvas.remove();
  }
  renderer.debug.onShaderError=()=>{throw new Error('Orbit shader compilation failed');};
  try {resize();} catch(error){dispose();throw error;}
  layer.append(canvas);
  layer.classList.add('is-3d');
  listen(canvas,'webglcontextlost',dispose);
  listen(window,'pagehide',e=>{if(!e.persisted)dispose();});
  listen(document,'visibilitychange',start);
  listen(reduced,'change',start);
  listen(window,'pointermove',e=>{
    if(e.pointerType==='touch'||!playing())return;
    tx=e.clientX/innerWidth*2-1;ty=e.clientY/innerHeight*2-1;
  });
  listen(document.documentElement,'pointerleave',()=>{tx=ty=0;});
  observer.observe(layer.closest('.space'));resizer.observe(layer);
  start();
  return {pause(value){paused=value;start();}};
}
