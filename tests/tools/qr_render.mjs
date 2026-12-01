// Génère des QR codes en PNG pour vérification par un décodeur indépendant (OpenCV)
import { qrSvg } from '../../app/js/lib/qr.js';
import { createRequire } from 'module';
const require = createRequire('/opt/npm-tools/node_modules/');
const sharp = require('sharp');
const texts = process.argv.slice(2);
for (const [i, t] of texts.entries()) {
  await sharp(Buffer.from(qrSvg(t, { size: 600 }))).png().toFile(`/tmp/qr_${i}.png`);
}
