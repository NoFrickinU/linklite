"""LinkLite projects: one folder per car/tune, kept in sync with PCLink's own import folders.

<projects dir>/<name>/
  project.json        everything LinkLite knows (tables, outputs, safety evidence)
  basemap/            save your PCLink basemap (.pclx / .pcl5) here; "Open in PCLink" opens it
  inbox/              drop tables exported from PCLink (.lte) and logs (.csv) here: LinkLite imports them
  pclink/             what LinkLite produces: tables (.lte), layout, setup sheet
Tables are also copied to <PCLink>\\Calibrations\\LinkLite - <name>\\ (where PCLink's table Import opens)
and the layout to <PCLink>\\Layouts\\.
"""
import html, json, os, re, shutil, time
from pathlib import Path

from . import helpdocs, logdoctor, pclink_io, settings

RPM = [500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000, 7500, 8000]
MAP_T = [20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 220, 250]
MAP_N = [20, 30, 40, 50, 60, 70, 80, 90, 100]

TEMPLATES = {
    "fuel_main": {"title": "Fuel Main (VE %)", "cat": "fuel", "x": "Engine Speed", "y": "MAP"},
    "lambda_target": {"title": "Lambda Target", "cat": "lambda", "x": "Engine Speed", "y": "MAP"},
    "ign_main": {"title": "Ignition Main", "cat": "ignition", "x": "Engine Speed", "y": "MAP"},
    "boost_target": {"title": "Boost Target (kPa)", "cat": "boost", "x": "Engine Speed", "y": "TP (Main)"},
}

SAFETY = [
    {"id": "sensors", "title": "Sensors make sense", "how": "log",
     "why": "Every other step trusts these readings. Wrong ECT or IAT changes fuel and timing everywhere.",
     "need": "Load a log (any) with RPM, ECT, IAT and lambda that all read believable values."},
    {"id": "wideband", "title": "Wideband verified", "how": "log+manual",
     "why": "Lambda is your only eye on fuel. A badly calibrated wideband lies, and you tune the engine lean without knowing.",
     "need": "Free-air calibrate the sensor (tick below), then log idle when warm: idle lambda should read about 0.95-1.10."},
    {"id": "timing", "title": "Base timing checked with a timing light", "how": "manual",
     "why": "If the ECU thinks it's at 10° but the crank is really at 20°, every ignition number is wrong and knock comes early.",
     "need": "Lock timing in PCLink (Ignition › Timing Lock), check with a timing light and adjust Trigger Offset until they match."},
    {"id": "fuelpress", "title": "Fuel pressure steady", "how": "log",
     "why": "If pressure drops at high load, the injectors deliver less fuel exactly when you need it most.",
     "need": "Log Fuel Pressure through a full pull. It must not drop more than 10% below idle pressure (or log one to prove it)."},
    {"id": "parttrottle", "title": "Clean idle and part throttle", "how": "log",
     "why": "Get the base fuel right without boost first: mistakes off boost are cheap, mistakes in boost are expensive.",
     "need": "A Log Doctor score of 75+ on a log that stays out of boost (MAP ≤ 100 kPa)."},
    {"id": "knock", "title": "Knock monitoring working", "how": "log+manual",
     "why": "You can't hear knock over a turbo. The knock sensor is your early warning.",
     "need": "Knock Control set up in PCLink (tick below), and a log where knock level moves with RPM (not flat zero)."},
    {"id": "boostnet", "title": "Boost safety net built", "how": "auto",
     "why": "If something fails on a pull, the ECU should cut boost before you can react.",
     "need": "Beat the Logic Lab level “Boost Safety Net” and save at least one output circuit to this project."},
    {"id": "boostlog", "title": "Clean low-boost log", "how": "log",
     "why": "Prove the engine is happy at low boost before asking for more.",
     "need": "A Log Doctor score of 80+ on a log with boost (MAP > 120 kPa), no lean-in-boost and no knock."},
]
GATES = {"fuel": [], "lambda": [], "ignition": ["sensors", "wideband", "timing", "knock"],
         "boost": ["sensors", "wideband", "timing", "fuelpress", "parttrottle", "knock", "boostnet"]}
HIGH_BOOST_KPA = 160   # boost targets above this also need "boostlog"


def root():
    d = settings.load().get("projects_dir") or str(Path.home() / "Documents" / "LinkLite Projects")
    p = Path(d)
    p.mkdir(parents=True, exist_ok=True)
    return p


