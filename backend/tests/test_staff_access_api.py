# Phone sign-up / owner approval / permissions API tests (iteration 15)
# Run serially: pytest tests/test_staff_access_api.py -n 0 (module cleanup is not xdist-safe)
import os
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", os.environ.get("EXPO_BACKEND_URL", "")).rstrip("/")
API = f"{BASE_URL}/api"
ADMIN = {"Authorization": "Bearer test_session_token_123"}
PW = "testpass123"
PHONES = [f"98765000{n:02d}" for n in range(10, 20)]


def mongo():
    env = dict(l.strip().split("=", 1) for l in open("/app/backend/.env") if "=" in l)
    c = MongoClient(env["MONGO_URL"].strip('"'))
    return c[env["DB_NAME"].strip('"')]


def cleanup():
    db = mongo()
    ids = [u["user_id"] for u in db.users.find({"phone": {"$in": PHONES}})]
    db.user_sessions.delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"phone": {"$in": PHONES}})
    db.login_failures.delete_many({"phone": {"$in": PHONES}})
    tx_ids = [i["item_id"] for i in db.stock_items.find({"grade": "TESTX"})]
    db.transactions.delete_many({"$or": [{"grade": "TESTX"}, {"item_id": {"$in": tx_ids}}]})
    db.stock_items.delete_many({"grade": "TESTX"})


@pytest.fixture(scope="module", autouse=True)
def _clean():
    cleanup()
    yield
    cleanup()


def signup(phone, name="TEST_Staff", pw=PW):
    return requests.post(f"{API}/auth/signup", json={"name": name, "phone": phone, "password": pw})


def login(phone, pw=PW):
    return requests.post(f"{API}/auth/login", json={"phone": phone, "password": pw})


def uid(phone):
    return mongo().users.find_one({"phone": phone})["user_id"]


def make_staff(phone, perms):
    assert signup(phone).status_code == 200
    r = requests.post(f"{API}/admin/users/{uid(phone)}/approve", json={"perms": perms}, headers=ADMIN)
    assert r.status_code == 200, r.text
    t = login(phone).json()["session_token"]
    return {"Authorization": f"Bearer {t}"}


# --- signup validation
class TestSignup:
    @pytest.mark.parametrize("phone", ["12345", "5876500010", "98765000101", "abcdefghij"])
    def test_bad_phone(self, phone):
        assert signup(phone).status_code == 422

    def test_short_pw(self):
        assert signup(PHONES[0], pw="1234567").status_code == 422

    def test_signup_and_duplicate(self):
        r = signup("+91 " + PHONES[0])
        assert r.status_code == 200 and r.json()["status"] == "pending"
        assert signup(PHONES[0]).status_code == 409
        assert requests.get(f"{API}/admin/requests/count", headers=ADMIN).json()["pending"] >= 1

    def test_login_pending_403(self):
        r = login(PHONES[0])
        assert r.status_code == 403 and "waiting" in r.json()["detail"]

    def test_reject_then_login_then_rerequest(self):
        u = uid(PHONES[0])
        assert requests.post(f"{API}/admin/users/{u}/reject", headers=ADMIN).status_code == 200
        r = login(PHONES[0])
        assert r.status_code == 403 and "not approved" in r.json()["detail"]
        assert signup(PHONES[0], pw="newpass999").status_code == 200
        assert mongo().users.find_one({"phone": PHONES[0]})["status"] == "pending"
        assert login(PHONES[0], "newpass999").status_code == 403


