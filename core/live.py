"""Live data: Link "Generic Dash" CAN stream (read-only) or a built-in engine simulator.

Generic Dash layout is from the PCLink help (Device Specific CAN Information):
each frame = [frame index, 0, value A lo/hi, value B lo/hi, value C lo/hi], 16-bit unsigned, low byte first.
"""
import math, random, threading, time

from . import settings

# frame index -> 3 x (key, scale, offset)  => display = raw*scale + offset
GENERIC_DASH = {
    0: [("rpm", 1, 0), ("map", 1, 0), ("mgp", 1, -100)],
    1: [("baro", .1, 0), ("tps", .1, 0), ("inj_dc", .1, 0)],
    2: [("inj_dc2", .1, 0), ("inj_pw", .001, 0), ("ect", 1, -50)],
    3: [("iat", 1, -50), ("volts", .01, 0), ("maf", .1, 0)],
    4: [("gear", 1, 0), ("inj_timing", 1, 0), ("ign", .1, -100)],
    5: [("cam_in1", .1, 0), ("cam_in2", .1, 0), ("cam_ex1", -.1, 0)],
    6: [("cam_ex2", -.1, 0), ("lambda", .001, 0), ("lambda2", .001, 0)],
    7: [("trig_err", 1, 0), ("fault_codes", 1, 0), ("fuel_press", 1, 0)],
    8: [("oil_temp", 1, -50), ("oil_press", 1, 0), ("ws_lf", .1, 0)],
    9: [("ws_lr", .1, 0), ("ws_rf", .1, 0), ("ws_rr", .1, 0)],
    10: [("knock1", 5, 0), ("knock2", 5, 0), ("knock3", 5, 0)],
    11: [("knock4", 5, 0), ("knock5", 5, 0), ("knock6", 5, 0)],
    12: [("knock7", 5, 0), ("knock8", 5, 0), ("limit_flags", 1, 0)],
    13: [("aps", .1, 0), ("ethanol", 1, 0), ("status_bits", 1, 0)],
}
LIMIT_BITS = ["RPM Limit", "MAP Limit", "Speed Limit", "Max Ignition", "Anti-lag Ign Cut", "High Volts Limit",
              "Overrun", "Traction Limit", "Low Volts", "Launch RPM Limit", "", "GP RPM Limit 1",
              "Rotary Oil Pump", "GP RPM Limit 2", "E-Throttle Limit", "Cyclic Idle"]


def decode_generic_dash(data):
    if len(data) < 8 or data[0] not in GENERIC_DASH:
        return {}
    out = {}
    for i, (key, scale, off) in enumerate(GENERIC_DASH[data[0]]):
        raw = data[2 + 2 * i] | (data[3 + 2 * i] << 8)
        out[key] = round(raw * scale + off, 3)
    if "limit_flags" in out:
        f = int(out["limit_flags"])
        out["limits"] = [n for b, n in enumerate(LIMIT_BITS) if n and f >> b & 1]
    return out


def simulate(t, warm=1.0, lean=True, fault=None):
    """A believable drive cycle for demos: idle -> cruise -> boosted pull -> shift -> decel."""
    c = t % 40
    if c < 6:   rpm, tps = 900 + 30 * math.sin(t * 3), 0
    elif c < 14: rpm, tps = 900 + (c - 6) * 260, 18
    elif c < 22: rpm, tps = 3000 + (c - 14) * 560, 100
    elif c < 23: rpm, tps = 7480 - (c - 22) * 2400, 0
    elif c < 30: rpm, tps = 5100 + (c - 23) * 330, 100
    else:       rpm, tps = max(900, 7400 - (c - 30) * 650), 0
    boost = tps > 90 and rpm > 3200
    mapk = (100 + min(110, (rpm - 3200) * 0.06)) if boost else (35 if tps < 1 else 30 + tps * 1.5)
    target = 0.78 if mapk > 130 else (0.85 if mapk > 100 else 1.0)
    lean_spot = 0.06 if (lean and boost and 5200 < rpm < 6200) else 0  # deliberate lean area to find
    lam = target + lean_spot + random.uniform(-0.015, 0.015)
    knock = (random.random() < 0.05) * random.uniform(40, 220) if boost and rpm > 5500 else random.uniform(0, 15)
    ect = 20 + 70 * min(1.0, warm) + 4 * math.sin(t / 30)
    d = {
        "trig_err": 0, "rpm": round(rpm), "map": round(mapk, 1), "mgp": round(mapk - 100, 1), "tps": tps, "aps": tps,
        "lambda": round(lam, 3), "lambda_target": target, "ect": round(ect, 1), "iat": round(28 + (mapk > 120) * 18, 1),
        "ign": round(12 if mapk > 120 else (32 if tps else 18), 1), "knock1": round(knock), "volts": 14.1,
        "inj_dc": round(min(95, rpm * mapk / 20000), 1), "fuel_press": 300 + round(mapk - 100),
        "oil_press": round(100 + rpm / 20), "oil_temp": round(ect + 5), "gear": 2 if c < 22 else 3,
        "speed": round(rpm / 70 * (1 if c < 22 else 1.35)), "limits": ["RPM Limit"] if rpm > 7450 else [],
    }
    if fault in FAULTS:
        FAULTS[fault]["fn"](d, t, c, boost)
    return d


