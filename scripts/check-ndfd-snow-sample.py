"""Read-only short-sample NDFD mosaic decoder. No backfill, no worker writes.

Uses NOAA-recommended wgrib2 to respect the archive grid scanning pattern.
Two explicitly labeled research cutoffs (not demonstrated event/issue starts).
Only full, publisher-listed objects within a byte bound are decoded.
"""
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

spec = importlib.util.spec_from_file_location("archive_inventory", Path(__file__).with_name("check-ndfd-snow-archive.py"))
archive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)
status_spec = importlib.util.spec_from_file_location("archive_status", Path(__file__).with_name("check-ndfd-archive.py"))
archive_status = importlib.util.module_from_spec(status_spec)
status_spec.loader.exec_module(archive_status)
MAX_OBJECT = 16 * 1024 * 1024
CUTS = (("2026-12-19", "2026-12-20T00:00:00Z"),
        ("2026-12-30", "2026-12-31T00:00:00Z"))
# Same representative upper locations as worker/observations.js. These are
# target coordinates, not asserted elevations of the archive cells.
POINTS = (
    ("kirkwood", 38.665, -120.068),
    ("heavenly", 38.923, -119.897),
    ("northstar", 39.238, -120.139),
    ("alpine", 39.150, -120.250),
    ("palisades", 39.181, -120.270),
    ("rose", 39.310, -119.885),
)

def timestamp(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))

def choose_object(day, cutoff, listing):
    if listing["truncated"]:
        raise ValueError("cannot select most recent object from truncated listing")
    prefix = "wmo/snow/" + day.replace("-", "/") + "/"
    candidates = []
    for item in listing["objects"]:
        match = re.fullmatch(re.escape(prefix) + r"YSUZ98_KWBN_(\d{12})", item["key"])
        if not match:
            continue
        label = dt.datetime.strptime(match.group(1), "%Y%m%d%H%M").replace(tzinfo=dt.timezone.utc)
        modified = timestamp(item["lastModified"])
        if label.date().isoformat() == day and label <= modified <= timestamp(cutoff):
            candidates.append((label, modified, item))
    if not candidates:
        raise ValueError("no explicitly listed YSUZ98 sample before research cutoff")
    candidates.sort(key=lambda row: (row[0], row[1]), reverse=True)
    item = candidates[0][2]
    if not 0 < item["bytes"] <= MAX_OBJECT:
        raise ValueError("selected object exceeds byte bound")
    return item

def get_object(item):
    url = archive.BUCKET + urllib.parse.quote(item["key"], safe="/")
    req = urllib.request.Request(url, headers={"User-Agent": "Ridgepop-archive-audit/1.0"})
    with urllib.request.urlopen(req, timeout=30) as response:
        if response.status != 200 or urllib.parse.urlsplit(response.geturl()).hostname != urllib.parse.urlsplit(archive.BUCKET).hostname:
            raise ValueError("unexpected file response")
        body = response.read(MAX_OBJECT + 1)
        if len(body) != item["bytes"] or len(body) > MAX_OBJECT:
            raise ValueError("file size differs from scoped listing")
        # If present, the object version clock must still agree with inventory.
        from email.utils import parsedate_to_datetime
        header = response.headers.get("Last-Modified")
        if not header or parsedate_to_datetime(header) != timestamp(item["lastModified"]):
            raise ValueError("object modification clock differs from scoped listing")
    return body

def run_decoder(args):
    completed = subprocess.run(args, check=True, capture_output=True, text=True,
                               timeout=75, env={**os.environ, "OMP_NUM_THREADS": "2"})
    if len(completed.stdout) > 100_000 or len(completed.stderr) > 20_000:
        raise ValueError("decoder output outside bounded sample")
    return completed.stdout.strip()

