// Vision-first card reading (2026-12-27 rethink spike).
//
// WHY: the old reader sliced the photo into bands and ran Tesseract
// OCR + CLIP picture-matching, then spent up to 50s reconciling weak
// signals. A frontier vision model reads the WHOLE card at once —
// name, collector number, set code, rarity, holo pattern, slab
// label, Japanese text — the way ChatGPT does when a parent scans a
// card. That is the reader. It is NOT the identifier and NOT the
// pricer: it only transcribes what is printed, into a strict schema,
// and lib/vision-resolve.js verifies that transcription against our
// own catalog before any card can be shown. The model is explicitly
// told not to guess a set, a price, or a card it cannot read — an
// honest null beats a confident invention, and the resolver's gate
// (two independent printed fields + margin) is what turns a reading
// into a displayable choice.
//
// Provider is env-selected so we can bake off models on the same
// photos before committing:
//   FAIRSWAP_VISION_PROVIDER = openai | anthropic | gemini
//   FAIRSWAP_VISION_MODEL    = model id (defaults below)
//   OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY
// No key in env -> readCardWithVision throws {code:'no-vision-key'}
// and the route answers 503 so the client can fall back to the old
// pipeline. Nothing here stores the photo; the route strips EXIF and
// downscales before calling, and OpenAI is called with store:false.

export const VISION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'isPokemonCard', 'language', 'nameAsPrinted', 'englishName',
    'collectorNumber', 'setTotal', 'setCode', 'setNameGuess',
    'hp', 'stageOrType', 'attacks', 'rarityAsPrinted', 'illustrator',
    'variantClues', 'slab', 'readable', 'notes',
  ],
  properties: {
    isPokemonCard: { type: 'boolean' },
    // Anthropic rejects enum + union type (verified live 2026-12-27):
    // keep language a plain string enum with 'unknown' instead of null.
    language: { type: 'string', enum: ['en', 'ja', 'ko', 'zh', 'other', 'unknown'] },
    // Exactly what is printed at the top, in its own script.
    nameAsPrinted: { type: ['string', 'null'] },
    // English equivalent of the Pokemon/card name if you know it
    // (e.g. リザードンV -> "Charizard V"). Null if unsure.
    englishName: { type: ['string', 'null'] },
    // Collector number exactly as printed, e.g. "025", "206", "SVP 074",
    // "SWSH255", "TG12". Keep any letter prefix. Null if not readable.
    collectorNumber: { type: ['string', 'null'] },
    // The printed denominator, e.g. 162 for "025/162". Null for promos
    // and when not printed/readable.
    setTotal: { type: ['integer', 'null'] },
    // Printed set code, e.g. "S9", "S8b", "SV5", "swsh6" style codes
    // from the illustrator line on Japanese cards. Null if none visible.
    setCode: { type: ['string', 'null'] },
    // Only if a set name/symbol you can actually identify is visible.
    setNameGuess: { type: ['string', 'null'] },
    hp: { type: ['integer', 'null'] },
    stageOrType: { type: ['string', 'null'] },
    attacks: { type: 'array', items: { type: 'string' } },
    rarityAsPrinted: { type: ['string', 'null'] },
    illustrator: { type: ['string', 'null'] },
    variantClues: {
      type: 'object',
      additionalProperties: false,
      required: ['holo', 'reverseHolo', 'fullArt', 'firstEdition', 'promoStamp', 'other'],
      properties: {
        holo: { type: 'boolean' },
        reverseHolo: { type: 'boolean' },
        fullArt: { type: 'boolean' },
        firstEdition: { type: 'boolean' },
        promoStamp: { type: ['string', 'null'] },
        other: { type: ['string', 'null'] },
      },
    },
    slab: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['company', 'grade', 'labelText'],
      properties: {
        company: { type: ['string', 'null'] },
        grade: { type: ['string', 'null'] },
        labelText: { type: ['string', 'null'] },
      },
    },
    // Per-field honesty: true only when that field was actually read
    // off the photo, not inferred from knowledge of the card.
    readable: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'number', 'setCode'],
      properties: {
        name: { type: 'boolean' },
        number: { type: 'boolean' },
        setCode: { type: 'boolean' },
      },
    },
    notes: { type: ['string', 'null'] },
  },
};

