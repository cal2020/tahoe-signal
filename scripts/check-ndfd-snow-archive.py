"""Bounded, read-only NOAA NDFD archive inventory; not a forecast backfill.

NOAA registry: https://registry.opendata.aws/noaa-ndfd/
NCEI access: https://www.ncei.noaa.gov/products/weather-climate-models/national-digital-forecast-database
A WMO mosaic object is not proof of the original WFO JSON grid issue,
elevation or elapsed accumulation. No values are decoded or imported.
"""
import datetime as dt
import json
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

BUCKET = "https://noaa-ndfd-pds.s3.amazonaws.com/"
NS = "{http://s3.amazonaws.com/doc/2006-03-01/}"
LIMIT = 1_000_000
DATES = ("2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21",
         "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01")
SNOW_NAMES = {"snow", "snowfall", "snow_amt", "snow_amount", "snowamount",
              "snowaccum", "snow_accum", "snowaccumulation", "snow_accumulation"}

def parse_list(data, expected_prefix, limit):
    root = ET.fromstring(data)
    if root.tag != NS + "ListBucketResult" or root.findtext(NS + "Prefix") != expected_prefix:
        raise ValueError("wrong listing scope")
    state = root.findtext(NS + "IsTruncated")
    if state not in ("true", "false"):
        raise ValueError("missing truncation state")
    prefixes = [x.findtext(NS + "Prefix") for x in root.findall(NS + "CommonPrefixes")]
    objects = []
    for item in root.findall(NS + "Contents"):
        key = item.findtext(NS + "Key")
        stamp = item.findtext(NS + "LastModified")
        size = int(item.findtext(NS + "Size", "-1"))
        if not key or not key.startswith(expected_prefix) or size < 0 or not stamp:
            raise ValueError("malformed or wrong-scope object")
        if dt.datetime.fromisoformat(stamp.replace("Z", "+00:00")).tzinfo is None:
            raise ValueError("unqualified object clock")
        objects.append({"key": key, "lastModified": stamp, "bytes": size})
    if any(not p or not p.startswith(expected_prefix) for p in prefixes):
        raise ValueError("wrong-scope prefix")
    count = int(root.findtext(NS + "KeyCount", "-1"))
    if count != len(prefixes) + len(objects) or count > limit:
        raise ValueError("listing count mismatch")
    if len(set(prefixes)) != len(prefixes) or len({o["key"] for o in objects}) != len(objects):
        raise ValueError("duplicated listing data")
    return {"prefixes": prefixes, "objects": objects, "truncated": state == "true"}

def read_list(prefix, delimiter=None):
    params = {"list-type": 2, "prefix": prefix, "max-keys": 1000}
    if delimiter:
        params["delimiter"] = delimiter
    url = BUCKET + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "Ridgepop-archive-audit/1.0"})
    with urllib.request.urlopen(req, timeout=15) as response:
        if response.status != 200 or urllib.parse.urlsplit(response.geturl()).hostname != urllib.parse.urlsplit(BUCKET).hostname:
            raise ValueError("unexpected archive response")
        data = response.read(LIMIT + 1)
        if len(data) > LIMIT:
            raise ValueError("bounded archive response exceeded")
    return parse_list(data, prefix, 1000)

def snow_prefixes(inventory):
    return sorted(p for p in inventory["prefixes"]
                  if re.fullmatch(r"wmo/[a-zA-Z0-9_]+/", p)
                  and p.split("/")[1].lower() in SNOW_NAMES)

def report(day, listing):
    counts = {}
    rows = listing["objects"]
    # Derive headings from names only; storage timestamps do not establish issue time.
    for item in rows:
        key = item["key"].rsplit("/", 1)[-1]
        m = re.search(r"(?<![A-Z0-9])([A-Z]{4}[0-9]{2})(?![A-Z0-9])", key.upper())
        if m:
            counts[m[1]] = counts.get(m[1], 0) + 1
    return {"dateUTC": day, "state": ("bounded-page" if listing["truncated"] else
             "listed" if rows else "empty-listing"), "listedObjects": len(rows),
            "completeListing": not listing["truncated"], "headingCounts": counts,
            "examples": rows[:2],
            "originalPointGridMatch": "not established"}

def main():
    try:
        root = read_list("wmo/", "/")
        candidates = snow_prefixes(root)
        print(json.dumps({"state": "root-listed", "snowCandidates": candidates,
                          "parameterPrefixes": root["prefixes"], "truncated": root["truncated"]}), flush=True)
        # No guessed keys and no blind queries if the prefix cannot be identified.
        if root["truncated"] or len(candidates) != 1:
            print(json.dumps({"state": "snow-prefix-unresolved", "originalPointGridMatch": "not established"}))
            return
        for day in DATES:
            listing = read_list(candidates[0] + day.replace("-", "/") + "/")
            print(json.dumps(report(day, listing)), flush=True)
    except (OSError, ValueError, ET.ParseError) as exc:
        print(json.dumps({"state": "archive-read-unavailable", "reason": str(exc)[:250],
                          "originalPointGridMatch": "not established"}), flush=True)
        # Stop on the first failed request. No retries, no inferred absence.
    print(json.dumps({"state": "research-only", "originalPointGridMatch": "not established",
                      "backfill": "none"}), flush=True)

def self_test():
    def xml(prefix, count, truncated, items):
        return (f'<ListBucketResult xmlns="{NS[1:-1]}"><Prefix>{prefix}</Prefix>'
                f'<KeyCount>{count}</KeyCount><IsTruncated>{truncated}</IsTruncated>{items}</ListBucketResult>').encode()
    root = parse_list(xml("wmo/", 2, "false",
                          "<CommonPrefixes><Prefix>wmo/snow/</Prefix></CommonPrefixes>"
                          "<CommonPrefixes><Prefix>wmo/temp/</Prefix></CommonPrefixes>"), "wmo/", 1000)
    assert snow_prefixes(root) == ["wmo/snow/"]
    p = "wmo/snow/2026/12/20/"
    item = f"<Contents><Key>{p}YSUZ98.bin</Key><LastModified>2026-12-20T12:00:00Z</LastModified><Size>100</Size></Contents>"
    r = report("2026-12-20", parse_list(xml(p, 1, "true", item), p, 1000))
    assert r["state"] == "bounded-page" and r["headingCounts"] == {"YSUZ98": 1}
    assert r["originalPointGridMatch"] == "not established"
    assert report("2026-12-20", parse_list(xml(p, 0, "false", ""), p, 1000))["state"] == "empty-listing"
    for bad in (xml(p, 2, "false", item), xml(p, 1, "false", item.replace(p, "wrong/")),
                xml(p, 1, "false", item.replace("Z</LastModified>", "</LastModified>"))):
        try:
            parse_list(bad, p, 1000)
        except ValueError:
            pass
        else:
            raise AssertionError("invalid listing accepted")
    print("NDFD archive scope fixtures passed")

if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif sys.argv[1:] == []:
        main()
    else:
        raise SystemExit("usage: check-ndfd-snow-archive.py [--self-test]")
