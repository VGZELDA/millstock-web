# Steel stock app API regression tests (auth, stock CRUD, production/sale/transfer, transactions)
import os
import uuid
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
TOKEN = "test_session_token_123"
H = {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}


def uniq_size():
    # unique thickness to avoid 409 clashes with existing data
    return round(1 + (uuid.uuid4().int % 100000) / 1000.0, 3)


@pytest.fixture(scope="module")
def created():
    ids = []
    yield ids
    for i in ids:
        requests.delete(f"{BASE_URL}/api/stock/{i}", headers=H)


def find_ids_by(thickness, grade):
    r = requests.get(f"{BASE_URL}/api/stock", headers=H)
    return [i for i in r.json() if i["thickness"] == thickness and i["grade"] == grade]


# --- Auth ---
class TestAuth:
    @pytest.mark.parametrize("path", ["/api/auth/me", "/api/stock", "/api/stock/summary", "/api/grades", "/api/transactions"])
    def test_401_without_token(self, path):
        assert requests.get(f"{BASE_URL}{path}").status_code == 401

    def test_401_bad_token(self):
        assert requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": "Bearer nope"}).status_code == 401

    def test_me(self):
        r = requests.get(f"{BASE_URL}/api/auth/me", headers=H)
        assert r.status_code == 200
        d = r.json()
        assert d["user_id"] == "user_test01" and d["email"] == "tester@example.com"


