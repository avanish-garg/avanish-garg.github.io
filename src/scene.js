// The merge line: a 3D git graph built from real pull request data.
//
//   trunk               = the upstream main branch, running into the distance
//   one branch per PR, forking off and merging back at its merge date
//   branch length       = days the PR was open
//   distance from trunk = size of the diff (log scale)
//   dots on a branch    = commits
//   colour              = project
//   dashed open branch  = a pull request still in review
//   dashed hoop         = the start of a month
//
// The camera has three poses that are blended by scroll: an establishing
// shot for the hero, a follow shot that flies along the trunk, and a slow
// look back over everything once the flight is done.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// ── Path of the trunk through space ─────────────────────────────────────
const trunkPoint = (u, out = new THREE.Vector3()) =>
  out.set(
    3.4 * Math.sin(u * 0.043) + 1.2 * Math.sin(u * 0.097 + 1.3),
    1.7 * Math.sin(u * 0.036 + 0.6) + 0.55 * Math.cos(u * 0.083),
    -u,
  );

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
function frame(u, T, S, U) {
  trunkPoint(u + 0.05, _a);
  trunkPoint(u - 0.05, _b);
  T.subVectors(_a, _b).normalize();
  S.crossVectors(T, WORLD_UP).normalize();
  U.crossVectors(S, T).normalize();
}

/** Where each merge, and each open branch, sits along the trunk. */
function computeLayout(prs, open) {
  const um = [];
  let u = 16;
  prs.forEach((p, i) => {
    if (i) {
      const gapDays = (new Date(p.mergedAt) - new Date(prs[i - 1].mergedAt)) / 864e5;
      u += 4.4 + Math.min(gapDays, 12) * 0.5;
    }
    um.push(u);
  });
  const last = um[um.length - 1] ?? 16;
  const openFork = open.map((_, k) => last + 3.4 + k * 1.7);
  const openLen = open.map((_, k) => 6.5 + (k % 2) * 1.6);
  const openEnd = open.length ? Math.max(...openFork.map((f, k) => f + openLen[k])) : last;
  const end = last + 7;
  return {
    um,
    openFork,
    openLen,
    start: (um[0] ?? 16) - 11,
    end,
    back0: Math.max(end + 7, openEnd + 5),
    length: last + 20,
  };
}

class TrunkCurve extends THREE.Curve {
  constructor(u0, u1) {
    super();
    this.u0 = u0;
    this.u1 = u1;
  }
  getPoint(t, target = new THREE.Vector3()) {
    return trunkPoint(this.u0 + (this.u1 - this.u0) * t, target);
  }
}

// A branch leaves the trunk, runs parallel to it, and merges back. An open
// branch (merges = false) leaves and keeps running: it has not been merged.
class BranchCurve extends THREE.Curve {
  constructor(uFork, uEnd, radius, theta, merges = true) {
    super();
    Object.assign(this, { uFork, uEnd, radius, theta, merges });
    this.T = new THREE.Vector3();
    this.S = new THREE.Vector3();
    this.U = new THREE.Vector3();
  }
  getPoint(t, target = new THREE.Vector3()) {
    const u = this.uFork + (this.uEnd - this.uFork) * t;
    const rise = this.merges ? smooth(0, 0.26, t) * (1 - smooth(0.74, 1, t)) : smooth(0, 0.36, t);
    const th = this.theta + (t - 0.5) * (this.merges ? 0.55 : 0.3);
    frame(u, this.T, this.S, this.U);
    trunkPoint(u, target);
    const r = this.radius * rise;
    return target.addScaledVector(this.S, Math.cos(th) * r).addScaledVector(this.U, Math.sin(th) * r);
  }
}

// ── Shaders ─────────────────────────────────────────────────────────────
const LINE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;

const BRANCH_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uGrow;   // 0..1, how far the branch has been "merged in"
  uniform float uBoost;  // highlight multiplier
  uniform float uComet;  // 0..1 position of the travelling light, <0 = none
  uniform float uFog;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    float lit = 1.0 - smoothstep(uGrow - 0.035, uGrow + 0.004, vUv.x);
    float head = (1.0 - smoothstep(0.0, 0.05, abs(vUv.x - uGrow))) * step(0.004, uGrow) * step(uGrow, 0.996);
    float behind = uComet - vUv.x;
    float tail = step(0.0, behind) * step(0.0, uComet) * exp(-behind * 13.0);
    vec3 ghost = mix(uColor, vec3(0.62, 0.66, 0.74), 0.55) * 0.085;
    vec3 col = ghost + uColor * lit * (0.9 + tail * 1.9) + vec3(1.0, 0.96, 0.9) * head * 1.8;
    float fog = exp(-vDepth * uFog);
    gl_FragColor = vec4(col * uBoost * fog, 1.0);
  }`;

const OPEN_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uShow;
  uniform float uTime;
  uniform float uSeed;
  uniform float uDashes;
  uniform float uFog;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    float dash = step(0.44, fract(vUv.x * uDashes - uTime * 0.32));
    float pulse = 0.6 + 0.4 * sin(uTime * 1.9 + uSeed * 6.283);
    float tip = smoothstep(0.82, 1.0, vUv.x);
    vec3 col = uColor * dash * (0.42 + 0.3 * pulse + tip * 0.6);
    gl_FragColor = vec4(col * uShow * exp(-vDepth * uFog), 1.0);
  }`;

