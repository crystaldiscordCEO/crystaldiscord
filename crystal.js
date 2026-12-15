(() => {
  const canvas = document.getElementById('crystal');
  if (!canvas) return;
  const host = canvas.parentElement;
  const fail = () => host.classList.add('nogl');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return fail();

  const SHARDS = [
    { at: [0, 0, 0], lean: [0.03, 0.02], r: 0.46, h: 3.25, tip: 0.95, turn: 0.2 },
    { at: [-0.52, 0, 0.16], lean: [-0.24, 0.1], r: 0.31, h: 2.3, tip: 0.7, turn: 0.9 },
    { at: [0.54, 0, 0.1], lean: [0.23, 0.06], r: 0.33, h: 2.55, tip: 0.72, turn: 0.5 },
    { at: [0.2, 0, 0.52], lean: [0.1, 0.34], r: 0.25, h: 1.6, tip: 0.55, turn: 1.4 },
    { at: [-0.3, 0, 0.6], lean: [-0.3, 0.42], r: 0.21, h: 1.3, tip: 0.48, turn: 0.1 },
    { at: [0.86, 0, 0.3], lean: [0.6, 0.22], r: 0.23, h: 1.65, tip: 0.5, turn: 0.7 },
    { at: [-0.88, 0, 0.1], lean: [-0.58, 0.05], r: 0.24, h: 1.6, tip: 0.5, turn: 1.1 },
    { at: [0.1, 0, -0.56], lean: [0.16, -0.36], r: 0.3, h: 2.0, tip: 0.6, turn: 0.4 },
    { at: [-0.55, 0, -0.45], lean: [-0.4, -0.38], r: 0.24, h: 1.7, tip: 0.5, turn: 1.3 },
    { at: [0.7, 0, -0.4], lean: [0.48, -0.4], r: 0.23, h: 1.5, tip: 0.46, turn: 0.8 },
  ];
  const N = SHARDS.length;

  const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec3 uEye, uRight, uUp, uFwd;
uniform mat3 uRot[${N}];
uniform vec3 uPos[${N}];
uniform vec4 uDim[${N}];
uniform float uSpin;

vec3 side(int k, float seed) {
  float a = float(k) * 1.0471976 + 0.13 * sin(float(k) * 2.4 + seed * 7.0);
  return vec3(cos(a), 0.0, sin(a));
}

void clip(vec3 o, vec3 d, vec3 n, float w, inout float t0, inout float t1, inout vec3 n0, inout vec3 n1) {
  float den = dot(d, n);
  float t = (w - dot(o, n)) / (abs(den) < 1e-5 ? 1e-5 : den);
  if (den < 0.0) { if (t > t0) { t0 = t; n0 = n; } }
  else if (t < t1) { t1 = t; n1 = n; }
}

bool hit(vec3 o, vec3 d, vec4 s, out float t0, out float t1, out vec3 n0, out vec3 n1) {
  t0 = -1e4; t1 = 1e4; n0 = vec3(0.0); n1 = vec3(0.0);
  for (int k = 0; k < 6; k++) {
    vec3 c = side(k, s.w);
    float wob = s.x * (1.0 + 0.13 * sin(float(k) * 3.7 + s.w * 11.0));
    clip(o, d, c, wob, t0, t1, n0, n1);
    vec3 q = normalize(vec3(c.x * s.z, s.x * (1.0 + 0.22 * sin(float(k) * 2.1 + s.w * 5.0)), c.z * s.z));
    clip(o, d, q, q.y * s.y, t0, t1, n0, n1);
  }
  clip(o, d, vec3(0.0, -1.0, 0.0), 0.25, t0, t1, n0, n1);
  return t0 < t1;
}

float box(vec3 d, vec3 c, float w, float soft) {
  return smoothstep(w - soft, w, dot(d, normalize(c)));
}

vec3 env(vec3 d) {
  vec3 c = mix(vec3(0.035, 0.008, 0.085), vec3(0.16, 0.06, 0.34), smoothstep(-0.5, 1.0, d.y));
  c += vec3(2.6, 2.3, 3.0) * box(d, vec3(-0.55, 0.85, 0.65), 0.95, 0.09);
  c += vec3(1.5, 0.75, 2.3) * box(d, vec3(1.0, 0.25, 0.5), 0.93, 0.12);
  c += vec3(1.9, 1.35, 0.75) * box(d, vec3(0.75, 0.7, -0.75), 0.965, 0.05);
  c += vec3(1.15, 0.3, 1.5) * box(d, vec3(-0.9, -0.1, -0.5), 0.9, 0.2);
  c += vec3(0.8, 0.6, 1.5) * smoothstep(0.06, 0.0, abs(d.x + 0.28)) * smoothstep(-0.1, 0.7, d.y);
  return c;
}

float hash(vec3 p) { return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.55); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}

float fres(float c) { return 0.045 + 0.955 * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }

vec3 world(vec3 d) {
  float s = sin(uSpin), c = cos(uSpin);
  return vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.y, uRes.x * 1.15);
  vec3 ro = uEye;
  vec3 rd = normalize(uFwd * 4.55 + uRight * uv.x + uUp * uv.y);

  float best = 1e4, far = 0.0;
  vec3 n = vec3(0.0), nOut = vec3(0.0), lo = vec3(0.0), ld = vec3(0.0);
  vec4 dim = vec4(0.0);
  mat3 m = mat3(1.0);
  for (int i = 0; i < ${N}; i++) {
    if (uDim[i].y < 0.02) continue;
    vec3 o = (ro - uPos[i]) * uRot[i];
    vec3 d = rd * uRot[i];
    vec3 mid = vec3(0.0, uDim[i].y * 0.5, 0.0) - o;
    float b = dot(mid, d), rad = uDim[i].y * 0.5 + uDim[i].x + 0.2;
    if (dot(mid, mid) - b * b > rad * rad) continue;
    float t0, t1; vec3 n0, n1;
    if (hit(o, d, uDim[i], t0, t1, n0, n1) && t0 > 0.0 && t0 < best) {
      best = t0; far = t1; n = n0; nOut = n1; lo = o; ld = d; dim = uDim[i]; m = uRot[i];
    }
  }
  if (best > 9e3) { gl_FragColor = vec4(0.0); return; }

  vec3 p = lo + ld * best;
  float grain = noise(vec3(p.x * 3.0, p.y * 26.0, p.z * 3.0)) - 0.5;
  float wave = noise(p * vec3(2.5, 1.6, 2.5) + dim.w * 3.0) - 0.5;
  vec3 ns = normalize(n + vec3(wave * 0.12, grain * 0.07 + wave * 0.1, wave * 0.1));
  float F = fres(-dot(ld, ns));
  vec3 col = env(world(m * reflect(ld, ns))) * (F * 1.3 + 0.085);
  vec3 thr = vec3(1.0 - F);
  vec3 d = refract(ld, n, 0.647);
  vec3 q = p;
  vec3 absorb = vec3(0.62, 1.75, 0.2);
  for (int b = 0; b < 5; b++) {
    float t0, t1; vec3 n0, n1;
    hit(q + d * 1e-3, d, dim, t0, t1, n0, n1);
    t1 = clamp(t1, 0.0, 4.0);
    vec3 half_ = q + d * t1 * 0.5;
    float veil = noise(half_ * vec3(5.0, 2.2, 5.0) + dim.w * 9.0);
    float root = 1.0 - smoothstep(0.0, 1.5, half_.y);
    col += thr * t1 * (vec3(0.34, 0.07, 0.62) * (0.12 + 0.5 * veil * veil) + vec3(0.95, 0.12, 0.85) * root * 0.34);
    thr *= exp(-absorb * t1);
    q += d * t1;
    vec3 outd = refract(d, -n1, 1.545);
    float Fi = dot(outd, outd) < 0.01 ? 1.0 : fres(dot(outd, n1));
    if (Fi < 1.0) col += thr * (1.0 - Fi) * env(world(m * outd));
    thr *= max(Fi, 0.16);
    d = reflect(d, -n1);
  }

  float e0 = 1e3, e1 = 1e3;
  for (int k = 0; k < 6; k++) {
    vec3 c = side(k, dim.w);
    float w0 = dim.x * (1.0 + 0.13 * sin(float(k) * 3.7 + dim.w * 11.0)) - dot(p, c);
    vec3 t = normalize(vec3(c.x * dim.z, dim.x * (1.0 + 0.22 * sin(float(k) * 2.1 + dim.w * 5.0)), c.z * dim.z));
    float w1 = t.y * dim.y - dot(p, t);
    if (dot(c, n) < 0.999) e0 = min(e0, w0);
    if (dot(t, n) < 0.999) e0 = min(e0, w1);
  }
  float edge = 1.0 - smoothstep(0.0, 0.0095, e0);
  col += vec3(0.95, 0.72, 1.25) * edge * (0.2 + 0.5 * smoothstep(0.2, 1.0, p.y / max(dim.y, 0.1)));

  col *= 1.12;
  float glint = smoothstep(0.965, 1.0, dot(world(m * reflect(ld, ns)), normalize(vec3(-0.5, 0.8, 0.7))));
  col += vec3(1.3, 1.15, 1.4) * glint * 0.6;
  col = col / (1.0 + 0.32 * col);
  col = pow(max(col, 0.0), vec3(0.82));
  float fade = smoothstep(-0.12, 0.55, (m * p).y + 0.1);
  gl_FragColor = vec4(min(col, 1.0) * fade, fade);
}`;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  try {
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) {
    console.warn('crystal', e.message);
    return fail();
  }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ['uRes', 'uEye', 'uRight', 'uUp', 'uFwd', 'uRot', 'uPos', 'uDim', 'uSpin'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });

  const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const rot = new Float32Array(N * 9), pos = new Float32Array(N * 3), dim = new Float32Array(N * 4);
  SHARDS.forEach((s, i) => {
    const y = norm([s.lean[0], 1, s.lean[1]]);
    const x0 = norm(cross(y, [Math.sin(s.turn), 0, Math.cos(s.turn)]));
    const z0 = cross(x0, y);
    rot.set([...x0, ...y, ...z0], i * 9);
    pos.set(s.at, i * 3);
  });
  gl.uniformMatrix3fv(U.uRot, false, rot);
  gl.uniform3fv(U.uPos, pos);

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let scale = Math.min(Math.max(devicePixelRatio || 1, 1.5), 2);
  let aim = [0, 0], cur = [0, 0], visible = true, raf = 0, last = 0, slow = 0, clock = 0;

  const resize = () => {
    const w = Math.max(1, Math.round(canvas.clientWidth * scale)), h = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
  };
  const draw = (time) => {
    resize();
    SHARDS.forEach((s, i) => {
      const t = Math.min(1, Math.max(0, (time - i * 0.09) / 1.5));
      const g = 1 - Math.pow(1 - t, 4);
      dim.set([s.r * (0.35 + 0.65 * g), s.h * g, s.tip, i * 0.37 + 0.2], i * 4);
    });
    const ang = 0.35 + time * 0.11 + cur[0] * 0.5, tilt = 0.13 + cur[1] * 0.12, R = 9.4;
    const eye = [Math.sin(ang) * Math.cos(tilt) * R, 1.45 + Math.sin(tilt) * R, Math.cos(ang) * Math.cos(tilt) * R];
    const fwd = norm([-eye[0], 1.45 - eye[1], -eye[2]]);
    const right = norm(cross(fwd, [0, 1, 0]));
    gl.uniform4fv(U.uDim, dim);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform3fv(U.uEye, eye);
    gl.uniform3fv(U.uFwd, fwd);
    gl.uniform3fv(U.uRight, right);
    gl.uniform3fv(U.uUp, cross(right, fwd));
    gl.uniform1f(U.uSpin, ang);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const frame = (now) => {
    raf = 0;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    clock += dt;
    if (dt > 0.03) slow += 1; else slow = Math.max(0, slow - 1);
    if (slow > 12 && scale > 0.6) { scale *= 0.8; slow = 0; }
    cur = cur.map((v, i) => v + (aim[i] - v) * Math.min(1, dt * 3));
    draw(clock);
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  };
  const wake = () => { if (!raf && visible && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };

  window.__crystal = draw;
  if (calm) {
    draw(9);
    addEventListener('resize', () => draw(9));
    return;
  }
  addEventListener('pointermove', (e) => { aim = [e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1]; }, { passive: true });
  document.addEventListener('visibilitychange', wake);
  canvas.addEventListener('webglcontextlost', () => { visible = false; fail(); });
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; wake(); }).observe(canvas);
  wake();
})();