# --- Stock CRUD + operations ---
class TestStock:
    def test_create_grade_upper_and_409(self, created):
        t = uniq_size()
        body = {"thickness": t, "width": 1250, "length": 2500, "grade": " test_is2062 ", "category": "main", "initial_weight_mt": 10.5}
        r = requests.post(f"{BASE_URL}/api/stock", headers=H, json=body)
        assert r.status_code == 200, r.text
        d = r.json()
        created.append(d["item_id"])
        assert d["grade"] == "TEST_IS2062" and d["weight_mt"] == 10.5 and d["category"] == "main"
        assert "_id" not in d
        g = requests.get(f"{BASE_URL}/api/stock/{d['item_id']}", headers=H)
        assert g.status_code == 200 and g.json()["weight_mt"] == 10.5
        r2 = requests.post(f"{BASE_URL}/api/stock", headers=H, json={**body, "grade": "TEST_is2062"})
        assert r2.status_code == 409
        # same size in other category allowed
        r3 = requests.post(f"{BASE_URL}/api/stock", headers=H, json={**body, "category": "under_over", "initial_weight_mt": 0})
        assert r3.status_code == 200
        created.append(r3.json()["item_id"])

    def test_create_validation(self):
        r = requests.post(f"{BASE_URL}/api/stock", headers=H, json={"thickness": 0, "width": 10, "grade": "X"})
        assert r.status_code == 422
        r = requests.post(f"{BASE_URL}/api/stock", headers=H, json={"thickness": 5, "width": 10, "grade": ""})
        assert r.status_code == 422
        r = requests.post(f"{BASE_URL}/api/stock", headers=H, json={"thickness": 5, "width": 10, "grade": "X", "category": "bad"})
        assert r.status_code == 422

    def test_filters_summary_grades(self, created):
        t = uniq_size()
        r = requests.post(f"{BASE_URL}/api/stock", headers=H, json={"thickness": t, "width": 1500, "grade": "TEST_E250", "initial_weight_mt": 3})
        assert r.status_code == 200
        iid = r.json()["item_id"]
        created.append(iid)
        assert any(i["item_id"] == iid for i in requests.get(f"{BASE_URL}/api/stock?category=main", headers=H).json())
        assert not any(i["item_id"] == iid for i in requests.get(f"{BASE_URL}/api/stock?category=end_cutting", headers=H).json())
        gl = requests.get(f"{BASE_URL}/api/stock?grade=TEST_E250", headers=H).json()
        assert gl and all(i["grade"] == "TEST_E250" for i in gl)
        ql = requests.get(f"{BASE_URL}/api/stock", headers=H, params={"q": f"1500 x {t}"}).json()
        assert any(i["item_id"] == iid for i in ql)
        s = requests.get(f"{BASE_URL}/api/stock/summary", headers=H).json()
        for k in ["totals", "counts", "grand_total", "production_today", "sale_today"]:
            assert k in s
        assert set(s["totals"].keys()) == {"main", "end_cutting", "under_over"}
        assert "TEST_E250" in requests.get(f"{BASE_URL}/api/grades", headers=H).json()

    def test_production_sale_transfer_flow(self, created):
        t = uniq_size()
        r = requests.post(f"{BASE_URL}/api/stock", headers=H, json={"thickness": t, "width": 1000, "grade": "TEST_SAIL", "initial_weight_mt": 5})
        iid = r.json()["item_id"]
        created.append(iid)
        p = requests.post(f"{BASE_URL}/api/stock/{iid}/production", headers=H, json={"weight_mt": 2.25})
        assert p.status_code == 200 and p.json()["weight_mt"] == 7.25
        # oversell is now allowed (iteration 2) - covered in test_purchase_amend_api.py
        z = requests.post(f"{BASE_URL}/api/stock/{iid}/production", headers=H, json={"weight_mt": 0})
        assert z.status_code == 422
        s = requests.post(f"{BASE_URL}/api/stock/{iid}/sale", headers=H, json={"weight_mt": 1.25})
        assert s.status_code == 200 and s.json()["item"]["weight_mt"] == 6.0 and s.json()["transferred_mt"] == 0
        # sale with transfer to end cutting
        s2 = requests.post(f"{BASE_URL}/api/stock/{iid}/sale", headers=H, json={"weight_mt": 4, "transfer_to": "end_cutting"})
        assert s2.status_code == 200, s2.text
        d = s2.json()
        assert d["item"]["weight_mt"] == 0 and d["transferred_mt"] == 2.0
        tid = d["transfer_item_id"]
        created.append(tid)
        tgt = requests.get(f"{BASE_URL}/api/stock/{tid}", headers=H).json()
        assert tgt["category"] == "end_cutting" and tgt["weight_mt"] == 2.0 and tgt["thickness"] == t and tgt["grade"] == "TEST_SAIL"
        # partial transfer from end_cutting to under_over
        tr = requests.post(f"{BASE_URL}/api/stock/{tid}/transfer", headers=H, json={"to_category": "under_over", "weight_mt": 0.5})
        assert tr.status_code == 200 and tr.json()["item"]["weight_mt"] == 1.5
        created.append(tr.json()["transfer_item_id"])
        uo = requests.get(f"{BASE_URL}/api/stock/{tr.json()['transfer_item_id']}", headers=H).json()
        assert uo["weight_mt"] == 0.5 and uo["category"] == "under_over"
        # full transfer back to main (weight omitted) merges into original item
        tr2 = requests.post(f"{BASE_URL}/api/stock/{tid}/transfer", headers=H, json={"to_category": "main"})
        assert tr2.status_code == 200 and tr2.json()["transfer_item_id"] == iid and tr2.json()["transferred_mt"] == 1.5
        assert requests.get(f"{BASE_URL}/api/stock/{iid}", headers=H).json()["weight_mt"] == 1.5
        # same category / excess transfer
        assert requests.post(f"{BASE_URL}/api/stock/{iid}/transfer", headers=H, json={"to_category": "main"}).status_code == 400
        assert requests.post(f"{BASE_URL}/api/stock/{iid}/transfer", headers=H, json={"to_category": "end_cutting", "weight_mt": 99}).status_code == 400
        # transactions
        tx = requests.get(f"{BASE_URL}/api/transactions", headers=H, params={"item_id": iid}).json()
        types = [x["type"] for x in tx]
        assert types.count("sale") == 2 and "production" in types and "transfer" in types
        sales = requests.get(f"{BASE_URL}/api/transactions", headers=H, params={"type": "sale"}).json()
        assert sales and all(x["type"] == "sale" for x in sales)

    def test_delete_and_404(self):
        t = uniq_size()
        iid = requests.post(f"{BASE_URL}/api/stock", headers=H, json={"thickness": t, "width": 900, "grade": "TEST_DEL"}).json()["item_id"]
        assert requests.delete(f"{BASE_URL}/api/stock/{iid}", headers=H).status_code == 200
        assert requests.get(f"{BASE_URL}/api/stock/{iid}", headers=H).status_code == 404
        assert requests.delete(f"{BASE_URL}/api/stock/{iid}", headers=H).status_code == 404
        assert requests.post(f"{BASE_URL}/api/stock/{iid}/production", headers=H, json={"weight_mt": 1}).status_code == 404
