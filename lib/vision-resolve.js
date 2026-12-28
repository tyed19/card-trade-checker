// Resolve a vision transcription (lib/vision-read.js) against our own
// catalog. This is where identification actually happens — the model
// transcribes, the catalog decides, and the safety rules that took
// October to learn stay in force:
//
//   * A card is DISPLAYABLE (shown to a kid as a tap choice) only with
//     two independent printed fields agreeing (name+number,
//     number+set code, name+set code...) AND a clear margin over the
//     runner-up print. One field, however confident the model sounds,
//     is a retake. Retake beats wrong ID, always.
//   * Same-name/same-number rival prints within the margin are never
//     crowned by score noise: the answer is a guided retake aimed at
//     the missing field (usually the bottom number corner).
//   * A slabbed card never inherits the raw price. Graded value is a
//     different market; until a graded price source is wired, price
//     is null and priceKind says why.
//   * Price comes from the catalog row (TCGplayer USD / Cardmarket
//     EUR via TCGdex), never from the model.
//
// Catalog rows: data/catalog-en.json + catalog-ja.json
// {id,name,setId,setName,localId,image,setTotal,rarity,usd,eur,usdVariant}

import fs from 'node:fs';
import path from 'node:path';
import { nameSimilarity, normName } from './cardbook.js';

let cache = null;
function loadCatalogs() {
  if (cache) return cache;
  const rows = [];
  for (const lang of ['en', 'ja']) {
    const file = path.join(process.cwd(), 'data', `catalog-${lang}.json`);
    for (const entry of JSON.parse(fs.readFileSync(file, 'utf8'))) {
      rows.push({ ...entry, lang });
    }
  }
  // Indexes so a resolve scores hundreds of rows, not 36k:
  // by collector number, and by each name token (script-safe: the
  // raw name is tokenized too, so Japanese names index as themselves).
  const byNum = new Map();
  const byToken = new Map();
  const push = (map, key, row) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  };
  for (const row of rows) {
    push(byNum, strip0(row.localId), row);
    const toks = new Set([
      ...normName(row.name).split(' '),
      String(row.name || '').trim().toLowerCase(),
    ]);
    for (const t of toks) if (t.length >= 3) push(byToken, t, row);
  }
  cache = { rows, byNum, byToken };
  return cache;
}

function candidatePool(reading, catalog) {
  const { rows, byNum, byToken } = catalog;
  const pool = new Set();
  const num = parseCollectorNumber(reading.collectorNumber);
  if (num) for (const r of byNum.get(num.num) || []) pool.add(r);
  const nameToks = new Set([
    ...normName(reading.nameAsPrinted || '').split(' '),
    ...normName(reading.englishName || '').split(' '),
    String(reading.nameAsPrinted || '').trim().toLowerCase(),
  ]);
  for (const t of nameToks) {
    if (t.length < 3) continue;
    for (const r of byToken.get(t) || []) pool.add(r);
  }
  // A reading with neither a usable number nor name token gets the
  // full scan — it will almost certainly end in a retake, honestly.
  return pool.size ? [...pool] : rows;
}

// "025" -> "25", "SVP 074" -> {prefix:'svp', num:'74'},
// "SWSH255" -> {prefix:'swsh', num:'255'}, "TG12" -> {prefix:'tg',num:'12'}
export function parseCollectorNumber(raw) {
  if (!raw) return null;
  // Models often return the full printed fraction "025/162"
  // (Claude bake-off 2026-12-27: 13 of 30). Split it: left is the
  // collector number, right is the set total.
  const [left, right] = String(raw).split('/');
  const s = left.trim().toUpperCase().replace(/\s+/g, '');
  const m = s.match(/^([A-Z]*)0*(\d+)([A-Z]*)$/);
  if (!m) {
    // Letter-only collector numbers: Unown A-Z / ! / ? (exu set),
    // M6a B/G/R. The letter IS the number.
    if (/^[A-Z!?]$/.test(s)) return { prefix: '', num: s.toLowerCase(), suffix: '', total: null, raw: String(raw) };
    return null;
  }
  const total = right && /^\s*0*\d+\s*$/.test(right) ? parseInt(right, 10) : null;
  return { prefix: (m[1] || '').toLowerCase(), num: String(parseInt(m[2], 10)), suffix: (m[3] || '').toLowerCase(), total, raw: String(raw) };
}

const strip0 = (s) => String(s ?? '').replace(/^0+/, '') || '0';
const normCode = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9.]/g, '');