const TRUNK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uFocus;  // 0..1 along the tube
  uniform float uSpan;   // tube length in world units
  uniform float uFog;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    float d = (vUv.x - uFocus) * uSpan;
    float near = exp(-d * d * 0.012);
    float flow = smoothstep(0.93, 1.0, fract(vUv.x * uSpan * 0.085 - uTime * 0.22));
    vec3 col = uColor * (0.3 + near * 0.42 + flow * 0.8);
    float fog = exp(-vDepth * uFog);
    gl_FragColor = vec4(col * fog, 1.0);
  }`;

// A wide, soft sleeve around the trunk: brightest where you look straight
// through it, so the trunk reads as a beam of light rather than a wire.
const HALO_VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uFog;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float core = facing * facing * facing;
    gl_FragColor = vec4(uColor * core * 0.07 * exp(-vDepth * uFog), 1.0);
  }`;

const GATE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uFog;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    float dash = step(0.5, fract(vUv.x * 90.0));
    float fade = smoothstep(1.5, 6.0, vDepth);
    gl_FragColor = vec4(uColor * dash * 0.34 * fade * exp(-vDepth * uFog), 1.0);
  }`;

const DUST_VERT = /* glsl */ `
  attribute float aSeed;
  uniform float uTime;
  uniform float uPx;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    p.x += sin(uTime * 0.07 + aSeed * 40.0) * 0.6;
    p.y += cos(uTime * 0.05 + aSeed * 23.0) * 0.6;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float depth = -mv.z;
    gl_PointSize = min(uPx * (0.6 + aSeed * 1.6) / max(depth, 0.5), 5.0);
    vAlpha = (0.25 + 0.75 * fract(aSeed * 7.3)) * exp(-depth * 0.016) * smoothstep(0.4, 3.0, depth);
    gl_Position = projectionMatrix * mv;
  }`;
const DUST_FRAG = /* glsl */ `
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = 1.0 - smoothstep(0.0, 0.5, d);
    gl_FragColor = vec4(vec3(0.78, 0.82, 0.92) * a * vAlpha * 0.55, 1.0);
  }`;

// Soft round lights: the travelling light on each branch and the tips of
// the open branches.
const GLOW_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;   // world-space diameter, 0 = hidden
  uniform float uProj;     // pixels per world unit at depth 1
  uniform float uFog;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mv.z, 0.5);
    gl_PointSize = min(aSize * uProj / depth, 72.0);
    vColor = aColor * exp(-depth * uFog);
    gl_Position = aSize > 0.0001 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
  }`;
const GLOW_FRAG = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = max(1.0 - d, 0.0);
    float core = max(1.0 - d * 2.4, 0.0);
    gl_FragColor = vec4(vColor * a * a * 1.5 + vec3(1.0) * core * core * 0.6 * step(0.001, dot(vColor, vec3(1.0))), 1.0);
  }`;

// Sparks thrown off when a branch merges.
const BURST_VERT = /* glsl */ `
  attribute vec3 aDir;
  attribute vec3 aColor;
  attribute float aBirth;
  attribute float aSeed;
  uniform float uTime;
  uniform float uProj;
  varying vec3 vColor;
  void main() {
    float age = (uTime - aBirth) / 1.2;
    float live = step(0.0, age) * step(age, 1.0);
    float e = 1.0 - exp(-age * 3.4);
    vec3 p = position + aDir * e * (0.9 + aSeed * 1.5);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float fade = clamp(1.0 - age, 0.0, 1.0);
    gl_PointSize = min(live * (0.07 + aSeed * 0.09) * (0.3 + 0.7 * fade) * uProj / max(-mv.z, 0.5), 40.0);
    vColor = aColor * live * fade * sqrt(fade);
    // dead sparks are parked outside the clip volume
    gl_Position = live > 0.5 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
  }`;

// Sky: slow coloured clouds and far stars on a sphere around the camera.
const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const SKY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uTint;
  uniform vec3 uTint2;
  uniform float uDetail;
  varying vec3 vDir;
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec3(7.1, 3.7, 5.3);
      a *= 0.5;
    }
    return s;
  }
  void main() {
    vec3 d = normalize(vDir);
    float n = fbm(d * 2.2 + vec3(0.0, uTime * 0.008, 0.0));
    float m = uDetail > 0.5 ? fbm(d * 4.7 + vec3(uTime * 0.005, 0.0, 9.0) + n * 1.5) : n;
    float cloud = smoothstep(0.40, 0.78, m);
    float bx = (d.y + 0.06 + (n - 0.5) * 0.5) * 2.1;
    float band = exp(-bx * bx);
    vec3 col = vec3(0.010, 0.012, 0.019);
    col += uTint * cloud * band * 0.062;
    col += uTint2 * smoothstep(0.48, 0.9, n) * (1.0 - band * 0.6) * 0.024;
    vec3 g = d * 170.0;
    vec3 id = floor(g);
    float h = hash31(id);
    float tw = 0.6 + 0.4 * sin(uTime * (0.8 + h * 2.5) + h * 50.0);
    col += vec3(0.75, 0.82, 1.0) * step(0.9972, h) * (1.0 - smoothstep(0.0, 0.34, length(fract(g) - 0.5))) * tw * 0.6;
    gl_FragColor = vec4(col, 1.0);
  }`;

