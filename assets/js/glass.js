/* The map behind every page, and the glass on top of it.
 *
 * One WebGL2 canvas sits behind the page. It draws Lucknow twice: once in false-colour infrared
 * (vegetation red, water dark) and once as a plain map. The round lens shows the plain one, with
 * the verified numbers. Elements marked data-glass get a pane that bends and frosts the map.
 *
 * Without WebGL2 the page keeps its still background, its CSS panes and the sentence as text.
 */
(function () {
  "use strict";
  var root = document.documentElement;
  var canvas = document.getElementById("map");
  if (!canvas) return;
  var BASE = canvas.dataset.base;
  var hero = document.querySelector("[data-hero]");
  var kind = hero ? hero.dataset.hero : "";
  var isHome = kind === "home", isWipe = kind === "wipe", isGate = kind === "gate", isFog = kind === "fog";
  var isScene = isHome || isWipe || isGate || isFog;   // headers with drawings that scroll with the page
  var seam = document.getElementById("seam");
  var grip = document.getElementById("grip");
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
  var gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
  if (!gl) { root.classList.add("no-gl"); return; }

  var VERT = "#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  /* The city is expensive to paint, so it is painted once, in tiles, into a texture (CITY).
     Every frame after that only samples it. */
  var CITY = `#version 300 es
precision highp float;
uniform float uSize;
uniform sampler2D uRoads, uWater, uVeg;
out vec4 o;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+7.1;a*=.5;}return s;}
// patchwork of fields: colour of the nearest cell and distance to its edge
vec2 fields(vec2 p){p+=vec2(noise(p*.7),noise(p*.7+9.))*.9;vec2 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y);vec2 c=g+vec2(hash(i+g),hash(i+g+31.))*.8+.1-f;
    float d=max(abs(c.x*.9+c.y*.35),abs(c.y*.9-c.x*.35));if(d<a){b=a;a=d;id=hash(i+g+77.);}else b=min(b,d);}
  return vec2(id,b-a);}
float shore(vec2 uv,float lod){return (textureLod(uWater,uv,lod).r*255.-128.)*2.;} // metres, + inside water

vec4 paint(vec2 uv){
  const float lod=0.,keep=1.;
  float road=textureLod(uRoads,uv,lod).r, veg=textureLod(uVeg,uv,max(0.,lod-1.5)).r, m=shore(uv,max(0.,lod-1.));
  float n=mix(.5,fbm(uv*150.),max(keep,.35)), fine=mix(.5,noise(uv*1500.),keep);
  vec3 city=mix(vec3(.10,.27,.31),vec3(.30,.54,.56),n*.75+fine*.30);
  city=mix(city,vec3(.80,.93,.90),road*mix(.45,.72,keep));
  // street trees and courtyards glow red in infrared
  float trees=smoothstep(.56,.74,fbm(uv*420.+3.))*(1.-road);
  city=mix(city,vec3(.80,.16,.31),trees*.62*max(keep,.4));
  vec2 f=fields(uv*95.);
  vec3 crop=mix(vec3(.45,.03,.15),vec3(.97,.27,.40),mix(.5,f.x,max(keep,.45))*.8+n*.25);
  crop=mix(crop,vec3(.99,.62,.62),(1.-smoothstep(0.,.06,f.y))*.22*keep);
  crop=mix(crop,vec3(.98,.80,.78),road*.75);
  vec3 c=mix(city,crop,smoothstep(.25,.7,veg+(n-.5)*.25));
  // floodwater spreading off the river (drawn, not measured)
  float reach=fbm(uv*46.+11.);
  float flood=smoothstep(-(reach-.34)*560.,-(reach-.34)*560.+48.,m)*step(.34,reach);
  float river=smoothstep(-6.,8.,m);
  vec3 deep=mix(vec3(.006,.075,.10),vec3(.03,.21,.25),n);
  c=mix(c,mix(c*.30,deep+vec3(.02,.10,.11),.72),flood*.88);
  c=mix(c,deep,river);
  return vec4(c,max(river,flood*.27)); // alpha: how much open water there is to shimmer
}
void main(){vec4 c=paint(gl_FragCoord.xy/uSize);o=vec4(clamp(c.rgb,0.,1.),c.a);}`;

  var FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;          // css px
uniform float uScale;       // device px per css px
uniform vec2 uCam;          // map position at the top-left of the screen
uniform float uZoom;        // map units per css px
uniform float uTime, uLayerY, uLayerH;
uniform vec3 uLens;         // x, y, radius in css px
uniform float uBreak;       // seconds since the sheet broke, 0 while it is whole (gate)
uniform float uGate;        // 1 on the gate page
uniform float uFogged;      // 1 for the fogged window
uniform float uEnd;         // bottom of the header on screen
uniform float uFlood;       // 1 where the page lies under water (home)
uniform sampler2D uPond;    // height of that water, from POND
uniform vec2 uPondAt;       // how far the page has moved since, and how far we are between two steps
uniform sampler2D uFog;     // where the window has been wiped
uniform vec3 uRod;          // seam x, half width, bottom edge; half width 0 for none
uniform vec4 uPane[8];      // centre x,y and half size
uniform int uPanes;
uniform float uBase;        // mip level of uCity that matches one device pixel
uniform sampler2D uCity, uRoads, uWater, uVeg, uClaim, uTruth;
out vec4 o;

float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float shore(vec2 uv,float lod){return (textureLod(uWater,uv,lod).r*255.-128.)*2.;} // metres, + inside water

vec3 falseColour(vec2 uv,float lod){
  float l=max(uBase+lod,0.);
  if(lod>2.){
    // frosted: four taps hide the blockiness of a single small mip
    float d=exp2(l)*.75/float(textureSize(uCity,0).x);
    return .25*(textureLod(uCity,uv+vec2(d,d*.4),l).rgb+textureLod(uCity,uv+vec2(-d*.4,d),l).rgb
               +textureLod(uCity,uv-vec2(d,d*.4),l).rgb+textureLod(uCity,uv-vec2(-d*.4,d),l).rgb);
  }
  vec4 c=textureLod(uCity,uv,l);
  if(c.a>.03){
    // light on moving water: thin bright lines where two slow noises cross
    float r1=noise(uv*vec2(210.,330.)+vec2(uTime*.16,-uTime*.10)),r2=noise(uv*vec2(340.,240.)-vec2(uTime*.12,uTime*.14)+5.);
    c.rgb+=vec3(.42,.74,.76)*(1.-smoothstep(0.,.055,abs(r1-r2)))*c.a*.26;
  }
  return c.rgb;
}
vec3 plainMap(vec2 uv){
  float road=texture(uRoads,uv).r, veg=texture(uVeg,uv).r, m=shore(uv,0.);
  vec3 c=mix(vec3(.965,.98,.972),vec3(.80,.90,.85),smoothstep(.35,.75,veg)*.75);
  c=mix(c,vec3(.25,.45,.48),smoothstep(.25,1.,road)*.62);
  return mix(c,vec3(.50,.78,.82),smoothstep(-6.,6.,m));
}
vec4 layer(sampler2D t,vec2 p,float lod){
  vec2 q=vec2(p.x/uRes.x,(p.y+uLayerY)/uLayerH);
  if(q.y<0.||q.y>1.||q.x<0.||q.x>1.)return vec4(0);
  return textureLod(t,q,lod);
}
vec3 outside(vec2 p,float lod){
  vec3 c=falseColour(uCam+p*uZoom,lod);vec4 l=layer(uClaim,p,lod);return c*(1.-l.a)+l.rgb;
}
vec3 inside(vec2 p){
  vec3 c=plainMap(uCam+p*uZoom);vec4 l=layer(uTruth,p,0.);return c*(1.-l.a)+l.rgb;
}
// two worlds side by side: the drawing in uTruth left of the seam, the city right of it
vec3 world(vec2 p,float lod){
  if(uBreak>0.&&p.y<uEnd)return inside(p);
  if((uFogged>0.&&p.y<uEnd)||(uRod.y>0.&&p.x<uRod.x&&p.y<uRod.z)){vec4 l=layer(uTruth,p,lod);return l.rgb/max(l.a,.001);}
  return outside(p,lod);
}
// a solid glass rod: like any cylinder lens it shows what is behind it the other way round
vec3 rod(vec2 p){
  float t=(p.x-uRod.x)/uRod.y,s=sqrt(max(1.-t*t,0.)),w=uRod.y;
  float bend=-t*w*(1.25+2.6*(1.-s)),ab=(.05+.16*(1.-s))*w*t;
  vec2 q=vec2(uRod.x,p.y);
  vec3 c=vec3(world(q+vec2(bend-ab,0.),.6).r,world(q+vec2(bend,0.),.6).g,world(q+vec2(bend+ab,0.),.6).b);
  c=mix(c,c*vec3(.66,1.,.93)+vec3(.0,.05,.04),smoothstep(.35,1.,abs(t))*.75);
  c*=1.-.45*smoothstep(.80,1.,abs(t));
  c+=vec3(1)*(.90*exp(-pow((t+.52)*8.5,2.))+.30*exp(-pow((t+.20)*18.,2.)));
  c+=vec3(.72,1.,.94)*.50*exp(-pow((t-.74)*9.,2.));
  return c;
}
float level(vec2 uv){vec2 h=textureLod(uPond,uv,0.).rg;return mix(h.g,h.r,uPondAt.y);}
// the city and the headline seen through moving water
vec3 flooded(vec2 p){
  vec2 px=1./vec2(textureSize(uPond,0)),uv=p/uRes+vec2(0.,uPondAt.x);
  float h=level(uv);
  vec2 g=vec2(level(uv+vec2(px.x,0.))-level(uv-vec2(px.x,0.)),level(uv+vec2(0.,px.y))-level(uv-vec2(0.,px.y)));
  if(dot(g,g)<4e-6)return world(p,0.);              // still water: nothing to bend
  g*=.85/(1.+1.5*length(g));                         // steep waves flatten off instead of tearing the picture
  vec2 off=g*clamp(uRes.x*.055,24.,72.);         // gentler where the headline is small
  vec3 c=world(p+off,0.);
  if(dot(g,g)>.004){c.r=world(p+off*1.10,0.).r;c.b=world(p+off*.90,0.).b;} // colours split only on steep waves
  float slope=dot(g,vec2(-.55,-.835));              // facing the light, or away from it
  c*=1.+clamp(slope*1.5,-.42,.4);
  c+=vec3(.80,1.,.98)*smoothstep(.08,.44,slope)*.54;
  c+=vec3(.35,.75,.75)*smoothstep(.03,.30,h)*.14;   // light gathers under the crests
  return c;
}
// one lane of raindrops running down a window. Returns the drop's lens offset, its presence and its cleared trail
vec4 runner(vec2 P,float w,float seed){
  float col=floor(P.x/w+seed),h=hash(vec2(col,seed*17.+3.)),cyc=uTime/(5.+7.*h)+h*7.,n=floor(cyc),u=fract(cyc);
  float k=hash(vec2(col+n*3.7,seed+11.)),r=6.+8.*k;
  u+=.035*sin(u*25.)*(1.-u);
  float y=-40.+u*(uLayerH+140.),x0=(col-seed+.5+(k-.5)*.45)*w;
  vec2 d=P-vec2(x0+sin(y*.016+k*9.)*7.,y);d.y*=d.y<0.?.62:1.;
  if(length(d)<r)return vec4(d/r,1.,0.);
  float dy=y-P.y,x=x0+sin(P.y*.016+k*9.)*7.;
  if(dy>0.&&dy<340.){
    float left=1.-dy/340.;
    vec2 b=vec2(P.x-x,mod(P.y,27.)-13.5);float br=r*.42*left*(.5+hash(vec2(floor(P.y/27.),col)));
    if(br>1.4&&length(b)<br)return vec4(b/br,1.,0.);
    return vec4(0.,0.,0.,left*smoothstep(r*.85,r*.5,abs(P.x-x)));
  }
  return vec4(0);
}
vec4 beads(vec2 P,float s,float dry){
  vec2 g=floor(P/s),f=P-g*s;float a=hash(g),b=hash(g+41.),k=hash(g+83.);
  float r=s*(.04+.20*k*k)*smoothstep(-.3,.5,sin(uTime*.25+a*6.3))*step(.58,hash(g+7.))*(1.-dry);
  vec2 d=(f-s*(.28+.44*vec2(a,b)))*vec2(1.,.86);
  return r>1.7&&length(d)<r?vec4(d/r,1.,0.):vec4(0);
}
// August's grid behind a misted window. Each raindrop is a lens, and shows the city of today
vec3 window(vec2 p){
  vec2 P=p+vec2(0.,uLayerY);
  float wiped=textureLod(uFog,vec2(P.x/uRes.x,P.y/uLayerH),0.).r;
  vec4 a=runner(P,92.,.31),b=runner(P,151.,.77),d=a.z>0.?a:b;
  float open=max(wiped,max(a.w,b.w));
  float dry=smoothstep(.05,.4,open);
  if(d.z<.5)d=beads(P+13.,74.,dry);
  if(d.z<.5)d=beads(P+31.,43.,dry);
  if(d.z<.5)d=beads(P,19.,dry);
  float o=smoothstep(.22,.66,open);
  vec3 mist=mix(world(p,5.4),vec3(.985,.99,.95),.50+.16*noise(P*.010));
  vec3 c=mix(mist,world(p,0.),o);
  c*=1.-.16*o*(1.-o)*4.;                    // water gathers along the edge of a wiped streak
  if(d.z>.5){
    float l=length(d.xy);
    vec3 k=outside(p-d.xy*110.+vec2(180.,0.),.8);
    k=mix(k*1.35+.04,vec3(.03,.17,.20),smoothstep(.62,1.,l)*.62);
    k+=vec3(1)*(smoothstep(.30,.08,length(d.xy-vec2(-.34,-.40)))*.9+smoothstep(.5,.95,dot(d.xy,vec2(.45,.85)))*.35);
    c=mix(c,k,1.-smoothstep(.84,1.,l));
  }
  return c;
}
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}

void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y*uScale-gl_FragCoord.y)/uScale;
  vec3 c;
  const vec2 L=vec2(-.55,-.835);           // light comes from the upper left
  vec2 q=p-uLens.xy;float R=uLens.z,d=length(q)/max(R,1.);
  if(R>1.&&d<1.){
    // flat middle, steep bevel: the rim pulls in what lies further along
    float bev=smoothstep(.70,1.,d);
    float k=.94-.62*bev*bev*bev;
    float ab=.004+.075*bev*bev;
    vec2 a=uLens.xy+q*(k-ab),b=uLens.xy+q*k,e=uLens.xy+q*(k+ab);
    c=vec3(inside(a).r,inside(b).g,inside(e).b);
    vec2 n=q/max(length(q),.001);
    // the last few pixels are the ground edge, bottle green like float glass seen side-on
    float edge=smoothstep(.915,.985,d);
    c=mix(c,outside(uLens.xy+n*R*(1.25-.5*(d-.9)*10.),2.)*vec3(.55,1.05,.92)+vec3(.02,.12,.10),edge*.72);
    float lit=max(dot(n,L),0.),back=max(dot(n,-L),0.);
    c+=vec3(1)*pow(lit,3.)*smoothstep(.80,.97,d)*(1.-smoothstep(.985,1.,d))*.95;
    c+=vec3(.75,1.,.95)*pow(back,5.)*smoothstep(.84,.96,d)*(1.-smoothstep(.98,1.,d))*.75;
    c*=1.-.16*smoothstep(.55,.95,d)*back;
    // a soft window reflection
    vec2 w=q/R-vec2(-.34,-.52);w=mat2(.86,-.5,.5,.86)*w;
    c+=vec3(1)*.17*smoothstep(.05,-.05,box(w,vec2(.36,.10),.10))*(1.-bev);
  }else{
    int hit=-1;float best=1e5;vec2 bp=vec2(0);vec4 bx=vec4(0);
    for(int i=0;i<8;i++){if(i>=uPanes)break;vec4 r=uPane[i];float s=box(p-r.xy,r.zw,min(26.,r.w));
      if(s<best){best=s;hit=i;bp=p-r.xy;bx=r;}}
    float rad=min(26.,bx.w);
    if(hit>=0&&best<0.){
      float e=1.;vec2 n=normalize(vec2(box(bp+vec2(e,0),bx.zw,rad)-box(bp-vec2(e,0),bx.zw,rad),
                                       box(bp+vec2(0,e),bx.zw,rad)-box(bp-vec2(0,e),bx.zw,rad))+1e-5);
      float bez=min(24.,bx.w*.8),t=clamp(-best/bez,0.,1.),h=1.-t;
      vec2 off=-n*h*h*64.;
      float lod=mix(.6,5.2,smoothstep(.0,.75,t));
      vec3 g;
      if(h>.05){vec2 u=off*.14;g=vec3(world(p+off-u,lod).r,world(p+off,lod).g,world(p+off+u,lod).b);}
      else g=world(p+off,lod);
      c=mix(g,vec3(.965,.99,.985),mix(.10,.86,smoothstep(.06,.80,t)));
      float lit=max(dot(n,L),0.),back=max(dot(n,-L),0.);
      c=mix(c,c*vec3(.62,.98,.90),smoothstep(.55,1.,h)*.55);
      c+=vec3(1)*pow(lit,2.)*smoothstep(.72,.95,h)*.75+vec3(.7,1.,.94)*pow(back,3.)*smoothstep(.70,.95,h)*.5;
    }else{
      float side=abs(p.x-uRod.x);
      if(uRod.y>0.&&side<uRod.y&&p.y<uRod.z)c=rod(p);
      else{
        c=uFogged>0.&&p.y<uEnd?window(p):uFlood>0.?flooded(p):world(p,0.);
        if(uRod.y>0.&&p.y<uRod.z){
          c*=1.-.42*exp(-(side-uRod.y)/(p.x>uRod.x?26.:9.));
          c+=vec3(.55,.95,.88)*(p.x>uRod.x?.55:0.)*exp(-pow((side-uRod.y*1.7)/7.,2.));
        }
      }
      if(uGate>0.&&uBreak<=0.&&p.y<uEnd){ // the unbroken sheet: two bands of reflected sky
        float k=(p.x*.86+(p.y+uLayerY)*.5)/uRes.x;
        c+=vec3(.75,.95,.95)*(.13*smoothstep(.0,.004,k-.50)*smoothstep(.0,.004,.61-k)+.09*smoothstep(.0,.004,k-.635)*smoothstep(.0,.004,.665-k));
      }
      if(hit>=0)c*=1.-.34*exp(-max(box(bp-vec2(5.,12.),bx.zw,rad),0.)/20.);
    }
    if(R>1.){
      vec2 s=q-vec2(.10,.15)*R;c*=1.-.50*exp(-max(length(s)-R*.96,0.)/(R*.11));
      // light the glass gathers on the far side
      vec2 z=q/R;float a=max(dot(normalize(z),-L),0.);
      c+=vec3(.55,.95,.88)*pow(a,9.)*exp(-abs(length(z)-1.10)*17.)*.85;
    }
  }
  o=vec4(c+(hash(gl_FragCoord.xy)-.5)/200.,1.);
}`;

  /* The gate page's sheet of glass, once broken: every shard is a piece of what was on the sheet. */
  var SHARD_VERT = `#version 300 es
