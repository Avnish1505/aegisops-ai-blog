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
  var isHome = hero && hero.dataset.hero === "home";
  var grip = document.getElementById("grip");
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
  var gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
  if (!gl) { root.classList.add("no-gl"); return; }

  var VERT = "#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  var FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;          // css px
uniform float uScale;       // device px per css px
uniform vec2 uCam;          // map position at the top-left of the screen
uniform float uZoom;        // map units per css px
uniform float uTime, uLayerY, uLayerH;
uniform vec3 uLens;         // x, y, radius in css px
uniform vec4 uPane[8];      // centre x,y and half size
uniform int uPanes;
uniform sampler2D uRoads, uWater, uVeg, uClaim, uTruth;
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

vec3 falseColour(vec2 uv,float lod){
  float keep=1.-smoothstep(1.,4.,lod);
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
  // light on moving water: thin bright lines where two slow noises cross
  float r1=noise(uv*vec2(210.,330.)+vec2(uTime*.16,-uTime*.10)),r2=noise(uv*vec2(340.,240.)-vec2(uTime*.12,uTime*.14)+5.);
  float rip=1.-smoothstep(0.,.055,abs(r1-r2));
  vec3 deep=mix(vec3(.006,.075,.10),vec3(.03,.21,.25),n);
  c=mix(c,mix(c*.30,deep+vec3(.02,.10,.11),.72),flood*.88);
  c=mix(c,deep,river);
  c+=vec3(.42,.74,.76)*rip*max(river*.26,flood*.07)*max(keep,.15);
  return c;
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
      if(h>.05){vec2 u=off*.14;g=vec3(outside(p+off-u,lod).r,outside(p+off,lod).g,outside(p+off+u,lod).b);}
      else g=outside(p+off,lod);
      c=mix(g,vec3(.965,.99,.985),mix(.10,.86,smoothstep(.06,.80,t)));
      float lit=max(dot(n,L),0.),back=max(dot(n,-L),0.);
      c=mix(c,c*vec3(.62,.98,.90),smoothstep(.55,1.,h)*.55);
      c+=vec3(1)*pow(lit,2.)*smoothstep(.72,.95,h)*.75+vec3(.7,1.,.94)*pow(back,3.)*smoothstep(.70,.95,h)*.5;
    }else{
      c=outside(p,0.);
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

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var prog = gl.createProgram(), U = {};
  try {
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { console.error(e); root.classList.add("no-gl"); return; }
  gl.useProgram(prog);
  ["uRes", "uScale", "uCam", "uZoom", "uTime", "uLayerY", "uLayerH", "uLens", "uPane", "uPanes",
    "uRoads", "uWater", "uVeg", "uClaim", "uTruth"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var at = gl.getAttribLocation(prog, "a");
  gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);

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

  function image(src) {
    return new Promise(function (ok, no) {
      var i = new Image(); i.onload = function () { ok(i); }; i.onerror = no; i.src = BASE + "map/" + src;
    });
  }

  /* ---------- size and camera ---------- */
  var W = 0, H = 0, heroH = 0, docH = 0, px = 1, quality = Math.min(devicePixelRatio || 1, fine ? 2 : 1.5);
  var view = { x: 0, y: 0, zoom: 0 };   // map position of the hero's top-left corner

  function measure() {
    W = root.clientWidth; H = canvas.clientHeight || innerHeight;
    heroH = hero ? hero.offsetHeight : 0; docH = root.scrollHeight;
    canvas.width = Math.round(W * quality); canvas.height = Math.round(H * quality);
    gl.viewport(0, 0, canvas.width, canvas.height);
    // pixels per map width: wide enough for the route, never less than the screen needs
    px = isHome ? Math.max(W * 1.72, H * 1.75, 1150) : Math.max(W * 1.35, 1500);
    view.zoom = 1 / px;
    if (isHome) {
      // the marked route runs from x .462 to .800; keep it in the open part above the sentence
      var small = W < 760;
      view.x = (small ? .636 : .615) - (small ? .5 : .56) * W / px;
      view.y = .549 - (small ? .24 : .37) * heroH / px;
    } else {
      var at = (hero && hero.dataset.at || ".5,.5").split(",");
      view.x = +at[0] - .5 * W / px; view.y = +at[1] - .35 * H / px;
    }
  }
  function camera() {
    var y = scrollY, first = Math.min(y, heroH), rest = Math.max(0, y - heroH);
    var room = Math.max(0, .97 - view.y - (heroH + H) / px) * px;
    var drift = isHome ? Math.min(.22, room / Math.max(1, docH - heroH - H)) : 0;
    return [view.x, view.y + (first * (isHome ? 1 : .35) + rest * drift) / px];
  }

  /* ---------- the two drawings under and over the glass ---------- */
  var plan = null, spots = null;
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
  var glassEls = [].slice.call(document.querySelectorAll("[data-glass]"));
  var ready = false, queued = false, last = 0, clock = 0, slow = 0, frames = 0, awake = 0, broken = false;
  function wake() { awake = performance.now() + 900; ask(); }
  function ask() { if (!queued && !broken) { queued = true; requestAnimationFrame(frame); } }

  function frame(now) {
    queued = false;
    if (!ready) return;
    var dt = Math.min(60, now - last), heroSeen = scrollY < heroH;
    var moving = Math.abs(lens.tx - lens.x) + Math.abs(lens.ty - lens.y) > .3;
    // between movements the water only needs about 30 frames a second
    if (now > awake && !moving && dt < 30) { ask(); return; }
    last = now;
    if (!still) clock += dt / 1000;
    var ease = still ? 1 : 1 - Math.pow(.0009, dt / 1000 * (lens.touched ? 1.7 : .55));
    lens.x += (lens.tx - lens.x) * ease; lens.y += (lens.ty - lens.y) * ease;

    var cam = camera(), panes = new Float32Array(32), n = 0;
    if (fine) glassEls.forEach(function (el) {
      if (n > 7) return;
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.bottom < -60 || r.top > H + 60) return;
      panes.set([r.left + r.width / 2, r.top + r.height / 2, r.width / 2, r.height / 2], n++ * 4);
    });
    gl.uniform2f(U.uRes, W, H); gl.uniform1f(U.uScale, quality);
    gl.uniform2f(U.uCam, cam[0], cam[1]); gl.uniform1f(U.uZoom, view.zoom);
    gl.uniform1f(U.uTime, clock); gl.uniform1f(U.uLayerY, scrollY); gl.uniform1f(U.uLayerH, Math.max(1, heroH));
    gl.uniform3f(U.uLens, lens.x, lens.y - scrollY, isHome && heroSeen ? lens.r : 0);
    gl.uniform4fv(U.uPane, panes); gl.uniform1i(U.uPanes, n);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (grip && isHome) grip.style.transform = "translate(" + (lens.x - lens.r) + "px," + (lens.y - lens.r) + "px)";

    // step the resolution down once or twice on a slow GPU
    if (now < awake + 2000 && dt > 5) { frames++; if (dt > 34) slow++; }
    if (frames >= 40) {
      if (slow > 24 && quality > .8) { quality = quality > 1.25 ? 1 : .75; resize(); }
      frames = slow = 0;
    }
    if (moving || now < awake || (!still && heroSeen && !document.hidden)) ask();
  }
  function resize() { measure(); drawLayers(); setupLens(); wake(); }

  var timer = 0, seenW = 0;
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", function () {
    // phones resize when the address bar hides; only a new width matters there
    if (!fine && root.clientWidth === seenW) return;
    seenW = root.clientWidth; clearTimeout(timer); timer = setTimeout(resize, 90);
  });
  document.addEventListener("visibilitychange", wake);
  canvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); broken = true; root.classList.remove("gl", "gl-panes"); root.classList.add("no-gl"); });
  if ("ResizeObserver" in window) new ResizeObserver(function () { docH = root.scrollHeight; wake(); }).observe(document.body);

  var big = fine && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096;
  Promise.all([
    image(big ? "roads.webp" : "roads-small.webp"), image("water.webp"), image("veg.webp"),
    isHome ? fetch(BASE + "data/plan.json").then(function (r) { return r.json(); }) : null,
    document.fonts ? document.fonts.load('700 80px "Anek"') : null
  ]).then(function (got) {
    upload("uRoads", got[0], false, true); upload("uWater", got[1], false, true); upload("uVeg", got[2], false, true);
    plan = got[3]; ready = true; seenW = root.clientWidth;
    root.classList.add("gl"); if (fine) root.classList.add("gl-panes");
    resize();
  }).catch(function (e) { console.error(e); root.classList.add("no-gl"); });
})();
