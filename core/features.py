"""Builder features: a board where any number of end blocks drive Link's own functions or output pins.

End blocks:
- "Switch an output pin": a GP Output on a free Aux / Ign / Inj / Virtual Aux
- a built-in function (flat shift, launch, raise idle, rev limit 2 ...): the function's own input setting
  ("Activation", "Source", "Enable Input" ...) is pointed at a DI, or at a Virtual Aux carrying your logic
- any other ECU function input: every option in the tune that can take a DI or a Virtual Aux

Simple pieces map onto native settings where Link has them (e.g. "RPM > 3000" -> RPM Low Lockout 3000).
Behaviour of the settings used here is from the PCLink help.
"""
from .pclink_lib import KIND, PASSWORD_IDS

GS = "MotorSport > Gear Shift Control > "
LC = "MotorSport > Launch Control > "
IA = "Idle Speed Control > Idle Actuator > "
SPEED = [1462, 1463]


def _simple(title, icon, group, desc, label, setting, gate=None, note=""):
    return {"title": title, "icon": icon, "group": group, "gate": gate, "desc": desc, "note": note,
            "ports": [{"id": "on", "label": label, "role": "enable", "setting": setting}], "params": [], "fixed": []}


RECIPES = {
    "flatshift": {
        "title": "Flat shift (no-lift shift)", "icon": "⚡", "group": "Motorsport", "gate": "sensors",
        "desc": "Keep your foot flat and press the clutch: the ECU cuts power for a moment so you can shift (Gear Shift Control, clutch-switch mode).",
        "ports": [
            {"id": "shift", "label": "Shift when", "role": "enable", "require_switch": True, "setting": GS + "Gear Shift Inputs > Up Shift Digital Input",
             "natives": [{"pids": [1000], "ops": [">", ">="], "setting": GS + "RPM Low Lockout", "what": "RPM Low Lockout"},
                         {"pids": [1078], "ops": [">", ">="], "setting": GS + "UpShift TPS/APS Low Lockout", "what": "TPS Low Lockout"},
                         {"pids": SPEED, "ops": [">", ">="], "setting": GS + "Speed Lockout", "what": "Speed Lockout"}]},
            {"id": "block", "label": "Turn off when (optional)", "role": "disable", "optional": True, "setting": GS + "User Defined Lockout"},
        ],
        "params": [{"label": "Cut type", "setting": GS + "Cut Mode"}, {"label": "Wait between shifts", "setting": GS + "Re-Activation Timeout"}],
        "fixed": [(GS + "Start Shift Mode", "Digital Input"), (GS + "End Shift Mode", "Digital Input"),
                  (GS + "Gear Shift Inputs > Down Shift Digital Input", "OFF"), (GS + "UpShift TPS/APS Low Lockout Source", "TPS")],
        "note": "Set the cut time/amount tables under Gear Shift Control in PCLink. Start mild and log it.",
    },
    "launch": {
        "title": "Launch control", "icon": "🚦", "group": "Motorsport", "gate": "sensors",
        "desc": "Hold the engine at a set RPM on the line (Launch Control, single RPM mode).",
        "ports": [{"id": "arm", "label": "Active when", "role": "enable", "setting": LC + "Activation Control",
                   "natives": [{"pids": SPEED, "ops": ["<", "<="], "setting": LC + "Disarming Speed", "what": "Disarming Speed"},
                               {"pids": [1078], "ops": [">", ">="], "setting": LC + "TPS Activation", "what": "TPS Activation"}]}],
        "params": [{"label": "Launch RPM", "setting": LC + "Launch RPM"}, {"label": "Limit type", "setting": LC + "Launch Limiting > Launch Limit Mode"},
                   {"label": "Arming time", "setting": LC + "Arming Time"}],
        "fixed": [(LC + "Launch Mode", "Single Launch RPM")],
        "note": "Launch also has ignition retard and fuel trim settings in PCLink. Check them before the first launch.",
    },
    "idleup": {**_simple("Raise idle", "⬆️", "Idle", "Bump the idle up while your logic is ON, e.g. anti-stall when the clutch is in and RPM drops (GP Idle Up).",
                         "Raise idle when", IA + "GP Idle Source", note="Idle Speed Control must already be set up and working in PCLink."),
               "params": [{"label": "Raise idle by", "setting": IA + "GP Idle Up"}]},
    "revlimit2": _simple("Second rev limit", "🛑", "Engine protection", "Switch to a different RPM limit while your logic is ON (pit limiter, valet mode, cold engine).",
                         "Use limit 2 when", "Engine Protection > RPM Limit > Dual Limit Activation", note="Set the second limit's RPM in PCLink under Engine Protection › RPM Limit."),
    "overrunoff": _simple("Disable overrun fuel cut", "⛽", "Fuel", "Keep fuel on during decel while your logic is ON.", "Disable when", "Fuel > Overrun Fuel Cut > Disable Input"),
    "tcoff": _simple("Traction control off", "🛞", "Motorsport", "Turn traction control off while your logic is ON.", "Off when", "MotorSport > Traction Control > Disable Input"),
    "icspray": _simple("Intercooler spray", "💧", "Outputs", "Trigger Link's IC Spray function from your logic.", "Spray when", "Auxiliary Outputs > IC Spray > Activation Input"),
    "fuel2": _simple("Dual fuel table", "⛽", "Fuel", "Switch to fuel table 2 while your logic is ON (e.g. a fuel-switch or E85 map).",
                     "Use table 2 when", "Fuel > Fuel Corrections > Dual Fuel Table > Table2 Activation"),
    "boost2": _simple("Boost table 2", "🌀", "Boost", "Switch to boost table 2 while your logic is ON.", "Use table 2 when", "Boost Control > Boost Setup > Table 2 Activation", gate="boost"),
    "ign2": _simple("Dual ignition table", "⚙️", "Ignition", "Switch ignition tables while your logic is ON.", "Use table 2 when",
                    "Ignition > Ignition Corrections > Dual Ignition Table > Table Activation", gate="ignition"),
    "antilag": _simple("Anti-lag arming", "🔥", "Motorsport", "Arm anti-lag from your logic. Anti-lag is hard on turbos and exhausts.", "Armed when",
                       "MotorSport > Anti-Lag > Anti-Lag System Arming", gate="boost", note="Anti-lag needs its own tables and settings in PCLink before it does anything."),
    "nitrous": _simple("Nitrous enable", "🧪", "Motorsport", "Enable the nitrous system from your logic.", "Enabled when",
                       "MotorSport > Nitrous Control > Nitrous Control > Enable Input", gate="boost", note="Nitrous stages, fuel and timing must be set up in PCLink."),
}
GATE_PREFIX = [("Ignition", "ignition"), ("Knock Control", "ignition"), ("Boost Control", "boost"), ("MotorSport > Anti-Lag", "boost"),
               ("MotorSport > Nitrous", "boost"), ("MotorSport > Launch", "sensors"), ("MotorSport > Gear Shift", "sensors")]