// Final grade: clamp, edge colour fringing, vignette, fine grain.
const PASS_VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const CLAMP_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uMax;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float m = max(c.r, max(c.g, c.b));
    // one bad pixel would be smeared across the frame by the bloom
    if (!(m >= 0.0 && m < 1.0e5)) { c = vec3(0.0); m = 0.0; }
    gl_FragColor = vec4(c * (m > uMax ? uMax / m : 1.0), 1.0);
  }`;
const GRADE_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec2 c = vUv - 0.5;
    float r2 = dot(c, c);
    vec2 off = c * r2 * 0.012;
    vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
    col *= 1.0 - 0.42 * smoothstep(0.16, 0.62, r2);
    col += (hash(vUv * vec2(1387.0, 911.0) + fract(uTime) * 61.0) - 0.5) * 0.012;
    gl_FragColor = vec4(max(col, 0.0), 1.0);
  }`;

const additive = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true };

function textSprite(lines) {
  const cv = document.createElement('canvas');
  cv.width = 640;
  cv.height = 160;
  const ctx = cv.getContext('2d');
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(236,231,221,0.95)';
  ctx.font = "500 62px 'Geist Mono Variable', ui-monospace, Menlo, monospace";
  if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
  ctx.fillText(lines[0], 4, 74);
  ctx.fillStyle = 'rgba(236,231,221,0.55)';
  ctx.font = "400 34px 'Geist Mono Variable', ui-monospace, Menlo, monospace";
  if ('letterSpacing' in ctx) ctx.letterSpacing = '5px';
  ctx.fillText(lines[1], 6, 130);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, ...additive, depthTest: false, opacity: 0 }));
  sprite.scale.set(2.8, 0.7, 1);
  sprite.center.set(0, 0.5);
  return sprite;
}

