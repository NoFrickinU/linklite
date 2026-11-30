"""LinkLite: a companion app for Link ECUs / PCLink, made to run as a launcher tab.

It never writes to the ECU. It reads (help file, CSV log exports, CAN dash stream)
and guides you; changes are made in PCLink and stored with F4.
"""
import os, subprocess, threading, time
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_from_directory

from core import ai, dyno, features, helpdocs, logdoctor, projects, settings, tune_ops
from core.live import FAULTS, LIVE

PORT = int(os.environ.get("PORT", 5057))
STATIC = Path(__file__).resolve().parent / "static"
app = Flask(__name__, static_folder=None)


@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/static/<path:p>")
def static_files(p):
    return send_from_directory(STATIC, p)


@app.route("/api/settings", methods=["GET", "POST"])
def api_settings():
    if request.method == "POST":
        return jsonify(settings.save(request.json or {}))
    return jsonify(settings.load())


@app.get("/api/status")
def api_status():
    d = helpdocs.find_pclink_dir()
    return jsonify({"help": helpdocs.status(), "models": ai.models(), "pclink_dir": str(d) if d else None,
                    "pclink_exe": bool(d and (d / "PCLink.exe").exists())})


@app.post("/api/pclink/open")
def open_pclink():
    d = helpdocs.find_pclink_dir()
    if not d or not (d / "PCLink.exe").exists():
        return jsonify({"ok": False, "msg": "PCLink.exe not found. Set the folder in Settings."})
    subprocess.Popen([str(d / "PCLink.exe")], cwd=str(d))
    return jsonify({"ok": True})


# ---- help + AI ----
@app.post("/api/help/build")
def help_build():
    helpdocs.build_async()
    return jsonify(helpdocs.status())


@app.get("/api/help/search")
def help_search():
    q = request.args.get("q", "")
    return jsonify([{"title": h["title"], "file": h["file"], "snippet": helpdocs.snippet(h["text"], q, 300)}
                    for h in helpdocs.search(q, k=8)])


@app.get("/help/<path:p>")
def help_page(p):
    if not helpdocs.SRC_DIR.exists():
        abort(404)
    return send_from_directory(helpdocs.SRC_DIR, p)


@app.post("/api/ask")
def ask():
    b = request.json or {}
    try:
        q = b.get("question", "") + " " + str((b.get("context") or {}).get("topic", ""))
        tune_ctx = _tune().context_for(ai.expand(q), phrases=ai.phrases(q))
    except Exception:
        tune_ctx = None
    gen = ai.stream(b.get("question", ""), b.get("history"), b.get("context"), tune_ctx)
    return Response(gen, mimetype="application/x-ndjson")


# ---- live ----
@app.post("/api/live/start")
def live_start():
    b = request.json or {}
    LIVE.start(b.get("mode", "sim"), b.get("fault"))
    return jsonify(LIVE.snapshot())


@app.post("/api/live/stop")
def live_stop():
    LIVE.stop()
    return jsonify(LIVE.snapshot())


@app.get("/api/live")
def live_get():
    return jsonify(LIVE.snapshot())


# ---- logs ----
def _logs_dir():
    s = settings.load()
    if s.get("logs_dir") and Path(s["logs_dir"]).exists():
        return Path(s["logs_dir"])
    d = helpdocs.find_pclink_dir()
    return d / "Logs" if d and (d / "Logs").exists() else None


@app.get("/api/log/files")
def log_files():
    d = _logs_dir()
    if not d:
        return jsonify({"dir": None, "files": []})
    files = sorted(d.glob("*.csv"), key=lambda p: -p.stat().st_mtime)[:30]
    return jsonify({"dir": str(d), "files": [f.name for f in files]})


@app.get("/api/log/file")
def log_file():
    d = _logs_dir()
    name = Path(request.args.get("name", "")).name
    if not d or not (d / name).exists():
        abort(404)
    return Response((d / name).read_text(errors="ignore"), mimetype="text/plain")


@app.get("/api/log/sample")
def log_sample():
    return Response(logdoctor.sample_csv(), mimetype="text/plain")


@app.post("/api/log/analyze")
def log_analyze():
    b = request.json or {}
    r = logdoctor.analyze(b.get("text", ""), b.get("cols"), b.get("rpm_axis"), b.get("map_axis"))
    p = _active()
    if p and not r.get("error") and b.get("record", True):
        projects.sync(projects.record_log(p, r, b.get("name") or "log"), _progress())
        r["project"] = p["name"]
    return jsonify(r)


