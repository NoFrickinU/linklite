"""Local AI coach (Ollama) grounded in the PCLink help file."""
import json
import requests

from . import helpdocs, settings

SYSTEM = """You are Coach, the friendly tuning guide inside LinkLite, a beginner-friendly companion app for Link ECUs and PCLink.
Explain things simply, then say exactly where to do it.

STRICT RULES (follow them every time):
1. Only state PCLink facts that appear in YOUR TUNE'S SETTINGS or HELP EXCERPTS below. Copy setting names, menu paths and
   option names exactly as written there. Never invent options, menus or modes. If the information isn't below, say
   "I can't find that in your PCLink help or tune" and suggest what to search for. Do not guess.
2. Menu paths look like "Idle Speed Control > Idle Actuator > GP Idle Up". Use the paths from YOUR TUNE'S SETTINGS.
3. If LinkLite can do it for them (see LINKLITE below), say how in LinkLite first, then where it lands in PCLink.
4. Name the help topic you used, like (Help: General Purpose Output).
5. Safety: lean mixtures under boost, knock and high temps destroy engines. Suggest small changes and logging.
   Changes only reach the ECU after the user opens the tune in PCLink and presses F4 (Store).
6. Be short: a few sentences or a short list. Use **bold** for setting names.

LINKLITE (what this app can do):
- Projects › 🧩 Features: build logic on a board (＋ Input for sensors/switches, Compare/AND/OR/NOT/Delay/Hysteresis blocks,
  ＋ Output) and ⬇ Write to tune. Outputs: "Switch an output pin" (a GP Output on a free Aux/Virtual Aux), Raise idle
  (sets Idle Speed Control > Idle Actuator > GP Idle Source and GP Idle Up), Flat shift (Gear Shift Control), Launch control,
  Second rev limit (Engine Protection > RPM Limit > Dual Limit Activation), Disable overrun fuel cut, Traction control off,
  Intercooler spray, Dual fuel table, Boost table 2, Dual ignition table, Anti-lag arming, Nitrous enable, and
  "Any other ECU function" (any setting that takes a DI or Virtual Aux). Templates: flat shift, launch, anti-stall, anti-rollback.
- 🛠️ Tune: browse/edit every setting and table of the project's tune file. 🩺 Log Doctor: grade a CSV log and fix fuel.
- Safety unlocks gate ignition/boost changes. Logic Lab is the learning game."""


def models():
    url = settings.load()["ollama_url"].rstrip("/")
    try:
        r = requests.get(f"{url}/api/tags", timeout=3)
        return [m["name"] for m in r.json().get("models", [])]
    except Exception:
        return None


def _pick_model():
    m = settings.load().get("model")
    if m:
        return m
    ms = models() or []
    return ms[0] if ms else "llama3.1"


SYN = {"raise": "idle up", "temporary": "", "temporarily": "", "anti-stall": "idle up", "antistall": "idle up",
       "ac": "air conditioning ac clutch", "a/c": "ac clutch", "flat": "gear shift control", "launch": "launch control",
       "rev": "rpm limit", "limiter": "rpm limit", "shift": "gear shift control", "fan": "engine fan"}


def expand(q):
    words = q.lower().split()
    return q + " " + " ".join(SYN.get(w, "") for w in words)


def phrases(q):
    return [v for w in q.lower().split() for v in [SYN.get(w, "")] if " " in v]


def build_messages(question, history=None, context=None, tune_ctx=None):
    query = expand(question + " " + (context or {}).get("topic", ""))
    hits = helpdocs.search(query, k=4)
    excerpts = "\n\n".join(f"[Help: {h['title']}]\n{helpdocs.snippet(h['text'], question)}" for h in hits)
    ctx = ""
    if context:
        ctx = "\nAPP CONTEXT (what the user is looking at):\n" + json.dumps(context)[:2500]
    tune = ("\n\nYOUR TUNE'S SETTINGS (from the project's tune file; path = current value [options]):\n" + tune_ctx) if tune_ctx else ""
    sys = SYSTEM + tune + "\n\nHELP EXCERPTS:\n" + (excerpts or "(the PCLink help index is still being built; say so briefly)") + ctx
    msgs = [{"role": "system", "content": sys}]
    for h in (history or [])[-8:]:
        if h.get("role") in ("user", "assistant"):
            msgs.append({"role": h["role"], "content": str(h.get("content", ""))[:4000]})
    msgs.append({"role": "user", "content": question})
    return msgs, [{"title": h["title"], "file": h["file"]} for h in hits]


def stream(question, history=None, context=None, tune_ctx=None):
    """Yield NDJSON lines: {"sources": [...]}, then {"t": "text chunk"}..., then {"done": true}."""
    msgs, sources = build_messages(question, history, context, tune_ctx)
    yield json.dumps({"sources": sources}) + "\n"
    url = settings.load()["ollama_url"].rstrip("/")
    try:
        with requests.post(f"{url}/api/chat", json={"model": _pick_model(), "messages": msgs, "stream": True,
                                 "options": {"temperature": 0.2, "num_ctx": 8192}},
                           stream=True, timeout=(5, 300)) as r:
            if r.status_code != 200:
                yield json.dumps({"t": f"Ollama error {r.status_code}: {r.text[:200]}"}) + "\n"
            for line in r.iter_lines():
                if not line:
                    continue
                d = json.loads(line)
                if d.get("message", {}).get("content"):
                    yield json.dumps({"t": d["message"]["content"]}) + "\n"
                if d.get("done"):
                    break
    except requests.exceptions.ConnectionError:
        yield json.dumps({"t": "I can't reach Ollama. Start Ollama (or let the launcher start it), then ask again."}) + "\n"
    except Exception as e:
        yield json.dumps({"t": f"Error talking to Ollama: {e}"}) + "\n"
    yield json.dumps({"done": True}) + "\n"
