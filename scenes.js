window.Crystal = { audio: { paused: true } };
"use strict";

Crystal.scenes = (() => {
  const VERTEX = `#version 300 es
in vec2 spot;
void main() { gl_Position = vec4(spot, 0., 1.); }`;

  const COMMON = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time, bass, high;
uniform vec3 ink, glow, haze, spark;
out vec4 paint;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float sum = 0., part = .5;
  for (int i = 0; i < 4; i++) { sum += part * noise(p); p = p * 2.03 + 17.; part *= .5; }
  return sum;
}
mat2 turn(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }
float stars(vec2 p, float s) {
  vec2 g = p * s, i = floor(g), f = fract(g) - .5;
  float r = hash(i);
  float d = length(f - (vec2(hash(i + 1.7), hash(i + 9.2)) - .5) * .7);
  return smoothstep(.05 * r + .01, 0., d) * step(.7, r) * (.55 + .45 * sin(time * (.8 + r * 2.) + r * 60.));
}
`;

  const FINISH = `
void main() {
  vec2 p = (gl_FragCoord.xy * 2. - size) / min(size.x, size.y);
  vec3 c = scene(p);
  c += (hash(gl_FragCoord.xy + fract(time) * 61.) - .5) / 128.;
  paint = vec4(clamp(c, 0., 1.), 1.);
}`;

  const SCENES = {
    chrome: `
float field(vec2 p) {
  float t = time * .2;
  vec2 q = p * .95;
  for (int i = 1; i < 6; i++) {
    float n = float(i);
    q.x += .62 / n * sin(n * 1.35 * q.y + t + n * 1.7);
    q.y += .58 / n * cos(n * 1.45 * q.x - t * .8 + n * 2.3);
  }
  return sin(q.x * 1.5 + q.y * 1.2);
}
vec3 scene(vec2 p) {
  float e = .01, h = field(p);
  vec2 d = vec2(field(p + vec2(e, 0.)) - h, field(p + vec2(0., e)) - h) / e;
  vec3 n = normalize(vec3(-d * .45, 1.));
  vec3 r = reflect(vec3(0., 0., -1.), n);
  float dome = smoothstep(-.5, 1., r.y + .3 * r.x);
  float lamp = smoothstep(.42, .6, r.y) * smoothstep(1., .72, r.y);
  float side = smoothstep(.55, .75, -r.x) * smoothstep(1., .85, -r.x);
  float glint = pow(max(0., dot(r, normalize(vec3(.35, .75, .55)))), 60.);
  float v = .02 + .1 * dome * dome + .52 * lamp + .28 * side + glint * (.55 + bass * .45);
  return mix(ink, spark, clamp(v, 0., 1.));
}`,
    aurora: `
vec3 scene(vec2 p) {
  vec3 c = mix(ink, ink + haze * .16, smoothstep(1.2, -.9, p.y));
  c += (stars(p + 4., 9.) + stars(p + 9.3, 15.) * .7) * .8 * smoothstep(-.6, .5, p.y);
  float t = time * .07;
  for (int i = 0; i < 4; i++) {
    float n = float(i);
    float x = p.x * (.5 + n * .11) + n * 2.7 + t * (.6 + n * .2);
    float foot = fbm(vec2(x * 1.15, t * 1.2 + n * 9.)) * 1.7 - 1.15 + n * .1 + .12 * sin(x * 2.3 + t * 3.);
    float up = p.y - foot;
    float ray = .3 + .7 * noise(vec2(x * 8. + n * 5., t * 2.)) * (.5 + noise(vec2(x * 26., t * 3. + n)));
    float light = smoothstep(-.02, .1, up) * exp(-max(up, 0.) * (1.7 + n * .3)) * ray;
    c += mix(mix(spark, glow, .45), haze, smoothstep(.05, 1.1, up + .12 * n)) * light * (.5 + .4 * bass);
  }
  return c;
}`,
    space: `
vec3 scene(vec2 p) {
  float t = time * .02;
  vec2 q = turn(t * .4 + .5) * p;
  float a = fbm(q * 1.15 + vec2(t * 2., 3.));
  float b = fbm(q * 1.9 + a * 2.1 + vec2(1., -t * 3.));
  float cloud = smoothstep(.12, .75, a * b * 2.2);
  vec3 c = ink + glow * cloud * cloud * (.75 + bass * .35) + haze * smoothstep(.42, .95, b) * smoothstep(.3, .8, a) * .75;
  c += spark * pow(cloud, 5.) * .5;
  for (int i = 0; i < 4; i++) {
    float n = float(i), z = fract(t * .8 + n * .25);
    c += vec3(.95, .96, 1.) * stars(turn(n * 1.3) * q + n * 3.1, mix(15., 2.6, z)) * smoothstep(0., .3, z) * smoothstep(1., .75, z) * (.75 + high * .5);
  }
  return c;
}`,
    rain: `
vec3 street(vec2 p) {
  vec3 c = mix(ink, ink + haze * .5, smoothstep(1., -1.1, p.y));
  for (int i = 0; i < 26; i++) {
    float n = float(i), k = hash(vec2(n, 4.));
    vec2 o = vec2((n + hash(vec2(n, 1.))) / 26. * 4.8 - 2.4 + sin(time * .08 + n) * .06, hash(vec2(n, 5.)) * 1.7 - 1.05);
    o.y = mix(o.y, o.y * o.y * sign(o.y), .3);
    float r = .07 + .2 * hash(vec2(n, 8.)), d = length(p - o);
    c += mix(glow, spark, step(.5, hash(vec2(n, 3.)))) * (smoothstep(r, r * .7, d) * .75 + smoothstep(r * 2.6, 0., d) * .22) * (.18 + .3 * k) * (1. + bass * .6 * step(.6, k));
  }
  return c;
}
vec3 drops(vec2 p, float s, float speed) {
  p *= s;
  float lane = floor(p.x), pace = .45 + hash(vec2(lane, 3.)) * .9;
  p.y += time * speed * pace + hash(vec2(lane, 11.)) * 20.;
  vec2 cell = vec2(lane, floor(p.y)), f = fract(p) - .5;
  float r = hash(cell + 7.);
  f.x += (hash(cell + 2.) - .5) * .55;
  float size = .07 + .17 * r, d = length(f * vec2(1., .78));
  float drop = smoothstep(size, size * .45, d) * step(.35, r);
  float tail = smoothstep(size * .55, 0., abs(f.x)) * smoothstep(.5, .05, f.y) * step(0., f.y) * step(.35, r);
  return vec3(f * drop + vec2(f.x, 0.) * tail * .5, drop + tail * .3);
}
vec3 scene(vec2 p) {
  vec3 a = drops(p, 2.9, .45), b = drops(p + 5.3, 5.6, .7);
  vec2 bend = a.xy * 5. + b.xy * 3.2;
  vec3 c = street(p) * .8;
  return mix(c, street(p * .8 - bend) * 1.35 + .015, min(1., a.z + b.z * .8));
}`,
    silk: `
float field(vec2 p) {
  float t = time * .1;
  vec2 q = turn(-.5) * p * 1.1;
  q.x += .5 * sin(q.y * .9 + t) + .2 * sin(q.y * 2.3 - t * 1.3 + q.x * .8);
  q.y += .35 * sin(q.x * 1.1 - t * .7);
  return sin(q.x * 3. + sin(q.y * .8 + t) * 1.5) * .3 + sin(q.x * 6.3 + q.y * .9 - t) * .085 + sin(q.x * 1.2 - t * .5) * .3;
}
vec3 scene(vec2 p) {
  float e = .012, h = field(p);
  vec2 d = vec2(field(p + vec2(e, 0.)) - h, field(p + vec2(0., e)) - h) / e;
  vec3 n = normalize(vec3(-d * .8, 1.));
  float lit = clamp(dot(n, normalize(vec3(-.7, .45, .55))), 0., 1.);
  float shine = pow(clamp(dot(reflect(vec3(0., 0., -1.), n), normalize(vec3(-.45, .5, .72))), 0., 1.), 11.);
  float back = pow(clamp(dot(n, normalize(vec3(.8, -.2, .35))), 0., 1.), 3.);
  return ink * .5 + glow * pow(lit, 2.6) * .7 + spark * shine * (.42 + bass * .2) + haze * back * .8;
}`,
    lava: `
vec3 scene(vec2 p) {
  vec2 q = p * 1.35 + vec2(time * .02, -time * .014);
  q += .42 * vec2(fbm(q * 1.3 + time * .02), fbm(q * 1.3 + 7. - time * .02));
  vec2 cell = floor(q), f = fract(q);
  float near = 8., next = 8.;
  for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) {
    vec2 g = vec2(x, y), k = cell + g;
    vec2 o = .5 + .42 * sin(time * .1 + 6.283 * vec2(hash(k), hash(k + 31.)));
    float d = length(g + o - f);
    if (d < near) { next = near; near = d; } else next = min(next, d);
  }
  float edge = next - near, heat = fbm(q * .9 - time * .035);
  float wide = .04 + .5 * heat * heat * (1. + bass * .5);
  float crack = smoothstep(wide * 2.4, 0., edge), core = smoothstep(wide * .55, 0., edge);
  vec3 rock = ink + haze * .5 * pow(fbm(q * 5.), 2.);
  return rock + haze * crack * .55 + glow * pow(crack, 3.) * (.62 + bass * .4) + spark * core * core * (.6 + bass * .3);
}`,
    neon: `