# ---- projects (PCLink transfer) ----
EVENTS = []


def _progress():
    return settings.read_json("progress.json", {})


def _active():
    n = settings.load().get("active_project")
    try:
        return projects.load(n) if n else None
    except Exception:
        return None


def _proj(name=None):
    if not name:
        name = request.args.get("name") if request.method == "GET" else (request.json or {}).get("name")
    return projects.load(name) if name else _active()


@app.get("/api/projects")
def projects_list():
    return jsonify({"projects": projects.list_all(), "active": settings.load().get("active_project"), "root": str(projects.root()),
                    "ecu": __import__("core.pclink_io", fromlist=["kind"]).kind()})


@app.post("/api/projects")
def projects_create():
    b = request.json or {}
    try:
        p = projects.create(b["name"], b.get("ecu", "G4X"), b.get("engine", {}))
        if b.get("template"):
            _start_tune(p, b["template"])
    except Exception as e:
        return jsonify({"error": str(e)})
    return jsonify({"name": p["name"]})


# ---- real tune files (.pclx / .pcl5) ----
_TUNES = {}


def _start_tune(p, template):
    d = tune_ops.setup()
    src = Path(template) if os.path.isabs(template) else tune_ops.template_path(template)
    tune_ops.start_from_template(projects.path(p["name"]), src, p["name"])
    _TUNES.pop(p["name"], None)


def _tune(p=None):
    p = p or _active()
    if not p:
        raise ValueError("Pick or create a project first")
    pt = _TUNES.get(p["name"])
    folder = projects.path(p["name"])
    if pt is None or (pt.working.exists() and pt.working.stat().st_mtime != getattr(pt, "_mt", None)) or not pt.original.exists():
        pt = tune_ops.ProjectTune(folder)
        pt._mt = pt.working.stat().st_mtime if pt.working.exists() else None
        _TUNES[p["name"]] = pt
    return pt


def _save_tune(pt):
    pt.save()
    pt._mt = pt.working.stat().st_mtime


def _guard(pt, i):
    cat = tune_ops.category(pt.t.label(str(i)))
    if cat in ("ignition", "boost"):
        p = _active()
        s = projects.safety(p, _progress())
        if not s["unlocked"].get(cat):
            missing = [st["title"] for st in s["steps"] if st["id"] in projects.GATES[cat] and not st["done"]]
            raise PermissionError(f"🔒 {cat.title()} settings are locked until: " + "; ".join(missing))


def _tj(fn):
    try:
        return jsonify(fn())
    except PermissionError as e:
        return jsonify({"error": str(e), "locked": True})
    except Exception as e:
        return jsonify({"error": str(e)})


@app.get("/api/tune/templates")
def tune_templates():
    return _tj(lambda: tune_ops.sample_maps())


@app.post("/api/tune/start")
def tune_start():
    return _tj(lambda: (_start_tune(_active(), (request.json or {})["template"]), _tune().info())[1])


@app.get("/api/tune/info")
def tune_info():
    return _tj(lambda: {**_tune().info(), "tree": _tune().tree()})


@app.get("/api/tune/items")
def tune_items():
    return _tj(lambda: _tune().items(request.args.get("q", ""), request.args.get("prefix", "")))


@app.get("/api/tune/get")
def tune_get():
    return _tj(lambda: _tune().get(request.args["id"]))


@app.get("/api/tune/dis")
def tune_dis():
    return _tj(lambda: _tune().digital_inputs())


@app.get("/api/tune/runtimes")
def tune_runtimes():
    return _tj(lambda: _tune().runtimes(request.args.get("q", "")))


@app.post("/api/tune/set")
def tune_set():
    def go():
        b, pt = request.json or {}, _tune()
        _guard(pt, b["id"])
        ch = pt.set(str(b["id"]), b["value"])
        _save_tune(pt)
        return ch
    return _tj(go)


@app.post("/api/tune/table")
def tune_table():
    def go():
        b, pt = request.json or {}, _tune()
        _guard(pt, b["id"])
        pt.set_table(str(b["id"]), b["rows"])
        _save_tune(pt)
        return {"ok": True}
    return _tj(go)


@app.get("/api/tune/diff")
def tune_diff():
    return _tj(lambda: _tune().diff())


@app.post("/api/tune/revert")
def tune_revert():
    def go():
        pt = _tune()
        pt.revert(str((request.json or {})["id"]))
        _save_tune(pt)
        return {"ok": True}
    return _tj(go)


