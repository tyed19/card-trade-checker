// Parental consent for vision scanning (launch gate, built
// 2026-12-28). Before the first scan, a grown-up confirms they
// understand the card photo is sent to an AI provider to read it.
// Stored device-locally; no account, no kid info collected.
const KEY = 'fairswap-consent-v1';
export function hasConsent() {
  try { return typeof window !== 'undefined' && !!window.localStorage.getItem(KEY); }
  catch { return false; }
}
export function giveConsent() {
  try { window.localStorage.setItem(KEY, new Date().toISOString()); } catch { /* private mode */ }
}
