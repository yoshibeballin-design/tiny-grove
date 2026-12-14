import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import * as M from './models.js';

// ---- Your models: a .glb/.gltf path, or null for the procedural placeholder.
// height: auto-scale to this many metres (null keeps the file's real-world size, right for scans).
// split: the file is a pack of separate models; each becomes its own variant.
// Scans in assets/ are CC0 from polyhaven.com.
const MODELS = {
  robot: { url: 'flybot.glb', height: 0.2 },
  oak:   { url: null, height: 15 },
  fern:  { url: 'assets/fern_02/fern_02.gltf', height: null, split: true, translucent: true },
  rock:  { url: 'assets/rock_moss_set_01/rock_moss_set_01.gltf', height: null, split: true },
  log:   { url: 'assets/dead_tree_trunk/dead_tree_trunk.gltf', height: null },
  stump: { url: 'assets/tree_stump_01/tree_stump_01.gltf', height: null },
};
const ROBOT_YAW = 0;   // radians; change if the robot flies backwards/sideways
const GROWTH = 1;      // real-time growth multiplier (1 = the minutes listed in SPECIES)
const WORLD = 700, WATER = -4.5, CANOPY = 12;

// Terrain height: same formula in JS and GLSL so grass/water/robot all agree.
const H = (x, z) => Math.sin(x * 0.021) * Math.cos(z * 0.017) * 5 + Math.sin((x + z) * 0.045) * 1.6 + Math.cos(x * 0.09 - z * 0.07) * 0.5;
const HGLSL = `float H(vec2 p){return sin(p.x*0.021)*cos(p.y*0.017)*5.0+sin((p.x+p.y)*0.045)*1.6+cos(p.x*0.09-p.y*0.07)*0.5;}`;
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const R = mulberry32(1234); // world generation is seeded so saved plants stay out of tree trunks between visits

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const labels = new CSS2DRenderer();
Object.assign(labels.domElement.style, { position: 'fixed', top: 0, left: 0, pointerEvents: 'none' });
document.body.appendChild(labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.02, 140);
const U = { time: { value: 0 }, sunView: { value: new THREE.Vector3() } };
const FOG = new THREE.Color(0x26342b);
scene.fog = new THREE.FogExp2(FOG, 0.028);
scene.background = FOG;

const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(28), THREE.MathUtils.degToRad(210));
{ // sky only feeds reflections; the canopy hides it
  const sky = new Sky(); sky.scale.setScalar(1000);
  const su = sky.material.uniforms; su.turbidity.value = 8; su.rayleigh.value = 2; su.sunPosition.value.copy(sunDir);
  const env = new THREE.Scene(); env.add(sky);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(env).texture;
  scene.environmentIntensity = 0.25;
}
scene.add(new THREE.HemisphereLight(0x8fa89a, 0x1c150d, 0.55));
const sunL = new THREE.DirectionalLight(0xffdcaa, 5);
sunL.castShadow = true;
sunL.shadow.mapSize.set(4096, 4096);
Object.assign(sunL.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, near: 1, far: 300 });
sunL.shadow.bias = -0.0005; sunL.shadow.normalBias = 0.05;
scene.add(sunL, sunL.target);

// ---------------------------------------------------------------- canvas textures
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h, mulberry32(w * 7 + h));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
const glowTex = canvasTex(64, 64, (g, w) => {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
});

// ---------------------------------------------------------------- clearings: where sunbeams reach the floor
const sunOff = new THREE.Vector2(sunDir.x, sunDir.z).multiplyScalar(CANOPY / sunDir.y); // the canopy gap sits up-sun of its light spot
const spots = [{ x: 7, z: -7, r: 7 }];
while (spots.length < 63) {
  const x = (R() - 0.5) * WORLD * 0.9, z = (R() - 0.5) * WORLD * 0.9;
  if (H(x, z) > WATER + 1) spots.push({ x, z, r: 4 + R() * 4 });
}
const elderSpot = (() => { for (let a = 0.8; ; a += 0.15) { const x = Math.cos(a) * 110, z = Math.sin(a) * 110; if (H(x, z) > WATER + 2) return { x, z, r: 13 }; } })();
spots.push(elderSpot);
const elderPos = new THREE.Vector3(elderSpot.x - sunOff.x / sunOff.length() * 17, 0, elderSpot.z - sunOff.y / sunOff.length() * 17);
elderPos.y = H(elderPos.x, elderPos.z);
const inSpot = (x, z, pad = 0) => spots.find(c => Math.hypot(x - c.x, z - c.z) < c.r * 0.8 + pad);
const nearGap = (x, z, pad) => spots.some(c => Math.hypot(x - c.x - sunOff.x, z - c.z - sunOff.y) < c.r + pad);

// ---------------------------------------------------------------- terrain
{
  const g = new THREE.PlaneGeometry(WORLD, WORLD, 280, 280).rotateX(-Math.PI / 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = H(x, z), n = Math.sin(x * 0.07) * Math.sin(z * 0.06) * 0.5 + 0.5;
    p.setY(i, h);
    if (h < WATER + 0.6) c.setRGB(0.45, 0.42, 0.38); else c.setRGB(0.75 - n * 0.2, 0.8 + n * 0.2, 0.6);
    c.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const terrain = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: M.groundTex, normalMap: M.groundNormal, roughnessMap: M.groundRough, normalScale: new THREE.Vector2(1.2, 1.2) }));
  terrain.receiveShadow = true;
  scene.add(terrain);
}