def _vac(d, t, c, b):
    if d["tps"] < 1: d.update(map=52, rpm=1150 + round(60 * math.sin(t * 2)), **{"lambda": round(1.12 + random.uniform(-.02, .02), 3)})
def _pump(d, t, c, b):
    drop = max(0, (d["rpm"] - 3500) / 4000) * (1.6 if b else .6)
    d["fuel_press"] = round(d["fuel_press"] - 120 * drop)
    if b: d["lambda"] = round(d["lambda"] + .1 * drop, 3)
def _boostleak(d, t, c, b):
    if d["map"] > 100: d["map"] = round(100 + (d["map"] - 100) * .3, 1); d["mgp"] = round(d["map"] - 100, 1); d["iat"] = 31
def _trig(d, t, c, b):
    if random.random() < .04: d["rpm"] = random.choice([9300, 11800, 120]); d["limits"] = ["RPM Limit"]
    d["trig_err"] = int(t * 1.3) % 256
def _alt(d, t, c, b):
    d["volts"] = round(12.1 - min(.8, t / 200), 2); d["lambda"] = round(d["lambda"] + .03, 3)

FAULTS = {
  "ect_open": {"title": "Cold-start mystery", "story": "Customer says the car starts hard, idles high and the fan never runs.",
    "fn": lambda d, t, c, b: d.update(ect=-40),
    "options": ["Thermostat stuck open", "ECT sensor open circuit / unplugged", "Cooling fan relay failed", "Head gasket"], "answer": 1,
    "explain": "ECT pinned at -40°C even after running means the ECU sees an open circuit (max voltage). A stuck thermostat would still slowly warm up. The ECU thinks it's freezing, so it adds lots of warm-up fuel and fast idle.",
    "confirm": "In PCLink check the ECT runtime and its analog input voltage (near 5 V = open circuit), and look for an ECT fault code. Wiggle the connector."},
  "thermostat": {"title": "Never warms up", "story": "Heater is weak and fuel economy is bad on the highway.",
    "fn": lambda d, t, c, b: d.update(ect=round(min(64, 25 + t * 1.2) + random.uniform(-.3, .3), 1)),
    "options": ["ECT sensor open circuit", "Thermostat stuck open", "Low coolant", "Water pump failed"], "answer": 1,
    "explain": "ECT rises normally but stalls around 60-65°C: the thermostat is letting coolant through the radiator too early. A failed sensor would read a fixed or crazy value; a dead pump or low coolant would overheat, not run cold.",
    "confirm": "Log ECT on a drive: it should climb to ~85-95°C and hold. Feel the upper radiator hose while cold: it shouldn't get hot early."},
  "vacuum_leak": {"title": "Lumpy lean idle", "story": "Idle is high and hunting after the intake manifold was refitted.",
    "fn": _vac, "options": ["Vacuum leak", "Weak fuel pump", "Wrong injector data", "Clogged air filter"], "answer": 0,
    "explain": "At idle MAP should be about 30-40 kPa; here it's ~52 kPa with lean lambda and high RPM. Unmetered air is getting in after the throttle. A weak pump would show at high load, not idle.",
    "confirm": "Watch MAP at idle in PCLink, then spray carb cleaner or use a smoke tester around the manifold, hoses and brake booster."},
  "weak_pump": {"title": "Leans out up top", "story": "Pulls hard, then feels flat near redline in boost.",
    "fn": _pump, "options": ["Boost leak", "Weak fuel pump / restriction", "Knock sensor fault", "Lambda sensor failing"], "answer": 1,
    "explain": "Fuel pressure drops as RPM and boost rise and lambda goes lean exactly there. Pressure should stay steady (or rise 1:1 with boost if referenced). That's a pump or filter that can't keep up: dangerous in boost.",
    "confirm": "Log Fuel Pressure with MAP and lambda on a pull. Check pump voltage at full load, the filter, and the regulator."},
  "boost_leak": {"title": "Lazy turbo", "story": "The car feels slow and the turbo whistles more than usual.",
    "fn": _boostleak, "options": ["Boost leak / blown coupler", "Wastegate stuck closed", "Vacuum leak", "Weak fuel pump"], "answer": 0,
    "explain": "MAP barely gets above atmospheric even at full throttle and high RPM, so pressure is escaping between the turbo and the throttle. A stuck-closed wastegate would make TOO much boost.",
    "confirm": "Compare MAP to your boost target and wastegate duty in PCLink. Pressure-test the intake tract with a boost leak tester."},
  "trigger_noise": {"title": "Random stumbles", "story": "Random misfires and the rev limiter seems to hit at low RPM.",
    "fn": _trig, "options": ["Crank/cam trigger signal noise", "Ignition coil failing", "Vacuum leak", "Bad ground on the dash"], "answer": 0,
    "explain": "Engine speed jumps to impossible values for a moment and the Trig 1 Error Counter keeps rising. The ECU is seeing a dirty trigger signal, so it miscounts teeth and cuts at the limiter.",
    "confirm": "In PCLink watch Trig 1 Error Counter and use the Trigger Scope. Check shielding, grounds, sensor gap and routing away from coil wires."},
  "alternator": {"title": "Dimming lights", "story": "Headlights flicker and it slowly gets harder to restart.",
    "fn": _alt, "options": ["Alternator not charging", "Injector deadtime table wrong", "Bad wideband", "Fuel pump failing"], "answer": 0,
    "explain": "Battery voltage is ~12 V and dropping while running. It should be 13.8-14.4 V. Low voltage also makes injectors open slower, so it runs a bit lean.",
    "confirm": "Watch Batt Voltage in PCLink with the engine running; check the alternator belt, fuse and wiring."},
  "knock_dead": {"title": "Too quiet", "story": "After a respray, the knock gauge never moves, even on big pulls.",
    "fn": lambda d, t, c, b: d.update(knock1=0), "options": ["Perfect tune, no knock at all", "Knock sensor unplugged / wiring broken", "Knock control turned off", "Lambda sensor dead"], "answer": 1,
    "explain": "A working knock sensor always shows a background noise level that rises with RPM. Flat zero means the ECU isn't hearing anything, which is the most dangerous kind of quiet.",
    "confirm": "Check the knock level runtimes rise with RPM in PCLink, and the sensor's connector, torque and wiring."},
}


