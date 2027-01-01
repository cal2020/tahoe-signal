#!/usr/bin/env python3
"""Read-only public WxDE map availability probe; not a production adapter.

Follows the anonymous Summary Map link, then the public map's documented-by-UI
layer and fixed-marker detail GETs. Never submits a form or accesses account
pages. Does not export readings, identifiers, mobile locations or session data.
"""
import argparse
import datetime as dt
import http.cookiejar
import json
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

ROOT = "https://wxde.fhwa.dot.gov/"
HOST = urllib.parse.urlsplit(ROOT).netloc
BBOX = "40.0/-121.0/38.2/-119.3"
OBS = {"51139": "pavement-temperature", "51138": "surface-temperature",
       "51137": "surface-status"}
LIMIT = 2_000_000


class MapLink(HTMLParser):
    def __init__(self):
        super().__init__()
        self.link = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        href = a.get("href") or ""
        if tag == "a" and href.split(";")[0] == "/wdeMap.jsp":
            self.link = href


def safe_url(url):
    u = urllib.parse.urlsplit(url)
    if u.scheme != "https" or u.netloc != HOST:
        raise ValueError("unexpected navigation origin")
    return url


class SameOriginRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, safe_url(newurl))


def reader():
    op = urllib.request.build_opener(
        SameOriginRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def read(path):
        with op.open(safe_url(urllib.parse.urljoin(ROOT, path)), timeout=20) as r:
            body = r.read(LIMIT + 1)
            if len(body) > LIMIT:
                raise ValueError("response exceeds audit bound")
            return body
    return read


def map_rows(data):
    if not isinstance(data, dict):
        raise ValueError("unexpected layer response")
    result = []
    for values in data.values():
        if not isinstance(values, list) or len(values) % 6:
            raise ValueError("unexpected marker schema")
        for i in range(0, len(values), 6):
            row = values[i:i + 6]
            if row[4] is not None and row[5] is not None and row[4] != "" and row[5] != "":
                result.append(row)
    return result


def probe(read, clock):
    parser = MapLink()
    parser.feed(read(ROOT).decode("utf8", "replace"))
    if not parser.link:
        raise ValueError("public map navigation not found")
    read(parser.link)
    epoch = int(clock.timestamp() * 1000)
    counts, fixed = {}, set()
    for layer in ("RwisLayer", "MobileRwisLayer"):
        levels = json.loads(read(f"{layer}/GetZoomLevels"))
        if levels != [7]:
            raise ValueError("public map zoom schema changed")
        for code, name in OBS.items():
            rows = map_rows(json.loads(read(f"{layer}/{epoch}/7/{BBOX}/{code}")))
            counts[f"{layer}:{name}"] = len(rows)
            # Only fixed markers are eligible for detail. Never persist mobile
            # IDs, lat/lon, readings or movement; report layer counts only.
            if layer == "RwisLayer":
                for row in rows:
                    if not isinstance(row[0], int) or isinstance(row[0], bool) or row[0] <= 0:
                        raise ValueError("unexpected fixed marker identifier")
                    fixed.add(row[0])
    details = []
    for identity in sorted(fixed)[:3]:
        d = json.loads(read(f"RwisLayer/platformObs/{identity}/{epoch}/{BBOX}"))
        if not isinstance(d, dict) or not isinstance(d.get("obs"), list):
            raise ValueError("unexpected fixed detail schema")
        # Counts only. Clocks are source labels, not parsed into an invented
        # full UTC timestamp. Raw values and confidence numbers not exported.
        obs = d["obs"]
        details.append({
            "publicFixedStationName": d.get("tnm"),
            "surfaceFields": [{
                "field": field,
                "rows": sum(x.get("ot") == field for x in obs),
                "clockLabels": sorted({str(x.get("ts")) for x in obs if x.get("ot") == field and x.get("ts")}),
                "zeroConfidence": sum(x.get("ot") == field and str(x.get("cv")) == "0" for x in obs),
            } for field in ("essSurfaceStatus", "essSurfaceTemperature", "essPavementTemperature",
                            "essPavementSensorError")],
        })
    return {"mapSelectedTime": clock.isoformat(), "coarseBounds": BBOX,
            "markerCounts": counts, "uniqueFixedCandidates": len(fixed),
            "fixedDetailsInspected": details, "fixedDetailLimit": 3,
            "verifiedCorridorSurfaceObservations": 0,
            "scope": "Map availability only; no provider identity, redistribution rights, instrument independence, current operational activation or route coverage verified."}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--time", help="Explicit ISO UTC map-selection time (not observation time)")
    args = p.parse_args()
    clock = dt.datetime.fromisoformat(args.time.replace("Z", "+00:00")) if args.time else dt.datetime.now(dt.timezone.utc)
    if clock.utcoffset() != dt.timedelta(0):
        p.error("--time must specify UTC")
    if not args.time:
        clock = clock.replace(minute=clock.minute // 20 * 20, second=0, microsecond=0)
    try:
        print(json.dumps(probe(reader(), clock), indent=2))
    except urllib.error.HTTPError as e:
        print(json.dumps({"status": "source-unavailable", "httpStatus": e.code, "verifiedCorridorSurfaceObservations": 0}))
        return 1
    except Exception:
        # Exceptions can include request URI/session token; never echo them.
        print(json.dumps({"status": "probe-unavailable", "verifiedCorridorSurfaceObservations": 0}))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
