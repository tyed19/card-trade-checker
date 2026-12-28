# FairSwap launch plan (2026-12-27)

Reader is proven (bake-off 29/30, 0 wrong; real-phone family test
2026-12-27). Remaining work is store, legal, and money plumbing.

## Long pole first: start the clocks this week

1. **Google Play closed testing clock**: new personal developer
   accounts need 12 testers opted in for 14 continuous days before
   production access. This is the longest fixed delay; start it
   before anything else. Needs: Play app record, signed AAB
   (upload keystore generated once, backed up), store listing
   basics, data-safety form draft.
2. **Apple**: accept updated Program License Agreement (Account
   Holder only, currently blocking archive builds), fix
   provisioning profiles / certificate limit, upload fresh
   TestFlight build, external beta group.

## Before public launch (gates, not beta blockers)

- **Entity**: FairSwap/future apps under new app LLC (not KotiMade
  C-Corp). Store tax/banking under that entity.
- **Trademark**: attorney USPTO clearance for FairSwap (open since
  Oct 2026). Domain purchase.
- **Kids privacy**: parental-gate consent naming the vision
  provider (photos go to Anthropic, OpenAI on escalation), privacy
  policy with operator/contact, COPPA amended-rule compliance,
  attorney call: Apple Kids Category vs parent-supervised family
  positioning. Kids Category restricts third-party data sharing;
  positioning choice drives review risk.
- **Price data**: TCGdex/TCGplayer-derived prices need a licensed
  source decision for commercial use (aggregators from ~$10-29/mo
  researched 2026-12-27; verify terms directly).
- **Money**: pricing decision (scan cost ~0.06c makes $2.99
  one-time viable; subscription is a choice, not a necessity),
  IAP setup both stores, free-tier scan cap for abuse.
- **Ops**: OPENAI_API_KEY in Vercel (escalation), Anthropic balance
  top-up + low-balance alert, provider retention verification.

## Store assets

Icon (exists in shell), screenshots from real kid flow, preview
video, description leading with fair-trade verdict (no typing, no
reading), age rating questionnaires, support URL/email, privacy
policy URL.

## Sequence

Week 1: Play clock starts, Apple PLA + TestFlight external,
OPENAI key + balance.
Weeks 2-3: entity, trademark search, privacy/consent build,
pricing/IAP, store assets, beta feedback fixes.
Then: submit both stores; Android production after clock +
review, iOS after review.

## Future feature: sell a card (Tye, 2026-12-28)

Connect a scanned/binder card to a selling platform (eBay first).
Shape: grown-ups section only, never kid flow, no buyer contact
inside FairSwap. Parent taps Sell on a binder double -> listing
draft prefilled from catalog (title, set, number, stock photo +
their scan photo, suggested price from market data, condition
picker) -> deep link / eBay API listing under the parent's own
eBay account. Revenue options: eBay Partner Network affiliate
commission on sales driven, or a Pro seller tier. Prerequisites:
eBay developer account + API approval, condition/returns
disclaimers, tax/1099 note for parents, trademark-safe listing
copy. Doubles from binders are the natural inventory: the app
already knows what a family has two of.