export function createScene({ canvas, prs, repos, open = [], labelsEl, onSelect, onHover }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.setClearColor(0x08090b, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 700);
  const L = computeLayout(prs, open);
  const N = prs.length;
  const FOG = 0.0125;
  const T = new THREE.Vector3();
  const S = new THREE.Vector3();
  const U = new THREE.Vector3();
  const Z = new THREE.Vector3(0, 0, 1);
  const tmp = new THREE.Vector3();

  // ── Sky ───────────────────────────────────────────────────────────────
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uTint: { value: new THREE.Color('#ff9a6b') },
      uTint2: { value: new THREE.Color('#5b7cff') },
      uDetail: { value: 1 },
    },
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), skyMat);
  sky.scale.setScalar(320);
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  scene.add(sky);
  const WARM = new THREE.Color('#ff9a6b');
  const repoColors = repos.map((r) => new THREE.Color(r.color));
  const tintTarget = new THREE.Color();

  // ── Trunk ─────────────────────────────────────────────────────────────
  const trunkU0 = -40;
  const trunkU1 = L.length + 110;
  const trunkCurve = new TrunkCurve(trunkU0, trunkU1);
  const trunkMat = new THREE.ShaderMaterial({
    vertexShader: LINE_VERT,
    fragmentShader: TRUNK_FRAG,
    uniforms: {
      uColor: { value: new THREE.Color('#ffe7c2') },
      uTime: { value: 0 },
      uFocus: { value: 0 },
      uSpan: { value: trunkU1 - trunkU0 },
      uFog: { value: FOG },
    },
    ...additive,
  });
  scene.add(new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 1500, 0.05, 8), trunkMat));
  const haloMat = new THREE.ShaderMaterial({
    vertexShader: HALO_VERT,
    fragmentShader: HALO_FRAG,
    uniforms: { uColor: { value: new THREE.Color('#ffd9a8') }, uFog: { value: FOG } },
    ...additive,
  });
  scene.add(new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 700, 0.34, 10), haloMat));

  // ── Branches, merge nodes, commit dots ────────────────────────────────
  // Branch angles fan around the side of the trunk facing away from the camera,
  // leaving the sector the camera sits in empty.
  const ARC = (250 * Math.PI) / 180;
  const ARC_START = (152 * Math.PI) / 180 + (TAU - ARC) / 2;
  const JITTER = [0, 0.22, -0.22, 0.44, -0.44];
  const perRepo = new Map();
  const nodeGeo = new THREE.IcosahedronGeometry(1, 3);
  const ringGeo = new THREE.TorusGeometry(1, 0.022, 8, 72);
  const dots = [];

  const items = prs.map((p, i) => {
    const repo = repos[p.repoIndex];
    const color = new THREE.Color(repo.color);
    const k = perRepo.get(p.repoIndex) ?? 0;
    perRepo.set(p.repoIndex, k + 1);

    const lg = Math.log10(1 + p.additions + p.deletions);
    const radius = Math.max(0.9, 0.7 + 0.2 * lg * lg);
    const theta = ARC_START + (repos.length > 1 ? p.repoIndex / (repos.length - 1) : 0.5) * ARC + JITTER[k % JITTER.length];
    const um = L.um[i];
    const uf = um - (2.6 + Math.min(Math.sqrt(p.days) * 1.05, 8));

    const curve = new BranchCurve(uf, um, radius, theta);
    const mat = new THREE.ShaderMaterial({
      vertexShader: LINE_VERT,
      fragmentShader: BRANCH_FRAG,
      uniforms: {
        uColor: { value: color },
        uGrow: { value: 1 },
        uBoost: { value: 1 },
        uComet: { value: -1 },
        uFog: { value: FOG },
      },
      ...additive,
    });
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.042, 6), mat));

    // merge node on the trunk, with a ring the trunk passes through
    const pos = trunkPoint(um);
    frame(um, T, S, U);
    const nodeMat = new THREE.MeshBasicMaterial({ color, ...additive });
    const node = new THREE.Mesh(nodeGeo, nodeMat);
    const nodeR = 0.085 + 0.03 * lg;
    node.position.copy(pos);
    node.scale.setScalar(nodeR);
    scene.add(node);

    const ringMat = new THREE.MeshBasicMaterial({ color, ...additive, opacity: 0.9 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(pos);
    ring.quaternion.setFromUnitVectors(Z, T);
    const ringR = 0.34 + 0.07 * lg;
    ring.scale.setScalar(ringR);
    scene.add(ring);

    const n = Math.min(p.commits, 9);
    for (let c = 0; c < n; c++) {
      const t = 0.3 + (0.4 * (c + 0.5)) / n;
      dots.push({ pos: curve.getPoint(t), color, item: i, t });
    }

    return {
      pr: p, um, uf, radius, color, curve, mat, nodeMat, ringMat, node, ring, nodeR, ringR,
      pos, tangent: T.clone(), side: S.clone(), up: U.clone(),
      labelPos: pos.clone().addScaledVector(U, -0.75),
      speed: 0.085 + ((i * 0.37) % 1) * 0.05,
      seed: (i * 0.618) % 1,
      grow: 1, boost: 1, pulse: 0, passed: false, sx: 0, sy: 0, onScreen: false,
    };
  });

  const dotMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.052, 8, 6), new THREE.MeshBasicMaterial({ ...additive }), Math.max(dots.length, 1));
  const m4 = new THREE.Matrix4();
  const dotColor = new THREE.Color();
  dots.forEach((d, i) => {
    m4.makeTranslation(d.pos.x, d.pos.y, d.pos.z);
    dotMesh.setMatrixAt(i, m4);
    dotMesh.setColorAt(i, d.color);
  });
  dotMesh.count = dots.length;
  scene.add(dotMesh);

  // ── Open pull requests: branches that have not merged yet ─────────────
  const openItems = open.map((o, k) => {
    const color = new THREE.Color(o.color);
    const fork = L.openFork[k];
    const end = fork + L.openLen[k];
    const theta = ARC_START + ((k + 0.5) / Math.max(open.length, 1)) * ARC * 0.86 + 0.2;
    const radius = 1.25 + (k % 3) * 0.5;
    const curve = new BranchCurve(fork, end, radius, theta, false);
    const mat = new THREE.ShaderMaterial({
      vertexShader: LINE_VERT,
      fragmentShader: OPEN_FRAG,
      uniforms: {
        uColor: { value: color },
        uShow: { value: 0 },
        uTime: { value: 0 },
        uSeed: { value: (k * 0.37) % 1 },
        uDashes: { value: 14 + L.openLen[k] },
        uFog: { value: FOG },
      },
      ...additive,
    });
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 72, 0.034, 6), mat));
    const tip = curve.getPoint(1);
    return { pr: o, color, mat, tip, u: end, labelPos: tip.clone(), seed: (k * 0.37) % 1 };
  });

  // ── Month markers ─────────────────────────────────────────────────────
  const gateGeo = new THREE.TorusGeometry(1, 0.0065, 6, 160);
  const gateMat = new THREE.ShaderMaterial({
    vertexShader: LINE_VERT,
    fragmentShader: GATE_FRAG,
    uniforms: { uColor: { value: new THREE.Color('#aab4c8') }, uFog: { value: FOG } },
    ...additive,
  });
  const gates = [];
  {
    const byMonth = new Map();
    prs.forEach((p, i) => {
      const d = new Date(p.mergedAt);
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
      if (!byMonth.has(key)) byMonth.set(key, { first: i, count: 0, label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` });
      byMonth.get(key).count += 1;
    });
    for (const g of byMonth.values()) {
      const prev = g.first > 0 ? L.um[g.first - 1] : L.um[g.first] - 6;
      const u = Math.max(L.um[g.first] - 2.4, (prev + L.um[g.first]) / 2);
      const R = 3.5;
      frame(u, T, S, U);
      const ring = new THREE.Mesh(gateGeo, gateMat);
      trunkPoint(u, ring.position);
      ring.quaternion.setFromUnitVectors(Z, T);
      ring.scale.setScalar(R);
      scene.add(ring);
      const sprite = textSprite([g.label, `${g.count} merge${g.count === 1 ? '' : 's'}`]);
      sprite.position.copy(ring.position).addScaledVector(S, -R * 0.74).addScaledVector(U, R * 0.74 + 0.5);
      scene.add(sprite);
      gates.push({ sprite });
    }
  }

  // ── Dust ──────────────────────────────────────────────────────────────
  const DUST = 2600;
  const dustPos = new Float32Array(DUST * 3);
  const dustSeed = new Float32Array(DUST);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < DUST; i++) {
    const u = trunkU0 + rnd() * (trunkU1 - trunkU0);
    const r = 2.2 + Math.pow(rnd(), 1.7) * 30;
    const a = rnd() * TAU;
    trunkPoint(u, tmp);
    dustPos.set([tmp.x + Math.cos(a) * r, tmp.y + Math.sin(a) * r * 0.7, tmp.z], i * 3);
    dustSeed[i] = rnd();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeed, 1));
  const dustMat = new THREE.ShaderMaterial({
    vertexShader: DUST_VERT,
    fragmentShader: DUST_FRAG,
    uniforms: { uTime: { value: 0 }, uPx: { value: 60 } },
    ...additive,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  // ── Travelling lights and open-branch tips ────────────────────────────
  const GLOWS = items.length + openItems.length;
  const glowPos = new Float32Array(Math.max(GLOWS, 1) * 3);
  const glowColor = new Float32Array(Math.max(GLOWS, 1) * 3);
  const glowSize = new Float32Array(Math.max(GLOWS, 1));
  [...items, ...openItems].forEach((it, i) => it.color.toArray(glowColor, i * 3));
  openItems.forEach((o, k) => o.tip.toArray(glowPos, (items.length + k) * 3));
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPos, 3).setUsage(THREE.DynamicDrawUsage));
  glowGeo.setAttribute('aColor', new THREE.BufferAttribute(glowColor, 3));
  glowGeo.setAttribute('aSize', new THREE.BufferAttribute(glowSize, 1).setUsage(THREE.DynamicDrawUsage));
  const glowMat = new THREE.ShaderMaterial({
    vertexShader: GLOW_VERT,
    fragmentShader: GLOW_FRAG,
    uniforms: { uProj: { value: 1000 }, uFog: { value: FOG } },
    ...additive,
  });
  const glows = new THREE.Points(glowGeo, glowMat);
  glows.frustumCulled = false;
  scene.add(glows);

  // ── Merge bursts ──────────────────────────────────────────────────────
  const BURSTS = 8;
  const PER = 26;
  const bPos = new Float32Array(BURSTS * PER * 3);
  const bDir = new Float32Array(BURSTS * PER * 3);
  const bColor = new Float32Array(BURSTS * PER * 3);
  const bBirth = new Float32Array(BURSTS * PER).fill(-100);
  const bSeed = new Float32Array(BURSTS * PER);
  for (let i = 0; i < bSeed.length; i++) bSeed[i] = rnd();
  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3).setUsage(THREE.DynamicDrawUsage));
  burstGeo.setAttribute('aDir', new THREE.BufferAttribute(bDir, 3).setUsage(THREE.DynamicDrawUsage));
  burstGeo.setAttribute('aColor', new THREE.BufferAttribute(bColor, 3).setUsage(THREE.DynamicDrawUsage));
  burstGeo.setAttribute('aBirth', new THREE.BufferAttribute(bBirth, 1).setUsage(THREE.DynamicDrawUsage));
  burstGeo.setAttribute('aSeed', new THREE.BufferAttribute(bSeed, 1));
  const burstMat = new THREE.ShaderMaterial({
    vertexShader: BURST_VERT,
    fragmentShader: GLOW_FRAG,
    uniforms: { uTime: { value: 0 }, uProj: { value: 1000 } },
    ...additive,
  });
  const bursts = new THREE.Points(burstGeo, burstMat);
  bursts.frustumCulled = false;
  scene.add(bursts);
  let burstSlot = 0;
  function spawnBurst(it) {
    const base = burstSlot * PER;
    burstSlot = (burstSlot + 1) % BURSTS;
    for (let j = 0; j < PER; j++) {
      const a = rnd() * TAU;
      const fwd = (rnd() - 0.35) * 0.9;
      tmp.copy(it.side).multiplyScalar(Math.cos(a)).addScaledVector(it.up, Math.sin(a)).addScaledVector(it.tangent, fwd).normalize();
      tmp.toArray(bDir, (base + j) * 3);
      it.pos.toArray(bPos, (base + j) * 3);
      it.color.toArray(bColor, (base + j) * 3);
      bBirth[base + j] = time + rnd() * 0.08;
    }
    for (const name of ['position', 'aDir', 'aColor', 'aBirth']) burstGeo.attributes[name].needsUpdate = true;
  }

  // ── Post-processing ───────────────────────────────────────────────────
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  // Additive lines stack up to very large values where many of them overlap
  // (looking down the trunk). Clamp before the bloom so that spot glows
  // instead of flooding the frame.
  composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null }, uMax: { value: 1.35 } }, vertexShader: PASS_VERT, fragmentShader: CLAMP_FRAG }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.66, 0.62, 0.1);
  composer.addPass(bloom);
  const grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } }, vertexShader: PASS_VERT, fragmentShader: GRADE_FRAG });
  composer.addPass(grade);
  composer.addPass(new OutputPass());

  // ── Labels (DOM, positioned from 3D) ──────────────────────────────────
  const escText = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/`/g, '');
  const makeLabel = (html, color, onClick, cls = '') => {
    const el = document.createElement('button');
    el.className = `node-label ${cls}`.trim();
    el.type = 'button';
    el.tabIndex = -1;
    el.style.setProperty('--c', color);
    el.innerHTML = html;
    if (onClick) el.addEventListener('click', onClick);
    labelsEl?.appendChild(el);
    return { el, shown: false };
  };
  const labels = items.map((it, i) =>
    makeLabel(
      `<i></i><span>${escText(repos[it.pr.repoIndex].short)}</span><b>#${it.pr.number}</b><q>${escText(it.pr.headline)}</q>`,
      repos[it.pr.repoIndex].color,
      () => onSelect?.(i),
    ),
  );
  const openLabels = openItems.map((o) =>
    makeLabel(`<i></i><span>${escText(o.pr.short)}</span><b>#${o.pr.number}</b><em>in review</em>`, o.pr.color, () => window.open(o.pr.url, '_blank', 'noopener'), 'open'),
  );

  // ── State ─────────────────────────────────────────────────────────────
  const state = { heroT: 0, f: 0, back: 0, active: -1, highlight: -1, hover: -1 };
  let u = L.start;
  let uTarget = L.start;
  let blendA = 0;
  let blendB = 0;
  let lit = 1;
  let labelAlpha = 0;
  let speed = 0;
  let width = 1;
  let height = 1;
  let aspect = 1;
  let baseFov = 52;
  let time = 0;
  let running = false;
  let raf = 0;
  let last = 0;
  let quality = 2;
  let slow = 0;
  let frames = 0;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0, px: -1, py: -1, free: false };

  const posH = new THREE.Vector3();
  const posF = new THREE.Vector3();
  const posB = new THREE.Vector3();
  const quatH = new THREE.Quaternion();
  const quatF = new THREE.Quaternion();
  const quatB = new THREE.Quaternion();
  const look = new THREE.Vector3();
  const rig = new THREE.Camera(); // a camera, so lookAt() aims -Z at the target
  const proj = new THREE.Vector3();

  function pose(pos, quat, eye, at) {
    rig.position.copy(eye);
    rig.up.copy(WORLD_UP);
    rig.lookAt(at);
    pos.copy(eye);
    quat.copy(rig.quaternion);
  }

  // Scroll position -> where the flight is and how the poses blend.
  function derive() {
    const { heroT, f } = state;
    const anchor = (j) => (j <= 0 ? L.start : j > N ? L.end : L.um[j - 1]);
    const j0 = Math.floor(f);
    uTarget = anchor(j0) + (anchor(j0 + 1) - anchor(j0)) * (f - j0);
    blendA = smooth(0, 1, heroT * 0.28 + clamp(f / 0.85) * 0.72);
    blendB = smooth(N + 0.25, N + 1, f);
    lit = f <= 0 ? 1 : Math.max(1 - smooth(0, 0.6, f), smooth(N + 0.15, N + 0.85, f));
    labelAlpha = smooth(0.45, 0.95, f) * (1 - smooth(N + 0.15, N + 0.6, f));
  }

  function updateCamera(dt) {
    const portrait = aspect < 0.9;

    // hero: an establishing shot from beside the start of the line, so the
    // first branches sweep past on the right and the rest recede behind the type
    trunkPoint(L.start, posH);
    posH.x += portrait ? -2.5 : -9;
    posH.y += (portrait ? 5 : 3.2) + Math.sin(time * 0.21) * 0.18;
    posH.z += portrait ? 13 : 2;
    trunkPoint(L.start + 40, look);
    look.x += portrait ? 0 : -4;
    look.y += portrait ? 6 : 2.4;
    pose(posH, quatH, posH, look);

    // follow: beside the trunk on the left, looking ahead and across it, so
    // the focused merge sits right of centre and the branches fan behind it
    const backOff = portrait ? 12 : 11;
    frame(u - backOff, T, S, U);
    trunkPoint(u - backOff, posF);
    posF.addScaledVector(U, portrait ? 5.2 : 2.6).addScaledVector(S, portrait ? -2.4 : -5);
    frame(u + 14, T, S, U);
    trunkPoint(u + (portrait ? 9 : 14), look);
    look.addScaledVector(S, portrait ? 0 : -0.5).addScaledVector(U, portrait ? 0 : -1.6);
    if (portrait) look.y -= 5.5; // lift the graph into the top half, above the card
    pose(posF, quatF, posF, look);

    // look back: drifting home over everything that was merged, with the
    // branches still in review in the foreground
    const uB = L.back0 - state.back * L.length * 0.5;
    frame(uB, T, S, U);
    trunkPoint(uB, posB);
    posB.addScaledVector(U, 4.8 + Math.sin(time * 0.13) * 0.3).addScaledVector(S, 6.6);
    trunkPoint(uB - 25, look);
    look.addScaledVector(S, -1.2);
    pose(posB, quatB, posB, look);

    camera.position.copy(posH).lerp(posF, blendA).lerp(posB, blendB);
    camera.quaternion.copy(quatH).slerp(quatF, blendA).slerp(quatB, blendB);

    // pointer parallax
    pointer.sx = damp(pointer.sx, pointer.x, 3, dt);
    pointer.sy = damp(pointer.sy, pointer.y, 3, dt);
    camera.translateX(pointer.sx * 0.35);
    camera.translateY(pointer.sy * -0.22);

    // the lens opens a little with speed
    const fov = baseFov + clamp(speed * 0.16, 0, 7) * blendA * (1 - blendB);
    if (Math.abs(fov - camera.fov) > 0.02) {
      camera.fov = damp(camera.fov, fov, 6, dt);
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    sky.position.copy(camera.position);
  }

  function updateItems(dt) {
    const anyHighlight = state.highlight >= 0;
    const hovering = state.hover >= 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      // a branch lights up along its length as the focus travels from its fork to its merge
      const flightGrow = clamp((u - it.uf + 0.4) / (it.um - it.uf + 0.4));
      it.grow = damp(it.grow, Math.max(flightGrow, lit), 7, dt);
      const merged = it.grow > 0.985;

      if (flightGrow >= 1 && !it.passed && lit < 0.5 && frames > 30) {
        it.pulse = 1;
        spawnBurst(it);
      }
      it.passed = flightGrow >= 1;
      it.pulse = Math.max(0, it.pulse - dt * 1.15);

      const isActive = i === state.active;
      let want = isActive ? 1.5 : 1;
      if (anyHighlight) want = it.pr.repoIndex === state.highlight ? 1.7 : 0.16;
      else if (hovering) want = i === state.hover ? 2 : isActive ? 1.2 : 0.5;
      it.boost = damp(it.boost, want, 8, dt);

      // the travelling light: rides the growing tip, then loops fork -> merge
      let t = -1;
      let size = 0;
      if (merged) {
        t = (time * it.speed + it.seed) % 1;
        size = 0.13 * Math.min(it.boost, 1.6) * smooth(0, 0.06, t) * (1 - smooth(0.94, 1, t));
      } else if (it.grow > 0.02) {
        t = it.grow;
        size = 0.2;
      }
      it.mat.uniforms.uGrow.value = it.grow;
      it.mat.uniforms.uBoost.value = it.boost;
      it.mat.uniforms.uComet.value = merged ? t : -1;
      if (t >= 0) it.curve.getPointAt(t, tmp).toArray(glowPos, i * 3);
      glowSize[i] = size;

      it.nodeMat.opacity = (merged ? 1 : 0.14) * Math.min(it.boost, 1.4);
      it.node.scale.setScalar(it.nodeR * (1 + it.pulse * 0.9 + (isActive ? 0.25 + Math.sin(time * 3) * 0.08 : 0)));

      const spread = 1 - it.pulse;
      it.ring.scale.setScalar(it.ringR * (1 + (it.pulse > 0 ? spread * 2.6 : 0) + (isActive ? 0.18 : 0)));
      const ringBase = merged ? (isActive || lit > 0.5 ? 0.85 : 0.34) : 0.1;
      it.ringLevel = damp(it.ringLevel ?? ringBase, ringBase, 5, dt);
      it.ringMat.opacity = Math.max(it.ringLevel, it.pulse * 0.9) * Math.min(it.boost, 1.3);
    }

    // commit dots follow the state of their branch
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      const it = items[d.item];
      dotColor.copy(d.color).multiplyScalar((it.grow >= d.t ? 1 : 0.1) * Math.min(it.boost, 1.4));
      dotMesh.setColorAt(i, dotColor);
    }
    if (dotMesh.instanceColor) dotMesh.instanceColor.needsUpdate = true;

    // open branches show in the hero and again as the flight reaches the present
    const openShow = Math.max(lit, smooth(N - 3, N - 0.5, state.f)) * (anyHighlight ? 0.25 : 1);
    openItems.forEach((o, k) => {
      o.mat.uniforms.uShow.value = openShow;
      o.mat.uniforms.uTime.value = time;
      glowSize[items.length + k] = openShow * (0.15 + 0.07 * Math.sin(time * 2.2 + o.seed * TAU));
    });
    glowGeo.attributes.position.needsUpdate = true;
    glowGeo.attributes.aSize.needsUpdate = true;

    // month labels fade in at reading distance
    for (const g of gates) {
      const dist = g.sprite.position.distanceTo(camera.position);
      g.sprite.material.opacity = smooth(4, 10, dist) * (1 - smooth(38, 70, dist)) * 0.5 * (anyHighlight ? 0.3 : 1);
    }

    // the sky takes on the colour of the project in focus
    tintTarget.copy(state.active >= 0 ? items[state.active].color : anyHighlight ? repoColors[state.highlight] : WARM);
    skyMat.uniforms.uTint.value.lerp(tintTarget, 1 - Math.exp(-dt * 1.6));
  }

  function place(lb, pos, alpha, extra) {
    let on = false;
    if (alpha > 0.03) {
      proj.copy(pos).project(camera);
      if (proj.z < 1 && Math.abs(proj.x) < 1.05 && Math.abs(proj.y) < 1.05) {
        on = true;
        const x = (proj.x * 0.5 + 0.5) * width;
        const y = (-proj.y * 0.5 + 0.5) * height;
        lb.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        lb.el.style.opacity = alpha.toFixed(2);
        // near the right edge the label sits to the left of its point
        const flip = x > width - 330;
        if (flip !== lb.flip) lb.el.classList.toggle('flip', (lb.flip = flip));
      }
    }
    if (on !== lb.shown) {
      lb.shown = on;
      lb.el.classList.toggle('on', on);
    }
    if (on) extra?.(lb.el);
  }

  function updateLabels() {
    // which merge is under the pointer (only where nothing else is in the way)
    let hover = -1;
    if (pointer.free && blendB < 0.5) {
      let best = 42 * 42;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        proj.copy(it.pos).project(camera);
        if (proj.z >= 1 || Math.abs(proj.x) > 1 || Math.abs(proj.y) > 1) continue;
        const dx = (proj.x * 0.5 + 0.5) * width - pointer.px;
        const dy = (-proj.y * 0.5 + 0.5) * height - pointer.py;
        const d2 = dx * dx + dy * dy;
        if (d2 < best) {
          best = d2;
          hover = i;
        }
      }
    }
    if (hover !== state.hover) {
      state.hover = hover;
      onHover?.(hover);
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const ahead = it.um - u;
      let alpha = 0;
      if (i === hover) alpha = 1;
      else if (labelAlpha > 0.02 && ahead > -3.5 && ahead < 15) alpha = labelAlpha * smooth(-3.5, -1, ahead) * (1 - smooth(8, 15, ahead)) * (hover >= 0 ? 0.45 : 1);
      place(labels[i], it.labelPos, alpha, (el) => {
        el.classList.toggle('active', i === state.active);
        el.classList.toggle('hover', i === hover);
      });
    }
    const openAlpha = smooth(N - 1, N + 0.3, state.f) * (1 - smooth(0, 0.07, state.back));
    openItems.forEach((o, k) => place(openLabels[k], o.labelPos, openAlpha));
  }

  function render(now) {
    const dt = Math.min((now - last) / 1000 || 0.016, 0.05);
    last = now;
    time += dt;
    frames += 1;
    derive();
    const before = u;
    u = damp(u, uTarget, 5.5, dt);
    speed = damp(speed, Math.abs(u - before) / dt, 6, dt);

    trunkMat.uniforms.uTime.value = time;
    trunkMat.uniforms.uFocus.value = (u - trunkU0) / (trunkU1 - trunkU0);
    dustMat.uniforms.uTime.value = time;
    skyMat.uniforms.uTime.value = time;
    burstMat.uniforms.uTime.value = time;
    grade.uniforms.uTime.value = time;

    updateCamera(dt);
    updateItems(dt);
    updateLabels();
    composer.render(dt);

    // step the quality down if the device cannot hold the frame rate
    if (running && frames > 90 && quality > 0) {
      slow = dt > 0.034 ? slow + 1 : Math.max(0, slow - 2);
      if (slow > 80) {
        quality -= 1;
        slow = 0;
        resize();
      }
    }
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    render(now);
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    aspect = width / height;
    const small = Math.min(width, height) < 700;
    const cap = [1, 1.35, small ? 1.5 : 1.75][quality];
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(dpr);
    composer.setSize(width, height);
    camera.aspect = aspect;
    baseFov = aspect < 0.9 ? 64 : 52;
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
    const projScale = (height * dpr) / (2 * Math.tan((baseFov * Math.PI) / 360));
    dustMat.uniforms.uPx.value = height * dpr * 0.014;
    glowMat.uniforms.uProj.value = projScale;
    burstMat.uniforms.uProj.value = projScale;
    skyMat.uniforms.uDetail.value = quality > 0 ? 1 : 0;
    bloom.strength = small ? 0.52 : 0.66;
  }

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (running) start();
  });
  resize();

  function start() {
    running = true;
    cancelAnimationFrame(raf);
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }
  function stop() {
    cancelAnimationFrame(raf);
  }

  return {
    stops: N,
    state,
    debug: { renderer, composer, bloom, scene, camera, items, openItems, skyMat },
    start,
    pause() {
      running = false;
      stop();
    },
    /** Draw one frame without starting the loop (reduced-motion mode). */
    still() {
      derive();
      u = uTarget;
      render(performance.now());
    },
    setScroll(heroT, f, back) {
      state.heroT = heroT;
      state.f = f;
      state.back = back;
    },
    setActive(index) {
      state.active = index;
    },
    highlightRepo(index) {
      state.highlight = index;
    },
    /** Pointer in CSS pixels; free = nothing interactive is under it. */
    setPointer(px, py, free) {
      pointer.px = px;
      pointer.py = py;
      pointer.free = free;
      pointer.x = (px / width) * 2 - 1;
      pointer.y = (py / height) * 2 - 1;
    },
  };
}