@app.post("/api/tune/export")
def tune_export():
    def go():
        p, pt = _active(), _tune()
        name = projects.slug((request.json or {}).get("name") or p["name"])
        d = helpdocs.find_pclink_dir()
        return {"path": str(pt.export_copy(projects.path(p["name"]) / "exports", name))}
    return _tj(go)


@app.post("/api/tune/open")
def tune_open():
    def go():
        pt = _tune()
        f = pt.working if pt.working.exists() else pt.original
        if hasattr(os, "startfile"):
            os.startfile(str(f))
        return {"ok": True, "msg": f"Opening {f.name} in PCLink"}
    return _tj(go)


@app.get("/api/tune/outputs/free")
def tune_free_outputs():
    return _tj(lambda: _tune().free_outputs())


@app.post("/api/tune/outputs/write")
def tune_write_outputs():
    def go():
        b, pt = request.json or {}, _tune()
        r = pt.write_outputs(b["blocks"], b["final_output"], b.get("label", "LinkLite"), b.get("mapping") or {})
        if "changes" in r:
            _save_tune(pt)
        return r
    return _tj(go)


@app.get("/api/features/recipes")
def feature_recipes():
    return jsonify(features.public())


@app.get("/api/tune/feature/params")
def feature_params():
    return _tj(lambda: features.params(_tune(), request.args["recipe"]))


@app.get("/api/tune/function_inputs")
def feature_function_inputs():
    return _tj(lambda: features.function_inputs(_tune()))


@app.post("/api/tune/feature/write")
def feature_write():
    def go():
        b, pt = request.json or {}, _tune()
        p = _active()
        s = projects.safety(p, _progress())
        for it in b.get("items", []):
            if it["kind"] == "gp":
                continue
            g = features.recipe(it["recipe"]).get("gate")
            if g == "sensors" and not s["done"].get("sensors"):
                raise PermissionError("🔒 Prove your sensors read correctly first (Safety step 1: load a log in Log Doctor).")
            if g in ("ignition", "boost") and not s["unlocked"].get(g):
                missing = [st["title"] for st in s["steps"] if st["id"] in projects.GATES[g] and not st["done"]]
                raise PermissionError(f"🔒 {features.recipe(it['recipe'])['title']} is locked until: " + "; ".join(missing))
        others = []
        for f in p.get("features", []):
            if f.get("name") == b.get("label"):
                continue
            keys = set()
            for n in (f.get("circuit") or {}).get("nodes", []):
                if n.get("type") == "OUT" and n.get("pin"):
                    keys.add("pin:" + n["pin"])
                elif n.get("type") == "FEAT":
                    try:
                        keys |= {pp["setting"] for pp in features.recipe(n["recipe"])["ports"]}
                    except KeyError:
                        pass
            others.append((f.get("name"), keys))
        errors, warns = features.check(pt, b.get("items", []), b.get("prev") or {}, others)
        if errors:
            return {"error": errors[0], "conflicts": errors}
        if warns and not b.get("force"):
            return {"warn": warns}
        r = features.write_all(pt, b.get("items", []), b.get("label", "LinkLite")[:20], b.get("mapping") or {}, b.get("prev") or {})
        if "changes" in r:
            _save_tune(pt)
        return r
    return _tj(go)


@app.post("/api/project/feature")
def project_feature():
    b = request.json or {}
    p = _proj(b.get("name"))
    f = b["feature"]
    p["features"] = [x for x in p.get("features", []) if x["name"] != f["name"]]
    if not b.get("delete"):
        p["features"].append(f)
    projects.save(p)
    return jsonify({"ok": True})


@app.post("/api/tune/fuel_from_doctor")
def tune_fuel_from_doctor():
    def go():
        pt = _tune()
        n = pt.apply_fuel((request.json or {})["doc"])
        _save_tune(pt)
        return {"cells": n}
    return _tj(go)


@app.get("/api/project")
def project_get():
    p = _proj()
    if not p:
        return jsonify({"none": True})
    prog = _progress()
    for t in p["tables"].values():
        t["locked"] = projects.gate_reason(p, t, prog) if t.get("status") == "ready" else None
    return jsonify({"project": p, "safety": projects.safety(p, prog), "events": [EVENTS.pop(0) for _ in range(len(EVENTS))]})


@app.post("/api/project/activate")
def project_activate():
    settings.save({"active_project": (request.json or {}).get("name", "")})
    return jsonify({"ok": True})


