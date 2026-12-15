(() => {
  const canvas = document.getElementById('crystal');
  if (!canvas) return;
  const host = canvas.parentElement;
  const fail = () => host.classList.add('nogl');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: 'high-performance' });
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
  const PLANES = 13;
  const FOCAL = 4.55;
  const INTRO = 2.5;

  const VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
uniform mat4 uClip;
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vPos = aPos;
  vNormal = aNormal;
  gl_Position = uClip * vec4(aPos, 1.0);
}`;

  const FRAG = `
precision highp float;
varying vec3 vPos;
varying vec3 vNormal;
uniform vec3 uEye;
uniform mat3 uEnv;
uniform vec4 uPlane[${PLANES}];
uniform vec3 uShape;
uniform vec4 uLift;

float box(vec3 d, vec3 c, float a, float b) { return smoothstep(a, b, dot(d, c)); }

vec3 env(vec3 d) {
  vec3 c = mix(vec3(0.035, 0.008, 0.085), vec3(0.16, 0.06, 0.34), smoothstep(-0.5, 1.0, d.y));
  c += vec3(2.6, 2.3, 3.0) * box(d, vec3(-0.4573, 0.7067, 0.5404), 0.86, 0.95);
  c += vec3(1.5, 0.75, 2.3) * box(d, vec3(0.8729, 0.2182, 0.4364), 0.81, 0.93);
  c += vec3(1.9, 1.35, 0.75) * box(d, vec3(0.5898, 0.5505, -0.5898), 0.915, 0.965);
  c += vec3(1.15, 0.3, 1.5) * box(d, vec3(-0.8701, -0.0967, -0.4834), 0.7, 0.9);
  c += vec3(0.8, 0.6, 1.5) * (1.0 - smoothstep(0.0, 0.06, abs(d.x + 0.28))) * smoothstep(-0.1, 0.7, d.y);
  return c;
}

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}

float fres(float c) {
  float x = 1.0 - clamp(c, 0.0, 1.0);
  float y = x * x;
  return 0.045 + 0.955 * y * y * x;
}

