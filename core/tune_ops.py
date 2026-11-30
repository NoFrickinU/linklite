"""Real PCLink tune files (.pclx G4X / .pcl5 G5) for LinkLite projects.

Uses pclink_lib.py (MIT, from "open-source-link-g5" by Connor Moyle), which reads the
cipher keys, names, units and limits from the user's own PCLink install at runtime.

Rules kept from that library and enforced here:
- the original tune is never modified; edits go to "<name>.ai.pclx" beside it
- values are range-checked and snapped to the ECU step
- password-protected tunes are refused (that protects other tuners' work) - no workaround
- an edited tune is untested until opened in PCLink, reviewed and the engine logged
"""
import os, re, shutil, time
from pathlib import Path

from . import helpdocs, pclink_lib as P

PW = P.PASSWORD_IDS
SENSOR_IDS = {"Engine Speed": 1000, "MAP": 1001, "ECT": 1004, "IAT": 1011, "TP (Main)": 1078, "Fuel Pressure": 1013,
              "Driven Wheel Speed": 1462, "Lambda 1": 3040, "MGP": 1091, "Batt Voltage": 1081}
STATUS_VALUE = {"On": 1, "Active": 1, "Off": 0, "Inactive": 0}
SAFETY_CAT = [("Ignition", "ignition"), ("Boost Control", "boost"), ("Knock Control", "ignition")]
_cache = {}


def setup():
    d = helpdocs.find_pclink_dir()
    if not d or not (d / "PCLink.exe").exists():
        raise RuntimeError("PCLink not found. Set the PCLink folder in Settings (it needs PCLink.exe, ECU.cfgr and Languages.cfgr).")
    if P.PCLINK_DIR != str(d):
        P.PCLINK_DIR = str(d)
        P._keys.cache_clear()
    return d


def sample_maps():
    d = setup()
    sm = d / "Sample Maps"
    return sorted(f.name for f in sm.iterdir() if f.suffix.lower() in (".pclx", ".pcl5")) if sm.exists() else []


def category(label):
    for prefix, cat in SAFETY_CAT:
        if label.startswith(prefix):
            return cat
    return "fuel" if label.startswith("Fuel") else "other"


