# FairSwap vision rethink (2026-12-27)

## Diagnosis

The old reader was the problem, not the safety rules. It sliced the
photo into bands, ran Tesseract OCR + CLIP picture-matching against
the catalog, and spent up to a 50s deadline reconciling weak signals
through guards. A parent scanning the same card in ChatGPT gets an
answer in seconds because a frontier vision model reads the whole
card at once — name, collector number, set symbol/code, rarity,
holo pattern, slab label, Japanese text — with context.

So: **vision model reads, catalog verifies, price source prices.**
The model never identifies the card by itself and never prices it.

## Architecture (spike, branch `vision-rethink-spike`, not pushed)

1. **Capture** — keep the existing capture screen (outline, sharpest
   frame, snap). One still photo. No live OCR, no native plugin in
   the critical path.
2. **Read** — `lib/vision-read.js` sends the EXIF-stripped,
   1600px-capped photo to a vision model with a strict JSON schema:
   name as printed, English name, collector number exactly as
   printed (prefix included), set total, set code, HP, attacks,
   rarity, variant clues, slab label, and per-field `readable`
   honesty flags. Prompt forbids guessing a set or price; null
   beats invention. Provider/model are env-selected
   (`FAIRSWAP_VISION_PROVIDER` openai|anthropic|gemini,
   `FAIRSWAP_VISION_MODEL`) for the bake-off. OpenAI called with
   `store:false`.
3. **Resolve** — `lib/vision-resolve.js` scores the transcription
   against our own catalog (23,736 EN + 12,781 JA rows). Displayable
   requires **two independent printed fields agreeing** (name+number,
   number+set code, …), a clear margin over the runner-up print,
   and the model must claim it actually read the number it crowns
   on. Anything less is a guided retake aimed at the missing field.
   Retake beats wrong ID — the October safety rules, kept.
4. **Price** — from the catalog row (TCGplayer market USD /
   Cardmarket EUR via TCGdex), with variant. A slab never inherits
   the raw price (`priceKind: 'graded-unknown'` until a graded
   source is wired).
5. **Endpoint** — `POST /api/identify-v2`, same response shape as
   `/api/identify`, so the client switch is a URL + fallback. No
   provider key configured → 503, client falls back to legacy.

Verified so far: `scripts/test-vision-resolve.mjs` — all four beta
gate cards (Iron Leaves 025/162, Sandaconda 206/198, JP Charizard
S9-014, JP Calyrex S8b-235 CGC slab) resolve exactly from a correct
transcription; name-only, number-only, and "number unreadable"
readings crown nothing. **Not yet verified: any model's accuracy on
real photos.** That is the bake-off, below.

## Model routing and cost

An image is ~1,100 input tokens. At Dec 2026 list prices a mid-tier
vision model (~$2/$10 per M tokens) costs roughly half a cent per
scan; the cheap tier (~$0.10/$0.50) roughly 0.03¢ — but at least one
cheap model is documented dropping characters in OCR, and a dropped
digit is a wrong card. Planned routing: cheap/fast model first; if
the resolver crowns confidently, done. If not, escalate the same
photo to a stronger model; if the two readings disagree on the
number, retake. 1,000 scans ≈ $0.30–$5 depending on tier mix — but
note the old $2.99 one-time Family Unlock does not fund unlimited
per-scan API cost at scale; pricing needs a scan allowance or a
subscription before public launch.

## Pricing source (the "what's it worth" half)

Do not scrape eBay listings per scan. ChatGPT's answer feels like
"accumulating listings" because it synthesizes; a product needs an
aggregated, licensed, per-print market price with a source and an
as-of date, shown in the grown-ups view. Current catalog prices
(TCGdex: TCGplayer + Cardmarket) are the free baseline, but the
nightly refresh last ran 2026-10-31 and must be restarted/checked,
and pokemontcg.io is deprecated (keys die 2027-03-01) with
TCGplayer granting no new API keys. Paid aggregators found Dec 2026
(verify before buying; sources are competitor comparisons):
Pokemon Price Tracker $9.99/mo (TCGplayer/eBay/Cardmarket, graded),
PkmnPrices $14.99/mo, JustTCG $19/mo, Scrydex $29/mo. Graded/slab
pricing only exists in the paid tier. For kid trade fairness, raw
market price is enough; condition is not judged by a photo and the
app should say so.

## Privacy / kids (launch gate, not solved by this spike)

FairSwap targets kids 6–12. Sending a photo to a third-party AI API
is a disclosure: COPPA (amended rule, compliance since Apr 2026)
requires verifiable parental consent and separate opt-in for
third-party disclosure not integral to the service; Apple's Kids
Category bars sending personally identifiable/device information to
third parties. Mitigations already in the spike: card-only photo,
EXIF stripped, no kid name/account/device id sent, no photo stored
by us, provider no-training-by-default (abuse-log retention up to
30 days unless Zero Data Retention is approved). Still needed
before public launch: parental-gate consent flow naming the
provider, privacy policy update, and an attorney call on Kids
Category vs parent-supervised positioning. Family-only testing on
Tye's own phones does not need this solved first.

## Bake-off protocol (next step)

1. Collect 20–30 real photos with known answers: the 4 gate cards,
   sleeved, glare, tilted, promo (SVP), reverse holo, vintage,
   Japanese, slab, plus 3 deliberately bad shots whose correct
   answer is a retake. Manifest format in `scripts/eval-vision.mjs`.
2. Run each candidate model (start: one mid-tier OpenAI, Claude
   Haiku-class, Gemini Flash-class) on the same manifest.
3. Kill metric: **wrong-displayable must be 0.** Then rank by
   exact-first-try, then latency, then cost.
4. Wire the winner behind the client flag with legacy fallback;
   test in phone Safari first (bypasses the frozen TestFlight
   shell), then fight the Apple cert limit for a new build.

## What dies if this works

Tesseract slice OCR, CLIP index + pictmatch zones, on-device live
OCR plugin, and most of hybrid.js. The guards' *rules* survive
inside the resolver; their machinery does not need to.
