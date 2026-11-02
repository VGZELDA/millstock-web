# Tests: /api/stock/import-rows lenient validation + /api/transactions filters + /api/transactions/summary
import os
from datetime import date

import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}
TODAY = date.today().isoformat()


@pytest.fixture(scope="module")
def s():
    ss = requests.Session()
    ss.headers.update(H)
    return ss


# ---- import-rows: lenient, returns skipped rows ----
class TestImportRows:
    def test_mixed_rows_saves_valid_and_skips_invalid(self, s):
        r = s.post(f"{BASE_URL}/api/stock/import-rows", json={"rows": [
            {"size": "1250x8", "grade": "TESTX", "weight_mt": 12.5, "category": "main"},
            {"size": "1500x10", "grade": "TESTX", "weight_mt": None, "category": "end_cutting"},
            {"size": "", "grade": "TESTX", "weight_mt": 3, "category": "main"},
            {"size": "1250x6", "grade": "", "weight_mt": 3, "category": "main"},
            {"size": None, "grade": None, "weight_mt": None, "category": None},
        ]})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["created"] + d["updated"] == 1
        reasons = {x["row"]: x["reason"] for x in d["skipped"]}
        assert set(reasons) == {2, 3, 4, 5}
        assert "Weight" in reasons[2] and "Size" in reasons[3] and "Grade" in reasons[4]
        items = s.get(f"{BASE_URL}/api/stock").json()
        it = [i for i in items if i["grade"] == "TESTX" and i["width"] == 1250 and i["thickness"] == 8 and i["category"] == "main"]
        assert it and abs(it[0]["weight_mt"] - 12.5) < 1e-6

    def test_all_invalid_returns_200_with_skips(self, s):
        r = s.post(f"{BASE_URL}/api/stock/import-rows", json={"rows": [{"size": "abc", "grade": "TESTX", "weight_mt": None}]})
        assert r.status_code == 200, r.text
        assert r.json()["created"] == 0 and len(r.json()["skipped"]) == 1

    def test_negative_weight_and_unknown_category_skipped(self, s):
        r = s.post(f"{BASE_URL}/api/stock/import-rows", json={"rows": [
            {"size": "1250x8", "grade": "TESTX", "weight_mt": -1},
            {"size": "1250x8", "grade": "TESTX", "weight_mt": 1, "category": "bogus"}]})
        assert r.status_code == 200, r.text
        assert len(r.json()["skipped"]) == 2

    def test_empty_rows_422(self, s):
        assert s.post(f"{BASE_URL}/api/stock/import-rows", json={"rows": []}).status_code == 422

    def test_unauth_401(self):
        assert requests.post(f"{BASE_URL}/api/stock/import-rows", json={"rows": [{"size": "1x1"}]}).status_code == 401


# ---- transactions filters ----
class TestTxnFilters:
    def test_grade_filter(self, s):
        r = s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX"})
        assert r.status_code == 200
        d = r.json()
        assert d and all(t["grade"] == "TESTX" for t in d)

    def test_type_and_category(self, s):
        d = s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX", "type": "opening", "category": "main"}).json()
        assert d and all(t["type"] == "opening" and t["category"] == "main" for t in d)

    def test_size_q_prefix(self, s):
        d = s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX", "q": "1250x8"}).json()
        assert d and all(t["size_label"].startswith("1250 x 8") for t in d)
        d2 = s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX", "q": "9999x1"}).json()
        assert d2 == []

    def test_date_range(self, s):
        d = s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX", "date_from": TODAY, "date_to": TODAY}).json()
        assert d and all(t["date"] == TODAY for t in d)
        assert s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX", "date_to": "2000-01-01"}).json() == []

    @pytest.mark.parametrize("bad", ["2026/01/01", "abc", "2026-13-40"])
    def test_invalid_date_422(self, s, bad):
        assert s.get(f"{BASE_URL}/api/transactions", params={"date_from": bad}).status_code == 422
        assert s.get(f"{BASE_URL}/api/transactions/summary", params={"date_to": bad}).status_code == 422


# ---- summary ----
class TestSummary:
    def test_summary_shape_and_matches_list(self, s):
        r = s.get(f"{BASE_URL}/api/transactions/summary", params={"grade": "TESTX"})
        assert r.status_code == 200, r.text
        sm = r.json()
        for t in ("production", "purchase", "sale", "transfer", "opening", "all"):
            assert t in sm and "count" in sm[t] and "total_mt" in sm[t]
        lst = s.get(f"{BASE_URL}/api/transactions", params={"grade": "TESTX"}).json()
        assert sm["all"]["count"] == len(lst)
        op = [t for t in lst if t["type"] == "opening"]
        assert sm["opening"]["count"] == len(op)
        assert abs(sm["opening"]["total_mt"] - sum(t["weight_mt"] for t in op)) < 1e-3

    def test_summary_unfiltered(self, s):
        sm = s.get(f"{BASE_URL}/api/transactions/summary").json()
        assert sm["all"]["count"] == sum(sm[t]["count"] for t in ("production", "purchase", "sale", "transfer", "opening"))

    def test_summary_q_and_category(self, s):
        sm = s.get(f"{BASE_URL}/api/transactions/summary", params={"grade": "TESTX", "q": "1250x8", "category": "end_cutting"}).json()
        assert sm["all"]["count"] == 0
