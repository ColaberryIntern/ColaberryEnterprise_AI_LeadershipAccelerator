/**
 * Hero background: a slow contour map drawn by one fragment shader (aurora() in Aleem's
 * src/js/showcase/main.js). Plain WebGL, no library. Colours come from the tokens, so it follows the theme.
 * Under the headline it only moves between the page background and accent-soft, the tint body text is measured against;
 * the stronger accent and the clearer lines stay on the side where the card stack is.
 *
 * Changes from main.js, all for running once per route instead of once per page load: the canvas,
 * the probe, the listeners, the observer and the ticker callback are recorded on the run and taken
 * back on route change, and the WebGL context is released (WEBGL_lose_context) rather than left to
 * the garbage collector, because a browser allows only a handful of live contexts per page.
 * getContext() is also guarded: a browser that throws there instead of returning null keeps the
 * drawn background, which is what main.js does on null.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { ShowcaseRun } from './showcaseEnv';
import { phone } from './showcaseQuery';

export const FRAG = `#extension GL_OES_standard_derivatives : enable
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 r; uniform float t; uniform vec2 m; uniform vec3 cb, cs, ca, cl; uniform float k, d;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h(i), h(i + vec2(1., 0.)), f.x), mix(h(i + vec2(0., 1.)), h(i + vec2(1., 1.)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * n(p); p = p * 2.03 + vec2(17., 9.); a *= .5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / r; float asp = r.x / r.y;
  vec2 p = vec2(uv.x * asp, uv.y) * 1.35;
  vec2 q = vec2(fbm(p + t * .05), fbm(p + vec2(5.2, 1.3) - t * .04));
  float glow = smoothstep(.55, 0., distance(vec2(uv.x * asp, uv.y), vec2(m.x * asp, m.y)));
  float f = fbm(p + 1.7 * q + glow * .18);
  float side = smoothstep(.38, .92, uv.x) * k;
  vec3 c = mix(cb, cs, smoothstep(.28, .78, f) * (.75 + .25 * glow));
  c = mix(c, ca, side * smoothstep(.4, .85, f) * .3);
  float g = f * 18., w = d > .5 ? fwidth(g) : .04;
  float line = 1. - smoothstep(w * .7, w * 1.7, abs(fract(g) - .5));
  c = mix(c, cl, line * (.1 + .34 * side + .2 * glow * k));
  gl_FragColor = vec4(c, 1.);
}`;

/** The canvas's WebGL context, or null where there is none (or the browser throws instead). */
export function webglContext(cv: HTMLCanvasElement): WebGLRenderingContext | null {
  try {
    return cv.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' }) as WebGLRenderingContext | null;
  } catch {
    return null;   // no WebGL: the hero keeps its drawn glow and grid, exactly as main.js on null
  }
}

export function aurora(run: ShowcaseRun, hero: HTMLElement): void {
  if (phone()) return;          /* phones keep the drawn glow and grid: the headline covers the hero there, and the page stays light */
  const root = run.root, fine = run.fine;
  const cv = document.createElement('canvas'); cv.className = 'sc-aurora'; cv.setAttribute('aria-hidden', 'true');
  const gl = webglContext(cv);
  if (!gl) return;
  run.onDispose(() => { const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); });
  const deriv = !!gl.getExtension('OES_standard_derivatives');
  /* No graphics chip (the browser is drawing on the processor): one still frame instead of a moving one. */
  const info = gl.getExtension('WEBGL_debug_renderer_info'), chip = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  let still = /swiftshader|llvmpipe|software|basic render/i.test(chip), quality = 1;
  const sh = (type: number, src: string) => { const o = gl.createShader(type) as WebGLShader; gl.shaderSource(o, src); gl.compileShader(o); return o; };
  const prog = gl.createProgram() as WebGLProgram;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }'));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, deriv ? FRAG : FRAG.replace(/^#extension.*\n/, '').replace('fwidth(g)', '.04')));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'a'); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const U: Record<string, WebGLUniformLocation | null> = {}; ['r', 't', 'm', 'cb', 'cs', 'ca', 'cl', 'k', 'd'].forEach((u) => { U[u] = gl.getUniformLocation(prog, u); });
  const probe = run.node(document.createElement('i')); probe.style.display = 'none'; hero.append(probe);
  const token = (name: string) => { probe.style.color = 'var(' + name + ')'; return (getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map((v) => +v / 255); };
  const colours = () => { gl.uniform3fv(U.cb, token('--bg')); gl.uniform3fv(U.cs, token('--accent-soft')); gl.uniform3fv(U.ca, token('--accent')); gl.uniform3fv(U.cl, token('--line-strong')); };
  const size = () => {
    const w = hero.clientWidth, hgt = Math.min(hero.clientHeight, innerHeight + 160), sc = Math.min((phone() ? 0.6 : 1) * quality * (still ? 0.6 : 1), Math.sqrt(1.5e6 / (w * hgt)));
    cv.style.height = hgt + 'px'; cv.width = Math.round(w * sc); cv.height = Math.round(hgt * sc);
    gl.viewport(0, 0, cv.width, cv.height); gl.uniform2f(U.r, cv.width, cv.height);
    gl.uniform1f(U.k, w >= 1000 ? 1 : 0); gl.uniform1f(U.d, deriv ? 1 : 0);
  };
  hero.prepend(run.node(cv)); run.addClass(hero, 'sc-gl');
  size(); colours(); gl.uniform2f(U.m, 0.8, 0.7);
  const t0 = performance.now(), mouse = { x: 0.8, y: 0.7 };
  run.onDispose(() => gsap.killTweensOf(mouse));
  const draw = () => { gl.uniform1f(U.t, still ? 40 : (performance.now() - t0) / 1000 + 40); gl.uniform2f(U.m, mouse.x, mouse.y); gl.drawArrays(gl.TRIANGLES, 0, 3); cv.classList.add('is-on'); };
  run.observe(new MutationObserver(() => { colours(); if (still) draw(); })).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  let rt = 0; run.on(window, 'resize', () => { run.clearTimeout(rt); rt = run.timeout(() => { size(); if (still) draw(); }, 150); });
  if (still) { draw(); return; }
  if (fine) run.on(hero, 'pointermove', (ev) => { const e = ev as PointerEvent; const b = cv.getBoundingClientRect(); gsap.to(mouse, { x: (e.clientX - b.left) / b.width, y: 1 - (e.clientY - b.top) / b.height, duration: 1.2, ease: 'power3.out', overwrite: true }); }, { passive: true });
  let on = true, last = 0, slow = 0, seen = 0;
  ScrollTrigger.create({ trigger: cv, start: 'top bottom', end: 'bottom top', onToggle: (self) => { on = self.isActive; } });
  const tick = (_time: number, delta: number) => {
    const now = performance.now();
    if (!on || document.hidden || still || now - last < 33) return;        /* 30 frames a second is plenty for something this slow */
    last = now; draw();
    /* a machine that cannot keep up gets a coarser picture, and then a still one */
    if (seen < 90 && ++seen > 10 && delta > 50 && ++slow > 12) { slow = 0; seen = 11; if (quality > 0.5) { quality = 0.5; size(); } else { still = true; draw(); } }
  };
  gsap.ticker.add(tick);
  run.onDispose(() => gsap.ticker.remove(tick));
}