def gate_for_path(path):
    for p, g in GATE_PREFIX:
        if path.startswith(p):
            return g
    return None


def recipe(key):
    if key in RECIPES:
        return RECIPES[key]
    if key.startswith("input:"):
        path = key[6:]
        parts = path.split(" > ")
        return _simple(" › ".join(parts[-2:]), "🔗", parts[0], path, "Active when", path, gate=gate_for_path(path),
                       note="Make sure the rest of this function is set up in PCLink.")
    raise KeyError(key)


def public():
    out = {}
    for k, r in RECIPES.items():
        out[k] = {**{x: r[x] for x in ("title", "icon", "desc", "group") if x in r}, "note": r.get("note", ""),
                  "ports": [{x: p[x] for x in ("id", "label", "role", "optional") if x in p} |
                            {"natives": [{"pids": n["pids"], "ops": n["ops"], "what": n["what"]} for n in p.get("natives", [])]}
                            for p in r["ports"]],
                  "params": [{"label": p["label"]} for p in r["params"]],
                  "settings": [p["setting"] for p in r["ports"]]}
    return out


def function_inputs(pt):
    """Every setting in this tune that can be driven by a DI or a Virtual Aux."""
    out = []
    for i, e in pt.t.map.items():
        if i in PASSWORD_IDS or i not in pt.defs or KIND.get(e.get("Type")) != "option":
            continue
        o = pt.defs[i]["options"] or []
        if "Virtual Aux 1" in o and "DI 1" in o:
            lab = pt.t.label(i)
            if lab.startswith(("CAN > CAN Buttons", "Chassis and Body > Gear Detection > Gear")):
                continue
            out.append({"path": lab, "group": lab.split(" > ")[0], "value": pt.t.get(i).get("value_label")})
    return sorted(out, key=lambda x: x["path"])


def _sid(pt, path):
    if not hasattr(pt, "_labels"):
        pt._labels = {pt.t.label(i): i for i in pt.t.map if i not in PASSWORD_IDS and i in pt.defs}
    if path in pt._labels:
        return pt._labels[path]
    tail, head = path.split(" > ")[-1], path.split(" > ")[0]
    for lab, i in pt._labels.items():
        if lab.startswith(head) and lab.endswith(" > " + tail):
            return i
    raise KeyError(f"This tune/firmware has no setting “{path}”")


def params(pt, key):
    out = []
    for p in recipe(key)["params"]:
        try:
            g = pt.get(_sid(pt, p["setting"]))
            out.append({"label": p["label"], "id": g["id"], "kind": g["kind"], "value": g.get("value"),
                        "options": g.get("options"), "units": g.get("units"), "min": g.get("min"), "max": g.get("max")})
        except KeyError as e:
            out.append({"label": p["label"], "error": str(e)})
    return out


def _item_settings(it):
    if it["kind"] == "gp":
        return {"pin:" + it.get("pin", "")}
    return {p["setting"] for p in recipe(it["recipe"])["ports"]}