# --- login lockout
class TestLockout:
    def test_wrong_pw_and_lock(self):
        h = make_staff(PHONES[1], ["view_history"])
        for i in range(4):
            assert login(PHONES[1], "wrongwrong").status_code == 401
        assert login(PHONES[1], "wrongwrong").status_code == 429
        r = login(PHONES[1])  # correct pw while locked
        assert r.status_code == 429 and "min" in r.json()["detail"]
        # reset password clears the lock
        r = requests.post(f"{API}/admin/users/{uid(PHONES[1])}/reset-password", headers=ADMIN)
        temp = r.json()["temp_password"]
        assert len(temp) == 8 and temp.isdigit()
        assert requests.get(f"{API}/auth/me", headers=h).status_code == 401  # old session killed
        t = login(PHONES[1], temp).json()["session_token"]
        h2 = {"Authorization": f"Bearer {t}"}
        me = requests.get(f"{API}/auth/me", headers=h2).json()
        assert me["must_change_password"] is True
        assert requests.post(f"{API}/auth/change-password", headers=h2,
                             json={"current_password": "bad", "new_password": "brandnew123"}).status_code == 400
        assert requests.post(f"{API}/auth/change-password", headers=h2,
                             json={"current_password": temp, "new_password": "short"}).status_code == 422
        assert requests.post(f"{API}/auth/change-password", headers=h2,
                             json={"current_password": temp, "new_password": "brandnew123"}).status_code == 200
        assert requests.get(f"{API}/auth/me", headers=h2).json()["must_change_password"] is False
        assert login(PHONES[1], "brandnew123").status_code == 200

    def test_admin_google_change_pw_400(self):
        r = requests.post(f"{API}/auth/change-password", headers=ADMIN,
                          json={"current_password": "x", "new_password": "brandnew123"})
        assert r.status_code == 400


# --- admin endpoints
class TestAdmin:
    def test_non_admin_403(self):
        h = make_staff(PHONES[2], ["view_stock"])
        for m, p in [("get", "/admin/users"), ("get", "/admin/requests/count"),
                     ("post", f"/admin/users/{uid(PHONES[2])}/remove")]:
            assert getattr(requests, m)(f"{API}{p}", headers=h).status_code == 403

    def test_deps_and_empty(self):
        assert signup(PHONES[3]).status_code == 200
        u = uid(PHONES[3])
        assert requests.post(f"{API}/admin/users/{u}/approve", json={"perms": []}, headers=ADMIN).status_code == 422
        assert requests.post(f"{API}/admin/users/{u}/approve", json={"perms": ["bogus"]}, headers=ADMIN).status_code == 422
        r = requests.post(f"{API}/admin/users/{u}/approve", json={"perms": ["export_pdf", "txn_edit"]}, headers=ADMIN)
        assert set(r.json()["perms"]) == {"export_pdf", "view_stock", "txn_edit", "view_history"}
        r = requests.put(f"{API}/admin/users/{u}/perms", json={"perms": ["transfer"]}, headers=ADMIN)
        assert set(r.json()["perms"]) == {"transfer", "view_stock"}
        assert requests.put(f"{API}/admin/users/{u}/perms", json={"perms": []}, headers=ADMIN).status_code == 422
        g = requests.get(f"{API}/admin/users/{u}", headers=ADMIN).json()
        assert g["status"] == "approved" and "password_hash" not in g
        lst = requests.get(f"{API}/admin/users", headers=ADMIN).json()
        assert any(x["user_id"] == u for x in lst)
        assert requests.get(f"{API}/admin/users/user_250520eaa011", headers=ADMIN).status_code == 404
        assert requests.get(f"{API}/admin/users/nope", headers=ADMIN).status_code == 404