class ProjectTune:
    """The tune that belongs to one LinkLite project folder."""

    def __init__(self, folder):
        setup()
        self.folder = Path(folder) / "basemap"
        origs = [f for f in self.folder.iterdir() if f.suffix.lower() in (".pclx", ".pcl5") and not P.is_ai_copy(str(f))] if self.folder.exists() else []
        if not origs:
            raise FileNotFoundError("This project has no tune yet. Start it from a template, or put your basemap in the project's basemap folder.")
        self.original = max(origs, key=lambda f: f.stat().st_mtime)
        self.working = Path(P.out_path(str(self.original)))
        self.t = P.Tune(str(self.working if self.working.exists() else self.original))
        self.o = _orig(self.original)
        self.defs = self.t.defs

    # ---------- reading ----------
    def info(self):
        return {"original": self.original.name, "working": self.working.name, "has_changes": self.working.exists(),
                "ecu": self.t.memory, "settings": len(self.t.map)}

    def items(self, query="", prefix="", limit=400):
        out = []
        words = query.lower().split()
        for i, e in self.t.map.items():
            if i in PW or i not in self.defs or not self.defs[i].get("visible", True):
                continue
            kind = P.KIND.get(e.get("Type"), "?")
            if kind == "runtime":
                continue
            lab = self.t.label(i)
            if prefix and not lab.startswith(prefix):
                continue
            if words and not all(w in (lab + " " + self.defs[i]["name"]).lower() for w in words):
                continue
            out.append({"id": int(i), "label": lab, "kind": kind})
            if len(out) >= limit:
                break
        return sorted(out, key=lambda x: x["label"])

    def tree(self):
        counts = {}
        for i, e in self.t.map.items():
            if i in PW or i not in self.defs or P.KIND.get(e.get("Type")) == "runtime":
                continue
            parts = self.t.label(i).split(" > ")
            key = " > ".join(parts[:2]) if len(parts) > 2 else parts[0]
            counts[key] = counts.get(key, 0) + 1
        return sorted(counts.items())

    def get(self, i):
        g = self.t.get(i)
        g["category"] = category(g["label"])
        if g["kind"] == "table":
            nx, ny = _used(g.get("x_axis")), _used(g.get("y_axis"))
            g["used"] = [ny or len(g["rows"]), nx or len(g["rows"][0])]
            if g.get("x_axis"): g["x_axis"] = g["x_axis"][:nx]
            if g.get("y_axis"): g["y_axis"] = g["y_axis"][:ny]
            g["rows"] = [r[:g["used"][1]] for r in g["rows"][:g["used"][0]]]
            try:
                g["orig_rows"] = [r[:g["used"][1]] for r in self.o.table(i)[:g["used"][0]]]
            except Exception:
                g["orig_rows"] = None
        try:
            og = self.o.get(i)
            g["original"] = og.get("value_label", og.get("value")) if g["kind"] != "table" else None
        except Exception:
            g["original"] = None
        return g

    def context_for(self, question, limit=14, phrases=()):
        """Settings in this tune that match the words of a question, with their real values and options."""
        stop = set("the a an and or of to in on for is are be it this that with how can i do does what where when my me set setup up "
                   "function make want use using should".split())
        words = {w.rstrip("s") for w in re.findall(r"[a-z0-9/]+", question.lower()) if len(w) > 2 and w not in stop}
        if not words:
            return ""
        scored = []
        for i, e in self.t.map.items():
            if i in PW or i not in self.defs or P.KIND.get(e.get("Type")) == "runtime" or not self.defs[i].get("visible", True):
                continue
            lab = self.t.label(i).lower()
            last = lab.split(" > ")[-1]
            sc = sum(1 for w in words if w in lab) + 0.5 * sum(1 for w in words if w in last) + sum(3 for ph in phrases if ph in lab)
            if sc:
                scored.append((sc, len(lab), i))
        scored.sort(key=lambda x: (-x[0], x[1]))
        lines = []
        for _, _, i in scored[:limit]:
            g = self.t.get(i)
            v = g.get("value_label", g.get("value")) if g["kind"] != "table" else "(table)"
            opts = f" [options: {_compact(g['options'])}]" if g.get("options") and g["kind"] == "option" else ""
            unit = f" {g['units']}" if g.get("units") else ""
            lines.append(f"- {g['label']} = {v}{unit}{opts}")
        return "\n".join(lines)

    def runtimes(self, query=""):
        q = query.lower()
        # units + PCLink's own min/max, so the Logic Lab can give each reading a sensible slider range
        return [{"id": int(i), "caption": self.defs[i]["caption"], "units": self.defs[i].get("units"),
                 "min": self.defs[i].get("min"), "max": self.defs[i].get("max")}
                for i, e in self.t.map.items()
                if i in self.defs and P.KIND.get(e.get("Type")) == "runtime" and q in self.defs[i]["caption"].lower()][:60]

    def runtime_id(self, caption):
        c = caption.lower()
        for i, e in self.t.map.items():
            if i in self.defs and P.KIND.get(e.get("Type")) == "runtime" and self.defs[i]["caption"].lower() == c:
                return int(i)
        return None

    def digital_inputs(self):
        """What the tune already does with each digital input pin, so beginners can pick the right one."""
        dis = {}
        for i, e in self.t.map.items():
            if i in PW or i not in self.defs:
                continue
            lab = self.t.label(i)
            m = re.match(r"Digital Inputs > Input Pins > (DI \d+) > Function$", lab)
            if m:
                dis.setdefault(m.group(1), {"di": m.group(1), "function": None, "used_by": []})["function"] = self.t.get(i).get("value_label")
                continue
            if P.KIND.get(e.get("Type")) == "option" and not lab.startswith("Digital Inputs > Input Pins"):
                v = self.t.get(i).get("value_label") or ""
                if re.fullmatch(r"DI \d+", v):
                    parts = lab.split(" > ")
                    dis.setdefault(v, {"di": v, "function": None, "used_by": []})["used_by"].append(" > ".join(parts[-2:]) if parts[-1] in ("Source", "Function") else parts[-1])
        out = sorted(dis.values(), key=lambda d: int(d["di"].split()[1]))
        for d in out:
            d["used_by"] = [u.replace(" > Source", "") for u in d["used_by"]]
            d["free"] = d["function"] in (None, "OFF", "On Level") and not d["used_by"]
            d["special"] = d["function"] not in (None, "OFF", "On Level")   # VVT/frequency inputs: not a switch
        return out

    # ---------- writing ----------
    def set(self, i, value):
        old = self.t.get(i)
        self.t.set(i, value)
        return {"id": int(i), "label": old["label"], "was": old.get("value_label", old.get("value")),
                "now": self.t.get(i).get("value_label", self.t.get(i).get("value"))}

    def set_table(self, i, rows):
        return self.atomic(self._set_table, i, rows)

    def _set_table(self, i, rows):
        full = self.t.table(i)
        new = [None] * len(full)
        for r, row in enumerate(rows):
            new[r] = [row[c] if c < len(row) else None for c in range(len(full[r]))]
        self.t.set_table(i, new)

    def save(self):
        return self.t.save(str(self.working))

    def revert(self, i):
        g = self.o.get(i)
        if g["kind"] == "table":
            self.t.set_table(i, g["rows"])
        else:
            self.t.set(i, g["value"])

    def diff(self):
        out = []
        for i, e in self.t.map.items():
            if i in PW or P.KIND.get(e.get("Type")) == "runtime":
                continue
            oe = self.o.map.get(i)
            if oe is None:
                continue
            if P.KIND.get(e.get("Type")) == "table":
                a, b = [r.get("Value") for r in e], [r.get("Value") for r in oe]
                if a != b:
                    n = sum(x != y for ra, rb in zip(a, b) for x, y in zip(ra.split(","), rb.split(",")))
                    out.append({"id": int(i), "label": self.t.label(i), "was": "table", "now": f"{n} cells changed", "table": True})
            elif e.get("Value") != oe.get("Value"):
                g, og = self.t.get(i), self.o.get(i)
                out.append({"id": int(i), "label": self.t.label(i), "was": og.get("value_label", og.get("value")),
                            "now": g.get("value_label", g.get("value")), "units": g.get("units")})
        return out

    def export_copy(self, dest_dir, name):
        dest = Path(dest_dir) / f"{name}{self.original.suffix}"
        if dest.exists():
            dest = Path(dest_dir) / f"{name} {time.strftime('%Y%m%d-%H%M%S')}{self.original.suffix}"
        dest.parent.mkdir(parents=True, exist_ok=True)
        P.ET.fromstring(self.t.text)
        dest.write_bytes(P.encode(self.t.text.encode("latin-1")))
        return dest

    # ---------- GP outputs from Logic Lab ----------
    def _gp_slots(self):
        slots = {}
        for i in self.t.map:
            if i in PW or i not in self.defs:
                continue
            m = re.match(r"Auxiliary Outputs > GP Output > GP Output (\d+) > (.+)$", self.t.label(i))
            if not m:
                d = self.defs[i]
                m2 = re.match(r"GP Output (\d+) (.+)$", d["name"]) if d["path"].startswith("Auxiliary Outputs > GP Output > GP Output") else None
                if not m2:
                    continue
                n, field = m2.group(1), d["caption"]
            else:
                n, field = m.group(1), m.group(2)
            key = re.sub(r"[^a-z0-9]", "", field.lower())
            slots.setdefault(int(n), {})[key] = i
        return slots

    def _opt_label(self, i):
        return self.t.get(i).get("value_label")

    def free_outputs(self):
        """Physical/virtual outputs whose pin Function is OFF and that no GP Output already drives."""
        slots = self._gp_slots()
        used = {self._opt_label(s["output"]) for s in slots.values() if "output" in s}
        opts = self.t.get(next(iter(slots.values()))["output"])["options"]
        free = []
        for o in opts:
            if o == "None" or o in used:
                continue
            fid = self._pin_function(o)
            if fid and self._opt_label(fid) == "OFF":
                free.append(o)
        rank = lambda o: (3 if o.startswith("CAN") else 2 if o.startswith("Virtual") else 0, o)
        return sorted(free, key=rank)

    def _pin_function(self, out_label):
        for i in self.t.find(f"Output Pins {out_label} Function"):
            if self.t.label(i) == f"Auxiliary Outputs > Output Pins > {out_label} > Function":
                return i
        return None

    def atomic(self, fn, *a):
        snap = self.t.text
        try:
            return fn(*a)
        except Exception:
            self.t.load_text(snap)
            raise

    def write_outputs(self, blocks, final_output, label, mapping):
        return self.atomic(self._write_outputs, blocks, final_output, label, mapping)

    def _write_outputs(self, blocks, final_output, label, mapping):
        """blocks: Logic Lab compile() result (last = final). Returns change list or {'need': [...]}."""
        slots = self._gp_slots()
        free_slots = [n for n, s in sorted(slots.items()) if "output" in s and "switchlogic" in s and "swcond1" in s
                      and self._opt_label(s["output"]) == "None" and self._opt_label(s["swcond1"]) == "Not Used"
                      and not (self.t.get(s["label"]).get("value") if s.get("label") else "")]
        free_outs = self.free_outputs()
        virt = [o for o in free_outs if o.startswith("Virtual Aux") and o != final_output and o not in getattr(self, "_reserved", set())]
        if len(blocks) > len(free_slots):
            raise ValueError(f"Needs {len(blocks)} free GP Outputs, tune has {len(free_slots)}")
        names = {}
        for b in blocks[:-1]:
            if not virt:
                raise ValueError("No free Virtual Aux left in this tune")
            names[b["name"]] = virt.pop(0)
        if final_output not in free_outs:
            raise ValueError(f"{final_output} is not free (its pin Function must be OFF and no GP Output may use it)")
        names[blocks[-1]["name"]] = final_output
        need, plan = [], []
        for b in blocks:
            conds = []
            for c in b["conds"]:
                p = c["p"]
                if c.get("pid"):
                    pid, val = int(c["pid"]), STATUS_VALUE.get(str(c["v"]), c["v"])
                elif p.endswith(" Status") and p[:-7] in names:
                    pid, val = self.runtime_id(names[p[:-7]]), STATUS_VALUE.get(str(c["v"]), c["v"])
                elif p in mapping:
                    pid, val = int(mapping[p]), STATUS_VALUE.get(str(c["v"]), c["v"])
                elif p in SENSOR_IDS:
                    pid, val = SENSOR_IDS[p], c["v"]
                else:
                    pid = self.runtime_id(p)
                    val = STATUS_VALUE.get(str(c["v"]), c["v"])
                if not pid:
                    need.append({"param": p, "suggest": self.runtimes(p.split(" (")[0].split()[0])[:20]})
                conds.append((pid, c["op"], val))
            plan.append((b, conds))
        if need:
            return {"need": need}
        changes = []
        logic_opts = None
        for (b, conds), n in zip(plan, free_slots):
            s = slots[n]
            if logic_opts is None:
                logic_opts = [x.replace("  ", " ") for x in self.t.get(s["switchlogic"])["options"]]
            out = names[b["name"]]
            fid = self._pin_function(out)
            changes.append(self.set(fid, "Off/On"))
            if s.get("label"):
                txt = re.sub(r"[^ -~]", "", label if out == final_output else f"{label} helper")
                for n_ in (24, 15, 8):
                    try:
                        changes.append(self.set(s["label"], txt[:n_]))
                        break
                    except ValueError:
                        continue
            changes.append(self.set(s["output"], out))
            changes.append(self.set(s["switchlogic"], logic_opts.index(b["logic"])))
            for k in (1, 2, 3):
                pid, op, val = conds[k - 1] if k <= len(conds) else (0, "Not Used", 0)
                for key, v in ((f"swparameter{k}", pid), (f"swcond{k}", op), (f"swvalue{k}", val)):
                    if s.get(key):
                        changes.append(self.set(s[key], v))
            for key, v in (("ondelay", b.get("onDelay", 0)), ("offdelay", 0)):
                if s.get(key):
                    changes.append(self.set(s[key], v))
        return {"changes": changes, "outputs": names, "slots": [n for _, n in zip(plan, free_slots)], "pins": list(names.values())}

    def clear(self, alloc):
        """Undo what an earlier write of the same feature used, so rewriting never leaves duplicates behind."""
        changes, slots = [], self._gp_slots()
        alloc = alloc or {}
        for n in alloc.get("slots", []):
            s = slots.get(int(n))
            if not s:
                continue
            for key, v in (("output", "None"), ("switchlogic", 0), ("ondelay", 0), ("offdelay", 0), ("label", "")):
                if s.get(key):
                    changes.append(self.set(s[key], v))
            for k in (1, 2, 3):
                for key, v in ((f"swcond{k}", "Not Used"), (f"swparameter{k}", 0), (f"swvalue{k}", 0)):
                    if s.get(key):
                        changes.append(self.set(s[key], v))
        used = {self._opt_label(s["output"]) for s in self._gp_slots().values() if "output" in s}
        for pin in alloc.get("pins", []):
            fid = self._pin_function(pin)
            if fid and pin not in used and self._opt_label(fid) == "Off/On":
                changes.append(self.set(fid, "OFF"))
        for sid in alloc.get("settings", []):
            try:
                changes.append(self.set(sid, "OFF"))
            except (KeyError, ValueError):
                pass
        return changes

    # ---------- Log Doctor -> Fuel Table 1 ----------
    def apply_fuel(self, doc, table_id=2365):
        g = self.get(table_id)
        xs, ys, rows = g.get("x_axis"), g.get("y_axis"), g["rows"]
        if g.get("x_axis_parameter") != "Engine Speed" or g.get("y_axis_parameter") not in ("MAP", "MGP"):
            raise ValueError(f"Fuel Table 1 uses {g.get('x_axis_parameter')} x {g.get('y_axis_parameter')}; LinkLite can only map RPM x MAP/MGP corrections.")
        off = 100 if g["y_axis_parameter"] == "MGP" else 0
        near = lambda ax, v: min(range(len(ax)), key=lambda k: abs(ax[k] - v))
        new, n = [r[:] for r in rows], 0
        for r, y in enumerate(ys):
            for c, x in enumerate(xs):
                mi, ri = near(doc["map_axis"], y + off), near(doc["rpm_axis"], x)
                if abs(doc["map_axis"][mi] - (y + off)) > 15 or abs(doc["rpm_axis"][ri] - x) > 300:
                    continue
                k = doc["grid"][mi][ri]
                if k:
                    new[r][c] = round(rows[r][c] * (1 + k / 100), 3)
                    n += 1
        self._set_table(table_id, new)
        return n


