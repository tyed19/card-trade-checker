// Client identify: vision-first (Claude, bake-off winner 2026-12-27:
// 29/30 exact, 0 wrong, 2.5s avg), legacy OCR/CLIP pipeline as the
// automatic fallback when the vision route is unconfigured or down.
// A vision retake verdict is final for that photo — falling through
// to the 50s legacy path after an honest "couldn't read it" would
// trade a fast guided retake for a long wait and a weaker reader.

const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((resolve) => setTimeout(() => resolve(null), ms)),
]);

// Phone camera photos are 3-6MB; Vercel rejects bodies over ~4.5MB,
// which presented as "Use Photo doesn't upload" (2026-12-27). Shrink
// to 1600px JPEG before upload — the server caps at 1600 anyway.
// Every step is timeout-raced and falls back to the original file:
// prep must never hang the scan.
export async function downscalePhoto(file) {
  try {
    if (!file || !file.type || !file.type.startsWith('image/')) return file;
    const bmp = await withTimeout(
      createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file)),
      8000,
    );
    if (!bmp) return file;
    try {
      const MAX = 1600;
      const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await withTimeout(
        new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88)),
        8000,
      );
      if (!blob) return file;
      return new File([blob], 'card.jpg', { type: 'image/jpeg' });
    } finally {
      try { bmp.close?.(); } catch { /* ignore */ }
    }
  } catch {
    return file;
  }
}

export async function identifyPhoto(form) {
  try {
    const res = await fetch('/api/identify-v2', { method: 'POST', body: form });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.ok) return json;
  } catch { /* fall through to legacy */ }
  const res = await fetch('/api/identify', { method: 'POST', body: form });
  return res.json();
}