vec3 scene(vec2 p) {
  float line = -.18;
  vec3 c = mix(ink, ink + haze * .7, smoothstep(1.1, line, p.y));
  if (p.y > line) {
    vec2 q = p - vec2(0., .26);
    float d = length(q), low = smoothstep(.12, -.46, q.y);
    c += (stars(p + 4., 8.) + stars(p + 9.3, 14.) * .7) * .8 * smoothstep(line, .3, p.y) * smoothstep(.5, .56, d);
    float cut = smoothstep(-.02, .02, abs(fract(q.y * 11. + time * .06) - .5) - low * .34);
    float sun = smoothstep(.5, .485, d) * mix(1., cut, step(q.y, .12));
    c += mix(spark, vec3(1., .78, .42), smoothstep(-.4, .45, q.y)) * sun * .95;
    c += spark * exp(-max(d - .48, 0.) * 4.2) * (.28 + bass * .3) * step(.485, d);
    return c;
  }
  float z = .42 / (line - p.y + .004);
  vec2 g = vec2(p.x * z * 1.5, z + time * .55), w = fwidth(g) * 1.3;
  vec2 lines = smoothstep(w, vec2(0.), abs(fract(g - .5) - .5));
  float fade = smoothstep(11., 1., z);
  c += glow * max(lines.x, lines.y) * fade * (.55 + bass * .5) + spark * exp(-(line - p.y) * 9.) * .35;
  return c;
}`,
    ink: `