// Does the printed set code name this catalog set? JP codes map
// directly (S9 -> setId S9, S8b -> S8b). EN illustrator-line codes
// are looser (SV5 vs sv05), so compare with zero-padding forgiven.
export function setCodeMatches(setCode, entry) {
  if (!setCode || !entry) return false;
  // Printed line is often "SVP EN" / "TEF EN": code + language.
  const code = normCode(String(setCode).trim().split(/\s+/)[0]);
  const id = normCode(entry.setId);
  if (!code || !id) return false;
  if (code === id) return true;
  const depad = (x) => x.replace(/0+(\d)/g, '$1');
  return depad(code) === depad(id);
}

function nameScore(reading, entry) {
  const printed = reading.nameAsPrinted || '';
  // Exact script match (Japanese name vs Japanese catalog row).
  if (printed && entry.name && printed.trim() === entry.name.trim()) return 1;
  const candidates = [printed, reading.englishName].filter(Boolean);
  let best = 0;
  for (const c of candidates) best = Math.max(best, nameSimilarity(c, entry.name));
  return best;
}

const RARITY_ALIASES = [
  [/character super rare|csr/i, 'character super rare'],
  [/character rare|\bchr\b/i, 'character rare'],
  [/special illustration|\bsir\b/i, 'special illustration rare'],
  [/illustration rare|\bir\b/i, 'illustration rare'],
  [/ultra rare|\bur\b/i, 'ultra rare'],
  [/double rare|\brr\b/i, 'double rare'],
  [/secret rare/i, 'secret rare'],
  [/promo/i, 'promo'],
];
function rarityAgrees(printed, entry) {
  if (!printed || !entry.rarity) return false;
  const p = String(printed).toLowerCase();
  const e = String(entry.rarity).toLowerCase();
  if (p === e) return true;
  for (const [re, canon] of RARITY_ALIASES) {
    if (re.test(p) && e.includes(canon)) return true;
  }
  return false;
}

export function scoreEntry(reading, entry) {
  const num = parseCollectorNumber(reading.collectorNumber);
  const entryNum = parseCollectorNumber(entry.localId);
  const fields = { name: 0, number: false, total: false, setCode: false, rarity: false, lang: false };
  let score = 0;

  fields.name = nameScore(reading, entry);
  score += fields.name * 40;

  if (num && entryNum && num.num === entryNum.num) {
    // A letter prefix (SVP/SWSH/TG) must not contradict the print:
    // "SVP 074" is not regular-set #74.
    const prefixOk = !num.prefix
      || (entryNum && entryNum.prefix === num.prefix)
      || entry.id.toLowerCase().startsWith(num.prefix)
      || normCode(entry.setId).startsWith(num.prefix)
      || normCode(entry.setId).endsWith(num.prefix);
    if (prefixOk) { fields.number = true; score += 40; }
  }
  const printedTotal = reading.setTotal || (num && num.total) || null;
  if (printedTotal && entry.setTotal && Number(printedTotal) === Number(entry.setTotal)) {
    fields.total = true; score += 15;
  } else if (printedTotal && entry.setTotal && fields.number) {
    score -= 25; // same number, wrong denominator = different set
  }
  if (setCodeMatches(reading.setCode, entry)) { fields.setCode = true; score += 30; }
  if (rarityAgrees(reading.rarityAsPrinted, entry)) { fields.rarity = true; score += 5; }
  if (reading.language && reading.language === entry.lang) { fields.lang = true; score += 3; }
  if (reading.setNameGuess && entry.setName
    && nameSimilarity(reading.setNameGuess, entry.setName) >= 0.8) score += 10;

  // Independent printed fields that agree. Name counts only when it
  // is a strong match; language/rarity are corroboration, not proof.
  const independent = [
    fields.name >= 0.85,
    fields.number,
    fields.setCode,
    fields.total && fields.number,
  ].filter(Boolean).length;

  return { entry, score: Math.round(score * 10) / 10, fields, independent };
}

