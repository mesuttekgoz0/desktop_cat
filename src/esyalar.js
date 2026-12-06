// =====================================================================
//  EŞYALAR: halı, duvar saati, yıldız ışıkları (girlanda)
//  Kodla, oda resmiyle aynı yumuşak tarzda çizilir. Gündüz / akşam / gece için ayrı
//  katmanlar odanın resimleriyle birlikte geçiş yapar. Akşam ve gece renkleri, oda
//  resimlerinin duvar ve zemin rengindeki değişimden ölçülür (gündüz rengi aynı oranla
//  çarpılır); böylece eşyalar odayla aynı ışıkta durur.
//    - halı: gerçek zeminde çizilip perspektifle düşürülür (ortam.js'teki oda modeli); kedi (cat.js)
//      uzanmak, yoğurmak ve oturmak için çoğu zaman halıya gider: window.__esya.rugSpot()
//    - saat: bilgisayarın yerel saatini gösterir, dakika başında yeniden çizilir
//    - ışıklar: akşam kısık, gece tam yanar; ampuller ağır ağır göz kırpar
// =====================================================================
(function () {
  const nest = document.getElementById('nest');
  const O = window.__ortam && window.__ortam.oda;
  if (!nest || !O) return;
  const reducedMotion = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) || false;
  const NEST = 140, DPR = 4, GLOW_DPR = 2;
  const TIMES = ['day', 'dusk', 'night'];
  const TAU = Math.PI * 2;
  let seed = 11;                                   // dokular her açılışta aynı çıksın
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const room = () => (window.__kedi && window.__kedi.room) || null;
  const footY = (z) => { const r = room(); return r ? r.footY(z) : 130 - 17 * z; };
  const zAt = (y) => { const f0 = footY(0), f1 = footY(1); return (y - f0) / (f1 - f0); };

  // ---- yerleşim (oda resminden ölçüldü: perdeler x 3-41, tablo x 96-114 y 11-27, süpürgelik y 105-110) ----
  const RUG = { x: 60, y: 121.6, a: 40, b: 30, rc: 5 }; // merkez (ekran); gerçek yarı en, yarı derinlik, köşe yarıçapı
  const CLOCK = { x: 69, y: 38, r: 8.5 };
  const HOOKS = [[42.5, 10.8], [69, 12.4], [95.5, 10.8]], SAG = 5.2;   // perde çubuğu - orta çivi - tablo
  const [rugX, rugD] = O.toFloor(RUG.x, RUG.y);

  // ---- akşam/gece rengi: oda resimlerinden (bulunamazsa ölçülmüş varsayılanlar) ----
  const FALLBACK = {
    wall: { day: [1, 1, 1], dusk: [1, 0.894, 0.827], night: [0.525, 0.55, 0.86] },
    floor: { day: [1, 1, 1], dusk: [0.968, 0.871, 0.812], night: [0.491, 0.514, 0.815] },
  };
  async function measureTints() {
    const bg = window.KEDI_SAHNE && window.KEDI_SAHNE.bg;
    if (!bg) return FALLBACK;
    const c = document.createElement('canvas'); c.width = c.height = NEST;
    const g = c.getContext('2d', { willReadFrequently: true });
    const mean = (x0, y0, x1, y1) => {
      const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data, m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) { m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; }
      return m.map((v) => v / (d.length / 4));
    };
    const avg = {};
    for (const t of TIMES) {
      const img = new Image(); img.src = bg[t];
      await img.decode();
      g.drawImage(img, 0, 0, NEST, NEST);
      avg[t] = { wall: mean(45, 30, 95, 95), floor: mean(20, 114, 100, 136) };
    }
    const out = { wall: {}, floor: {} };
    for (const k of ['wall', 'floor']) {
      for (const t of TIMES) out[k][t] = avg[t][k].map((v, i) => Math.min(1.2, v / avg.day[k][i]));
    }
    return out;
  }

  // ---- çizim yardımcıları ----
  function canvas(w, h, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    c.style.width = w + 'px'; c.style.height = h + 'px';
    return c;
  }
  // gündüz renkleriyle çiz, sonra saatin ışığıyla (kanal kanal) çarp
  function tinted(w, h, ox, oy, draw, ratio) {
    const c = canvas(w, h, DPR);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.scale(DPR, DPR); g.translate(-ox, -oy);
    draw(g);
    if (ratio && (ratio[0] !== 1 || ratio[1] !== 1 || ratio[2] !== 1)) {
      const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
      for (let i = 0; i < d.length; i += 4) { d[i] *= ratio[0]; d[i + 1] *= ratio[1]; d[i + 2] *= ratio[2]; }
      g.putImageData(im, 0, 0);
    }
    return c;
  }
  const circle = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); };

  // ---- halı: dikdörtgen, kenarı gül kurusu, ortası krem, iki yanında püskül. Gerçek zeminde
  // çizilip perspektifle ekrana düşürülür: arka kenarı daha dar, yanları ufka doğru daralır. ----
  const fp = (X, D) => O.fromFloor(rugX + X, rugD + D);     // halı merkezine göre gerçek konum → ekran
  function rugPath(g, inset = 0, dy = 0) {                  // yuvarlak köşeli dikdörtgen (içeri doğru inset)
    const a = RUG.a - inset, b = RUG.b - inset, r = Math.max(0.5, RUG.rc - inset * 0.5);
    const corners = [[a - r, b - r, 0], [-(a - r), b - r, Math.PI / 2], [-(a - r), -(b - r), Math.PI], [a - r, -(b - r), Math.PI * 1.5]];
    g.beginPath();
    let first = true;
    for (const [cx, cy, a0] of corners) {
      for (let i = 0; i <= 6; i++) {
        const t = a0 + i / 6 * Math.PI / 2;
        const [x, y] = fp(cx + r * Math.cos(t), cy + r * Math.sin(t));
        if (first) { g.moveTo(x, y + dy); first = false; } else g.lineTo(x, y + dy);
      }
    }
    g.closePath();
  }
  function rugLine(g, X0, D0, X1, D1) { const [x0, y0] = fp(X0, D0), [x1, y1] = fp(X1, D1); g.moveTo(x0, y0); g.lineTo(x1, y1); }
  function drawRug(g) {
    seed = 11;
    g.save(); g.filter = `blur(${1.1 * DPR}px)`;              // zemine oturan yumuşak gölge
    g.fillStyle = 'rgba(120,70,45,.3)'; rugPath(g, -1, 0.9); g.fill(); g.restore();
    // püsküller (kısa kenarlarda)
    g.strokeStyle = '#efe0cb'; g.lineWidth = 0.35; g.beginPath();
    for (let D = -RUG.b + 2; D <= RUG.b - 2; D += 2.2) {
      for (const s of [-1, 1]) rugLine(g, s * (RUG.a - 0.5), D, s * (RUG.a + 3.2), D + s * 0.6);
    }
    g.stroke();
    g.fillStyle = '#b97680'; rugPath(g, 0, 0.7); g.fill();    // kalınlık: ön kenarda koyu şerit
    g.fillStyle = '#dc97a0'; rugPath(g); g.fill();            // kenar
    g.fillStyle = '#f6eadb'; rugPath(g, 5); g.fill();         // zemin
    g.strokeStyle = '#afc5a0'; g.lineWidth = 0.55; rugPath(g, 7.5); g.stroke();   // iç çerçeve (adaçayı)
    g.strokeStyle = 'rgba(220,151,160,.7)'; g.lineWidth = 0.35; rugPath(g, 9.5); g.stroke();
    // ortada sıra hâlinde baklavalar
    for (let i = -3; i <= 3; i++) {
      const X = i * 8.2, w = 3.2, d = 6.5;
      g.fillStyle = i % 2 ? '#e6aab1' : '#b5caa6';
      g.beginPath();
      const pts = [fp(X - w, 0), fp(X, -d), fp(X + w, 0), fp(X, d)];
      pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath(); g.fill();
    }
    g.save(); rugPath(g); g.clip();
    // dokuma: derinlik boyunca ince çizgiler, ardından sulu boya lekeleri
    g.strokeStyle = 'rgba(130,75,55,.04)'; g.lineWidth = 0.3; g.beginPath();
    for (let X = -RUG.a; X <= RUG.a; X += 3.4) rugLine(g, X, -RUG.b, X, RUG.b);
    g.stroke();
    for (let i = 0; i < 90; i++) {
      const [x, y] = fp((rnd() * 2 - 1) * RUG.a, (rnd() * 2 - 1) * RUG.b);
      g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,.1)' : 'rgba(120,70,50,.05)';
      g.beginPath(); g.ellipse(x, y, 1 + rnd() * 2.2, 0.4 + rnd() * 0.7, 0, 0, TAU); g.fill();
    }
    // uzak yarı biraz koyu, öne doğru açılır
    const [, yTop] = fp(0, RUG.b), [, yBot] = fp(0, -RUG.b);
    const sh = g.createLinearGradient(0, yTop, 0, yBot);
    sh.addColorStop(0, 'rgba(110,60,45,.08)'); sh.addColorStop(1, 'rgba(255,255,255,.06)');
    g.fillStyle = sh; g.fillRect(0, yTop - 1, NEST, yBot - yTop + 2);
    g.restore();
    g.strokeStyle = 'rgba(140,80,60,.35)'; g.lineWidth = 0.4; rugPath(g); g.stroke();
  }

  // ---- saat: kedi kulaklı, krem kadranlı küçük duvar saati ----
  const CLOCK_BOX = { x: CLOCK.x - CLOCK.r - 3, y: CLOCK.y - CLOCK.r - 5, w: CLOCK.r * 2 + 6, h: CLOCK.r * 2 + 8 };
  function clockShape(g, dx = 0, dy = 0) {
    const { x, y, r } = CLOCK;
    circle(g, x + dx, y + dy, r);
    for (const s of [-1, 1]) {                     // kulaklar
      const a = -Math.PI / 2 + s * 0.68;
      g.moveTo(x + dx + Math.cos(a - 0.36) * r * 0.92, y + dy + Math.sin(a - 0.36) * r * 0.92);
      g.lineTo(x + dx + Math.cos(a + s * 0.02) * (r + 3.6), y + dy + Math.sin(a + s * 0.02) * (r + 3.6));
      g.lineTo(x + dx + Math.cos(a + 0.36) * r * 0.92, y + dy + Math.sin(a + 0.36) * r * 0.92);
    }
  }
  function drawClock(g, now) {
    const { x, y, r } = CLOCK;
    const ink = '#6a4636';
    g.save(); g.filter = `blur(${0.8 * DPR}px)`; g.fillStyle = 'rgba(110,60,40,.3)';
    clockShape(g, 0.7, 0.9); g.fill(); g.restore();
    g.fillStyle = '#e8949f'; g.lineJoin = 'round';
    clockShape(g); g.fill();
    g.fillStyle = '#ffc9d1';                       // kulak içi
    for (const s of [-1, 1]) {
      const a = -Math.PI / 2 + s * 0.68;
      g.beginPath();
      g.moveTo(x + Math.cos(a - 0.2) * r * 0.98, y + Math.sin(a - 0.2) * r * 0.98);
      g.lineTo(x + Math.cos(a + s * 0.02) * (r + 2.2), y + Math.sin(a + s * 0.02) * (r + 2.2));
      g.lineTo(x + Math.cos(a + 0.2) * r * 0.98, y + Math.sin(a + 0.2) * r * 0.98);
      g.fill();
    }
    const face = g.createRadialGradient(x - 1.5, y - 2, 0.5, x, y, r - 1.2);
    face.addColorStop(0, '#fffdf8'); face.addColorStop(1, '#f5e5d4');
    g.fillStyle = face; circle(g, x, y, r - 1.25); g.fill();
    for (let i = 0; i < 12; i++) {                 // çentikler
      const a = i / 12 * TAU, big = i % 3 === 0;
      g.fillStyle = big ? 'rgba(106,70,54,.85)' : 'rgba(106,70,54,.5)';
      circle(g, x + Math.sin(a) * (r - 2.6), y - Math.cos(a) * (r - 2.6), big ? 0.5 : 0.3); g.fill();
    }
    const h = (now.getHours() % 12) + now.getMinutes() / 60, m = now.getMinutes() + now.getSeconds() / 60;
    g.strokeStyle = ink; g.lineCap = 'round';
    const hand = (a, len, w) => {
      g.lineWidth = w; g.beginPath();
      g.moveTo(x - Math.sin(a) * 0.9, y + Math.cos(a) * 0.9);
      g.lineTo(x + Math.sin(a) * len, y - Math.cos(a) * len); g.stroke();
    };
    hand(h / 12 * TAU, r * 0.42, 1.05);           // akrep
    hand(m / 60 * TAU, r * 0.66, 0.7);            // yelkovan
    g.fillStyle = '#d46f80'; circle(g, x, y, 0.75); g.fill();
    g.strokeStyle = 'rgba(130,60,60,.35)'; g.lineWidth = 0.4; clockShape(g); g.stroke();
  }

  // ---- ışıklar: iki kavis hâlinde tel, üstünde pastel ampuller ----
  const curves = [[HOOKS[0], HOOKS[1]], [HOOKS[1], HOOKS[2]]].map(([p, q]) => {
    const cx = (p[0] + q[0]) / 2, cy = (p[1] + q[1]) / 2 + 2 * SAG;   // ikinci derece eğri: orta nokta SAG kadar sarkar
    return (t) => {
      const u = 1 - t;
      return [u * u * p[0] + 2 * u * t * cx + t * t * q[0], u * u * p[1] + 2 * u * t * cy + t * t * q[1]];
    };
  });
  const BULB = ['#ffd46e', '#ff9fb5', '#fff0c4', '#9edcca'];
  const bulbs = [];
  curves.forEach((c, ci) => [0.16, 0.38, 0.62, 0.84].forEach((t, i) => {
    const [x, y] = c(t), n = ci * 4 + i;
    bulbs.push({ x, y: y + 1.75, c: BULB[n % 4], group: n % 2 });
  }));
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgba = (h, a) => { const [r, g, b] = hex(h); return `rgba(${r},${g},${b},${a})`; };
  function drawGarland(g) {
    g.strokeStyle = '#6d7b5a'; g.lineWidth = 0.45;
    for (const c of curves) {
      g.beginPath();
      for (let i = 0; i <= 24; i++) { const [x, y] = c(i / 24); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    }
    g.fillStyle = '#8a5a48';
    for (const [x, y] of HOOKS) { circle(g, x, y - 0.2, 0.55); g.fill(); }
    for (const b of bulbs) {
      g.fillStyle = '#5f6c4d'; g.fillRect(b.x - 0.45, b.y - 1.95, 0.9, 0.75);   // duy
      g.fillStyle = rgba(b.c, 0.9); g.beginPath(); g.ellipse(b.x, b.y, 0.95, 1.3, 0, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,.75)'; circle(g, b.x - 0.3, b.y - 0.4, 0.3); g.fill();
    }
  }
  function drawGlow(g, group) {
    if (group === 0) {                              // duvara vuran geniş sıcak ışık (bir kez)
      g.save(); g.filter = `blur(${3.2 * GLOW_DPR}px)`;
      g.strokeStyle = 'rgba(255,196,140,.22)'; g.lineWidth = 7;
      for (const c of curves) {
        g.beginPath();
        for (let i = 0; i <= 24; i++) { const [x, y] = c(i / 24); if (i) g.lineTo(x, y + 2.5); else g.moveTo(x, y + 2.5); }
        g.stroke();
      }
      g.restore();
    }
    for (const b of bulbs) {
      if (b.group !== group) continue;
      const halo = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, 5.5);
      halo.addColorStop(0, rgba(b.c, 0.6)); halo.addColorStop(0.4, rgba(b.c, 0.2)); halo.addColorStop(1, rgba(b.c, 0));
      g.fillStyle = halo; circle(g, b.x, b.y, 5.5); g.fill();
      const core = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, 1.5);
      core.addColorStop(0, 'rgba(255,255,250,1)'); core.addColorStop(0.55, rgba(b.c, 0.95)); core.addColorStop(1, rgba(b.c, 0));
      g.fillStyle = core; circle(g, b.x, b.y, 1.5); g.fill();
    }
  }

  // ---- katmanlar: oda resimlerinin hemen üstü (güneş lekesi, yatak ve kedi bunların üstünde) ----
  const rooms = nest.querySelectorAll('.room');
  let anchor = rooms[rooms.length - 1];
  const put = (el) => { anchor.after(el); anchor = el; };
  const clocks = {};          // saat: dakikada bir yeniden çizilir
  const glows = {};           // ışıklar: [grup 0, grup 1] (sırayla göz kırpar)
  let tint = FALLBACK;
  function build() {
    for (const t of TIMES) {
      const wrap = document.createElement('div');
      wrap.className = 'esya'; wrap.dataset.t = t;
      // halı (zemin ışığıyla) ve ışıkların teli (duvar ışığıyla) tek tuvalde
      const base = tinted(NEST, NEST, 0, 0, drawRug, tint.floor[t]), bg = base.getContext('2d');
      bg.setTransform(1, 0, 0, 1, 0, 0);
      bg.drawImage(tinted(NEST, NEST, 0, 0, drawGarland, tint.wall[t]), 0, 0);
      wrap.appendChild(base);
      const ck = document.createElement('div');
      ck.className = 'esya-clock';
      Object.assign(ck.style, { left: CLOCK_BOX.x + 'px', top: CLOCK_BOX.y + 'px' });
      wrap.appendChild(ck);
      clocks[t] = ck;
      put(wrap);
    }
    for (const t of ['dusk', 'night']) {            // gündüz ışıklar sönük
      const wrap = document.createElement('div');
      wrap.className = 'esya glow'; wrap.dataset.t = t;
      glows[t] = [0, 1].map((grp) => {
        const c = canvas(NEST, NEST, GLOW_DPR), g = c.getContext('2d');
        g.scale(GLOW_DPR, GLOW_DPR); drawGlow(g, grp);
        wrap.appendChild(c);
        return c;
      });
      put(wrap);
    }
    drawClocks();
  }
  function drawClocks() {
    const now = new Date();
    for (const t of TIMES) {
      const c = tinted(CLOCK_BOX.w, CLOCK_BOX.h, CLOCK_BOX.x, CLOCK_BOX.y, (g) => drawClock(g, now), tint.wall[t]);
      clocks[t].replaceChildren(c);
    }
    // bir sonraki dakikanın başında (uyku/uyanmadan sonra da kendini düzeltir)
    setTimeout(drawClocks, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 40);
  }
  measureTints().catch(() => FALLBACK).then((m) => { tint = m; build(); });

  // ampuller iki grup hâlinde ağır ağır (5 sn'de bir) parlayıp kısılır; saniyede 8 güncelleme yeter
  if (!reducedMotion) {
    setInterval(() => {
      const g = glows[nest.dataset.time];
      if (!g || document.hidden) return;
      const s = performance.now() / 1000 * TAU / 5;
      g[0].style.opacity = (0.8 + 0.2 * Math.sin(s)).toFixed(2);
      g[1].style.opacity = (0.8 - 0.2 * Math.sin(s)).toFixed(2);
    }, 125);
  }

  // ---- kedi için: halıda bir yer ----
  window.__esya = {
    // halının ortasına yakın rastgele bir nokta (kedinin patileri): { x, z }
    rugSpot() {
      const [x, y] = fp((Math.random() * 2 - 1) * RUG.a * 0.3, (Math.random() * 2 - 1) * RUG.b * 0.45);
      return { x, z: zAt(y) };
    },
    onRug(x, z) {
      const [X, D] = O.toFloor(x, footY(z));
      return Math.abs(X - rugX) < RUG.a * 0.75 && Math.abs(D - rugD) < RUG.b * 0.8;
    },
  };
})();
