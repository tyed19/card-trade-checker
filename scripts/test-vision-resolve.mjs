// Resolver tests with simulated vision transcriptions.
// Run: node scripts/test-vision-resolve.mjs
// These prove the CATALOG side: given a correct transcription (what
// ChatGPT-class vision produces), the exact print resolves, and
// given a weak/ambiguous one, nothing displayable is crowned.
// The live-photo accuracy of each model is measured separately by
// scripts/eval-vision.mjs against real photos.

import assert from 'node:assert';
import { resolveReading, parseCollectorNumber } from '../lib/vision-resolve.js';

const base = {
  isPokemonCard: true, language: 'en', nameAsPrinted: null, englishName: null,
  collectorNumber: null, setTotal: null, setCode: null, setNameGuess: null,
  hp: null, stageOrType: null, attacks: [], rarityAsPrinted: null,
  illustrator: null,
  variantClues: { holo: false, reverseHolo: false, fullArt: false, firstEdition: false, promoStamp: null, other: null },
  slab: null, readable: { name: true, number: true, setCode: false }, notes: null,
};
const read = (over) => ({ ...base, ...over, readable: { ...base.readable, ...(over.readable || {}) } });

let pass = 0;
function check(label, fn) {
  fn();
  pass++;
  console.log('ok -', label);
}

// --- beta gate cards (must resolve first try from a good reading) ---
check('Iron Leaves ex TEF 025/162', () => {
  const r = resolveReading(read({ nameAsPrinted: 'Iron Leaves ex', collectorNumber: '025', setTotal: 162 }));
  assert.equal(r.confident, true);
  assert.equal(r.candidates[0].id, 'sv05-025');
  assert.equal(r.candidates[0].displayable, true);
  assert.equal(typeof r.candidates[0].price, 'number');
});

check('Sandaconda VMAX CRE 206/198', () => {
  const r = resolveReading(read({ nameAsPrinted: 'Sandaconda VMAX', collectorNumber: '206', setTotal: 198 }));
  assert.equal(r.confident, true);
  assert.equal(r.candidates[0].id, 'swsh6-206');
});

check('JP Charizard V S9 014/100 (set code + Japanese name)', () => {
  const r = resolveReading(read({
    language: 'ja', nameAsPrinted: 'リザードンV', englishName: 'Charizard V',
    collectorNumber: '014', setTotal: 100, setCode: 'S9',
    readable: { setCode: true },
  }));
  assert.equal(r.confident, true);
  assert.equal(r.candidates[0].id, 'S9-014');
});

check('JP Shadow Rider Calyrex V S8b 235 CSR, CGC 10 slab (the old kill card)', () => {
  const r = resolveReading(read({
    language: 'ja', nameAsPrinted: 'こくばバドレックスV',
    englishName: 'Shadow Rider Calyrex V',
    collectorNumber: '235', setTotal: 184, setCode: 'S8b',
    rarityAsPrinted: 'CSR',
    slab: { company: 'CGC', grade: '10', labelText: 'Shadow Rider Calyrex V S8b 235' },
    readable: { setCode: true },
  }));
  assert.equal(r.confident, true, JSON.stringify(r.candidates.slice(0, 2), null, 1));
  assert.equal(r.candidates[0].id, 'S8b-235');
  // A slab never inherits the raw price.
  assert.equal(r.candidates[0].price, null);
  assert.equal(r.candidates[0].priceKind, 'graded-unknown');
});

// --- safety: weak readings crown nothing ---
check('name only (Charizard, no number) -> retake, nothing displayable', () => {
  const r = resolveReading(read({
    nameAsPrinted: 'Charizard ex', readable: { number: false },
  }));
  assert.equal(r.confident, false);
  assert.equal(r.candidates.some((c) => c.displayable), false);
  assert.equal(r.missing, 'number');
});

check('number only (025/162, name unreadable) -> retake', () => {
  const r = resolveReading(read({
    collectorNumber: '025', setTotal: 162, readable: { name: false },
  }));
  assert.equal(r.confident, false);
  assert.equal(r.candidates.some((c) => c.displayable), false);
});

check('model says number unreadable -> its number cannot crown', () => {
  const r = resolveReading(read({
    nameAsPrinted: 'Iron Leaves ex', collectorNumber: '025', setTotal: 162,
    readable: { number: false },
  }));
  assert.equal(r.confident, false);
  assert.equal(r.candidates.some((c) => c.displayable), false);
});

check('wrong denominator demotes same-number prints', () => {
  // Iron Leaves name + 025 but a denominator from another set:
  // the true print must not sail through on name+number alone.
  const r = resolveReading(read({
    nameAsPrinted: 'Iron Leaves ex', collectorNumber: '025', setTotal: 999,
  }));
  const top = r.candidates[0];
  assert.ok(!top || top.id !== 'sv05-025' || !top.displayable || r.margin < 40,
    'denominator contradiction should cost real score');
});

check('not a Pokemon card -> honest no', () => {
  const r = resolveReading(read({ isPokemonCard: false }));
  assert.equal(r.confident, false);
  assert.equal(r.candidates.length, 0);
});

check('collector number parsing', () => {
  assert.deepEqual(parseCollectorNumber('025'), { prefix: '', num: '25', suffix: '', raw: '025' });
  assert.equal(parseCollectorNumber('SVP 074').prefix, 'svp');
  assert.equal(parseCollectorNumber('SVP 074').num, '74');
  assert.equal(parseCollectorNumber('SWSH255').num, '255');
  assert.equal(parseCollectorNumber('TG12').prefix, 'tg');
});

console.log(`\n${pass} checks passed`);
