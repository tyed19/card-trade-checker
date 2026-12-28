// Free tier + Family Unlock (decided 2026-12-28): 10 free
// SUCCESSFUL scans (a card identified and picked — retakes and
// misses never count), then a one-time $2.99 Family Unlock.
// No subscription. Scan API cost is ~0.06c, so the free tier is
// marketing, not a cost center; the counter is device-local and
// reinstall resets are acceptable at this price point.
//
// Store IAP (StoreKit / Play Billing) is not wired yet: the
// unlock flag below is what the purchase flow will set, and the
// grown-ups beta toggle sets it for family testing until then.

const KEY = 'fairswap-paywall-v1';
export const FREE_SCANS = 10;
export const UNLOCK_PRICE = '$2.99';

function load() {
  try {
    const raw = typeof window !== 'undefined' && window.localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : { scans: 0, unlocked: false };
  } catch { return { scans: 0, unlocked: false }; }
}
function save(s) {
  try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

export function paywallState() {
  const s = load();
  return { ...s, remaining: Math.max(0, FREE_SCANS - s.scans), gated: !s.unlocked && s.scans >= FREE_SCANS };
}
export function recordSuccessfulScan() {
  const s = load();
  if (!s.unlocked) { s.scans += 1; save(s); }
  return paywallState();
}
export function setUnlocked(unlocked) {
  const s = load();
  s.unlocked = !!unlocked;
  save(s);
  return paywallState();
}