@app.post("/api/project/table")
def project_table():
    b = request.json or {}
    p = _proj(b.get("name"))
    t = p["tables"][b["key"]]
    for k in ("v", "xs", "ys"):
        if b.get(k) is not None:
            t[k] = b[k]
    t.update(status="ready", source="Edited in LinkLite", edited=time.time())
    projects.save(p)
    return jsonify(projects.sync(p, _progress()))


@app.post("/api/project/manual")
def project_manual():
    b = request.json or {}
    p = _proj(b.get("name"))
    p.setdefault("manual", {})[b["step"]] = bool(b.get("value"))
    projects.save(p)
    return jsonify(projects.sync(p, _progress()))


@app.post("/api/project/output")
def project_output():
    b = request.json or {}
    p = _proj(b.get("name"))
    o = b["output"]
    p["outputs"] = [x for x in p.get("outputs", []) if x["name"] != o["name"]]
    if not b.get("delete"):
        p["outputs"].append(o)
    projects.save(p)
    return jsonify(projects.sync(p, _progress()))


@app.post("/api/project/sync")
def project_sync():
    return jsonify(projects.sync(_proj((request.json or {}).get("name")), _progress()))


@app.post("/api/project/inbox")
def project_inbox():
    p = _proj((request.json or {}).get("name"))
    r = projects.scan_inbox(p)
    if r["tables"]:
        projects.sync(projects.load(p["name"]), _progress())
    return jsonify(r)


@app.post("/api/project/open")
def project_open():
    b = request.json or {}
    p = _proj(b.get("name"))
    what = b.get("what", "folder")
    if what == "basemap":
        return jsonify(projects.open_basemap(p))
    return jsonify(projects.open_folder(p, {"folder": "", "inbox": "inbox", "pclink": "pclink", "basemap": "basemap"}.get(what, "")))


@app.get("/api/project/logs")
def project_logs():
    p = _active()
    if not p:
        return jsonify([])
    d = projects.path(p["name"]) / "logs"
    return jsonify([f.name for f in sorted(d.glob("*.csv"), key=lambda f: -f.stat().st_mtime)] if d.exists() else [])


@app.get("/api/project/logfile")
def project_logfile():
    p = _active()
    f = projects.path(p["name"]) / "logs" / Path(request.args.get("name", "")).name
    return Response(f.read_text(errors="ignore"), mimetype="text/plain") if f.exists() else abort(404)


def _inbox_watcher():
    while True:
        time.sleep(4)
        try:
            p = _active()
            if p:
                r = projects.scan_inbox(p)
                if r["tables"] or r["logs"]:
                    if r["tables"]:
                        projects.sync(projects.load(p["name"]), _progress())
                    EVENTS.append(r)
        except Exception:
            pass


# ---- dyno + fault finder ----
@app.get("/api/dyno/info")
def dyno_info():
    return jsonify({"bands": dyno.BANDS, "stages": dyno.STAGES, "default": dyno.default_tune(), "targets": dyno.LAMBDA_TARGET})


@app.post("/api/dyno/pull")
def dyno_pull():
    b = request.json or {}
    return jsonify(dyno.pull(b["tune"], int(b.get("stage", 1))))


@app.get("/api/faults")
def faults_list():
    return jsonify([{"id": k, "title": f["title"], "story": f["story"], "options": f["options"]} for k, f in FAULTS.items()])


@app.post("/api/faults/start")
def faults_start():
    LIVE.start("sim", fault=(request.json or {}).get("id"))
    return jsonify({"ok": True})


@app.post("/api/faults/answer")
def faults_answer():
    b = request.json or {}
    f = FAULTS[b["id"]]
    return jsonify({"correct": int(b.get("choice", -1)) == f["answer"], "answer": f["answer"], "explain": f["explain"], "confirm": f["confirm"]})


# ---- progress + saved circuits ----
@app.route("/api/progress", methods=["GET", "POST"])
def progress():
    if request.method == "POST":
        settings.write_json("progress.json", request.json or {})
    return jsonify(settings.read_json("progress.json", {}))


@app.route("/api/circuits", methods=["GET", "POST"])
def circuits():
    if request.method == "POST":
        settings.write_json("circuits.json", request.json or {})
    return jsonify(settings.read_json("circuits.json", {}))


if __name__ == "__main__":
    threading.Thread(target=_inbox_watcher, daemon=True).start()
    if not helpdocs.INDEX.exists() and helpdocs.find_chm():
        helpdocs.build_async()   # the Coach needs the PCLink manual; build it once in the background
    app.run(host="127.0.0.1", port=PORT, threaded=True)
