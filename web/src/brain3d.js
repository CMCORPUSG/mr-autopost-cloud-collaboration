// Cerebro MR: nube de puntos 3D (WebGL ligero con respaldo Canvas 2D).
// Sin red, sin persistencia y sin APIs prohibidas por las pruebas de seguridad.
const POINTS = (() => {
  const pts = [];
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 1100; i++) {
    const hemi = i % 2 === 0 ? -1 : 1;
    const u = rnd() * Math.PI * 2, v = Math.acos(2 * rnd() - 1);
    const r = 0.72 + rnd() * 0.24;
    const x = hemi * 0.34 + Math.sin(v) * Math.cos(u) * r * 0.62;
    const y = Math.cos(v) * r * 0.78;
    const z = Math.sin(v) * Math.sin(u) * r * 0.72;
    pts.push(x, y, z, hemi > 0 ? 1 : 0);
  }
  for (let i = 0; i < 160; i++) {
    const u = rnd() * Math.PI * 2, v = Math.acos(2 * rnd() - 1), r = rnd() * 0.3;
    pts.push(Math.sin(v) * Math.cos(u) * r, Math.cos(v) * r, Math.sin(v) * Math.sin(u) * r, 0.5);
  }
  return new Float32Array(pts);
})();

const VERT = `
attribute vec3 aPos; attribute float aSide;
uniform float uTime; uniform vec2 uRot; uniform float uActivity; uniform float uScale;
varying float vGlow; varying float vSide;
mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
void main(){
  float breathe = 1.0 + sin(uTime * 1.4) * 0.03;
  vec3 p = rotX(uRot.y) * rotY(uRot.x) * (aPos * breathe);
  float dist = length(aPos);
  float wave = sin(dist * 9.0 - uTime * (2.0 + uActivity * 5.0));
  vGlow = 0.55 + 0.45 * wave * (0.4 + uActivity);
  vSide = aSide;
  float persp = 1.6 / (1.6 + p.z * 0.55);
  gl_Position = vec4(p.xy * uScale * persp, p.z * 0.4, 1.0);
  gl_PointSize = (2.0 + vGlow * 3.2) * persp * uScale * 2.2;
}`;
const FRAG = `
precision mediump float;
varying float vGlow; varying float vSide;
void main(){
  vec2 d = gl_PointCoord - vec2(0.5);
  float a = smoothstep(0.5, 0.08, length(d));
  vec3 violet = vec3(0.49, 0.36, 1.0);
  vec3 cyan = vec3(0.13, 0.83, 0.93);
  vec3 col = mix(violet, cyan, vSide) * (0.65 + vGlow * 0.7);
  gl_FragColor = vec4(col, a * (0.35 + vGlow * 0.55));
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src); gl.compileShader(sh);
  return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
}

export function initBrain(canvas, { activity = 0 } = {}) {
  if (!canvas) return null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rotX = 0.4, rotY = 0.15, targetX = 0.4, targetY = 0.15, raf = 0, alive = true;
  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    targetX = 0.4 + ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 1.1;
    targetY = 0.15 + ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 0.7;
  };
  canvas.addEventListener('pointermove', onMove);
  const resize = () => {
    const dpr = Math.min(1.5, devicePixelRatio || 1);
    const w = Math.max(200, canvas.clientWidth || 320), h = Math.max(200, canvas.clientHeight || 320);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  };
  resize();

  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  const vs = gl && compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = gl && compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (gl && vs && fs) {
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog); gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, POINTS, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos'), aSide = gl.getAttribLocation(prog, 'aSide');
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aSide); gl.vertexAttribPointer(aSide, 1, gl.FLOAT, false, 16, 12);
    const uTime = gl.getUniformLocation(prog, 'uTime'), uRot = gl.getUniformLocation(prog, 'uRot'),
      uActivity = gl.getUniformLocation(prog, 'uActivity'), uScale = gl.getUniformLocation(prog, 'uScale');
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    const frame = (t) => {
      if (!alive) return;
      if (!document.hidden) {
        rotX += (targetX - rotX) * 0.05; rotY += (targetY - rotY) * 0.05;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uTime, t / 1000); gl.uniform2f(uRot, rotX + (reduced ? 0 : t / 9000), rotY);
        gl.uniform1f(uActivity, activity); gl.uniform1f(uScale, 0.92);
        gl.drawArrays(gl.POINTS, 0, POINTS.length / 4);
      }
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  } else {
    const ctx = canvas.getContext('2d');
    const frame = (t) => {
      if (!alive || !ctx) return;
      if (!document.hidden) {
        rotX += (targetX - rotX) * 0.05; rotY += (targetY - rotY) * 0.05;
        const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2, sc = Math.min(w, h) * 0.42;
        ctx.clearRect(0, 0, w, h);
        const cyv = Math.cos(rotY), syv = Math.sin(rotY), cxv = Math.cos(rotX + (reduced ? 0 : t / 9000)), sxv = Math.sin(rotX + (reduced ? 0 : t / 9000));
        const projected = [];
        for (let i = 0; i < POINTS.length; i += 4) {
          const x = POINTS[i], y = POINTS[i + 1], z = POINTS[i + 2];
          const x1 = x * cxv - z * sxv, z1 = x * sxv + z * cxv;
          const y2 = y * cyv - z1 * syv, z2 = y * syv + z1 * cyv;
          const persp = 1.6 / (1.6 + z2 * 0.55);
          projected.push({ x: cx + x1 * sc * persp, y: cy + y2 * sc * persp, z: z2, side: POINTS[i + 3] });
        }
        projected.sort((a, b) => b.z - a.z);
        for (const p of projected) {
          ctx.fillStyle = p.side > 0.5 ? 'rgba(34,211,238,.75)' : 'rgba(124,92,255,.75)';
          ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, 7); ctx.fill();
        }
      }
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }
  return {
    setActivity(nextLevel = 0) {
      activity = Math.max(0, Math.min(1, Number(nextLevel) || 0));
    },
    destroy() { alive = false; cancelAnimationFrame(raf); canvas.removeEventListener('pointermove', onMove); }
  };
}
