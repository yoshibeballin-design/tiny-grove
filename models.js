// Procedural "realistic" models: painted textures + generated normal maps, branching oaks, displaced rocks, plants.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const ss = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp, TAU = Math.PI * 2;
const std = o => new THREE.MeshStandardMaterial(o);

// ---------------------------------------------------------------- texture helpers
function paint(w, h, seed, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h, mulberry32(seed)); return c; }
function tex(c, repeat, color = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(...repeat);
  return t;
}
// Height = brightness; Sobel → tangent-space normal map.
function normalTex(c, strength, repeat) {
  const w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data, o = paint(w, h, 0, () => {});
  const img = new ImageData(w, h), L = (x, y) => { const i = (((y + h) % h) * w + ((x + w) % w)) * 4; return (d[i] + d[i + 1] + d[i + 2]) / 765; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (L(x + 1, y) - L(x - 1, y)) * strength, dy = (L(x, y + 1) - L(x, y - 1)) * strength, k = 1 / Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
    img.data[i] = (-dx * k * 0.5 + 0.5) * 255; img.data[i + 1] = (dy * k * 0.5 + 0.5) * 255; img.data[i + 2] = (k * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  o.getContext('2d').putImageData(img, 0, 0);
  return tex(o, repeat, false);
}
// Lobed oak leaf along +x, base at the origin.
function oakLeaf(g, len, fill, vein, r) {
  const ph = r() * 0.3, W = s => Math.sin(Math.PI * Math.pow(Math.min(Math.max(s, 0), 1), 0.75)) * len * 0.27 * (0.55 + 0.45 * Math.abs(Math.sin((s + ph) * Math.PI * 4.5)));
  g.fillStyle = fill; g.beginPath();
  for (let k = 0; k <= 30; k++) g.lineTo(k / 30 * len, -W(k / 30));
  for (let k = 30; k >= 0; k--) g.lineTo(k / 30 * len, W(k / 30));
  g.fill();
  if (!vein) return;
  g.strokeStyle = vein; g.lineWidth = Math.max(0.6, len / 50); g.beginPath(); g.moveTo(-len * 0.12, 0); g.lineTo(len * 0.97, 0);
  for (let k = 1; k < 5; k++) { const s = (k + ph) / 5.2; for (const sg of [-1, 1]) { g.moveTo(s * len, 0); g.lineTo(s * len + len * 0.08, sg * W(s + 0.05) * 0.85); } }
  g.stroke();
}
function wrapDraw(w, h, x, y, m, fn) { for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) if (x + ox > -m && x + ox < w + m && y + oy > -m && y + oy < h + m) fn(x + ox, y + oy); }

// ---------------------------------------------------------------- textures
const loadTex = (url, repeat, color = true) => { const t = new THREE.TextureLoader().load(url); if (color) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; if (repeat) t.repeat.set(...repeat); return t; };
const BARK = 'assets/jolcham_oak_bark_01/', FLOOR = 'assets/forest_leaves_02/';

const leafCard = paint(512, 512, 7, (g, w, h, r) => {
  for (let i = 0; i < 95; i++) {
    const len = 44 + r() * 36, hue = 86 + r() * 30, sat = 28 + r() * 25, lig = 13 + r() * 15, yel = r() < 0.07;
    g.save(); g.translate(40 + r() * 432, 40 + r() * 432); g.rotate(r() * TAU);
    g.strokeStyle = '#3a3518'; g.lineWidth = 2; g.beginPath(); g.moveTo(-9, 0); g.lineTo(2, 0); g.stroke();
    const gr = g.createLinearGradient(0, -len * 0.3, 0, len * 0.3), c1 = `hsl(${yel ? 55 : hue},${sat}%,${lig + 9}%)`, c2 = `hsl(${yel ? 45 : hue},${sat}%,${lig}%)`;
    gr.addColorStop(0, c2); gr.addColorStop(0.5, c1); gr.addColorStop(1, c2);
    oakLeaf(g, len, gr, `hsla(${hue},30%,${lig + 20}%,0.55)`, r);
    g.restore();
  }
});
const leafTex = tex(leafCard);

export const groundTex = loadTex(FLOOR + 'diffuse.jpg', [280, 280]), groundNormal = loadTex(FLOOR + 'nor_gl.jpg', [280, 280], false), groundRough = loadTex(FLOOR + 'rough.jpg', [280, 280], false);

const rockC = paint(256, 256, 5, (g, w, h, r) => {
  g.fillStyle = '#7a776f'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) { const v = 60 + r() * 90; g.fillStyle = `rgba(${v},${v},${v - 6},${0.15 + r() * 0.3})`; g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3); }
  for (let i = 0; i < 60; i++) { const x = r() * w, y = r() * h, rad = 2 + r() * 8; g.fillStyle = `rgba(${170 + r() * 40},${180 + r() * 30},${140},${0.25 + r() * 0.3})`; wrapDraw(w, h, x, y, 10, (X, Y) => { g.beginPath(); g.arc(X, Y, rad, 0, TAU); g.fill(); }); }
});
const rockTex = tex(rockC), rockN = normalTex(rockC, 4);

