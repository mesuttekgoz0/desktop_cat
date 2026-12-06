// =====================================================================
//  3D KEDİ DENEMESİ
//  Boyalı odanın üstünde, şeffaf bir WebGL katmanında 3D kedi.
//  Oda ölçüleri src/cat.js ile aynı: kedi zeminde x (yatay) ve z (derinlik:
//  0 = ön, 1 = arka duvar) ile konumlanır; arkaya gittikçe yukarı kayar ve küçülür.
//  Kamera ortografik: ekranda 1 birim = 1 yuva pikseli, y yukarı.
// =====================================================================
import * as THREE from '../src/vendor/three/three.module.js';
import { GLTFLoader } from '../src/vendor/three/addons/loaders/GLTFLoader.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? Number(params.get(k)) : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const rand = (a, b) => a + Math.random() * (b - a);

// ---- oda perspektifi (src/cat.js'den) ----
const NEST = 140;
const FRONT_Y = 130, BACK_Y = 113, CAT_S = 0.78, BACK_RATIO = 0.62, DEPTH_PX = 40;
const footY = (z) => FRONT_Y + (BACK_Y - FRONT_Y) * z;
const scaleAt = (z) => CAT_S * (1 + (BACK_RATIO - 1) * z);
const wallX = (y) => 125.1 + (y - 110.1) * 1.3625;
const BED = { x: 112, z: 0.92 };
// 2D kedinin kutusu ölçek 1'de 64px; modelin boyu 0.887 birim (patiler y=0'da)
const MODEL_H = 0.887;
const PX_PER_UNIT = 64 / MODEL_H;

// ---- ayarlar (adres satırından da verilebilir: ?mode=walk&time=dusk&zoom=4&yaw=30&still=1) ----
const st = {
  mode: params.get('mode') || 'spin',
  time: params.get('time') || 'day',
  shade: params.get('shade') || 'soft',
  outline: params.get('outline') || 'none',
  zoom: num('zoom', 3),
  size: num('size', 1.02),
  tilt: num('tilt', 10),
};
const still = params.get('still') === '1';

// ---- oda ----
const SAHNE = window.KEDI_SAHNE;
document.querySelectorAll('.room').forEach((el) => { el.style.backgroundImage = `url("${SAHNE.bg[el.dataset.t]}")`; });
(function placeBed() {
  const el = $('#bedBack'), s = scaleAt(BED.z), w = 66 * s, y = footY(BED.z);
  el.src = SAHNE.bed.src;
  el.style.width = w.toFixed(2) + 'px';
  el.style.left = (BED.x - w / 2).toFixed(2) + 'px';
  el.style.bottom = (NEST - (y + 11 * s)).toFixed(2) + 'px';
})();

// ---- three.js ----
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(0, NEST, NEST, 0, 1, 2000);
camera.position.set(0, 0, 1000);

const amb = new THREE.AmbientLight(0xffffff, 1);
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.position.set(-1, 1.4, 1.1);              // pencere sol üstte
scene.add(amb, sun);
const LIGHTS = {
  day: { amb: [0xfff1e4, 0.62], sun: [0xfff4e0, 0.72] },
  dusk: { amb: [0xffd6b8, 0.55], sun: [0xffb57a, 0.68] },
  night: { amb: [0xaab0ff, 0.42], sun: [0xc4ccff, 0.42] },
};

// sahne kökü -> pivot (patilerin bastığı nokta, kamera eğimi) -> yaw (dönüş) -> bob (yürürken hafif zıplama)
const pivot = new THREE.Group();
const yawG = new THREE.Group();
const bobG = new THREE.Group();
pivot.add(yawG); yawG.add(bobG); scene.add(pivot);

// yer gölgesi (uygulamadaki .shadow ile aynı renk)
const shadow = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, 'rgba(150,80,50,0.36)'); rg.addColorStop(1, 'rgba(150,80,50,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.scale.set(0.95, 0.5, 1); m.position.y = 0.003; m.renderOrder = -1;
  yawG.add(m);
  return m;
})();

// malzemeler
const gradient = new THREE.DataTexture(new Uint8Array([120, 195, 255]), 3, 1, THREE.RedFormat);
gradient.minFilter = gradient.magFilter = THREE.NearestFilter; gradient.needsUpdate = true;
const hullU = { value: 0.01 };
const hullMat = new THREE.MeshBasicMaterial({ color: 0x76472a, side: THREE.BackSide });
hullMat.onBeforeCompile = (sh) => {
  sh.uniforms.uT = hullU;
  sh.vertexShader = 'uniform float uT;\n' + sh.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * uT;');
};
let mats = null;
const meshes = [], hulls = [];

const bin = Uint8Array.from(atob(window.KEDI_3D), (ch) => ch.charCodeAt(0));
new GLTFLoader().parse(bin.buffer, '', (gltf) => {
  const root = gltf.scene;
  const box = new THREE.Box3().setFromObject(root);
  root.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  bobG.add(root);
  const found = [];
  root.traverse((o) => { if (o.isMesh) found.push(o); });   // önce topla: kontur kopyaları da Mesh
  found.forEach((o) => {
    const map = o.material.map;
    map.anisotropy = renderer.capabilities.getMaxAnisotropy();
    mats = mats || {
      toon: new THREE.MeshToonMaterial({ map, gradientMap: gradient }),
      soft: new THREE.MeshLambertMaterial({ map }),
      flat: new THREE.MeshBasicMaterial({ map }),
    };
    meshes.push(o);
    const h = new THREE.Mesh(o.geometry, hullMat);
    o.add(h); hulls.push(h);
  });
  apply();
  requestAnimationFrame(frame);
}, (err) => { console.error(err); $('#info').textContent = 'Model yüklenemedi: ' + err.message; });