// ---------------------------------------------------------------- undergrowth (GPU-wrapped field around the robot, lit by sunbeams)
const GRASS_SIZE = 70, GRASS_N = 200000;
const grassMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, fog: true,
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 }, uPlayer: { value: new THREE.Vector3() }, uSun: { value: sunDir },
    uSpots: { value: spots.map(s => new THREE.Vector3(s.x, s.z, s.r)) },
  }]),
  vertexShader: `
    uniform float uTime; uniform vec3 uPlayer; uniform vec3 uSpots[64];
    attribute vec4 aOff;
    varying float vT; varying vec3 vCol; varying vec3 vW; varying float vLit;
    #include <common>
    #include <fog_pars_vertex>
    ${HGLSL}
    void main(){
      const float S = ${GRASS_SIZE.toFixed(1)};
      vec2 rel = mod(aOff.xy - uPlayer.xz + S*0.5, S) - S*0.5;
      vec2 wp = uPlayer.xz + rel;
      float h = H(wp);
      float lit = 0.0;
      for (int i = 0; i < 64; i++) { vec3 c = uSpots[i]; lit = max(lit, smoothstep(c.z, c.z*0.4, distance(wp, c.xy))); }
      lit *= 0.75 + 0.25*sin(wp.x*2.1 + uTime*0.7)*sin(wp.y*1.9 - uTime*0.5);   // leaf-dapple flicker
      vLit = lit;
      float patchy = smoothstep(-0.2, 0.8, sin(wp.x*0.09)*sin(wp.y*0.083));
      float hgt = (0.15 + aOff.z*0.3) * (0.3 + patchy + lit*0.8) * smoothstep(S*0.5, S*0.32, length(rel));
      hgt *= smoothstep(${(WATER + 0.4).toFixed(2)}, ${(WATER + 1.0).toFixed(2)}, h);
      float c = cos(aOff.w), s = sin(aOff.w);
      vec3 p = position; float t = p.y; p.y *= hgt;
      vec3 r = vec3(p.x*c, p.y, p.x*s);
      float w = sin(uTime*1.1 + wp.x*0.17 + wp.y*0.11)*0.4 + sin(uTime*2.3 + wp.x*0.6)*0.12;
      r += vec3(s, 0.0, -c) * t*t * hgt * (0.15 + aOff.z*0.3);   // natural blade curl
      r.xz += vec2(w, w*0.6) * t*t * hgt * 0.35;
      vec2 away = wp - uPlayer.xz;
      r.xz += normalize(away + 1e-4) * t * max(0.0, 0.5 - length(away)) * 1.2 * step(uPlayer.y - h, 1.6);  // downdraft parts the grass
      vW = vec3(wp.x, h, wp.y) + r;
      vT = t;
      vCol = mix(vec3(0.06,0.13,0.03), vec3(0.2,0.3,0.07), aOff.z);
      vec4 mvPosition = viewMatrix * vec4(vW, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    uniform vec3 uSun;
    varying float vT; varying vec3 vCol; varying vec3 vW; varying float vLit;
    #include <common>
    #include <fog_pars_fragment>
    void main(){
      vec3 col = mix(vCol*0.3, vCol, vT) * (0.6 + vLit*3.5);
      float back = pow(max(dot(normalize(vW - cameraPosition), uSun), 0.0), 6.0);
      col += vec3(0.9,0.8,0.25) * back * vT * vT * vLit * 2.0;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
});
{
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-.011, 0, 0, .011, 0, 0, -.009, .35, 0, .009, .35, 0, -.006, .7, 0, .006, .7, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6]);
  const off = new Float32Array(GRASS_N * 4);
  for (let i = 0; i < GRASS_N; i++) off.set([(Math.random() - .5) * GRASS_SIZE, (Math.random() - .5) * GRASS_SIZE, Math.random(), Math.random() * 6.283], i * 4);
  g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  g.instanceCount = GRASS_N;
  const grass = new THREE.Mesh(g, grassMat);
  grass.frustumCulled = false;
  scene.add(grass);
}

// ---------------------------------------------------------------- light shafts
const shaftMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { uTime: { value: 0 } },
  vertexShader: `
    varying vec2 vUv; varying float vFace; varying float vDist;
    void main(){ vUv = uv; vec4 mv = modelViewMatrix*vec4(position,1.0);
      vFace = abs(dot(normalize(normalMatrix*normal), normalize(-mv.xyz))); vDist = -mv.z;
      gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `
    uniform float uTime; varying vec2 vUv; varying float vFace; varying float vDist;
    void main(){
      float streak = 0.55 + 0.45*sin(vUv.x*6.283*7.0 + uTime*0.15 + sin(vUv.x*31.0 + uTime*0.1)*2.0);
      float a = smoothstep(0.0,0.12,vUv.y) * smoothstep(1.0,0.4,vUv.y) * streak * pow(vFace,1.5) * 0.09;
      a *= exp(-vDist*0.022) * (0.85 + 0.15*sin(uTime*0.4 + vUv.x*3.0));
      gl_FragColor = vec4(vec3(1.0,0.86,0.58)*a, 1.0);
    }`,
});
for (const s of spots) {
  const len = 34, shaft = new THREE.Mesh(new THREE.CylinderGeometry(s.r * 0.75, s.r * 0.6, len, 24, 1, true), shaftMat);
  shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDir);
  shaft.position.set(s.x, H(s.x, s.z), s.z).addScaledVector(sunDir, len / 2 - 1);
  scene.add(shaft);
}

