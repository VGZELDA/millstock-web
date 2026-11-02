# Iteration 3: Opening stock import (POST /api/stock/import) - CSV/XLSX, header detection, categories, replace, opening txn delete
import io
import os
import uuid
import openpyxl
import pytest
import requests

BASE_URL = os.environ.get("EXPO_BACKEND_URL").rstrip("/")
AUTH = {"Authorization": "Bearer test_session_token_123"}


def grade():
    return f"TEST_IMP{uuid.uuid4().hex[:6].upper()}"


@pytest.fixture(scope="module")
def grades():
    gs = []
    yield gs
    # cleanup all items with test grades
    for g in gs:
        items = requests.get(f"{BASE_URL}/api/stock", headers=AUTH, params={"grade": g}).json()
        for i in items:
            requests.delete(f"{BASE_URL}/api/stock/{i['item_id']}", headers=AUTH)


def up_csv(text, name="stock.csv"):
    return requests.post(f"{BASE_URL}/api/stock/import", headers=AUTH,
                         files={"file": (name, text.encode(), "text/csv")})


def up_xlsx(rows, name="stock.xlsx"):
    wb = openpyxl.Workbook()
    ws = wb.active
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return requests.post(f"{BASE_URL}/api/stock/import", headers=AUTH,
                         files={"file": (name, buf.getvalue(),
                                         "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})


def items_of(g):
    return requests.get(f"{BASE_URL}/api/stock", headers=AUTH, params={"grade": g}).json()


def find(items, w, t, cat):
    return next((i for i in items if i["width"] == w and i["thickness"] == t and i["category"] == cat), None)


class TestImportAuthAndValidation:
    def test_no_auth_401(self):
        r = requests.post(f"{BASE_URL}/api/stock/import", files={"file": ("a.csv", b"1250x8,E250,1", "text/csv")})
        assert r.status_code == 401

    def test_bad_extension_400(self):
        r = up_csv("1250x8,E250,1", name="stock.pdf")
        assert r.status_code == 400
        assert "Excel" in r.json()["detail"]

    def test_empty_file_400(self):
        r = up_csv("\n\n", name="empty.csv")
        assert r.status_code == 400

    def test_header_missing_weight_400(self):
        r = up_csv("Size,Grade\n1250x8,E250\n")
        assert r.status_code == 400


class TestImportCSV:
    def test_header_csv_create_and_categories(self, grades):
        g = grade(); grades.append(g)
        csv_text = ("Size,Grade,Weight (MT),Category\n"
                    f"1250x8,{g},45.5,Main\n"
                    f"1500*10,{g},30,End Cutting\n"
                    f"1250 X 6,{g},4.25,Under/Over\n"
                    f"1300-12,{g},2,EC\n"
                    f"1400/14,{g},3,\n"
                    f"1250x8,{g},5,scrap\n"
                    f"abc,{g},5,Main\n"
                    f"1250x9,,5,Main\n"
                    f"1250x9,{g},xx,Main\n"
                    f"1250x9,{g},-3,Main\n")
        r = up_csv(csv_text)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["created"] == 5
        assert d["updated"] == 0
        assert len(d["skipped"]) == 5
        reasons = [s["reason"] for s in d["skipped"]]
        assert any("category" in x.lower() for x in reasons)
        assert any("size" in x.lower() for x in reasons)
        assert any("grade" in x.lower() for x in reasons)
        assert sum("weight" in x.lower() for x in reasons) == 2
        its = items_of(g)
        assert find(its, 1250, 8, "main")["weight_mt"] == 45.5
        assert find(its, 1500, 10, "end_cutting")["weight_mt"] == 30
        assert find(its, 1250, 6, "under_over")["weight_mt"] == 4.25
        assert find(its, 1300, 12, "end_cutting")["weight_mt"] == 2
        assert find(its, 1400, 14, "main")["weight_mt"] == 3
        assert all(i["length"] is None for i in its)

    def test_replace_existing_and_opening_txn(self, grades):
        g = grade(); grades.append(g)
        # existing item with length via POST /stock - import should ignore length & replace
        r = requests.post(f"{BASE_URL}/api/stock", headers=AUTH, json={
            "thickness": 8, "width": 1250, "length": 2500, "grade": g, "initial_weight_mt": 10, "category": "main"})
        assert r.status_code == 200
        iid = r.json()["item_id"]
        r = up_csv(f"Size,Grade,Weight\n1250x8,{g.lower()},25\n")
        assert r.status_code == 200
        assert r.json() == {"created": 0, "updated": 1, "skipped": []}
        assert requests.get(f"{BASE_URL}/api/stock/{iid}", headers=AUTH).json()["weight_mt"] == 25
        txns = requests.get(f"{BASE_URL}/api/transactions", headers=AUTH, params={"item_id": iid}).json()
        op = [t for t in txns if t["type"] == "opening" and t["weight_mt"] == 15]
        assert len(op) == 1 and op[0]["balance_after"] == 25
        # replace downward -> negative delta
        r = up_csv(f"1250x8,{g},7\n", name="h.csv")  # headerless
        assert r.json()["updated"] == 1
        txns = requests.get(f"{BASE_URL}/api/transactions", headers=AUTH, params={"item_id": iid}).json()
        neg = [t for t in txns if t["type"] == "opening" and t["weight_mt"] == -18]
        assert len(neg) == 1
        assert requests.get(f"{BASE_URL}/api/stock/{iid}", headers=AUTH).json()["weight_mt"] == 7
        # delete the -18 opening txn -> stock reverts to 25
        dr = requests.delete(f"{BASE_URL}/api/transactions/{neg[0]['txn_id']}", headers=AUTH)
        assert dr.status_code == 200, dr.text
        assert requests.get(f"{BASE_URL}/api/stock/{iid}", headers=AUTH).json()["weight_mt"] == 25
        assert requests.get(f"{BASE_URL}/api/transactions/{neg[0]['txn_id']}", headers=AUTH).status_code == 404

    def test_same_weight_no_txn(self, grades):
        g = grade(); grades.append(g)
        up_csv(f"1250x8,{g},12\n")
        iid = items_of(g)[0]["item_id"]
        r = up_csv(f"1250x8,{g},12\n")
        assert r.json()["updated"] == 1
        txns = requests.get(f"{BASE_URL}/api/transactions", headers=AUTH, params={"item_id": iid}).json()
        assert len([t for t in txns if t["type"] == "opening"]) == 1

    def test_opening_not_in_production_today(self, grades):
        g = grade(); grades.append(g)
        before = requests.get(f"{BASE_URL}/api/stock/summary", headers=AUTH).json()
        up_csv(f"1250x8,{g},999\n")
        after = requests.get(f"{BASE_URL}/api/stock/summary", headers=AUTH).json()
        assert after["production_today"] - before["production_today"] < 999

    def test_history_filter_opening(self, grades):
        r = requests.get(f"{BASE_URL}/api/transactions", headers=AUTH, params={"type": "opening"})
        assert r.status_code == 200
        assert all(t["type"] == "opening" for t in r.json())


class TestImportXLSX:
    def test_xlsx_header_reordered_numeric(self, grades):
        g = grade(); grades.append(g)
        rows = [["Category", "Weight (MT)", "Grade", "Size"],
                ["End Cutting", 12.345, g, "1600x16"],
                [None, 7, g, "1250 X 6"],
                ["Under Over", 1.5, g, "2000*20"]]
        r = up_xlsx(rows)
        assert r.status_code == 200, r.text
        assert r.json()["created"] == 3 and r.json()["skipped"] == []
        its = items_of(g)
        assert find(its, 1600, 16, "end_cutting")["weight_mt"] == 12.345
        assert find(its, 1250, 6, "main")["weight_mt"] == 7
        assert find(its, 2000, 20, "under_over")["weight_mt"] == 1.5

    def test_xlsx_headerless(self, grades):
        g = grade(); grades.append(g)
        r = up_xlsx([["1250x10", g, 3.3], ["1250x12", g, 4.4, "EC"]])
        assert r.status_code == 200
        assert r.json()["created"] == 2
        its = items_of(g)
        assert find(its, 1250, 12, "end_cutting")["weight_mt"] == 4.4
