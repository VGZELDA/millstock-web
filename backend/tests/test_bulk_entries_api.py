# Bulk multi-entry API tests: POST /api/entries/bulk (production/purchase/sale)
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def s():
    ss = requests.Session()
    ss.headers.update(H)
    r = ss.get(f"{BASE_URL}/api/auth/me")
    if r.status_code != 200:
        pytest.skip("auth failed")
    return ss


@pytest.fixture(scope="module")
def items(s):
    created = []
    for w, t in [(9031, 3), (9032, 5)]:
        r = s.post(f"{BASE_URL}/api/stock", json={"thickness": t, "width": w, "grade": "TESTX", "category": "main", "initial_weight_mt": 1.0})
        assert r.status_code == 200, r.text
        created.append(r.json())
    yield created
    for it in created:
        s.delete(f"{BASE_URL}/api/stock/{it['item_id']}")


def w(s, iid):
    return s.get(f"{BASE_URL}/api/stock/{iid}").json()["weight_mt"]


# Auth
def test_bulk_requires_auth():
    r = requests.post(f"{BASE_URL}/api/entries/bulk", json={"type": "production", "rows": [{"item_id": "x", "weight_mt": 1}]})
    assert r.status_code == 401


# Production: applies all rows + logs one txn per row
def test_bulk_production(s, items):
    a, b = items
    r = s.post(f"{BASE_URL}/api/entries/bulk", json={"type": "production", "date": "2026-01-10", "note": "TEST_bulk",
               "rows": [{"item_id": a["item_id"], "weight_mt": 2.5}, {"item_id": b["item_id"], "weight_mt": 1.25}, {"item_id": a["item_id"], "weight_mt": 0.5}]})
    assert r.status_code == 200, r.text
    assert r.json() == {"count": 3, "total_mt": 4.25, "created_products": 0}
    assert w(s, a["item_id"]) == 4.0
    assert w(s, b["item_id"]) == 2.25
    txns = s.get(f"{BASE_URL}/api/transactions", params={"item_id": a["item_id"], "type": "production"}).json()
    assert len(txns) == 2
    assert all(t["date"] == "2026-01-10" and t["note"] == "TEST_bulk" and t["user_name"] == "Test Operator" for t in txns)
    assert sorted(t["balance_after"] for t in txns) == [3.5, 4.0]


# Purchase
def test_bulk_purchase(s, items):
    a = items[0]
    before = w(s, a["item_id"])
    r = s.post(f"{BASE_URL}/api/entries/bulk", json={"type": "purchase", "rows": [{"item_id": a["item_id"], "weight_mt": 1.111}]})
    assert r.status_code == 200
    assert w(s, a["item_id"]) == round(before + 1.111, 3)
    t = s.get(f"{BASE_URL}/api/transactions", params={"item_id": a["item_id"], "type": "purchase"}).json()
    assert len(t) == 1 and t[0]["weight_mt"] == 1.111


# Sale subtracts, may go negative
def test_bulk_sale_negative(s, items):
    b = items[1]
    before = w(s, b["item_id"])
    r = s.post(f"{BASE_URL}/api/entries/bulk", json={"type": "sale", "rows": [{"item_id": b["item_id"], "weight_mt": before + 1}]})
    assert r.status_code == 200
    assert w(s, b["item_id"]) == -1.0
    t = s.get(f"{BASE_URL}/api/transactions", params={"item_id": b["item_id"], "type": "sale"}).json()
    assert t[0]["balance_after"] == -1.0


# Missing item -> 404, nothing applied
def test_bulk_missing_item_nothing_applied(s, items):
    a = items[0]
    before = w(s, a["item_id"])
    n_before = len(s.get(f"{BASE_URL}/api/transactions", params={"item_id": a["item_id"]}).json())
    r = s.post(f"{BASE_URL}/api/entries/bulk", json={"type": "production", "rows": [{"item_id": a["item_id"], "weight_mt": 1}, {"item_id": "item_nope", "weight_mt": 1}]})
    assert r.status_code == 404
    assert w(s, a["item_id"]) == before
    assert len(s.get(f"{BASE_URL}/api/transactions", params={"item_id": a["item_id"]}).json()) == n_before


# Validation 422
@pytest.mark.parametrize("payload", [
    {"type": "production", "rows": []},
    {"type": "production", "date": "10-01-2026", "rows": [{"item_id": "x", "weight_mt": 1}]},
    {"type": "production", "rows": [{"item_id": "x", "weight_mt": 0}]},
    {"type": "production", "rows": [{"item_id": "x", "weight_mt": -2}]},
    {"type": "transfer", "rows": [{"item_id": "x", "weight_mt": 1}]},
])
def test_bulk_validation(s, payload):
    assert s.post(f"{BASE_URL}/api/entries/bulk", json=payload).status_code == 422


# Probe: semantically invalid date that matches pattern
def test_bulk_invalid_calendar_date(s, items):
    r = s.post(f"{BASE_URL}/api/entries/bulk", json={"type": "production", "date": "2026-13-45", "rows": [{"item_id": items[0]["item_id"], "weight_mt": 0.001}]})
    print("calendar-invalid date status:", r.status_code)
    assert r.status_code in (400, 422)
