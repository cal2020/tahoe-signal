"""Controlled replay of the read-only map probe; no live requests."""
import datetime as dt
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("wxde", pathlib.Path(__file__).with_name("check-wxde-public-map.py"))
wxde = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wxde)


class ProbeTests(unittest.TestCase):
    def test_scope_and_privacy(self):
        import json
        calls = []
        def read(path):
            calls.append(path)
            if path == wxde.ROOT:
                return b'<a href="/wdeMap.jsp;session=anonymous?token=fixture">Summary Map</a>'
            if path.startswith("/wdeMap.jsp;"):
                return b"map"
            if path.endswith("/GetZoomLevels"):
                return b"[7]"
            if "platformObs" in path:
                self.assertIn("/123/", path)
                return json.dumps({"tnm": "Fixture station", "obs": [
                    {"ot": "essSurfaceStatus", "ts": "01-01 16:08", "cv": "0", "mv": "raw-private-value"},
                    {"ot": "essSurfaceTemperature", "ts": "01-01 16:08", "cv": "89"},
                ]}).encode()
            if path.startswith("RwisLayer/"):
                return json.dumps({"7": [123, "fixed-marker", 39, -120, "raw-reading", "raw-reading"]}).encode()
            if path.startswith("MobileRwisLayer/"):
                return json.dumps({"7": [999, "mobile-identifier", 39.1, -120.1, "private-value", "private-value"]}).encode()
            self.fail(path)
        output = wxde.probe(read, dt.datetime(2027, 1, 1, 16, 20, tzinfo=dt.timezone.utc))
        self.assertEqual(output["uniqueFixedCandidates"], 1)
        self.assertEqual(output["verifiedCorridorSurfaceObservations"], 0)
        self.assertEqual(output["markerCounts"]["MobileRwisLayer:surface-status"], 1)
        self.assertEqual(output["fixedDetailsInspected"][0]["surfaceFields"][0]["zeroConfidence"], 1)
        encoded = json.dumps(output)
        for marker in ("anonymous", "fixture?token", "private-value", "raw-reading", "mobile-identifier", "39.1", "-120.1"):
            self.assertNotIn(marker, encoded)
        self.assertFalse(any("MobileRwisLayer/platformObs" in path for path in calls))

    def test_schema_and_origin_reject(self):
        for invalid in ([], {"7": [1, 2]}, {"7": "not-a-list"}):
            with self.assertRaises(ValueError):
                wxde.map_rows(invalid)
        with self.assertRaises(ValueError):
            wxde.safe_url("https://another.example/map")


if __name__ == "__main__":
    unittest.main()