class Live:
    def __init__(self):
        self.mode, self.fault = "off", None   # off | sim | can
        self.data, self.error, self.stamp = {}, "", 0
        self._stop = threading.Event()
        self._thread = None

    def start(self, mode, fault=None):
        self.stop()
        self.mode, self.error, self.data, self.fault = mode, "", {}, fault
        self._stop.clear()
        target = self._run_sim if mode == "sim" else self._run_can
        self._thread = threading.Thread(target=target, daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=2)
        self._thread, self.mode = None, "off"

    def _run_sim(self):
        t0 = time.time()
        while not self._stop.is_set():
            t = time.time() - t0
            self.data, self.stamp = simulate(t, warm=1 if self.fault else t / 60, lean=not self.fault, fault=self.fault), time.time()
            time.sleep(0.05)

    def _run_can(self):
        s = settings.load()
        try:
            import can
            bus = can.Bus(interface=s["can_interface"], channel=s["can_channel"], bitrate=int(s["can_bitrate"]))
        except Exception as e:
            self.error, self.mode = f"Couldn't open CAN adapter: {e}", "off"
            return
        base = int(s["can_id"])
        try:
            while not self._stop.is_set():
                msg = bus.recv(timeout=0.5)
                if msg is None:
                    if time.time() - self.stamp > 2:
                        self.error = f"No Generic Dash frames on ID {base}. Check PCLink CAN Setup and bitrate."
                    continue
                if msg.arbitration_id == base:
                    d = decode_generic_dash(bytes(msg.data))
                    if d:
                        self.data.update(d)
                        self.stamp, self.error = time.time(), ""
        finally:
            bus.shutdown()

    def snapshot(self):
        return {"mode": self.mode, "error": self.error, "age": round(time.time() - self.stamp, 2) if self.stamp else None,
                "data": dict(self.data)}


LIVE = Live()
