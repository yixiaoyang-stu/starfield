const TAU = Math.PI * 2;
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function seededRandom(seed = 912571) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const vertexSource = `
attribute vec3 aPosition;
attribute vec3 aColor;
attribute float aSize;
attribute float aSeed;
attribute float aKind;
uniform float uYaw;
uniform float uPitch;
uniform float uRoll;
uniform float uDistance;
uniform float uAspect;
uniform float uPixel;
uniform float uTime;
uniform float uBackdrop;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
void main() {
  float yaw = uYaw * mix(1.0, 0.15, uBackdrop);
  float pitch = uPitch * mix(1.0, 0.15, uBackdrop);
  vec3 p = aPosition;
  p = vec3(p.x*cos(yaw)+p.z*sin(yaw), p.y, -p.x*sin(yaw)+p.z*cos(yaw));
  p = vec3(p.x, p.y*cos(pitch)-p.z*sin(pitch), p.y*sin(pitch)+p.z*cos(pitch));
  p.xy = mat2(cos(uRoll), -sin(uRoll), sin(uRoll), cos(uRoll))*p.xy;
  float depth = uDistance - p.z;
  float perspective = 1.85;
  vec2 clip = vec2(p.x * perspective / uAspect, p.y * perspective) / max(depth, 0.1);
  clip += vec2(0.025, 0.04);
  gl_Position = vec4(clip, clamp(depth / 220.0, -0.99, 0.99), 1.0);
  gl_PointSize = clamp(aSize * uPixel * (20.0 / max(depth, 1.0)), 0.6, 256.0);
  vKind = aKind;
  float twinkle = 0.82 + 0.18 * sin(uTime * (0.4 + aSeed) + aSeed * 80.0);
  vAlpha = depth > 0.2 ? min(1.0, depth / 2.0) * mix(twinkle, 1.0, aKind) : 0.0;
  vColor = aColor;
}`;
const fragmentSource = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if(r > 1.0 || vAlpha < 0.001) discard;
  float core = exp(-r*r*20.0);
  float halo = exp(-r*4.0) * 0.22;
  float spike = (pow(max(0.0, 1.0-abs(uv.x)), 36.0) + pow(max(0.0, 1.0-abs(uv.y)), 36.0)) * exp(-r*4.0) * 0.07;
  float starAlpha = (core + halo + spike) * vAlpha;
  float dustAlpha = exp(-r*r*4.8) * 0.022 * vAlpha;
  float alpha = mix(starAlpha, dustAlpha, vKind);
  gl_FragColor = vec4(vColor * alpha, alpha);
}`;

export class Universe {
  constructor(canvas, onChange = () => {}) {
    this.canvas = canvas;
    this.onChange = onChange;
    this.gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    this.zoom = this.targetZoom = 0;
    this.yaw = this.targetYaw = -0.23;
    this.pitch = this.targetPitch = 1.03;
    this.autoRotate = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.density = .72;
    this.scene = 'galaxy';
    this.lastTime = 0;
    this.elapsed = 0;
    this.paused = false;
    this.frame = 0;
    this.contextLost = false;
    if (this.gl) this.setupWebGL();
    else this.setupFallback();
    this.resize = this.resize.bind(this);
    addEventListener('resize', this.resize);
    this.resize();
    this.setScene('galaxy');
    this.bindPointer();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); this.contextLost = true;
      this.onChange({ message: '图形渲染暂时中断，正在等待浏览器恢复。' });
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.setupWebGL(); this.resize(); this.setScene(this.scene); this.contextLost = false;
    });
    document.addEventListener('visibilitychange', () => {
      this.paused = document.hidden;
      this.lastTime = performance.now();
    });
    this.animate = this.animate.bind(this);
    this.frame = requestAnimationFrame(this.animate);
  }

  setupWebGL() {
    const gl = this.gl;
    const compile = (type, source) => {
      const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('无法初始化星空渲染器');
    gl.useProgram(program); this.program = program;
    this.locations = {};
    ['uYaw','uPitch','uRoll','uDistance','uAspect','uPixel','uTime','uBackdrop'].forEach(name => {
      this.locations[name] = gl.getUniformLocation(program, name);
    });
    this.attributes = ['aPosition','aColor','aSize','aSeed','aKind'].map(name => gl.getAttribLocation(program, name));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.disable(gl.DEPTH_TEST);
    this.background = this.createBuffer(this.generate('backdrop', 6800));
  }

  setupFallback() {
    // A canvas cannot change context type after a failed WebGL setup on every browser.
    const replacement = document.createElement('canvas');
    replacement.id = this.canvas.id; replacement.setAttribute('aria-label', this.canvas.getAttribute('aria-label'));
    this.canvas.replaceWith(replacement); this.canvas = replacement;
    this.ctx = replacement.getContext('2d');
    this.fallbackBackground = this.generate('backdrop', 6000);
    this.gasSprites = new Map();
    this.onChange({ message: '当前浏览器使用兼容星空模式，可用鼠标缩放。手势需要浏览器支持图形加速。' });
  }

  generate(scene, count, dust = false) {
    const random = seededRandom(scene === 'galaxy' ? (dust ? 90 : 34) : scene === 'nebula' ? (dust ? 150 : 73) : 17);
    const normal = () => Math.sqrt(-2 * Math.log(Math.max(random(), .00001))) * Math.cos(TAU * random());
    const array = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) {
      let x, y, z, r = 0, color, size;
      const seed = random();
      if (scene === 'galaxy') {
        const core = random() < (dust ? .14 : .20);
        r = core ? Math.abs(normal()) * .8 : Math.pow(random(), .65) * 8.3 + .12;
        const arm = Math.floor(random() * 4) * Math.PI / 2;
        const theta = arm + r * .78 + normal() * (core ? 1.6 : .16 + r * .013);
        x = Math.cos(theta) * r; z = Math.sin(theta) * r;
        y = normal() * (core ? .35 : .06 + r * .014);
        const t = clamp(r / 3.8, 0, 1);
        color = [1 - .59 * t, .79 - .26 * t, .49 + .50 * t];
        if (random() < .08 && r > 2) color = [.82, .35, .59];
        if (dust) color = r < 1.9 ? [.49, .32, .17] : random() < .30 ? [.21, .06, .18] : [.06, .13, .29];
        size = dust ? 55 + random() * 70 : .7 + Math.pow(random(), 3) * 2.4;
      } else if (scene === 'nebula') {
        const theta = random() * TAU;
        r = Math.pow(random(), .65) * 8;
        x = Math.cos(theta) * r * 1.35;
        y = Math.sin(theta) * r * .6 + Math.sin(x * .7) * 1.9;
        z = normal() * 2.2;
        const ridge = Math.sin(x * .35 + y * .6);
        color = ridge > 0 ? [.12, .48, .48] : [.45, .11, .32];
        if (!dust) color = random() < .65 ? [.64, .78, 1] : [1, .7, .54];
        size = dust ? 90 + random() * 120 : .9 + Math.pow(random(), 3) * 3;
      } else {
        x = (random() - .5) * (scene === 'backdrop' ? 200 : 65);
        y = (random() - .5) * (scene === 'backdrop' ? 130 : 45);
        z = -random() * (scene === 'backdrop' ? 140 : 90) - (scene === 'backdrop' ? 12 : -9);
        const palette = [[.55,.7,1],[.86,.9,1],[1,.77,.49],[.52,.83,.84]];
        color = palette[Math.floor(random() * palette.length)];
        size = (scene === 'backdrop' ? 2.2 : 1.5) + Math.pow(random(), 5) * 8;
      }
      if (!dust && seed > .998) { size *= 2; color = [1,.94,.8]; }
      array.set([x, y, z, ...color, size, seed, dust ? 1 : 0], i * 9);
    }
    return array;
  }

  createBuffer(data) {
    const gl = this.gl, buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return { buffer, count: data.length / 9, data };
  }

  setScene(scene) {
    if (!['galaxy','deep','nebula'].includes(scene)) return;
    this.scene = scene;
    const count = scene === 'galaxy' ? 78000 : scene === 'deep' ? 23000 : 20000;
    const stars = this.generate(scene, count);
    const gas = scene === 'deep' ? null : this.generate(scene, scene === 'galaxy' ? 3600 : 2800, true);
    if (this.gl) {
      if (this.stars) this.gl.deleteBuffer(this.stars.buffer);
      if (this.gas) this.gl.deleteBuffer(this.gas.buffer);
      this.stars = this.createBuffer(stars); this.gas = gas ? this.createBuffer(gas) : null;
    } else { this.fallbackStars = stars; this.fallbackGas = gas; }
    this.reset();
  }

  setZoom(logZoom) {
    this.targetZoom = clamp(logZoom, -1.6, 2.5);
    this.onChange({ zoom: this.targetZoom });
  }

  reset() {
    this.setZoom(0);
    this.targetYaw = -.23;
    this.targetPitch = this.scene === 'galaxy' ? 1.03 : .05;
    this.onChange({ reset: true });
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.pixelRatio = Math.min(devicePixelRatio || 1, 1.7);
    this.canvas.width = Math.round(w * this.pixelRatio); this.canvas.height = Math.round(h * this.pixelRatio);
    this.width = w; this.height = h;
    if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  bindPointer() {
    const canvas = this.canvas, pointers = new Map();
    let last = null;
    const metrics = () => {
      const pts = [...pointers.values()];
      return pts.length > 1 ? { type: 'pinch', d: Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y) } :
        pts.length ? { type: 'drag', x: pts[0].x, y: pts[0].y } : null;
    };
    canvas.addEventListener('pointerdown', e => {
      canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x:e.clientX, y:e.clientY }); last = metrics();
    });
    canvas.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, {x:e.clientX,y:e.clientY}); const next = metrics();
      if (last && next.type === last.type) {
        if (next.type === 'pinch' && last.d > 10) this.setZoom(this.targetZoom + Math.log(Math.max(next.d, 10) / last.d));
        if (next.type === 'drag') {
          this.targetYaw += (next.x - last.x) * .005;
          this.targetPitch = clamp(this.targetPitch + (next.y-last.y) * .004, -1.5, 1.5);
        }
      }
      last = next;
    });
    const end = e => { pointers.delete(e.pointerId); last = metrics(); };
    ['pointerup','pointercancel','lostpointercapture'].forEach(type => canvas.addEventListener(type, end));
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1);
      this.setZoom(this.targetZoom - clamp(pixels, -180, 180) * .0018);
    }, { passive: false });
    canvas.addEventListener('dblclick', () => this.reset());
  }

  drawBuffer(buffer, fraction = 1) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer.buffer);
    const counts = [3,3,1,1,1], offsets = [0,3,6,7,8];
    this.attributes.forEach((location, i) => {
      gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location, counts[i], gl.FLOAT, false, 36, offsets[i] * 4);
    });
    gl.drawArrays(gl.POINTS, 0, Math.floor(buffer.count * fraction));
  }

  drawWebGL() {
    const gl = this.gl, l = this.locations;
    gl.clearColor(.008, .014, .030, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(this.program);
    gl.uniform1f(l.uAspect, this.width / this.height);
    gl.uniform1f(l.uPixel, this.pixelRatio * Math.max(.72, this.height / 850));
    gl.uniform1f(l.uTime, this.elapsed);
    gl.uniform1f(l.uRoll, -.24);
    gl.uniform1f(l.uYaw, this.yaw);
    gl.uniform1f(l.uPitch, this.pitch);
    gl.uniform1f(l.uDistance, 20 * Math.exp(-this.zoom));
    gl.uniform1f(l.uBackdrop, 1); this.drawBuffer(this.background, this.density);
    gl.uniform1f(l.uBackdrop, 0);
    if (this.gas) this.drawBuffer(this.gas, .45 + this.density * .55);
    this.drawBuffer(this.stars, this.density);
  }

  drawFallback() {
    const ctx = this.ctx, w = this.canvas.width, h = this.canvas.height;
    ctx.fillStyle = '#030610'; ctx.fillRect(0, 0, w, h);
    const data = this.fallbackStars; if (!data) return;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const distance = 20 * Math.exp(-this.zoom);
    ctx.globalCompositeOperation = 'lighter';
    const cr = Math.cos(.24), sr = Math.sin(.24);
    const project = (array, i, backdrop = false) => {
      const yaw = backdrop ? this.yaw * .15 : this.yaw, pitch = backdrop ? this.pitch * .15 : this.pitch;
      const c1 = backdrop ? Math.cos(yaw) : cy, s1 = backdrop ? Math.sin(yaw) : sy;
      const c2 = backdrop ? Math.cos(pitch) : cp, s2 = backdrop ? Math.sin(pitch) : sp;
      let x = array[i]*c1 + array[i+2]*s1, z = -array[i]*s1+array[i+2]*c1;
      const y = array[i+1]*c2-z*s2; z = array[i+1]*s2+z*c2;
      const depth = distance-z; if(depth<=.2)return null;
      return {x:w*.5125+(x*cr-y*sr)*h*.925/depth,y:h*.48-(x*sr+y*cr)*h*.925/depth,depth};
    };
    const background = this.fallbackBackground;
    for(let i=0;i<background.length*this.density;i+=9*2){
      const p=project(background,i,true);if(!p)continue;
      const size=clamp(background[i+6]*this.pixelRatio*13/p.depth,.55,4);
      ctx.fillStyle=`rgba(${background[i+3]*210},${background[i+4]*210},${background[i+5]*210},.65)`;
      ctx.fillRect(p.x,p.y,size,size);
    }
    if(this.fallbackGas){
      const gas=this.fallbackGas;
      for(let i=0;i<gas.length;i+=9*4){
        const p=project(gas,i);if(!p)continue;
        const rgb=[gas[i+3],gas[i+4],gas[i+5]].map(v=>Math.round(v*255));
        const key=rgb.join(',');let sprite=this.gasSprites.get(key);
        if(!sprite){
          sprite=document.createElement('canvas');sprite.width=sprite.height=96;
          const sctx=sprite.getContext('2d'),g=sctx.createRadialGradient(48,48,0,48,48,48);
          g.addColorStop(0,`rgba(${key},.16)`);g.addColorStop(.3,`rgba(${key},.06)`);g.addColorStop(1,`rgba(${key},0)`);
          sctx.fillStyle=g;sctx.fillRect(0,0,96,96);this.gasSprites.set(key,sprite);
        }
        const size=clamp(gas[i+6]*this.pixelRatio*22/p.depth,8,600);
        ctx.drawImage(sprite,p.x-size/2,p.y-size/2,size,size);
      }
    }
    for (let i=0; i < data.length * this.density; i += 9 * 6) {
      const p=project(data,i);if(!p)continue;
      const px=p.x,py=p.y;
      const size = clamp(data[i+6] * this.pixelRatio * 8/p.depth, .5, 9);
      ctx.fillStyle = `rgba(${data[i+3]*255},${data[i+4]*255},${data[i+5]*255},.8)`;
      ctx.beginPath(); ctx.arc(px, py, size, 0, TAU); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  animate(now) {
    this.frame = requestAnimationFrame(this.animate);
    const dt = Math.min((now - (this.lastTime || now)) / 1000, .05); this.lastTime = now;
    if (this.paused || this.contextLost) return;
    this.elapsed += dt;
    if (this.autoRotate) this.targetYaw += dt * .014;
    const blend = 1 - Math.exp(-dt * 7);
    this.zoom += (this.targetZoom - this.zoom) * blend;
    this.yaw += (this.targetYaw - this.yaw) * blend;
    this.pitch += (this.targetPitch - this.pitch) * blend;
    if (this.gl) this.drawWebGL(); else this.drawFallback();
  }
}
