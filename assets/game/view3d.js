/* ============================================================
   VENOM RUN — the 3D view (three.js, WebGL2).
   Draws a run; never changes one. Everything in the world is bent by the same vertex
   function, so the road rolls over the horizon and snakes left and right as one piece.
   All shading is hand-written and unlit-by-three on purpose: one cheap "goo" look shared by
   every object is what keeps this at full frame rate on a phone.
   ============================================================ */
import * as THREE from '../3d/vendor/three.js';
import { raging, JUMP_T } from './core.js';
import { SKINS } from './skins.js';

const LW = 2.3, SPEED = 16, FAR = 92, HI = 1.35;     // lane width · units per second · draw distance · height scale
const col = (h) => new THREE.Color(h);
const P = { slime: col('#8dff2b'), slime2: col('#d6ff9a'), venom: col('#1d5a00'), blood: col('#ff1f2e'), alien: col('#9b3cff'), alien2: col('#d08bff'), gold: col('#ffb02b'), ink: col('#f2efe9'), night: col('#050b04') };
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

const BEND = /* glsl */`uniform vec2 uBend; vec3 bend(vec3 p){ float d=max(0.,-p.z); return p+vec3(uBend.x*d*d,uBend.y*d*d,0.); }`;
const NOISE = /* glsl */`float h2(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}`;
const OUT = /* glsl */`
#include <tonemapping_fragment>
#include <colorspace_fragment>`;

