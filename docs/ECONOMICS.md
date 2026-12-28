# FairSwap scan economics (2026-12-27)

Measured bake-off usage per scan: Claude Haiku ~4,218 input + ~354
output tokens; GPT-6.1 Terra ~2,871 input + ~350 output.

List prices checked 2026-12-27:
- Claude Haiku 5.5: $0.10 / $0.50 per MTok (prompts <=100K)
- GPT-6.1 Terra: $1.00 / $5.00 per MTok
- GPT-6 Luna: $0.10 / $0.50 per MTok (untested on cards; candidate
  cheaper fallback if it passes the eval set)

Per-scan cost:
- Claude primary: ~$0.0006 (0.06 cents). 10,000 scans = ~$6.
- OpenAI Terra escalation: ~$0.0046, only on gate failure/error
  (expect <10% of scans), adds < $0.0005 average.
- Blended: well under 0.1 cent per scan.

Own GPU / own model: not economic at any plausible FairSwap scale.
- L40S rental ~$1.09/hr = ~$796/mo always-on (RunPod Secure,
  Dec 2026). Break-even vs Claude API: ~1.3M scans/month.
- Serverless scale-to-zero (~$1.89/hr 48GB class) at ~2.5s/scan is
  ~$0.0013/scan before cold starts: already worse than the API,
  plus we would own model quality, uptime, and updates.
- Revisit only if: volume > ~500k scans/mo, provider pricing
  jumps 10x, or privacy rules force on-device/self-hosted reading.
  On-device small vision models are the more likely future route
  than rented GPUs (zero marginal cost, best kids-privacy story),
  if one ever passes the eval gate.

Pricing implication: scan cost does not constrain pricing. A $2.99
one-time unlock nets ~$2.09 after Apple's 30% and covers ~3,500
scans of API cost. Real constraints are abuse caps on any free
tier, price-data licensing, support, and Apple/Google fees.
Subscription is a business choice, not a cost necessity.
