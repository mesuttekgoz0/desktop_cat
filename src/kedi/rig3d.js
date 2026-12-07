// =====================================================================
//  3D KEDİ (iskeletli, three.js)
//  2D iskeletin (rig.js) yerini alır: aynı poz sınıflarını (#cat.walk, .sleep,
//  .eat ...) ve window.__kedi'deki kedi durumunu okur, kemikleri her karede
//  yumuşak yaylarla hedef poza götürür. Bacaklar iki kemikli IK ile çözülür,
//  böylece patiler her pozda yere basar.
//
//  Model: src/kedi/kedi3d-veri.js (tools/cat3d ile üretilir). Koordinatlar
//  (model uzayı): +x burun yönü, +y yukarı, +z kedinin sağı. Birim: modelin
//  boyu 0.887. Ekranda ortografik kamera: 1 birim = 1 yuva pikseli.
//
//  cat.js ile sözleşme:
//    window.__catTick(dt) -> true: poz hâlâ geçişte (yüksek kare hızı gerekli)
//    window.__cat3d.aligned(ux, uz) -> kedi bu yöne döndü mü (dönmeden yürümesin)
//    <html class="cat3d"> hazır olunca; 2D kedi CSS ile gizlenir.
//  ortam.js ile: window.__ortam.at(x, z) -> pencere ışığının yönü ve kedinin
//    zemindeki güneş lekesinin içinde olma oranı (gölge yönü, aydınlanma).
//
//  Pozlar (#cat sınıfları): walk, sleep (kıvrılmış top), eat, groom, crouch, bat,
//  lookup, happy, blink, twitch, land; boşta: sit (oturma), loaf (ekmek gibi
//  uzanma), stretch (gerinme), knead (yoğurma), chase (kuyruk kovalama).
// =====================================================================
import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';

const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (t) => t * t * (3 - 2 * t);

// görünüm (deneme sayfasında seçildi): boy 1.02, kamera eğimi 10°, yumuşak gölgelendirme, kontur yok
const SIZE = 1.02, TILT = 10 * D2R;
const MODEL_H = 0.887, PX_PER_UNIT = 64 / MODEL_H;
const HEAD_FIX = 13 * D2R;          // model kafası ~13° yana dönük üretilmiş; düzelt
const IDLE_YAW = 0.38;              // boştayken yan yerine hafif bize dönük (3/4) dursun
const SLEEP_YAW = 0.6;              // uykuda biraz daha bize dönük: kıvrılmış gövde de yüz de görünsün
const F = new THREE.Vector3(1, 0, 0), U = new THREE.Vector3(0, 1, 0), R = new THREE.Vector3(0, 0, 1);

// oda: cat.js window.__kedi.room ile verir; yoksa (ör. deneme) aynı varsayılanlar
const ROOM0 = {
  NEST: 140,
  footY: (z) => 130 + (113 - 130) * z,
  scaleAt: (z) => 0.78 * (1 + (0.62 - 1) * z),
};
const room = () => (window.__kedi && window.__kedi.room) || ROOM0;
const reducedMotion = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) || false;

// Işıklar (saate göre):
//  sky/ground: yarım küre ışığı (üstten duvar rengi, alttan tahta zeminden yansıyan sıcak ışık)
//  fill: önden-soldan yumuşak dolgu; win: pencereden gelen ışık (gölgeyi bu düşürür, arkadan
//  kenar ışığı verir); shadow: zemindeki gölgenin koyuluğu; haze: odanın gerisinde kedinin
//  hafifçe oda rengine karışması (derinlik hissi).
const LIGHTS = {
  day: { sky: 0xfff1e4, ground: 0xd9a77a, hemi: 0.62, fill: [0xfff4e0, 0.58], win: [0xfff0d8, 0.28], shadow: 0.17, haze: 0xf6dccb },
  dusk: { sky: 0xffd6b8, ground: 0xd08a68, hemi: 0.56, fill: [0xffb57a, 0.52], win: [0xff9a6a, 0.36], shadow: 0.2, haze: 0xf3c2a2 },
  night: { sky: 0xb4b8ff, ground: 0x8480c0, hemi: 0.64, fill: [0xc4ccff, 0.48], win: [0xb8c4ff, 0.22], shadow: 0.11, haze: 0x9a9ede },
};
// pencere ışığının varsayılan yönü (ortam.js yoksa), zemin çerçevesinde: [sağa, aşağı, bize doğru]
const DEFAULT_LIGHT_DIR = [0.45, -1, 0.9];

start().catch((err) => console.error('[kedi3d]', err));

