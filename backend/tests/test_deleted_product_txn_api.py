# Iteration 5: deleting entries (transactions) whose product was deleted; transfer target reversal; /stock list used by PDF export
import os
import uuid
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}
GRADE = "TESTX"


def uniq():
    return round(1 + (uuid.uuid4().int % 100000) / 1000.0, 3)


@pytest.fixture(scope="module")
def created():
    ids = []
    yield ids
    for i in ids:
        requests.delete(f"{BASE_URL}/api/stock/{i}", headers=H)


def mk(created, weight=10, category="main"):
    body = {"thickness": uniq(), "width": 1250, "grade": GRADE, "initial_weight_mt": weight, "category": category}
    r = requests.post(f"{BASE_URL}/api/stock", headers=H, json=body)
    assert r.status_code == 200, r.text
    created.append(r.json()["item_id"])
    return r.json()


def stock(iid):
    return requests.get(f"{BASE_URL}/api/stock/{iid}", headers=H)


def txns(iid):
    return requests.get(f"{BASE_URL}/api/transactions", headers=H, params={"item_id": iid}).json()


# Auth sanity
def test_auth_me():
    r = requests.get(f"{BASE_URL}/api/auth/me", headers=H)
    assert r.status_code == 200
    assert r.json()["name"] == "Test Operator"


# Production entry of a deleted product -> delete succeeds (200) and entry gone
def test_delete_production_entry_of_deleted_product(created):
    it = mk(created, 10)
    r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/production", headers=H, json={"weight_mt": 2.5})
    assert r.status_code == 200
    t = [x for x in txns(it["item_id"]) if x["type"] == "production"][0]
    assert requests.delete(f"{BASE_URL}/api/stock/{it['item_id']}", headers=H).status_code == 200
    assert stock(it["item_id"]).status_code == 404
    r = requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True}
    assert requests.get(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H).status_code == 404
    # item must NOT be resurrected
    assert stock(it["item_id"]).status_code == 404


# Sale entry of a deleted product -> delete succeeds
def test_delete_sale_entry_of_deleted_product(created):
    it = mk(created, 10)
    r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/sale", headers=H, json={"weight_mt": 3})
    assert r.status_code == 200
    t = [x for x in txns(it["item_id"]) if x["type"] == "sale"][0]
    requests.delete(f"{BASE_URL}/api/stock/{it['item_id']}", headers=H)
    r = requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)
    assert r.status_code == 200, r.text
    assert requests.get(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H).status_code == 404


# Transfer: source deleted, target exists -> target reversed
def test_delete_transfer_source_deleted_target_reversed(created):
    it = mk(created, 10)
    r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/transfer", headers=H,
                      json={"to_category": "end_cutting", "weight_mt": 4})
    assert r.status_code == 200, r.text
    target_id = r.json()["transfer_item_id"]
    created.append(target_id)
    before = stock(target_id).json()["weight_mt"]
    t = [x for x in txns(it["item_id"]) if x["type"] == "transfer"][0]
    requests.delete(f"{BASE_URL}/api/stock/{it['item_id']}", headers=H)
    r = requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)
    assert r.status_code == 200, r.text
    assert round(stock(target_id).json()["weight_mt"], 3) == round(before - 4, 3)
    assert stock(it["item_id"]).status_code == 404


# Transfer: source exists, target deleted -> source restored, 200
def test_delete_transfer_target_deleted_source_restored(created):
    it = mk(created, 10)
    r = requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/transfer", headers=H,
                      json={"to_category": "under_over", "weight_mt": 4})
    target_id = r.json()["transfer_item_id"]
    assert stock(it["item_id"]).json()["weight_mt"] == 6
    t = [x for x in txns(it["item_id"]) if x["type"] == "transfer"][0]
    requests.delete(f"{BASE_URL}/api/stock/{target_id}", headers=H)
    r = requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)
    assert r.status_code == 200, r.text
    assert stock(it["item_id"]).json()["weight_mt"] == 10
    assert stock(target_id).status_code == 404


# Regression: normal delete still reverses stock when product exists
def test_delete_entry_existing_product_reverses(created):
    it = mk(created, 10)
    requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/production", headers=H, json={"weight_mt": 5})
    assert stock(it["item_id"]).json()["weight_mt"] == 15
    t = [x for x in txns(it["item_id"]) if x["type"] == "production"][0]
    assert requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H).status_code == 200
    assert stock(it["item_id"]).json()["weight_mt"] == 10


# Amend of deleted product still 409 (unchanged behaviour)
def test_amend_entry_of_deleted_product_409(created):
    it = mk(created, 10)
    requests.post(f"{BASE_URL}/api/stock/{it['item_id']}/production", headers=H, json={"weight_mt": 1})
    t = [x for x in txns(it["item_id"]) if x["type"] == "production"][0]
    requests.delete(f"{BASE_URL}/api/stock/{it['item_id']}", headers=H)
    r = requests.put(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H, json={"weight_mt": 2})
    assert r.status_code == 409
    requests.delete(f"{BASE_URL}/api/transactions/{t['txn_id']}", headers=H)


# Unknown txn -> 404; no auth -> 401
def test_delete_unknown_txn_404():
    assert requests.delete(f"{BASE_URL}/api/transactions/txn_nope", headers=H).status_code == 404
    assert requests.delete(f"{BASE_URL}/api/transactions/txn_nope").status_code == 401


# /stock (no filters) used by PDF export: all categories, numeric weight
def test_stock_list_all_for_pdf(created):
    it = mk(created, 7.125)
    r = requests.get(f"{BASE_URL}/api/stock", headers=H)
    assert r.status_code == 200
    data = r.json()
    cats = {x["category"] for x in data}
    assert cats <= {"main", "end_cutting", "under_over"}
    mine = [x for x in data if x["item_id"] == it["item_id"]][0]
    assert mine["weight_mt"] == 7.125 and "_id" not in mine
    s = requests.get(f"{BASE_URL}/api/stock/summary", headers=H).json()
    assert round(sum(x["weight_mt"] for x in data), 3) == round(s["grand_total"], 3)