const fernC = paint(256, 512, 9, (g, w, h, r) => {
  const stem = t => [w / 2 + Math.sin(t * 2.5) * 6, h - 6 - t * (h - 12)];
  for (let i = 0; i < 36; i++) {
    const t = 0.04 + i / 36 * 0.94, [x, y] = stem(t), L = Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.12)) * w * 0.44 * (1 - t * 0.45) + 5;
    for (const s of [-1, 1]) {
      const n = Math.max(3, (L / 6) | 0);
      for (let k = 0; k < n; k++) {
        const u = k / n, pr = (1 - u * 0.75) * 5;
        g.fillStyle = `hsl(${92 + r() * 18},${38 + r() * 15}%,${17 + r() * 13}%)`;
        g.beginPath(); g.ellipse(x + s * u * L, y - u * L * 0.35, pr, pr * 1.7, s * 0.6, 0, TAU); g.fill();
      }
      g.strokeStyle = '#2c4718'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + s * L, y - L * 0.35); g.stroke();
    }
  }
  g.strokeStyle = '#33501c'; g.lineWidth = 3; g.beginPath(); for (let t = 0; t <= 1; t += 0.02) g.lineTo(...stem(t)); g.stroke();
});
const fernTex = tex(fernC);

const broadLeafC = paint(128, 256, 13, (g, w, h, r) => {
  const W = s => Math.sin(Math.PI * Math.pow(s, 0.6)) * w * 0.46 * (1 - 0.06 * (Math.floor(s * 40) % 2)); // serrated
  const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#2c5a1c'); gr.addColorStop(0.5, '#4f8a2e'); gr.addColorStop(1, '#2c5a1c');
  g.fillStyle = gr; g.beginPath();
  for (let k = 0; k <= 40; k++) g.lineTo(w / 2 - W(k / 40), h - k / 40 * h);
  for (let k = 40; k >= 0; k--) g.lineTo(w / 2 + W(k / 40), h - k / 40 * h);
  g.fill();
  g.strokeStyle = 'rgba(190,220,140,.45)'; g.lineWidth = 2; g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 4);
  for (let k = 1; k < 9; k++) { const y = h - k / 9 * h; for (const s of [-1, 1]) { g.moveTo(w / 2, y); g.quadraticCurveTo(w / 2 + s * W(k / 9) * 0.5, y - 10, w / 2 + s * W(k / 9 + 0.05) * 0.9, y - 22); } }
  g.stroke();
});
const cloverC = paint(256, 256, 17, (g, w) => {
  for (let i = 0; i < 3; i++) {
    g.save(); g.translate(w / 2, w / 2); g.rotate(i * TAU / 3);
    g.fillStyle = '#3f7a28'; g.beginPath(); // heart-shaped leaflet
    g.moveTo(0, 0); g.bezierCurveTo(-60, -20, -70, -100, -25, -110); g.quadraticCurveTo(0, -112, 0, -92); g.quadraticCurveTo(0, -112, 25, -110); g.bezierCurveTo(70, -100, 60, -20, 0, 0); g.fill();
    g.strokeStyle = 'rgba(225,240,210,.55)'; g.lineWidth = 5; g.beginPath(); g.moveTo(-28, -62); g.lineTo(0, -45); g.lineTo(28, -62); g.stroke(); // white chevron
    g.strokeStyle = 'rgba(20,40,10,.5)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -92); g.stroke();
    g.restore();
  }
});
const petalC = paint(64, 256, 19, (g, w, h) => {
  const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, '#d98a00'); gr.addColorStop(0.3, '#ffc414'); gr.addColorStop(1, '#ffd84a');
  g.fillStyle = gr; g.beginPath(); g.moveTo(w / 2, h); g.bezierCurveTo(-4, h * 0.6, 6, 10, w / 2, 0); g.bezierCurveTo(w - 6, 10, w + 4, h * 0.6, w / 2, h); g.fill();
  g.strokeStyle = 'rgba(160,90,0,.35)'; g.lineWidth = 1; for (let k = -2; k <= 2; k++) { g.beginPath(); g.moveTo(w / 2, h); g.quadraticCurveTo(w / 2 + k * 6, h / 2, w / 2 + k * 3, 12); g.stroke(); }
});
const discC = paint(256, 256, 23, (g, w, h, r) => {
  g.fillStyle = '#2a1608'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { // phyllotaxis florets
    const a = i * 2.39996, d = Math.sqrt(i / 900) * w * 0.49, s = 2 + i / 900 * 3;
    g.fillStyle = i > 780 ? `hsl(40,70%,${30 + r() * 20}%)` : `hsl(${20 + r() * 10},${50 + r() * 20}%,${6 + r() * 14}%)`;
    g.beginPath(); g.arc(w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d, s, 0, TAU); g.fill();
  }
});
const ringsC = paint(128, 128, 29, (g, w, h, r) => {
  g.fillStyle = '#8a6a48'; g.fillRect(0, 0, w, h);
  for (let k = 2; k < 64; k += 2 + r() * 2) { g.strokeStyle = `rgba(60,38,20,${0.3 + r() * 0.4})`; g.lineWidth = 1; g.beginPath(); g.arc(w / 2 + r() * 2, h / 2 + r() * 2, k, 0, TAU); g.stroke(); }
  g.strokeStyle = '#2a1c10'; g.lineWidth = 6; g.beginPath(); g.arc(w / 2, h / 2, 61, 0, TAU); g.stroke();
});
const stripeC = paint(64, 128, 31, (g, w, h) => { g.fillStyle = '#1b1815'; g.fillRect(0, 0, w, h); g.fillStyle = '#bdb6a8'; for (let x = 4; x < w; x += 12) g.fillRect(x, 0, 3, h); });
const capC = paint(128, 128, 37, (g, w, h, r) => { g.fillStyle = '#3a2a18'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) for (let x = (y / 8 % 2) * 6; x < w; x += 12) { g.fillStyle = `hsl(30,30%,${18 + r() * 14}%)`; g.beginPath(); g.ellipse(x, y, 5, 4, 0, 0, TAU); g.fill(); } });