async function start() {
  const nest = document.getElementById('nest');
  const catEl = document.getElementById('cat');
  if (!window.KEDI_3D || !nest || !catEl) return;

  // ---------- katman ----------
  const canvas = document.createElement('canvas');
  canvas.id = 'cat3d';
  Object.assign(canvas.style, {
    position: 'absolute', left: '0', top: '0', width: room().NEST + 'px', height: room().NEST + 'px',
    zIndex: '2', pointerEvents: 'none',
  });
  catEl.after(canvas);        // yatak ön kenarı (#bedFront) ve mama kabının ön yarısı bunun üstünde kalır
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch (e) { canvas.remove(); return; }       // WebGL yok: 2D kedi kalır
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  let dpr = 0;
  const fit = () => {     // uygulama yakınlaştırması devicePixelRatio'ya yansır; deneme sayfası renderScale verir
    const d = Math.max(1, window.devicePixelRatio || 1) * ((window.__kedi && window.__kedi.renderScale) || 1);
    if (d === dpr) return;
    dpr = d; renderer.setPixelRatio(d); renderer.setSize(room().NEST, room().NEST, false);
  };

  const scene = new THREE.Scene();
  const N = room().NEST;
  const camera = new THREE.OrthographicCamera(0, N, N, 0, 1, 2000);
  camera.position.set(0, 0, 1000);
  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  const fill = new THREE.DirectionalLight(0xffffff, 1);
  fill.position.set(-1, 1.4, 1.1);
  // pencere ışığı: yönü her karede ortam.js'ten (pencereden kediye); gölge haritası kedinin çevresini kapsar
  const winL = new THREE.DirectionalLight(0xffffff, 1);
  winL.castShadow = true;
  winL.shadow.mapSize.set(1024, 1024);
  winL.shadow.radius = 4;
  winL.shadow.bias = -0.0008;
  scene.add(hemi, fill, winL, winL.target);
  const lightNow = {
    sky: new THREE.Color(), ground: new THREE.Color(), fill: new THREE.Color(), win: new THREE.Color(), haze: new THREE.Color(),
    hemi: 0, fillI: 0, winI: 0, shadow: 0, init: false,
  };
  const want = { sky: new THREE.Color(), ground: new THREE.Color(), fill: new THREE.Color(), win: new THREE.Color(), haze: new THREE.Color() };
  const lightDir = new THREE.Vector3(), dirWant = new THREE.Vector3();
  let sunK = 0;                      // kedinin güneş lekesinde olma oranı (yumuşatılmış)

  const pivot = new THREE.Group(), yawG = new THREE.Group();
  pivot.add(yawG); scene.add(pivot);
  const shadowG = new THREE.Group(), shadowYaw = new THREE.Group();
  shadowG.add(shadowYaw); scene.add(shadowG);
  // temas gölgesi: patilerin altındaki yumuşak leke (her zaman)
  const blob = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    rg.addColorStop(0, 'rgba(120,62,38,0.42)'); rg.addColorStop(0.55, 'rgba(130,70,45,0.18)'); rg.addColorStop(1, 'rgba(150,80,50,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.scale.set(0.8, 0.4, 1); m.renderOrder = -1;
    shadowYaw.add(m);
    return m;
  })();
  // gölge: pencere ışığının kediden zemine düşürdüğü gerçek şekilli gölge (yalnızca gölgeyi çizen saydam zemin)
  const floorShadow = new THREE.Mesh(new THREE.PlaneGeometry(4, 4),
    new THREE.ShadowMaterial({ color: 0x5a2e1c, opacity: 0.17, transparent: true, depthWrite: false }));
  floorShadow.rotation.x = -Math.PI / 2; floorShadow.receiveShadow = true; floorShadow.renderOrder = -2;
  shadowG.add(floorShadow);

  // ---------- model ----------
  const bin = Uint8Array.from(atob(window.KEDI_3D), (ch) => ch.charCodeAt(0));
  const gltf = await new GLTFLoader().parseAsync(bin.buffer, '');
  const model = gltf.scene;
  yawG.add(model);
  let skinned = null;
  const B = {};
  model.traverse((o) => { if (o.isSkinnedMesh) skinned = o; if (o.isBone) B[o.name] = o; });
  if (!skinned || !B.root) throw new Error('iskelet bulunamadı');
  skinned.frustumCulled = false;
  skinned.castShadow = true;
  const openMap = skinned.material.map;
  openMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mat = new THREE.MeshLambertMaterial({ map: openMap });
  skinned.material = mat;
  let closedMap = openMap;
  if (window.KEDI_3D_GOZ_KAPALI) {
    closedMap = await new THREE.TextureLoader().loadAsync(window.KEDI_3D_GOZ_KAPALI);
    closedMap.flipY = false;                       // glTF dokularıyla aynı UV yönü
    closedMap.colorSpace = THREE.SRGBColorSpace;
    closedMap.anisotropy = openMap.anisotropy;
  }

  // dinlenme pozu: her kemiğin yerel ve model uzayındaki duruşu
  model.updateMatrixWorld(true);
  const tmpM = new THREE.Matrix4(), tmpS = new THREE.Vector3();
  const rest = {};
  for (const [name, b] of Object.entries(B)) {
    const mp = new THREE.Vector3(), mq = new THREE.Quaternion();
    b.matrixWorld.decompose(mp, mq, tmpS);         // model henüz sahneye bağlı değil: dünya = model uzayı
    rest[name] = { q: b.quaternion.clone(), p: b.position.clone(), mp, mq, mqi: mq.clone().invert() };
  }
  const rootParentQi = new THREE.Quaternion();
  B.root.parent.getWorldQuaternion(rootParentQi).invert();
  const LEGS = ['FL', 'FR', 'HL', 'HR'];
  const legRest = {};
  for (const k of LEGS) {
    const hip = rest['upper_' + k].mp, knee = rest['lower_' + k].mp, ankle = rest['paw_' + k].mp;
    legRest[k] = {
      L1: hip.distanceTo(knee), L2: knee.distanceTo(ankle),
      dUp: knee.clone().sub(hip).normalize(), dLo: ankle.clone().sub(knee).normalize(),
      ankle: ankle.clone(), front: k[0] === 'F', side: k[1],
    };
  }

  // ---------- poz parametreleri (2D iskeletteki gibi kritik sönümlü yaylarla) ----------
  //  pitch: arka patiler çevresinde şaha kalkma (+ burun yukarı), pitchF: ön patiler çevresinde,
  //  pitchS: kalçanın altı çevresinde (oturma: göğüs kalkar, popo yere iner), roll: yana yatma,
  //  curl: omurganın yana kıvrılması (+: kedinin sağına), headTurn/headRoll: kafanın ek dönüşü ve yana
  //  eğilmesi, tailSide: kuyruğun yana sarılması (+: kedinin sağına), breath: nefes derinliği
  const P = {
    walk: 0, run: 0, head: 0, bodyDy: 0, tilt: 0, blink: 0, pitch: 0, pitchF: 0, pitchS: 0, roll: 0, curl: 0,
    headTurn: 0, headRoll: 0,
    tailLift: 5, tailCurl: -6, tailSide: 0, tailAmp: 1, tailFreq: 1.3, earOut: 0, earBack: 0, look: 0, breath: 1,
    lx: [0, 0, 0, 0], ly: [0, 0, 0, 0], lock: [1, 1, 1, 1],
  };
  const T = JSON.parse(JSON.stringify(P));
  const PV = JSON.parse(JSON.stringify(P));
  for (const key of Object.keys(PV)) { if (Array.isArray(PV[key])) PV[key].fill(0); else PV[key] = 0; }
  const RATE = { blink: 52, walk: 10, run: 9, pitch: 16, tailFreq: 4, breath: 3 };
  function spring(p, v, target, w, dt) {
    const x = p - target, e = Math.exp(-w * dt), k = (v + w * x) * dt;
    return [target + (x + k) * e, (v - w * k) * e];
  }
  function settle(dt) {
    let gap = 0;
    for (const key of Object.keys(T)) {
      if (Array.isArray(T[key])) {
        for (let i = 0; i < 4; i++) {
          [P[key][i], PV[key][i]] = spring(P[key][i], PV[key][i], T[key][i], 15, dt);
          gap = Math.max(gap, (Math.abs(T[key][i] - P[key][i]) + Math.abs(PV[key][i]) * 0.1) * 40);
        }
      } else {
        [P[key], PV[key]] = spring(P[key], PV[key], T[key], RATE[key] || 12.5, dt);
        const big = key === 'blink' || key === 'walk' || key === 'run' || key === 'look' ? 40
          : key === 'bodyDy' ? 400 : 1;
        gap = Math.max(gap, (Math.abs(T[key] - P[key]) + Math.abs(PV[key]) * 0.1) * big);
      }
    }
    return gap;
  }

  // ---------- yön (yaw) ----------
  // 0: sağa bakar, +90°: odanın içine, -90°: bize. cat.js yürümeden önce aligned() ile sorar.
  const head = { yaw: 0, v: 0, intent: 0, intentAt: -1, frame: 0, init: false };
  window.__cat3d = {
    ready: false,
    // yerken ağzın patilerin ortasına yatay uzaklığı (ölçek 1, sağa bakarken; cat.js mama kabına
    // bu kadar geride durur). Değer __cat3d.mouth() ile ölçüldü; yeme pozu değişirse yeniden ölç.
    mouthDX: 26.8,
    aligned(ux, uz) {
      if (!window.__cat3d.ready || !Number.isFinite(ux) || !Number.isFinite(uz)) return true;
      head.intent = Math.atan2(uz, ux); head.intentAt = head.frame;
      return Math.abs(wrap(head.intent - head.yaw)) < 0.45;
    },
  };

  let time = 0, phase = 0, nearSign = 1, chaseDir = 1;
  // nefes ve kuyruk fazları her karede biriktirilir. "time × frekans" kullanılsaydı, frekans poz değişiminde
  // yumuşakça değişirken (time büyüdükçe daha çok) faz yüzlerce tur atlar ve kedi titrerdi.
  let breathPh = 0, tailPh = 0, tailPh2 = 0;
  const since = {};                  // zamanlı pozların başlangıcı (gerinme, kuyruk kovalama, ekmek)
  function targets(k, air, yawVel) {
    const c = catEl.classList;
    for (const n of ['stretch', 'chase', 'loaf', 'sleep']) {
      if (c.contains(n)) { if (since[n] == null) { since[n] = time; if (n === 'chase') chaseDir = nearSign; } } else since[n] = null;
    }
    const walking = c.contains('walk') && !air;
    const still = !walking && !air;
    const sleep = c.contains('sleep'), eat = c.contains('eat'), groom = c.contains('groom');
    const happy = c.contains('happy'), crouch = c.contains('crouch'), bat = c.contains('bat');
    const look = c.contains('lookup'), land = c.contains('land'), twitch = c.contains('twitch');
    const sit = still && c.contains('sit'), loaf = still && c.contains('loaf'), knead = still && c.contains('knead');
    const stretch = still && c.contains('stretch'), chase = !air && c.contains('chase');
    const st = stretch ? time - since.stretch : 0;
    const bow = stretch && st < 1.7, hindStretch = stretch && st >= 1.7;
    const lt = loaf ? time - since.loaf : 0;
    const slowBlink = loaf && lt % 4.6 > 3.9;       // ekmek pozunda ağır ağır göz kırpar
    const vel = k.vel != null ? k.vel : k.speed || 0;
    // zıplama: kalkışta arka ayaklar üstünde şaha kalkar, ön patiler yukarı uzanır (yukarıdaki
    // lazere/yumağa daha çok); tepeden sonra öne eğilir ve ön patilerle iner. vy < 0: yükseliyor.
    const vy = k.vy || 0, rising = air && vy < 0;
    const reach = look ? 1 : 0.55;
    T.pitch = air ? (rising ? (30 + 14 * reach) * clamp(-vy / 220, 0.5, 1) : clamp(16 - vy / 9, -12, 16))
      : bow ? -23 : 0;
    T.pitchF = hindStretch ? 4 : 0;
    T.pitchS = sit ? 32 : 0;
    T.roll = sleep ? -8 * nearSign : 0;
    T.curl = sleep ? 30 * nearSign : chase ? 30 * chaseDir : 0;
    T.headTurn = sleep ? 30 * nearSign : chase ? 34 * chaseDir : 0;
    T.headRoll = sleep ? 16 * nearSign : sit ? 5 * nearSign : 0;      // yana eğik kafa (uykuda, otururken hafifçe)
    // yerinde dönerken patiler sırayla kalkar (yoksa kedi döner tabla üstündeymiş gibi patileri yerde kayarak döner)
    // (patiler yetişene kadar adım sürer: dönüş bitince yerde çarpık kalan pati kaymasın)
    const turning = still && !sleep && !sit && !loaf && !knead && !stretch && !eat && !groom
      && (Math.abs(yawVel) > 0.8 || plantOff.some((o) => Math.abs(o) > 0.06));
    T.walk = walking ? clamp(vel / 18, 0, 1) : chase ? 0.9 : turning ? clamp(Math.abs(yawVel) * 0.3, 0, 0.75) : 0;
    T.run = walking && vel > 60 ? 1 : 0;
    // (oturunca gövde 32° kalktığı için kafa o kadar aşağı eğilir ki ileri baksın)
    T.head = air ? (look ? -6 : 10) : sleep ? 44 : eat ? 55 : groom ? 26 : bow ? -24 : hindStretch ? -10 : sit ? 26
      : knead ? 8 + 2 * Math.sin(time * 5.5) : loaf ? 8 : look ? -15 : bat ? 6 : crouch ? 6 : chase ? 10 : 0;
    T.bodyDy = sleep ? 0.2 : loaf ? 0.16 : sit ? 0.15 : eat ? 0.05 : groom ? 0.036 : land ? 0.049 : crouch ? 0.058
      : bat ? 0.027 : knead ? 0.04 : chase ? 0.03 : bow ? 0.02 : hindStretch ? 0.03 : happy ? 0.01 : walking || turning ? 0.016 : 0;
    T.tilt = eat ? 15 : sleep ? -2 : crouch ? 1.5 : knead ? 3 + 1.2 * Math.sin(time * 5.5) : 0;
    T.blink = (sleep || eat || groom || happy || knead || slowBlink || (bow && st > 0.4) || c.contains('blink')) ? 1 : 0;
    T.tailLift = sleep ? 96 : loaf ? 90 : sit ? 62 : air ? 40 : crouch ? 55 : chase ? 62 : bow ? -14 : walking ? 12 : 5;
    T.tailCurl = sleep ? 8 : sit || loaf ? 3 : crouch ? -4 : -6;
    T.tailSide = sleep ? 60 * nearSign : loaf || sit ? 42 * nearSign : chase ? 48 * chaseDir : 0;
    T.tailAmp = sleep ? 0.12 : loaf || sit ? 0.3 : bow ? 0.3 : happy ? 1.7 : knead ? 1.2 : crouch ? 1.4 : walking ? 1.2 : 1;
    T.tailFreq = sleep ? 0.6 : happy ? 3.4 : knead ? 2.2 : crouch ? 6 : walking ? 2.4 : 1.3;
    T.earOut = crouch ? 28 : twitch ? 22 : sleep ? 16 : loaf ? 6 : 0;
    T.earBack = air ? 14 : crouch ? 25 : bow ? 18 : twitch ? 10 : sleep ? 8 : 0;
    T.breath = sleep ? 2.2 : loaf ? 1.4 : 1;
    const busyPose = sleep || eat || groom || crouch || bat || walking || air || knead || stretch || chase;
    T.look = happy ? 1 : busyPose ? 0 : sit ? 0.9 : loaf ? 0.55 : 0.85;
    // bacaklar: [ön-sol, ön-sağ, arka-sol, arka-sağ]; "yakın" = kameraya bakan taraf
    const near = nearSign > 0 ? 'R' : 'L';
    const dream = sleep && (time - since.sleep) % 7.3 > 7.05;      // uykuda arada bir pati seğirir
    LEGS.forEach((leg, i) => {
      const front = leg[0] === 'F', nearFront = leg === 'F' + near;
      T.lx[i] = 0; T.ly[i] = 0; T.lock[i] = air ? 0 : 1;
      if (air) {      // gövdeye göre (gövde şaha kalkınca patiler onunla döner)
        if (rising) {
          // ön patiler omuzdan ileri-yukarı uzanır (gövde de şaha kalktığı için dünyada neredeyse dik yukarı)
          T.lx[i] = front ? 0.15 + 0.06 * reach : -0.07;
          T.ly[i] = front ? 0.22 + 0.14 * reach + (nearFront ? 0.03 : 0) : -0.02;
        } else {
          T.lx[i] = front ? 0.10 : -0.03;
          T.ly[i] = front ? 0.0 : 0.05;
        }
        return;
      }
      // uyku/ekmek: patiler gövdenin altına toplanır (uykuda ön patiler çenenin altına uzanır)
      if (sleep) { T.lx[i] = front ? 0.06 : 0.1; if (dream && nearFront) T.ly[i] = 0.03; }
      if (loaf) T.lx[i] = front ? -0.03 : 0.1;
      if (sit) T.lx[i] = front ? -0.15 : 0.05;              // ön ayaklar omuzların altında dik, arka patiler öne
      if (bow) T.lx[i] = front ? 0.22 : -0.02;              // gerinme: ön patiler ileri uzanır, popo havada
      if (hindStretch) T.lx[i] = front ? 0.05 : -0.1;      // ... sonra arka bacaklar geriye (patiler yerde)
      if (knead && front) {                                // yoğurma: ön patiler sırayla basar
        const p = Math.max(0, Math.sin(time * 5.5 + (leg === 'FL' ? 0 : Math.PI)));
        T.lx[i] = 0.02 + 0.015 * p; T.ly[i] = 0.04 * p;
      }
      if (bat && nearFront) { T.lx[i] = 0.13; T.ly[i] = 0.17; T.lock[i] = 0; }
      if (groom && nearFront) { T.lx[i] = 0.16; T.ly[i] = 0.29 + 0.015 * Math.sin(time * 13); T.lock[i] = 0; }
    });
    return { sleep, chase };
  }

  // ---------- kemik yardımcıları ----------
  const qa = new THREE.Quaternion(), va = new THREE.Vector3();
  function addRot(name, axis, ang) {         // model uzayındaki eksen etrafında, kemiğin kendi ekleminde
    if (!ang) return;
    const r = rest[name];
    va.copy(axis).applyQuaternion(r.mqi).normalize();
    B[name].quaternion.multiply(qa.setFromAxisAngle(va, ang));
  }
  const sceneInv = new THREE.Matrix4();
  const mPos = (obj, out) => out.setFromMatrixPosition(obj.matrixWorld).applyMatrix4(sceneInv);
  const mQuat = (obj, out) => { tmpM.multiplyMatrices(sceneInv, obj.matrixWorld).decompose(va, out, tmpS); return out; };

  const SOFT_IK = 0.97;
  const plantOff = [0, 0, 0, 0];                    // yerdeki patinin gövdeye göre dönüş farkı (yaw, radyan)
  const legGap = { FL: 0, FR: 0, HL: 0, HR: 0 };   // patinin hedefe ulaşamadığı mesafe (denemeler için)
  const H = new THREE.Vector3(), K = new THREE.Vector3(), Tg = new THREE.Vector3(), dir = new THREE.Vector3();
  const perp = new THREE.Vector3(), hint = new THREE.Vector3();
  const qParent = new THREE.Quaternion(), qUp = new THREE.Quaternion(), qLo = new THREE.Quaternion();
  const qPaw = new THREE.Quaternion(), qFlex = new THREE.Quaternion();
  function solveLeg(k, target, flex, bq) {      // bq: gövdenin dönüşü (havadaki bacak onunla döner)
    const L = legRest[k];
    const up = B['upper_' + k], lo = B['lower_' + k], paw = B['paw_' + k];
    mPos(up, H);
    mQuat(up.parent, qParent);
    dir.copy(target).sub(H);
    // yumuşak IK: hedef uzaklaştıkça bacak yavaş yavaş düzleşir. Sert sınırda diz, bacak tam gerildiği anda
    // bir karede kilitlenip sıçrıyordu (arka bacaklar dururken bile neredeyse düz).
    const need = dir.length(), reach = L.L1 + L.L2, soft = SOFT_IK * reach, slack = 0.999 * reach - soft;
    const d = Math.max(Math.abs(L.L1 - L.L2) + 1e-4, need > soft ? soft + slack * (1 - Math.exp(-(need - soft) / slack)) : need);
    legGap[k] = need - d;
    dir.normalize();
    const a = (L.L1 * L.L1 - L.L2 * L.L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L.L1 * L.L1 - a * a));
    hint.copy(F).multiplyScalar(L.front ? -1 : 1).addScaledVector(U, 0.15).applyQuaternion(bq);   // dirsek geriye, diz ileri
    perp.copy(hint).addScaledVector(dir, -hint.dot(dir));
    if (perp.lengthSq() < 1e-8) perp.copy(F); perp.normalize();
    K.copy(H).addScaledVector(dir, a).addScaledVector(perp, h);
    Tg.copy(H).addScaledVector(dir, d);
    qUp.setFromUnitVectors(L.dUp, va.copy(K).sub(H).normalize()).multiply(rest['upper_' + k].mq);
    up.quaternion.copy(qParent).invert().multiply(qUp);
    qLo.setFromUnitVectors(L.dLo, va.copy(Tg).sub(K).normalize()).multiply(rest['lower_' + k].mq);
    lo.quaternion.copy(qUp).invert().multiply(qLo);
    qPaw.copy(bq).multiply(qFlex.setFromAxisAngle(R, flex)).multiply(rest['paw_' + k].mq);
    paw.quaternion.copy(qLo).invert().multiply(qPaw);
  }

  // ---------- poz uygula ----------
  const drop = new THREE.Vector3(), target = new THREE.Vector3(), bodyTarget = new THREE.Vector3();
  const bodyQ = new THREE.Quaternion(), bodyT = new THREE.Vector3(), qMix = new THREE.Quaternion(), v2 = new THREE.Vector3();
  const qr = new THREE.Quaternion(), qRoot = new THREE.Quaternion();
  const J = rest.root.mp;                                    // kök eklemi (model uzayı)
  const PIVOT_HIND = new THREE.Vector3(-0.13, 0.03, 0);      // şaha kalkma / gerinme: arka patiler
  const PIVOT_FRONT = new THREE.Vector3(0.22, 0.03, 0);      // arka bacak gerinmesi: ön patiler
  const PIVOT_SIT = new THREE.Vector3(-0.2, 0.12, 0);        // oturma: kalçanın altı
  const PIVOT_ROLL = new THREE.Vector3(0, 0.02, 0);          // yana yatma: gövdenin altı
  // gövde dönüşümü (kök): v -> bodyQ·(v - J) + J + bodyT
  const toBody = (v) => v.sub(J).applyQuaternion(bodyQ).add(J).add(bodyT);
  function turnBody(axis, deg, p) {          // gövdeyi p noktası çevresinde döndür (öncekilerin üstüne)
    if (!deg) return;
    qr.setFromAxisAngle(axis, deg * D2R);
    bodyT.copy(v2.copy(J).add(bodyT).sub(p).applyQuaternion(qr).add(p).sub(J));
    bodyQ.premultiply(qr);
  }
  function pose(k, yawVel, dYaw, dt, chasing) {
    for (const [name, b] of Object.entries(B)) { b.quaternion.copy(rest[name].q); b.position.copy(rest[name].p); }
    const run = P.run, walk = P.walk;
    const breathe = Math.sin(breathPh) * (1 - walk * 0.6);
    const bob = lerp(0.006, 0.014, run) * walk * (0.5 - 0.5 * Math.cos(phase * 4 * Math.PI));
    const dy = P.bodyDy + bob - 0.003 * P.breath * breathe;
    drop.set(0, -dy, 0);
    // kök: oturma (ön patiler çevresinde), şaha kalkma/gerinme (arka patiler çevresinde), yana yatma, alçalma
    bodyQ.identity(); bodyT.set(0, 0, 0);
    turnBody(R, P.pitchF, PIVOT_FRONT);
    turnBody(R, P.pitchS, PIVOT_SIT);
    turnBody(R, P.pitch, PIVOT_HIND);
    turnBody(F, P.roll, PIVOT_ROLL);
    bodyT.add(drop);
    B.root.quaternion.multiply(qRoot.copy(rest.root.mqi).multiply(bodyQ).multiply(rest.root.mq));
    B.root.position.add(v2.copy(bodyT).applyQuaternion(rootParentQi));

    // gövde: eğim + nefes, yürürken kıvrılma, dönerken omurga bükülür, uykuda/kovalarken yana kıvrılır
    const bend = clamp(yawVel * 0.06, -0.35, 0.35);
    const sway = 4 * D2R * walk * Math.sin(2 * Math.PI * phase);
    addRot('hips', R, -P.tilt * D2R);
    addRot('chest', R, -P.tilt * D2R + 0.8 * D2R * P.breath * breathe);
    addRot('chest', U, bend + sway - P.curl * D2R);
    addRot('hips', U, -bend * 0.6 - sway + 0.8 * P.curl * D2R);

    // kafa: eğilme (+ aşağı), kameraya bakma, mutluyken sallanma, yerken kemirme
    const cs = catEl.classList;
    const toCam = clamp(wrap(-Math.PI / 2 - head.yaw), -0.75, 0.75);
    const nibble = cs.contains('eat') ? 3 * Math.sin(time * 18) : 0;
    addRot('head', U, HEAD_FIX + toCam * P.look * 0.8 + bend * 0.5 - P.headTurn * D2R);
    addRot('head', R, -(P.head + nibble) * D2R - 3 * D2R * walk * Math.sin(4 * Math.PI * phase));
    addRot('head', F, P.headRoll * D2R + (cs.contains('happy') ? 6 * D2R * Math.sin(time * 1.7) : 0));

    // kulaklar: dışa (L için -x ekseni) ve geriye yatar
    addRot('ear_L', F, -P.earOut * D2R); addRot('ear_L', R, P.earBack * D2R);
    addRot('ear_R', F, P.earOut * D2R); addRot('ear_R', R, P.earBack * D2R);

    // kuyruk: kökten geriye yatma (R), boğum boğum öne/arkaya kıvrılma (R), yanlara gecikmeli dalga (F).
    // Dik duran kuyrukta yana sallanma F ekseni etrafındadır (U etrafında döndürmek yalnızca burar).
    // Çocuk boğumlarda eksen ebeveynin dönüşüyle taşınır: kuyruk geriye yatınca F yukarıyı gösterir,
    // böylece aynı dalga yerde yatan kuyruğu yatay kıvırır (tailSide > 0: kedinin sağına sarılır).
    addRot('tail_1', R, P.tailLift * D2R);
    for (let j = 1; j <= 5; j++) {
      const amp = P.tailAmp * (3 + 2.5 * j) * D2R * (reducedMotion ? 0.3 : 1);
      addRot('tail_' + j, F, amp * Math.sin(tailPh - 0.7 * j) + P.tailSide * D2R * (j > 1 ? 1 : 0.7));
      addRot('tail_' + j, R, (j > 1 ? P.tailCurl * D2R : 0) + 0.4 * amp * Math.sin(tailPh2 - 0.5 * j));
    }

    // bacaklar: yürüyüş döngüsü + poz ofsetleri, IK ile yere bastır
    model.updateMatrixWorld(true);
    sceneInv.copy(model.matrixWorld).invert();
    const vel = k.vel != null ? k.vel : 0;
    const sPx = PX_PER_UNIT * room().scaleAt(k.z || 0) * SIZE;
    const f = Math.max(0.01, lerp(1.5, 3.2, run) * (0.4 + 0.6 * walk) * (vel > 0 ? clamp(vel / 34, 0.5, 1.6) : 1));
    const stride = Math.min(0.085, (vel / sPx) / (4 * f)) * walk;
    const lift = lerp(0.035, 0.055, run) * walk;
    LEGS.forEach((leg, i) => {
      const L = legRest[leg];
      // adım sırası: arka-yakın, ön-yakın, arka-uzak, ön-uzak (koşarken sıçrama)
      const nearLeg = (L.side === 'R') === (nearSign > 0);
      const ph0 = run > 0.5
        ? (L.front ? 0.5 : 0) + (nearLeg ? 0 : 0.12)
        : (L.front ? 0.25 : 0) + (nearLeg ? 0 : 0.5);
      const ph = 2 * Math.PI * (phase + ph0);
      const swing = Math.max(0, Math.cos(ph));
      target.copy(L.ankle)
        .addScaledVector(F, stride * Math.sin(ph) + P.lx[i])
        .addScaledVector(U, lift * swing + P.ly[i]);
      // dönüş: yerdeki pati dünyada sabit kalır (gövde döndükçe model uzayında ters döner), havadayken gövdeye yetişir.
      // Adım atılmıyorsa (dururken, otururken) patiler yavaşça gövdeyle hizalanır.
      if (P.walk < 0.05 || P.lock[i] < 0.5 || chasing) plantOff[i] *= Math.exp(-dt * 8);
      else if (swing > 0) plantOff[i] *= Math.exp(-dt * 14);
      else plantOff[i] = clamp(plantOff[i] - dYaw, -0.3, 0.3);
      if (Math.abs(plantOff[i]) > 1e-4) target.applyAxisAngle(U, plantOff[i]);
      // kilit 0: bacak gövdeyle birlikte hareket eder (havada, pati atarken)
      const free = 1 - P.lock[i];
      target.lerp(toBody(bodyTarget.copy(target)), free);
      if (P.lock[i] > 0.5) target.y = Math.max(target.y, L.ankle.y - 0.005);
      solveLeg(leg, target, -0.6 * swing, qMix.identity().slerp(bodyQ, free));
      B['upper_' + leg].updateMatrixWorld(true);
    });
  }

  // ---------- ana kare ----------
  let lastYaw = 0, shown = false;
  const footW = new THREE.Vector3();
  function tick(dt) {
    const k = (window.__kedi && window.__kedi.cat) || { x: 70, z: 0.15, y: 0, v: 0, ux: 1, uz: 0, dir: 1 };
    const face = (window.__kedi && window.__kedi.face) || { p: 0 };
    fit();
    time += dt; head.frame++;
    const air = (k.y || 0) < -1.5;
    const cl = catEl.classList;
    const sleeping = cl.contains('sleep'), chasing = cl.contains('chase') && !air && !reducedMotion;

    // hedef yön (head.yaw sarılmadan sürekli tutulur; yay en kısa yoldan döner)
    let wantYaw;
    const idle = sleeping ? SLEEP_YAW : IDLE_YAW;
    if (window.__kedi && window.__kedi.yawOverride != null) wantYaw = window.__kedi.yawOverride;
    else if (head.intentAt >= head.frame - 1) wantYaw = head.intent;
    else if ((k.v || 0) > 2) wantYaw = Math.atan2(k.uz || 0, k.ux || 1);
    else wantYaw = (k.dir || 1) > 0 ? -idle : Math.PI + idle;
    if (face.p > 0) wantYaw = wantYaw + wrap(-Math.PI / 2 - wantYaw) * ease(face.p);
    if (!head.init || reducedMotion) { head.yaw = wantYaw; head.v = 0; head.init = true; }
    const err = wrap(wantYaw - head.yaw);
    if (chasing && since.chase != null) {
      // kuyruk kovalama: kafa kuyruğun olduğu yana dönük, o yöne fırıl fırıl döner (+ kıvrım = sağa = yaw azalır)
      head.v = lerp(head.v, -5.2 * chaseDir, 1 - Math.exp(-6 * dt));
      head.yaw += head.v * dt;
    } else {
      [head.yaw, head.v] = spring(head.yaw, head.v, head.yaw + err, 9, dt);
    }
    const dYaw = head.yaw - lastYaw, yawVel = dYaw / Math.max(dt, 1e-3); lastYaw = head.yaw;
    if (!chasing && Math.abs(Math.cos(head.yaw)) > 0.2) nearSign = Math.cos(head.yaw) > 0 ? 1 : -1;

    targets(k, air, chasing ? 0 : yawVel);
    const gap = settle(dt);
    const vel = k.vel != null ? k.vel : 0;
    // yerinde dönerken adımlar dönüş hızıyla sıklaşır (yavaş adımla pati gövdeye yetişemez)
    const stepRate = vel > 0 ? clamp(vel / 34, 0.5, 1.6) : chasing ? 1 : 1 + clamp(Math.abs(yawVel) / 4, 0, 1.2);
    phase = (phase + dt * lerp(1.5, 3.2, P.run) * (0.4 + 0.6 * P.walk) * stepRate) % 1;
    breathPh = (breathPh + dt * 2 * Math.PI / lerp(3.3, 4.6, clamp(P.breath - 1, 0, 1))) % (2 * Math.PI);
    tailPh = (tailPh + dt * P.tailFreq) % (2 * Math.PI);
    tailPh2 = (tailPh2 + dt * 0.7 * P.tailFreq) % (2 * Math.PI);
    mat.map = P.blink > 0.5 ? closedMap : openMap;

    // yerleşim: patilerin bastığı nokta, derinliğe göre ölçek, zıplama
    const r = room(), cs = r.scaleAt(k.z || 0), s = cs * SIZE * PX_PER_UNIT;
    const fy = r.footY(k.z || 0);
    pivot.position.set(k.x, r.NEST - (fy + (k.y || 0) * cs), 0);
    pivot.scale.setScalar(s); pivot.rotation.x = TILT;
    yawG.rotation.y = head.yaw;
    shadowG.position.set(k.x, r.NEST - fy, 0); shadowG.scale.setScalar(s); shadowG.rotation.x = TILT;   // zemin patilerin düzleminde (gölge doğru yere düşsün)
    shadowYaw.rotation.y = head.yaw;
    const sh = clamp(1 + (k.y || 0) / 90, 0.2, 1);
    blob.scale.set(0.8 * sh, 0.4 * sh, 1);
    blob.material.opacity = (sleeping ? 0.75 : 1) * (0.45 + 0.55 * sh);

    // ışık: odanın saatine yumuşakça uy; pencere ışığının yönü ve güneş lekesi ortam.js'ten
    const Lt = LIGHTS[nest.dataset.time] || LIGHTS.day;
    const o = window.__ortam && window.__ortam.at ? window.__ortam.at(k.x, k.z || 0) : null;
    const dw = (o && o.dir) || DEFAULT_LIGHT_DIR;
    dirWant.set(dw[0], dw[1], dw[2]).normalize().applyAxisAngle(F, TILT);   // zemin çerçevesi → dünya (kedi gibi eğik)
    if (!lightNow.init) lightDir.copy(dirWant);
    const lt = lightNow.init ? 1 - Math.exp(-dt / 1.2) : 1;
    sunK = lerp(sunK, o ? o.k : 0, lightNow.init ? 1 - Math.exp(-dt / 0.35) : 1);
    want.sky.set(Lt.sky); want.ground.set(Lt.ground); want.fill.set(Lt.fill[0]); want.win.set(Lt.win[0]); want.haze.set(Lt.haze);
    const lightGap = Math.abs(lightNow.hemi - Lt.hemi) + Math.abs(lightNow.winI - Lt.win[1]) + Math.abs(lightNow.sky.b - want.sky.b)
      + lightDir.distanceTo(dirWant) + Math.abs(sunK - (o ? o.k : 0));
    for (const key of ['sky', 'ground', 'fill', 'win', 'haze']) lightNow[key].lerp(want[key], lt);
    lightNow.hemi = lerp(lightNow.hemi, Lt.hemi, lt); lightNow.fillI = lerp(lightNow.fillI, Lt.fill[1], lt);
    lightNow.winI = lerp(lightNow.winI, Lt.win[1], lt); lightNow.shadow = lerp(lightNow.shadow, Lt.shadow, lt);
    lightDir.lerp(dirWant, lt).normalize();
    lightNow.init = true;
    hemi.color.copy(lightNow.sky); hemi.groundColor.copy(lightNow.ground); hemi.intensity = lightNow.hemi * Math.PI;
    fill.color.copy(lightNow.fill); fill.intensity = lightNow.fillI * (1 - 0.15 * sunK) * Math.PI;
    winL.color.copy(lightNow.win); winL.intensity = lightNow.winI * (1 + 1.9 * sunK) * Math.PI;   // güneş lekesinde parlar
    // gölge: odanın genel pencere ışığında silik ve yumuşak, güneş lekesinin içinde koyu ve net
    floorShadow.material.opacity = lightNow.shadow * (0.75 + 1.1 * sunK) * (sleeping ? 0.7 : 1);
    winL.shadow.radius = lerp(6, 2.5, sunK);
    // pencere ışığı kedinin patilerine yönelir; gölge kamerası kediyi (ve zıplamayı) kapsar
    footW.set(k.x, r.NEST - fy, 0);
    winL.target.position.copy(footW);
    winL.position.copy(footW).addScaledVector(lightDir, -500);
    const sc = winL.shadow.camera, b = 1.4 * s;
    sc.left = -b; sc.right = b; sc.top = b; sc.bottom = -b; sc.near = 300; sc.far = 700; sc.updateProjectionMatrix();
    // derinlik: odanın gerisindeyken kedi oda rengine hafifçe karışır (havadaki ışık)
    mat.emissive.copy(lightNow.haze).multiplyScalar(0.1 * clamp(k.z || 0, 0, 1));

    pose(k, yawVel, dYaw, dt, chasing);
    renderer.render(scene, camera);
    if (!shown) { shown = true; document.documentElement.classList.add('cat3d'); }
    return gap > 0.6 || Math.abs(err) > 0.02 || Math.abs(head.v) > 0.05 || lightGap > 0.01 || chasing;
  }

  // ağız noktası (yuva pikseli, y aşağı): mama kabıyla hizalamak ve denemek için
  const MOUTH = new THREE.Vector3(0.485, 0.588, 0.045);
  const headRestInv = new THREE.Matrix4().compose(rest.head.mp, rest.head.mq, new THREE.Vector3(1, 1, 1)).invert();
  window.__cat3d.mouth = () => {
    const m = MOUTH.clone().applyMatrix4(headRestInv).applyMatrix4(B.head.matrixWorld);
    return { x: m.x, y: room().NEST - m.y };
  };
  // bir kemiğin eklem noktası (yuva pikseli, y aşağı) ve dinlenme pozundaki bacak uzunlukları: denemeler için
  window.__cat3d.bone = (name) => {
    const p = new THREE.Vector3().setFromMatrixPosition(B[name].matrixWorld);
    return { x: p.x, y: room().NEST - p.y };
  };
  window.__cat3d.legGap = (leg) => legGap[leg] * PX_PER_UNIT * SIZE * room().scaleAt((window.__kedi.cat || {}).z || 0);

  window.__catTick = tick;
  window.__cat3d.ready = true;
  window.__cat3d.tick = tick;
}
