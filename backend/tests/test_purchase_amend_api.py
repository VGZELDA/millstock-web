# Iteration 2: purchase, oversell (negative balance), size label order, amend product, amend/delete transactions
import os
import uuid
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}


def uniq():
    return round(1 + (uuid.uuid4().int % 100000) / 1000.0, 3)


@pytest.fixture(scope="module")
def created():
    ids = []
    yield ids
    for i in ids:
        requests.delete(f"{BASE_URL}/api/stock/{i}", headers=H)


def mk(created, weight=10, width=1250, length=None, category="main", grade="TEST_PUR"):
    t = uniq()
    body = {"thickness": t, "width": width, "grade": grade, "initial_weight_mt": weight, "category": category}
    if length:
        body["length"] = length
    r = requests.post(f"{BASE_URL}/api/stock", headers=H, json=body)
    assert r.status_code == 200, r.text
    created.append(r.json()["item_id"])
    return r.json(), t


def stock(iid):
    return requests.get(f"{BASE_URL}/api/stock/{iid}", headers=H).json()


def txns(iid):
    return requests.get(f"{BASE_URL}/api/transactions", headers=H, params={"item_id": iid}).json()


# --- Purchase ---
class TestPurchase:
    def test_purchase_adds_and_logs(self, created):
        before = requests.get(f"{BASE_URL}/api/stock/summary", headers=H).json()
        assert "purchase_today" in before
        it, _ = mk(created, weight=5)
        r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/purchase", headers=H, json={"weight_mt": 3.5, "note": "TEST bill"})
        assert r.status_code == 200 and r.json()["weight_mt"] == 8.5
        tx = txns(it["item_id"])
        p = [x for x in tx if x["type"] == "purchase"]
        assert len(p) == 1 and p[0]["weight_mt"] == 3.5 and p[0]["balance_after"] == 8.5
        after = requests.get(f"{BASE_URL}/api/stock/summary", headers=H).json()
        assert round(after["purchase_today"] - before["purchase_today"], 3) >= 3.5  # >= since parallel tests may add purchases
        assert requests.get(f"{BASE_URL}/api/transactions", headers=H, params={"type": "purchase"}).json()[0]["type"] == "purchase"

    def test_purchase_validation(self, created):
        it, _ = mk(created, weight=0)
        assert requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/purchase", headers=H, json={"weight_mt": 0}).status_code == 422
        assert requests.post(f"{BASE_URL}/api/stock/item_nope/purchase", headers=H, json={"weight_mt": 1}).status_code == 404


# --- Oversell ---
class TestOversell:
    def test_sale_exceeds_stock_negative(self, created):
        it, _ = mk(created, weight=2)
        r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/sale", headers=H, json={"weight_mt": 5})
        assert r.status_code == 200, r.text
        assert r.json()["item"]["weight_mt"] == -3.0 and r.json()["transferred_mt"] == 0
        assert stock(it["item_id"])["weight_mt"] == -3.0

    def test_oversell_with_transfer_ignored(self, created):
        it, _ = mk(created, weight=2)
        r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/sale", headers=H, json={"weight_mt": 4, "transfer_to": "end_cutting"})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["item"]["weight_mt"] == -2.0 and d["transferred_mt"] == 0 and d["transfer_item_id"] is None
        assert not [x for x in txns(it["item_id"]) if x["type"] == "transfer"]


# --- Size label ---
class TestSizeLabel:
    def test_label_width_first(self, created):
        it, t = mk(created, weight=1, width=1500, length=6300)
        tx = txns(it["item_id"])
        tl = str(int(t)) if float(t).is_integer() else str(t)
        assert tx[0]["size_label"] == f"1500 x {tl} x 6300 mm"
        it2, t2 = mk(created, weight=1, width=1200)
        tl2 = str(int(t2)) if float(t2).is_integer() else str(t2)
        assert txns(it2["item_id"])[0]["size_label"] == f"1200 x {tl2} mm"