// ---------------------------------------------------------------- materials
const translucent = m => { m.userData.translucent = true; return m; }; // game.js adds back-lit glow for these
export const barkMat = std({ map: loadTex(BARK + 'diffuse.jpg', [1, 0.6]), normalMap: loadTex(BARK + 'nor_gl.jpg', [1, 0.6], false), roughnessMap: loadTex(BARK + 'rough.jpg', [1, 0.6], false), normalScale: new THREE.Vector2(1.5, 1.5) });
const leafMat = translucent(std({ map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75 }));
const fernMat = translucent(std({ map: fernTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.75 }));
const rockMat = std({ map: rockTex, normalMap: rockN, vertexColors: true, roughness: 0.92 });
const plantLeaf = translucent(std({ map: tex(broadLeafC), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }));
const cloverMat = translucent(std({ map: tex(cloverC), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }));
const petalMat = translucent(std({ map: tex(petalC), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }));
const stemMat = std({ color: 0x3d6b22, roughness: 0.6 });

// ---------------------------------------------------------------- geometry helpers
function hash3(x, y, z) { const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); }
function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), f = v => v * v * (3 - 2 * v);
  const u = f(x - xi), v = f(y - yi), w = f(z - zi), c = (a, b, d) => hash3(xi + a, yi + b, zi + d);
  return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v), lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
