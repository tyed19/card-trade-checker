// Score bake-off readings: resolve each provider's transcriptions
// through the same catalog gate the app uses (plus live fallback for
// post-catalog cards) and rank. Kill metric first: wrong-displayable
// must be 0.
//
// Usage: node scripts/report-bakeoff.mjs

import fs from 'node:fs';
import path from 'node:path';
import { resolveReading } from '../lib/vision-resolve.js';
import { fetchLiveRows } from '../lib/vision-live.js';

const evalDir = path.join(process.cwd(), 'eval');
const files = fs.readdirSync(evalDir).filter((f) => /^readings-.*\.json$/.test(f));
if (!files.length) {
  console.error('no eval/readings-*.json yet — run scripts/bakeoff.py first');
  process.exit(2);
}

for (const file of files.sort()) {
  const { provider, model, results } = JSON.parse(fs.readFileSync(path.join(evalDir, file), 'utf8'));
  let exact = 0, safe = 0, wrong = 0, errors = 0;
  const lat = [];
  console.log(`\n=== ${provider} (${model}) ===`);
  for (const item of results) {
    if (item.error || !item.reading) {
      errors++;
      console.log(`ERROR   ${item.label}: ${(item.error || 'no reading').slice(0, 120)}`);
      continue;
    }
    lat.push(item.ms || 0);
    let r = resolveReading(item.reading);
    if (!r.confident) {
      const extraRows = await fetchLiveRows(item.reading);
      if (extraRows.length) r = resolveReading(item.reading, { extraRows });
    }
    const top = r.candidates[0];
    if (r.confident && top && item.expectId && top.id === item.expectId) {
      exact++;
      console.log(`EXACT   ${item.label} -> ${top.id} $${top.price ?? '?'} (${item.ms}ms)`);
    } else if (r.confident && top) {
      wrong++;
      console.log(`WRONG   ${item.label} -> crowned ${top.id}, expected ${item.expectId || 'retake'}`);
    } else {
      safe++;
      console.log(`retake  ${item.label} (missing ${r.missing || '?'}) read: ${item.reading.nameAsPrinted || '?'} ${item.reading.collectorNumber || ''}`);
    }
  }
  const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0;
  console.log(`--- ${provider}: exact ${exact}/${results.length} · safe-retake ${safe} · WRONG-DISPLAYABLE ${wrong} · errors ${errors} · avg ${avg}ms`);
  if (wrong > 0) console.log(`--- ${provider} FAILS the kill metric.`);
}
