// Vision-first identify (spike, 2026-12-27). Same response shape the
// kid client already consumes from /api/identify (ok / confident /
// candidates[].displayable / retakeHint), so the client switch is a
// URL change once the bake-off picks a model.
//
// Privacy shape, deliberate for a kids' app:
//   * EXIF stripped and image downscaled server-side before the
//     provider call; the photo is never stored by us.
//   * No kid name, account, or device id is sent — just the card.
//   * OpenAI is called with store:false (see lib/vision-read.js).
// Parental-consent / COPPA handling for the provider disclosure is a
// launch gate, documented in docs/VISION-RETHINK.md — not solved here.
//
// When no provider key is configured this answers 503
// {error:'vision-not-configured'} so the client can fall back to the
// legacy OCR pipeline instead of dead-ending.

import { NextResponse } from 'next/server';
import sharp from 'sharp';
import { readCardWithVision, visionConfig } from '../../../lib/vision-read';
import { resolveReading } from '../../../lib/vision-resolve';
import { fetchLiveRows } from '../../../lib/vision-live';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(req) {
  const t0 = Date.now();
  try {
    if (!visionConfig().configured) {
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
    // Rotate per EXIF, cap the long edge (small print stays readable
    // at 1600px; bigger only buys tokens), re-encode — which also
    // drops all metadata.
    const jpeg = await sharp(raw)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();

    const { reading, provider, model, ms, usage } = await readCardWithVision(jpeg);
    let resolved = resolveReading(reading);
    let liveLookup = false;
    // Catalog rows carry one variant price; a reverse-holo photo of a
    // normal-priced row needs the live row for variant pricing
    // (Crocalor sv08-030, verified live 2026-12-27).
    const clues = reading.variantClues || {};
    const wantVariant = clues.reverseHolo ? 'reverseHolofoil'
      : clues.holo || clues.fullArt ? 'holofoil' : null;
    const topVariant = resolved.candidates[0] && resolved.candidates[0].priceVariant;
    if (resolved.confident && wantVariant && topVariant && topVariant !== wantVariant) {
      const extraRows = await fetchLiveRows(reading);
      if (extraRows.length) {
        liveLookup = true;
        resolved = resolveReading(reading, { extraRows });
      }
    }
    if (!resolved.confident) {
      // Card may be newer than the committed catalog (Delta Reign
      // Mantine, 2026-12-27). Live TCGdex rows, same gate.
      const extraRows = await fetchLiveRows(reading);
      if (extraRows.length) {
        liveLookup = true;
        resolved = resolveReading(reading, { extraRows });
      }
    }

    return NextResponse.json({
      ok: true,
      confident: resolved.confident,
      candidates: resolved.candidates,
      retakeHint: resolved.retakeHint,
      secondPhoto: !resolved.confident,
      // Grown-ups diagnostics: what the model actually read. The kid
      // flow never renders this; it is how a parent (or we) can see
      // WHY a card did or did not resolve.
      reading,
      timing: { visionMs: ms, totalMs: Date.now() - t0 },
      vision: { provider, model, usage, liveLookup },
    });
  } catch (err) {
    const status = err && err.code === 'no-vision-key' ? 503 : 500;
    return NextResponse.json(
      {
        ok: false,
        error: err && err.code === 'no-vision-key' ? 'vision-not-configured' : 'identify-v2-failed',
        failureKind: status === 503 ? 'config' : 'server',
        debugError: String((err && err.message) || err),
        timing: { totalMs: Date.now() - t0 },
      },
      { status },
    );
  }
}
