// The merge line: a 3D git graph built from real pull request data.
//
//   trunk            = the upstream main branch, running into the distance
//   one branch per PR, forking off and merging back at its merge date
//   branch length    = days the PR was open
//   distance from trunk = size of the diff (log scale)
//   dots on a branch = commits
//   colour           = project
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

/** Where each merge sits along the trunk. Shared with the scroll logic. */
export function computeLayout(prs) {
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
  return { um, start: (um[0] ?? 16) - 11, end: last + 7, length: last + 20 };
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

// A branch leaves the trunk, runs parallel to it, and merges back.
class BranchCurve extends THREE.Curve {
  constructor(uFork, uMerge, radius, theta) {
    super();
    Object.assign(this, { uFork, uMerge, radius, theta });
    this.T = new THREE.Vector3();
    this.S = new THREE.Vector3();
    this.U = new THREE.Vector3();
  }
  getPoint(t, target = new THREE.Vector3()) {
    const u = this.uFork + (this.uMerge - this.uFork) * t;
    const rise = smooth(0, 0.26, t) * (1 - smooth(0.74, 1, t));
    const th = this.theta + (t - 0.5) * 0.55;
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
  uniform float uTime;
  uniform float uSeed;
  uniform float uFog;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    float lit = 1.0 - smoothstep(uGrow - 0.035, uGrow + 0.004, vUv.x);
    float head = (1.0 - smoothstep(0.0, 0.05, abs(vUv.x - uGrow))) * step(0.004, uGrow) * step(uGrow, 0.996);
    float spark = smoothstep(0.975, 1.0, fract(vUv.x * 0.9 - uTime * 0.11 + uSeed));
    vec3 ghost = mix(uColor, vec3(0.62, 0.66, 0.74), 0.55) * 0.085;
    vec3 col = ghost + uColor * lit * (0.95 + spark * 1.8) + vec3(1.0, 0.96, 0.9) * head * 1.8;
    float fog = exp(-vDepth * uFog);
    gl_FragColor = vec4(col * uBoost * fog, 1.0);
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

export function createScene({ canvas, prs, repos, labelsEl, onSelect }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x08090b, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 600);
  const L = computeLayout(prs);
  const FOG = 0.0125;

  // ── Trunk ─────────────────────────────────────────────────────────────
  const trunkU0 = -40;
  const trunkU1 = L.length + 90;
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
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  scene.add(new THREE.Mesh(new THREE.TubeGeometry(new TrunkCurve(trunkU0, trunkU1), 1400, 0.05, 8), trunkMat));

  // ── Branches, merge nodes, commit dots ────────────────────────────────
  // Branch angles fan around the side of the trunk facing away from the camera,
  // leaving the sector the camera sits in empty.
  const ARC = (250 * Math.PI) / 180;
  const ARC_START = (152 * Math.PI) / 180 + (TAU - ARC) / 2;
  const JITTER = [0, 0.22, -0.22, 0.44, -0.44];
  const perRepo = new Map();

  const nodeGeo = new THREE.IcosahedronGeometry(1, 3);
  const ringGeo = new THREE.TorusGeometry(1, 0.022, 8, 72);
  const T = new THREE.Vector3();
  const S = new THREE.Vector3();
  const U = new THREE.Vector3();
  const Z = new THREE.Vector3(0, 0, 1);
  const dots = [];

  const items = prs.map((p, i) => {
    const repo = repos[p.repoIndex];
    const color = new THREE.Color(repo.color);
    const k = perRepo.get(p.repoIndex) ?? 0;
    perRepo.set(p.repoIndex, k + 1);

    const size = p.additions + p.deletions;
    const lg = Math.log10(1 + size);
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
        uTime: { value: 0 },
        uSeed: { value: (i * 0.618) % 1 },
        uFog: { value: FOG },
      },
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.042, 6), mat);
    scene.add(tube);

    // merge node on the trunk, with a ring the trunk passes through
    const pos = trunkPoint(um);
    frame(um, T, S, U);
    const nodeMat = new THREE.MeshBasicMaterial({ color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const node = new THREE.Mesh(nodeGeo, nodeMat);
    const nodeR = 0.085 + 0.03 * lg;
    node.position.copy(pos);
    node.scale.setScalar(nodeR);
    scene.add(node);

    const ringMat = new THREE.MeshBasicMaterial({ color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(pos);
    ring.quaternion.setFromUnitVectors(Z, T);
    const ringR = 0.34 + 0.07 * lg;
    ring.scale.setScalar(ringR);
    scene.add(ring);

    // commit dots along the parallel run of the branch
    const n = Math.min(p.commits, 9);
    for (let c = 0; c < n; c++) {
      const t = 0.3 + (0.4 * (c + 0.5)) / n;
      dots.push({ pos: curve.getPoint(t), color, item: i, t });
    }

    return {
      pr: p, um, uf, radius, color, mat, nodeMat, ringMat, node, ring, nodeR, ringR,
      labelPos: pos.clone().addScaledVector(U, -0.75),
      grow: 1, boost: 1, pulse: 0, passed: false,
    };
  });

  const dotGeo = new THREE.SphereGeometry(0.052, 8, 6);
  const dotMat = new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const dotMesh = new THREE.InstancedMesh(dotGeo, dotMat, Math.max(dots.length, 1));
  const m4 = new THREE.Matrix4();
  const dotColor = new THREE.Color();
  dots.forEach((d, i) => {
    m4.makeTranslation(d.pos.x, d.pos.y, d.pos.z);
    dotMesh.setMatrixAt(i, m4);
    dotMesh.setColorAt(i, d.color);
  });
  dotMesh.count = dots.length;
  scene.add(dotMesh);

  // ── Dust ──────────────────────────────────────────────────────────────
  const DUST = 2600;
  const dustPos = new Float32Array(DUST * 3);
  const dustSeed = new Float32Array(DUST);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const tmp = new THREE.Vector3();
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
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  // ── Post-processing ───────────────────────────────────────────────────
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  // Additive lines stack up to very large values where many of them overlap
  // (looking down the trunk). Clamp before the bloom so that spot glows
  // instead of flooding the frame.
  composer.addPass(
    new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uMax: { value: 1.35 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'uniform sampler2D tDiffuse; uniform float uMax; varying vec2 vUv; void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float m = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * (m > uMax ? uMax / m : 1.0), 1.0); }',
    }),
  );
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.62, 0.6, 0.06);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ── Node labels (DOM, positioned from 3D) ─────────────────────────────
  const labels = items.map((it, i) => {
    const el = document.createElement('button');
    el.className = 'node-label';
    el.type = 'button';
    el.tabIndex = -1;
    el.style.setProperty('--c', repos[it.pr.repoIndex].color);
    el.innerHTML = `<i></i><span>${repos[it.pr.repoIndex].short}</span><b>#${it.pr.number}</b>`;
    el.addEventListener('click', () => onSelect?.(i));
    labelsEl?.appendChild(el);
    return { el, shown: false };
  });

  // ── State driven from outside ─────────────────────────────────────────
  const state = {
    uTarget: L.start, // where on the trunk the flight is focused
    a: 0, // hero -> follow blend
    b: 0, // follow -> look-back blend
    back: 0, // 0..1 progress of the look-back dolly
    lit: 1, // 1 = everything lit (hero), 0 = lit only up to the focus (flight)
    active: -1,
    highlight: -1,
    labels: 0, // label opacity
  };
  let u = L.start;
  let width = 1;
  let height = 1;
  let aspect = 1;
  let time = 0;
  let running = false;
  let raf = 0;
  let last = 0;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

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

  function updateCamera() {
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

    // look back: drifting home over everything that was merged
    const uB = L.end + 7 - state.back * L.length * 0.5;
    frame(uB, T, S, U);
    trunkPoint(uB, posB);
    posB.addScaledVector(U, 5.4 + Math.sin(time * 0.13) * 0.3).addScaledVector(S, 7.2);
    trunkPoint(uB - 32, look);
    pose(posB, quatB, posB, look);

    camera.position.copy(posH).lerp(posF, state.a).lerp(posB, state.b);
    camera.quaternion.copy(quatH).slerp(quatF, state.a).slerp(quatB, state.b);

    // pointer parallax
    pointer.sx = damp(pointer.sx, pointer.x, 3, 0.016);
    pointer.sy = damp(pointer.sy, pointer.y, 3, 0.016);
    camera.translateX(pointer.sx * 0.35);
    camera.translateY(pointer.sy * -0.22);
    camera.updateMatrixWorld();
  }

  function updateItems(dt) {
    const anyHighlight = state.highlight >= 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      // a branch lights up along its length as the focus travels from its fork to its merge
      const flightGrow = clamp((u - it.uf + 0.4) / (it.um - it.uf + 0.4));
      it.grow = damp(it.grow, Math.max(flightGrow, state.lit), 7, dt);
      const merged = it.grow > 0.985;

      if (flightGrow >= 1 && !it.passed && state.lit < 0.5) it.pulse = 1;
      it.passed = flightGrow >= 1;
      it.pulse = Math.max(0, it.pulse - dt * 1.15);

      const isActive = i === state.active;
      const wantBoost = anyHighlight ? (it.pr.repoIndex === state.highlight ? 1.7 : 0.16) : isActive ? 1.5 : 1;
      it.boost = damp(it.boost, wantBoost, 8, dt);

      it.mat.uniforms.uGrow.value = it.grow;
      it.mat.uniforms.uBoost.value = it.boost;
      it.mat.uniforms.uTime.value = time;

      const nodeLevel = (merged ? 1 : 0.14) * Math.min(it.boost, 1.4);
      it.nodeMat.opacity = nodeLevel;
      it.node.scale.setScalar(it.nodeR * (1 + it.pulse * 0.9 + (isActive ? 0.25 + Math.sin(time * 3) * 0.08 : 0)));

      const pulse = 1 - it.pulse;
      it.ring.scale.setScalar(it.ringR * (1 + (it.pulse > 0 ? pulse * 2.6 : 0) + (isActive ? 0.18 : 0)));
      const ringBase = merged ? (isActive || state.lit > 0.5 ? 0.85 : 0.34) : 0.1;
      it.ringLevel = damp(it.ringLevel ?? ringBase, ringBase, 5, dt);
      it.ringMat.opacity = Math.max(it.ringLevel, it.pulse * 0.9) * Math.min(it.boost, 1.3);
    }

    // commit dots follow the state of their branch
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      const it = items[d.item];
      const on = it.grow >= d.t ? 1 : 0.1;
      dotColor.copy(d.color).multiplyScalar(on * Math.min(it.boost, 1.4));
      dotMesh.setColorAt(i, dotColor);
    }
    if (dotMesh.instanceColor) dotMesh.instanceColor.needsUpdate = true;
  }

  function updateLabels() {
    const show = state.labels > 0.02;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const lb = labels[i];
      const ahead = it.um - u;
      let alpha = 0;
      if (show && ahead > -3.5 && ahead < 15) {
        proj.copy(it.labelPos).project(camera);
        if (proj.z < 1 && Math.abs(proj.x) < 1.05 && Math.abs(proj.y) < 1.05) {
          alpha = state.labels * smooth(-3.5, -1, ahead) * (1 - smooth(8, 15, ahead));
          const x = (proj.x * 0.5 + 0.5) * width;
          const y = (-proj.y * 0.5 + 0.5) * height;
          lb.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        }
      }
      const on = alpha > 0.03;
      if (on !== lb.shown) {
        lb.shown = on;
        lb.el.classList.toggle('on', on);
      }
      if (on) {
        lb.el.style.opacity = alpha.toFixed(2);
        lb.el.classList.toggle('active', i === state.active);
      }
    }
  }

  function render(now) {
    const dt = Math.min((now - last) / 1000 || 0.016, 0.05);
    last = now;
    time += dt;
    u = damp(u, state.uTarget, 5.5, dt);

    trunkMat.uniforms.uTime.value = time;
    trunkMat.uniforms.uFocus.value = (u - trunkU0) / (trunkU1 - trunkU0);
    dustMat.uniforms.uTime.value = time;

    updateItems(dt);
    updateCamera();
    updateLabels();
    composer.render(dt);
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
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(dpr);
    composer.setSize(width, height);
    camera.aspect = aspect;
    camera.fov = aspect < 0.9 ? 64 : 52;
    camera.updateProjectionMatrix();
    dustMat.uniforms.uPx.value = height * dpr * 0.014;
    bloom.strength = small ? 0.5 : 0.62;
  }

  window.addEventListener('resize', resize);
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      pointer.x = (e.clientX / width) * 2 - 1;
      pointer.y = (e.clientY / height) * 2 - 1;
    },
    { passive: true },
  );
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
    layout: L,
    state,
    debug: { renderer, composer, bloom, scene, camera, dust, items, trunkMat },
    start,
    pause() {
      running = false;
      stop();
    },
    /** Draw one frame without starting the loop (reduced-motion mode). */
    still() {
      u = state.uTarget;
      render(performance.now());
    },
    highlightRepo(index) {
      state.highlight = index;
    },
  };
}