export const VISION_PROMPT = [
  'You are transcribing ONE Pokemon trading card from a photo for a',
  'catalog lookup. Transcribe only what is printed and visible.',
  'Rules:',
  '- Do NOT guess a price. Do NOT name a set from memory of the artwork.',
  '- collectorNumber: ONLY the part left of the slash, including any',
  '  letter prefix (025, SVP 074, SWSH255, TG12). Never include the',
  '  slash or total here. setTotal is the number after the slash.',
  '- setCode: only the code itself (TEF, DRI, SVP, S9), not the',
  '  language letters after it (drop the EN/JP).',
  '- Japanese cards print a set code (S9, S8b, SV4a) and rarity letters',
  '  near the illustrator credit at the bottom. Read them if visible.',
  '- If the card is in a graded slab, transcribe the slab label too.',
  '- If a field is blurry, glared out, or cut off, return null for it',
  '  and set the matching readable flag false. A null is a good answer;',
  '  an invented number is the worst answer.',
  '- englishName: give the English card name only if you are sure of the',
  '  translation/equivalent; otherwise null.',
  '- attacks: ability and attack names exactly as printed (may be empty).',
  '- Some cards are one half/piece of a picture that spans two or more',
  '  cards (LEGEND halves, V-UNION 4 pieces, Legendary Summit-style',
  '  stadium pairs, illustration-rare pairs), and a',
  '  photo may show both pieces side by side. Transcribe ONLY the',
  '  single card that is centered/largest in the frame, using its own',
  '  printed name and collector number. If two cards are equally',
  '  prominent and you cannot tell which one is meant, return nulls',
  '  and note "two cards in frame" in notes.',
  '- Non-TCG Pokemon merchandise (playing cards, Old Maid, stickers,',
  '  jumbo/oversized cards, metal cards, coins, code cards) is NOT a',
  '  trading card: isPokemonCard=false',
  '  and say what it is in notes (e.g. "Old Maid playing card"). A slab',
  '  label naming it (e.g. "Pokemon Playing Cards Old Maid") counts.',
  '- The photo may be taken at an angle (kids shoot at 45 degrees).',
  '  Angle alone is not a reason to return nulls; read what is legible.',
].join('\n');

const DEFAULT_MODELS = {
  openai: 'gpt-6.1-terra',
  anthropic: 'claude-haiku-5-5',
  gemini: 'gemini-3.8-flash',
};

export function visionConfig(env = process.env) {
  // Default: bake-off winner 2026-12-27 (Claude Haiku 29/30, 2.5s).
  const provider = (env.FAIRSWAP_VISION_PROVIDER || 'anthropic').toLowerCase();
  const model = env.FAIRSWAP_VISION_MODEL || DEFAULT_MODELS[provider] || null;
  const key = {
    openai: env.OPENAI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
    gemini: env.GEMINI_API_KEY || env.GOOGLE_API_KEY,
  }[provider] || null;
  return { provider, model, key, configured: !!(model && key) };
}

async function postJson(url, headers, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* handled below */ }
    if (!res.ok) {
      const err = new Error(`vision provider HTTP ${res.status}: ${text.slice(0, 200)}`);
      err.code = 'vision-http';
      err.status = res.status;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

function parseReading(raw) {
  if (!raw) throw new Error('vision provider returned no reading');
  const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!obj || typeof obj !== 'object') throw new Error('vision reading was not an object');
  return obj;
}

// jpegBuffer: already EXIF-stripped + downscaled by the caller.
export async function readCardWithVision(jpegBuffer, { env = process.env, timeoutMs = 20000, providerOverride = null } = {}) {
  const cfg = providerOverride
    ? visionConfig({ ...env, FAIRSWAP_VISION_PROVIDER: providerOverride, FAIRSWAP_VISION_MODEL: '' })
    : visionConfig(env);
  const { provider, model, key, configured } = cfg;
  if (!configured) {
    const err = new Error(`vision reader not configured (provider=${provider})`);
    err.code = 'no-vision-key';
    throw err;
  }
  const b64 = jpegBuffer.toString('base64');
  const t0 = Date.now();

  if (provider === 'openai') {
    const json = await postJson('https://api.openai.com/v1/responses',
      { authorization: `Bearer ${key}` },
      {
        model,
        store: false,
        input: [{
          role: 'user',
          content: [
            { type: 'input_text', text: VISION_PROMPT },
            { type: 'input_image', image_url: `data:image/jpeg;base64,${b64}`, detail: 'high' },
          ],
        }],
        text: {
          format: { type: 'json_schema', name: 'card_reading', strict: true, schema: VISION_SCHEMA },
        },
      }, timeoutMs);
    const text = json.output_text
      || (json.output || []).flatMap((o) => o.content || [])
        .filter((c) => c.type === 'output_text').map((c) => c.text).join('');
    return { reading: parseReading(text), provider, model, ms: Date.now() - t0, usage: json.usage || null };
  }

  if (provider === 'anthropic') {
    const json = await postJson('https://api.anthropic.com/v1/messages',
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      {
        model,
        max_tokens: 1024,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
            { type: 'text', text: VISION_PROMPT },
          ],
        }],
        output_config: { format: { type: 'json_schema', schema: VISION_SCHEMA } },
      }, timeoutMs);
    const text = (json.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    return { reading: parseReading(text), provider, model, ms: Date.now() - t0, usage: json.usage || null };
  }

  if (provider === 'gemini') {
    const json = await postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      {
        contents: [{
          parts: [
            { text: VISION_PROMPT },
            { inlineData: { mimeType: 'image/jpeg', data: b64 } },
          ],
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: VISION_SCHEMA,
          temperature: 0,
        },
      }, timeoutMs);
    const text = ((json.candidates || [])[0]?.content?.parts || [])
      .map((p) => p.text || '').join('');
    return { reading: parseReading(text), provider, model, ms: Date.now() - t0, usage: json.usageMetadata || null };
  }

  const err = new Error(`unknown vision provider: ${provider}`);
  err.code = 'no-vision-key';
  throw err;
}
