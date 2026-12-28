// Live-photo bake-off for the vision reader.
//
// Usage:
//   FAIRSWAP_VISION_PROVIDER=openai OPENAI_API_KEY=... \
//     node scripts/eval-vision.mjs eval/manifest.json
//
// Manifest: [{ "photo": "eval/photos/iron-leaves.jpg",
//              "expectId": "sv05-025", "label": "Iron Leaves ex" }, ...]
// expectId null = the honest answer is a retake (blurry/glare shot).
//
// Metrics that matter, in order:
//   WRONG-DISPLAYABLE  a wrong card shown as a choice. Kill metric:
//                      must be 0. One wrong crown fails the model.
//   exact-first-try    correct print, displayable, one photo.
//   safe-retake        no crown, guided retake (acceptable).
//   latency / usage    per photo, from the provider response.
//
// Run the same manifest against each provider/model and compare.
// Photos are read from disk and sent to the provider exactly as the
// app would send them (EXIF stripped, 1600px cap).

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { readCardWithVision, visionConfig } from '../lib/vision-read.js';
import { resolveReading } from '../lib/vision-resolve.js';

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error('usage: node scripts/eval-vision.mjs <manifest.json>');
  process.exit(2);
}
const { provider, model, configured } = visionConfig();
if (!configured) {
  console.error(`vision not configured for provider=${provider}; set its API key env var`);
  process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
console.log(`provider=${provider} model=${model} photos=${manifest.length}\n`);

let exact = 0, safe = 0, wrong = 0, errors = 0;
const latencies = [];
for (const item of manifest) {
  const label = item.label || item.photo;
  try {
    const raw = fs.readFileSync(path.resolve(path.dirname(manifestPath), item.photo));
    const jpeg = await sharp(raw).rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 }).toBuffer();
    const { reading, ms, usage } = await readCardWithVision(jpeg);
    latencies.push(ms);
    const r = resolveReading(reading);
    const top = r.candidates[0];
    let verdict;
    if (r.confident && top && item.expectId && top.id === item.expectId) {
      verdict = 'EXACT'; exact++;
    } else if (r.confident && top) {
      verdict = `WRONG-DISPLAYABLE (crowned ${top.id}, expected ${item.expectId || 'retake'})`; wrong++;
    } else {
      verdict = `safe-retake (missing ${r.missing || '?'})`; safe++;
    }
    console.log(`${verdict.padEnd(28)} ${label}  ${ms}ms  read: ${reading.nameAsPrinted || '?'} ${reading.collectorNumber || ''}${reading.setTotal ? '/' + reading.setTotal : ''} ${reading.setCode || ''}  usage=${JSON.stringify(usage)}`);
  } catch (err) {
    errors++;
    console.log(`ERROR                        ${label}: ${err.message}`);
  }
}
const avg = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
console.log(`\nexact-first-try ${exact}/${manifest.length} · safe-retake ${safe} · WRONG-DISPLAYABLE ${wrong} · errors ${errors} · avg vision ${avg}ms`);
if (wrong > 0) {
  console.log('FAIL: a wrong card was crowned. This model/config does not ship.');
  process.exit(1);
}
