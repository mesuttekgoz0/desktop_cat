// İskelet denemesi: cat.js'in yerine geçen küçük bir sürücü.
// window.__kedi.cat'i doldurur, #cat'e poz sınıflarını koyar ve her karede
// window.__catTick(dt)'yi (rig3d.js) çağırır.
// Adres satırından: ?pose=sleep&time=night&zoom=4&yaw=-60&x=60&z=0.3&t=2.5
//   t: ekran görüntüsünden önce sahte zamanda bu kadar saniye ilerlet (pozlar otursun)
//   tread=26: koşu bandı; kedi yaw yönünde bu hızla yürür ama yerinde kalır (adım incelemek için)
//   pose=jump&jv=240&look=1: cat.js'teki gibi zıplama (look=1: lazer yukarıda, yukarı bakar)
//   freeze=1: t kadar ilerledikten sonra zamanı durdur (kare kare inceleme)
//   ortam=0: pencere ışığı katmanlarını gizle (karşılaştırma için)
(function () {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const num = (k, d) => (params.has(k) ? Number(params.get(k)) : d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  const NEST = 140, FRONT_Y = 130, BACK_Y = 113, CAT_S = 0.78, BACK_RATIO = 0.62, DEPTH_PX = 40;
  const footY = (z) => FRONT_Y + (BACK_Y - FRONT_Y) * z;
  const scaleAt = (z) => CAT_S * (1 + (BACK_RATIO - 1) * z);
  const wallX = (y) => 125.1 + (y - 110.1) * 1.3625;
  const BED = { x: 112, z: 0.92 };

  const SAHNE = window.KEDI_SAHNE;
  document.querySelectorAll('.room').forEach((el) => { el.style.backgroundImage = `url("${SAHNE.bg[el.dataset.t]}")`; });
  (function placeBed() {
    const el = $('#bedBack'), s = scaleAt(BED.z), w = 66 * s, y = footY(BED.z);
    el.src = SAHNE.bed.src;
    el.style.width = w.toFixed(2) + 'px';
    el.style.left = (BED.x - w / 2).toFixed(2) + 'px';
    el.style.bottom = (NEST - (y + 11 * s)).toFixed(2) + 'px';
  })();

  const st = { pose: params.get('pose') || 'idle', time: params.get('time') || 'day', zoom: num('zoom', 3) };
  const cat = { x: num('x', 62), z: num('z', 0.25), y: 0, vy: 0, v: 0, vel: 0, ux: 1, uz: 0, dir: 1, speed: 26 };
  const face = { p: 0 };
  window.__kedi = {
    cat, face,
    get renderScale() { return st.zoom; },
    room: { NEST, footY, scaleAt },
    yawOverride: params.has('yaw') ? num('yaw', 0) * Math.PI / 180 : null,
  };

  const catEl = $('#cat');
  const POSES = ['walk', 'sleep', 'eat', 'groom', 'crouch', 'bat', 'lookup', 'happy', 'blink', 'land',
    'sit', 'loaf', 'stretch', 'knead', 'chase'];
  if (params.get('ortam') === '0') document.body.classList.add('no-ortam');
  const roam = { tx: cat.x, tz: cat.z, wait: 0.5 };
  let jumpT = -1, landT = 0, blinkT = rand(2, 4);

  function setPose(p) {
    st.pose = p;
    POSES.forEach((c) => catEl.classList.remove(c));
    if (['sleep', 'eat', 'groom', 'crouch', 'bat', 'lookup', 'happy', 'sit', 'loaf', 'stretch', 'knead', 'chase'].includes(p)) catEl.classList.add(p);
    if (p === 'sleep') cat.dir = -1;          // uygulamadaki gibi: yatakta yüzü odaya dönük
    if (p === 'jump') { jumpT = 0; cat.vy = -num('jv', 240); cat.y = -0.01; }
    if (p === 'roam' || p === 'run') roam.wait = 0.2;
    cat.speed = p === 'run' ? 80 : 26;
  }

  function step(dt) {
    // zıplama: cat.js ile aynı fizik (G = 900 px/s²), inişte kısa "land" çömelmesi, 1.4 s'de bir tekrar
    if (jumpT >= 0) {
      jumpT += dt;
      catEl.classList.toggle('lookup', params.get('look') === '1');
      if (cat.y < 0 || cat.vy !== 0) {
        cat.vy += 900 * dt; cat.y += cat.vy * dt;
        if (cat.y >= 0) { cat.y = 0; cat.vy = 0; catEl.classList.add('land'); landT = 0.12; }
      }
      if (landT > 0 && (landT -= dt) <= 0) catEl.classList.remove('land');
      if (jumpT > 1.4) { jumpT = 0; cat.vy = -num('jv', 240); cat.y = -0.01; }
    }
    // göz kırpma
    if (st.pose === 'idle' || st.pose === 'roam' || st.pose === 'face') {
      blinkT -= dt;
      catEl.classList.toggle('blink', blinkT < 0);
      if (blinkT < -0.14) blinkT = rand(2.5, 5);
    }
    face.p = clamp(face.p + (st.pose === 'face' ? dt : -dt) * 2.5, 0, 1);

    // gezinme: cat.js'teki gibi; 3D kedi o yöne dönmeden yürümeye başlamaz
    cat.v = 0; cat.vel = 0;
    if (params.has('tread')) {
      const a = (window.__kedi.yawOverride != null ? window.__kedi.yawOverride : 0);
      cat.v = cat.vel = num('tread', 26); cat.ux = Math.cos(a); cat.uz = Math.sin(a);
    } else if (st.pose === 'roam' || st.pose === 'run') {
      if (roam.wait > 0) {
        roam.wait -= dt;
        if (roam.wait <= 0) {
          roam.tz = rand(0, 0.85);
          const half = 22 * scaleAt(roam.tz);
          roam.tx = rand(4 + half, Math.min(NEST - 4, wallX(footY(roam.tz)) - 2) - half);
        }
      } else {
        const dx = roam.tx - cat.x, dz = (roam.tz - cat.z) * DEPTH_PX, dist = Math.hypot(dx, dz);
        if (dist < 0.8) roam.wait = rand(1, 2.5);
        else {
          const ux = dx / dist, uz = dz / dist;
          if (!window.__cat3d || !window.__cat3d.ready || window.__cat3d.aligned(ux, uz)) {
            const spd = Math.min(cat.speed, Math.sqrt(2 * 60 * dist)) * scaleAt(cat.z) / CAT_S;
            const s = Math.min(dist, spd * dt);
            cat.x += ux * s; cat.z += uz * s / DEPTH_PX;
            cat.v = cat.vel = spd; cat.ux = ux; cat.uz = uz;
            if (Math.abs(ux) > 0.2) cat.dir = ux > 0 ? 1 : -1;
          }
        }
      }
    }
    catEl.classList.toggle('walk', cat.v > 0);
  }

  // ---- döngü ----
  let last = performance.now(), frames = 0, warmed = false;
  function frame(now) {
    const dt = warmed && params.get('freeze') === '1' ? 0 : Math.min(0.05, (now - last) / 1000); last = now;
    if (window.__cat3d && window.__cat3d.ready) {
      if (!warmed) {               // ekran görüntüsü için: pozun oturması için sahte zamanda ilerlet
        warmed = true;
        const t = num('t', 0);
        for (let i = 0; i < t * 60; i++) { step(1 / 60); window.__catTick(1 / 60); }
      }
      step(dt);
      window.__catTick(dt);
      if (++frames === 5) document.title = 'READY';
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- panel ----
  function apply() {
    document.documentElement.style.setProperty('--z', st.zoom);
    $('#nest').dataset.time = st.time;
    document.querySelectorAll('.seg').forEach((seg) => {
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(st[seg.dataset.key]))));
    });
  }
  document.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const k = seg.dataset.key;
    if (k === 'pose') { window.__kedi.yawOverride = null; setPose(b.dataset.v); }
    else st[k] = k === 'zoom' ? Number(b.dataset.v) : b.dataset.v;
    apply();
  }));
  setPose(st.pose);
  apply();
})();