const fbm = (x, y, z) => noise3(x, y, z) * 0.5 + noise3(x * 2.1, y * 2.1, z * 2.1) * 0.25 + noise3(x * 4.3, y * 4.3, z * 4.3) * 0.125 - 0.4375;

// Tapered tube along a curve; rFn(t, angle) gives the radius.
export function tube(pts, rFn, radial, segs) {
  const curve = new THREE.CatmullRomCurve3(pts), len = curve.getLength(), fr = curve.computeFrenetFrames(segs, false);
  const pos = [], uv = [], idx = [], p = new THREE.Vector3(), v = new THREE.Vector3(), uRep = Math.max(1, Math.round(rFn(0, 0) * 3));
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; curve.getPointAt(t, p);
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU, r = rFn(t, a);
      v.copy(fr.normals[i]).multiplyScalar(Math.cos(a) * r).addScaledVector(fr.binormals[i], Math.sin(a) * r).add(p);
      pos.push(v.x, v.y, v.z); uv.push(j / radial * uRep, t * len / 2.5);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// Plane from y=0 to y=h that curls toward +z by `bend` radians.
function bentPlane(w, h, bend, segs = 6) {
  const g = new THREE.PlaneGeometry(w, h, 1, segs).translate(0, h / 2, 0), p = g.attributes.position;
  if (Math.abs(bend) > 1e-3) for (let i = 0; i < p.count; i++) { const th = p.getY(i) / h * bend, R = h / bend; p.setY(i, Math.sin(th) * R); p.setZ(i, (1 - Math.cos(th)) * R); }
  g.computeVertexNormals();
  return g;
}
const lathe = (pts, n = 14) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), n);

// ---------------------------------------------------------------- oak: trunk → limbs → branches → twigs, leaf cards at the tips
export function oakParts(seed) {
  const r = mulberry32(seed), bark = [], tips = [], up = new THREE.Vector3(0, 1, 0);
  function grow(start, dir, len, rad, depth) {
    const n = [3, 3, 5, 6][depth], pts = [start.clone()], p = start.clone(), d = dir.clone();
    for (let i = 1; i <= n; i++) {
      d.x += (r() - 0.5) * 0.5; d.z += (r() - 0.5) * 0.5; d.y += (r() - 0.5) * 0.3 + 0.04;
      if (depth === 3) d.lerp(up, 0.55);
      d.normalize(); p.addScaledVector(d, len / n); pts.push(p.clone());
    }
    const ph = r() * 10, end = depth ? 0.45 : 0.15;
    bark.push(tube(pts, (t, a) => {
      let k = lerp(rad, rad * end, t) * (1 + 0.06 * Math.sin(a * 7 + t * 13 + ph) + 0.04 * Math.sin(a * 13 - t * 29));
      if (depth === 3) k *= 1 + 1.1 * Math.exp(-t * 14) * (0.5 + 0.5 * Math.max(0, Math.sin(a * 5 + ph))); // root buttresses
      return k;
    }, [4, 6, 8, 16][depth], [3, 5, 8, 16][depth]));
    if (!depth) { tips.push(p.clone()); return; }
    const kids = depth === 3 ? 5 + ((r() * 3) | 0) : 2 + ((r() * 2) | 0);
    for (let k = 0; k < kids; k++) {
      const t = depth === 3 ? 0.5 + r() * 0.45 : 0.3 + r() * 0.7, ang = k / kids * TAU + r();
      const out = new THREE.Vector3(Math.cos(ang), depth === 3 ? 0.25 + r() * 0.4 : 0.1 + r() * 0.5, Math.sin(ang));
      grow(pts[Math.min(n, Math.round(t * n))], d.clone().multiplyScalar(depth === 3 ? 0.2 : 0.5).add(out).normalize(),
        len * (depth === 3 ? 0.65 : 0.6) * (0.8 + r() * 0.4), rad * (depth === 3 ? 0.45 : 0.5) * (1 - t * 0.3), depth - 1);
    }
    if (depth === 1) tips.push(p.clone());
  }
  grow(new THREE.Vector3(0, -0.5, 0), up.clone(), 9 + r() * 2, 0.7, 3);
  const crown = tips.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(tips.length), leaves = [], v = new THREE.Vector3();
  for (const c of tips) for (let k = 0; k < 5; k++) {
    const q = new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2 + (r() - 0.5) * 1.6).rotateY(r() * TAU)
      .translate(c.x + (r() - 0.5) * 1.4, c.y + (r() - 0.5) * 0.8, c.z + (r() - 0.5) * 1.4);
    const qp = q.attributes.position, qn = q.attributes.normal;
    for (let i = 0; i < qp.count; i++) { v.fromBufferAttribute(qp, i).sub(crown).normalize().add(up).normalize(); qn.setXYZ(i, v.x, v.y, v.z); } // soft dome shading
    leaves.push(q);
  }
  return [{ geo: mergeGeometries(bark), mat: barkMat }, { geo: mergeGeometries(leaves), mat: leafMat, tint: true }];
}