# --- permission enforcement
class TestEnforcement:
    @pytest.fixture(scope="class")
    def item(self):
        r = requests.post(f"{API}/stock", headers=ADMIN, json={"thickness": 3, "width": 1111, "grade": "TESTX",
                                                               "initial_weight_mt": 10})
        assert r.status_code == 200, r.text
        return r.json()["item_id"]

    def test_production_only(self, item):
        h = make_staff(PHONES[4], ["production"])
        assert requests.post(f"{API}/stock/{item}/production", headers=h, json={"weight_mt": 1}).status_code == 200
        assert requests.post(f"{API}/stock/{item}/sale", headers=h, json={"weight_mt": 1}).status_code == 403
        assert requests.post(f"{API}/stock/{item}/purchase", headers=h, json={"weight_mt": 1}).status_code == 403
        assert requests.post(f"{API}/entries/bulk", headers=h,
                             json={"type": "sale", "rows": [{"item_id": item, "weight_mt": 1}]}).status_code == 403
        assert requests.post(f"{API}/entries/bulk", headers=h,
                             json={"type": "production", "rows": [{"item_id": item, "weight_mt": 1}]}).status_code == 200
        assert requests.get(f"{API}/transactions", headers=h).status_code == 403
        assert requests.get(f"{API}/transactions/summary", headers=h).status_code == 403
        assert requests.get(f"{API}/stock", headers=h).status_code == 403
        assert requests.get(f"{API}/stock/{item}", headers=h).status_code == 403
        assert requests.post(f"{API}/stock/transfer-bulk", headers=h,
                             json={"item_ids": [item], "to_category": "end_cutting"}).status_code == 403
        assert requests.delete(f"{API}/stock/{item}", headers=h).status_code == 403
        assert requests.put(f"{API}/stock/{item}", headers=h,
                            json={"thickness": 3, "width": 1111, "grade": "TESTX"}).status_code == 403
        assert requests.post(f"{API}/stock/import-rows", headers=h, json={"rows": []}).status_code in (403,)
        c = requests.get(f"{API}/catalog", headers=h)
        assert c.status_code == 200 and all("weight_mt" not in i for i in c.json())

    def test_history_only(self, item):
        h = make_staff(PHONES[5], ["view_history"])
        assert requests.get(f"{API}/transactions", headers=h).status_code == 200
        assert requests.get(f"{API}/catalog", headers=h).status_code == 403
        assert requests.get(f"{API}/stock", headers=h).status_code == 403
        t = requests.get(f"{API}/transactions", headers=h, params={"item_id": item}).json()[0]["txn_id"]
        assert requests.put(f"{API}/transactions/{t}", headers=h, json={"weight_mt": 2}).status_code == 403
        assert requests.delete(f"{API}/transactions/{t}", headers=h).status_code == 403

    def test_view_stock_item_history(self, item):
        h = make_staff(PHONES[6], ["view_stock"])
        assert requests.get(f"{API}/stock", headers=h).status_code == 200
        assert requests.get(f"{API}/transactions", headers=h, params={"item_id": item}).status_code == 200
        assert requests.get(f"{API}/transactions", headers=h).status_code == 403

    def test_perm_change_and_remove(self, item):
        h = make_staff(PHONES[7], ["view_stock"])
        u = uid(PHONES[7])
        assert requests.post(f"{API}/stock/{item}/sale", headers=h, json={"weight_mt": 0.5}).status_code == 403
        requests.put(f"{API}/admin/users/{u}/perms", json={"perms": ["sale"]}, headers=ADMIN)
        assert requests.post(f"{API}/stock/{item}/sale", headers=h, json={"weight_mt": 0.5}).status_code == 200
        assert requests.get(f"{API}/stock", headers=h).status_code == 403
        assert requests.post(f"{API}/admin/users/{u}/remove", headers=ADMIN).status_code == 200
        assert requests.get(f"{API}/auth/me", headers=h).status_code == 401
        r = login(PHONES[7])
        assert r.status_code == 403 and "removed" in r.json()["detail"]
        assert all(x["user_id"] != u for x in requests.get(f"{API}/admin/users", headers=ADMIN).json())
        assert signup(PHONES[7]).status_code == 200  # re-request after removal
        assert mongo().users.find_one({"phone": PHONES[7]})["perms"] == []


# --- manage-only perms (no view_stock)
class TestManageOnly:
    def test_products_edit_only(self):
        h = make_staff(PHONES[8], ["products_edit"])
        r = requests.post(f"{API}/stock", headers=h, json={"thickness": 4, "width": 1112, "grade": "TESTX"})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/grades", headers=h).status_code == 200
        assert requests.get(f"{API}/stock/{r.json()['item_id']}", headers=h).status_code == 403
        assert requests.delete(f"{API}/stock/{r.json()['item_id']}", headers=h).status_code == 403

    def test_sale_only_bulk(self):
        h = make_staff(PHONES[9], ["sale"])
        assert requests.get(f"{API}/catalog", headers=h).status_code == 200
        r = requests.post(f"{API}/entries/bulk", headers=h,
                          json={"type": "sale", "rows": [{"size": "1113x5", "grade": "TESTX", "weight_mt": 1}]})
        assert r.status_code == 200, r.text
        print("bulk sale response keys:", r.json() if len(str(r.json())) < 600 else str(r.json())[:600])
        assert requests.post(f"{API}/entries/bulk", headers=h,
                             json={"type": "production", "rows": [{"size": "1113x5", "grade": "TESTX", "weight_mt": 1}]}).status_code == 403
