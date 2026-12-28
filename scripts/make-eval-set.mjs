// Build the synthetic round-1 bake-off set: real catalog card images
// composited onto a table background, then phone-damage variants
// (tilt / glare / dim / blur) via lib/degrade.js. Known answers, no
// user photos needed. Round 2 is Tye's real phone photos in the
// same manifest shape.
//
// Usage: node scripts/make-eval-set.mjs
// Writes eval/photos/*.jpg + eval/manifest.json + eval/prompt.json

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { glareImage, darkenImage, blurImage, tiltImage } from '../lib/degrade.js';
import { VISION_PROMPT, VISION_SCHEMA } from '../lib/vision-read.js';

const CARDS = [
  { lang: 'en', id: 'sv05-025', label: 'Iron Leaves ex 025/162 (gate)' },
  { lang: 'en', id: 'swsh6-206', label: 'Sandaconda VMAX 206/198 (gate)' },
  { lang: 'ja', id: 'S9-014', label: 'JP Charizard V S9 014/100 (gate)' },
  { lang: 'en', id: 'me02-106', label: 'Meowth 106/094' },
  { lang: 'en', id: 'svp-074', label: 'Charizard ex SVP 074 promo' },
  { lang: 'en', id: 'swshp-SWSH255', label: 'Dialga V SWSH255 promo' },
  { lang: 'en', id: 'base1-4', label: 'Base Set Charizard 4/102 vintage' },
  { lang: 'en', id: 'sv03.5-025', label: 'Pikachu 151 025/165 common' },
];

function catalogEntry(lang, id) {
  const rows = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', `catalog-${lang}.json`), 'utf8'));
  const hit = rows.find((r) => r.id === id);
  if (!hit || !hit.image) throw new Error(`no catalog image for ${lang} ${id}`);
  return hit;
}

async function fetchCard(entry) {
  const url = entry.image.replace(/\/low\.png$/, '/high.png');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url} -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Card on a table: warm background, slight rotation, soft shadow.
async function onTable(cardBuf, rotateDeg = -2) {
  const W = 1200, H = 1600;
  const card = await sharp(cardBuf).resize({ width: 900 }).rotate(rotateDeg, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const meta = await sharp(card).metadata();
  const bg = await sharp({
    create: { width: W, height: H, channels: 3, background: { r: 148, g: 138, b: 120 } },
  }).jpeg().toBuffer();
  return sharp(bg).composite([{
    input: card,
    left: Math.round((W - meta.width) / 2),
    top: Math.round((H - meta.height) / 2),
  }]).jpeg({ quality: 90 }).toBuffer();
}

const outDir = path.join(process.cwd(), 'eval', 'photos');
fs.mkdirSync(outDir, { recursive: true });
const manifest = [];

for (const { lang, id, label } of CARDS) {
  const entry = catalogEntry(lang, id);
  const clean = await onTable(await fetchCard(entry));
  const variants = [
    ['clean', clean],
    ['glare', await glareImage(clean, 0.62, 0.3, 0.5)],
    ['dark', await darkenImage(clean, 0.55)],
  ];
  // Two cards also get the hard variants; one deliberately bad shot
  // whose correct answer is a retake.
  if (id === 'sv05-025' || id === 'S9-014') {
    variants.push(['tilt', await tiltImage(clean, [
      { x: 0.16, y: 0.05 }, { x: 0.88, y: 0.14 },
      { x: 0.8, y: 0.95 }, { x: 0.08, y: 0.86 },
    ], 1200, 1600)]);
  }
  if (id === 'me02-106') {
    variants.push(['blur-bad', await blurImage(clean, 7)]);
  }
  for (const [variant, buf] of variants) {
    const file = `${id.replace(/[^a-z0-9]+/gi, '_')}-${variant}.jpg`;
    const jpeg = await sharp(buf).jpeg({ quality: 88 }).toBuffer();
    fs.writeFileSync(path.join(outDir, file), jpeg);
    manifest.push({
      photo: `photos/${file}`,
      expectId: variant === 'blur-bad' ? null : id,
      label: `${label} [${variant}]`,
    });
  }
  console.log('built', label);
}

fs.writeFileSync(path.join(process.cwd(), 'eval', 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(process.cwd(), 'eval', 'prompt.json'),
  JSON.stringify({ prompt: VISION_PROMPT, schema: VISION_SCHEMA }, null, 2));
fs.writeFileSync(path.join(process.cwd(), 'eval', '.gitignore'), 'photos/\nreadings-*.json\n');
console.log(`\n${manifest.length} photos -> eval/manifest.json`);