export function createView(canvas, { mobile = false, reduced = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
  renderer.toneMapping = 0;                                       // none: film curves turn neon red into salmon
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(56, 1, 0.1, 400);
  const U = { uBend: { value: new THREE.Vector2(0, -0.0013) }, uTime: { value: 0 }, uSong: { value: 0 }, uBeatPos: { value: 0 }, uBeatLen: { value: 0.43 }, uPulse: { value: 0 }, uBass: { value: 0 }, uRage: { value: 0 }, uKing: { value: 0 }, uMood: { value: 0 }, uLane: { value: 0 }, uFog: { value: P.night.clone() }, uEnergy: { value: 0.5 } };
  const trash = [];
  const own = (x) => { trash.push(x); return x; };

  /* ---------- the one material nearly everything wears ---------- */
  function goo({ color = P.slime, rim = P.slime2, emis = 0.25, rimPow = 2.2, rimAmt = 1.1, shine = 0.9, frag = '', vary = '', varyV = '', uniforms = {}, transparent = false } = {}) {
    return own(new THREE.ShaderMaterial({
      transparent, uniforms: { ...U, uC: { value: color.clone() }, uRim: { value: rim.clone() }, uEmis: { value: emis }, uHot: { value: 0 }, ...uniforms },
      vertexShader: `${BEND} ${vary} varying vec3 vN,vV,vW; varying vec2 vUv2; varying float vD; varying vec3 vC;
        void main(){ vec4 p=vec4(position,1.); vec3 n=normal; vUv2=uv; vC=vec3(1.);
        #ifdef USE_INSTANCING
          p=instanceMatrix*p; n=mat3(instanceMatrix)*n;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vC=instanceColor;
        #endif
          p=modelMatrix*p; n=mat3(modelMatrix)*n; vW=p.xyz; vD=-p.z; ${varyV}
          vec4 mv=viewMatrix*vec4(bend(p.xyz),1.); vN=normalize(mat3(viewMatrix)*n); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uC,uRim,uFog; uniform float uEmis,uTime,uPulse,uRage,uKing,uHot,uSong; ${vary} varying vec3 vN,vV,vW,vC; varying vec2 vUv2; varying float vD; ${NOISE}
        void main(){ vec3 N=normalize(vN),V=normalize(vV); vec3 c=uC*vC; vec3 rimC=uRim; float em=uEmis; float alpha=1.;
          ${frag}
          float nv=max(dot(N,V),0.); float f=pow(1.-nv,${rimPow.toFixed(2)});
          float l=.28+.72*max(dot(N,normalize(vec3(.25,.9,.45))),0.);
          float s=pow(max(dot(reflect(-V,N),normalize(vec3(-.35,.8,.45))),0.),38.)*${shine.toFixed(2)};
          vec3 o=c*l*.8+c*em+rimC*f*${rimAmt.toFixed(2)}+vec3(s);
          o=mix(o,vec3(1.6,1.5,1.2),uHot);
          o=mix(o,uFog,smoothstep(${(FAR * 0.62).toFixed(1)},${FAR.toFixed(1)},vD));
          gl_FragColor=vec4(o,alpha); ${OUT} }`,
    }));
  }

  /* ---------- sky: a record the size of the moon, spinning at the end of the road ---------- */
  const skyMat = own(new THREE.ShaderMaterial({
    depthWrite: false, uniforms: { ...U, uSkin: { value: P.slime.clone() } },
    vertexShader: 'varying vec2 vP; void main(){ vP=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform float uTime,uPulse,uRage,uKing,uMood,uBass,uSong; uniform vec3 uFog; varying vec2 vP; ${NOISE}
      void main(){
        vec3 acc=mix(vec3(.27,1.,.03),vec3(.33,.05,1.),uMood); acc=mix(acc,vec3(1.,.42,.03),uRage*.8); acc=mix(acc,vec3(1.,.012,.03),uKing*(1.-uRage));
        float h=clamp((vP.y+14.)/120.,0.,1.);
        vec3 c=mix(uFog+acc*.05,vec3(.0015,.001,.003),pow(h,.42));
        float haze=exp(-max(vP.y+6.,0.)*.045); c+=acc*haze*(.028+.03*uPulse);
        vec2 g=vP*.32; vec2 id=floor(g); float r=h2(id); vec2 o=fract(g)-.5; c+=vec3(.8,1.,.75)*smoothstep(.09,.0,length(o))*step(.93,r)*(.25+.75*r)*(.5+.5*sin(uTime*2.+r*90.))*h;
        c+=acc*.016*smoothstep(.45,.9,vn(vP*.035+vec2(uTime*.02,0.)))*(1.-h);
        vec2 q=vP-vec2(0.,25.); float d=length(q),R=25.+uPulse*.7; float a=atan(q.y,q.x);
        c+=acc*exp(-max(d-R,0.)*.12)*(.10+.16*uPulse+.10*uBass);
        if(d<R){
          float spin=a+uTime*.9; float gr=.5+.5*sin(d*7.); float gap=smoothstep(.0,.35,abs(sin(d*.62)));
          float sh=pow(abs(cos(spin)),26.)+.6*pow(abs(cos(spin*1.+1.9)),40.);
          vec3 rec=vec3(.004,.006,.004)+acc*(.012+.02*gr)*gap+acc*sh*(.10+.10*gr)*gap;
          float lab=smoothstep(9.3,9.,d); vec3 lc=acc*(.55+.3*uPulse); 
          float ring=smoothstep(.25,.0,abs(d-7.6)); lc*=1.-.6*ring; float words=step(.35,vn(vec2(spin*7.,d*1.1)))*smoothstep(4.,4.3,d)*smoothstep(6.9,6.6,d); lc*=1.-.55*words;
          rec=mix(rec,lc,lab); rec=mix(rec,vec3(0.),smoothstep(1.2,.95,d)); rec+=acc*smoothstep(.7,0.,abs(d-R+.5))*(1.+1.5*uPulse);
          c=rec*smoothstep(-3.,16.,vP.y+2.)+c*.1;
        }
        gl_FragColor=vec4(c,1.); ${OUT} }`,
  }));
  const sky = new THREE.Mesh(own(new THREE.PlaneGeometry(520, 260)), skyMat); sky.position.set(0, 0, -190); sky.renderOrder = -10; scene.add(sky);

  /* ---------- the road, and the swamp it runs through ---------- */
  const RL = FAR + 16;
  const roadGeo = own(new THREE.PlaneGeometry(1, 1, 24, 70)); roadGeo.rotateX(-Math.PI / 2);
  const roadMat = own(new THREE.ShaderMaterial({
    transparent: true, uniforms: { ...U },
    vertexShader: `${BEND} varying vec3 vW; void main(){ vec4 p=modelMatrix*vec4(position,1.); vW=p.xyz; gl_Position=projectionMatrix*viewMatrix*vec4(bend(p.xyz),1.); }`,
    fragmentShader: `uniform float uTime,uPulse,uRage,uKing,uMood,uBeatPos,uBeatLen,uLane,uEnergy,uSong; uniform vec3 uFog; varying vec3 vW; ${NOISE}
      float line(float d,float w){ return smoothstep(w,0.,abs(d)); }
      void main(){
        vec3 acc=mix(vec3(.27,1.,.03),vec3(.38,.07,1.),uMood); acc=mix(acc,vec3(1.,.42,.03),uRage); acc=mix(acc,vec3(1.,.02,.05),uKing*(1.-uRage)*.85);
        float d=-vW.z, x=vW.x, lw=${LW.toFixed(2)}, half_=lw*1.5+.28;
        float zz=d+uSong*${SPEED.toFixed(1)};
        float edge=half_+.16*sin(zz*.9)+.22*(vn(vec2(zz*.7,sign(x)*4.))-.5);
        float ax=abs(x); if(ax>edge) discard;
        float fw=.02+d*.0016;
        vec3 c=vec3(.0025,.005,.003)+acc*.004;
        float b=uBeatPos+d/(${SPEED.toFixed(1)}*uBeatLen); float bf=abs(fract(b+.5)-.5)*uBeatLen*${SPEED.toFixed(1)}; float bar=step(abs(fract(b/4.+.125)-.125)*4.,.25);
        c+=acc*smoothstep(fw+.045,fw*.3,bf)*mix(.10,.55,bar);
        c+=acc*smoothstep(fw*1.4+.05,0.,abs(ax-lw*.5))*(.16+.22*uPulse);
        float lane=smoothstep(lw*.55,lw*.1,abs(x-uLane*lw)); c+=acc*lane*(.018+.022*uPulse)*exp(-max(d,0.)*.05);
        float wv=fract(uBeatPos)*30.; c+=acc*smoothstep(2.4,0.,abs(d-wv))*(1.-fract(uBeatPos))*.09*(.4+uEnergy);
        float gl=pow(1.-clamp(ax/half_,0.,1.),1.5)*smoothstep(22.,80.,d); c+=acc*gl*.10;            // the record's reflection in the wet road
        c+=acc*(smoothstep(.36,.0,edge-ax)*.55+smoothstep(.10,0.,edge-ax)*.9)*(.75+.5*uPulse);
        c=mix(c,uFog+acc*.05,smoothstep(${(FAR * 0.7).toFixed(1)},${FAR.toFixed(1)},d));
        gl_FragColor=vec4(c,1.); ${OUT} }`,
  }));
  const road = new THREE.Mesh(roadGeo, roadMat); road.scale.set(LW * 3 + 1.4, 1, RL); road.position.z = -(RL / 2 - 14); road.frustumCulled = false; scene.add(road);

  const swampMat = own(new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexShader: `${BEND} varying vec3 vW; void main(){ vec4 p=modelMatrix*vec4(position,1.); vW=p.xyz; gl_Position=projectionMatrix*viewMatrix*vec4(bend(p.xyz),1.); }`,
    fragmentShader: `uniform float uTime,uPulse,uRage,uKing,uMood,uSong; uniform vec3 uFog; varying vec3 vW; ${NOISE}
      void main(){ vec3 acc=mix(vec3(.12,.6,.02),vec3(.22,.05,.7),uMood); acc=mix(acc,vec3(.8,.3,.03),uRage*.7); acc=mix(acc,vec3(.75,.01,.03),uKing*(1.-uRage));
        float d=-vW.z; vec2 q=vec2(vW.x,d+uSong*${SPEED.toFixed(1)}); float n=vn(q*.16+uTime*.05)*.65+vn(q*.41-uTime*.07)*.35;
        float k=n*9.-uTime*.25; float w=.06+d*.004; float ln=smoothstep(w,0.,abs(fract(k)-.5));
        vec3 c=vec3(.0012,.003,.0015)+acc*.006*n+acc*ln*(.05+.08*uPulse)*smoothstep(80.,10.,d);
        c=mix(c,uFog+acc*.05,smoothstep(40.,${FAR.toFixed(1)},d)); gl_FragColor=vec4(c,1.); ${OUT} }`,
  }));
  const swampGeo = own(new THREE.PlaneGeometry(1, 1, 30, 40)); swampGeo.rotateX(-Math.PI / 2);
  const swamp = new THREE.Mesh(swampGeo, swampMat); swamp.scale.set(190, 1, RL + 10); swamp.position.set(0, -1.5, road.position.z); swamp.frustumCulled = false; scene.add(swamp);

  /* ---------- a skyline of level meters, one band of the song each ---------- */
  const TN = 26, TGAP = 8.5, m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), pv = V3(), sv = V3(), ev = new THREE.Vector3();
  const towers = new THREE.InstancedMesh(own(new THREE.BoxGeometry(1, 1, 1)), goo({
    color: col('#050806'), rim: col('#0b1a08'), emis: 0.2, rimAmt: 0.5, shine: 0.1,
    frag: `float sg=fract(vW.y*1.55); float lit=step(.28,sg); float cx=fract(vUv2.x*3.); float face=smoothstep(.04,.10,cx)*smoothstep(.96,.90,cx); float ht=clamp((vW.y+1.)/11.,0.,1.);
      vec3 lc=mix(vec3(.10,.75,.02),vec3(.95,.55,.02),smoothstep(.3,.62,ht)); lc=mix(lc,vec3(1.,.03,.06),smoothstep(.62,.9,ht)); lc=mix(lc,vec3(1.,.02,.05),uKing*.8);
      c+=lc*lit*face*step(abs(N.y),.6)*(.10+.26*uPulse);`,
  }), TN * 2);
  towers.instanceMatrix.setUsage(THREE.DynamicDrawUsage); towers.frustumCulled = false; scene.add(towers);
  const towerH = new Float32Array(TN * 2).fill(1);

  /* ---------- things on the road ---------- */
  const inst = (geo, mat, n) => { const m = new THREE.InstancedMesh(own(geo), mat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.count = 0; scene.add(m); return m; };
  const orbs = inst(new THREE.IcosahedronGeometry(0.4, mobile ? 3 : 4), goo({ color: col('#4fe013'), rim: P.slime2, emis: 0.3, rimPow: 2.2, rimAmt: 0.8 }), 72);
  const gems = inst(new THREE.OctahedronGeometry(0.62, 0), goo({ color: P.alien, rim: P.alien2, emis: 0.5, rimPow: 1.4, rimAmt: 0.8, shine: 1.4 }), 24);
  const pips = inst(new THREE.IcosahedronGeometry(0.11, 1), goo({ color: P.slime, rim: P.slime2, emis: 1.2 }), 160);
  const fangGeo = (() => {                                       // three thorns out of one root
    const parts = [[0, 0, 0, 1.75, 0.36, 0], [-0.46, 0, 0.12, 1.1, 0.25, 0.3], [0.46, 0, 0.1, 1.2, 0.26, -0.28], [0.05, 0, -0.42, 0.95, 0.22, 0]].map(([x, , z, h, r, tilt]) => { const g = new THREE.CylinderGeometry(0.01, r, h, 7, 1); g.translate(0, h / 2, 0); g.rotateZ(tilt); g.translate(x, 0, z); return g; });
    return merge(parts);
  })();
  const fangs = inst(fangGeo, goo({ color: col('#b30512'), rim: col('#ff3a2a'), emis: 0.12, rimPow: 2.0, rimAmt: 0.55, frag: 'float tip=smoothstep(.3,1.6,vW.y); c=mix(c*.35,vec3(1.,.03,.035),tip); em+=tip*(.15+.35*uPulse);' }), 64);
  const wallMat = goo({
    color: col('#ff1f2e'), rim: col('#ff8a7a'), emis: 0.6, transparent: true, rimAmt: 0.2, shine: 0.1,
    frag: `float wx=vW.x*1.7; float amp=.16*sin(wx*1.3+uTime*7.)+.1*sin(wx*3.7-uTime*11.)+.06*sin(wx*9.+uTime*23.); float y=(vUv2.y-.5)*1.; float a1=smoothstep(.10,.0,abs(y-amp)),a2=smoothstep(.28,.0,abs(y-amp*.6));
      float post=smoothstep(.46,.5,abs(vUv2.x-.5)); float base=smoothstep(.10,.0,vUv2.y)+smoothstep(.90,1.,vUv2.y)*.8; c=vec3(1.,.05,.08)*(a1*2.4+a2*.7+base*1.3+post*2.)+vec3(1.)*a1*.6; em=1.; alpha=clamp(a1+a2*.6+base+post+.16,0.,1.);`,
  }); wallMat.side = THREE.DoubleSide;
  const walls = inst(new THREE.PlaneGeometry(LW * 3 + 0.5, 1.05), wallMat, 6);

  /* king strikes: a lane lights up on the way in, then a red column drops into it on the beat */
  const stripMat = own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U },
    vertexShader: `${BEND} varying vec2 vQ; varying float vA; void main(){ vQ=uv; vec4 p=instanceMatrix*vec4(position,1.); vA=length(instanceMatrix[1].xyz); p=modelMatrix*p; gl_Position=projectionMatrix*viewMatrix*vec4(bend(p.xyz),1.); }`,
    fragmentShader: `uniform float uTime; varying vec2 vQ; varying float vA; void main(){ float e=smoothstep(.0,.18,vQ.x)*smoothstep(1.,.82,vQ.x); float s=.55+.45*step(.5,fract(vQ.y*9.-uTime*3.)); float ed=smoothstep(.14,.0,min(vQ.x,1.-vQ.x)); gl_FragColor=vec4(vec3(1.,.04,.06)*(e*s*.55+ed*.9)*vA*smoothstep(0.,.25,vQ.y),1.); ${OUT} }`,
  }));
  const stripGeo = new THREE.PlaneGeometry(LW * 0.9, 1, 1, 14); stripGeo.rotateX(-Math.PI / 2);
  const strips = inst(stripGeo, stripMat, 24); strips.renderOrder = 2;
  const beams = inst(new THREE.CylinderGeometry(0.5, 0.95, 1, 12, 1, true), goo({ color: col('#ff2030'), rim: col('#ffd0b0'), emis: 1.4, transparent: true, frag: 'float fl=vn(vec2(vUv2.x*8.,vUv2.y*5.-uTime*9.)); c*=.5+1.3*fl; alpha=clamp((1.-vUv2.y)*1.3*(.45+fl),0.,1.);' }), 24);

  /* soft light around things, and the sparks they burst into: one billboard shader */
  const glowGeo = own(new THREE.PlaneGeometry(1, 1));
  const glowMat = own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U },
    vertexShader: `${BEND} varying vec2 vQ; varying vec3 vC; varying float vD; void main(){ vQ=position.xy*2.; vC=instanceColor; vec3 c=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz; vD=-c.z; float s=length(instanceMatrix[0].xyz); vec4 mv=viewMatrix*vec4(bend(c),1.); mv.xy+=position.xy*s; gl_Position=projectionMatrix*mv; vec4 n=projectionMatrix*(mv+vec4(0.,0.,s*.6,0.)); gl_Position.z=n.z/n.w*gl_Position.w; }`,
    fragmentShader: `varying vec2 vQ; varying vec3 vC; varying float vD; void main(){ float d=length(vQ); float a=pow(max(1.-d,0.),2.4)+.6*pow(max(1.-d*2.4,0.),2.); gl_FragColor=vec4(vC*a*smoothstep(${FAR.toFixed(1)},${(FAR * 0.55).toFixed(1)},vD),1.); ${OUT} }`,
  }));
  const GN = 330, glows = new THREE.InstancedMesh(glowGeo, glowMat, GN); glows.instanceMatrix.setUsage(THREE.DynamicDrawUsage); glows.frustumCulled = false; glows.renderOrder = 5;
  glows.setColorAt(0, P.slime); glows.instanceColor.setUsage(THREE.DynamicDrawUsage); scene.add(glows);
  let gn = 0; const gc = new THREE.Color();
  const glow = (x, y, z, s, c, k) => { if (gn >= GN) return; m4.makeScale(s, s, s); m4.setPosition(x, y, z); glows.setMatrixAt(gn, m4); gc.copy(c).multiplyScalar(k); glows.setColorAt(gn++, gc); };
  const sparks = Array.from({ length: mobile ? 110 : 170 }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, ttl: 1, s: 0.2, c: P.slime })); let si = 0;
  function burst(x, y, z, n, c, { sp = 5, up = 3, s = 0.34, ttl = 0.6, back = 0 } = {}) {
    for (let i = 0; i < (reduced ? Math.ceil(n / 3) : n); i++) { const p = sparks[si = (si + 1) % sparks.length], a = Math.random() * 6.283, r = Math.random(); p.on = true; p.x = x; p.y = y; p.z = z; p.vx = Math.cos(a) * sp * r; p.vy = up * (0.3 + Math.random()); p.vz = Math.sin(a) * sp * r + back; p.life = p.ttl = ttl * (0.6 + Math.random() * 0.7); p.s = s * (0.5 + Math.random()); p.c = c; }
  }

  /* ---------- snakes: a tube rebuilt along a moving line every frame, plus a head ---------- */
  function tube(rings, sides, mat) {
    const g = own(new THREE.BufferGeometry()), N = rings * (sides + 1), pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), uv = new Float32Array(N * 2), idx = [];
    for (let i = 0; i < rings - 1; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2).setUsage(THREE.DynamicDrawUsage)); g.setIndex(idx);
    const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; scene.add(mesh);
    const c = Array.from({ length: rings }, () => V3()), rad = new Float32Array(rings), T = V3(), S = V3(), W = V3();
    return { mesh, c, rad, update(refv, len) {
      for (let i = 0, k = 0, u = 0; i < rings; i++) {
        T.subVectors(c[Math.min(rings - 1, i + 1)], c[Math.max(0, i - 1)]).normalize(); S.crossVectors(T, refv).normalize(); W.crossVectors(S, T);
        for (let j = 0; j <= sides; j++, k += 3, u += 2) { const a = j / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), nx = S.x * ca + W.x * sa, ny = S.y * ca + W.y * sa, nz = S.z * ca + W.z * sa, r = rad[i]; pos[k] = c[i].x + nx * r; pos[k + 1] = c[i].y + ny * r; pos[k + 2] = c[i].z + nz * r; nor[k] = nx; nor[k + 1] = ny; nor[k + 2] = nz; uv[u] = i / (rings - 1) * len; uv[u + 1] = j / sides; }
      }
      g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = g.attributes.uv.needsUpdate = true;
    } };
  }
  const scaleFrag = `float u_=vUv2.x*3.2, v_=vUv2.y*9.; float row=floor(u_*2.); vec2 cell=vec2(fract(u_*2.)-.5,fract(v_+.5*mod(row,2.))-.5); float sc=smoothstep(.62,.38,length(cell*vec2(1.,1.15)));
      float back_=sin(vUv2.y*6.2831853); float dia=smoothstep(.08,-.05,abs(fract(vUv2.x*.85)-.5)*1.5+abs(vUv2.y-.25)*3.4-.46); 
      c=mix(uC,uC2,dia*uPat); c=mix(c,uC3,smoothstep(-.35,-.75,back_)); c*=.62+.5*sc; em+=.25*dia*uPat;`;
  const skinMat = (a, b, c3, rim) => goo({ color: a, rim, emis: 0.1, rimPow: 2.6, rimAmt: 0.55, shine: 0.7, vary: 'uniform vec3 uC2,uC3; uniform float uPat;', uniforms: { uC2: { value: b.clone() }, uC3: { value: c3.clone() }, uPat: { value: 1 } }, frag: scaleFrag });
  function headGeo() {
    const g = new THREE.SphereGeometry(1, 30, 22), a = g.attributes.position;
    for (let i = 0; i < a.count; i++) {
      let x = a.getX(i), y = a.getY(i), z = a.getZ(i);                                      // faces -z
      const f = THREE.MathUtils.smoothstep(-z, -0.1, 1), j = Math.exp(-((z - 0.2) ** 2) * 3.2), brow = Math.exp(-((z + 0.35) ** 2) * 14 - ((Math.abs(x) - 0.55) ** 2) * 12);
      x *= 0.7 + 0.26 * j - 0.06 * f; y *= y > 0 ? 0.68 - 0.24 * f + 0.06 * j : 0.46 - 0.1 * f; if (y > 0) y += brow * 0.14; z *= z < 0 ? 1.62 : 1.15;
      a.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals(); return own(g);
  }
  const HEAD = headGeo(), EYE = own(new THREE.SphereGeometry(0.2, 14, 12)), PUP = own(new THREE.SphereGeometry(0.1, 10, 8));
  const eyeMat = goo({ color: col('#f6ffd0'), rim: P.ink, emis: 0.12, rimAmt: 0.2, shine: 0.6 }), pupMat = goo({ color: col('#020302'), rim: col('#020302'), emis: 0, rimAmt: 0 });
  const kingEye = goo({ color: col('#ffd21f'), rim: P.gold, emis: 0.7, rimAmt: 0.4 }), tongueMat = goo({ color: col('#ff2440'), rim: P.blood, emis: 0.6 });
  const goldMat = goo({ color: col('#d18a10'), rim: col('#fff0b0'), emis: 0.12, rimPow: 2, rimAmt: 0.6, shine: 1.2 });
  const crownGeo = own(merge([(() => { const g = new THREE.CylinderGeometry(0.5, 0.44, 0.24, 20, 1, false); return g; })(), ...Array.from({ length: 6 }, (_, i) => { const g = new THREE.CylinderGeometry(0.01, 0.15, 0.46, 5, 1); g.translate(0, 0.33, 0); g.rotateX(0.16); g.translate(0, 0, 0.45); g.rotateY(i / 6 * Math.PI * 2); return g; })]));
  const tongueGeo = own(merge([[0, 0, -0.25, 0.05, 0.02, 0.6, 0], [-0.05, 0, -0.62, 0.035, 0.02, 0.26, 0.42], [0.05, 0, -0.62, 0.035, 0.02, 0.26, -0.42]].map(([x, y, z, w, h, l, r]) => { const g = new THREE.BoxGeometry(w, h, l); g.rotateY(r); g.translate(x, y, z); return g; })));
  /* the head wears the same skin, painted by position: pale throat, a dark mask running back from each eye */
  const headMat = (m) => goo({ rim: P.ink, emis: 0.1, rimPow: 2.6, rimAmt: 0.5, shine: 0.7, vary: 'uniform vec3 uC2,uC3; varying vec3 vO;', varyV: 'vO=position;', uniforms: { uC: m.uniforms.uC, uC2: m.uniforms.uC2, uC3: m.uniforms.uC3, uRim: m.uniforms.uRim, uHot: m.uniforms.uHot, uEmis: m.uniforms.uEmis },
    frag: `vec2 k=vec2(vO.x,vO.z)*5.; k.x+=.5*mod(floor(k.y),2.); float sc=smoothstep(.66,.36,length(fract(k)-.5)); float mask=smoothstep(.2,.06,abs(abs(vO.x)-.42-.12*vO.z))*smoothstep(-.7,-.2,vO.z)*step(0.,vO.y); float mid=smoothstep(.13,.03,abs(vO.x))*smoothstep(.0,.6,vO.z);
      c=mix(uC,uC2,max(mask,mid)*.9); c=mix(c,uC3,smoothstep(.02,-.16,vO.y)); c*=.7+.42*sc; float nos=smoothstep(.09,.05,length(vec2(abs(vO.x)-.16,vO.z+1.42))); c*=1.-.85*nos;` });
  const mouthMat = goo({ color: col('#3a0008'), rim: col('#7a0a16'), emis: 0.2, shine: 0.3 }), toothMat = goo({ color: col('#f4efdc'), rim: P.ink, emis: 0.2, rimAmt: 0.2 });
  const TOOTH = (() => { const g = new THREE.CylinderGeometry(0.075, 0.004, 0.42, 8, 1); g.translate(0, -0.2, 0); return own(g); })();
  function head(skinM, eMat) {
    const mat = headMat(skinM), g = new THREE.Group(), top = new THREE.Mesh(HEAD, mat), jaw = new THREE.Group(), jm = new THREE.Mesh(HEAD, mat), mouth = new THREE.Mesh(HEAD, mouthMat);
    jm.scale.set(0.92, 0.5, 0.95); jm.position.set(0, -0.12, -0.7); jaw.add(jm); jaw.position.set(0, -0.06, 0.7); mouth.scale.set(0.86, 0.62, 0.9); mouth.position.y = -0.1;   // the jaw hinges at the back of the skull
    for (const sx of [-1, 1]) { const tooth = new THREE.Mesh(TOOTH, toothMat); tooth.position.set(sx * 0.27, -0.12, -1.28); g.add(tooth); } g.add(mouth);
    const eyes = [-1, 1].map((s) => { const e = new THREE.Mesh(EYE, eMat), p = new THREE.Mesh(PUP, pupMat); e.position.set(s * 0.44, 0.4, -0.55); p.position.set(s * 0.05, 0.05, -0.13); p.scale.set(0.42, 1.2, 0.8); e.add(p); return e; });
    const crown = new THREE.Mesh(crownGeo, goldMat); crown.position.set(0, 0.74, 0.22); crown.rotation.x = 0.12; crown.visible = false;
    const tongue = new THREE.Mesh(tongueGeo, tongueMat); tongue.position.set(0, -0.14, -1.3);
    g.add(top, jaw, ...eyes, crown, tongue); g.traverse((o) => { o.frustumCulled = false; }); scene.add(g); return { g, top, jaw, eyes, crown, tongue };
  }
  const youMat = skinMat(P.slime, P.venom, col('#d9ff9f'), P.slime2), you = tube(mobile ? 54 : 72, mobile ? 12 : 16, youMat), yh = head(youMat, eyeMat); yh.g.scale.setScalar(0.62);
  const kingMat = skinMat(col('#c40a18'), col('#2a0004'), col('#ff9a6a'), col('#ff6a4a')), king = tube(60, mobile ? 14 : 20, kingMat), kh = head(kingMat, kingEye); kh.g.scale.setScalar(6); kh.crown.visible = true;
  king.mesh.visible = kh.g.visible = false;

  /* ---------- post ---------- */
  let composer = null, bloom = null;
  function makeBloom() { composer = new THREE.EffectComposer(renderer); composer.renderTarget1.samples = composer.renderTarget2.samples = 4; composer.addPass(new THREE.RenderPass(scene, camera)); bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.5, 0.6); composer.addPass(bloom); composer.addPass(new THREE.OutputPass()); }
  if (!mobile) { try { makeBloom(); } catch (_) { composer = null; } }

  /* ---------- size + quality ---------- */
  let W = 1, H = 1, q = mobile ? 1.5 : Math.min(2, Math.max(1, devicePixelRatio || 1)), slow = 0, fast = 0, avg = 16;
  function applySize() { const r = Math.min(devicePixelRatio || 1, q); renderer.setPixelRatio(r); renderer.setSize(W, H, false); if (composer) { composer.setPixelRatio(r); composer.setSize(W, H); } camera.aspect = W / H; }
  function size(w, h) { W = Math.max(1, w); H = Math.max(1, h); applySize(); }
  /* this scene watches its own frame rate: resolution goes first, then bloom — never the frame rate */
  function govern(dt) {
    if (dt > 0.25) return; avg += (dt * 1000 - avg) * 0.05;
    if (avg > 21) { if (++slow > 50) { slow = 0; avg = 16; if (composer && q <= 1.25) { composer = null; } else if (q > 0.75) { q = Math.max(0.75, q - 0.25); applySize(); } } } else slow = Math.max(0, slow - 1);
  }

  /* ---------- per-run state the drawing needs but the rules don't ---------- */
  const TR = 160, trail = Array.from({ length: TR }, () => ({ t: -99, x: 0, y: 0 })); let ti = 0, lastRun = null, shake = 0, hot = 0, kingHot = 0, kick = 0, kingY = -14, camX = 0, rage = 0, kingU = 0, mood = 0, jaw = 0, gulps = [], wantCrown = false, dead = 0, lift = 0;
  function reset() { trail.forEach((p) => { p.t = -99; p.x = 0; p.y = 0; }); gulps.length = 0; shake = hot = kingHot = kick = dead = 0; kingY = -14; }
  function at(t, out) { for (let k = 0; k < TR - 1; k++) { const a = trail[(ti - k + TR * 2) % TR], b = trail[(ti - k - 1 + TR * 2) % TR]; if (b.t <= t || b.t < 0) { const f = a.t > b.t && b.t >= 0 ? Math.min(1, Math.max(0, (t - b.t) / (a.t - b.t))) : 1; out.x = b.x + (a.x - b.x) * f; out.y = b.y + (a.y - b.y) * f; return; } } out.x = 0; out.y = 0; }
  const tmp = { x: 0, y: 0 }, UPV = V3(0, 1, 0), ZV = V3(0, 0, 1), look = V3();

  function skin(id, crown) { const s = SKINS[id] || SKINS.slime; youMat.uniforms.uC.value.set(s.a); youMat.uniforms.uC2.value.set(s.b); youMat.uniforms.uC3.value.set(s.c); youMat.uniforms.uRim.value.set(s.rim); wantCrown = !!crown; }

  function event(e, run) {
    const x = run.x * LW, y = 0.5 + run.y * HI;
    if (e.k === 'orb') { burst(x, y, -0.6, 6, P.slime, { sp: 4, up: 3, back: 5 }); gulps.push(run.t); kick = Math.max(kick, 0.3); }
    else if (e.k === 'gem') { burst(x, y, -0.6, 16, P.alien2, { sp: 7, up: 5, back: 5, s: 0.45 }); gulps.push(run.t); kick = Math.max(kick, 0.6); }
    else if (e.k === 'hit') { shake = 1; hot = 0.6; burst(x, y, 0, 26, P.blood, { sp: 9, up: 6, s: 0.5, ttl: 0.8 }); }
    else if (e.k === 'smash') { shake = Math.max(shake, 0.4); burst(e.e.k === 'wall' ? 0 : e.e.x * LW, 0.9, -0.5, 22, P.gold, { sp: 11, up: 7, s: 0.5 }); }
    else if (e.k === 'rage') { kick = 1.4; burst(x, y, 0, 40, P.gold, { sp: 12, up: 8, s: 0.55, ttl: 0.9 }); }
    else if (e.k === 'kingHit') { kingHot = 1; burst(kh.g.position.x, kh.g.position.y, -40, 12, P.gold, { sp: 16, up: 10, s: 2, ttl: 0.7 }); }
    else if (e.k === 'kingDown') { kingHot = 1; shake = Math.max(shake, 0.8); for (let i = 0; i < 4; i++) burst(kh.g.position.x + (Math.random() - 0.5) * 6, kh.g.position.y - i * 3, -40, 26, i % 2 ? P.gold : P.blood, { sp: 26, up: 18, s: 3, ttl: 1.3 }); }
    else if (e.k === 'land') burst(x, 0.1, 0, 5, P.slime, { sp: 4, up: 1.5, s: 0.22, ttl: 0.35 });
    else if (e.k === 'down') { dead = 0.001; burst(x, y, 0, 60, P.slime, { sp: 13, up: 9, s: 0.55, ttl: 1.1 }); }
  }

  function frame(run, t, dt, info) {
    const L = run.L, time = (U.uTime.value += dt), levels = info.levels;
    if (run !== lastRun) { lastRun = run; reset(); }
    govern(dt);
    const isRage = raging(run), bp = (t - L.off) / L.beat, ph = bp - Math.floor(bp), pulse = Math.exp(-ph * 4.2) * (0.35 + 0.65 * L.energyAt(t) / 9);
    const ease = (v, to, k) => v + (to - v) * (1 - Math.exp(-dt * k));
    rage = ease(rage, isRage ? 1 : 0, 7); kingU = ease(kingU, run.king && run.king.on ? 1 : 0, 2.2); mood = ease(mood, Math.floor((t - L.off) / L.bar / 16) % 2 === 1 ? 1 : 0, 5);
    kick *= Math.exp(-dt * 7); shake *= Math.exp(-dt * 6); hot *= Math.exp(-dt * 7); kingHot *= Math.exp(-dt * 8); if (dead) dead = Math.min(1, dead + dt * 1.4);
    U.uSong.value = t; U.uBeatPos.value = bp; U.uBeatLen.value = L.beat; U.uPulse.value = reduced ? pulse * 0.4 : pulse; U.uBass.value = info.bass; U.uRage.value = rage; U.uKing.value = kingU; U.uMood.value = mood; U.uLane.value = run.x; U.uEnergy.value = L.energyAt(t) / 9;
    U.uFog.value.setRGB(0.004 + 0.02 * kingU + 0.02 * rage, 0.011 * (1 - kingU * 0.7), 0.004 + 0.012 * mood);
    const w = reduced ? 0 : Math.sin(t * 0.31) * 0.0011 + Math.sin(t * 0.13 + 1) * 0.0008; U.uBend.value.set(w, -0.0013 + (reduced ? 0 : Math.sin(t * 0.21) * 0.0003));

    /* camera */
    const port = camera.aspect < 0.8, dist = port ? 9.6 : 8.2, hgt = port ? 6.4 : 4.7; camX = ease(camX, run.x * LW * (port ? 0.42 : 0.55), 6);
    const sh = reduced ? 0 : shake * 0.35; camera.position.set(camX + (Math.random() - 0.5) * sh, hgt + run.y * 0.25 + (Math.random() - 0.5) * sh, dist); look.set(camX * 0.72 + U.uBend.value.x * 500, port ? 0.4 : 1.1, -13); camera.lookAt(look);
    const fov = Math.min(74, Math.max(port ? 60 : 54, 2 * Math.atan(4.1 / (dist * camera.aspect)) * 57.3)) + (reduced ? 0 : rage * 7 - pulse * 0.7 - kick * 0.8); camera.fov = fov; lift = ease(lift, info.lift || 0, 4); if (lift > 0.002) camera.setViewOffset(W, H, 0, H * lift, W, H); else { camera.clearViewOffset(); camera.updateProjectionMatrix(); } sky.position.x = U.uBend.value.x * 9000 + camX; sky.position.y = -7;

    /* level meters */
    const scroll = (t * SPEED * 0.9) % TGAP;
    for (let i = 0; i < TN * 2; i++) {
      const side = i < TN ? -1 : 1, k = i % TN, row = k % 2, idx = Math.floor(t * SPEED * 0.9 / TGAP) + k, r = Math.abs(Math.sin(idx * 12.9898 + side * 4.1) * 43758.5453) % 1;
      const band = levels ? levels[(idx * 7 + (side > 0 ? 3 : 0)) % 48] : 0.3, tall = 1.2 + r * 3 + (0.2 + band) * (5 + r * 8) * (0.55 + 0.45 * pulse); towerH[i] = tall;
      pv.set(side * (9.4 + r * 3.5 + row * 6.5), tall / 2 - 1.6, -(k * TGAP - scroll) + 8); sv.set(2 + r * 1.6, tall, 2.4); m4.compose(pv, q0, sv); towers.setMatrixAt(i, m4);
    }
    towers.instanceMatrix.needsUpdate = true;

    /* what's on the road */
    gn = 0; let no = 0, ng = 0, np = 0, nf = 0, nw = 0, ns = 0, nb = 0; const O = L.objects, tmax = t + FAR / SPEED;
    for (let i = run.i0; i < O.length && O[i].t < tmax; i++) {
      const e = O[i], z = -(e.t - t) * SPEED, tk = run.taken[i], x = e.x * LW, y = 0.5 + e.y * HI, near = Math.max(0, 1 + z / 60);
      if (tk === 1 || tk === 4 || z > 7) continue;
      if (e.k === 'orb') { if (no >= 72) continue; const s = 1 + pulse * 0.22; m4.makeScale(s, s * (1 + 0.1 * Math.sin(time * 5 + i)), s); m4.setPosition(x, y + 0.08 * Math.sin(time * 3 + i), z); orbs.setMatrixAt(no++, m4); glow(x, y, z, 2.1 + pulse * 0.7, P.slime, 0.13 + 0.14 * pulse); }
      else if (e.k === 'gem') { if (ng >= 24) continue; m4.makeRotationY(time * 2.2 + i); const s = 1 + pulse * 0.25; sv.set(s, s * 1.25, s); m4.scale(sv); m4.setPosition(x, y + 0.28, z); gems.setMatrixAt(ng++, m4); glow(x, y + 0.2, z, 3.6 + pulse, P.alien, 0.4 + 0.3 * pulse); }
      else if (e.k === 'pip') { if (np >= 160) continue; m4.makeTranslation(x, y - 0.12, z); pips.setMatrixAt(np++, m4); }
      else if (e.k === 'fang') { if (nf >= 64) continue; const up = Math.min(1, near * 2.6); m4.makeRotationY(i * 1.7); sv.set(1, Math.max(0.02, up), 1); m4.scale(sv); m4.setPosition(x, -0.02, z); fangs.setMatrixAt(nf++, m4); }
      else if (e.k === 'wall') { if (nw >= 6) continue; m4.makeTranslation(0, 0.55, z); walls.setMatrixAt(nw++, m4); glow(-LW * 1.6, 0.6, z, 2, P.blood, 0.5); glow(LW * 1.6, 0.6, z, 2, P.blood, 0.5); }
      else if (e.k === 'beam' && run.king && !run.king.dead) {
        const lead = e.t - t, on = lead < 0.04; if (lead < 1.15 && ns < 24) { const a = Math.min(1, 1.15 - lead) * (on ? 0.3 : 1); m4.makeScale(1, Math.max(0.001, a), 26); m4.setPosition(x, 0.05, -11); strips.setMatrixAt(ns++, m4); }
        if (lead < 0.3 && nb < 24) { const h = lead > 0.04 ? (0.3 - lead) / 0.26 * 1.2 : 11 * Math.max(0, 1 + (lead - 0.04) * 3); m4.makeScale(1, Math.max(0.01, h), 1); m4.setPosition(x, h / 2, z); beams.setMatrixAt(nb++, m4); glow(x, 1, z, 4, P.blood, on ? 1.2 : 0.4); }
      }
    }
    for (const [m, n] of [[orbs, no], [gems, ng], [pips, np], [fangs, nf], [walls, nw], [strips, ns], [beams, nb]]) { m.count = n; m.visible = n > 0; if (n) m.instanceMatrix.needsUpdate = true; }

    /* you */
    if (t !== trail[ti].t) { if (t < trail[ti].t - 1) reset(); ti = (ti + 1) % TR; trail[ti].t = t; trail[ti].x = run.x; trail[ti].y = run.y; }
    const R = you.c.length, len = Math.min(7.6, 1.7 + run.len * 0.24) * (1 - dead * 0.4), wob = reduced ? 0.4 : 1; gulps = gulps.filter((g) => t - g < 0.7);
    const hx = run.x * LW, hy = 0.5 + run.y * HI;
    for (let i = 0; i < R; i++) {
      const f = i / (R - 1), d = f * len; at(t - d / SPEED * 1.35, tmp); const sway = Math.sin(d * 1.75 - bp * Math.PI) * 0.26 * Math.min(1, d * 0.5) * wob;
      you.c[i].set((i ? tmp.x : run.x) * LW + sway, 0.42 + (i ? tmp.y : run.y) * HI + (1 - f) * 0.06, d + 0.2);
      let r = (0.4 * Math.min(1, 0.74 + d * 0.5) * (1 - f ** 2.6)) + 0.012; for (const g of gulps) { const gd = (t - g) * 11, k = Math.exp(-((d - gd) ** 2) * 6); r += 0.13 * k; } you.rad[i] = r * (1 - dead) + 0.001;
    }
    you.update(UPV, len); const inv = t < run.inv && !isRage; youMat.uniforms.uHot.value = Math.max(hot, inv && Math.sin(time * 34) > 0.2 ? 0.22 : 0); youMat.uniforms.uEmis.value = 0.08 + rage * 0.12 + kick * 0.08 + pulse * 0.08; youMat.uniforms.uPat.value = 1;
    yh.g.visible = you.mesh.visible = dead < 0.95; yh.g.position.set(hx, hy, 0); yh.g.rotation.set((run.jt >= 0 ? (0.5 - run.jt / JUMP_T) * 0.9 : 0) + pulse * 0.05, -(run.lane - run.x) * 0.75, -(run.lane - run.x) * 0.28); yh.g.scale.setScalar(0.62 * (1 + kick * 0.14) * (1 - dead)); yh.crown.visible = wantCrown;
    yh.tongue.scale.z = 0.25 + Math.max(0, Math.sin(ph * Math.PI)) * 0.9; jaw = ease(jaw, kick > 0.2 ? 1 : 0, 18); yh.jaw.rotation.x = -jaw * 0.32;
    glow(hx, hy, 0, 3.4 + rage * 3, isRage ? P.gold : P.slime, (0.05 + rage * 0.08 + kick * 0.05) * (1 - dead));
    if (isRage && !reduced && Math.random() < dt * 50) burst(hx + (Math.random() - 0.5) * 0.6, hy, 0.5, 1, P.gold, { sp: 2, up: 3, s: 0.45, back: 9, ttl: 0.5 });

    /* the king: comes up out of the swamp in front of the record, goes down hard */
    const here = run.king && (run.king.on || kingY > -13); kingY = ease(kingY, run.king && run.king.on ? 0 : -14, run.king && run.king.dead ? 1.6 : 2.4);
    king.mesh.visible = kh.g.visible = !!here;
    if (here) {
      const sx = Math.sin(bp * Math.PI / 2) * 2.4, KR = king.c.length, bz = -41;
      for (let i = 0; i < KR; i++) { const f = i / (KR - 1); king.c[i].set(sx * (1 - f) + Math.sin(f * 7 - bp * 0.8) * 3.4 * f * (1.15 - f * 0.3), 11.6 - f * 17 + kingY + Math.sin(f * 3.1) * 1.5, bz - 1.5 - Math.sin(f * 4.2) * 4.5); king.rad[i] = 2.5 + Math.sin(f * 3.1) * 1.3; }
      king.update(ZV, 14); const strike = Math.max(0, 1 - ph * 3.2); kh.g.position.set(king.c[0].x, king.c[0].y + 0.4, bz + strike * 1.6); kh.g.rotation.set(0.3 - strike * 0.3, Math.PI + sx * 0.05 - (hx - kh.g.position.x) * 0.012, sx * 0.03); kh.jaw.rotation.x = -0.12 - strike * 0.42; kh.tongue.scale.z = 0.6 + strike * 1.2;
      kingMat.uniforms.uHot.value = kingHot * 0.32; kingMat.uniforms.uEmis.value = 0.2 + strike * 0.3; glow(kh.g.position.x, kh.g.position.y, bz + 3, 26, P.blood, 0.16 + strike * 0.12);
    }

    /* sparks */
    for (const p of sparks) { if (!p.on) continue; p.life -= dt; if (p.life <= 0) { p.on = false; continue; } p.vy -= 14 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y < 0.05 && p.z > -20) { p.y = 0.05; p.vy *= -0.4; } const f = p.life / p.ttl; glow(p.x, p.y, p.z, p.s * (0.5 + f), p.c, 1.5 * f); }
    glows.count = gn; glows.instanceMatrix.needsUpdate = true; glows.instanceColor.needsUpdate = true;

    if (composer) { bloom.strength = 0.3 + pulse * 0.12 + rage * 0.08; composer.render(); } else renderer.render(scene, camera);
  }

  return {
    kind: '3d', size, frame, event, skin,
    /* a still of the current frame, for the share card (must be read in the same task it was drawn in) */
    snap(run, t, info) { frame(run, t, 0.0001, info); return canvas; },
    info: () => ({ q, bloom: !!composer, avg, calls: renderer.info.render.calls }),
    dispose() { trash.forEach((x) => { try { x.dispose(); } catch (_) {} }); [towers, orbs, gems, pips, fangs, walls, strips, beams, glows].forEach((m) => m.dispose()); if (composer) { try { composer.dispose(); } catch (_) {} } renderer.dispose(); try { renderer.forceContextLoss(); } catch (_) {} },
  };
}

/* join a few small geometries into one (three's helper isn't in the vendor bundle) */
function merge(list) {
  const pos = [], nor = [], uv = [], idx = []; let o = 0;
  for (const g of list) { const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv; pos.push(...p.array); nor.push(...n.array); uv.push(...u.array); const ix = g.index ? g.index.array : [...Array(p.count).keys()]; for (const i of ix) idx.push(i + o); o += p.count; g.dispose(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); g.setIndex(idx); return g;
}
