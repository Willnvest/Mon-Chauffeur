import { createRequire } from 'module';
const require = createRequire('/opt/npm-tools/node_modules/');
const sharp = require('sharp');
const svg = (pad, round) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="${round}" fill="#0f1729"/>
<g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512})">
<circle cx="256" cy="256" r="150" fill="#c8f04a"/>
<path d="M170 290v-50l26-62h120l26 62v50M150 290h212v36H150z" fill="none" stroke="#0f1729" stroke-width="22" stroke-linejoin="round"/>
<circle cx="200" cy="292" r="12" fill="#0f1729"/><circle cx="312" cy="292" r="12" fill="#0f1729"/>
</g></svg>`;
const out = 'icons/';
await sharp(Buffer.from(svg(40, 112))).resize(192).png().toFile(out + 'icon-192.png');
await sharp(Buffer.from(svg(40, 112))).resize(512).png().toFile(out + 'icon-512.png');
await sharp(Buffer.from(svg(96, 0))).resize(512).png().toFile(out + 'maskable-512.png');
await sharp(Buffer.from(svg(60, 0))).resize(180).png().toFile(out + 'apple-touch-icon.png');