in vec2 a;       // corner, in header pixels
in vec4 b;       // shard centre, seed, seconds before it lets go
in float e;      // distance to the shard's edge
uniform vec2 uRes,uHit;uniform float uBreak,uLayerY;
out vec2 vAt,vNow;out vec3 vN;out float vEdge,vSeed,vFar;
float h(float n){return fract(sin(n*91.7)*4373.1);}
void main(){
  float t=max(uBreak-b.w,0.),s=b.z;
  vec2 dir=normalize(b.xy-uHit+vec2(.01));
  vec3 mv=vec3(dir*(60.+260.*h(s+1.))*t,(120.+620.*h(s+2.))*t);
  mv.y+=-150.*h(s+3.)*t+950.*t*t;
  vec3 ax=normalize(vec3(h(s+4.)-.5,h(s+5.)-.5,(h(s+6.)-.5)*.6)+1e-3);
  float an=t*(1.2+5.*h(s+7.)),co=cos(an),si=sin(an);
  vec3 l=vec3(a-b.xy,0.),k=vec3(0.,0.,1.);
  vec3 q=l*co+cross(ax,l)*si+ax*dot(ax,l)*(1.-co);
  vN=k*co+cross(ax,k)*si+ax*dot(ax,k)*(1.-co);
  vec3 w=vec3(b.xy,0.)+mv+q;w.z=min(w.z,1100.);
  vec2 mid=vec2(uRes.x*.5,uLayerY+uRes.y*.45),at=(w.xy-mid)*1500./(1500.-w.z)+mid-vec2(0.,uLayerY);
  vAt=a-vec2(0.,uLayerY);vNow=at;vEdge=e;vSeed=s;vFar=distance(b.xy,uHit);
  gl_Position=vec4(at.x/uRes.x*2.-1.,1.-at.y/uRes.y*2.,0.,1.);
}`;
  var SHARD_FRAG = FRAG.slice(0, FRAG.indexOf("void main(){")).replace("out vec4 o;", "in vec2 vAt,vNow;in vec3 vN;in float vEdge,vSeed,vFar;out vec4 o;") + `void main(){
  if(vNow.y>uEnd+400.)discard;
  for(int i=0;i<8;i++){if(i>=uPanes)break;if(box(vNow-uPane[i].xy,uPane[i].zw,min(26.,uPane[i].w))<0.)discard;}
  float hit=step(vFar/5200.,uBreak);        // the crack runs outward before anything falls
  vec2 r=(vN.xy*42.+(vec2(hash(vec2(vSeed,1.)),hash(vec2(vSeed,2.)))-.5)*16.)*hit,ab=r*.12+vN.xy*3.;
  vec3 c=vec3(outside(vAt+r-ab,0.).r,outside(vAt+r,0.).g,outside(vAt+r+ab,0.).b);
  float in1=1.-smoothstep(.6,2.4,vEdge),in2=1.-smoothstep(0.,13.,vEdge);
  c=mix(c,c*vec3(.58,1.,.90)+vec3(.0,.07,.06),in2*.6*hit);
  c=mix(c,vec3(.84,1.,.97),in1*.85*hit);
  float s=abs(dot(normalize(vN),normalize(vec3(-.42,-.60,.68))));
  c+=vec3(1)*pow(s,26.)*.95*(1.-step(.9999,vN.z));
  c+=vec3(.9,1.,1.)*hit*.30*exp(-vFar/90.);
  o=vec4(c,1.);
}`;

  /* The homepage's water: a wave equation on a coarse grid. Red is the height now, green the height
     one step ago. It is worked out on the GPU and moves with the page when that scrolls. */
  var POND = `#version 300 es