void main() {
  vec3 p = vPos;
  vec3 n = normalize(vNormal);
  vec3 ld = normalize(p - uEye);
  float grain = noise(vec3(p.x * 3.0, p.y * 26.0, p.z * 3.0) + uShape.z * 20.0) - 0.5;
  float wave = sin(p.y * 3.1 + p.x * 4.0 + uShape.z * 30.0) * 0.3;
  vec3 ns = normalize(n + vec3(wave * 0.12, grain * 0.07 + wave * 0.1, wave * 0.1));
  float F = fres(-dot(ld, ns));
  vec3 mirror = uEnv * reflect(ld, ns);
  vec3 col = env(mirror) * (F * 1.3 + 0.085);
  vec3 thr = vec3(1.0 - F);
  vec3 d = refract(ld, n, 0.647);
  vec3 q = p;
  float veil = noise((p + d * uShape.x) * vec3(5.0, 2.2, 5.0) + uShape.z * 9.0);
  veil = 0.12 + 0.5 * veil * veil;

  for (int b = 0; b < 4; b++) {
    float t = 4.0;
    vec3 n1 = vec3(0.0, 1.0, 0.0);
    for (int k = 0; k < ${PLANES}; k++) {
      vec4 pl = uPlane[k];
      float den = dot(d, pl.xyz);
      if (den > 1e-4) {
        float tk = max((pl.w - dot(q, pl.xyz)) / den, 0.0);
        if (tk < t) { t = tk; n1 = pl.xyz; }
      }
    }
    float root = 1.0 - smoothstep(0.0, 1.5, q.y + d.y * t * 0.5);
    col += thr * t * (vec3(0.34, 0.07, 0.62) * veil + vec3(0.323, 0.041, 0.289) * root);
    thr *= exp(vec3(-0.62, -1.75, -0.2) * t);
    q += d * t;
    vec3 o = refract(d, -n1, 1.545);
    float Fi = dot(o, o) < 0.01 ? 1.0 : fres(dot(o, n1));
    if (Fi < 1.0) col += thr * (1.0 - Fi) * env(uEnv * o);
    thr *= max(Fi, 0.16);
    d = reflect(d, -n1);
  }

  float e = 1e3;
  for (int k = 0; k < ${PLANES - 1}; k++) {
    vec4 pl = uPlane[k];
    if (dot(pl.xyz, n) < 0.999) e = min(e, pl.w - dot(p, pl.xyz));
  }
  float edge = 1.0 - smoothstep(0.0, 0.0095, e);
  col += vec3(0.95, 0.72, 1.25) * edge * (0.2 + 0.5 * smoothstep(0.2, 1.0, p.y / max(uShape.y, 0.1)));
  col *= 1.12;
  col += vec3(1.3, 1.15, 1.4) * 0.6 * smoothstep(0.965, 1.0, dot(mirror, vec3(-0.4256, 0.6810, 0.5959)));
  col = col / (1.0 + 0.32 * col);
  col = pow(max(col, 0.0), vec3(0.82));
  float fade = smoothstep(-0.12, 0.55, dot(uLift.xyz, p) + 0.1);
  gl_FragColor = vec4(min(col, 1.0) * fade, fade);
}`;

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };

  const planesOf = (s, r, h) => {
    const out = [];
    for (let k = 0; k < 6; k++) {
      const a = k * 1.0471976 + 0.13 * Math.sin(k * 2.4 + s.seed * 7);
      const c = [Math.cos(a), 0, Math.sin(a)];
      out.push([...c, r * (1 + 0.13 * Math.sin(k * 3.7 + s.seed * 11))]);
      const q = norm([c[0] * s.tip, r * (1 + 0.22 * Math.sin(k * 2.1 + s.seed * 5)), c[2] * s.tip]);
      out.push([...q, q[1] * h]);
    }
    out.push([0, -1, 0, 0.25]);
    return out;
  };
  const meshOf = (planes) => {
    const data = [];
    planes.forEach((pl, i) => {
      const n = pl.slice(0, 3);
      const u = norm(cross(n, Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(n, u);
      let poly = [[-9, -9], [9, -9], [9, 9], [-9, 9]].map(([a, b]) => n.map((x, j) => x * pl[3] + u[j] * a + v[j] * b));
      planes.forEach((o, j) => {
        if (i === j) return;
        const next = [];
        poly.forEach((p, x) => {
          const q = poly[(x + 1) % poly.length];
          const dp = dot(p, o) - o[3], dq = dot(q, o) - o[3];
          if (dp <= 0) next.push(p);
          if (dp * dq < 0) next.push(p.map((c, y) => c + (q[y] - c) * dp / (dp - dq)));
        });
        poly = next;
      });
      for (let x = 1; x + 1 < poly.length; x++) [poly[0], poly[x], poly[x + 1]].forEach((p) => data.push(...p, ...n));
    });
    return new Float32Array(data);
  };

  SHARDS.forEach((s, i) => {
    s.seed = i * 0.37 + 0.2;
    s.y = norm([s.lean[0], 1, s.lean[1]]);
    s.x = norm(cross(s.y, [Math.sin(s.turn), 0, Math.cos(s.turn)]));
    s.z = cross(s.x, s.y);
    s.mid = s.at.map((v, j) => v + s.y[j] * s.h * 0.5);
    s.buffer = gl.createBuffer();
    s.grown = -1;
  });

  const prog = gl.createProgram();
  [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(([type, src]) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(prog, sh);
  });
  gl.bindAttribLocation(prog, 0, 'aPos');
  gl.bindAttribLocation(prog, 1, 'aNormal');
  gl.linkProgram(prog);
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const U = {};

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dpr = devicePixelRatio || 1;
  let scale = Math.min(Math.max(dpr, 1.25), 1.75);
  let side = canvas.clientWidth, aim = [0, 0], cur = [0, 0];
  let visible = true, ready = false, raf = 0, last = 0, clock = 0, sum = 0, count = 0;

  const fit = () => {
    const w = Math.max(1, Math.round(side * scale));
    if (canvas.width !== w) { canvas.width = w; canvas.height = w; }
  };
  const grow = (s, i, time) => {
    const t = Math.min(1, Math.max(0, (time - i * 0.09) / 1.5));
    const g = 1 - Math.pow(1 - t, 4);
    if (g === s.grown) return;
    s.grown = g;
    if (g < 0.01) { s.count = 0; return; }
    const r = s.r * (0.35 + 0.65 * g), h = s.h * g;
    const planes = planesOf(s, r, h);
    const mesh = meshOf(planes);
    s.planes = new Float32Array(planes.flat());
    s.shape = [r, h, s.seed];
    s.count = mesh.length / 6;
    gl.bindBuffer(gl.ARRAY_BUFFER, s.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  };
  const draw = (time) => {
    const ang = 0.35 + time * 0.11 + cur[0] * 0.5, tilt = 0.13 + cur[1] * 0.12, R = 9.4;
    const eye = [Math.sin(ang) * Math.cos(tilt) * R, 1.45 + Math.sin(tilt) * R, Math.cos(ang) * Math.cos(tilt) * R];
    const fwd = norm([-eye[0], 1.45 - eye[1], -eye[2]]);
    const right = norm(cross(fwd, [0, 1, 0]));
    const up = cross(right, fwd);
    const sn = Math.sin(ang), cs = Math.cos(ang);
    const spin = (v) => [cs * v[0] - sn * v[2], v[1], sn * v[0] + cs * v[2]];
    const near = 4, far = 16, za = (far + near) / (far - near), zb = -2 * far * near / (far - near);
    const project = (v, w) => {
      const z = dot(v, fwd);
      return [FOCAL * dot(v, right), FOCAL * dot(v, up), za * z + zb * w, z];
    };

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    SHARDS.forEach((s, i) => {
      grow(s, i, time);
      s.depth = Math.hypot(s.mid[0] - eye[0], s.mid[1] - eye[1], s.mid[2] - eye[2]);
    });
    [...SHARDS].sort((a, b) => a.depth - b.depth).forEach((s) => {
      if (!s.count) return;
      const o = eye.map((v, j) => v - s.at[j]);
      const rel = o.map((v) => -v);
      gl.uniformMatrix4fv(U.uClip, false, [...project(s.x, 0), ...project(s.y, 0), ...project(s.z, 0), ...project(rel, 1)]);
      gl.uniformMatrix3fv(U.uEnv, false, [...spin(s.x), ...spin(s.y), ...spin(s.z)]);
      gl.uniform3f(U.uEye, dot(o, s.x), dot(o, s.y), dot(o, s.z));
      gl.uniform4f(U.uLift, s.x[1], s.y[1], s.z[1], 0);
      gl.uniform4fv(U.uPlane, s.planes);
      gl.uniform3fv(U.uShape, s.shape);
      gl.bindBuffer(gl.ARRAY_BUFFER, s.buffer);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.drawArrays(gl.TRIANGLES, 0, s.count);
    });
  };
  const tune = (ms) => {
    if (ms > 200 || clock < INTRO) return;
    sum += ms;
    count += 1;
    if (count < 45) return;
    if (sum / count > 18 && scale > 0.8) { scale = Math.max(0.8, scale * 0.82); fit(); }
    sum = 0;
    count = 0;
  };
  const frame = (now) => {
    raf = 0;
    const ms = last ? now - last : 0;
    const dt = Math.min(0.05, ms / 1000);
    last = now;
    clock += dt;
    if (ms) tune(ms);
    cur = cur.map((v, i) => v + (aim[i] - v) * (1 - Math.exp(-dt * 4)));
    draw(clock);
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  };
  const wake = () => {
    if (!ready || calm || raf || !visible || document.hidden) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('crystal', gl.getProgramInfoLog(prog));
      return fail();
    }
    gl.useProgram(prog);
    ['uClip', 'uEye', 'uEnv', 'uPlane', 'uShape', 'uLift'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    ready = true;
    fit();
    if (calm) draw(9); else wake();
  };
  const poll = () => {
    if (parallel && !gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR)) return requestAnimationFrame(poll);
    start();
  };

  new ResizeObserver((es) => {
    side = es[0].contentRect.width;
    if (!ready) return;
    fit();
    if (calm) draw(9);
  }).observe(canvas);
  canvas.addEventListener('webglcontextlost', () => { visible = false; fail(); });
  if (!calm) {
    addEventListener('pointermove', (e) => { aim = [e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1]; }, { passive: true });
    document.addEventListener('visibilitychange', wake);
    new IntersectionObserver((es) => { visible = es[es.length - 1].isIntersecting; wake(); }).observe(canvas);
  }
  poll();
})();
