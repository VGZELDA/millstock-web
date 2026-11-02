# Bulk multi-entry typed rows: POST /api/entries/bulk with {size, grade, weight_mt} (auto-create Main product)
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
H = {"Authorization": "Bearer test_session_token_123", "Content-Type": "application/json"}
URL = f"{BASE_URL}/api/entries/bulk"


@pytest.fixture(scope="module")
def s():
    ss = requests.Session()
    ss.headers.update(H)
    if ss.get(f"{BASE_URL}/api/auth/me").status_code != 200:
        pytest.skip("auth failed")
    yield ss
    # cleanup: products this module auto-created (grade TESTY*)
    for it in ss.get(f"{BASE_URL}/api/stock").json():
        if it["grade"].startswith("TESTY"):
            ss.delete(f"{BASE_URL}/api/stock/{it['item_id']}")


def find(s, w, t, g, cat=None):
    return [i for i in s.get(f"{BASE_URL}/api/stock").json()
            if i["width"] == w and i["thickness"] == t and i["grade"] == g and (cat is None or i["category"] == cat)]


# Typed new size -> auto-create Main product (length null), created_products=1
def test_typed_new_creates_main_product(s):
    r = s.post(URL, json={"type": "production", "date": "2026-01-10", "rows": [{"size": "9501x6", "grade": " testy ", "weight_mt": 2.5}]})
    assert r.status_code == 200, r.text
    assert r.json() == {"count": 1, "total_mt": 2.5, "created_products": 1}
    m = find(s, 9501, 6, "TESTY")
    assert len(m) == 1 and m[0]["category"] == "main" and m[0]["length"] is None and m[0]["weight_mt"] == 2.5
    t = s.get(f"{BASE_URL}/api/transactions", params={"item_id": m[0]["item_id"]}).json()
    assert len(t) == 1 and t[0]["type"] == "production" and t[0]["weight_mt"] == 2.5


# Typed existing size (different separator/spacing) -> resolves to existing, no new product
@pytest.mark.parametrize("size", ["9501 X 6", "9501*6", "9501 × 6", "9501-6"])
def test_typed_existing_resolves(s, size):
    before = find(s, 9501, 6, "TESTY")[0]["weight_mt"]
    r = s.post(URL, json={"type": "purchase", "rows": [{"size": size, "grade": "TESTY", "weight_mt": 1}]})
    assert r.status_code == 200, r.text
    assert r.json()["created_products"] == 0
    m = find(s, 9501, 6, "TESTY")
    assert len(m) == 1 and m[0]["weight_mt"] == round(before + 1, 3)


# Duplicate typed rows of same new size in one sheet -> only ONE product, weights summed
def test_duplicate_typed_rows_one_product(s):
    r = s.post(URL, json={"type": "production", "rows": [
        {"size": "9502x2.5", "grade": "TESTY2", "weight_mt": 1.2},
        {"size": "9502 x 2.5", "grade": "testy2", "weight_mt": 0.8},
    ]})
    assert r.status_code == 200, r.text
    assert r.json()["created_products"] == 1
    m = find(s, 9502, 2.5, "TESTY2")
    assert len(m) == 1 and m[0]["weight_mt"] == 2.0


# Mixed item_id + typed rows in same sheet
def test_mixed_rows(s):
    a = find(s, 9501, 6, "TESTY")[0]
    r = s.post(URL, json={"type": "production", "rows": [
        {"item_id": a["item_id"], "weight_mt": 1},
        {"size": "9503x10", "grade": "TESTY3", "weight_mt": 3},
    ]})
    assert r.status_code == 200, r.text
    assert r.json() == {"count": 2, "total_mt": 4.0, "created_products": 1}
    assert s.get(f"{BASE_URL}/api/stock/{a['item_id']}").json()["weight_mt"] == round(a["weight_mt"] + 1, 3)


# Sale with typed new size -> creates product with negative stock (document behaviour)
def test_sale_typed_new(s):
    r = s.post(URL, json={"type": "sale", "rows": [{"size": "9504x4", "grade": "TESTY4", "weight_mt": 1.5}]})
    print("sale typed new:", r.status_code, r.text)
    assert r.status_code == 200
    m = find(s, 9504, 4, "TESTY4")
    assert len(m) == 1 and m[0]["weight_mt"] == -1.5


# Invalid size/grade -> 422 'Row N: ...' and nothing applied (no product created, valid rows not applied)
@pytest.mark.parametrize("row,msg", [
    ({"size": "abc", "grade": "TESTY", "weight_mt": 1}, "Row 2: size not readable"),
    ({"size": "9505", "grade": "TESTY", "weight_mt": 1}, "Row 2: size not readable"),
    ({"size": "0x5", "grade": "TESTY", "weight_mt": 1}, "Row 2: size not readable"),
    ({"size": "9505x6", "grade": "   ", "weight_mt": 1}, "Row 2: grade missing"),
    ({"size": "9505x6", "weight_mt": 1}, "Row 2: grade missing"),
    ({"grade": "TESTY", "weight_mt": 1}, "Row 2: size not readable"),
])
def test_invalid_typed_row_nothing_applied(s, row, msg):
    a = find(s, 9501, 6, "TESTY")[0]
    r = s.post(URL, json={"type": "production", "rows": [{"size": "9506x7", "grade": "TESTY6", "weight_mt": 1}, row]})
    assert r.status_code == 422
    assert msg in r.json()["detail"]
    assert find(s, 9506, 7, "TESTY6") == [] and find(s, 9505, 6, "TESTY") == []
    assert s.get(f"{BASE_URL}/api/stock/{a['item_id']}").json()["weight_mt"] == a["weight_mt"]


# Missing item_id in sheet with typed new row -> 404 and typed product NOT created
def test_missing_item_with_typed_row_nothing_created(s):
    r = s.post(URL, json={"type": "production", "rows": [{"size": "9507x7", "grade": "TESTY7", "weight_mt": 1}, {"item_id": "item_nope", "weight_mt": 1}]})
    assert r.status_code == 404
    assert find(s, 9507, 7, "TESTY7") == []


# Typed size matching only a non-main product -> creates separate Main product
def test_typed_ignores_non_main(s):
    r = s.post(f"{BASE_URL}/api/stock", json={"thickness": 8, "width": 9508, "grade": "TESTY8", "category": "end_cutting", "initial_weight_mt": 1})
    assert r.status_code == 200, r.text
    r = s.post(URL, json={"type": "production", "rows": [{"size": "9508x8", "grade": "TESTY8", "weight_mt": 1}]})
    assert r.status_code == 200 and r.json()["created_products"] == 1
    assert len(find(s, 9508, 8, "TESTY8", "main")) == 1 and len(find(s, 9508, 8, "TESTY8", "end_cutting")) == 1


# Probe: typed size where Main product exists only WITH a length -> which product gets the weight?
def test_typed_matches_product_with_length_probe(s):
    r = s.post(f"{BASE_URL}/api/stock", json={"thickness": 9, "width": 9509, "length": 2500, "grade": "TESTY9", "category": "main", "initial_weight_mt": 1})
    assert r.status_code == 200, r.text
    r = s.post(URL, json={"type": "production", "rows": [{"size": "9509x9", "grade": "TESTY9", "weight_mt": 1}]})
    assert r.status_code == 200
    m = find(s, 9509, 9, "TESTY9", "main")
    print("probe length:", r.json(), [(i["length"], i["weight_mt"]) for i in m])