def _compact(opts):
    """'DI 1, DI 2 ... DI 16' -> 'DI 1-16' so option lists stay short for the AI."""
    out, run = [], None
    for o in [o for o in opts if o != "NA"]:
        m = re.fullmatch(r"(.*?)(\d+)", o)
        if m and run and run[0] == m.group(1) and int(m.group(2)) == run[2] + 1:
            run[2] = int(m.group(2)); continue
        if run: out.append(f"{run[0]}{run[1]}" + (f"-{run[2]}" if run[2] != run[1] else ""))
        run = [m.group(1), int(m.group(2)), int(m.group(2))] if m else None
        if not m: out.append(o)
    if run: out.append(f"{run[0]}{run[1]}" + (f"-{run[2]}" if run[2] != run[1] else ""))
    return ", ".join(out)[:300]


def _used(axis):
    if not axis:
        return 0
    n = 1
    while n < len(axis) and axis[n] > axis[n - 1]:
        n += 1
    return n


def _orig(path):
    k = (str(path), path.stat().st_mtime)
    if k not in _cache:
        _cache.clear()
        _cache[k] = P.Tune(str(path))
    return _cache[k]


def start_from_template(project_folder, template_path, name):
    setup()
    src = Path(template_path)
    P.Tune(str(src))   # refuses password-protected / unreadable tunes before copying
    dest = Path(project_folder) / "basemap" / f"{name}{src.suffix}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)
    return dest
