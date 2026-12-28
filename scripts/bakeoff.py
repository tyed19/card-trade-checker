#!/usr/bin/env python3
"""Vision bake-off runner: same photos, same prompt/schema, three providers.

Keys come from the Secure Vault via custom-connector surrogates
(custom.openai / custom.anthropic / custom.gemini) — no key ever
touches disk, env, or logs. Writes eval/readings-<provider>.json;
scripts/report-bakeoff.mjs resolves and scores them.

Usage: python3 scripts/bakeoff.py [openai] [anthropic] [gemini]
Models (override with BAKEOFF_MODEL_<PROVIDER>):
  openai gpt-6.1-terra · anthropic claude-haiku-5-5 · gemini gemini-3.8-flash
"""
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

ROOT = os.path.join(os.path.dirname(__file__), "..")
EVAL = os.path.join(ROOT, "eval")

PROVIDERS = {
    "openai": {"host": "api.openai.com", "model": "gpt-6.1-terra"},
    "anthropic": {"host": "api.anthropic.com", "model": "claude-haiku-5-5"},
    "gemini": {"host": "generativelanguage.googleapis.com", "model": "gemini-3.8-flash"},
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")


def post(provider, url, body, extra_headers=None):
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", **(extra_headers or {})},
        method="POST",
    )
    add_surrogate_to_request(req, f"custom.{provider}", allowed_hosts=[PROVIDERS[provider]["host"]])
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=60) as res:
            return read_json_response(res)
    except urllib.error.HTTPError as err:
        detail = err.read().decode(errors="replace")[:400]
        raise RuntimeError(f"HTTP {err.code}: {detail}") from err


def read_card(provider, model, prompt, schema, jpeg_bytes):
    b64 = base64.b64encode(jpeg_bytes).decode()
    if provider == "openai":
        out = post(provider, "https://api.openai.com/v1/responses", {
            "model": model, "store": False,
            "input": [{"role": "user", "content": [
                {"type": "input_text", "text": prompt},
                {"type": "input_image", "image_url": f"data:image/jpeg;base64,{b64}", "detail": "high"},
            ]}],
            "text": {"format": {"type": "json_schema", "name": "card_reading", "strict": True, "schema": schema}},
        })
        text = out.get("output_text") or "".join(
            c.get("text", "") for o in out.get("output", []) for c in o.get("content", [])
            if c.get("type") == "output_text")
        return json.loads(text), out.get("usage")
    if provider == "anthropic":
        out = post(provider, "https://api.anthropic.com/v1/messages", {
            "model": model, "max_tokens": 1024,
            "messages": [{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b64}},
                {"type": "text", "text": prompt},
            ]}],
            "output_config": {"format": {"type": "json_schema", "schema": schema}},
        }, {"anthropic-version": "2023-06-01"})
        text = "".join(c.get("text", "") for c in out.get("content", []) if c.get("type") == "text")
        return json.loads(text), out.get("usage")
    if provider == "gemini":
        out = post(provider,
                   f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent", {
                       "contents": [{"parts": [
                           {"text": prompt},
                           {"inlineData": {"mimeType": "image/jpeg", "data": b64}},
                       ]}],
                       "generationConfig": {
                           "responseMimeType": "application/json",
                           "responseSchema": schema,
                           "temperature": 0,
                       },
                   })
        parts = out["candidates"][0]["content"]["parts"]
        return json.loads("".join(p.get("text", "") for p in parts)), out.get("usageMetadata")
    raise ValueError(provider)


def main():
    wanted = sys.argv[1:] or list(PROVIDERS)
    with open(os.path.join(EVAL, "prompt.json")) as f:
        spec = json.load(f)
    manifest = []
    for name in ("manifest.json", "manifest-real.json"):
        path = os.path.join(EVAL, name)
        if os.path.exists(path):
            with open(path) as f:
                manifest += json.load(f)
    print(f"{len(manifest)} photos")
    for provider in wanted:
        model = os.environ.get(f"BAKEOFF_MODEL_{provider.upper()}", PROVIDERS[provider]["model"])
        # Resume: keep prior successful readings for this provider/model.
        prior = {}
        out_path = os.path.join(EVAL, f"readings-{provider}.json")
        if os.path.exists(out_path):
            with open(out_path) as f:
                old = json.load(f)
            if old.get("model") == model:
                prior = {r["photo"]: r for r in old.get("results", []) if r.get("reading")}
        results = []
        for item in manifest:
            if item["photo"] in prior:
                results.append(prior[item["photo"]])
                print(f"{provider} skip {item['label']} (already read)")
                continue
            with open(os.path.join(EVAL, item["photo"]), "rb") as f:
                jpeg = f.read()
            t0 = time.time()
            try:
                # New OpenAI orgs are capped at 3 requests/min
                # (verified live 2026-12-27): wait out rate limits.
                for attempt in range(15):
                    try:
                        reading, usage = read_card(provider, model, spec["prompt"], spec["schema"], jpeg)
                        break
                    except RuntimeError as err:
                        if "rate_limit_exceeded" in str(err) and attempt < 14:
                            print(f"{provider} rate limit, waiting 22s...")
                            time.sleep(22)
                            t0 = time.time()
                            continue
                        raise
                results.append({**item, "reading": reading, "usage": usage,
                                "ms": round((time.time() - t0) * 1000)})
                print(f"{provider} ok   {item['label']} -> {reading.get('nameAsPrinted')} "
                      f"{reading.get('collectorNumber') or ''}"
                      f"{'/' + str(reading['setTotal']) if reading.get('setTotal') else ''}")
            except Exception as err:  # keep going; report counts errors
                results.append({**item, "error": str(err)[:400],
                                "ms": round((time.time() - t0) * 1000)})
                print(f"{provider} ERR  {item['label']}: {str(err)[:300]}")
                if "insufficient_quota" in str(err):
                    print(f"{provider} quota/rate stop: skipping remaining photos")
                    break
            with open(out_path, "w") as f:
                json.dump({"provider": provider, "model": model, "results": results}, f, indent=2)
        print(f"wrote {out_path}\n")


if __name__ == "__main__":
    main()
