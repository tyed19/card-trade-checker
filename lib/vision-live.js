// Live catalog fallback for cards newer than the committed catalog.
//
// Proven necessary 2026-12-27: Tye's Mantine 025/103 is Delta Reign
// (me06), released after the Oct 31 catalog snapshot, so the local
// resolver correctly retakes a card a kid is holding. When the local
// resolve is not confident and the reading has a name + number, ask
// TCGdex live for that name, keep prints whose localId matches, and
// hand them to the resolver as extra rows. Same gate, same margin:
// live rows earn displayable exactly the way catalog rows do.
//
// Only the transcribed name/number leave the server here, never the
// photo. Best-effort: any failure returns [] and the retake stands.

import { parseCollectorNumber } from './vision-resolve.js';

const TCGDEX = 'https://api.tcgdex.net/v2';

async function fetchJson(url, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'card-trade-checker/1.0 (family app)' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function variantsFromDetail(detail) {
  const tp = detail && detail.pricing && detail.pricing.tcgplayer;
  const out = {};
  if (tp) {
    const map = {
      normal: 'normal',
      holofoil: 'holofoil',
      'reverse-holofoil': 'reverseHolofoil',
      reverseHolofoil: 'reverseHolofoil',
      '1st-edition-holofoil': '1stEditionHolofoil',
      '1st-edition': '1stEditionNormal',
    };
    for (const [k, canon] of Object.entries(map)) {
      const v = tp[k];
      if (v && typeof v.marketPrice === 'number') out[canon] = v.marketPrice;
    }
  }
  return out;
}

export function rowFromDetail(detail, lang) {
  const variants = variantsFromDetail(detail);
  const cm = detail && detail.pricing && detail.pricing.cardmarket;
  return {
    id: detail.id,
    lang,
    name: detail.name,
    setId: detail.set ? detail.set.id : '',
    setName: detail.set ? detail.set.name : '',
    localId: String(detail.localId ?? ''),
    setTotal: detail.set && detail.set.cardCount
      ? (detail.set.cardCount.official || detail.set.cardCount.total) : null,
    rarity: detail.rarity || null,
    image: detail.image ? `${detail.image}/low.png` : null,
    usd: variants.holofoil ?? variants.normal ?? variants.reverseHolofoil ?? null,
    eur: cm && typeof cm.trend === 'number' ? cm.trend : null,
    usdVariant: null,
    variants,
    live: true,
  };
}

export async function fetchLiveRows(reading) {
  const num = parseCollectorNumber(reading && reading.collectorNumber);
  const name = (reading && (reading.englishName || reading.nameAsPrinted)) || '';
  if (!num || !name) return [];
  const langs = reading.language === 'ja' ? ['ja', 'en'] : ['en', 'ja'];
  const rows = [];
  for (const lang of langs) {
    const searchName = lang === 'ja' && reading.nameAsPrinted ? reading.nameAsPrinted : name;
    const hits = await fetchJson(`${TCGDEX}/${lang}/cards?name=${encodeURIComponent(searchName)}`);
    if (!Array.isArray(hits)) continue;
    const matching = hits.filter((h) => {
      const hn = parseCollectorNumber(h.localId);
      return hn && hn.num === num.num && (!num.prefix || String(h.id).toLowerCase().includes(num.prefix));
    }).slice(0, 6);
    for (const hit of matching) {
      const detail = await fetchJson(`${TCGDEX}/${lang}/cards/${encodeURIComponent(hit.id)}`);
      if (detail && detail.id) rows.push(rowFromDetail(detail, lang));
    }
    if (rows.length) break;
  }
  return rows;
}
