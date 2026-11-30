"""PCLink -> LinkLite: turn functions set up (or changed) in PCLink back into editable Logic Lab features.

Reads the project's tune and rebuilds, as circuits on the Logic Lab board:
- every LinkLite recipe that is switched on in the tune (Raise idle / anti-stall, flat shift, launch, rev limit 2 ...):
  its activation input (a DI, a Virtual Aux carrying logic, or "Always ON"), its native lockouts and its parameters
- GP Outputs that drive a real output pin (relays, lights, solenoids ...)
- any other ECU function whose input is a Virtual Aux (custom logic made in PCLink)

GP Output chains are followed through Virtual Auxes: "Virtual Aux 2 Status = Active" becomes the logic behind
that aux, "= Inactive" becomes NOT of it. Patterns LinkLite itself writes are recognised (hysteresis, on delays).
Nothing here writes to the tune.
"""
import re

from . import features as F

DI_RE = re.compile(r"^DI\s*\d+$", re.I)
NATIVE_FIRST_PID = {}   # filled per run from the recipes (speed natives list two possible runtimes)


def _norm_logic(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


class Reader:
    def __init__(self, pt):
        self.pt = pt
        self.slots = pt._gp_slots()
        self.by_output = {}                     # output label ("Aux 5", "Virtual Aux 2") -> GP slot number
        for n, s in sorted(self.slots.items()):
            if "output" in s:
                lab = self._lab(s["output"])
                if lab and lab != "None":
                    self.by_output.setdefault(lab, n)
        try:
            self.dis = {d["di"]: d for d in pt.digital_inputs()}
        except Exception:
            self.dis = {}
        self.used_slots, self.used_outputs = set(), set()
        self.cond_refs = set()   # outputs whose status another GP Output reads
        for n, s in self.slots.items():
            own = self._lab(s["output"]) if "output" in s else None
            for k in (1, 2, 3):
                if f"swparameter{k}" in s and f"swcond{k}" in s and (self._lab(s[f"swcond{k}"]) or "Not Used") != "Not Used":
                    cap = self._get(s[f"swparameter{k}"]).get("value_label")
                    if cap and cap != own:
                        self.cond_refs.add(cap)

    # ---- raw values ----
    def _get(self, i):
        return self.pt.t.get(i)

    def _lab(self, i):
        return self._get(i).get("value_label")

    def _num(self, i):
        v = self._get(i).get("value")
        try:
            return float(v)
        except (TypeError, ValueError):
            return 0.0

    def runtime(self, pid):
        d = self.pt.defs.get(str(int(pid))) if pid else None
        return d or {}

    # ---- GP Output chains -> expression trees ----
    def expr_for_output(self, out_label, stack=()):
        """The logic that switches one output (pin or Virtual Aux), as an expression tree."""
        n = self.by_output.get(out_label)
        if n is None or out_label in stack:
            return None
        s = self.slots[n]
        self.used_slots.add(n)
        self.used_outputs.add(out_label)
        logic = _norm_logic(self._lab(s["switchlogic"])) if "switchlogic" in s else "Cond 1 ONLY"
        conds = []
        for k in (1, 2, 3):
            op = self._lab(s[f"swcond{k}"]) if f"swcond{k}" in s else None
            if not op or op == "Not Used":
                conds.append(None)
                continue
            par = self._get(s[f"swparameter{k}"]) if f"swparameter{k}" in s else {}
            pid, cap = par.get("value"), par.get("value_label") or ""
            val = self._num(s[f"swvalue{k}"]) if f"swvalue{k}" in s else 0.0
            conds.append(self.leaf(out_label, pid, cap, op.strip(), val, stack + (out_label,)))
        c1, c2, c3 = conds
        e = None
        if logic.startswith("Cond (1 AND 2) OR 3"):
            if c2 and c2.get("t") == "self" and c1 and c3 and c1.get("t") == "cmp" and c3.get("t") == "cmp" and c1["pid"] == c3["pid"]:
                e = {"t": "hyst", "pid": c1["pid"], "cap": c1["cap"], "on": c3["v"], "off": c1["v"]}
            else:
                e = {"t": "or", "k": [x for x in ({"t": "and", "k": [y for y in (c1, c2) if y]}, c3) if x]}
        elif logic.startswith("Cond (1 OR 2) AND 3"):
            e = {"t": "and", "k": [x for x in ({"t": "or", "k": [y for y in (c1, c2) if y]}, c3) if x]}
        else:
            m = re.search(r"\b(AND|OR)\b", logic)
            kids = [c for c in conds if c]
            e = kids[0] if len(kids) == 1 else {"t": (m.group(1).lower() if m else "and"), "k": kids} if kids else None
        e = _simplify(e)
        delay = self._num(s["ondelay"]) if "ondelay" in s else 0.0
        if e and delay > 0:
            e = {"t": "delay", "s": delay, "k": [e]}
        return e

    def leaf(self, own, pid, cap, op, val, stack):
        if cap == own:
            return {"t": "self"}
        if cap in self.by_output and cap not in stack:   # status of another GP-driven output (usually a Virtual Aux)
            if op in ("=", "/="):
                active = (op == "=") == (val >= 0.5)
                sub = self.expr_for_output(cap, stack)
                if sub:
                    return sub if active else {"t": "not", "k": [sub]}
        if DI_RE.match(cap) and op in ("=", "/="):
            on = (op == "=") == (val >= 0.5)
            sw = {"t": "sw", "di": re.sub(r"^DI\s*", "DI ", cap.strip(), flags=re.I)}
            return sw if on else {"t": "not", "k": [sw]}
        return {"t": "cmp", "pid": int(pid) if pid else None, "cap": cap, "op": op, "v": _clean(val)}

    # ---- recipe / function settings ----
    def setting(self, path):
        try:
            sid = F._sid(self.pt, path)
        except KeyError:
            return None, None
        return sid, self._get(sid)

    def port_expr(self, port, value_label):
        """(expression for one recipe port, 'kind') from its setting value plus its native lockouts."""
        parts = []
        if value_label and DI_RE.match(value_label):
            parts.append({"t": "sw", "di": value_label})
        elif value_label and value_label.startswith("Virtual Aux"):
            e = self.expr_for_output(value_label)
            if e:
                parts.append(e)
        active = bool(value_label) and value_label not in ("OFF", "Off", "None")
        if active:
            for nat in port.get("natives", []):
                sid, g = self.setting(nat["setting"])
                if not g:
                    continue
                v = g.get("value")
                if isinstance(v, (int, float)) and v != 0:
                    pid = nat["pids"][-1] if len(nat["pids"]) > 1 else nat["pids"][0]
                    pid = next((p for p in nat["pids"] if str(p) in self.pt.defs), pid)
                    parts.append({"t": "cmp", "pid": pid, "cap": self.runtime(pid).get("caption", nat["what"]),
                                  "op": nat["ops"][0], "v": _clean(v)})
        if not parts:
            return None, active
        return (parts[0] if len(parts) == 1 else {"t": "and", "k": parts}), active


def _clean(v):
    try:
        f = float(v)
        return int(f) if f == int(f) else round(f, 4)
    except (TypeError, ValueError):
        return v


def _simplify(e):
    if not e:
        return None
    if e["t"] in ("and", "or"):
        k = []
        for x in (_simplify(y) for y in e["k"]):
            if not x:
                continue
            k.extend(x["k"] if x["t"] == e["t"] else [x])
        if not k:
            return None
        return k[0] if len(k) == 1 else {"t": e["t"], "k": k}
    if e["t"] in ("not", "delay"):
        inner = _simplify(e["k"][0])
        if not inner:
            return None
        if e["t"] == "not" and inner["t"] == "not":
            return inner["k"][0]
        return {**e, "k": [inner]}
    return e


# ---------------- expression trees -> Logic Lab circuits ----------------
class Board:
    """Builds the {inputs, circuit} of one feature, laid out left (inputs) to right (outputs)."""

    def __init__(self, reader, tag):
        self.r, self.tag = reader, tag
        self.inputs, self.nodes, self.wires = [], [], []
        self.seq, self.row = 100, 0
        self.input_node = {}

    def nid(self, prefix="n"):
        self.seq += 1
        return f"{prefix}{self.seq}"

    def input_for(self, key, make):
        if key not in self.input_node:
            d = make()
            d["id"] = f"{'w' if d['type'] == 'switch' else 's'}{self.tag}{len(self.inputs)}"
            self.inputs.append(d)
            node = {"id": "in_" + d["id"], "type": "SW" if d["type"] == "switch" else "SENS", "inputId": d["id"],
                    "x": 30, "y": 30 + 120 * (len(self.inputs) - 1)}
            self.nodes.append(node)
            self.input_node[key] = node["id"]
        return self.input_node[key]

    def switch(self, di):
        info = self.r.dis.get(di) or {}
        used = [u for u in info.get("used_by", []) if not u.startswith("GP Output")]
        label = (used[0].split(" > ")[-1] if used else f"Switch on {di}")
        return self.input_for("sw:" + di, lambda: {"type": "switch", "label": label, "param": di, "rid": None, "needsDI": False})

    def sensor(self, pid, cap):
        rt = self.r.runtime(pid)
        lo = rt.get("min") if isinstance(rt.get("min"), (int, float)) else 0
        hi = rt.get("max") if isinstance(rt.get("max"), (int, float)) and rt.get("max") > lo and rt.get("max") < 1e6 else max(lo + 1000, 1000)
        span = hi - lo
        step = 10 if span > 2000 else 1 if span > 200 else 0.1 if span > 20 else 0.01
        return self.input_for("rt:" + str(pid or cap), lambda: {"type": "sensor", "label": cap, "param": cap, "unit": rt.get("units") or "",
                                                               "min": lo, "max": hi, "step": step, "value": lo, "rid": pid})

    def gate(self, t, x, extra=None):
        n = {"id": self.nid(), "type": t, "x": x, "y": 40 + 110 * self.row, **(extra or {})}
        self.row += 1
        self.nodes.append(n)
        return n["id"]

    def wire(self, frm, to, port):
        self.wires.append({"from": frm, "to": to, "port": port, "fp": 0})

    def build(self, e, depth=1):
        """Returns the node id whose output carries expression e. depth = columns away from the end block."""
        x = max(240, 900 - 190 * depth)
        t = e["t"]
        if t == "sw":
            return self.switch(e["di"])
        if t == "cmp":
            src = self.sensor(e["pid"], e["cap"])
            g = self.gate("CMP", x, {"op": e["op"], "v": e["v"]})
            self.wire(src, g, 0)
            return g
        if t == "hyst":
            src = self.sensor(e["pid"], e["cap"])
            g = self.gate("HYST", x, {"on": e["on"], "off": e["off"]})
            self.wire(src, g, 0)
            return g
        if t == "not":
            g = self.gate("NOT", x)
            self.wire(self.build(e["k"][0], depth + 1), g, 0)
            return g
        if t == "delay":
            g = self.gate("DELAY", x, {"s": e["s"]})
            self.wire(self.build(e["k"][0], depth + 1), g, 0)
            return g
        if t in ("and", "or"):
            kids = e["k"]
            if len(kids) > 3:                      # gates take up to 3 inputs: nest the rest
                kids = kids[:2] + [{"t": t, "k": kids[2:]}]
            g = self.gate(t.upper(), x)
            for p, k in enumerate(kids):
                self.wire(self.build(k, depth + 1), g, p)
            return g
        if t == "self":
            raise ValueError("unsupported self-reference")
        raise ValueError(f"unknown block {t}")

    def feature(self, name, ends, alloc, source):
        return {"name": name, "tip": "", "inputs": self.inputs,
                "circuit": {"nodes": self.nodes + ends, "wires": self.wires, "seq": self.seq + 1},
                "alloc": alloc, "source": source}


# ---------------- scanning the whole tune ----------------
def scan(pt):
    """Everything in the tune that LinkLite can show as a feature. Returns a list of candidate features.
    One odd setting never stops the rest: each candidate is read on its own and skipped (with a note) if it fails."""
    r = Reader(pt)
    found, skipped, claimed = [], [], set()
    counter = [0]

    def attempt(what, fn):
        before = set(r.used_slots)
        try:
            item = fn()
            if item:
                found.append(item)
            else:
                r.used_slots = before
        except Exception as e:
            r.used_slots = before
            skipped.append(f"{what}: {e}")

    def alloc_for(slots, settings):
        return {"slots": slots, "pins": [pt._opt_label(r.slots[x]["output"]) for x in slots], "settings": settings}

    # 1) LinkLite recipes switched on in the tune
    def recipe_item(key, R):
        counter[0] += 1
        b = Board(r, f"r{counter[0]}_")
        before = set(r.used_slots)
        port_exprs, any_active, settings = [], False, []
        for k, port in enumerate(R["ports"]):
            sid, g = r.setting(port["setting"])
            if not g:
                continue
            claimed.add(sid)
            settings.append(sid)
            e, active = r.port_expr(port, g.get("value_label"))
            any_active |= active and port.get("role") != "disable"
            if e:
                port_exprs.append((k, e))
        if not any_active:
            return None
        params = {}
        for p in R["params"]:
            sid, g = r.setting(p["setting"])
            if g and g.get("value") is not None:
                params[p["label"]] = g.get("value")
        end_id = f"e_{key}"
        for k, e in port_exprs:
            b.wire(b.build(e), end_id, k)
        ends = [{"id": end_id, "type": "FEAT", "recipe": key, "params": params, "x": 1050, "y": 160}]
        slots = sorted(r.used_slots - before)
        return {"key": "recipe:" + key, "kind": "recipe", "recipe": key, "title": R["title"], "icon": R["icon"],
                "feature": b.feature(R["title"], ends, alloc_for(slots, settings), {"from": "pclink", "recipe": key})}

    for key, R in F.RECIPES.items():
        attempt(R["title"], lambda key=key, R=R: recipe_item(key, R))

    # 2) other ECU functions driven by a Virtual Aux (custom logic built in PCLink)
    def function_item(fi):
        v = fi.get("value") or ""
        if not v.startswith("Virtual Aux"):
            return None
        sid, g = r.setting(fi["path"])
        if sid is None or sid in claimed:
            return None
        before = set(r.used_slots)
        e = r.expr_for_output(v)
        if not e:
            return None
        counter[0] += 1
        b = Board(r, f"f{counter[0]}_")
        key, end_id = "input:" + fi["path"], f"ef{counter[0]}"
        b.wire(b.build(e), end_id, 0)
        title = " › ".join(fi["path"].split(" > ")[-2:])
        slots = sorted(r.used_slots - before)
        return {"key": key, "kind": "recipe", "recipe": key, "title": title, "icon": "🔗",
                "feature": b.feature(title, [{"id": end_id, "type": "FEAT", "recipe": key, "params": {}, "x": 1050, "y": 160}],
                                     alloc_for(slots, [sid]), {"from": "pclink", "recipe": key})}

    try:
        finputs = F.function_inputs(pt)
    except Exception as e:
        finputs, _ = [], skipped.append(f"function inputs: {e}")
    for fi in finputs:
        attempt(fi.get("path", "?"), lambda fi=fi: function_item(fi))

    # 3) GP Outputs on real pins. Virtual Auxes only matter through whatever reads them (steps 1-2, or another
    #    output's logic); one that nothing reads does nothing, so it isn't offered as a feature.
    def output_item(out_label, slot):
        if out_label in r.used_outputs or out_label in r.cond_refs or out_label.startswith("Virtual Aux"):
            return None
        before = set(r.used_slots)
        e = r.expr_for_output(out_label)
        if not e:
            return None
        counter[0] += 1
        s = r.slots[slot]
        text = (r._get(s["label"]).get("value") or "").strip() if s.get("label") else ""
        name = re.sub(r" helper$", "", text) or f"Output {out_label}"
        b = Board(r, f"g{counter[0]}_")
        end_id = f"eg{counter[0]}"
        b.wire(b.build(e), end_id, 0)
        slots = sorted(r.used_slots - before)
        return {"key": "gp:" + out_label, "kind": "gp", "pin": out_label, "title": name, "icon": "💡",
                "feature": b.feature(name, [{"id": end_id, "type": "OUT", "label": name, "pin": out_label, "x": 1050, "y": 160}],
                                     alloc_for(slots, []), {"from": "pclink", "pin": out_label})}

    for out_label, slot in sorted(r.by_output.items(), key=lambda x: x[1]):
        attempt(out_label, lambda o=out_label, s=slot: output_item(o, s))
    return {"items": found, "skipped": skipped}