export function fernParts() {
  const r = mulberry32(41), fr = [];
  for (let i = 0; i < 9; i++) { const len = 0.7 + r() * 0.5; fr.push(bentPlane(0.42 * len, len, 1.1 + r() * 0.6, 8).rotateX(0.25 + r() * 0.35).rotateY(i / 9 * TAU + r() * 0.3)); }
  return [{ geo: mergeGeometries(fr), mat: fernMat, tint: true }];
}

export function rockParts() {
  let g = new THREE.IcosahedronGeometry(0.5, 4); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position, col = [], uv = [], v = new THREE.Vector3(), grey = new THREE.Color(), moss = new THREE.Color(0.2, 0.3, 0.08);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = fbm(v.x * 2.2 + 3, v.y * 2.2, v.z * 2.2), ny = v.y;
    v.multiplyScalar(0.5 * (1 + n * 0.55 + noise3(v.x * 9, v.y * 9, v.z * 9) * 0.05)); v.y *= 0.65; v.z *= 0.85;
    if (v.y < -0.1) v.y = -0.1 + (v.y + 0.1) * 0.2;  // flat underside, sits on the ground
    p.setXYZ(i, v.x, v.y, v.z); uv.push((v.x + v.z) * 2, v.y * 2);
    const g0 = 0.42 + n * 0.3; grey.setRGB(g0, g0, g0 * 0.95).lerp(moss, ss(ny + n * 0.8, 0.35, 0.75));
    col.push(grey.r, grey.g, grey.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return [{ geo: g, mat: rockMat }];
}

export function logParts() {
  const pts = [-3, -1.5, 0, 1.5, 3].map((x, i) => new THREE.Vector3(x, Math.sin(i * 1.7) * 0.05, Math.cos(i * 2.3) * 0.12));
  const body = tube(pts, (t, a) => 0.45 * (1 + 0.08 * Math.sin(a * 6 + t * 9) + 0.05 * Math.sin(t * 31)) * (1 - t * 0.12), 14, 14);
  const ends = mergeGeometries([
    new THREE.CircleGeometry(0.45, 16).rotateY(-Math.PI / 2).translate(-3, pts[0].y, pts[0].z),
    new THREE.CircleGeometry(0.4, 16).rotateY(Math.PI / 2).translate(3, pts[4].y, pts[4].z)]);
  return [{ geo: body, mat: barkMat }, { geo: ends, mat: std({ map: tex(ringsC), roughness: 0.9 }) }];
}

export function mushroomParts() {
  return [
    { geo: lathe([[0.001, 0], [0.016, 0], [0.013, 0.03], [0.011, 0.06], [0.012, 0.07], [0.001, 0.07]], 10), mat: std({ color: 0xd8d0b8, roughness: 0.8 }) },
    { geo: lathe([[0.008, 0.068], [0.03, 0.066], [0.047, 0.06], [0.052, 0.066], [0.047, 0.078], [0.035, 0.088], [0.02, 0.094], [0.001, 0.096]], 14),
      mat: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.4, 1.4), side: THREE.DoubleSide }), tint: true },
  ];
}