def slug(name):
    return re.sub(r"[^A-Za-z0-9 _-]", "", name).strip()[:60] or "Project"


def path(name):
    return root() / slug(name)


def list_all():
    out = []
    for d in sorted(root().iterdir()):
        f = d / "project.json"
        if f.exists():
            try:
                p = json.loads(f.read_text())
                out.append({"name": p["name"], "ecu": p.get("ecu"), "updated": p.get("updated")})
            except Exception:
                pass
    return out


def load(name):
    return json.loads((path(name) / "project.json").read_text())


def save(p):
    p["updated"] = time.time()
    d = path(p["name"])
    for sub in ("basemap", "inbox", "pclink", "logs"):
        (d / sub).mkdir(parents=True, exist_ok=True)
    (d / "project.json").write_text(json.dumps(p, indent=1))
    return p


def _lambda_target(turbo):
    return [[1.0 if m <= 70 else 0.95 if m <= 90 else 0.9 if m <= 100 else (0.85 if m <= 140 else 0.80 if m <= 200 else 0.78)
             for _ in RPM] for m in (MAP_T if turbo else MAP_N)]


def _ve_starter(turbo):
    rows = []
    for m in (MAP_T if turbo else MAP_N):
        rows.append([round(min(105, 38 + 45 * min(1, m / 100) + 14 * __import__("math").exp(-((r - 5500) / 2600) ** 2)), 1) for r in RPM])
    return rows


def create(name, ecu, engine):
    if (path(name) / "project.json").exists():
        raise ValueError("A project with that name already exists")
    turbo = bool(engine.get("turbo"))
    ys = MAP_T if turbo else MAP_N
    tables = {}
    for key, t in TEMPLATES.items():
        if key == "boost_target" and not turbo:
            continue
        tb = {**t, "key": key, "xs": RPM, "ys": ys if t["y"] == "MAP" else [0, 25, 50, 75, 100], "v": None,
              "status": "needs-import", "source": "", "x_id": pclink_io.pid(t["x"]), "y_id": pclink_io.pid(t["y"])}
        if key == "lambda_target":
            tb.update(v=_lambda_target(turbo), status="ready", source="LinkLite starter (rich and safe)")
        if key == "fuel_main":
            tb.update(v=_ve_starter(turbo), status="ready", source="LinkLite starter estimate: tune with a wideband")
        tables[key] = tb
    p = {"name": slug(name), "ecu": ecu, "engine": engine, "tables": tables, "outputs": [], "evidence": {},
         "manual": {}, "logs": [], "created": time.time(), "synced": None}
    save(p)
    settings.save({"active_project": p["name"]})
    sync(p)
    return p


# ---------- safety ----------
def safety(p, progress=None):
    ev, man = p.get("evidence", {}), p.get("manual", {})
    levels = (progress or {}).get("levels", {})
    done = {}
    s = ev.get("sensors")
    done["sensors"] = bool(s)
    done["wideband"] = bool(man.get("wideband") and ev.get("wideband"))
    done["timing"] = bool(man.get("timing"))
    done["fuelpress"] = bool(ev.get("fuelpress"))
    done["parttrottle"] = bool(ev.get("parttrottle"))
    done["knock"] = bool(man.get("knock") and ev.get("knock"))
    done["boostnet"] = bool(levels.get("boostsafe") and p.get("outputs"))
    done["boostlog"] = bool(ev.get("boostlog"))
    steps = []
    for st in SAFETY:
        steps.append({**st, "done": done[st["id"]], "manual_ok": bool(man.get(st["id"])), "evidence": ev.get(st["id"] + "_note", "")})
    unlocked = {cat: all(done[r] for r in reqs) for cat, reqs in GATES.items()}
    return {"steps": steps, "unlocked": unlocked, "done": done}


def gate_reason(p, table, progress=None):
    s = safety(p, progress)
    missing = [st["title"] for st in s["steps"] if st["id"] in GATES.get(table["cat"], []) and not st["done"]]
    if table["cat"] == "boost" and table.get("v") and max(max(r) for r in table["v"]) > HIGH_BOOST_KPA and not s["done"]["boostlog"]:
        missing.append(f"Clean low-boost log (needed for targets over {HIGH_BOOST_KPA} kPa)")
    return ("Locked until: " + "; ".join(missing)) if missing else None


