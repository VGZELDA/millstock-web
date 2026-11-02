# Grade-key normalization tests (case/space/special-char insensitive grade matching), sorting, grades list.
# Only creates items with grades normalizing to TESTX; cleanup deletes ONLY grade_key TESTX items + their txns.
import os
import re
import subprocess
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("EXPO_PUBLIC_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().strip('"').rstrip("/")
API = f"{BASE_URL}/api"
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}


def gkey(g):
    return re.sub(r"[^A-Z0-9]", "", str(g or "").upper())


def cleanup():
    subprocess.run(["mongosh", "test_database", "--quiet", "--eval",
                    'db.stock_items.deleteMany({grade_key:"TESTX"}); db.stock_items.deleteMany({grade:"TESTX"});'
                    'db.transactions.deleteMany({grade_key:"TESTX", user_name:"Test Operator"});'
                    'db.transactions.deleteMany({grade:"TESTX", user_name:"Test Operator"});'], check=True)


@pytest.fixture(scope="module", autouse=True)
def _cleanup():
    cleanup()
    yield
    cleanup()


@pytest.fixture(scope="module")
def s():
    ss = requests.Session()
    ss.headers.update(H)
    return ss


state = {}


# --- Create stock with variants ---
class TestCreate:
    def test_create_base(self, s):
        r = s.post(f"{API}/stock", json={"thickness": 8, "width": 9901, "grade": "TestX", "initial_weight_mt": 5})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["grade"] == "TESTX" and d["weight_mt"] == 5
        state["a"] = d["item_id"]

    def test_variant_same_size_409(self, s):
        r = s.post(f"{API}/stock", json={"thickness": 8, "width": 9901, "grade": "tes-t x"})
        assert r.status_code == 409, r.text

    def test_variant_diff_size_adopts_spelling(self, s):
        r = s.post(f"{API}/stock", json={"thickness": 10, "width": 9900, "grade": "t.e.s.t.x", "initial_weight_mt": 2})
        assert r.status_code == 200, r.text
        assert r.json()["grade"] == "TESTX"
        state["b"] = r.json()["item_id"]
        r = s.post(f"{API}/stock", json={"thickness": 6, "width": 9901, "grade": "testx", "length": 3000})
        assert r.status_code == 200 and r.json()["grade"] == "TESTX"
        state["c"] = r.json()["item_id"]

    def test_symbol_only_grade_422(self, s):
        r = s.post(f"{API}/stock", json={"thickness": 8, "width": 9902, "grade": "--- ."})
        assert r.status_code == 422, r.text


# --- Bulk entries resolve variants ---
class TestBulk:
    def test_bulk_variant_resolves_existing(self, s):
        r = s.post(f"{API}/entries/bulk", json={"type": "production", "rows": [{"size": "9901x8", "grade": "test x", "weight_mt": 1.5}]})
        assert r.status_code == 200, r.text
        assert r.json()["created_products"] == 0
        g = s.get(f"{API}/stock/{state['a']}").json()
        assert g["weight_mt"] == 6.5 and g["grade"] == "TESTX"

    def test_bulk_new_size_variant_spelling(self, s):
        r = s.post(f"{API}/entries/bulk", json={"type": "purchase", "rows": [{"size": "9903x4", "grade": "Test_X", "weight_mt": 1}]})
        assert r.status_code == 200 and r.json()["created_products"] == 1
        items = s.get(f"{API}/stock", params={"grade": "testx"}).json()
        new = [i for i in items if i["width"] == 9903]
        assert len(new) == 1 and new[0]["grade"] == "TESTX"
        state["d"] = new[0]["item_id"]


# --- Import rows resolve variants ---
class TestImportRows:
    def test_import_rows_updates_existing(self, s):
        r = s.post(f"{API}/stock/import-rows", json={"rows": [{"size": "9900x10", "grade": "tEsT-x", "weight_mt": 7, "category": "main"}]})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["updated"] == 1 and d["created"] == 0, d
        g = s.get(f"{API}/stock/{state['b']}").json()
        assert g["weight_mt"] == 7 and g["grade"] == "TESTX"


# --- PUT grade change ---
class TestUpdate:
    def test_put_variant_of_other_grade_adopts_existing(self, s):
        # create an item with a fresh grade TESTX-variant is the only one we're allowed; use a different size of TESTX
        r = s.put(f"{API}/stock/{state['d']}", json={"thickness": 4, "width": 9903, "grade": "test.x"})
        assert r.status_code == 200, r.text
        assert r.json()["grade"] == "TESTX"

    def test_put_clash_409(self, s):
        r = s.put(f"{API}/stock/{state['d']}", json={"thickness": 8, "width": 9901, "grade": "TEST X"})
        assert r.status_code == 409, r.text

    def test_put_same_key_different_spelling_no_duplicate_grade(self, s):
        # Changing spelling only (same key) should not create a second spelling in /grades
        r = s.put(f"{API}/stock/{state['d']}", json={"thickness": 4, "width": 9903, "grade": "TEST X"})
        assert r.status_code == 200, r.text
        grades = s.get(f"{API}/grades").json()
        variants = [g for g in grades if gkey(g) == "TESTX"]
        assert len(variants) == 1, f"duplicate spellings for key TESTX in /grades: {variants}; item grade={r.json()['grade']}"


# --- Filters / search / sort ---
class TestFilters:
    def test_stock_grade_filter(self, s):
        items = s.get(f"{API}/stock", params={"grade": "test-x"}).json()
        ids = {i["item_id"] for i in items}
        assert {state["a"], state["b"], state["c"], state["d"]} <= ids
        assert all(gkey(i["grade"]) == "TESTX" for i in items)

    def test_stock_q_search(self, s):
        items = s.get(f"{API}/stock", params={"q": "te stx"}).json()
        ids = {i["item_id"] for i in items}
        assert {state["a"], state["b"]} <= ids

    def test_txn_grade_filter_and_summary(self, s):
        t = s.get(f"{API}/transactions", params={"grade": "TEST-X"}).json()
        assert len(t) >= 4 and all(gkey(x["grade"]) == "TESTX" for x in t)
        sm = s.get(f"{API}/transactions/summary", params={"grade": "t e s t x"}).json()
        assert sm["production"]["count"] >= 1 and sm["purchase"]["count"] >= 1 and sm["opening"]["count"] >= 2

    def test_stock_sorted(self, s):
        items = s.get(f"{API}/stock").json()
        keys = [(gkey(i["grade"]), i["width"], i["thickness"], i["length"] or 0) for i in items]
        assert keys == sorted(keys)
        tx = [i for i in items if gkey(i["grade"]) == "TESTX"]
        assert [i["width"] for i in tx] == sorted(i["width"] for i in tx)

    def test_grades_no_dup_keys_real_data(self, s):
        grades = s.get(f"{API}/grades").json()
        keys = [gkey(g) for g in grades if gkey(g) != "TESTX"]
        assert len(keys) == len(set(keys)), [g for g in grades if keys.count(gkey(g)) > 1]