// ---------------------------------------------------------------- freshly dug soil around a planted seed
const soilC = paint(256, 256, 43, (g, w, h, r) => {
  g.fillStyle = '#2a1b10'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) { // crumbs and grains
    const x = r() * w, y = r() * h, s = 0.6 + r() * 2.4;
    g.fillStyle = `hsl(${18 + r() * 18},${22 + r() * 25}%,${4 + r() * 20}%)`;
    g.beginPath(); g.arc(x, y, s, 0, TAU); g.fill();
  }
  for (let i = 0; i < 45; i++) { // small pebbles with a lit top edge
    const x = r() * w, y = r() * h, rx = 2 + r() * 4, ry = rx * (0.6 + r() * 0.4), v = 70 + r() * 60;
    wrapDraw(w, h, x, y, 8, (X, Y) => {
      g.fillStyle = `rgb(${v},${v * 0.9},${v * 0.78})`; g.beginPath(); g.ellipse(X, Y, rx, ry, r() * 3, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,240,220,.25)'; g.beginPath(); g.ellipse(X - rx * 0.2, Y - ry * 0.3, rx * 0.5, ry * 0.35, 0, 0, TAU); g.fill();
    });
  }
  for (let i = 0; i < 18; i++) { // rootlets
    let x = r() * w, y = r() * h, a = r() * TAU;
    g.strokeStyle = `rgba(${150 + r() * 50},${110 + r() * 30},${70},${0.4 + r() * 0.3})`; g.lineWidth = 0.6 + r(); g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { a += (r() - 0.5) * 0.9; x += Math.cos(a) * 4; y += Math.sin(a) * 4; g.lineTo(x, y); }
    g.stroke();
  }
});
const soilTex = tex(soilC, [1.5, 1.5]), soilN = normalTex(soilC, 4, [1.5, 1.5]);
const soilMat = std({ map: soilTex, normalMap: soilN, roughness: 1, vertexColors: true, transparent: true, depthWrite: false });
const clodMat = std({ map: soilTex, normalMap: soilN, roughness: 1, flatShading: true });
// A lumpy mound with a planting hole, fading into the forest floor at its rim, plus loose clods.
export function soilMound(r, R = 0.22) {
  const g = new THREE.Group(), geo = new THREE.RingGeometry(0.001, R, 48, 10).rotateX(-Math.PI / 2), p = geo.attributes.position, col = [];
  const ph = r() * 100;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z) / R, a = Math.atan2(z, x);
    const lump = noise3(x * 30 + ph, z * 30, 0) - 0.5, rim = d * (1 + 0.12 * Math.sin(a * 5 + ph));
    const y = Math.pow(Math.max(0, 1 - rim * rim), 1.5) * 0.07 - Math.exp(-d * d * 40) * 0.03 + lump * 0.025 * (1 - d * 0.5);
    p.setY(i, y);
    const dark = 0.75 + 0.25 * d; // freshly turned soil is darker in the middle
    col.push(dark, dark, dark, ss(1, 0.45, rim + lump * 0.3)); // ragged, soft edge
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.computeVertexNormals();
  const mound = new THREE.Mesh(geo, soilMat); mound.receiveShadow = true; mound.renderOrder = 1; mound.position.y = 0.025; g.add(mound); // lifted clear of the coarser terrain mesh
  const clodGeo = new THREE.DodecahedronGeometry(1, 0);
  for (let i = 0; i < 16; i++) {
    const a = r() * TAU, d = (0.45 + r() * 0.65) * R, s = 0.006 + r() * 0.016;
    const c = new THREE.Mesh(clodGeo, clodMat);
    c.scale.set(s, s * (0.5 + r() * 0.4), s * (0.7 + r() * 0.5)); c.rotation.set(r() * 3, r() * 3, r() * 3);
    c.position.set(Math.cos(a) * d, Math.max(0, (1 - (d / R) ** 2)) * 0.06 + 0.025 + s * 0.3, Math.sin(a) * d);
    c.castShadow = true; c.receiveShadow = true; g.add(c);
  }
  return g;
}

