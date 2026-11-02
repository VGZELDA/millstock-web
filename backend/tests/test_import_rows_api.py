# Iteration 10: Opening stock via photo - POST /api/stock/import-rows (replace logic) + /api/entries/extract category
import json
import os
import uuid

import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
AUTH = {"Authorization": "Bearer test_session_token_123"}
IMG = "/tmp/open.jpg"


@pytest.fixture(scope="module")
def g():
    grade = f"TESTR{uuid.uuid4().hex[:5].upper()}"
    yield grade
    for i in requests.get(f"{BASE_URL}/api/stock", headers=AUTH, params={"grade": grade}).json():
        requests.delete(f"{BASE_URL}/api/stock/{i['item_id']}", headers=AUTH)


def post(rows, headers=AUTH):
    return requests.post(f"{BASE_URL}/api/stock/import-rows", headers=headers, json={"rows": rows})


def items(grade):
    return requests.get(f"{BASE_URL}/api/stock", headers=AUTH, params={"grade": grade}).json()


# Auth + validation
class TestValidation:
    def test_no_auth_401(self):
        assert post([{"size": "1x1", "grade": "TESTX", "weight_mt": 1}], headers={}).status_code == 401

    def test_empty_rows_422(self):
        assert post([]).status_code == 422

    def test_negative_weight_skipped(self):
        # lenient since iter 11: invalid rows are skipped with reasons, not 422
        r = post([{"size": "1x1", "grade": "TESTX", "weight_mt": -1}])
        assert r.status_code == 200 and len(r.json()["skipped"]) == 1

    def test_nan_weight_422(self):
        r = requests.post(f"{BASE_URL}/api/stock/import-rows", headers={**AUTH, "Content-Type": "application/json"},
                          data='{"rows":[{"size":"1x1","grade":"TESTX","weight_mt":NaN}]}')
        assert r.status_code == 422

    def test_missing_weight_skipped(self):
        r = post([{"size": "1x1", "grade": "TESTX"}])
        assert r.status_code == 200 and "Weight" in r.json()["skipped"][0]["reason"]

    def test_too_many_rows_422(self):
        assert post([{"size": "1x1", "grade": "TESTX", "weight_mt": 1}] * 501).status_code == 422


# Create / replace / skip / categories / txns
class TestImportRows:
    def test_create_categories_and_skips(self, g):
        r = post([
            {"size": "941x3", "grade": g.lower(), "weight_mt": 10.5, "category": "main"},
            {"size": "942*4", "grade": g, "weight_mt": 2.25, "category": "end_cutting"},
            {"size": "943 X 5", "grade": g, "weight_mt": 1.0, "category": "under_over"},
            {"size": "944x6", "grade": g, "weight_mt": 3, "category": None},
            {"size": "abc", "grade": g, "weight_mt": 1, "category": "main"},
            {"size": "945x6", "grade": "  ", "weight_mt": 1, "category": "main"},
            {"size": "946x6", "grade": g, "weight_mt": 1, "category": "bogus"},
        ])
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["created"] == 4 and d["updated"] == 0
        assert [s["row"] for s in d["skipped"]] == [5, 6, 7]
        assert "Size" in d["skipped"][0]["reason"] and "Grade" in d["skipped"][1]["reason"] and "category" in d["skipped"][2]["reason"]
        got = {(i["width"], i["thickness"], i["category"]): i["weight_mt"] for i in items(g)}
        assert got == {(941, 3, "main"): 10.5, (942, 4, "end_cutting"): 2.25, (943, 5, "under_over"): 1.0, (944, 6, "main"): 3}

    def test_replace_not_add(self, g):
        r = post([{"size": "941x3", "grade": g, "weight_mt": 4, "category": "main"},
                  {"size": "942x4", "grade": g, "weight_mt": 2.25, "category": "end_cutting"},
                  {"size": "942x4", "grade": g, "weight_mt": 7, "category": "main"}])
        d = r.json()
        assert d["created"] == 1 and d["updated"] == 2 and d["skipped"] == []
        got = {(i["width"], i["thickness"], i["category"]): i["weight_mt"] for i in items(g)}
        assert got[(941, 3, "main")] == 4 and got[(942, 4, "end_cutting")] == 2.25 and got[(942, 4, "main")] == 7

    def test_opening_txns_logged(self, g):
        it = next(i for i in items(g) if i["width"] == 941)
        txns = requests.get(f"{BASE_URL}/api/transactions", headers=AUTH, params={"item_id": it["item_id"]}).json()
        op = [t for t in txns if t["type"] == "opening"]
        # created 10.5 then replaced to 4 -> deltas 10.5 and -6.5
        assert sorted(t["weight_mt"] for t in op) == [-6.5, 10.5]
        assert all(t["user_name"] == "Test Operator" for t in op)
        assert any(t["balance_after"] == 4 for t in op)

    def test_unchanged_weight_no_txn(self, g):
        it = next(i for i in items(g) if i["width"] == 942 and i["category"] == "end_cutting")
        txns = requests.get(f"{BASE_URL}/api/transactions", headers=AUTH, params={"item_id": it["item_id"]}).json()
        assert len([t for t in txns if t["type"] == "opening"]) == 1

    def test_zero_weight_allowed(self, g):
        d = post([{"size": "941x3", "grade": g, "weight_mt": 0, "category": "main"}]).json()
        assert d["updated"] == 1
        assert next(i for i in items(g) if i["width"] == 941)["weight_mt"] == 0


# LLM extract returns per-row category (single call)
class TestExtractCategory:
    def test_extract_open_photo(self):
        if not os.path.exists(IMG):
            pytest.skip("no sample image")
        with open(IMG, "rb") as f:
            r = requests.post(f"{BASE_URL}/api/entries/extract", headers=AUTH,
                              files={"file": ("open.jpg", f, "image/jpeg")}, timeout=120)
        assert r.status_code == 200, r.text
        rows = r.json()["rows"]
        print(json.dumps(rows))
        by = {x["size"].replace(" ", "").lower(): x for x in rows}
        assert by["931x3"]["category"] == "main" and by["931x3"]["weight_mt"] == 10.5
        assert by["932x4"]["category"] == "end_cutting" and by["932x4"]["weight_mt"] == 2.25
        assert by["933x5"]["category"] == "under_over" and by["933x5"]["weight_mt"] == 1.0
        assert all(x["grade"] == "TESTX" for x in rows)