// ---------------------------------------------------------------- water
const waterMat = new THREE.ShaderMaterial({
  transparent: true, fog: true,
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uSun: { value: sunDir } }]),
  vertexShader: `
    varying vec3 vW;
    #include <common>
    #include <fog_pars_vertex>
    void main(){ vW = (modelMatrix*vec4(position,1.0)).xyz; vec4 mvPosition = viewMatrix*vec4(vW,1.0);
      gl_Position = projectionMatrix*mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    uniform float uTime; uniform vec3 uSun; varying vec3 vW;
    #include <common>
    #include <fog_pars_fragment>
    ${HGLSL}
    void main(){
      vec2 p = vW.xz; float t = uTime;
      vec3 n = normalize(vec3(
        sin(p.x*0.8+t*0.6)*0.04 + sin(p.x*2.3-p.y*1.7+t*1.0)*0.02 + sin((p.x+p.y)*11.0-t*2.0)*0.006, 1.0,
        cos(p.y*0.9+t*0.5)*0.04 + cos(p.x*1.9+p.y*2.6-t*0.9)*0.02 + cos((p.x-p.y)*12.0+t*2.2)*0.006));
      vec3 v = normalize(cameraPosition - vW);
      float fr = 0.04 + 0.96*pow(1.0 - max(dot(n,v),0.0), 5.0);
      vec3 r = reflect(-v, n);
      vec3 sky = mix(vec3(0.012,0.02,0.015), vec3(0.05,0.075,0.055), smoothstep(0.0,0.6,r.y));
      vec3 spec = vec3(1.0,0.85,0.6) * pow(max(dot(r,uSun),0.0), 300.0) * 3.0;
      float depth = ${WATER.toFixed(2)} - H(p);
      vec3 base = mix(vec3(0.03,0.04,0.02), vec3(0.004,0.01,0.008), smoothstep(0.0,1.5,depth));
      vec3 col = mix(base, sky, fr) + spec;
      col += vec3(0.06,0.06,0.05) * smoothstep(0.15, 0.0, depth) * (0.5 + 0.5*sin(depth*40.0 - t*1.5));   // thin wet shoreline
      gl_FragColor = vec4(col, smoothstep(0.0, 0.5, depth) * mix(0.75, 0.97, max(smoothstep(0.0,1.5,depth), fr)));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
});
{
  const w = new THREE.Mesh(new THREE.PlaneGeometry(WORLD, WORLD).rotateX(-Math.PI / 2), waterMat);
  w.position.y = WATER; scene.add(w);
}

// ---------------------------------------------------------------- floating motes
const motesMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uTime: { value: 0 }, uPlayer: { value: new THREE.Vector3() } },
  vertexShader: `
    uniform float uTime; uniform vec3 uPlayer; attribute vec4 aSeed; varying float vA;
    ${HGLSL}
    void main(){
      const float S = 50.0;
      vec2 rel = mod(aSeed.xy - uPlayer.xz + S*0.5, S) - S*0.5;
      vec2 wp = uPlayer.xz + rel + vec2(sin(uTime*0.2+aSeed.w*9.0), cos(uTime*0.17+aSeed.w*7.0))*1.5;
      vec3 p = vec3(wp.x, max(H(wp), ${WATER.toFixed(2)}) + 0.3 + aSeed.z*4.0 + sin(uTime*0.5+aSeed.w*20.0)*0.4, wp.y);
      vec4 mv = viewMatrix*vec4(p,1.0);
      vA = pow(0.5+0.5*sin(uTime*1.3+aSeed.w*40.0), 3.0) * smoothstep(S*0.5, S*0.3, length(rel));
      gl_PointSize = (2.0 + aSeed.w*2.5) * 25.0 / -mv.z;
      gl_Position = projectionMatrix*mv;
    }`,
  fragmentShader: `
    varying float vA;
    void main(){ float d = length(gl_PointCoord-0.5); gl_FragColor = vec4(vec3(1.6,2.0,0.7)*vA*smoothstep(0.5,0.0,d), 1.0); }`,
});
{
  const N = 900, g = new THREE.BufferGeometry(), s = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) s.set([(Math.random() - .5) * 50, (Math.random() - .5) * 50, Math.random(), Math.random()], i * 4);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(s, 4));
  const pts = new THREE.Points(g, motesMat); pts.frustumCulled = false; scene.add(pts);
}

// ---------------------------------------------------------------- props
const loader = new GLTFLoader();
// Returns a list of variants; each variant is a list of { geo, mat } parts, base at y=0, centred.
async function loadVariants(cfg, fallback) {
  if (!cfg.url) return fallback ? [fallback()] : [];
  try {
    const root = (await loader.loadAsync(cfg.url)).scene;
    root.updateMatrixWorld(true);
    const meshes = []; root.traverse(o => { if (o.isMesh) meshes.push(o); });
    const groups = cfg.split ? meshes.map(m => [m]) : [meshes];
    return groups.map(ms => {
      const geos = ms.map(o => o.geometry.clone().applyMatrix4(o.matrixWorld)), box = new THREE.Box3();
      geos.forEach(g => { g.computeBoundingBox(); box.union(g.boundingBox); });
      const s = cfg.height ? cfg.height / (box.max.y - box.min.y) : 1;
      return ms.map((o, i) => {
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        if (cfg.translucent) mat.userData.translucent = true;
        return { geo: geos[i].translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2).scale(s, s, s), mat };
      });
    });
  } catch (e) { console.warn('model failed, using placeholder:', cfg.url, e); return fallback ? [fallback()] : []; }
}
// Spreads instances across the variants.
function placeVariants(variants, mats, colors, wind, shadow) {
  variants.forEach((parts, v) => {
    const idx = mats.map((_, i) => i).filter(i => i % variants.length === v);
    makeProps(parts, idx.map(i => mats[i]), colors && idx.map(i => colors[i]), wind, shadow);
  });
}
const std = o => new THREE.MeshStandardMaterial(o);
const UP = new THREE.Vector3(0, 1, 0);
const { oakParts, fernParts: procFern, rockParts: procRock } = M;

// Wind sway for instanced props, plus light glowing through leaves when you look toward the sun.
function windify(mat, k) {
  const lit = !!mat.userData.translucent;
  mat.onBeforeCompile = s => {
    s.uniforms.uTime = U.time; s.uniforms.uSunView = U.sunView;
    if (k) s.vertexShader = 'uniform float uTime;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
      float sw = sin(uTime*0.9 + ip.x*0.13 + ip.z*0.09) + 0.4*sin(uTime*2.1 + ip.x*0.5);
      float hh = max(transformed.y, 0.0);
      transformed.xz += vec2(sw, sw*0.6) * ${k.toFixed(6)} * hh*hh;`);
    if (lit) s.fragmentShader = 'uniform vec3 uSunView;\n' + s.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
      gl_FragColor.rgb += diffuseColor.rgb * vec3(1.0,0.85,0.45) * pow(max(dot(normalize(-vViewPosition), uSunView), 0.0), 4.0) * 1.6;`);
  };
  mat.customProgramCacheKey = () => 'p' + k + lit;
}
// Splits instances into world cells so off-screen / far cells get culled.
function makeProps(parts, mats, colors, wind, shadow, cell = 100) {
  const ps = parts.map(p => { const mat = p.mat.clone(); if (wind || mat.userData.translucent) windify(mat, wind); return { ...p, mat }; });
  const groups = new Map();
  mats.forEach((m, i) => { const k = Math.floor(m.elements[12] / cell) + ',' + Math.floor(m.elements[14] / cell); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
  for (const idx of groups.values()) for (const p of ps) {
    const m = new THREE.InstancedMesh(p.geo, p.mat, idx.length);
    idx.forEach((j, i) => { m.setMatrixAt(i, mats[j]); if (p.tint && colors) m.setColorAt(i, colors[j]); });
    m.castShadow = shadow; m.receiveShadow = true;
    m.computeBoundingSphere();
    scene.add(m);
  }
}
const mat4 = (x, y, z, yaw, s) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3(s, s, s));
function scatter(n, accept, sMin, sMax, sink = 0) {
  const out = [];
  for (let tries = 0; out.length < n && tries < n * 40; tries++) {
    const x = (R() - .5) * WORLD * 0.96, z = (R() - .5) * WORLD * 0.96, h = H(x, z);
    if (h > WATER + 0.6 && accept(x, z)) out.push(mat4(x, h - sink, z, R() * 6.283, sMin + R() * (sMax - sMin)));
  }
  return out;
}
const greens = n => Array.from({ length: n }, () => new THREE.Color().setHSL(0.22 + R() * 0.08, 0.35 + R() * 0.2, 0.35 + R() * 0.25));

// oaks on a jittered grid, leaving gaps above every light spot
const oakVariants = MODELS.oak.url ? await loadVariants(MODELS.oak, () => oakParts(1)) : [oakParts(1), oakParts(2), oakParts(3)];
const treeM = [];
for (let gx = -WORLD / 2 + 5; gx < WORLD / 2 - 5; gx += 8.5) for (let gz = -WORLD / 2 + 5; gz < WORLD / 2 - 5; gz += 8.5) {
  if (R() > 0.75) continue;
  const x = gx + (R() - 0.5) * 6, z = gz + (R() - 0.5) * 6, h = H(x, z);
  if (h < WATER + 0.8 || Math.hypot(x, z) < 6 || nearGap(x, z, 4) || inSpot(x, z, 2) || Math.hypot(x - elderPos.x, z - elderPos.z) < 15) continue;
  treeM.push(mat4(x, h - 0.3, z, R() * 6.283, 0.8 + R() * 0.45));
}
placeVariants(oakVariants, treeM, greens(treeM.length), 0.0004, true);
makeProps(oakVariants[0], [mat4(elderPos.x, elderPos.y - 0.6, elderPos.z, 0.5, 2.3)], [new THREE.Color(0.9, 0.85, 0.55)], 0.00008, true);

const [ferns, rocks, logs, stumps] = await Promise.all([loadVariants(MODELS.fern, procFern), loadVariants(MODELS.rock, procRock), loadVariants(MODELS.log, M.logParts), loadVariants(MODELS.stump)]);
// scans are real-world size (fern ~0.4 m, boulders ~2-3 m); procedural fallbacks were authored at 1 m
const scan = cfg => cfg.url && !cfg.height;
placeVariants(ferns, scatter(6000, () => true, scan(MODELS.fern) ? 1.5 : 0.9, scan(MODELS.fern) ? 3.5 : 2.2), scan(MODELS.fern) ? null : greens(6000), scan(MODELS.fern) ? 0.5 : 0.08, false);
placeVariants(rocks, scatter(700, (x, z) => !inSpot(x, z), scan(MODELS.rock) ? 0.15 : 0.4, scan(MODELS.rock) ? 0.9 : 2.2, 0.15), null, 0, true);
placeVariants(logs, scatter(150, (x, z) => !inSpot(x, z), scan(MODELS.log) ? 1.6 : 0.7, scan(MODELS.log) ? 2.6 : 1.3, scan(MODELS.log) ? 0.05 : -0.3), null, 0, true);
placeVariants(stumps, scatter(180, (x, z) => !inSpot(x, z), 0.9, 1.6, 0.08), null, 0, true);
{ // glowing mushrooms clustered at oak roots
  const mm = [], mc = [];
  for (let i = 0; i < 2500; i++) {
    const t = treeM[(R() * treeM.length) | 0].elements, a = R() * 6.283, d = 1 + R() * 1.4;
    const x = t[12] + Math.cos(a) * d, z = t[14] + Math.sin(a) * d;
    mm.push(mat4(x, H(x, z), z, R() * 6.283, 0.6 + R() * 1.2));
    mc.push(new THREE.Color().setHSL(0.45 + R() * 0.15, 0.8, 0.5));
  }
  makeProps(M.mushroomParts(), mm, mc, 0, false);
}

// ---------------------------------------------------------------- robot (procedurally animated: the GLB has no animation clips)
const robot = new THREE.Group(), body = new THREE.Group(), pivot = new THREE.Group();
robot.add(body); body.add(pivot); pivot.rotation.y = ROBOT_YAW; scene.add(robot);
let eyes = null;
{
  let model;
  try { model = (await loader.loadAsync(MODELS.robot.url)).scene; }
  catch (e) { console.warn('robot failed, using placeholder', e); model = new THREE.Mesh(new THREE.SphereGeometry(0.3), std({ color: 0xdddddd, metalness: 0.6, roughness: 0.3 })); }
  let box = new THREE.Box3().setFromObject(model);
  model.scale.multiplyScalar(MODELS.robot.height / (box.max.y - box.min.y));
  box = new THREE.Box3().setFromObject(model);
  model.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -(box.min.z + box.max.z) / 2); // centred: it hovers
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    if (!eyes && o.material?.emissive?.getHex() && o.position.lengthSq() === 0 && !o.rotation.x) {
      eyes = o; // re-centre the glowing face part so it can blink in place
      o.geometry = o.geometry.clone(); o.geometry.computeBoundingBox();
      const c = o.geometry.boundingBox.getCenter(new THREE.Vector3());
      o.geometry.translate(-c.x, -c.y, -c.z); o.position.copy(c);
      o.material = o.material.clone(); o.material.emissiveIntensity = 1.1;
    }
  });
  pivot.add(model);
}
const eyeAxis = (() => { // blink along the eye part's shortest-but-not-thinnest axis (its height)
  if (!eyes) return null;
  const s = eyes.geometry.boundingBox.getSize(new THREE.Vector3()), a = ['x', 'y', 'z'].sort((p, q) => s[p] - s[q]);
  return a[1];
})();
const thruster = new THREE.PointLight(0x9fe8ff, 1.2, 2.5, 2);
thruster.position.y = -0.09; robot.add(thruster);
const thrusterGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(0.2, 0.45, 0.6), blending: THREE.AdditiveBlending, depthWrite: false }));
thrusterGlow.scale.setScalar(0.09); thrusterGlow.position.y = -0.1; body.add(thrusterGlow);
const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.05, 1, 10, 1, true).translate(0, -0.5, 0),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.2, 1.5), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
beam.visible = false; scene.add(beam);

// ---------------------------------------------------------------- post-processing
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.7, 1.1));
composer.addPass(new OutputPass());
const finalPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2() } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uRes; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 c = vUv - 0.5;
      float tilt = smoothstep(0.15, 0.5, abs(vUv.y - 0.47));        // tilt-shift: the robot feels tiny
      vec3 col = vec3(0.0);
      for (int i = 0; i < 12; i++) {
        float a = float(i)*2.39996, r = sqrt((float(i)+0.5)/12.0) * tilt * 4.0;
        vec2 uv = vUv + vec2(cos(a), sin(a)) * r / uRes;
        vec2 ca = c * dot(c,c) * 0.01;                                 // chromatic aberration at the edges
        col += vec3(texture2D(tDiffuse, uv + ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - ca).b);
      }
      col /= 12.0;
      col = pow(col, vec3(0.98, 0.97, 1.04));                         // slight teal-shadow grade
      col *= 1.0 - dot(c,c) * 0.9;                                    // vignette
      col += (hash(vUv*uRes + fract(uTime)*100.0) - 0.5) * 0.02;      // film grain
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(finalPass);
function resize() {
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.getDrawingBufferSize(finalPass.uniforms.uRes.value);
}
addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- audio (synthesized)
const A = {};
function initAudio() {
  const ctx = A.ctx = new AudioContext();
  A.master = ctx.createGain(); A.master.gain.value = 0.9; A.master.connect(ctx.destination);
  const len = ctx.sampleRate * 3.5, ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5; }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  A.rev = ctx.createGain(); A.rev.gain.value = 0.5; A.rev.connect(conv); conv.connect(A.master);
  A.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  { const d = A.noise.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = b * 6 + (Math.random() * 2 - 1) * 0.25; } }
  const loop = (type, f, Q) => {
    const s = ctx.createBufferSource(); s.buffer = A.noise; s.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = Q;
    const g = ctx.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(A.master); g.connect(A.rev); s.start(); return { f: fl, g };
  };
  A.wind = loop('bandpass', 300, 0.4); A.canopy = loop('highpass', 2800, 0.5); A.creek = loop('bandpass', 1100, 0.6);
  // hover rotor: two detuned triangles with a flutter LFO
  A.rotorG = ctx.createGain(); A.rotorG.gain.value = 0;
  const lp = ctx.createBiquadFilter(); lp.frequency.value = 900;
  const trem = ctx.createGain(); trem.gain.value = 0.7;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 28; const lg = ctx.createGain(); lg.gain.value = 0.3; lfo.connect(lg).connect(trem.gain); lfo.start();
  A.rotor = [175, 177.5].map(f => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.connect(lp); o.start(); return o; });
  lp.connect(trem).connect(A.rotorG).connect(A.master);
  A.music = ctx.createGain(); A.music.gain.value = 0.6; A.music.connect(A.master); A.music.connect(A.rev);
  bird(); forestEvent(); musicLoop();
}
const now = () => A.ctx.currentTime;
function env(node, t, peak, dur) { node.gain.setValueAtTime(0, t); node.gain.linearRampToValueAtTime(peak, t + 0.008); node.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
function noiseBurst(type, f, Q, peak, dur, t = now(), pan = 0) {
  const s = A.ctx.createBufferSource(); s.buffer = A.noise;
  const fl = A.ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = Q;
  const g = A.ctx.createGain(), p = A.ctx.createStereoPanner(); p.pan.value = pan; env(g, t, peak, dur);
  s.connect(fl).connect(g).connect(p); p.connect(A.master); p.connect(A.rev); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
}
function tone(f, peak, dur, t = now(), type = 'sine', dest = A.master) {
  const o = A.ctx.createOscillator(), g = A.ctx.createGain(); o.type = type; o.frequency.value = f;
  env(g, t, peak, dur); o.connect(g).connect(dest); g.connect(A.rev); o.start(t); o.stop(t + dur + 0.05);
}
const bell = (f, v = 0.1, t) => { tone(f, v, 2.4, t); tone(f * 2.76, v * 0.35, 1.2, t); tone(f * 5.4, v * 0.12, 0.6, t); };
const SFX = {
  pickup() { const o = A.ctx.createOscillator(), g = A.ctx.createGain(); o.frequency.setValueAtTime(300, now()); o.frequency.exponentialRampToValueAtTime(900, now() + 0.35); env(g, now(), 0.04, 0.45); o.connect(g).connect(A.master); g.connect(A.rev); o.start(); o.stop(now() + 0.5); bell(1318, 0.06, now() + 0.2); },
  plant() { noiseBurst('lowpass', 350, 1, 0.25, 0.25); noiseBurst('bandpass', 1500, 1, 0.05, 0.3, now() + 0.05); bell(784, 0.06, now() + 0.3); },
  grown() { const t = now(); [523, 659, 784, 1047, 1319].forEach((f, i) => bell(f, 0.07, t + i * 0.14)); },
  quest() { const t = now(); [392, 523, 659, 784].forEach((f, i) => bell(f, 0.08, t + i * 0.18)); },
  nope() { tone(220, 0.05, 0.25); },
};
function bird() {
  const ctx = A.ctx, t0 = now() + 0.05, pan = ctx.createStereoPanner(), out = ctx.createGain();
  pan.pan.value = Math.random() * 2 - 1; out.gain.value = 0.015 + Math.random() * 0.035; // distant, up in the canopy
  pan.connect(out); out.connect(A.master); out.connect(A.rev);
  const up = Math.random() < 0.5, notes = 2 + ((Math.random() * 6) | 0), base = 1800 + Math.random() * 2600, gap = 0.08 + Math.random() * 0.12;
  for (let i = 0; i < notes; i++) {
    const st = t0 + i * gap * (0.8 + Math.random() * 0.4), dur = 0.05 + Math.random() * 0.12, f0 = base * (0.92 + Math.random() * 0.2);
    const o = ctx.createOscillator(), g = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain();
    o.frequency.setValueAtTime(f0, st); o.frequency.exponentialRampToValueAtTime(up ? f0 * 1.4 : f0 * 0.7, st + dur);
    l.frequency.value = 25 + Math.random() * 45; lg.gain.value = f0 * 0.05; l.connect(lg).connect(o.frequency);
    env(g, st, 1, dur); o.connect(g).connect(pan);
    o.start(st); o.stop(st + dur + 0.05); l.start(st); l.stop(st + dur + 0.05);
  }
  setTimeout(bird, 2500 + Math.random() * 7000);
}
function forestEvent() { // distant woodpecker or wood-pigeon coo
  const t = now(), pan = Math.random() * 1.6 - 0.8;
  if (Math.random() < 0.5) {
    const n = 10 + ((Math.random() * 8) | 0);
    for (let i = 0; i < n; i++) noiseBurst('bandpass', 1300, 4, 0.05 * (1 - i / n * 0.5), 0.03, t + i * 0.055, pan);
  } else {
    const p = A.ctx.createStereoPanner(); p.pan.value = pan; p.connect(A.master); p.connect(A.rev);
    [[0, 0.5, 440], [0.7, 0.35, 470], [1.15, 0.6, 420]].forEach(([d, len, f]) => {
      const o = A.ctx.createOscillator(), g = A.ctx.createGain(); o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.025, t + d + len * 0.4); g.gain.linearRampToValueAtTime(0, t + d + len);
      o.connect(g).connect(p); o.start(t + d); o.stop(t + d + len + 0.05);
    });
  }
  setTimeout(forestEvent, 12000 + Math.random() * 20000);
}
const CHORDS = [[98, 146.8, 220, 293.7], [87.3, 130.8, 196, 261.6], [110, 164.8, 220, 329.6], [82.4, 123.5, 185, 246.9]];
const PENTA = [392, 440, 523, 587, 659, 784];
let chordI = 0;
function musicLoop() {
  const t = now();
  for (const f of CHORDS[chordI++ % CHORDS.length]) for (const d of [-4, 4]) {
    const o = A.ctx.createOscillator(), g = A.ctx.createGain(), lp = A.ctx.createBiquadFilter();
    o.type = 'triangle'; o.frequency.value = f; o.detune.value = d; lp.frequency.value = 700;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.01, t + 4); g.gain.linearRampToValueAtTime(0, t + 12);
    o.connect(lp).connect(g).connect(A.music); o.start(t); o.stop(t + 12.1);
  }
  for (let i = 0; i < 3; i++) if (Math.random() < 0.5) tone(PENTA[(Math.random() * PENTA.length) | 0], 0.02, 3, t + 1 + Math.random() * 8, 'sine', A.music);
  setTimeout(musicLoop, 10000);
}

// ---------------------------------------------------------------- input
const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyE' && started) interact();
  if (e.code === 'KeyM' && A.music) A.music.gain.value = A.music.gain.value ? 0 : 0.6;
});
addEventListener('keyup', e => { keys[e.code] = false; });
let camYaw = Math.PI * 0.75, camPitch = 0.2, camDist = 1.1, dragging = false;
const cv = renderer.domElement;
cv.addEventListener('pointerdown', e => { dragging = true; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointerup', () => { dragging = false; });
cv.addEventListener('pointermove', e => {
  if (!dragging) return;
  camYaw -= e.movementX * 0.005;
  camPitch = THREE.MathUtils.clamp(camPitch + e.movementY * 0.004, -0.3, 1.3);
});
cv.addEventListener('wheel', e => { camDist = THREE.MathUtils.clamp(camDist * (1 + e.deltaY * 0.001), 0.5, 14); }, { passive: true });

// ---------------------------------------------------------------- seeds & plants
const SPECIES = {
  clover:    { name: 'Clover',      min: 3,   w: 4, seed: 0xc9b27a },
  bluebell:  { name: 'Bluebell',    min: 15,  w: 3, seed: 0x4c55b8 },
  fern:      { name: 'Fern',        min: 40,  w: 3, seed: 0x6b8a3a },
  sunflower: { name: 'Sunflower',   min: 120, w: 2, seed: 0x403a33 },
  oak:       { name: 'Oak sapling', min: 480, w: 1, seed: 0x8a5a2a },
};
const KEYS = Object.keys(SPECIES);
const pickSpecies = () => { let r = Math.random() * KEYS.reduce((a, k) => a + SPECIES[k].w, 0); return KEYS.find(k => (r -= SPECIES[k].w) < 0); };
function seedMesh(key) {
  const c = new THREE.Color(SPECIES[key].seed), g = M.seedBody(key, c);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c.clone().lerp(new THREE.Color(1, 1, 0.8), 0.5).multiplyScalar(1.5), blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.scale.setScalar(0.5); g.add(glow);
  return g;
}
const seeds = []; // lying on the floor
let carried = null;  // { key, obj }
function landNear(minR, maxR) {
  for (;;) {
    const a = Math.random() * 6.283, r = minR + Math.random() * (maxR - minR), x = P.pos.x + Math.cos(a) * r, z = P.pos.z + Math.sin(a) * r;
    if (H(x, z) > WATER + 1 && Math.abs(x) < WORLD * 0.45 && Math.abs(z) < WORLD * 0.45) return new THREE.Vector3(x, H(x, z), z);
  }
}
function spawnSeed(pos) {
  const key = pickSpecies(), obj = seedMesh(key);
  obj.position.copy(pos).y += 0.06; scene.add(obj);
  seeds.push({ key, obj, pos });
}

const plants = [];
function buildPlant(key, x, z) {
  const parts = M.buildPlant(key, M.mulberry32((x * 1000 + z * 7) | 0), oakVariants[0]);
  parts.g.traverse(o => { if (o.material?.userData.translucent && !o.material.userData.patched) { windify(o.material, 0); o.material.userData.patched = true; } });
  return parts;
}
function setGrowth(pl, gr) { pl.seed.visible = gr < 0.08; pl.parts.set(gr); pl.mound.scale.y = 1 - 0.5 * gr; } // the dug soil settles as the plant grows
const fmt = ms => { const s = Math.ceil(ms / 1000), h = (s / 3600) | 0, m = ((s % 3600) / 60) | 0; return h ? `${h}h ${String(m).padStart(2, '0')}m` : m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`; };
const growthOf = pl => Math.min(1, (Date.now() - pl.t) * pl.rate * GROWTH / (SPECIES[pl.key].min * 60000));
function addPlant(key, x, z, t, rate) {
  const root = new THREE.Group(); root.position.set(x, H(x, z), z); scene.add(root);
  const mound = M.soilMound(M.mulberry32((x * 997 + z * 13) | 0)); root.add(mound);
  const seed = seedMesh(key); seed.children[seed.children.length - 1].visible = false; seed.position.y = 0.055; root.add(seed);
  const parts = buildPlant(key, x, z); root.add(parts.g);
  const div = document.createElement('div'); div.className = 'tag';
  const label = new CSS2DObject(div); root.add(label);
  const pl = { key, x, z, t, rate, root, seed, parts, div, label, mound };
  pl.g = growthOf(pl); pl.done = pl.g >= 1;
  setGrowth(pl, pl.g);
  plants.push(pl);
  return pl;
}
const save = () => localStorage.setItem('tg.plants', JSON.stringify(plants.map(({ key, x, z, t, rate }) => ({ key, x, z, t, rate }))));
for (const p of JSON.parse(localStorage.getItem('tg.plants') || '[]')) if (SPECIES[p.key]) addPlant(p.key, p.x, p.z, p.t, p.rate);

