// three.js dosyalarını node_modules'tan src/vendor/three/ altına kopyalar.
// Sayfanın CSP'si (script-src 'self') satır içi import map'e izin vermediği için
// eklentilerdeki çıplak `from 'three'` içe aktarmaları göreli yola çevrilir.
//
// Kullanım:  node tools/cat3d/vendor-three.js      (three sürümü: package.json devDependencies)
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'node_modules', 'three');
const OUT = path.join(ROOT, 'src', 'vendor', 'three');

const FILES = [
  ['build/three.module.js', 'three.module.js'],
  ['build/three.core.js', 'three.core.js'],
  ['examples/jsm/loaders/GLTFLoader.js', 'addons/loaders/GLTFLoader.js'],
  ['examples/jsm/utils/BufferGeometryUtils.js', 'addons/utils/BufferGeometryUtils.js'],
  ['examples/jsm/utils/SkeletonUtils.js', 'addons/utils/SkeletonUtils.js'],
  ['LICENSE', 'LICENSE'],
];

const version = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')).version;
fs.rmSync(OUT, { recursive: true, force: true });
for (const [from, to] of FILES) {
  const dst = path.join(OUT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  let text = fs.readFileSync(path.join(SRC, from), 'utf8');
  if (to.endsWith('.js')) {
    const rel = path.relative(path.dirname(dst), path.join(OUT, 'three.module.js')).split(path.sep).join('/');
    text = text.replace(/from 'three';/g, `from '${rel.startsWith('.') ? rel : './' + rel}';`);
    if (/from 'three'/.test(text)) throw new Error('unresolved bare import in ' + to);
  }
  fs.writeFileSync(dst, text);
}
fs.writeFileSync(path.join(OUT, 'VERSION'), `three ${version}\n`);
console.log(`three ${version} -> ${path.relative(ROOT, OUT)}`);
