"""Log Doctor: grade a PCLink CSV export (Logging > Export > CSV) and suggest fuel corrections."""
import csv, io, re, statistics

from .live import simulate

GUESS = {
    "time": [r"^time", r"seconds"],
    "rpm": [r"engine speed", r"\brpm\b"],
    "map": [r"^map\b", r"manifold"],
    "lambda": [r"lambda 1\b", r"^lambda\b", r"wideband", r"lambda1", r"lambda avg"],
    "target": [r"target", r"lambda target", r"afr target"],
    "knock": [r"knock level", r"knock"],
    "ect": [r"\bect\b", r"coolant", r"engine temp"],
    "iat": [r"\biat\b", r"intake air"],
    "tps": [r"\btps\b", r"throttle"],
    "ign": [r"ignition angle", r"ign.*timing", r"ignition timing"],
    "fp": [r"fuel pres"],
}
RPM_AXIS = list(range(500, 8501, 500))
MAP_AXIS = [20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 220, 240, 260]


def _num(x):
    try:
        return float(str(x).strip().replace(",", "."))
    except ValueError:
        return None


def parse(text):
    try:
        dialect = csv.Sniffer().sniff(text[:4000], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    rows = [r for r in csv.reader(io.StringIO(text), dialect) if any(c.strip() for c in r)]
    hdr_i = next((i for i, r in enumerate(rows[:50]) if sum(_num(c) is None for c in r) >= max(3, len(r) * .6)
                  and i + 1 < len(rows)), 0)
    header = [c.strip() for c in rows[hdr_i]]
    data = []
    for r in rows[hdr_i + 1:]:
        vals = [_num(c) for c in r]
        if sum(v is not None for v in vals) >= len(header) * .5:
            data.append(vals + [None] * (len(header) - len(vals)))
    return header, data


def guess_columns(header):
    out = {}
    low = [h.lower() for h in header]
    for key, pats in GUESS.items():
        for p in pats:
            hit = next((i for i, h in enumerate(low) if re.search(p, h) and i not in out.values()), None)
            if key == "lambda" and hit is not None and "target" in low[hit]:
                continue
            if hit is not None:
                out[key] = hit
                break
    return out


def _nearest(axis, v):
    return min(range(len(axis)), key=lambda i: abs(axis[i] - v))


def analyze(text, cols=None, rpm_axis=None, map_axis=None):
    header, data = parse(text)
    if not data:
        return {"error": "No numeric data found. Export from PCLink: Logging > Export > CSV."}
    cols = {k: int(v) for k, v in (cols or {}).items() if v not in ("", None)} or guess_columns(header)
    rpm_axis, map_axis = rpm_axis or RPM_AXIS, map_axis or MAP_AXIS
    col = lambda r, k: r[cols[k]] if k in cols and cols[k] < len(r) else None

    need = [k for k in ("rpm", "map", "lambda") if k not in cols]
    if need:
        return {"header": header, "cols": cols, "error": f"Pick the column for: {', '.join(need)}"}

    cells = {}
    lean, knocks, iat_max, ect_max, used = [], 0, None, None, 0
    ev = {"cols": sorted(cols), "idle_lambda": [], "ect": [], "iat": [], "max_map": 0, "fp_idle": [], "fp_load": [], "knock_vals": []}
    knock_vals = [col(r, "knock") for r in data if col(r, "knock") is not None]
    knock_thr = max(100, 3 * (statistics.median(knock_vals) if knock_vals else 0))
    series = []
    step = max(1, len(data) // 600)
    for i, r in enumerate(data):
        rpm, mp, lam = col(r, "rpm"), col(r, "map"), col(r, "lambda")
        if None in (rpm, mp, lam) or rpm < 500 or lam <= 0.4:
            continue
        tgt = col(r, "target") or (1.0 if mp <= 100 else 0.80)
        ect, iat, kn, fp = col(r, "ect"), col(r, "iat"), col(r, "knock"), col(r, "fp")
        ev["max_map"] = max(ev["max_map"], mp)
        if ect is not None: ev["ect"].append(ect)
        if iat is not None: ev["iat"].append(iat)
        if kn is not None: ev["knock_vals"].append(kn)
        if rpm < 1300 and mp < 60: ev["idle_lambda"].append(lam)
        if fp is not None: ev["fp_idle" if rpm < 1300 else "fp_load"].append(fp)
        if iat is not None: iat_max = max(iat_max or iat, iat)
        if ect is not None: ect_max = max(ect_max or ect, ect)
        if kn is not None and kn > knock_thr: knocks += 1
        if mp > 110 and lam > tgt + 0.05: lean.append((rpm, mp, lam, tgt))
        if i % step == 0:
            series.append([round(rpm), round(mp, 1), round(lam, 3), round(tgt, 3)])
        if ect is not None and ect < 60:
            continue
        used += 1
        key = (_nearest(map_axis, mp), _nearest(rpm_axis, rpm))
        cells.setdefault(key, []).append(lam / tgt)

    grid = [[None] * len(rpm_axis) for _ in map_axis]
    counts = [[0] * len(rpm_axis) for _ in map_axis]
    for (mi, ri), v in cells.items():
        counts[mi][ri] = len(v)
        if len(v) >= 5:
            grid[mi][ri] = round(max(-15, min(15, (statistics.mean(v) - 1) * 100)), 1)

    findings, score = [], 100
    if lean:
        worst = max(lean, key=lambda x: x[2] - x[3])
        score -= min(40, 10 + len(lean) // 5)
        findings.append({"level": "danger", "title": "Lean under boost",
                         "text": f"{len(lean)} samples were leaner than target while in boost. Worst: λ {worst[2]:.2f} vs target {worst[3]:.2f} at {worst[0]:.0f} RPM / {worst[1]:.0f} kPa. Add fuel there before more boost."})
    if knocks:
        score -= min(30, 5 + knocks)
        findings.append({"level": "danger" if knocks > 10 else "warn", "title": "Knock activity",
                         "text": f"{knocks} samples above knock level {knock_thr:.0f}. Check timing in those cells and fuel quality."})
    if iat_max is not None and iat_max > 55:
        score -= 10
        findings.append({"level": "warn", "title": "Hot intake air", "text": f"IAT reached {iat_max:.0f}°C. Hot air raises knock risk; check the intercooler."})
    if ect_max is not None and ect_max > 105:
        score -= 10
        findings.append({"level": "warn", "title": "Engine running hot", "text": f"ECT reached {ect_max:.0f}°C."})
    nfix = sum(1 for row in grid for v in row if v is not None and abs(v) >= 3)
    if nfix:
        score -= min(15, nfix)
        findings.append({"level": "info", "title": f"{nfix} fuel cells off by 3% or more",
                         "text": "See the correction map. Positive = add fuel (it ran lean), negative = remove fuel."})
    if not findings:
        findings.append({"level": "good", "title": "Clean log", "text": "Lambda tracked target and nothing scary showed up."})
    score = max(0, score)
    grade = "A" if score >= 90 else "B" if score >= 75 else "C" if score >= 60 else "D" if score >= 40 else "F"
    med = lambda a: round(statistics.median(a), 3) if a else None
    evidence = {"cols": ev["cols"], "rows": len(data), "score": score, "max_map": round(ev["max_map"]), "lean": len(lean), "knocks": knocks,
                "idle_lambda": med(ev["idle_lambda"]), "idle_samples": len(ev["idle_lambda"]),
                "ect_range": [min(ev["ect"]), max(ev["ect"])] if ev["ect"] else None,
                "iat_range": [min(ev["iat"]), max(ev["iat"])] if ev["iat"] else None,
                "knock_active": len(set(round(k) for k in ev["knock_vals"])) > 3,
                "fp_idle": med(ev["fp_idle"]), "fp_load_min": min(ev["fp_load"]) if ev["fp_load"] else None}
    return {"evidence": evidence, "header": header, "cols": cols, "rows": len(data), "used": used, "score": score, "grade": grade,
            "findings": findings, "rpm_axis": rpm_axis, "map_axis": map_axis, "grid": grid, "counts": counts,
            "series": series, "assumed_target": "target" not in cols}


def sample_csv(seconds=80, hz=20, boost=True, lean=True):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Time (s)", "Engine Speed (RPM)", "MAP (kPa)", "Lambda 1 (Lambda)", "Lambda Target (Lambda)",
                "Knock Level 1", "ECT (C)", "IAT (C)", "TPS (Main) (%)", "Ignition Angle (deg)", "Fuel Pressure (kPa)"])
    for i in range(seconds * hz):
        t = i / hz
        d = simulate(t, warm=1, lean=lean)
        if not boost and d["map"] > 100:
            continue
        w.writerow([f"{t:.2f}", d["rpm"], d["map"], d["lambda"], d["lambda_target"], d["knock1"], d["ect"], d["iat"], d["tps"], d["ign"], d["fuel_press"]])
    return out.getvalue()