def decode(item, body, cutoff, tool):
    with tempfile.TemporaryDirectory(prefix="ndfd-audit-") as temp:
        path = str(Path(temp) / "sample.grb2")
        Path(path).write_bytes(body)
        status = archive_status.inspect(Path(path))
        verbose = run_decoder([tool, path, "-d", "1", "-V"])
        grid = run_decoder([tool, path, "-d", "1", "-grid"])
        args = [tool, path, "-s", "-T", "-start_FT", "-end_FT"]
        for _, lat, lon in POINTS:
            args.extend(["-lon", str(lon), str(lat)])
        lines = run_decoder(args).splitlines()
        if not 0 < len(lines) <= 80 or len(status["messages"]) != len(lines):
            raise ValueError("invalid or mismatched record count")
        # Preserve decoder output exactly. It remains a mosaic sample and the
        # numerical rows must not be treated as matched WFO forecast values.
        print(json.dumps({"state": "decoded-research-sample", "researchCutoffUTC": cutoff,
                          "object": item, "sha256": hashlib.sha256(body).hexdigest(),
                          "grid": grid, "firstFieldMetadata": verbose,
                          "targetPoints": POINTS, "inventoryWithValues": lines,
                          "productStatus": status, "operationalStatusOnly": status["operationalStatusOnly"],
                          "originalPointGridMatch": "not established", "backfill": "none"}), flush=True)

def main():
    tool = shutil.which("wgrib2")
    if not tool:
        print(json.dumps({"state": "decoder-unavailable", "backfill": "none"}))
        return
    try:
        # Some wgrib2 builds exit 8 after printing version without a file.
        # Do not permit that code for any actual grid decoding command.
        version = subprocess.run([tool, "-version"], capture_output=True, text=True, timeout=15)
        version_text = (version.stdout + version.stderr).strip()
        if version.returncode not in (0, 8) or len(version_text) > 2000 or not re.search(r"\b3\.8\.0\b", version_text):
            raise ValueError("decoder version not established: " + version_text[:200])
        print(json.dumps({"decoder": version_text, "versionExit": version.returncode, "source": archive.BUCKET,
                          "product": "YSUZ98_KWBN (NDFD snowfall accumulation)", "purpose": "research only"}), flush=True)
        for day, cutoff in CUTS:
            listing = archive.read_list("wmo/snow/" + day.replace("-", "/") + "/")
            item = choose_object(day, cutoff, listing)
            body = get_object(item)
            decode(item, body, cutoff, tool)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(json.dumps({"state": "sample-unavailable", "reason": str(exc)[:300],
                          "decoderDiagnostic": (getattr(exc, "stderr", "") or "")[:600],
                          "originalPointGridMatch": "not established", "backfill": "none"}), flush=True)

def self_test():
    day = "2026-12-19"
    cutoff = "2026-12-20T00:00:00Z"
    prefix = "wmo/snow/2026/12/19/"
    def item(key, stamp, size=20):
        return {"key": prefix + key, "lastModified": stamp, "bytes": size}
    first = item("YSUZ98_KWBN_202612192230", "2026-12-19T22:40:00Z")
    expected = item("YSUZ98_KWBN_202612192300", "2026-12-19T23:10:00Z")
    late = item("YSUZ98_KWBN_202612192355", "2026-12-20T00:01:00Z")
    other = item("YSRZ98_KWBN_202612192359", "2026-12-19T23:59:00Z")
    listing = {"truncated": False, "objects": [first, expected, late, other]}
    assert choose_object(day, cutoff, listing) == expected
    for bad in ({"truncated": True, "objects": listing["objects"]},
                {"truncated": False, "objects": [late, other]},
                {"truncated": False, "objects": [{**expected, "bytes": MAX_OBJECT + 1}]}):
        try:
            choose_object(day, cutoff, bad)
        except ValueError:
            pass
        else:
            raise AssertionError("unqualified sample selected")
    assert len(POINTS) == len({p[0] for p in POINTS}) == 6
    print("NDFD archive sample selection fixtures passed")

if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit("usage: check-ndfd-snow-sample.py [--self-test]")