# --- Amend product ---
class TestAmendProduct:
    def test_put_updates_and_txn_label(self, created):
        it, _ = mk(created, weight=1)
        nt = uniq()
        r = requests.put(f"{BASE_URL}/api/stock/{it['item_id']}", headers=H, json={"thickness": nt, "width": 1600, "length": 5000, "grade": " test_amend "})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["thickness"] == nt and d["width"] == 1600 and d["length"] == 5000 and d["grade"] == "TEST_AMEND" and d["weight_mt"] == 1
        g = stock(it["item_id"])
        assert g["width"] == 1600 and g["grade"] == "TEST_AMEND"
        tx = txns(it["item_id"])
        assert tx[0]["size_label"].startswith("1600 x ") and tx[0]["size_label"].endswith(" x 5000 mm") and tx[0]["grade"] == "TEST_AMEND"

    def test_put_clash_409_and_404(self, created):
        a, ta = mk(created, weight=1)
        b, _ = mk(created, weight=1)
        r = requests.put(f"{BASE_URL}/api/stock/{b['item_id']}", headers=H, json={"thickness": ta, "width": a["width"], "grade": a["grade"]})
        assert r.status_code == 409
        # same values in a different category is fine
        c, tc = mk(created, weight=1, category="end_cutting")
        r2 = requests.put(f"{BASE_URL}/api/stock/{c['item_id']}", headers=H, json={"thickness": ta, "width": a["width"], "grade": a["grade"]})
        assert r2.status_code == 200, r2.text
        # no-op on itself is fine
        r3 = requests.put(f"{BASE_URL}/api/stock/{a['item_id']}", headers=H, json={"thickness": ta, "width": a["width"], "grade": a["grade"]})
        assert r3.status_code == 200
        assert requests.put(f"{BASE_URL}/api/stock/item_nope", headers=H, json={"thickness": 1, "width": 1, "grade": "X"}).status_code == 404
        assert requests.put(f"{BASE_URL}/api/stock/{a['item_id']}", headers=H, json={"thickness": 0, "width": 1, "grade": "X"}).status_code == 422


# --- Amend / delete transactions ---
class TestTxnAmendDelete:
    def _txn(self, iid, ttype):
        return [x for x in txns(iid) if x["type"] == ttype][0]

    def test_get_txn_and_404(self, created):
        it, _ = mk(created, weight=4)
        t = txns(it["item_id"])[0]
        g = requests.get(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)
        assert g.status_code == 200 and g.json()["weight_mt"] == 4
        assert requests.get(f"{BASE_URL}/api/transactions/txn_nope", headers=H).status_code == 404
        assert requests.put(f"{BASE_URL}/api/transactions/txn_nope", headers=H, json={"weight_mt": 1}).status_code == 404
        assert requests.delete(f"{BASE_URL}/api/transactions/txn_nope", headers=H).status_code == 404
        assert requests.put(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H, json={"weight_mt": 0}).status_code == 422

    def test_amend_delete_purchase_production(self, created):
        it, _ = mk(created, weight=10)
        iid = it["item_id"]
        requests.post(f"{BASE_URL}/api/stock/{iid}/purchase", headers=H, json={"weight_mt": 2})
        p = self._txn(iid, "purchase")
        r = requests.put(f"{BASE_URL}/api/transactions/{p['txn_id']}", headers=H, json={"weight_mt": 5, "note": "TEST amended"})
        assert r.status_code == 200 and r.json()["weight_mt"] == 5 and r.json()["note"] == "TEST amended"
        assert stock(iid)["weight_mt"] == 15
        assert requests.get(f"{BASE_URL}/api/transactions/{p['txn_id']}", headers=H).json()["weight_mt"] == 5
        assert requests.delete(f"{BASE_URL}/api/transactions/{p['txn_id']}", headers=H).status_code == 200
        assert stock(iid)["weight_mt"] == 10
        assert requests.get(f"{BASE_URL}/api/transactions/{p['txn_id']}", headers=H).status_code == 404
        prod = self._txn(iid, "opening")  # initial stock is logged as 'opening' since iteration 3
        requests.put(f"{BASE_URL}/api/transactions/{prod['txn_id']}", headers=H, json={"weight_mt": 7})
        assert stock(iid)["weight_mt"] == 7

    def test_amend_delete_sale(self, created):
        it, _ = mk(created, weight=10)
        iid = it["item_id"]
        requests.post(f"{BASE_URL}/api/stock/{iid}/sale", headers=H, json={"weight_mt": 4})
        s = self._txn(iid, "sale")
        r = requests.put(f"{BASE_URL}/api/transactions/{s['txn_id']}", headers=H, json={"weight_mt": 13})
        assert r.status_code == 200 and r.json()["balance_after"] == -3
        assert stock(iid)["weight_mt"] == -3
        requests.delete(f"{BASE_URL}/api/transactions/{s['txn_id']}", headers=H)
        assert stock(iid)["weight_mt"] == 10

    def test_amend_delete_transfer(self, created):
        it, _ = mk(created, weight=10)
        iid = it["item_id"]
        tr = requests.post(f"{BASE_URL}/api/stock/{iid}/transfer", headers=H, json={"to_category": "under_over", "weight_mt": 3}).json()
        tid = tr["transfer_item_id"]
        created.append(tid)
        t = self._txn(iid, "transfer")
        requests.put(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H, json={"weight_mt": 4.5})
        assert stock(iid)["weight_mt"] == 5.5 and stock(tid)["weight_mt"] == 4.5
        requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)
        assert stock(iid)["weight_mt"] == 10 and stock(tid)["weight_mt"] == 0
