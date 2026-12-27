#!/usr/bin/env python3
import json
import sys
import threading
import time
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import app


def load_dashboard_data():
    text = (ROOT / "data.js").read_text(encoding="utf-8")
    payload = json.loads(text.split("=", 1)[1].strip().rstrip(";"))
    copies = [
        json.loads((ROOT / "dashboard-data.json").read_text(encoding="utf-8")),
        json.loads((ROOT / "Sources/HermesDashboard/Resources/dashboard-data.json").read_text(encoding="utf-8")),
    ]
    return payload, copies


class DashboardDataTests(unittest.TestCase):
    def test_canonical_copies_match_and_keep_unused_history(self):
        payload, copies = load_dashboard_data()
        for copy in copies:
            self.assertEqual(payload, copy)
        self.assertEqual(len(payload["strategies"]), 14)
        self.assertEqual(len(payload["jobs"]), 14)
        self.assertEqual(len(payload["tune_history"]), 129)
        self.assertIn("davis_weight", payload["strategy_config"])
        self.assertEqual(payload["kpis"]["nav"]["current"], 48102)


class LocalServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = app.ThreadingHTTPServer(("127.0.0.1", 0), app.DashboardHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def fetch(self, path):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}", timeout=8) as response:
            return response.status, response.read()

    def test_static_assets_and_health(self):
        for path in ("/", "/styles.css", "/app.js", "/data.js", "/backtest.js", "/vendor/chart.umd.min.js"):
            status, body = self.fetch(path)
            self.assertEqual(status, 200, path)
            self.assertTrue(body, path)
        status, body = self.fetch("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body.decode("utf-8"))["ok"], True)

    def test_portfolio_does_not_invent_account(self):
        status, body = self.fetch("/api/portfolio")
        payload = json.loads(body.decode("utf-8"))
        self.assertEqual(status, 200)
        self.assertIn("available", payload)
        if payload["available"] is False:
            self.assertNotIn("cash", payload)

    def test_quotes_proxy(self):
        status, body = self.fetch("/api/quotes?codes=sh000001,sz002340")
        payload = json.loads(body.decode("utf-8"))
        self.assertEqual(status, 200)
        self.assertIsInstance(payload, list)
        self.assertEqual({item["code"] for item in payload}, {"sh000001", "sz002340"})
        self.assertTrue(all("price" in item and "changePct" in item for item in payload))


if __name__ == "__main__":
    unittest.main()
