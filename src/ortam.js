// =====================================================================
//  ORTAM: odaya derinlik
//  Pencereden giren ışık: zemindeki güneş lekesi (akşam turuncu ve uzun, gece soluk
//  ay ışığı), havadaki ışık huzmesi, gündüz/akşam huzmede süzülen toz zerreleri ve
//  yatağın zemine bıraktığı gölge.
//
//  Oda resmi düz bir boyama; ışığın geometrisi basit bir iğne deliği kamera modeliyle
//  hesaplanır. Değerler cat.js'teki zemin çizgisinden (footY) ve ölçekten (scaleAt)
//  türetildi: zeminde bir satırın ölçeği s = (y - UFUK_Y) / KAMERA_H; o satırda gerçek
//  x, ekranda KX + (X - KX)·s'ye düşer. Derinlik q = 1/s (öndeki satır q = 1).
//
//  3D kedi (kedi/rig3d.js) window.__ortam.at(x, z) ile sorar: ışık hangi yönden geliyor
//  (gölge o yöne düşer) ve kedi güneş lekesinin içinde mi (içindeyse parlar, gölgesi koyulaşır).
// =====================================================================
(function () {
  const nest = document.getElementById('nest');
  if (!nest) return;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const reducedMotion = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) || false;
  const NEST = 140;
  const room = () => (window.__kedi && window.__kedi.room) || null;
  const footY = (z) => { const r = room(); return r ? r.footY(z) : 130 - 17 * z; };

  // ---- oda modeli ----
  const UFUK_Y = 85.3, KAMERA_H = 44.7;   // footY doğrusal, ölçek 1 → 0.62: ufuk ve kamera yüksekliği
  const KX = 91;                           // derinlik çizgilerinin kaybolduğu x (sağ duvar dibi çizgisinden)
  const D0 = 200;                          // kameranın ön sıraya uzaklığı (gerçek px; odanın derinliğini belirler)
  const TILT_SIN = Math.sin(10 * Math.PI / 180);   // rig3d.js kamera eğimi (10°)
  const sAt = (y) => (y - UFUK_Y) / KAMERA_H;
  const WALL_Y = 110, S_WALL = sAt(WALL_Y), Q_WALL = 1 / S_WALL;   // arka duvarın dibi (süpürgelik)
  const GLASS = { x0: 13.5, x1: 30, y0: 11.5, y1: 52.5 };          // pencere camı (ekran px, oda resminden)
  const realX = (x, s) => KX + (x - KX) / s;
  const G = {                                                      // cam: gerçek x aralığı ve yerden yükseklik
    X0: realX(GLASS.x0, S_WALL), X1: realX(GLASS.x1, S_WALL),
    H0: KAMERA_H - (GLASS.y1 - UFUK_Y) / S_WALL, H1: KAMERA_H - (GLASS.y0 - UFUK_Y) / S_WALL,
  };

  // saate göre ışık: (sx, sd) ışının her birim inişte yana (sağa) ve öne (bize doğru) gidişi.
  // Gündüz güneş yüksekte: kısa leke; akşam alçakta: odanın önüne uzanan turuncu şerit.
  const SUN = {
    day: { sx: 0.35, sd: 0.8, rgb: [255, 238, 190], patch: 0.72, shaft: 0.42, motes: true, lit: 1 },
    dusk: { sx: 0.72, sd: 1.32, rgb: [255, 166, 92], patch: 0.7, shaft: 0.46, motes: true, lit: 1 },
    night: { sx: 0.4, sd: 0.95, rgb: [150, 172, 255], patch: 0.26, shaft: 0.2, motes: false, lit: 0.45 },
  };
  const Q_MIN = 1 / sAt(156);                 // ekranın altından biraz öte (lekeyi orada kes)
  function floorPoint(X, h, L) {             // camdaki (X, h) noktasından gelen ışının zemine düştüğü yer (ekran)
    let q = Q_WALL - h * L.sd / D0, Xf = X + h * L.sx;
    if (q < Q_MIN) {                         // ekranın altına taşıyor: ışını orada kes
      const f = (Q_WALL - Q_MIN) / (Q_WALL - q);
      Xf = X + h * L.sx * f; q = Q_MIN;
    }
    const s = 1 / q;
    return [KX + (Xf - KX) * s, UFUK_Y + KAMERA_H * s];
  }
  const glassCorners = [[GLASS.x0, GLASS.y1], [GLASS.x1, GLASS.y1], [GLASS.x1, GLASS.y0], [GLASS.x0, GLASS.y0]];
  const geo = {};
  for (const [name, L] of Object.entries(SUN)) {
    geo[name] = [[G.X0, G.H0], [G.X1, G.H0], [G.X1, G.H1], [G.X0, G.H1]].map(([X, h]) => floorPoint(X, h, L));
  }

  function hull(pts) {                       // dışbükey zarf (monoton zincir)
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.slice().reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }

  // ---- katmanlar ----
  // zemin: odanın üstünde, yatağın ve kedinin altında. Hava: kedinin üstünde, balon/menünün altında.
  const DPR = 3;                             // yumuşak çizimler; uygulama yakınlaştırmasında da yeterli
  function layer(cls, t) {
    const c = document.createElement('canvas');
    c.className = 'ortam ' + cls; c.dataset.t = t;
    c.width = c.height = NEST * DPR;
    const g = c.getContext('2d'); g.scale(DPR, DPR);
    return [c, g];
  }
  const path = (g, pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
  const lastRoom = nest.querySelectorAll('.room');
  let anchor = lastRoom[lastRoom.length - 1];
  const air = document.createElement('div');
  air.className = 'ortam-air';
  for (const [name, L] of Object.entries(SUN)) {
    const quad = geo[name];
    // zemindeki leke: kenarları hafif yumuşak, pencereye yakın kenarı biraz daha parlak
    const [floorC, f] = layer('floor', name);
    const ys = quad.map((p) => p[1]);
    const gr = f.createLinearGradient(0, Math.min(...ys), 0, Math.max(...ys));
    gr.addColorStop(0, rgba(L.rgb, L.patch)); gr.addColorStop(1, rgba(L.rgb, L.patch * 0.7));
    f.filter = `blur(${3.5 * DPR}px)`;                // çevresine hafif taşan parıltı
    f.globalAlpha = 0.45; f.fillStyle = gr; path(f, quad); f.fill();
    f.filter = `blur(${1.1 * DPR}px)`;
    f.globalAlpha = 1; path(f, quad); f.fill();
    anchor.after(floorC); anchor = floorC;
    // huzme: camdan lekeye uzanan ışık; pencerede belirgin, zemine doğru söner
    const [airC, a] = layer('shaft', name);
    const gy = a.createLinearGradient(GLASS.x0, GLASS.y0, quad[2][0], quad[2][1]);
    gy.addColorStop(0, rgba(L.rgb, L.shaft)); gy.addColorStop(0.55, rgba(L.rgb, L.shaft * 0.5)); gy.addColorStop(1, rgba(L.rgb, L.shaft * 0.15));
    a.filter = `blur(${2.2 * DPR}px)`;
    a.fillStyle = gy; path(a, hull(glassCorners.concat(quad))); a.fill();
    air.appendChild(airC);
  }
  // yatağın gölgesi (yatağın arka resmi cat.js'te yerleşir; ölçüyü oradan oku)
  const bed = document.getElementById('bedBack');
  if (bed) {
    const sh = document.createElement('div');
    sh.className = 'ortam-bed';
    const place = () => {
      const w = parseFloat(bed.style.width), left = parseFloat(bed.style.left), bottom = parseFloat(bed.style.bottom);
      if (!Number.isFinite(w)) return;
      const yb = NEST - bottom;              // resmin alt kenarı
      // yatağın altından biraz taşar; pencere solda olduğu için sağa doğru biraz uzar
      Object.assign(sh.style, {
        left: (left + w * 0.02) + 'px', width: (w * 1.08) + 'px',
        top: (yb - w * 0.2) + 'px', height: (w * 0.3) + 'px',
      });
    };
    place();
    anchor.after(sh);
  }
  const fx = document.getElementById('fx');
  if (fx) fx.before(air); else nest.appendChild(air);

  // ---- toz zerreleri: huzmenin içinde yavaşça süzülür (saniyede 15 kez güncellenir) ----
  const motes = [];
  if (!reducedMotion) {
    for (let i = 0; i < 7; i++) {
      const el = document.createElement('i');
      el.className = 'mote';
      air.appendChild(el);
      motes.push({ el, u: Math.random(), v: Math.random(), t: rand(0.05, 0.9), sp: rand(0.012, 0.028), ph: rand(0, 6.3), sz: rand(0.7, 1.3) });
    }
  }
  function shaftPoint(u, v, t, quad) {     // camda (u, v) → lekede aynı köşelere göre; t: camdan lekeye
    const bl = (c) => {
      const x = lerp(lerp(c[0][0], c[1][0], u), lerp(c[3][0], c[2][0], u), v);
      const y = lerp(lerp(c[0][1], c[1][1], u), lerp(c[3][1], c[2][1], u), v);
      return [x, y];
    };
    const a = bl(glassCorners), b = bl(quad);
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  }
  let moteOn = null;
  function moteTick() {
    const L = SUN[nest.dataset.time] || SUN.day;
    const on = L.motes && !document.hidden && !nest.classList.contains('dim');
    if (on !== moteOn) { moteOn = on; air.classList.toggle('motes-on', on); }
    if (!on) return;
    const now = performance.now() / 1000, quad = geo[nest.dataset.time] || geo.day;
    for (const m of motes) {
      m.t += m.sp / 15;
      if (m.t > 0.95) { m.t = 0.03; m.u = Math.random(); m.v = Math.random(); }
      const u = clamp(m.u + 0.08 * Math.sin(now * 0.37 + m.ph), 0, 1);
      const v = clamp(m.v + 0.06 * Math.sin(now * 0.23 + m.ph * 1.7), 0, 1);
      const [x, y] = shaftPoint(u, v, m.t, quad);
      const glint = 0.55 + 0.45 * Math.sin(now * 1.6 + m.ph * 3);
      m.el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${m.sz.toFixed(2)})`;
      m.el.style.opacity = (Math.sin(Math.PI * m.t) * glint).toFixed(2);
    }
  }
  if (motes.length) { moteTick(); setInterval(moteTick, 1000 / 15); }

  // ---- 3D kedi için: ışığın yönü ve kedinin güneşte olma oranı ----
  // Dönen yön rig3d.js'in zemin çerçevesinde: [sağa, aşağı (-1), bize doğru]
  function at(x, z) {
    const L = SUN[nest.dataset.time] || SUN.day;
    const s = sAt(footY(z)), q = 1 / s, X = realX(x, s);
    // güneşte mi: kedinin birkaç yüksekliğinden pencereye geri giden ışın cama çarpıyor mu
    let k = 0;
    const drop = (Q_WALL - q) * D0 / L.sd;          // ışının pencereden buraya gelirken indiği yükseklik
    for (const hc of [5, 16, 28]) {
      const hw = hc + drop, Xw = X - drop * L.sx;
      const m = Math.min(hw - G.H0, G.H1 - hw, Xw - G.X0, G.X1 - Xw);   // camın içinde kalma payı
      k += clamp((m + 6) / 12, 0, 1);
    }
    k /= 3;
    // gölge yönü: güneşteyse paralel güneş ışını, değilse pencerenin ortasından kediye
    const dh = Math.max(40, (G.H0 + G.H1) / 2 - 16);
    const sx = lerp((X - (G.X0 + G.X1) / 2) / dh, L.sx, k);
    const sd = lerp((Q_WALL - q) * D0 / dh, L.sd, k);
    const b = KAMERA_H / (D0 * TILT_SIN) * s * sd;   // ekranda aşağı kayma, 10° eğik kameraya göre
    return { dir: [clamp(sx, -1.2, 1.2), -1, clamp(b, 0.25, 2.4)], k: k * L.lit };
  }
  // zemin koordinatları (esyalar.js halıyı bununla perspektife uygun çizer): X gerçek yatay konum,
  // D ön sıranın (y = 130) gerisine doğru gerçek derinlik
  const oda = {
    toFloor(x, y) { const s = sAt(y); return [realX(x, s), (1 / s - 1) * D0]; },
    fromFloor(X, D) { const s = 1 / (1 + D / D0); return [KX + (X - KX) * s, UFUK_Y + KAMERA_H * s]; },
  };
  window.__ortam = { at, patch: (t) => geo[t], oda };
})();