def record_log(p, result, name=""):
    """Turn a Log Doctor result into safety evidence for this project."""
    e = result.get("evidence") or {}
    if not e:
        return p
    ev = p.setdefault("evidence", {})
    c = set(e["cols"])
    ok_ranges = (e.get("ect_range") and -30 < e["ect_range"][0] and e["ect_range"][1] < 130 and
                 e.get("iat_range") and -30 < e["iat_range"][0] and e["iat_range"][1] < 90)
    if {"rpm", "ect", "iat", "lambda"} <= c and ok_ranges:
        ev["sensors"], ev["sensors_note"] = True, f"from {name}"
    il = e.get("idle_lambda")
    if il and e.get("idle_samples", 0) > 20 and 0.95 <= il <= 1.10:
        ev["wideband"], ev["wideband_note"] = True, f"idle λ {il} in {name}"
    if e.get("fp_idle") and e.get("fp_load_min") is not None and e["max_map"] > 90:
        ok = e["fp_load_min"] >= 0.9 * e["fp_idle"]
        ev["fuelpress"], ev["fuelpress_note"] = ok, f"idle {e['fp_idle']} kPa, lowest under load {e['fp_load_min']} kPa ({name})"
    if e["max_map"] <= 100 and e["score"] >= 75:
        ev["parttrottle"], ev["parttrottle_note"] = True, f"score {e['score']} ({name})"
    if "knock" in c and e.get("knock_active"):
        ev["knock"], ev["knock_note"] = True, f"knock level is alive in {name}"
    if e["max_map"] > 120 and e["score"] >= 80 and e["lean"] == 0 and e["knocks"] == 0:
        ev["boostlog"], ev["boostlog_note"] = True, f"score {e['score']}, peak {e['max_map']} kPa ({name})"
    p.setdefault("logs", []).insert(0, {"name": name, "grade": result.get("grade"), "score": e["score"], "max_map": e["max_map"], "at": time.time()})
    p["logs"] = p["logs"][:30]
    return save(p)


# ---------- PCLink sync ----------
def _pclink_dirs(p):
    d = helpdocs.find_pclink_dir()
    out = [path(p["name"]) / "pclink"]
    if d and (d / "Calibrations").exists():
        out.append(d / "Calibrations" / f"LinkLite - {p['name']}")
    return out


def sync(p, progress=None):
    report = {"written": [], "blocked": [], "skipped": [], "errors": []}
    targets = _pclink_dirs(p)
    for key, t in p["tables"].items():
        if t["status"] != "ready" or not t.get("v"):
            report["skipped"].append(f"{t['title']}: export it from PCLink into the project inbox first")
            continue
        why = gate_reason(p, t, progress)
        if why:
            report["blocked"].append(f"{t['title']}: {why}")
            for d in targets:
                f = d / f"{t['title']}.lte"
                if f.exists():
                    try: f.unlink()
                    except OSError: pass
            continue
        for d in targets:
            try:
                f = pclink_io.write_lte(d / f"{t['title']}.lte", t["x_id"], t["y_id"], t["xs"], t.get("ys") or [], t["v"])
                report["written"].append(str(f))
            except OSError as e:
                report["errors"].append(f"{d}: {e}")
    # layout page with the channels this project cares about
    ids = pclink_io.params()
    names = [["Engine Speed", "MAP", "TP (Main)"], ["Lambda 1", "Lambda Target", "ECT"], ["IAT", "Fuel Pressure", "Batt Voltage"]]
    groups = [[ids[n] for n in g if n in ids] for g in names]
    out_dirs = [path(p["name"]) / "pclink"]
    d = helpdocs.find_pclink_dir()
    if d and (d / "Layouts").exists():
        out_dirs.append(d / "Layouts")
    for od in out_dirs:
        try:
            f = pclink_io.write_layout(od / f"LinkLite - {p['name']}", f"LinkLite: {p['name']}", [g for g in groups if g], pclink_io.base_layout())
            report["written"].append(str(f))
        except OSError as e:
            report["errors"].append(f"{od}: {e}")
    f = path(p["name"]) / "pclink" / "Setup sheet.html"
    f.write_text(setup_sheet(p, report))
    report["written"].append(str(f))
    p["synced"] = time.time()
    save(p)
    return report


