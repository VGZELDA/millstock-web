# Bulk transfer (multi-select move to End Cutting / Under-Over) API tests
import os
import uuid
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}
GRADE = "TESTBULK"


def uniq_t():
    return round(1 + (uuid.uuid4().int % 100000) / 1000.0, 3)


def create(t, w, cat="main", initial=0):
    r = requests.post(f"{BASE_URL}/api/stock", headers=H, json={
        "thickness": t, "width": w, "grade": GRADE, "category": cat, "initial_weight_mt": initial})
    assert r.status_code == 200, r.text
    return r.json()


def get(i):
    return requests.get(f"{BASE_URL}/api/stock/{i}", headers=H)


def by_cat(cat):
    r = requests.get(f"{BASE_URL}/api/stock", headers=H, params={"category": cat, "grade": GRADE})
    return r.json()


def bulk(ids, to):
    return requests.post(f"{BASE_URL}/api/stock/transfer-bulk", headers=H, json={"item_ids": ids, "to_category": to})


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for cat in ("main", "end_cutting", "under_over"):
        for i in by_cat(cat):
            requests.delete(f"{BASE_URL}/api/stock/{i['item_id']}", headers=H)


# --- Auth / validation ---
def test_requires_auth():
    r = requests.post(f"{BASE_URL}/api/stock/transfer-bulk", json={"item_ids": ["x"], "to_category": "end_cutting"})
    assert r.status_code == 401


def test_empty_ids_422():
    assert bulk([], "end_cutting").status_code == 422


def test_bad_category_422():
    assert bulk(["x"], "scrap").status_code == 422


# --- Core move: positive, negative, zero, dup, missing, same-category ---
def test_bulk_move_mixed():
    t = uniq_t()
    a = create(t, 1001, initial=5.5)
    b = create(t, 1002)
    # make b negative via sale
    s = requests.post(f"{BASE_URL}/api/stock/{b['item_id']}/sale", headers=H, json={"weight_mt": 2})
    assert s.status_code == 200, s.text
    c = create(t, 1003)  # zero
    d = create(t, 1004, cat="end_cutting", initial=1)  # already in target
    ids = [a["item_id"], a["item_id"], b["item_id"], c["item_id"], d["item_id"], "item_missing_x"]
    r = bulk(ids, "end_cutting")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["moved"] == 2
    assert data["skipped"] == 3  # zero, same-cat, missing (dup ignored)
    assert data["total_mt"] == 3.5
    assert get(a["item_id"]).json()["weight_mt"] == 0
    assert get(b["item_id"]).json()["weight_mt"] == 0
    ec = {(i["thickness"], i["width"]): i for i in by_cat("end_cutting")}
    assert ec[(t, 1001)]["weight_mt"] == 5.5
    assert ec[(t, 1002)]["weight_mt"] == -2
    assert ec[(t, 1004)]["weight_mt"] == 1
    assert (t, 1003) not in ec


def test_bulk_move_to_existing_target_accumulates_and_txn_delete_reverts():
    t = uniq_t()
    a = create(t, 1101, initial=2)
    tgt = create(t, 1101, cat="under_over", initial=1)
    r = bulk([a["item_id"]], "under_over")
    assert r.status_code == 200 and r.json()["moved"] == 1
    assert get(tgt["item_id"]).json()["weight_mt"] == 3
    txns = requests.get(f"{BASE_URL}/api/transactions", headers=H,
                        params={"item_id": a["item_id"], "type": "transfer"}).json()
    assert len(txns) == 1
    tx = txns[0]
    assert tx["to_category"] == "under_over" and tx["to_item_id"] == tgt["item_id"] and tx["weight_mt"] == 2
    assert tx["note"] == "Bulk move"
    d = requests.delete(f"{BASE_URL}/api/transactions/{tx['txn_id']}", headers=H)
    assert d.status_code == 200
    assert get(a["item_id"]).json()["weight_mt"] == 2
    assert get(tgt["item_id"]).json()["weight_mt"] == 1


def test_bulk_move_back_from_end_cutting_to_main():
    t = uniq_t()
    e = create(t, 1201, cat="end_cutting", initial=4)
    r = bulk([e["item_id"]], "main")
    assert r.status_code == 200 and r.json()["moved"] == 1
    m = [i for i in by_cat("main") if i["thickness"] == t and i["width"] == 1201]
    assert len(m) == 1 and m[0]["weight_mt"] == 4
    assert get(e["item_id"]).json()["weight_mt"] == 0


def test_all_skipped_returns_zero():
    r = bulk(["nope1", "nope2"], "end_cutting")
    assert r.status_code == 200
    assert r.json() == {"moved": 0, "skipped": 2, "total_mt": 0}


def test_route_not_shadowed_by_item_routes():
    # GET /stock/transfer-bulk must not be confused; POST works (checked above). Ensure item routes still fine.
    t = uniq_t()
    a = create(t, 1301, initial=1)
    r = requests.post(f"{BASE_URL}/api/stock/{a['item_id']}/transfer", headers=H, json={"to_category": "end_cutting"})
    assert r.status_code == 200 and r.json()["transferred_mt"] == 1