// ---------------------------------------------------------------- quests
const $ = id => document.getElementById(id);
const S = { dist: 0, planted: 0, litPlanted: 0 };
const P = { pos: new THREE.Vector3(0, H(0, 0) + 0.4, 0), vel: new THREE.Vector3(), yaw: 0, alt: 0.35, yawRate: 0 };
let toastT;
function toast(msg) { $('toast').textContent = msg; $('toast').classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('show'), 4000); }
const flat = v => Math.hypot(v.x - P.pos.x, v.z - P.pos.z);
const nearest = (list, f = x => x) => { let best, bd = Infinity; for (const it of list) { const d = flat(f(it)); if (d < bd) { bd = d; best = it; } } return best; };
const nearestSeedPos = () => nearest(seeds, s => s.pos)?.pos;
const nearestSpot = () => { const s = nearest(spots); return s && new THREE.Vector3(s.x, 0, s.z); };
const soonestPlant = () => { let b; for (const p of plants) if (p.g < 1 && (!b || p.t + SPECIES[p.key].min * 60000 / p.rate < b.t + SPECIES[b.key].min * 60000 / b.rate)) b = p; return b?.root.position; };

const QUESTS = [
  { t: 'Waking up', d: 'Drift through the forest. Drag to look, Space / C to rise and sink.', done: () => S.dist > 8 },
  { t: 'A heavy seed', d: 'Find a seed glowing on the forest floor and press E to lift it.', target: nearestSeedPos, done: () => !!carried },
  { t: 'Into the light', d: 'Carry it into a sunbeam and press E to plant it. Sunlit plants grow twice as fast.', target: () => carried ? nearestSpot() : nearestSeedPos(), done: () => S.litPlanted > 0 },
  { t: 'A little grove', d: 'Plant three more seeds, anywhere you like.', start() { this.base = S.planted; }, prog() { return `${S.planted - this.base} / 3`; }, done() { return S.planted - this.base >= 3; } },
  { t: 'Patience', d: 'Let something grow all the way. Plants grow in real time, even while the game is closed.', target: soonestPlant, done: () => plants.some(p => p.g >= 1) },
  { t: 'The Old Oak', d: 'Follow the great sunbeam to the oldest oak in the forest.', target: () => elderPos, done: () => flat(elderPos) < 16 },
];
let qi = Number(localStorage.getItem('tg.quest') || 0) - 1, quest = null;
function nextQuest() {
  qi++; localStorage.setItem('tg.quest', qi);
  if (qi < QUESTS.length) quest = QUESTS[qi];
  else { const n = 3 + (qi % 3); quest = { t: 'Gardener', d: `Plant ${n} more seeds. Come back later to see them grown.`, start() { this.base = S.planted; }, prog() { return `${S.planted - this.base} / ${n}`; }, done() { return S.planted - this.base >= n; } }; }
  quest.start?.();
  $('qt').textContent = quest.t; $('qd').textContent = quest.d;
}