// ---------------------------------------------------------------- seeds
const SEED_SHAPES = {
  oak:       [[0.001, -0.075], [0.02, -0.066], [0.04, -0.042], [0.052, -0.012], [0.055, 0.018], [0.05, 0.04], [0.001, 0.045]],
  sunflower: [[0.001, -0.08], [0.018, -0.06], [0.03, -0.02], [0.034, 0.03], [0.026, 0.06], [0.001, 0.07]],
  default:   [[0.001, -0.05], [0.03, -0.045], [0.05, -0.025], [0.055, 0], [0.05, 0.025], [0.03, 0.045], [0.001, 0.05]],
};
export function seedBody(key, color) {
  const g = new THREE.Group(), c = new THREE.Color(color);
  const mat = key === 'sunflower' ? std({ map: tex(stripeC), roughness: 0.5, emissive: c, emissiveIntensity: 0.15 })
    : std({ color: c, roughness: key === 'oak' ? 0.35 : 0.55, emissive: c, emissiveIntensity: 0.2 });
  const body = new THREE.Mesh(lathe(SEED_SHAPES[key] ?? SEED_SHAPES.default, 20), mat);
  if (key === 'sunflower') body.scale.set(1, 1, 0.45);
  if (key === 'fern') body.scale.set(0.8, 1.2, 0.8);
  g.add(body);
  if (key === 'oak') g.add(new THREE.Mesh(lathe([[0.001, 0.07], [0.02, 0.068], [0.045, 0.058], [0.06, 0.04], [0.062, 0.026], [0.054, 0.022], [0.04, 0.03], [0.001, 0.034]], 20),
    std({ map: tex(capC, [3, 1]), roughness: 1 })));
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}

