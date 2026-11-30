import json, os
from pathlib import Path

DATA = Path(os.environ.get("DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
DATA.mkdir(parents=True, exist_ok=True)
_FILE = DATA / "settings.json"

DEFAULTS = {
    "pclink_dir": "",            # auto-detected if blank
    "logs_dir": "",              # where you save PCLink CSV exports
    "ollama_url": "http://127.0.0.1:11434",
    "model": "",                 # blank = first installed model
    "can_interface": "slcan",    # python-can interface: slcan, gs_usb, pcan, kvaser, vector...
    "can_channel": "COM3",
    "can_bitrate": 1000000,
    "can_id": 1000,              # Generic Dash base ID (PCLink default)
    "units": "metric",
    "projects_dir": "",          # blank = Documents\\LinkLite Projects
    "active_project": "",
}

def load():
    s = dict(DEFAULTS)
    if _FILE.exists():
        try: s.update(json.loads(_FILE.read_text()))
        except Exception: pass
    return s

def save(new):
    s = load()
    s.update({k: v for k, v in new.items() if k in DEFAULTS})
    _FILE.write_text(json.dumps(s, indent=2))
    return s

def read_json(name, default):
    p = DATA / name
    try: return json.loads(p.read_text()) if p.exists() else default
    except Exception: return default

def write_json(name, obj):
    (DATA / name).write_text(json.dumps(obj, indent=2))