function interact() {
  if (!carried) {
    const s = nearest(seeds, s => s.pos);
    if (s && flat(s.pos) < 1 && P.pos.y - s.pos.y < 3.5) {
      seeds.splice(seeds.indexOf(s), 1);
      s.obj.children[s.obj.children.length - 1].visible = false;
      carried = s; beam.visible = true;
      if (A.ctx) SFX.pickup();
    }
    return;
  }
  const x = P.pos.x, z = P.pos.z;
  if (H(x, z) < WATER + 0.3) { toast('Seeds won\'t grow in water'); if (A.ctx) SFX.nope(); return; }
  if (plants.some(p => Math.hypot(p.x - x, p.z - z) < 1.1)) { toast('Too close to another plant'); if (A.ctx) SFX.nope(); return; }
  const lit = !!inSpot(x, z);
  scene.remove(carried.obj); beam.visible = false;
  addPlant(carried.key, x, z, Date.now(), lit ? 2 : 1); save();
  S.planted++; if (lit) S.litPlanted++;
  toast(`${SPECIES[carried.key].name} planted${lit ? ' in the sun ☀' : ''} · ready in ${fmt(SPECIES[carried.key].min * 60000 / (lit ? 2 : 1) / GROWTH)}`);
  carried = null;
  if (A.ctx) SFX.plant();
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
const camTarget = P.pos.clone(), tmp = new THREE.Vector3();
let started = false, nextBlink = 2, seedTimer = 0, labelTimer = 0;
function update(dt, t) {
  // flight, relative to the camera
  const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
  const inF = started ? (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) : 0;
  const inR = started ? (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) : 0;
  const want = tmp.set(fx * inF - fz * inR, 0, fz * inF + fx * inR);
  if (want.lengthSq() > 0) want.normalize().multiplyScalar(keys.ShiftLeft || keys.ShiftRight ? 3.5 : 1.2);
  P.vel.lerp(want, 1 - Math.exp(-3 * dt)); // floaty
  const lim = WORLD * 0.46;
  P.pos.x = THREE.MathUtils.clamp(P.pos.x + P.vel.x * dt, -lim, lim);
  P.pos.z = THREE.MathUtils.clamp(P.pos.z + P.vel.z * dt, -lim, lim);
  if (started) P.alt = THREE.MathUtils.clamp(P.alt + ((keys.Space ? 1 : 0) - (keys.KeyC || keys.ControlLeft ? 1 : 0)) * 1.5 * dt, 0.15, 8);
  const ground = H(P.pos.x, P.pos.z), floor = Math.max(ground, WATER);
  P.pos.y += (floor + P.alt - P.pos.y) * (1 - Math.exp(-3 * dt));
  const speed = Math.hypot(P.vel.x, P.vel.z), sp01 = Math.min(speed / 3.5, 1);
  S.dist += speed * dt;

  // animation: hover bob, bank into turns, lean forward, idle look-around, blink, thruster flicker
  robot.position.copy(P.pos);
  if (speed > 0.15) {
    const target = Math.atan2(P.vel.x, P.vel.z), d = Math.atan2(Math.sin(target - P.yaw), Math.cos(target - P.yaw)) * (1 - Math.exp(-4 * dt));
    P.yaw += d; P.yawRate = THREE.MathUtils.lerp(P.yawRate, d / dt, 1 - Math.exp(-6 * dt));
  } else P.yawRate *= Math.exp(-4 * dt);
  robot.rotation.y = P.yaw;
  const k = 1 - Math.exp(-4 * dt);
  body.rotation.x = THREE.MathUtils.lerp(body.rotation.x, sp01 * 0.35, k);
  body.rotation.z = THREE.MathUtils.lerp(body.rotation.z, -P.yawRate * 0.25 + Math.sin(t * 1.3) * 0.04, k);
  body.position.y = Math.sin(t * 2.2) * 0.02 + Math.sin(t * 3.7) * 0.005;
  pivot.rotation.y = ROBOT_YAW + Math.sin(t * 0.45) * 0.35 * (1 - sp01) * Math.max(0, Math.sin(t * 0.17));
  if (eyes) {
    if (t > nextBlink) nextBlink = t + (Math.random() < 0.2 ? 0.25 : 2 + Math.random() * 4);
    eyes.scale[eyeAxis] = THREE.MathUtils.lerp(eyes.scale[eyeAxis], nextBlink - t > 0.12 ? 1 : 0.1, 1 - Math.exp(-30 * dt));
  }
  thruster.intensity = 0.3 + Math.sin(t * 23) * 0.03 + Math.sin(t * 37) * 0.03 + sp01 * 0.25;
  thrusterGlow.material.opacity = 0.5 + Math.sin(t * 31) * 0.1 + sp01 * 0.2;

  // carried seed dangles on a tractor beam
  if (carried) {
    const hang = tmp.set(P.pos.x, P.pos.y - 0.3, P.pos.z);
    carried.obj.position.lerp(hang, 1 - Math.exp(-5 * dt));
    carried.obj.rotation.y += dt * 0.8;
    const top = robot.position.clone().add(new THREE.Vector3(0, body.position.y - 0.08, 0)), d = carried.obj.position.clone().sub(top);
    beam.position.copy(top); beam.scale.set(1, d.length(), 1);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.normalize());
    beam.material.opacity = 0.25 + Math.sin(t * 9) * 0.08;
  }

  // keep seeds around the player
  if ((seedTimer -= dt) < 0) {
    seedTimer = 1.5;
    for (let i = seeds.length - 1; i >= 0; i--) if (flat(seeds[i].pos) > 110) { scene.remove(seeds[i].obj); seeds.splice(i, 1); }
    if (seeds.filter(s => flat(s.pos) < 45).length < 10) spawnSeed(landNear(started ? 15 : 4, 40));
  }
  for (const s of seeds) { s.obj.children[0].position.y = Math.sin(t * 1.5 + s.pos.x) * 0.03; s.obj.children.at(-1).material.opacity = 0.6 + Math.sin(t * 2 + s.pos.z) * 0.3; }

  // plants: real-time growth
  const doLabels = (labelTimer -= dt) < 0;
  if (doLabels) labelTimer = 0.25;
  for (const pl of plants) {
    const d = flat(pl.root.position), near = d < 60;
    if (near) {
      const g = growthOf(pl);
      if (g !== pl.g) { pl.g = g; setGrowth(pl, g); }
      pl.parts.g.rotation.z = Math.sin(t * 1.1 + pl.x) * 0.03;
      if (g >= 1 && !pl.done) { pl.done = true; if (started) { toast(`✿ Your ${SPECIES[pl.key].name.toLowerCase()} is fully grown`); if (A.ctx) SFX.grown(); } }
    }
    pl.label.visible = d < 12;
    if (doLabels && d < 12) {
      const sp = SPECIES[pl.key], hgt = pl.parts.height(pl.g);
      pl.label.position.y = hgt + 0.7;
      pl.div.textContent = pl.g >= 1 ? `${sp.name} ✿ grown` : `${sp.name}${pl.rate > 1 ? ' ☀' : ''} · ${fmt((1 - pl.g) * sp.min * 60000 / pl.rate / GROWTH)}`;
    }
  }

  // camera
  camTarget.lerp(tmp.set(P.pos.x, P.pos.y + 0.05, P.pos.z), 1 - Math.exp(-6 * dt));
  camera.position.set(
    camTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
    camTarget.y + Math.sin(camPitch) * camDist,
    camTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist);
  camera.position.y = Math.max(camera.position.y, Math.max(H(camera.position.x, camera.position.z), WATER) + 0.06);
  camera.lookAt(camTarget);
  camera.updateMatrixWorld();
  U.sunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);

  sunL.position.copy(P.pos).addScaledVector(sunDir, 120);
  sunL.target.position.copy(P.pos);
  grassMat.uniforms.uPlayer.value.copy(P.pos);
  motesMat.uniforms.uPlayer.value.copy(P.pos);
  for (const m of [grassMat, waterMat, motesMat, shaftMat, finalPass]) m.uniforms.uTime.value = t;
  U.time.value = t;

  // quest + HUD
  if (quest) {
    $('qp').textContent = quest.prog?.() ?? '';
    if (quest.done()) { if (A.ctx) SFX.quest(); toast(`✦ ${quest.t} complete`); nextQuest(); }
  }
  const tgt = quest?.target?.() ?? (carried ? nearestSpot() : nearestSeedPos());
  $('compass').style.display = tgt ? 'flex' : 'none';
  if (tgt) {
    const dx = tgt.x - P.pos.x, dz = tgt.z - P.pos.z;
    $('arrow').style.transform = `rotate(${Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz)}rad)`;
    $('cdist').textContent = `${Math.round(Math.hypot(dx, dz))} m`;
  }
  let prompt = '';
  if (carried) prompt = `<b>E</b> plant ${SPECIES[carried.key].name.toLowerCase()} here${inSpot(P.pos.x, P.pos.z) ? ' · ☀ sunbeam, grows 2× faster' : ''}`;
  else { const s = nearest(seeds, s => s.pos); if (s && flat(s.pos) < 1) prompt = `<b>E</b> lift ${SPECIES[s.key].name.toLowerCase()} seed · grows in ${fmt(SPECIES[s.key].min * 60000 / GROWTH)}`; }
  $('prompt').style.display = prompt ? 'block' : 'none';
  if (prompt && $('prompt').innerHTML !== prompt) $('prompt').innerHTML = prompt;

  // ambience
  if (A.ctx) {
    const n = now(), gust = 0.5 + 0.5 * Math.sin(t * 0.11) * Math.sin(t * 0.29 + 1);
    A.wind.g.gain.setTargetAtTime(0.02 + gust * 0.04, n, 0.8);
    A.canopy.g.gain.setTargetAtTime(0.004 + gust * gust * 0.02, n, 0.6);
    A.canopy.f.frequency.setTargetAtTime(2400 + gust * 1200, n, 0.6);
    const nearWater = THREE.MathUtils.clamp(1 - (ground - WATER) / 3, 0, 1);
    A.creek.g.gain.setTargetAtTime(nearWater * (0.05 + 0.02 * Math.sin(t * 2.3)), n, 0.3);
    A.rotorG.gain.setTargetAtTime(0.012 + sp01 * 0.03, n, 0.15);
    A.rotor.forEach((o, i) => o.frequency.setTargetAtTime(170 + i * 2.5 + sp01 * 60 + (P.pos.y - floor) * 4, n, 0.2));
  }
}
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  update(dt, t);
  composer.render(dt);
  labels.render(scene, camera);
  requestAnimationFrame(frame);
}
console.assert(growthOf({ key: 'clover', t: Date.now() - 90000, rate: 2 }) === 1, 'sunlit clover is grown after 1.5 min');
console.assert(!inSpot(0, 0) && inSpot(7, -7), 'spawn sits beside the first sunbeam');
frame();

$('qt').textContent = 'Ready';
$('go').focus();
$('go').onclick = () => {
  $('start').style.display = 'none';
  started = true;
  initAudio();
  nextQuest();
};