vec3 scene(vec2 p) {
  float t = time * .035;
  vec2 q = vec2(fbm(p * .9 + t), fbm(p * .9 + vec2(5.2, 1.3) - t));
  vec2 r = vec2(fbm(p * .8 + 3.2 * q + vec2(1.7, 9.2) + t * 1.4), fbm(p * .8 + 3.2 * q + vec2(8.3, 2.8) - t));
  float f = fbm(p * .7 + 2.8 * r);
  float v = smoothstep(.36, .64, f + .5 * (length(q) - .62));
  float thin = smoothstep(.02, 0., abs(f - .44)) * .14;
  return mix(ink, glow, clamp(v * (.82 + bass * .1) + thin, 0., 1.));
}`
  };

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const programs = new WeakMap();

  const compile = (gl, name) => {
    const known = programs.get(gl) || programs.set(gl, {}).get(gl);
    if (known[name]) return known[name];
    const program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, COMMON + SCENES[name] + FINISH]]) {
      const part = gl.createShader(kind);
      gl.shaderSource(part, text);
      gl.compileShader(part);
      gl.attachShader(program, part);
    }
    gl.bindAttribLocation(program, 0, "spot");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`scene ${name}: ${gl.getAttachedShaders(program).map(s => gl.getShaderInfoLog(s)).join(" ")}`);
    const at = Object.fromEntries(["size", "time", "bass", "high", "ink", "glow", "haze", "spark"].map(k => [k, gl.getUniformLocation(program, k)]));
    return known[name] = { program, at };
  };

  const prepare = canvas => {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl) return null;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return gl;
  };

  const draw = (gl, name, colors, time, bass = 0, high = 0) => {
    const { program, at } = compile(gl, name);
    const { width, height } = gl.canvas;
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.uniform2f(at.size, width, height);
    gl.uniform1f(at.time, time);
    gl.uniform1f(at.bass, bass);
    gl.uniform1f(at.high, high);
    ["ink", "glow", "haze", "spark"].forEach((k, i) => gl.uniform3fv(at[k], rgb(colors[i])));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const START = 40;
  const still = (name, colors, width, height) => {
    const picture = document.createElement("canvas");
    picture.width = width;
    picture.height = height;
    try {
      const sheet = document.createElement("canvas");
      sheet.width = width;
      sheet.height = height;
      const gl = prepare(sheet);
      if (!gl) return null;
      draw(gl, name, colors, START);
      picture.getContext("2d").drawImage(sheet, 0, 0);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch (e) { console.error(e); return null; }
    return picture;
  };

  const play = (canvas, name, colors, { density = .5, limit = 960, awake = () => true, sound = true } = {}) => {
    const gl = prepare(canvas);
    if (!gl) return null;
    let frame = 0;
    let last = 0;
    let clock = START;
    let speed = 0;
    let skip = false;
    let lost = false;

    const fit = () => {
      const box = canvas.getBoundingClientRect();
      const scale = Math.min(density, limit / Math.max(1, box.width));
      const width = Math.max(2, Math.round(box.width * scale));
      const height = Math.max(2, Math.round(box.height * scale));
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
    };
    const paint = now => {
      const beat = sound && !Crystal.audio.paused ? Crystal.pulse.read(now) : null;
      draw(gl, name, colors, clock, beat?.bass || 0, beat?.high || 0);
    };
    const tick = now => {
      frame = 0;
      if (lost || !canvas.isConnected) return;
      const goal = awake() && !document.hidden ? 1 : 0;
      const passed = Math.min(60, now - (last || now));
      last = now;
      speed += (goal - speed) * Math.min(1, passed / 600);
      clock += passed / 1000 * speed;
      skip = document.body.classList.contains("lite") && !skip;
      if (!skip) paint(now);
      if (goal || speed > .02) frame = requestAnimationFrame(tick);
      else { speed = 0; last = 0; }
    };
    const wake = () => { if (!frame && !lost) frame = requestAnimationFrame(tick); };
    const watch = new ResizeObserver(() => { fit(); if (!frame && !lost) paint(performance.now()); });
    canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { programs.delete(gl); const fresh = prepare(canvas); lost = !fresh; wake(); });
    fit();
    paint(performance.now());
    watch.observe(canvas);
    document.addEventListener("visibilitychange", wake);
    wake();
    return {
      wake,
      stop() {
        cancelAnimationFrame(frame);
        lost = true;
        watch.disconnect();
        document.removeEventListener("visibilitychange", wake);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    };
  };

  return { names: Object.keys(SCENES), still, play };
})();
