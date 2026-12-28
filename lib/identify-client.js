// Client identify: vision-first (Claude, bake-off winner 2026-12-27:
// 29/30 exact, 0 wrong, 2.5s avg), legacy OCR/CLIP pipeline as the
// automatic fallback when the vision route is unconfigured or down.
// A vision retake verdict is final for that photo — falling through
// to the 50s legacy path after an honest "couldn't read it" would
// trade a fast guided retake for a long wait and a weaker reader.

export async function identifyPhoto(form) {
  try {
    const res = await fetch('/api/identify-v2', { method: 'POST', body: form });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.ok) return json;
  } catch { /* fall through to legacy */ }
  const res = await fetch('/api/identify', { method: 'POST', body: form });
  return res.json();
}
