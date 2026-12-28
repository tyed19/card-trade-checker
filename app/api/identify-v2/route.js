// Vision-first identify (2026-12-27). Same response shape the kid
// client consumes from /api/identify (ok / confident /
// candidates[].displayable / retakeHint).
//
// Reader chain (bake-off 2026-12-27: Claude Haiku 29/30 exact 2.5s,
// GPT-6.1 Terra 29/30 exact 4.8s, both 0 wrong):
//   1. Primary (Claude) reads, catalog gate verifies.
//   2. If the gate fails OR the primary errors (e.g. Anthropic
//      balance empty), escalate the same photo to the other
//      provider (OpenAI) when its key is configured.
//   3. If both read a collector number and they disagree, retake —
//      disagreement is exactly the wrong-ID risk the gate exists
//      to stop. Escalation never overrides a confident primary.
//   4. No vision key at all -> 503, client falls back to legacy.
//
// Privacy shape, deliberate for a kids' app:
//   * EXIF stripped and image downscaled server-side before the
//     provider call; the photo is never stored by us.
//   * No kid name, account, or device id is sent — just the card.
//   * OpenAI is called with store:false (see lib/vision-read.js).
// Parental-consent / COPPA handling is a launch gate, documented
// in docs/VISION-RETHINK.md — not solved here.

import { NextResponse } from 'next/server';
import sharp from 'sharp';
import { readCardWithVision, visionConfig } from '../../../lib/vision-read';
import { resolveReading, parseCollectorNumber } from '../../../lib/vision-resolve';
import { fetchLiveRows } from '../../../lib/vision-live';

export const runtime = 'nodejs';
export const maxDuration = 30;

async function resolveWithLive(reading) {
  let resolved = resolveReading(reading);
  let liveLookup = false;
  // Catalog rows carry one variant price; a reverse-holo photo of a
  // normal-priced row needs the live row for variant pricing
  // (Crocalor sv08-030, verified live 2026-12-27).
  const clues = reading.variantClues || {};
  const wantVariant = clues.reverseHolo ? 'reverseHolofoil'
    : clues.holo || clues.fullArt ? 'holofoil' : null;
  const topVariant = resolved.candidates[0] && resolved.candidates[0].priceVariant;
  if ((resolved.confident && wantVariant && topVariant && topVariant !== wantVariant)
    || !resolved.confident) {
    // Also: card may be newer than the committed catalog (Delta
    // Reign Mantine, 2026-12-27). Live TCGdex rows, same gate.
    const extraRows = await fetchLiveRows(reading);
    if (extraRows.length) {
      liveLookup = true;
      resolved = resolveReading(reading, { extraRows });
    }
  }
  return { resolved, liveLookup };
}

function numberKey(reading) {
  const p = parseCollectorNumber(reading && reading.collectorNumber);
  return p ? `${p.prefix}${p.num}${p.suffix}` : null;
}

// Abuse cap: each scan spends provider API money. In-memory per-IP
// window (serverless instances are reused opportunistically, so
// this is a speed bump, not a wall — enough to stop casual
// farming of the endpoint; real enforcement comes with store IAP
// receipts at launch).
const hits = new Map();
function rateLimited(req) {
  const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > 120;
}

export async function POST(req) {
  const t0 = Date.now();
  if (rateLimited(req)) {
    return NextResponse.json({ ok: false, error: 'rate-limited', retakeHint: 'Too many scans right now. Try again in a bit.' }, { status: 429 });
  }
  try {
    const primary = visionConfig();
    const fallbackProvider = primary.provider === 'anthropic' ? 'openai' : 'anthropic';
    const fallback = visionConfig({
      ...process.env,
      FAIRSWAP_VISION_PROVIDER: fallbackProvider,
      FAIRSWAP_VISION_MODEL: '',
    });
    if (!primary.configured && !fallback.configured) {
      return NextResponse.json(
        { ok: false, error: 'vision-not-configured', failureKind: 'config' },
        { status: 503 },
      );
    }
    const form = await req.formData();
    const file = form.get('photo');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ ok: false, error: 'No photo received' }, { status: 400 });
    }
    const raw = Buffer.from(await file.arrayBuffer());
    const jpeg = await sharp(raw)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();

    const attempts = [];
    let best = null; // { reading, resolved, liveLookup, provider, model, usage, ms }
    let firstReading = null;
    const order = primary.configured
      ? [primary.provider, ...(fallback.configured ? [fallbackProvider] : [])]
      : [fallbackProvider];

    for (const provider of order) {
      let attempt;
      try {
        attempt = await readCardWithVision(jpeg, { providerOverride: provider });
      } catch (err) {
        attempts.push({ provider, error: String((err && err.message) || err).slice(0, 160) });
        continue;
      }
      const { resolved, liveLookup } = await resolveWithLive(attempt.reading);
      attempts.push({ provider, model: attempt.model, confident: resolved.confident, ms: attempt.ms });
      if (!best) {
        best = { ...attempt, resolved, liveLookup };
        firstReading = attempt.reading;
      }
      if (resolved.confident) {
        // Number disagreement between readers = retake, never crown.
        const firstNum = numberKey(firstReading);
        const thisNum = numberKey(attempt.reading);
        if (attempt.reading !== firstReading && firstNum && thisNum && firstNum !== thisNum) {
          best = { ...attempt, resolved: { ...resolved, confident: false, candidates: resolved.candidates.map((c) => ({ ...c, displayable: false })), retakeHint: 'Grown-ups tip: show the card\'s bottom number corner in the photo — it tells editions apart.' }, liveLookup, disagreement: true };
        } else {
          best = { ...attempt, resolved, liveLookup };
        }
        break;
      }
    }

    if (!best) {
      return NextResponse.json(
        { ok: false, error: 'identify-v2-failed', failureKind: 'server', attempts, timing: { totalMs: Date.now() - t0 } },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      confident: best.resolved.confident,
      candidates: best.resolved.candidates,
      retakeHint: best.resolved.retakeHint,
      secondPhoto: !best.resolved.confident,
      reading: best.reading,
      timing: { visionMs: best.ms, totalMs: Date.now() - t0 },
      vision: {
        provider: best.provider, model: best.model, usage: best.usage,
        liveLookup: best.liveLookup, attempts,
        disagreement: !!best.disagreement,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: 'identify-v2-failed',
        failureKind: 'server',
        debugError: String((err && err.message) || err),
        timing: { totalMs: Date.now() - t0 },
      },
      { status: 500 },
    );
  }
}
