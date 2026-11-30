"""Dyno mini-game: a made-up but believable turbo 4-cylinder on a virtual dyno.

The player edits fuel (VE %) and ignition (degrees) per RPM band and a boost target, then does a pull.
Hidden "true" engine data decides lambda, knock and power, so you tune it like a real car:
read lambda, fix fuel, add timing until it stops making power or starts knocking.
Numbers are for learning only and must never be copied into a real map.
"""
import math

BANDS = [2000, 3000, 4000, 5000, 6000, 7000, 8000]
STAGES = {1: {"name": "Stage 1: Naturally aspirated", "boost": 0},
          2: {"name": "Stage 2: Low boost (0.5 bar)", "boost": 50},
          3: {"name": "Stage 3: 1.0 bar", "boost": 100},
          4: {"name": "Stage 4: 1.5 bar", "boost": 150}}
LAMBDA_TARGET = {"na": 0.88, "boost": 0.80}


def _interp(xs, ys, x):
    if x <= xs[0]: return ys[0]
    if x >= xs[-1]: return ys[-1]
    for i in range(len(xs) - 1):
        if xs[i] <= x <= xs[i + 1]:
            f = (x - xs[i]) / (xs[i + 1] - xs[i])
            return ys[i] + f * (ys[i + 1] - ys[i])


def true_ve(rpm):
    ve = 72 + 24 * math.exp(-((rpm - 5800) / 2300) ** 2)
    ve -= 7 * math.exp(-((rpm - 4300) / 450) ** 2)   # intake resonance dip: the lean spot to find
    ve -= max(0, rpm - 7300) / 60
    return ve


def boost_at(rpm, target):
    return target * min(1, max(0, (rpm - 2800) / 1700))


def mbt(rpm, mapk):
    return 18 + 14 * min(rpm, 6000) / 6000 - 0.09 * max(0, mapk - 100)


def knock_limit(rpm, mapk, lam):
    lim = mbt(rpm, mapk) + 3 - 0.07 * max(0, mapk - 100) - 40 * max(0, lam - 0.84) * (mapk > 105)
    if rpm < 3500 and mapk > 105:
        lim -= (3500 - rpm) / 250   # low-RPM boost is knock-prone
    return lim


def default_tune():
    return {"fuel": [72, 76, 78, 84, 88, 86, 72], "ign": [14, 16, 18, 20, 22, 22, 22], "boost": 0}


def optimum(stage):
    b = STAGES[stage]["boost"]
    fuel = [round(true_ve(r), 1) for r in BANDS]
    ign = []
    for r in BANDS:
        lim = 99
        for x in range(max(1500, r - 1000), min(8000, r + 1000) + 1, 100):
            mp = 100 + boost_at(x, b)
            lam = LAMBDA_TARGET["boost" if mp > 105 else "na"] * true_ve(x) / _interp(BANDS, fuel, x)
            lim = min(lim, knock_limit(x, mp, lam) - 1.5)
        ign.append(round(min(mbt(r, 100 + boost_at(r, b)), lim), 1))
    return {"fuel": fuel, "ign": ign, "boost": b}