// ---------------------------------------------------------------- growing plants: { g, set(growth 0..1), height(growth) }
export function buildPlant(key, r, oakParts0) {
  const g = new THREE.Group(), mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; return m; };
  if (key === 'oak') {
    for (const p of oakParts0) g.add(mesh(p.geo, p.mat));
    return { g, set: gr => g.scale.setScalar(0.015 + 0.2 * gr), height: gr => (0.015 + 0.2 * gr) * 15 };
  }
  if (key === 'fern') {
    const fronds = Array.from({ length: 9 }, (_, i) => {
      const piv = new THREE.Group(); piv.rotation.y = i / 9 * TAU + r() * 0.3;
      const f = mesh(bentPlane(0.35, 0.9, 1.3, 8), fernMat); piv.add(f); g.add(piv); return f;
    });
    return { g, set: gr => fronds.forEach((f, i) => { const k = ss(gr, i * 0.05, 0.55 + i * 0.05); f.scale.set(0.2 + k * 0.8, 0.05 + k * 0.95, 0.05 + k * 0.95); f.rotation.x = 0.05 + k * 0.4; }), height: gr => 0.8 * gr };
  }
  if (key === 'clover') {
    const stalkGeo = new THREE.CylinderGeometry(0.0025, 0.003, 1, 4).translate(0, 0.5, 0), leafGeo = new THREE.PlaneGeometry(0.075, 0.075).rotateX(-Math.PI / 2);
    const stalks = Array.from({ length: 8 }, () => {
      const h = 0.05 + r() * 0.08, s = mesh(stalkGeo, stemMat), l = mesh(leafGeo, cloverMat), x = (r() - 0.5) * 0.12, z = (r() - 0.5) * 0.12;
      s.position.set(x, 0, z); l.position.set(x, 0, z); l.rotation.set((r() - 0.5) * 0.4, r() * TAU, (r() - 0.5) * 0.4); g.add(s, l); return { s, l, h };
    });
    const fGeo = new THREE.IcosahedronGeometry(0.017, 1), fMat = std({ color: 0xf4efe6, roughness: 0.9, flatShading: true });
    const flowers = Array.from({ length: 3 }, () => { const h = 0.13 + r() * 0.06, s = mesh(stalkGeo, stemMat), f = mesh(fGeo, fMat), x = (r() - 0.5) * 0.1, z = (r() - 0.5) * 0.1; s.position.set(x, 0, z); f.position.set(x, 0, z); g.add(s, f); return { s, f, h }; });
    return {
      g, height: gr => 0.2 * gr,
      set: gr => {
        const k = ss(gr, 0, 0.8);
        for (const { s, l, h } of stalks) { s.scale.y = h * k + 0.001; l.position.y = h * k; l.scale.setScalar(ss(gr, 0.05, 0.6) + 0.01); }
        for (const { s, f, h } of flowers) { const kf = ss(gr, 0.75, 1); s.scale.y = h * kf + 0.001; f.position.y = h * kf; f.scale.setScalar(kf + 0.001); }
      },
    };
  }
  if (key === 'bluebell') {
    const leaves = Array.from({ length: 5 }, (_, i) => { const l = mesh(bentPlane(0.035, 0.32, 1.3), plantLeaf); l.rotation.set(0.25, i * 1.3, 0, 'YXZ'); g.add(l); return l; });
    const stemPts = [[0, 0, 0], [0, 0.2, 0], [0.03, 0.36, 0], [0.1, 0.41, 0]].map(p => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(stemPts), stemG = new THREE.Group();
    stemG.add(mesh(tube(stemPts, t => 0.004 * (1 - t * 0.4), 5, 10), stemMat));
    const bellGeo = lathe([[0.001, 0], [0.006, 0], [0.011, -0.006], [0.013, -0.018], [0.016, -0.026], [0.021, -0.03]], 12);
    const bellMat = std({ color: 0x4a52d0, roughness: 0.45, side: THREE.DoubleSide });
    const bells = Array.from({ length: 6 }, (_, i) => { const b = mesh(bellGeo, bellMat); b.position.copy(curve.getPoint(0.55 + i * 0.08)).add(new THREE.Vector3(0.005, -0.012, (i % 2 - 0.5) * 0.02)); b.rotation.z = 0.2; stemG.add(b); return b; });
    g.add(stemG);
    return {
      g, height: gr => 0.42 * gr,
      set: gr => { leaves.forEach(l => l.scale.setScalar(0.1 + 0.9 * ss(gr, 0, 0.5))); stemG.scale.setScalar(0.02 + 0.98 * ss(gr, 0.2, 0.85)); bells.forEach(b => b.scale.setScalar(ss(gr, 0.7, 1) + 0.001)); },
    };
  }
  // sunflower
  const stemPts = [[0, 0, 0], [0.02, 0.6, 0], [-0.02, 1.2, 0.02], [0, 1.7, 0.08], [0, 1.8, 0.18]].map(p => new THREE.Vector3(...p));
  const curve = new THREE.CatmullRomCurve3(stemPts), stem = mesh(tube(stemPts, t => 0.02 * (1 - t * 0.4), 7, 16), stemMat); g.add(stem);
  const leafGeo = bentPlane(0.24, 0.32, 1.0), leaves = Array.from({ length: 9 }, (_, i) => {
    const piv = new THREE.Group(), l = mesh(leafGeo, plantLeaf); l.rotation.x = 1.0; piv.rotation.y = i * 2.4; piv.add(l); g.add(piv); return { piv, l, f: 0.1 + i / 9 * 0.8 };
  });
  const head = new THREE.Group(), petals = [];
  for (let ring = 0; ring < 2; ring++) for (let i = 0; i < 21; i++) petals.push(new THREE.PlaneGeometry(0.035, 0.12).translate(0, 0.06, 0).rotateX(0.25 + ring * 0.15).translate(0, 0.1, -ring * 0.004).rotateZ((i + ring * 0.5) / 21 * TAU));
  head.add(mesh(new THREE.CircleGeometry(0.11, 40), std({ map: tex(discC), roughness: 0.9 })), mesh(mergeGeometries(petals), petalMat),
    mesh(new THREE.CircleGeometry(0.13, 24).rotateY(Math.PI).translate(0, 0, -0.01), std({ color: 0x3b5a1e, roughness: 0.8 })));
  head.rotation.x = 0.35; g.add(head);
  return {
    g, height: gr => 1.85 * ss(gr, 0, 0.85) + 0.05,
    set: gr => {
      const h = 0.03 + 0.97 * ss(gr, 0, 0.85);
      stem.scale.set(0.4 + 0.6 * h, h, 0.4 + 0.6 * h);
      for (const { piv, l, f } of leaves) { const p = curve.getPoint(f); piv.position.set(p.x, p.y * h, p.z); l.scale.setScalar(ss(gr, f * 0.6, f * 0.6 + 0.25) + 0.001); }
      const top = curve.getPoint(1); head.position.set(top.x, top.y * h, top.z); head.scale.setScalar(0.15 + 0.85 * ss(gr, 0.65, 1));
      head.children[1].visible = gr > 0.8;
    },
  };
}
