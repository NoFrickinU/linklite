"""Files PCLink itself reads and writes as plain XML.

.lte  = "Link table information, used to store a single table as a file for importing and exporting" (PCLink help).
        PCLink's table Import dialog opens in <PCLink folder>\\Calibrations, so LinkLite drops files there.
.llfx / .llf5 = PCLink layout (pages, gauges). LinkLite adds a page for your project.
Basemaps (.pclx / .pcl5) are encrypted, so settings can't be written; LinkLite makes a setup sheet for those.
"""
import re, uuid
import xml.etree.ElementTree as ET
from pathlib import Path

from . import helpdocs

FALLBACK = {"Engine Speed": 1000, "MAP": 1001, "ECT": 1004, "IAT": 1011, "TP (Main)": 1078, "Batt Voltage": 1081,
            "Fuel Pressure": 1013, "Oil Pressure": 1012, "Lambda 1": 3040, "Lambda 2": 3041, "Lambda Target": 2936,
            "Driven Wheel Speed": 1462, "Gear": 2587}
_cache = {}


def params():
    """name -> DataId from the installed PCLink's DefaultParameterConfig.rtcr (matches that PCLink version)."""
    d = helpdocs.find_pclink_dir()
    key = str(d)
    if key not in _cache:
        out = dict(FALLBACK)
        f = d / "DefaultParameterConfig.rtcr" if d else None
        if f and f.exists():
            for m in re.finditer(r'DataId="(\d+)" Name="([^"]+)"', f.read_text(errors="ignore")):
                out[m.group(2)] = int(m.group(1))
        _cache[key] = out
    return _cache[key]


def pid(name):
    return params().get(name, 0)


def kind():
    d = helpdocs.find_pclink_dir()
    if not d:
        return "G4X"
    if "G5" in d.name or ((d / "Layouts").exists() and list((d / "Layouts").glob("*.llf5"))):
        return "G5"
    return "G4X"


def _f(x):
    return repr(float(x)).rstrip("0").rstrip(".") if float(x) != int(float(x)) else str(int(float(x)))


def write_lte(path, x_id, y_id, xs, ys, cells):
    """cells: list of rows (one per Y axis value), each with one value per X axis value."""
    flat = [v for row in cells for v in row]
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        '<?xml version="1.0"?>\r\n<LinkStorage Version="100" Type=".lte">\r\n'
        f'\t<LinkTableImportExportInfoV2 XAxisFunction="{x_id}" YAxisFunction="{y_id if ys else 0}" ColumnCount="{len(xs)}" '
        f'CellValues="{",".join(_f(v) for v in flat)}" XAxisValues="{",".join(_f(v) for v in xs)}" '
        f'YAxisValues="{",".join(_f(v) for v in ys or [])}" TableLockedToFocused="false"/>\r\n</LinkStorage>\r\n')
    return path


def read_lte(path):
    el = ET.parse(path).getroot().find("LinkTableImportExportInfoV2")
    if el is None:
        raise ValueError("Not a PCLink table file")
    nums = lambda s: [float(x) for x in s.split(",") if x.strip()]
    xs, ys, flat = nums(el.get("XAxisValues", "")), nums(el.get("YAxisValues", "")), nums(el.get("CellValues", ""))
    n = int(el.get("ColumnCount") or len(xs) or 1)
    rows = [flat[i:i + n] for i in range(0, len(flat), n)]
    return {"x_id": int(el.get("XAxisFunction", 0)), "y_id": int(el.get("YAxisFunction", 0)), "xs": xs, "ys": ys, "v": rows}


def _gid():
    return "{" + str(uuid.uuid4()).upper() + "}"


def layout_page(title, groups):
    """A PCLink page with digital gauges (3 channels each) plus a runtime value list of everything."""
    views, x = [], 2
    for i, g in enumerate(groups):
        views.append(f'\t\t\t\t\t<View Type="Digital Gauge" Left="{2 + (i % 6) * 160}" Top="{2 + (i // 6) * 250}" Width="158" Height="248" '
                      f'Locked="false" FontSize="0" Guid="{_gid()}">\r\n\t\t\t\t\t\t<DataIDGroups>\r\n'
                      f'\t\t\t\t\t\t\t<RuntimeViewDataIDGroup GroupID="0" DataIDs="{",".join(map(str, g))}"/>\r\n'
                      '\t\t\t\t\t\t</DataIDGroups>\r\n\t\t\t\t\t</View>\r\n')
    allids = [i for g in groups for i in g]
    top = 2 + ((len(groups) + 5) // 6) * 250
    views.append(f'\t\t\t\t\t<View Type="Runtime Value List" Left="2" Top="{top}" Width="478" Height="300" Locked="false" FontSize="0" '
                  f'Guid="{_gid()}" ColumnsCount="2" Caption="{title}" CaptionStrId="0" SortMode="0" BoldFont="false">\r\n'
                  f'\t\t\t\t\t\t<DataIDGroups>\r\n\t\t\t\t\t\t\t<RuntimeViewDataIDGroup GroupID="0" DataIDs="{",".join(map(str, allids))}"/>\r\n'
                  '\t\t\t\t\t\t</DataIDGroups>\r\n\t\t\t\t\t</View>\r\n')
    return (f'\t\t\t<Page Name="{title}" NameStrId="0" CurrentTableDataID="-1" CurrentSettingsView="{{00000000-0000-0000-0000-000000000000}}">\r\n'
            f'\t\t\t\t<Views>\r\n{"".join(views)}\t\t\t\t</Views>\r\n\t\t\t</Page>\r\n')


def write_layout(path, title, groups, base=None):
    """Copy of the user's layout (if given) with a LinkLite page added at the end; otherwise a one-page layout."""
    ext = ".llf5" if kind() == "G5" else ".llfx"
    path = Path(str(path) + ext)
    page = layout_page(title.replace('"', "'"), groups)
    if base and Path(base).exists():
        s = Path(base).read_text(errors="ignore")
        s = re.sub(r'\s*<Page Name="' + re.escape(title) + r'".*?</Page>', "", s, flags=re.S)
        s = s.replace("</Pages>", page + "\t\t</Pages>", 1)
    else:
        s = (f'<?xml version="1.0"?>\r\n<LinkStorage Version="100" Type="{ext}">\r\n\t<ViewLayout>\r\n'
             f'\t\t<Pages SelectedPage="{title}">\r\n{page}\t\t</Pages>\r\n\t</ViewLayout>\r\n</LinkStorage>\r\n')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(s)
    return path


def base_layout():
    d = helpdocs.find_pclink_dir()
    if not d or not (d / "Layouts").exists():
        return None
    for pat in ("DefaultLayout.*", "*.llf*"):
        hits = sorted((d / "Layouts").glob(pat))
        if hits:
            return hits[0]
    return None