def setup_sheet(p, report):
    e = html.escape
    rows = "".join(f"<li>{e(x)}</li>" for x in report["blocked"] + report["skipped"]) or "<li>None</li>"
    outs = ""
    for o in p.get("outputs", []):
        outs += f"<h3>{e(o['name'])}</h3>"
        for b in o.get("blocks", []):
            conds = "".join(f"<tr><td>SW Parameter {i + 1}</td><td>{e(str(c['p']))}</td></tr><tr><td>SW Cond {i + 1}</td><td>{e(c['op'])}</td></tr>"
                            f"<tr><td>SW Value {i + 1}</td><td>{e(str(c['v']))} {e(c.get('u') or '')}</td></tr>" for i, c in enumerate(b["conds"]))
            outs += f"<table><tr><th colspan=2>{e(b['name'])}</th></tr><tr><td>Switch Logic</td><td>{e(b['logic'])}</td></tr>{conds}<tr><td>On Delay</td><td>{b.get('onDelay', 0)} s</td></tr></table>"
    return f"""<!doctype html><meta charset=utf-8><title>{e(p['name'])} setup sheet</title>
<style>body{{font:14px system-ui;max-width:800px;margin:30px auto}}table{{border-collapse:collapse;margin:8px 0}}td,th{{border:1px solid #ccc;padding:4px 8px;text-align:left}}</style>
<h1>{e(p['name'])}: PCLink setup sheet</h1><p>Made by LinkLite {time.strftime('%Y-%m-%d %H:%M')}. Open your basemap in PCLink, then:</p>
<h2>1. Import tables</h2><p>In PCLink select the table, use its <b>Import</b> option and pick the matching file in
<b>Calibrations\\LinkLite - {e(p['name'])}</b>. Check the axes match, then Store (F4).</p>
<h2>2. Layout</h2><p>Open layout <b>LinkLite - {e(p['name'])}</b> from PCLink's Layouts folder for a page with this project's gauges.</p>
<h2>3. Outputs (General Purpose Output settings)</h2>{outs or '<p>No outputs saved yet. Build them in Logic Lab and press “Save to project”.</p>'}
<h2>Not exported yet</h2><ul>{rows}</ul>"""


def scan_inbox(p):
    """Import .lte tables and .csv logs the user dropped into <project>/inbox."""
    d = path(p["name"]) / "inbox"
    done = d / "imported"
    done.mkdir(parents=True, exist_ok=True)
    found = []
    for f in sorted(d.glob("*.lte")):
        try:
            t = pclink_io.read_lte(f)
        except Exception as e:
            found.append({"file": f.name, "error": str(e)})
            continue
        low = f.stem.lower()
        key = ("ign_main" if "ign" in low else "lambda_target" if "lambda" in low or "afr" in low else
               "boost_target" if "boost" in low else "fuel_main" if "fuel" in low or "ve" in low.split() else None)
        if not key:
            key = slug(f.stem).lower().replace(" ", "_")
            p["tables"][key] = {"title": f.stem, "cat": "fuel", "key": key}
        tb = p["tables"].setdefault(key, {**TEMPLATES.get(key, {"title": f.stem, "cat": "fuel"}), "key": key})
        tb.update(t, status="ready", source=f"Imported from PCLink: {f.name}", title=tb.get("title", f.stem))
        found.append({"file": f.name, "table": tb["title"]})
        shutil.move(str(f), str(done / f"{int(time.time())}_{f.name}"))
    logs = []
    for f in sorted(d.glob("*.csv")):
        target = path(p["name"]) / "logs" / f.name
        shutil.move(str(f), str(target))
        logs.append(f.name)
    if found:
        save(p)
    return {"tables": found, "logs": logs}


def open_basemap(p):
    d = path(p["name"]) / "basemap"
    maps = sorted(list(d.glob("*.pclx")) + list(d.glob("*.pcl5")), key=lambda f: -f.stat().st_mtime)
    if maps and hasattr(os, "startfile"):
        os.startfile(str(maps[0]))
        return {"ok": True, "msg": f"Opening {maps[0].name} in PCLink"}
    if hasattr(os, "startfile"):
        os.startfile(str(d))
    return {"ok": False, "msg": "No basemap in the project yet. In PCLink use File › Save As into the project's basemap folder (opened for you)."}


def open_folder(p, sub=""):
    d = path(p["name"]) / sub
    if hasattr(os, "startfile"):
        os.startfile(str(d))
    return {"ok": True, "path": str(d)}