function toCandidate(scored, reading, displayable, pool = []) {
  const e = scored.entry;
  const slabbed = !!(reading.slab && (reading.slab.company || reading.slab.grade));
  // Variant-aware price when the row carries variants (live rows):
  // a reverse holo is priced as a reverse holo, not as the normal.
  let price = typeof e.usd === 'number' ? e.usd : null;
  let priceVariant = e.usdVariant || null;
  if (e.variants && Object.keys(e.variants).length) {
    const clues = reading.variantClues || {};
    const want = clues.reverseHolo ? 'reverseHolofoil'
      : clues.holo || clues.fullArt ? 'holofoil' : 'normal';
    if (typeof e.variants[want] === 'number') {
      price = e.variants[want];
      priceVariant = want;
    }
  }
  if (slabbed) price = null;
  // Some printings have no art linked in the catalog yet (e.g.
  // svp-196, mee energies, 2026-12-27 phone tests). First try
  // constructing the TCGdex URL from a same-set sibling's URL
  // pattern — that is this card's real art. Same-name art from
  // another printing is ONLY safe for basic energies (generic
  // art); for a Pokemon it shows a different card's picture and
  // breaks tap-matching (svp-196 showed the 2004 Charizard ex).
  let img = e.image || null;
  let imageApprox = false;
  if (!img && e.setId && e.localId) {
    const setSib = pool.find((r) => r.setId === e.setId && r.image);
    const m = setSib && setSib.image.match(/^(https:\/\/assets\.tcgdex\.net\/[^/]+\/[^/]+\/)[^/]+\/[^/]+(\/low\.png)$/);
    if (m) img = `${m[1]}${e.setId}/${e.localId}${m[2]}`;
  }
  if (!img && /^Basic .* Energy$/.test(e.name || '')) {
    const sib = pool.find((r) => r.id !== e.id && r.name === e.name && r.image);
    if (sib) { img = sib.image; imageApprox = true; }
  }
  const base = img ? img.replace(/\/low\.png$/, '') : null;
  return {
    id: e.id,
    lang: e.lang,
    name: e.name,
    // Kid-facing label: English name when the catalog name is in
    // another script (JP rows often have no art either, so the
    // name is the whole choice).
    displayName: (e.lang !== 'en' && reading.englishName) ? reading.englishName : e.name,
    set: e.setName || '',
    setId: e.setId || '',
    setTotal: e.setTotal ?? null,
    number: String(e.localId ?? ''),
    rarity: e.rarity || '',
    image: base ? `${base}/high.png` : null,
    thumb: img || null,
    imageApprox,
    // Raw market price only. A slab's value is never the raw price.
    price,
    priceUSD: price,
    priceEUR: typeof e.eur === 'number' ? e.eur : null,
    currency: price !== null ? 'USD' : 'EUR',
    priceVariant,
    priceKind: slabbed ? 'graded-unknown' : (price !== null ? 'raw-market' : 'unpriced'),
    slab: slabbed ? reading.slab : null,
    score: scored.score,
    evidence: scored.fields,
    independentFields: scored.independent,
    displayable,
    source: 'vision+catalog',
  };
}

const MARGIN = 12; // score points the winner must clear the runner-up by

export function resolveReading(reading, { catalog = null, extraRows = [], limit = 3 } = {}) {
  if (!reading || reading.isPokemonCard === false) {
    const merch = reading && reading.notes && /playing card|old maid|sticker|jumbo|oversized/i.test(reading.notes);
    return { confident: false, candidates: [], retakeHint: merch ? 'That is a Pokemon playing card, not a trading card — no trade price for that one!' : 'That does not look like a Pokemon card. Try again!', missing: 'card' };
  }
  if (reading.notes && /two cards in frame/i.test(reading.notes)) {
    return { confident: false, candidates: [], retakeHint: 'Grown-ups tip: one card per photo — picture pairs scan one half at a time.', missing: 'card' };
  }
  const baseRows = catalog
    ? (Array.isArray(catalog) ? catalog : candidatePool(reading, catalog))
    : candidatePool(reading, loadCatalogs());
  // Live rows replace same-id catalog rows: fresher price + variants.
  const extraByKey = new Map((extraRows || []).map((r) => [`${r.lang}:${r.id}`, r]));
  const rows = [
    ...baseRows.map((r) => extraByKey.get(`${r.lang}:${r.id}`) || r),
    ...(extraRows || []).filter((r) => !baseRows.some((b) => b.lang === r.lang && b.id === r.id)),
  ];
  const scored = rows
    .map((entry) => scoreEntry(reading, entry))
    .filter((s) => s.score > 20)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return {
      confident: false, candidates: [],
      retakeHint: 'Grown-ups tip: flat card, bright light, whole card in the frame.',
      missing: reading.readable && !reading.readable.number ? 'number' : 'name',
    };
  }

  const [top, second] = scored;
  const margin = top.score - (second ? second.score : 0);
  // Displayable needs: two independent printed fields, a real margin,
  // and the fields the model claims it read must be among them. A
  // number the model says it could not read cannot crown a card.
  const numberUsable = !reading.readable || reading.readable.number !== false;
  const topOk = top.independent >= 2 && margin >= MARGIN
    && (top.fields.number ? numberUsable : true)
    && top.score >= 55;

  const candidates = scored.slice(0, limit).map((s, i) => toCandidate(s, reading, i === 0 && topOk, rows));

  let missing = null;
  let retakeHint = null;
  if (!topOk) {
    if (!top.fields.number || !numberUsable) missing = 'number';
    else if (top.fields.name < 0.85) missing = 'name';
    else missing = 'number'; // tied rivals: the corner tells prints apart
    retakeHint = missing === 'number'
      ? 'Grown-ups tip: show the card\'s bottom number corner in the photo — it tells editions apart.'
      : 'Grown-ups tip: tilt the card so the name at the top reads clearly.';
  }
  return { confident: topOk, candidates, margin, missing, retakeHint };
}