// ---- kedi durumu ----
const cat = { x: 62, z: 0.25, yaw: num('yaw', 20) * Math.PI / 180, moving: false };
const walk = { tx: 62, tz: 0.25, wait: 1, faceCam: false };
const TURN = 3.2, SPEED = 20;                 // rad/s, px/s (öndeki ölçekte)

function pickTarget() {
  walk.tz = rand(0, 0.85);
  const half = 0.42 * PX_PER_UNIT * scaleAt(walk.tz) * st.size;
  const lo = 4 + half, hi = Math.min(NEST - 4, wallX(footY(walk.tz)) - 2) - half;
  walk.tx = rand(lo, Math.max(lo, hi));
}

function stepWalk(dt) {
  cat.moving = false;
  if (walk.wait > 0) {
    walk.wait -= dt;
    if (walk.faceCam) cat.yaw += clamp(wrap(-Math.PI / 2 - cat.yaw), -TURN * dt, TURN * dt);
    if (walk.wait <= 0) pickTarget();
    return;
  }
  const dx = walk.tx - cat.x, dzp = (walk.tz - cat.z) * DEPTH_PX, dist = Math.hypot(dx, dzp);
  if (dist < 0.8) { walk.wait = rand(1.2, 3.5); walk.faceCam = Math.random() < 0.5; return; }
  const err = wrap(Math.atan2(dzp, dx) - cat.yaw);   // 0: sağa, +90°: odanın içine, -90°: bize doğru
  cat.yaw += clamp(err, -TURN * dt, TURN * dt);
  if (Math.abs(err) > 0.5) return;                    // önce dön, sonra yürü
  const step = Math.min(dist, SPEED * scaleAt(cat.z) / CAT_S * dt);
  cat.x += dx / dist * step;
  cat.z += dzp / dist * step / DEPTH_PX;
  cat.moving = true;
}

// döndür modunda sürükleme
let drag = null;
$('#nest').addEventListener('pointerdown', (e) => {
  if (st.mode !== 'spin') return;
  drag = { x: e.clientX, yaw: cat.yaw };
  $('#nest').classList.add('dragging'); $('#nest').setPointerCapture(e.pointerId);
});
$('#nest').addEventListener('pointermove', (e) => {
  if (drag) cat.yaw = drag.yaw + (e.clientX - drag.x) * 0.012 * 3 / st.zoom;
});
const endDrag = () => { drag = null; $('#nest').classList.remove('dragging'); };
$('#nest').addEventListener('pointerup', endDrag);
$('#nest').addEventListener('pointercancel', endDrag);

// ---- çizim döngüsü ----
let last = performance.now(), t = 0, frames = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
  if (st.mode === 'walk') stepWalk(dt);
  else if (!drag && !still) cat.yaw += 0.6 * dt;

  const s = scaleAt(cat.z) * st.size * PX_PER_UNIT;
  pivot.position.set(cat.x, NEST - footY(cat.z), 0);
  pivot.scale.setScalar(s);
  pivot.rotation.x = st.tilt * Math.PI / 180;
  yawG.rotation.y = cat.yaw;
  bobG.position.y = cat.moving ? Math.abs(Math.sin(t * 9)) * 0.012 : 0;
  hullU.value = 0.5 / s;                      // kontur kalınlığı ~0.5 yuva pikseli
  renderer.render(scene, camera);

  if (++frames === 5) document.title = 'READY';
  requestAnimationFrame(frame);
}

// ---- panel ----
function apply() {
  document.documentElement.style.setProperty('--z', st.zoom);
  renderer.setPixelRatio(st.zoom * window.devicePixelRatio);
  renderer.setSize(NEST, NEST, false);
  $('#nest').dataset.time = st.time;
  const L = LIGHTS[st.time];
  amb.color.set(L.amb[0]); amb.intensity = L.amb[1] * Math.PI;
  sun.color.set(L.sun[0]); sun.intensity = L.sun[1] * Math.PI;
  if (mats) meshes.forEach((m) => { m.material = mats[st.shade]; });
  canvas.classList.toggle('outline-sil', st.outline === 'sil');
  hulls.forEach((h) => { h.visible = st.outline === 'hull'; });
  document.querySelectorAll('.seg').forEach((seg) => {
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(st[seg.dataset.key]))));
  });
  $('#size').value = st.size; $('#sizeV').textContent = st.size.toFixed(2);
  $('#tilt').value = st.tilt; $('#tiltV').textContent = st.tilt + '°';
}
document.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const k = seg.dataset.key;
  st[k] = k === 'zoom' ? Number(b.dataset.v) : b.dataset.v;
  if (k === 'mode' && st.mode === 'walk') { walk.wait = 0.3; walk.faceCam = false; }
  apply();
}));
$('#size').addEventListener('input', (e) => { st.size = Number(e.target.value); apply(); });
$('#tilt').addEventListener('input', (e) => { st.tilt = Number(e.target.value); apply(); });
apply();