def pull(tune, stage, disp=2.4):
    cap = STAGES[stage]["boost"]
    b = max(0, min(cap, float(tune.get("boost", 0))))
    fuel, ign = tune["fuel"], tune["ign"]
    out = {"rpm": [], "hp": [], "tq": [], "lam": [], "map": [], "knock": [], "egt": []}
    damage, knocks, leans, blown = 0.0, 0, 0, None
    notes = {}
    for rpm in range(1500, 8001, 100):
        mp = 100 + boost_at(rpm, b)
        boosted = mp > 105
        target = LAMBDA_TARGET["boost" if boosted else "na"]
        tve, uve = true_ve(rpm), max(20, _interp(BANDS, fuel, rpm))
        lam = target * tve / uve
        adv = _interp(BANDS, ign, rpm)
        m, kl = mbt(rpm, mp), knock_limit(rpm, mp, lam)
        eff_l = max(0.2, 1 - 2.2 * (lam - 0.88) ** 2 - (0.6 * (lam - 1.1) if lam > 1.1 else 0))
        eff_i = 1 - 0.0022 * (m - adv) ** 2 if adv < m else 1 - 0.0008 * (adv - m) ** 2
        kn = max(0.0, adv - kl)
        tq = 92 * disp * (tve / 100) * (mp / 100) * eff_l * max(0.3, eff_i) * (1 - 0.06 * kn)
        egt = 760 + 900 * max(0, lam - 0.8) + 9 * max(0, m - adv) + 0.9 * (mp - 100)
        band = min(range(len(BANDS)), key=lambda i: abs(BANDS[i] - rpm))
        if kn > 0:
            knocks += 1
            damage += kn * (mp / 100) ** 2 * 0.9
            notes.setdefault(band, []).append("knock")
        if boosted and lam > 0.86:
            leans += 1
            damage += (lam - 0.86) * 60 * (mp / 100)
            notes.setdefault(band, []).append("lean")
        for k, v in (("rpm", rpm), ("hp", tq * rpm / 7121), ("tq", tq), ("lam", lam), ("map", mp), ("knock", kn), ("egt", egt)):
            out[k].append(round(v, 3 if k == "lam" else 1))
        if damage >= 100:
            blown = rpm
            break
    # feedback per band, like a dyno operator would give
    tips = []
    for i, r in enumerate(BANDS):
        idx = [j for j, x in enumerate(out["rpm"]) if abs(x - r) <= 500]
        if not idx:
            continue
        lam = sum(out["lam"][j] for j in idx) / len(idx)
        mp = out["map"][idx[len(idx) // 2]]
        target = LAMBDA_TARGET["boost" if mp > 105 else "na"]
        err = (lam / target - 1) * 100
        if abs(err) > 2.5:
            tips.append({"band": i, "rpm": r, "kind": "lean" if err > 0 else "rich",
                         "text": f"{r} RPM: λ {lam:.2f} vs target {target:.2f}. {'Add' if err > 0 else 'Remove'} about {abs(err):.0f}% fuel."})
        if any(out["knock"][j] > 0 for j in idx):
            tips.append({"band": i, "rpm": r, "kind": "knock", "text": f"{r} RPM: knock! Pull 2-3° of timing here."})
        elif all(out["knock"][j] == 0 for j in idx):
            m = mbt(r, mp)
            adv = ign[i]
            if adv < m - 3:
                tips.append({"band": i, "rpm": r, "kind": "timid", "text": f"{r} RPM: no knock and power still climbing with timing. Try +1-2°."})
    peak = max(out["hp"]) if out["hp"] else 0
    opt = optimum(stage)
    opt_peak = max(pull_raw(opt, stage, disp))
    safe = blown is None and knocks == 0 and leans == 0
    pct = peak / opt_peak if opt_peak else 0
    stars = 0 if not safe else 3 if pct >= 0.97 else 2 if pct >= 0.9 else 1
    return {**out, "peak_hp": round(peak, 1), "peak_tq": round(max(out["tq"] or [0]), 1), "damage": round(min(100, damage), 1),
            "blown": blown, "knocks": knocks, "leans": leans, "safe": safe, "stars": stars, "pct": round(pct * 100),
            "tips": tips[:8], "boost_used": b}


def pull_raw(tune, stage, disp=2.4):
    b = tune["boost"]
    res = []
    for rpm in range(1500, 8001, 100):
        mp = 100 + boost_at(rpm, b)
        lam = LAMBDA_TARGET["boost" if mp > 105 else "na"] * true_ve(rpm) / max(20, _interp(BANDS, tune["fuel"], rpm))
        adv, m = _interp(BANDS, tune["ign"], rpm), mbt(rpm, mp)
        eff_l = max(0.2, 1 - 2.2 * (lam - 0.88) ** 2)
        eff_i = 1 - 0.0022 * (m - adv) ** 2 if adv < m else 1 - 0.0008 * (adv - m) ** 2
        res.append(92 * disp * (true_ve(rpm) / 100) * (mp / 100) * eff_l * eff_i * rpm / 7121)
    return res
