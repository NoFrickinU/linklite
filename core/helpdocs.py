"""PCLink help file -> searchable knowledge for the AI coach.

Finds PCLink's Help_File_ENG.chm, decompiles it (Windows hh.exe, or 7-Zip),
and builds a small keyword index so answers come from Link's own manual.
"""
import glob, html, json, math, os, re, shutil, subprocess, threading, time
from collections import Counter
from pathlib import Path

from . import settings

HELP_DIR = settings.DATA / "help"
SRC_DIR = HELP_DIR / "html"
INDEX = HELP_DIR / "index.json"

CANDIDATES = [
    r"C:\Link G5\PCLink G5", r"C:\Link G4X\PCLink G4X",
    r"C:\Program Files (x86)\Link\PCLink G4X", r"C:\Program Files\Link\PCLink G4X",
    r"C:\Program Files (x86)\Link\PCLink G5", r"C:\Program Files\Link\PCLink G5",
]
STOP = set("the a an and or of to in on for is are be it this that with as by at from can will if not you your when which into than then also used use using".split())

_state = {"status": "idle", "msg": "", "docs": None}
_lock = threading.Lock()


def find_pclink_dir():
    d = settings.load().get("pclink_dir")
    if d and Path(d).exists():
        return Path(d)
    for c in CANDIDATES:
        if Path(c, "PCLink.exe").exists() or glob.glob(os.path.join(c, "*.chm")):
            return Path(c)
    for pat in [r"C:\Link*\*\PCLink.exe", r"C:\Program Files*\Link*\*\PCLink.exe"]:
        hits = glob.glob(pat)
        if hits:
            return Path(hits[0]).parent
    return None


def find_chm():
    d = find_pclink_dir()
    if not d:
        return None
    hits = sorted(d.glob("Help*ENG*.chm")) or sorted(d.glob("*.chm"))
    return hits[0] if hits else None


def _decompile(chm):
    if SRC_DIR.exists():
        shutil.rmtree(SRC_DIR, ignore_errors=True)
    SRC_DIR.mkdir(parents=True, exist_ok=True)
    hh = Path(os.environ.get("WINDIR", r"C:\Windows")) / "hh.exe"
    if hh.exists():
        subprocess.run([str(hh), "-decompile", str(SRC_DIR), str(chm)], timeout=600)
        # hh.exe can return before it has finished writing; wait for the count to settle
        last = -1
        for _ in range(60):
            n = len(list(SRC_DIR.rglob("*.htm*")))
            if n and n == last:
                break
            last = n
            time.sleep(1)
    if not list(SRC_DIR.rglob("*.htm*")):
        z = shutil.which("7z") or next((p for p in [r"C:\Program Files\7-Zip\7z.exe"] if Path(p).exists()), None)
        if z:
            subprocess.run([z, "x", "-y", f"-o{SRC_DIR}", str(chm)], timeout=600, capture_output=True)
    return len(list(SRC_DIR.rglob("*.htm*")))


def _clean(raw):
    raw = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()


def _tokens(text):
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP and len(w) > 1]


def _build():
    docs = []
    for p in SRC_DIR.rglob("*.htm*"):
        raw = p.read_text(errors="ignore")
        m = re.search(r"<title>(.*?)</title>", raw, re.S | re.I)
        title = _clean(m.group(1)) if m else p.stem
        text = _clean(raw)
        if len(text) < 80:
            continue
        docs.append({"file": p.relative_to(SRC_DIR).as_posix(), "title": title, "text": text[:20000]})
    INDEX.write_text(json.dumps(docs))
    return docs


def build_async():
    def run():
        try:
            _state.update(status="working", msg="Looking for PCLink help file…")
            chm = find_chm()
            if not chm:
                _state.update(status="error", msg="Couldn't find PCLink. Set the PCLink folder in Settings.")
                return
            _state["msg"] = f"Unpacking {chm.name}…"
            if not _decompile(chm):
                _state.update(status="error", msg="Couldn't unpack the help file (needs Windows hh.exe or 7-Zip).")
                return
            _state["msg"] = "Indexing topics…"
            docs = _build()
            with _lock:
                _state["docs"] = None
            _state.update(status="ready", msg=f"{len(docs)} help topics indexed from {chm.name}")
        except Exception as e:
            _state.update(status="error", msg=str(e))
    if _state["status"] != "working":
        threading.Thread(target=run, daemon=True).start()


def status():
    if _state["status"] == "idle" and INDEX.exists():
        _state.update(status="ready", msg="Help index ready")
    return {"status": _state["status"], "msg": _state["msg"]}


def _docs():
    with _lock:
        if _state["docs"] is None and INDEX.exists():
            docs = json.loads(INDEX.read_text())
            df = Counter()
            for d in docs:
                d["tf"] = Counter(_tokens(d["text"]))
                d["tt"] = set(_tokens(d["title"]))
                d["len"] = sum(d["tf"].values()) or 1
                df.update(d["tf"].keys())
            n = len(docs)
            _state["idf"] = {w: math.log(1 + n / c) for w, c in df.items()}
            _state["docs"] = docs
        return _state["docs"] or []


def search(query, k=5):
    docs = _docs()
    if not docs:
        return []
    idf = _state["idf"]
    q = _tokens(query)
    scored = []
    for d in docs:
        s = 0.0
        for w in q:
            tf = d["tf"].get(w, 0)
            if tf:
                s += idf.get(w, 0) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * d["len"] / 900))
            if w in d["tt"]:
                s += 3 * idf.get(w, 0)
        if s:
            scored.append((s, d))
    scored.sort(key=lambda x: -x[0])
    return [{"title": d["title"], "file": d["file"], "text": d["text"]} for _, d in scored[:k]]


def snippet(text, query, n=1400):
    """Return the part of a topic most relevant to the query."""
    q = _tokens(query)
    best, best_i = -1, 0
    for i in range(0, max(1, len(text) - n), 200):
        chunk = text[i:i + n].lower()
        s = sum(chunk.count(w) for w in q)
        if s > best:
            best, best_i = s, i
    return text[best_i:best_i + n]