def check(pt, items, prev, other_features=()):
    """Problems that would make one block silently overwrite another."""
    errors, warns = [], []
    seen = {}
    for it in items:
        name = it.get("label") if it["kind"] == "gp" else recipe(it["recipe"])["title"]
        for key in _item_settings(it):
            if key in seen:
                errors.append(f"“{name}” and “{seen[key]}” both drive {key.replace('pin:', 'output ')}. Link has only one of these, so the last one written would win. Combine their logic into one block (use OR).")
            seen[key] = name
    prev_set = {str(x) for x in (prev or {}).get("settings", [])}
    for key, name in seen.items():
        if key.startswith("pin:"):
            continue
        try:
            sid = _sid(pt, key)
        except KeyError:
            continue
        cur = pt.t.get(sid).get("value_label")
        if cur not in (None, "OFF", "None", "Always ON") and sid not in prev_set:
            warns.append(f"{key} is already set to {cur} in your tune (another feature or the base map uses it). Writing “{name}” will replace that.")
    for fname, keys in other_features:
        for key in keys & set(seen):
            warns.append(f"Your feature “{fname}” also drives {key.replace('pin:', 'output ')}. Whichever is written last wins.")
    return errors, warns


def write_all(pt, items, feature_name, mapping, prev):
    return pt.atomic(_write_all, pt, items, feature_name, mapping, prev)


def _write_all(pt, items, name, mapping, prev):
    changes = pt.clear(prev)
    alloc, notes = {"slots": [], "pins": [], "settings": []}, []
    pt._reserved = {it.get("pin") for it in items if it["kind"] == "gp" and it.get("pin")}
    items = sorted(items, key=lambda it: it["kind"] != "gp")   # pins the user picked are claimed first
    for it in items:
        if it["kind"] == "gp":
            if not it.get("pin"):
                raise ValueError(f"Choose which output “{it['label']}” switches (the box on the block)")
            pt._reserved.discard(it["pin"])
            r = pt._write_outputs(it["blocks"], it["pin"], it["label"], mapping)
            if "need" in r:
                return r
            changes += r["changes"]; alloc["slots"] += r["slots"]; alloc["pins"] += r["pins"]
            notes.append(f"{it['label']}: GP Output driving {it['pin']}")
        else:
            r = _write_recipe(pt, recipe(it["recipe"]), it.get("ports", {}), it.get("params", {}), name, mapping, alloc)
            if "need" in r:
                return r
            changes += r["changes"]; notes += r["notes"]
    pt._reserved = set()
    net = {}
    for c in changes:   # one line per setting: value before this write -> value after it
        net[c["label"]] = {**c, "was": net[c["label"]]["was"]} if c["label"] in net else dict(c)
    changes = [c for c in net.values() if str(c.get("was")) != str(c.get("now"))]
    return {"changes": changes, "notes": notes, "alloc": alloc}


def _write_recipe(pt, R, ports, param_values, label, mapping, alloc):
    changes, notes = [], []
    for setting, value in R["fixed"]:
        changes.append(pt.set(_sid(pt, setting), value))
    for p in R["params"]:
        if p["label"] in param_values and param_values[p["label"]] not in (None, ""):
            changes.append(pt.set(_sid(pt, p["setting"]), param_values[p["label"]]))
    for port in R["ports"]:
        data = ports.get(port["id"]) or {}
        natives = {n["what"]: n for n in port.get("natives", [])}
        used = set()
        for n in data.get("natives", []):
            nat = natives.get(n["what"])
            if nat:
                changes.append(pt.set(_sid(pt, nat["setting"]), n["value"]))
                used.add(n["what"])
        for what, nat in natives.items():   # unused native lockouts are switched off (0 = no lockout)
            if what not in used and nat["ops"][0] == ">":
                changes.append(pt.set(_sid(pt, nat["setting"]), 0))
        sid = _sid(pt, port["setting"])
        opts = pt.t.get(sid)["options"]
        if data.get("blocks"):
            free = [o for o in pt.free_outputs() if o.startswith("Virtual Aux") and o in opts and o not in getattr(pt, "_reserved", set())]
            if not free:
                raise ValueError("No free Virtual Aux left to carry this logic")
            r = pt._write_outputs(data["blocks"], free[0], label, mapping)
            if "need" in r:
                return r
            changes += r["changes"]; alloc["slots"] += r["slots"]; alloc["pins"] += r["pins"]
            changes.append(pt.set(sid, free[0]))
            notes.append(f"{R['title']} › {port['label']}: built on {free[0]}")
        elif data.get("direct"):
            if data["direct"] not in opts:
                raise ValueError(f"{data['direct']} can't be used for {port['label']}")
            changes.append(pt.set(sid, data["direct"]))
            notes.append(f"{R['title']} › {port['label']}: {data['direct']}")
        elif port.get("require_switch"):
            raise ValueError(f"{R['title']} needs a switch (e.g. your clutch switch) wired into “{port['label']}”, "
                             "otherwise it would act whenever the other conditions are met.")
        elif port.get("optional") or not data.get("natives"):
            changes.append(pt.set(sid, "OFF"))
        else:
            changes.append(pt.set(sid, "Always ON"))
        alloc["settings"].append(sid)
    return {"changes": changes, "notes": notes}
