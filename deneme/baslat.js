// 3D kedi denemesini ayrı bir pencerede açar (uygulamanın kendisine dokunmaz).
//
//   npm run deneme
//
// Ekran görüntüsü modu (pencere görünmez; her ayar için bir PNG yazar):
//   electron deneme/baslat.js --shot <klasör> "zoom=3&yaw=20&still=1" "time=night&yaw=200&still=1" ...
// İskelet denemesi:  electron deneme/baslat.js --page iskelet.html [--shot ...]
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const pageIdx = args.indexOf('--page');
const PAGE = path.join(__dirname, pageIdx >= 0 ? args[pageIdx + 1] : 'oda-3d.html');
const shotIdx = args.indexOf('--shot');

app.whenReady().then(async () => {
  const shot = shotIdx >= 0;
  const win = new BrowserWindow({
    width: 920, height: 640, show: !shot, backgroundColor: '#2b2420', title: 'Kedicik — 3D deneme',
    autoHideMenuBar: true, paintWhenInitiallyHidden: true,
    // görünmez pencerede animasyon durur; ekran görüntüsü modunda ekran dışı çizim kullanılır
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, offscreen: shot },
  });
  win.webContents.on('console-message', (...a) => {
    const e = a[0], msg = e && e.message !== undefined ? e.message : a[2];
    console.log('[sayfa]', msg);
  });
  if (!shot) { win.loadFile(PAGE); return; }
  win.webContents.setFrameRate(30);

  const outDir = args[shotIdx + 1];
  fs.mkdirSync(outDir, { recursive: true });
  const presets = args.slice(shotIdx + 2);
  for (let i = 0; i < presets.length; i++) {
    const ready = new Promise((res) => {
      const on = (_e, title) => { if (title === 'READY') { win.webContents.off('page-title-updated', on); res(); } };
      win.webContents.on('page-title-updated', on);
    });
    await win.loadFile(PAGE, { search: presets[i] });
    await Promise.race([ready, new Promise((r) => setTimeout(r, 15000))]);
    const wait = Number(new URLSearchParams(presets[i]).get('wait') || 400);   // ör. wait=4000: gezsin modunda yürüsün
    await new Promise((r) => setTimeout(r, wait));
    const img = await win.webContents.capturePage();
    const file = path.join(outDir, `shot_${String(i).padStart(2, '0')}.png`);
    fs.writeFileSync(file, img.toPNG());
    console.log('shot', file, presets[i]);
  }
  app.quit();
});