precision highp float;
uniform sampler2D uPond;
uniform vec2 uGrid;
uniform float uShift;
uniform int uDrops;
uniform vec4 uDrop[10];     // x, y, radius in cells, and how hard it lands
out vec4 o;
void main(){
  vec2 q=1./uGrid,uv=gl_FragCoord.xy*q+vec2(0.,uShift);
  #define T(x,y) textureLod(uPond,uv+vec2(x,y)*q,0.).rg
  vec2 s=textureLod(uPond,uv,0.).rg;
  vec2 a=.2*(T(1.,0.)+T(-1.,0.)+T(0.,1.)+T(0.,-1.))+.05*(T(1.,1.)+T(-1.,1.)+T(1.,-1.)+T(-1.,-1.));
  // a little of the neighbours' speed: thick water, which rounds off the small jagged ripples
  float h=(s.r+mix(s.r-s.g,a.r-a.g,.16)*.990+1.25*(a.r-s.r))*.9975;
  for(int i=0;i<10;i++){if(i>=uDrops)break;vec2 d=(gl_FragCoord.xy-uDrop[i].xy)/uDrop[i].z;h+=uDrop[i].w*exp(-dot(d,d));}
  o=vec4(clamp(h,-3.,3.),s.r,0.,1.);
}`;

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(frag, vert) {
    var g = gl.createProgram();
    gl.attachShader(g, shader(gl.VERTEX_SHADER, vert || VERT)); gl.attachShader(g, shader(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(g, 0, "a"); gl.bindAttribLocation(g, 1, "b"); gl.bindAttribLocation(g, 2, "e"); gl.linkProgram(g);
    if (!gl.getProgramParameter(g, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(g));
    return g;
  }
  var prog, painter, breaker = null, U = {}, V = {};
  try { prog = program(FRAG); painter = program(CITY); if (isGate) breaker = program(SHARD_FRAG, SHARD_VERT); } catch (e) { console.error(e); root.classList.add("no-gl"); return; }
  gl.useProgram(prog);
  var NAMES = ["uFlood", "uPond", "uPondAt", "uBreak", "uGate", "uFogged", "uEnd", "uFog", "uHit", "uRes", "uScale", "uCam", "uZoom", "uTime", "uLayerY", "uLayerH", "uLens", "uRod", "uPane", "uPanes",
    "uCity", "uBase", "uRoads", "uWater", "uVeg", "uClaim", "uTruth"];
  NAMES.forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); if (breaker) V[n] = gl.getUniformLocation(breaker, n); });
  var screenArray = gl.createVertexArray(); gl.bindVertexArray(screenArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  var tex = {};
  function makeTexture(name, unit, wrap) {
    var t = tex[name] = { t: gl.createTexture(), unit: unit };
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.uniform1i(U[name], unit);
  }
  function upload(name, source, premultiply, single) {
    var t = tex[name];
    gl.activeTexture(gl.TEXTURE0 + t.unit); gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    if (single) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  makeTexture("uRoads", 0, gl.MIRRORED_REPEAT); makeTexture("uWater", 1, gl.MIRRORED_REPEAT);
  makeTexture("uVeg", 2, gl.MIRRORED_REPEAT);
  makeTexture("uClaim", 3, gl.CLAMP_TO_EDGE); makeTexture("uTruth", 4, gl.CLAMP_TO_EDGE);
  makeTexture("uCity", 5, gl.MIRRORED_REPEAT); makeTexture("uFog", 6, gl.CLAMP_TO_EDGE); makeTexture("uPond", 7, gl.CLAMP_TO_EDGE);

  var citySize = Math.min(fine ? 4096 : 2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  function paintCity() {
    return new Promise(function (done) {
      var fb = gl.createFramebuffer(), parts = 4, step = citySize / parts, n = 0;
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, tex.uCity.t);
      gl.texStorage2D(gl.TEXTURE_2D, Math.log2(citySize) + 1, gl.RGBA8, citySize, citySize);
      gl.useProgram(painter);
      ["uRoads", "uWater", "uVeg"].forEach(function (name, i) { gl.uniform1i(gl.getUniformLocation(painter, name), i); });
      gl.uniform1f(gl.getUniformLocation(painter, "uSize"), citySize);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.uCity.t, 0);
      gl.viewport(0, 0, citySize, citySize); gl.enable(gl.SCISSOR_TEST);
      // a tile at a time, so the page stays responsive while it paints
      (function tile() {
        gl.scissor(n % parts * step, Math.floor(n / parts) * step, step, step);
        gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush();
        if (++n < parts * parts) return setTimeout(tile, 0);
        gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb);
        gl.activeTexture(gl.TEXTURE5); gl.generateMipmap(gl.TEXTURE_2D);
        gl.useProgram(prog); done();
      })();
    });
  }

  function image(src) {
    var i = new Image(); i.src = BASE + "map/" + src;
    return i.decode().then(function () { return i; });
  }

  /* ---------- size and camera ---------- */
  /* Touch scrolling runs on its own thread, so a fixed canvas would trail behind the page. There the
     canvas rides along with the page instead, with OVER pixels to spare above and below, and is put
     back in place each time it is drawn. */
  var OVER = fine ? 0 : 120;
  if (!fine) root.classList.add("touch");
  var W = 0, H = 0, tall = 0, heroH = 0, docH = 0, px = 1, quality = 0, refit = false;
  var saved = {}; try { saved = JSON.parse(sessionStorage.getItem("glass") || "{}"); } catch (e) {}
  function remember() { try { sessionStorage.setItem("glass", JSON.stringify({ quality: quality, still: pond.dropped })); } catch (e) {} }
  var view = { x: 0, y: 0, zoom: 0 };   // map position of the hero's top-left corner

  function measure() {
    W = root.clientWidth; tall = canvas.clientHeight || innerHeight + 2 * OVER; H = tall - 2 * OVER;
    heroH = hero ? hero.offsetHeight : 0; docH = root.scrollHeight;
    // sharp, but never more than about 3.4 million pixels a frame
    if (!quality) quality = Math.min(devicePixelRatio || 1, fine ? 2 : 1.5, Math.max(.9, Math.sqrt(3.4e6 / (W * tall))), saved.quality || 9);
    refit = true;
    // pixels per map width: wide enough for the route, never less than the screen needs
    px = isScene ? Math.max(W * 1.72, H * 1.75, 1150) : Math.max(W * 1.35, 1500);
    view.zoom = 1 / px;
    if (isHome) {
      // the marked route runs from x .462 to .800; keep it in the open part above the sentence
      var small = W < 760;
      view.x = (small ? .636 : .615) - (small ? .5 : .56) * W / px;
      view.y = .549 - (small ? .24 : .37) * heroH / px;
    } else if (isScene) {
      // the busiest part of the plan, from Charbagh to Hazratganj, sits right of the seam
      view.x = .43 - .72 * W / px; view.y = .575 - .40 * heroH / px;
    } else {
      var at = (hero && hero.dataset.at || ".5,.5").split(",");
      view.x = +at[0] - .5 * W / px; view.y = +at[1] - .35 * H / px;
    }
  }
  function camera() {
    var y = scrollY, first = Math.min(y, heroH), rest = Math.max(0, y - heroH);
    var room = Math.max(0, .97 - view.y - (heroH + H) / px) * px;
    var left = Math.max(1, docH - heroH - H);
    var drift = isScene ? Math.min(.22, room / left) : 0;
    return [view.x + (isScene && !isHome ? .22 * Math.min(1, rest / left) : 0), view.y + (first * (isScene ? 1 : .35) + rest * drift - OVER) / px];
  }

  /* ---------- the two drawings under and over the glass ---------- */
  var plan = null, august = null, spots = null;
  var PLACES = [["Charbagh", .3412, .6731], ["Chowk", .2034, .4362], ["Hazratganj", .4551, .5256, 24], ["Gomti Nagar", .7908, .5389, 62],
    ["Indira Nagar", .7361, .3351], ["Aliganj", .4751, .1769], ["Nishat Ganj", .5187, .4367], ["Vibhuti Khand", .8216, .4389],
    ["Mahanagar", .5383, .3895], ["Aminabad", .3448, .5679, 26], ["Vikas Nagar", .5749, .2525], ["Khadra", .2803, .3491]];

  function drawLayers() {
    if (!isHome || !plan) return;
    var s = Math.min(quality, 2), small = W < 760;
    var cv = document.createElement("canvas"); cv.width = Math.round(W * s); cv.height = Math.round(heroH * s);
    var c = cv.getContext("2d");
    var X = function (u) { return (u - view.x) * px; }, Y = function (v) { return (v - view.y) * px; };
    var worst = plan.asg.reduce(function (a, b) { return b.m > a.m ? b : a; });
    var family = '"Anek", system-ui, sans-serif';
    var size = Math.min(W * (small ? .158 : .112), heroH * .22, 190), gap = size * .90;
    var left = small ? 18 : Math.max(32, W * .035);
    var anchor = document.getElementById("say-slot").getBoundingClientRect();
    var base = anchor.top + scrollY + size * .80;
    spots = null;

    function path(pts) {
      c.beginPath(); pts.forEach(function (q, i) { c[i ? "lineTo" : "moveTo"](X(q[0]), Y(q[1])); });
    }
    function paint(truth) {
      c.setTransform(s, 0, 0, s, 0, 0); c.clearRect(0, 0, W, heroH);
      c.lineJoin = c.lineCap = "round"; c.textBaseline = "alphabetic";
      var ink = truth ? "#062B31" : "#FFFFFF";
      // every assignment in the plan
      plan.asg.forEach(function (a) {
        if (a === worst) return;
        path(a.p); c.strokeStyle = truth ? "rgba(14,105,116,.75)" : "rgba(255,255,255,.72)"; c.lineWidth = 2; c.stroke();
      });
      path(worst.p); c.strokeStyle = truth ? "#FFFFFF" : "rgba(4,38,46,.65)"; c.lineWidth = 11; c.stroke();
      path(worst.p); c.strokeStyle = truth ? "#D1123F" : "#FFE24D"; c.lineWidth = 5; c.stroke();
      plan.inc.forEach(function (i) {
        var x = X(i.at[0]), y = Y(i.at[1]); if (y > base - size * .95) return;
        c.beginPath(); c.arc(x, y, i.sev === "critical" ? 6 : 4, 0, 7);
        c.fillStyle = truth ? (i.sev === "critical" ? "#D1123F" : "#0E6974") : "#fff"; c.fill();
        c.lineWidth = 2; c.strokeStyle = truth ? "#fff" : "#04262E"; c.stroke();
      });
      // place names
      c.font = "600 " + (small ? 13 : 15) + "px " + family; c.textAlign = "center";
      PLACES.forEach(function (q) {
        var x = X(q[1]), y = Y(q[2]) + (q[3] || 0);
        if (y > base - size || y < 84) return;
        if (!truth) { c.strokeStyle = "rgba(4,38,46,.7)"; c.lineWidth = 4; c.strokeText(q[0], x, y); }
        c.fillStyle = truth ? "#3F6A70" : "rgba(255,255,255,.92)"; c.fillText(q[0], x, y);
      });
      // the marked boat
      var from = worst.p[0], to = worst.p[worst.p.length - 1];
      var fx = X(from[0]), fy = Y(from[1]), tx = X(to[0]), ty = Y(to[1]);
      c.beginPath(); c.arc(fx, fy, 8, 0, 7); c.fillStyle = truth ? "#D1123F" : "#FFE24D"; c.fill();
      c.lineWidth = 3; c.strokeStyle = truth ? "#fff" : "#04262E"; c.stroke();
      var label = truth ? "10.6 min by road" : "Boat, 5.3 min";
      c.font = "700 " + (small ? 16 : 20) + "px " + family;
      var w = c.measureText(label).width + 26, h = small ? 32 : 38;
      var bx = Math.min(Math.max(tx - w / 2, 8), W - w - 8), by = ty - h - 16;
      c.beginPath(); c.roundRect(bx, by, w, h, h / 2); c.fillStyle = truth ? "#D1123F" : "#FFE24D"; c.fill();
      c.fillStyle = truth ? "#fff" : "#04262E"; c.textAlign = "center"; c.fillText(label, bx + w / 2, by + h * .69);
      // the sentence
      c.textAlign = "left"; c.font = "700 " + size + "px " + family;
      if ("letterSpacing" in c) c.letterSpacing = (-size * .035) + "px";
      if (!truth) { c.shadowColor = "rgba(3,30,37,.55)"; c.shadowBlur = size * .22 * s; }
      c.fillStyle = ink;
      c.fillText(truth ? "The road says" : "The plan says", left, base);
      c.fillText(truth ? "10.6 minutes." : "5.3 minutes.", left, base + gap);
      c.shadowBlur = 0; c.shadowColor = "transparent";
      var num = c.measureText("10.6").width;
      if ("letterSpacing" in c) c.letterSpacing = "0px";
      spots = { number: [left + num * .5, base + gap - size * .33], label: [bx + w / 2, by + h / 2 + 10] };
    }
    paint(false); upload("uClaim", cv, true);
    paint(true); upload("uTruth", cv, true);
  }

  var FAMILY = '"Anek", system-ui, sans-serif';
  function dot(c, x, y, r, fill, line) {
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill(); c.lineWidth = 2; c.strokeStyle = line; c.stroke();
  }
  function pill(c, text, x, y, fill, ink, right) {
    var small = W < 760;
    c.font = "700 " + (small ? 15 : 19) + "px " + FAMILY; c.textAlign = "left";
    var w = c.measureText(text).width + (small ? 22 : 28), h = small ? 32 : 40; if (right) x -= w;
    c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fillStyle = fill; c.fill();
    c.fillStyle = ink; c.fillText(text, x + (small ? 11 : 14), y + h * .67);
  }
  function lines(c, text, left, base, size, colour, halo) {
    c.textAlign = "left"; c.font = "700 " + size + "px " + FAMILY; c.fillStyle = colour;
    if ("letterSpacing" in c) c.letterSpacing = (-size * .035) + "px";
    if (halo) { c.shadowColor = "rgba(3,30,37,.6)"; c.shadowBlur = halo; }
    text.forEach(function (t, i) { c.fillText(t, left, base + size * .90 * i); });
    c.shadowBlur = 0; c.shadowColor = "transparent"; if ("letterSpacing" in c) c.letterSpacing = "0px";
  }
  function planRoutes(c, dark) {
    var X = function (u) { return (u - view.x) * px; }, Y = function (v) { return (v - view.y) * px; };
    plan.asg.forEach(function (a) {
      c.beginPath(); a.p.forEach(function (q, i) { c[i ? "lineTo" : "moveTo"](X(q[0]), Y(q[1])); });
      c.strokeStyle = dark ? "#fff" : "rgba(4,38,46,.55)"; c.lineWidth = 7; c.stroke(); c.strokeStyle = dark ? "#0E6974" : "#fff"; c.lineWidth = 3; c.stroke();
    });
    plan.inc.forEach(function (i) { dot(c, X(i.at[0]), Y(i.at[1]), i.sev === "critical" ? 8 : 5.5, dark ? "#D1123F" : "#fff", dark ? "#fff" : "#04262E"); });
  }
  // a scenario from the August generator on its 0-100 grid, allocated by the August greedy engine
  function augustGrid(c, ox, oy, u) {
    c.fillStyle = "#FFE24D"; c.fillRect(0, 0, W, heroH);
    var gx = function (v) { return ox + v * u; }, gy = function (v) { return oy + v * u; };
    for (var g = 0; g <= 200; g += 10) {
      c.strokeStyle = "rgba(6,43,49," + (g % 50 ? .20 : .50) + ")"; c.lineWidth = g % 50 ? 1 : 1.5;
      c.beginPath(); c.moveTo(gx(g), 0); c.lineTo(gx(g), heroH); c.moveTo(0, gy(g)); c.lineTo(W, gy(g)); c.stroke();
    }
    c.font = "600 14px " + FAMILY; c.fillStyle = "#062B31"; c.textAlign = "left";
    for (g = 0; g <= 100; g += 10) if (g) c.fillText(g, gx(g) + 5, oy - 6);
    august.asg.forEach(function (a) {
      var i = august.inc[a[0]], r = august.units[a[1]];
      c.beginPath(); c.moveTo(gx(r[0]), gy(r[1])); c.lineTo(gx(i[0]), gy(i[1]));
      c.strokeStyle = "#062B31"; c.lineWidth = 2.5; c.stroke();
    });
    august.units.forEach(function (r) { c.fillStyle = "#062B31"; c.fillRect(gx(r[0]) - 6, gy(r[1]) - 6, 12, 12); });
    august.inc.forEach(function (i) { dot(c, gx(i[0]), gy(i[1]), 9, "#FFE24D", "#062B31"); dot(c, gx(i[0]), gy(i[1]), 3, "#062B31", "#062B31"); });
  }

  /* The "What changed" header. Right of the seam, the September plan on the map. Left of it, a
     scenario from the August generator on its 0-100 grid, allocated by the August greedy engine. */
  function drawWipe() {
    if (!isWipe || !plan || !august) return;
    var s = Math.min(quality, 2), small = W < 760;
    var cv = document.createElement("canvas"); cv.width = Math.round(W * s); cv.height = Math.round(heroH * s);
    var c = cv.getContext("2d"), family = '"Anek", system-ui, sans-serif';
    var slot = document.getElementById("title-slot").getBoundingClientRect();
    var size = parseFloat(getComputedStyle(document.getElementById("title-slot")).fontSize);
    var left = slot.left, base = slot.top + scrollY + size * .80;
    var title = function (colour, halo) { lines(c, ["What changed", "after Phase 3"], left, base, size, colour, halo ? size * .22 * s : 0); };
    var tag = function (text, x, y, fill, ink, right) { pill(c, text, x, y, fill, ink, right); };
    // now
    c.setTransform(s, 0, 0, s, 0, 0); c.lineJoin = c.lineCap = "round";
    planRoutes(c);
    var X = function (u) { return (u - view.x) * px; }, Y = function (v) { return (v - view.y) * px; };
    if (!small) PLACES.forEach(function (q) {
      var x = X(q[1]), y = Y(q[2]) + (q[3] || 0); if (y > base - size || y < 84) return;
      c.font = "600 15px " + family; c.textAlign = "center"; c.lineWidth = 4; c.strokeStyle = "rgba(4,38,46,.7)";
      c.strokeText(q[0], x, y); c.fillStyle = "#fff"; c.fillText(q[0], x, y);
    });
    title("#fff", true);
    tag(small ? "Now" : "Now: real places, road routes", W - (small ? 18 : left), small ? 74 : 86, "#fff", "#062B31", true);
    upload("uClaim", cv, true);
    // August
    c.setTransform(s, 0, 0, s, 0, 0);
    augustGrid(c, left, small ? 138 : 164, Math.max(W * (small ? 1.05 : .66), heroH * .92) / 100);
    // keep the title clear of the lines behind it
    var fade = c.createLinearGradient(0, base - size * 1.15, 0, base - size * .72);
    fade.addColorStop(0, "rgba(255,226,77,0)"); fade.addColorStop(1, "rgba(255,226,77,.93)");
    c.fillStyle = fade; c.fillRect(0, base - size * 1.15, W, heroH);
    title("#062B31");
    tag(small ? "August" : "August: random points, straight lines", left, small ? 74 : 86, "#062B31", "#fff");
    upload("uTruth", cv, true);
  }

  /* The gate: on the sheet, what the old gate let through. Behind it, what replaced it. */
  var IMPACT = [.74, .36];
  function drawGate() {
    if (!isGate || !plan) return;
    var s = Math.min(quality, 2), small = W < 760, slotEl = document.getElementById("title-slot");
    var cv = document.createElement("canvas"); cv.width = Math.round(W * s); cv.height = Math.round(heroH * s);
    var c = cv.getContext("2d"), slot = slotEl.getBoundingClientRect(), size = parseFloat(getComputedStyle(slotEl).fontSize);
    var left = slot.left, base = slot.top + scrollY + size * .80, y = base - size * (small ? 2 : 1.55);
    c.setTransform(s, 0, 0, s, 0, 0); c.lineJoin = c.lineCap = "round";
    lines(c, ["The gate that", "trusted the model"], left, base, size, "#fff", size * .24 * s);
    pill(c, small ? "The plan: 4 minutes" : "The plan: ambulance, 4 minutes away", left, y, "#FFE24D", "#062B31");
    // one old chip, so it is plain that this is glass
    var x0 = W * IMPACT[0], y0 = heroH * IMPACT[1], k;
    c.strokeStyle = "rgba(255,255,255,.9)"; c.lineWidth = 1.4; c.shadowColor = "rgba(3,30,37,.8)"; c.shadowBlur = 5 * s;
    for (k = 0; k < 11; k++) {
      var an = k * .571 + Math.sin(k * 7) * .22, len = 26 + 46 * Math.abs(Math.sin(k * 3.1));
      c.beginPath(); c.moveTo(x0, y0);
      c.lineTo(x0 + Math.cos(an) * len * .5, y0 + Math.sin(an) * len * .5);
      c.lineTo(x0 + Math.cos(an + .12) * len, y0 + Math.sin(an + .12) * len); c.stroke();
    }
    c.shadowBlur = 0; c.shadowColor = "transparent"; dot(c, x0, y0, 4, "#fff", "rgba(255,255,255,.5)");
    upload("uClaim", cv, true);
    c.setTransform(s, 0, 0, s, 0, 0); c.clearRect(0, 0, W, heroH);
    planRoutes(c, true);
    var veil = c.createLinearGradient(0, base - size * 1.5, 0, base - size * .7);
    veil.addColorStop(0, "rgba(246,251,249,0)"); veil.addColorStop(1, "rgba(246,251,249,.88)");
    c.fillStyle = veil; c.fillRect(0, base - size * 1.5, W, heroH);
    lines(c, ["A verifier that", "believes nothing"], left, base, size, "#062B31");
    pill(c, small ? "The geometry: 20 minutes" : "The geometry: 20 minutes away", left, y, "#C8143C", "#fff");
    upload("uTruth", cv, true);
    sheet.clear = y - 12;
    cutShards();
  }

  var sheet = { t: 0, dir: 0, hit: [0, 0], count: 0, array: null, buffer: null, used: false, clear: 0 };
  function random(seed) { return function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }
  // Voronoi cells around the point of impact: small splinters near it, long blades further out
  function cutShards() {
    if (!breaker) return;
    var rnd = random(4211), hx = sheet.hit[0] || W * IMPACT[0], hy = sheet.hit[1] || heroH * IMPACT[1];
    sheet.hit = [hx, hy];
    var sites = [], far = Math.hypot(Math.max(hx, W - hx), Math.max(hy, heroH - hy)), radius = 14;
    while (radius < far) {
      var n = Math.min(17, 7 + Math.round(radius / 60)), turn = rnd() * 6.3;
      for (var i = 0; i < n; i++) {
        var a = turn + (i + rnd() * .75) / n * 6.283, q = radius * (.8 + rnd() * .45), x = hx + Math.cos(a) * q, y = hy + Math.sin(a) * q;
        if (x > -40 && x < W + 40 && y > -40 && y < heroH + 40) sites.push([x, y]);
      }
      radius *= 1.42;
    }
    var shards = sites.map(function (p, i) {
      var poly = [[0, 0], [W, 0], [W, heroH], [0, heroH]];
      for (var j = 0; j < sites.length && poly.length; j++) {
        if (j === i) continue;
        var o = sites[j], nx = o[0] - p[0], ny = o[1] - p[1], m = (o[0] * o[0] + o[1] * o[1] - p[0] * p[0] - p[1] * p[1]) / 2, out = [];
        for (var k = 0; k < poly.length; k++) {
          var A = poly[k], B = poly[(k + 1) % poly.length], da = A[0] * nx + A[1] * ny - m, db = B[0] * nx + B[1] * ny - m;
          if (da <= 0) out.push(A);
          if (da * db < 0) { var f = da / (da - db); out.push([A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f]); }
        }
        poly = out;
      }
      if (poly.length < 3) return null;
      var cx = 0, cy = 0; poly.forEach(function (v) { cx += v[0] / poly.length; cy += v[1] / poly.length; });
      var inner = 1e9, rim = false, low = 0;
      poly.forEach(function (v, k) {
        var w = poly[(k + 1) % poly.length], L = Math.hypot(w[0] - v[0], w[1] - v[1]) || 1;
        inner = Math.min(inner, Math.abs((w[0] - v[0]) * (v[1] - cy) - (v[0] - cx) * (w[1] - v[1])) / L);
        low = Math.max(low, v[1]);
        if (v[0] < 1 || v[0] > W - 1 || v[1] < 1) rim = true;
      });
      var seed = rnd() * 97 + 1;
      // some blades stay in the frame, as they do
      return { poly: poly, c: [cx, cy], inner: inner, seed: seed, wait: rim && low < sheet.clear && rnd() < .6 ? 1e6 : .16 + Math.hypot(cx - hx, cy - hy) / 2300 + rnd() * .22 };
    }).filter(Boolean).sort(function (a, b) { return b.wait - a.wait; });
    var data = [];
    shards.forEach(function (g) {
      g.poly.forEach(function (v, k) {
        var w = g.poly[(k + 1) % g.poly.length];
        [[g.c[0], g.c[1], g.inner], [v[0], v[1], 0], [w[0], w[1], 0]].forEach(function (t) { data.push(t[0], t[1], g.c[0], g.c[1], g.seed, g.wait, t[2]); });
      });
    });
    if (!sheet.array) { sheet.array = gl.createVertexArray(); sheet.buffer = gl.createBuffer(); }
    gl.bindVertexArray(sheet.array); gl.bindBuffer(gl.ARRAY_BUFFER, sheet.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    [[0, 2, 0], [1, 4, 8], [2, 1, 24]].forEach(function (d) { gl.enableVertexAttribArray(d[0]); gl.vertexAttribPointer(d[0], d[1], gl.FLOAT, false, 28, d[2]); });
    gl.bindVertexArray(screenArray); sheet.count = data.length / 7;
  }
  var smash = document.getElementById("smash");
  function breakSheet(x, y) {
    if (sheet.t > 0) return;
    sheet.hit = x === undefined ? [0, 0] : [x, y];
    cutShards(); sheet.used = true; sheet.dir = 1; sheet.t = still ? 9 : .001; if (smash) smash.textContent = "Put it back"; wake();
  }
  function mendSheet() { sheet.t = Math.min(sheet.t, 1.7); sheet.dir = -1; if (still) sheet.t = 0; if (smash) smash.textContent = "Break the glass"; wake(); }
  if (isGate) {
    if (smash) smash.addEventListener("click", function () { if (sheet.dir > 0) mendSheet(); else breakSheet(); });
    hero.addEventListener("click", function (e) {
      if (!e.target.closest("[data-glass], a, button")) { if (sheet.dir > 0) mendSheet(); else breakSheet(e.clientX, e.clientY + scrollY); }
    });
  }

  /* The archived post: August's grid behind a misted monsoon window that can be wiped. */
  function drawFog() {
    if (!isFog || !august) return;
    var s = Math.min(quality, 2), cv = document.createElement("canvas"); cv.width = Math.round(W * s); cv.height = Math.round(heroH * s);
    var c = cv.getContext("2d"); c.setTransform(s, 0, 0, s, 0, 0); c.lineJoin = c.lineCap = "round";
    augustGrid(c, W * .035, W < 760 ? 96 : 104, Math.max(W * .92, heroH) / 100);
    upload("uTruth", cv, true);
    mist.c.width = Math.max(8, Math.round(W / 5)); mist.c.height = Math.max(8, Math.round(heroH / 5));
    mist.g.fillStyle = "#000"; mist.g.fillRect(0, 0, mist.c.width, mist.c.height); mist.dirty = true;
    if (!mist.shown) { mist.shown = true; mist.auto = still ? 1 : 0; if (still) for (var i = 0; i <= 40; i++) handStroke(i / 40); }
  }
  var mist = { c: document.createElement("canvas"), g: null, at: null, dirty: false, last: 0, auto: 1, shown: false };
  mist.g = mist.c.getContext("2d");
  function wipe(x, y) {
    var g = mist.g, r = Math.max(26, Math.min(58, W * .042)) / 5;
    g.strokeStyle = "#fff"; g.lineWidth = r * 2; g.lineCap = "round"; g.shadowColor = "#fff"; g.shadowBlur = r * .5;
    g.beginPath(); g.moveTo((mist.at || [x, y])[0] / 5, (mist.at || [x, y])[1] / 5); g.lineTo(x / 5, y / 5 + .01); g.stroke();
    g.shadowBlur = 0; mist.at = [x, y]; mist.dirty = true; wake();
  }
  // the first wipe happens by itself, as a hand would do it
  function handStroke(k) {
    var turn = k * 3, i = Math.floor(turn), f = turn - i, side = i % 2 ? 1 - f : f; f = .5 - .5 * Math.cos(side * Math.PI);
    wipe(W * (.10 + .60 * f), heroH * (.17 + .115 * turn) + Math.sin(k * 21) * 8);
    if (k >= 1) mist.at = null;
  }
  if (isFog) hero.addEventListener("pointermove", function (e) {
    if (mist.auto < 1) return;
    wipe(e.clientX, e.clientY + scrollY);
  });
  if (isFog) ["pointerleave", "pointercancel", "pointerup"].forEach(function (n) { hero.addEventListener(n, function () { mist.at = null; }); });
  function breathe(now, dt) {
    if (mist.auto < 1) { mist.auto = Math.min(1, mist.auto + dt / 2100); handStroke(mist.auto); }
    if (!still && now - mist.last > 170) {      // it slowly mists over again
      mist.last = now; mist.g.fillStyle = "rgba(0,0,0,.013)"; mist.g.fillRect(0, 0, mist.c.width, mist.c.height); mist.dirty = true;
    }
    if (mist.dirty) { upload("uFog", mist.c, false, true); mist.dirty = false; }
  }

  var rod = { x: 0, to: 0, w: 0, share: .5, held: false, open: false };
  function setupRod() {
    if (!isWipe || !seam) return;
    rod.w = Math.max(17, Math.min(34, W * .024));
    rod.to = rod.share * W;
    if (!rod.open) { rod.open = true; rod.x = still ? rod.to : W + rod.w * 3; } else rod.x = rod.to;
    seam.hidden = false;
  }
  function slide(x) {
    rod.swept = true;
    rod.share = Math.max(.04, Math.min(.96, x / W)); rod.to = rod.share * W;
    seam.setAttribute("aria-valuenow", Math.round(rod.share * 100)); wake();
  }
  if (isWipe && seam) {
    seam.addEventListener("pointerdown", function (e) { rod.held = true; seam.setPointerCapture(e.pointerId); });
    seam.addEventListener("pointermove", function (e) { if (rod.held) slide(e.clientX); });
    ["pointerup", "pointercancel"].forEach(function (n) { seam.addEventListener(n, function () { rod.held = false; }); });
    seam.addEventListener("keydown", function (e) {
      var d = { ArrowLeft: -.05, ArrowRight: .05, ArrowDown: -.05, ArrowUp: .05 }[e.key];
      if (d) { e.preventDefault(); slide((rod.share + d) * W); }
    });
  }

  /* ---------- the water on the homepage ---------- */
  var pond = { on: false, prog: null, tex: [], fb: [], w: 0, h: 0, cell: 3, drops: [], owed: 0, top: 0, until: 0, rain: 0, at: null, slip: 0, blend: 1 };
  function setupPond() {
    if (!isHome || still) return;
    if (!pond.prog) {
      if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return;
      try { pond.prog = program(POND); } catch (e) { console.error(e); return; }
      ["uPond", "uGrid", "uShift", "uDrops", "uDrop"].forEach(function (n) { pond[n] = gl.getUniformLocation(pond.prog, n); });
    }
    if (pond.dropped || saved.still) return;
    var size = [W, tall] + ""; if (pond.on && pond.size === size) return;   // same page, new resolution: keep the waves
    pond.size = size; pond.cell = Math.max(2.6, W / 520); pond.w = Math.round(W / pond.cell); pond.h = Math.round(tall / pond.cell);
    gl.activeTexture(gl.TEXTURE7);
    for (var i = 0; i < 2; i++) {
      pond.tex[i] = pond.tex[i] || gl.createTexture(); pond.fb[i] = pond.fb[i] || gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, pond.tex[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, pond.w, pond.h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
        .forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k[0], k[1]); });
      gl.bindFramebuffer(gl.FRAMEBUFFER, pond.fb[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pond.tex[i], 0);
      pond.on = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      if (pond.on) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!pond.on) return;
    }
    pond.top = scrollY;
    if (!pond.greeted) { pond.greeted = true; splash(W * .40, H * .30, Math.min(34, W * .06), W < 760 ? 1 : 1.5); }
  }
  // x, y and radius in screen pixels
  function splash(x, y, r, force) {
    if (!pond.on || pond.drops.length > 40) return;
    pond.drops.push([x / pond.cell, (y + OVER) / pond.cell, r / pond.cell, force]); pond.until = performance.now() + 3200; ask();
  }
  function flow(dt, top) {
    if (top < heroH && (pond.rain -= dt) < 0) {
      pond.rain = 140 + Math.random() * 420;
      splash(Math.random() * W, Math.random() * H, 9 + Math.random() * 7, -(.35 + Math.random() * .4));
    }
    pond.owed = Math.min(pond.owed + dt, 50);
    var steps = Math.min(dt > 30 ? 3 : 6, Math.floor(pond.owed / 8.33)), shift = (top - pond.top) / tall;
    pond.owed = steps ? (pond.owed - steps * 8.33) % 8.33 : pond.owed;
    pond.slip = steps ? 0 : shift; pond.blend = Math.max(0, Math.min(1, pond.owed / 8.33));
    if (!steps) return;
    pond.top = top;
    gl.useProgram(pond.prog); gl.viewport(0, 0, pond.w, pond.h); gl.activeTexture(gl.TEXTURE7);
    gl.uniform1i(pond.uPond, 7); gl.uniform2f(pond.uGrid, pond.w, pond.h);
    for (var i = 0; i < steps; i++) {
      var some = pond.drops.splice(0, 10), flat = new Float32Array(40); some.forEach(function (d, k) { flat.set(d, k * 4); });
      gl.uniform1f(pond.uShift, i ? 0 : shift); gl.uniform1i(pond.uDrops, some.length); gl.uniform4fv(pond.uDrop, flat);
      gl.bindTexture(gl.TEXTURE_2D, pond.tex[0]); gl.bindFramebuffer(gl.FRAMEBUFFER, pond.fb[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3); pond.tex.reverse(); pond.fb.reverse();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, pond.tex[0]);
    gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(prog);
  }
  if (isHome) {
    addEventListener("pointermove", function (e) {
      var a = pond.at, b = pond.at = [e.clientX, e.clientY]; if (!a) return;
      var far = Math.hypot(b[0] - a[0], b[1] - a[1]), under = scrollY + e.clientY < heroH && e.pointerType === "mouse";
      // in the header the glass follows the pointer and makes the waves itself
      if (far > 3 && !under) splash(b[0], b[1], 13, -Math.min(.42, far * .014));
    }, { passive: true });
    addEventListener("pointerdown", function (e) { pond.at = [e.clientX, e.clientY]; splash(e.clientX, e.clientY, Math.min(e.clientY + scrollY < heroH ? 46 : 26, W * .06), W < 760 ? -1.3 : -1.9); }, { passive: true });
  }

  /* ---------- the lens ---------- */
  var lens = { x: -999, y: -999, r: 0, tx: 0, ty: 0, held: false, touched: false };
  function lensRadius() { return Math.max(74, Math.min(178, W * .118, heroH * .21)); }
  function aim(x, y) { lens.tx = Math.max(0, Math.min(W, x)); lens.ty = Math.max(0, Math.min(heroH, y)); wake(); }
  function setupLens() {
    if (!isHome || !grip) return;
    if (!lens.touched) {
      lens.r = lensRadius();
      // open on the number in the sentence, then glide to the boat it belongs to
      var at = spots[setupLens.moved || still ? "label" : "number"];
      aim(at[0], at[1]); lens.x = lens.tx; lens.y = lens.ty;
      if (!setupLens.timer && !still) setupLens.timer = setTimeout(function () {
        setupLens.moved = true; if (!lens.touched) aim(spots.label[0], spots.label[1]);
      }, 2600);
    } else lens.r = lensRadius();
    grip.style.width = grip.style.height = lens.r * 2 + "px"; grip.hidden = false;
  }
  if (isHome && grip) {
    hero.addEventListener("pointermove", function (e) {
      if (lens.held || (e.pointerType === "mouse" && !e.target.closest("[data-glass]"))) { lens.touched = true; aim(e.clientX, e.clientY + scrollY); }
    });
    grip.addEventListener("pointerdown", function (e) {
      lens.held = lens.touched = true; grip.setPointerCapture(e.pointerId); if (e.pointerType !== "mouse") e.preventDefault();
    });
    ["pointerup", "pointercancel"].forEach(function (n) { grip.addEventListener(n, function () { lens.held = false; }); });
    grip.addEventListener("keydown", function (e) {
      var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) { e.preventDefault(); lens.touched = true; aim(lens.tx + d[0] * 36, lens.ty + d[1] * 36); }
    });
  }

  /* ---------- frames ---------- */
  // a critically damped spring: starts gently, never overshoots, and feels the same at any frame rate
  function ease(o, key, to, time, dt) {
    if (still) { o[key] = to; return; }
    var v = "v_" + key, w = 2 / time, x = w * dt, e = 1 / (1 + x + .48 * x * x + .235 * x * x * x), c = o[key] - to, t = ((o[v] || 0) + w * c) * dt;
    o[v] = ((o[v] || 0) - w * t) * e; o[key] = to + (c + t) * e;
  }
  var glassEls = [].slice.call(document.querySelectorAll("[data-glass]"));
  var paneAt = [];
  function measurePanes() {
    paneAt = !fine ? [] : glassEls.map(function (el) {
      var b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + scrollY + b.height / 2, b.width / 2, b.height / 2];
    });
  }

  /* Wheel scrolling runs here, in the same frame that draws the glass. The browser would otherwise
     scroll the text on another thread and the glass would trail behind it. Touch, keyboard, scrollbar
     and links scroll as usual. */
  var glide = { on: false, y: 0, to: 0, time: .16 };
  function glideTo(y, time) {
    if (!glide.on) { glide.on = true; glide.y = scrollY; glide.v_y = 0; }
    glide.to = Math.max(0, Math.min(root.scrollHeight - innerHeight, y)); glide.time = time; wake();
  }
  function scrollsItself(el, dy) {
    for (; el && el !== document.body && el.nodeType === 1; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY) &&
        (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
    }
  }
  function smoothWheel() {
    if (!fine || still) return;
    addEventListener("wheel", function (e) {
      if (e.defaultPrevented || e.ctrlKey || e.shiftKey || broken || Math.abs(e.deltaX) > Math.abs(e.deltaY) || scrollsItself(e.target, e.deltaY)) return;
      e.preventDefault();
      var by = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? H * .9 : 1);
      // a trackpad already sends a smooth stream, so follow it closely; a wheel notch needs more easing
      glideTo((glide.on ? glide.to : scrollY) + by, Math.abs(by) < 50 ? .07 : .17);
    }, { passive: false });
    ["keydown", "pointerdown", "hashchange"].forEach(function (n) { addEventListener(n, function () { glide.on = false; }, true); });
    // links to a place on this page glide there too
    document.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a[href*='#']");
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.pathname !== location.pathname || a.host !== location.host) return;
      var to = document.getElementById(decodeURIComponent(a.hash.slice(1))); if (!to) return;
      e.preventDefault(); history.pushState(null, "", a.hash);
      if (!to.hasAttribute("tabindex")) { to.tabIndex = -1; to.style.outline = "none"; }
      to.focus({ preventScroll: true });
      glideTo(to.getBoundingClientRect().top + scrollY - 96, .42);
    });
  }

  var ready = false, queued = false, last = 0, clock = 0, slow = 0, frames = 0, awake = 0, broken = false;
  function wake() { awake = performance.now() + 900; ask(); }
  function ask() { if (!queued && !broken) { queued = true; requestAnimationFrame(frame); } }

  function frame(now) {
    queued = false;
    if (!ready) return;
    var dt = Math.min(60, now - last);
    // resizing empties the canvas, so it only happens right before a new picture goes in
    if (refit) { refit = false; canvas.width = Math.round(W * quality); canvas.height = Math.round(tall * quality); gl.viewport(0, 0, canvas.width, canvas.height); }
    if (glide.on) {
      ease(glide, "y", glide.to, glide.time, dt / 1000);
      if (Math.abs(glide.to - glide.y) < .4 && Math.abs(glide.v_y) < 12) { glide.y = glide.to; glide.on = false; }
      scrollTo({ top: glide.y, behavior: "instant" });
    }
    var top = scrollY, origin = top - OVER, heroSeen = top < heroH;
    var moving = Math.abs(lens.tx - lens.x) + Math.abs(lens.ty - lens.y) + Math.abs(rod.to - rod.x) > .3 || glide.on || (sheet.dir > 0 ? sheet.t < 3 : sheet.t > 0) || now < pond.until || (isFog && heroSeen && !still);
    // between movements the water only needs about 30 frames a second
    if (now > awake && !moving && dt < 30) { ask(); return; }
    last = now;
    if (!still) clock += dt / 1000;
    var lx = lens.x, ly = lens.y, slowly = lens.held ? .06 : lens.touched ? .15 : .85;
    ease(lens, "x", lens.tx, slowly, dt / 1000); ease(lens, "y", lens.ty, slowly, dt / 1000);
    lx = lens.x - lx; ly = lens.y - ly; var run = Math.hypot(lx, ly);
    if (pond.on && heroSeen) {
      // the glass sits in the water: it piles waves up in front and leaves a hollow behind
      if (run > .8) {
        var push = Math.min(.26, run * .0105), ux = lx / run * lens.r * .92, uy = ly / run * lens.r * .92;
        splash(lens.x + ux, lens.y - top + uy, lens.r * .34, push); splash(lens.x - ux, lens.y - top - uy, lens.r * .34, -push);
      }
    }
    if (pond.on) flow(dt, top);

    if (rod.held) { rod.x = rod.to; rod.v_x = 0; } else ease(rod, "x", rod.to, rod.swept ? .22 : 1.3, dt / 1000);

    if (isGate) {
      if (!sheet.used && !still && top > heroH * .14) breakSheet();   // scrolling past it breaks it too
      if (sheet.dir > 0) sheet.t = Math.min(sheet.t + dt / 1000, 9);
      else if (sheet.t > 0) { sheet.t = Math.max(0, sheet.t - dt / 1000 * 1.35); }
    }
    if (isFog && heroSeen) breathe(now, dt);
    var cam = camera(), panes = new Float32Array(32), n = 0;
    paneAt.forEach(function (r) {
      var y = r[1] - origin;
      if (n < 8 && r[2] > 1 && y + r[3] > -60 && y - r[3] < tall + 60) panes.set([r[0], y, r[2], r[3]], n++ * 4);
    });
    function set(L) {
      gl.uniform2f(L.uRes, W, tall); gl.uniform2f(L.uPondAt, pond.slip, pond.blend); gl.uniform1f(L.uScale, quality);
      gl.uniform2f(L.uCam, cam[0], cam[1]); gl.uniform1f(L.uZoom, view.zoom);
      gl.uniform1f(L.uTime, clock); gl.uniform1f(L.uBase, Math.log2(citySize / px / quality) - .45); gl.uniform1f(L.uLayerY, origin); gl.uniform1f(L.uLayerH, Math.max(1, heroH));
      gl.uniform3f(L.uLens, lens.x, lens.y - origin, isHome && heroSeen ? lens.r : 0);
      gl.uniform3f(L.uRod, rod.x, isWipe && heroSeen ? rod.w : 0, heroH - origin);
      gl.uniform4fv(L.uPane, panes); gl.uniform1i(L.uPanes, n);
      gl.uniform1f(L.uBreak, heroSeen ? sheet.t : 0); gl.uniform1f(L.uGate, isGate ? 1 : 0); gl.uniform1f(L.uFogged, isFog && heroSeen ? 1 : 0);
      gl.uniform1f(L.uFlood, pond.on ? 1 : 0); gl.uniform1f(L.uEnd, heroH - origin); gl.uniform2f(L.uHit, sheet.hit[0], sheet.hit[1]);
    }
    gl.useProgram(prog); set(U); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (breaker && sheet.t > 0 && heroSeen) {
      gl.useProgram(breaker); set(V);
      ["uRoads", "uWater", "uVeg", "uClaim", "uTruth", "uCity", "uFog"].forEach(function (n) { gl.uniform1i(V[n], tex[n].unit); });
      gl.bindVertexArray(sheet.array); gl.drawArrays(gl.TRIANGLES, 0, sheet.count); gl.bindVertexArray(screenArray); gl.useProgram(prog);
    }
    if (OVER) canvas.style.transform = "translateY(" + origin + "px)";
    if (grip && isHome) grip.style.transform = "translate(" + (lens.x - lens.r) + "px," + (lens.y - lens.r) + "px)";

    if (seam && isWipe) seam.style.transform = "translateX(" + rod.x + "px)";

    // on a slow GPU, first fewer pixels, then no water, then fewer still. Pages after this one start there
    if ((moving || now < awake) && dt > 5) { frames++; if (dt > (quality > 1.05 ? 22 : 34)) slow++; }
    if (frames >= 30) {
      if (slow > 18) {
        if (quality > 1.05) { quality = quality > 1.3 ? 1.2 : 1; refit = true; }
        else if (pond.on) { pond.on = false; pond.dropped = true; }   // no water is better than a slow page
        else if (quality > .8) { quality = .75; refit = true; }
        remember();
      }
      frames = slow = 0;
    }
    if (moving || now < awake || (!still && heroSeen && !document.hidden)) ask();
  }
  function resize() { measure(); measurePanes(); drawLayers(); drawWipe(); drawGate(); drawFog(); setupPond(); setupLens(); setupRod(); wake(); }

  var timer = 0, seenW = 0;
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", function () {
    // phones resize when the address bar hides; only a new width matters there
    if (!ready || (!fine && root.clientWidth === seenW)) return;
    seenW = root.clientWidth; clearTimeout(timer); timer = setTimeout(resize, 90);
  });
  document.addEventListener("visibilitychange", wake);
  canvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); broken = true; root.classList.remove("gl", "gl-panes"); root.classList.add("no-gl"); });
  if ("ResizeObserver" in window) {
    var ro = new ResizeObserver(function () { docH = root.scrollHeight; measurePanes(); wake(); });
    ro.observe(document.body); glassEls.forEach(function (el) { ro.observe(el); });
  }

  function data(name) { return fetch(BASE + "data/" + name + ".json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  var big = fine && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096;
  Promise.all([
    image(big ? "roads.webp" : "roads-small.webp"), image("water.webp"), image("veg.webp"),
    isHome || isWipe || isGate ? data("plan") : null, isWipe || isFog ? data("august") : null,
    document.fonts ? document.fonts.load('700 80px "Anek"') : null
  ]).then(function (got) {
    upload("uRoads", got[0], false, true); upload("uWater", got[1], false, true); upload("uVeg", got[2], false, true);
    plan = got[3]; august = got[4];
    return paintCity();
  }).then(function () {
    ready = true; seenW = root.clientWidth; root.classList.add("gl-text"); resize(); smoothWheel();
    // the canvas fades in over the still picture; the drawn panes take over once it has
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      root.classList.add("gl");
      if (fine) setTimeout(function () { root.classList.add("gl-panes"); }, still ? 0 : 420);
    }); });
  }).catch(function (e) { console.error(e); root.classList.add("no-gl"); });
})();
