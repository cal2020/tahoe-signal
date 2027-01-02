"""Recheck product status for the two exact displayed NDFD sample objects.

Scope: two read-only public NOAA requests. Never import snowfall amounts,
change the original WFO baseline, or issue notifications.
"""
import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys
import tempfile

HERE = Path(__file__).resolve().parent
RECEIPT = HERE.parent / "docs" / "ndfd-snow-sample-receipts-20270102.json"
EXPECTED = {
    "wmo/snow/2026/12/19/YSUZ98_KWBN_202612192347",
    "wmo/snow/2026/12/30/YSUZ98_KWBN_202612302347",
}


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


sample_reader = module("ndfd_sample_reader", "check-ndfd-snow-sample.py")
status_reader = module("ndfd_status_reader", "check-ndfd-archive.py")


def inspect_body(item, expected_hash, expected_messages, raw):
    if len(raw) != item["bytes"] or not 0 < len(raw) <= sample_reader.MAX_OBJECT:
        raise ValueError("archive size mismatch")
    if hashlib.sha256(raw).hexdigest() != expected_hash:
        raise ValueError("archive hash mismatch")
    with tempfile.TemporaryDirectory(prefix="ndfd-status-") as work:
        target = Path(work) / "sample.grb2"
        target.write_bytes(raw)
        receipt = status_reader.inspect(target)
    if len(receipt["messages"]) != expected_messages:
        raise ValueError("archive message count differs from decoded sample")
    return receipt


def validate_record(sample):
    normalized, decoded = sample["normalized"], sample["decoderOutput"]
    item, digest = normalized["object"], normalized["sha256"]
    if (item["key"] not in EXPECTED or
        normalized["source"] != sample_reader.archive.BUCKET + item["key"] or
        item != decoded["object"] or digest != decoded["sha256"] or
        not re.fullmatch(r"[0-9a-f]{64}", digest) or
        len(normalized["intervals"]) != 12 or
        len(decoded["inventoryWithValues"]) != 12):
        raise ValueError("unqualified canonical sample receipt")
    return item, digest


def main():
    samples = json.loads(RECEIPT.read_text())["samples"]
    records = [validate_record(s) for s in samples]
    if len(records) != 2 or {i["key"] for i, _ in records} != EXPECTED:
        raise ValueError("fixed archive sample roster changed")
    for item, digest in records:
        raw = sample_reader.get_object(item)
        receipt = inspect_body(item, digest, 12, raw)
        print(json.dumps({
            "state": "publisher-object-status-verified",
            "checkedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
            "source": sample_reader.archive.BUCKET + item["key"],
            "object": item, "sha256": receipt["sha256"],
            "messages": receipt["messages"],
            "statusCodes": receipt["statusCodes"],
            "operationalStatusOnly": receipt["operationalStatusOnly"],
            "admittedAsOriginalForecast": False,
            "statusTable": "https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/grib2_table1-3.shtml"
        }), flush=True)


def self_test():
    def msg(code):
        # Controlled minimal identification-section fixture, not a snowfall grid.
        section = bytearray(21)
        section[:4] = (21).to_bytes(4, "big")
        section[4] = 1
        section[12:19] = bytes((7, 234, 12, 20, 0, 0, 0))
        section[19] = code
        rest = (5).to_bytes(4, "big") + b"\x02"
        length = 16 + len(section) + len(rest) + 4
        return b"GRIB" + b"\0\0\0\x02" + length.to_bytes(8, "big") + section + rest + b"7777"
    raw = msg(0) + msg(1)
    item = {"bytes": len(raw)}
    digest = hashlib.sha256(raw).hexdigest()
    receipt = inspect_body(item, digest, 2, raw)
    assert receipt["statusCodes"] == [0, 1]
    assert not receipt["operationalStatusOnly"]
    assert not receipt["admittedAsOriginalForecast"]
    for h, n in (("0" * 64, 2), (digest, 1)):
        try:
            inspect_body(item, h, n, raw)
        except ValueError:
            pass
        else:
            raise AssertionError("unqualified archive accepted")
    records = [validate_record(s) for s in json.loads(RECEIPT.read_text())["samples"]]
    assert {i["key"] for i, _ in records} == EXPECTED
    retained = json.loads(RECEIPT.with_name("ndfd-snow-sample-status-20270102.json").read_text())["samples"]
    assert len(retained) == len(records) == 2
    for item, digest in records:
        matches = [r for r in retained if r["object"] == item and r["sha256"] == digest]
        assert len(matches) == 1
        r = matches[0]
        assert r["source"] == sample_reader.archive.BUCKET + item["key"]
        assert len(r["messages"]) == 12 and all(m["statusCode"] == 1 for m in r["messages"])
        assert r["statusCodes"] == [1] and not r["operationalStatusOnly"] and not r["admittedAsOriginalForecast"]
    print("NDFD fixed-sample status fixtures passed")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit("usage: check-ndfd-sample-status.py [--self-test]")
