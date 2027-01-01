from fastapi import FastAPI, APIRouter, HTTPException, Request, Depends, UploadFile, File
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
import csv
import asyncio
import base64
import json
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent, TextDelta, StreamDone
import math
import io
import openpyxl
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ReturnDocument
import os
import re
import secrets
import bcrypt
import logging
import uuid
import httpx
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Literal
from datetime import datetime, timezone, timedelta

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

EMERGENT_SESSION_URL = "https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data"

app = FastAPI()


@app.get("/health", include_in_schema=False)
@app.head("/health", include_in_schema=False)
async def health():
    return {"status": "ok"}


api_router = APIRouter(prefix="/api")

Category = Literal["main", "end_cutting", "under_over"]
CATEGORIES = ["main", "end_cutting", "under_over"]


def check_date(d: Optional[str]):
    if d:
        try:
            datetime.strptime(d, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=422, detail=f"Invalid date: {d}")


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def r3(x: float) -> float:
    return round(float(x), 3)


def clean_grade(g) -> str:
    return re.sub(r"\s+", " ", str(g or "").strip()).upper()


def gkey(g) -> str:
    """Grade identity ignoring case, spaces and special characters (EN-31 == en 31 == EN31)."""
    return re.sub(r"[^A-Z0-9]", "", str(g or "").upper())


async def resolve_grade(raw, exclude_item_id: Optional[str] = None) -> str:
    """Return the existing spelling of a grade that matches by key, else the cleaned input."""
    g = clean_grade(raw)
    k = gkey(g)
    if not k:
        return g
    q: dict = {"grade_key": k}
    if exclude_item_id:
        q["item_id"] = {"$ne": exclude_item_id}
    existing = await db.stock_items.find_one(q, {"_id": 0, "grade": 1})
    return existing["grade"] if existing else g


# ---------------- Models ----------------
PERMS = ["view_stock", "export_pdf", "view_history", "production", "purchase", "sale", "transfer",
         "products_edit", "products_delete", "opening_import", "txn_edit"]
PERM_DEPS = {"export_pdf": ["view_stock"], "transfer": ["view_stock"], "products_delete": ["view_stock"],
             "txn_edit": ["view_history"]}


def close_perms(perms: List[str]) -> List[str]:
    s = {p for p in perms if p in PERMS}
    for p in list(s):
        s.update(PERM_DEPS.get(p, []))
    return [p for p in PERMS if p in s]


class User(BaseModel):
    user_id: str
    email: str
    name: str = ""
    picture: Optional[str] = None
    role: str = "admin"
    perms: List[str] = []
    phone: Optional[str] = None
    auth: str = "google"
    must_change_password: bool = False

    def can(self, *perms: str) -> bool:
        return self.role == "admin" or any(p in self.perms for p in perms)


class SessionIn(BaseModel):
    session_id: str


class StockItem(BaseModel):
    item_id: str
    thickness: float
    width: float
    length: Optional[float] = None
    grade: str
    category: Category
    weight_mt: float
    created_at: str
    updated_at: str


class StockCreate(BaseModel):
    thickness: float = Field(gt=0, allow_inf_nan=False)
    width: float = Field(gt=0, allow_inf_nan=False)
    length: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    grade: str = Field(min_length=1)
    category: Category = "main"
    initial_weight_mt: float = Field(default=0, ge=0, allow_inf_nan=False)


class ProductionIn(BaseModel):
    weight_mt: float = Field(gt=0, allow_inf_nan=False)
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: Optional[str] = None


class SaleIn(BaseModel):
    weight_mt: float = Field(gt=0, allow_inf_nan=False)
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: Optional[str] = None
    transfer_to: Optional[Literal["end_cutting", "under_over"]] = None


class StockUpdate(BaseModel):
    thickness: float = Field(gt=0, allow_inf_nan=False)
    width: float = Field(gt=0, allow_inf_nan=False)
    length: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    grade: str = Field(min_length=1)


class TxnUpdate(BaseModel):
    weight_mt: float = Field(allow_inf_nan=False)
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: Optional[str] = None


class BulkRow(BaseModel):
    item_id: Optional[str] = None
    size: Optional[str] = None
    grade: Optional[str] = None
    weight_mt: float = Field(gt=0, allow_inf_nan=False)


class BulkIn(BaseModel):
    type: Literal["production", "purchase", "sale"]
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: Optional[str] = None
    rows: List[BulkRow] = Field(min_length=1, max_length=200)


class BulkTransferIn(BaseModel):
    item_ids: List[str] = Field(min_length=1, max_length=500)
    to_category: Category
    note: Optional[str] = None


class TransferIn(BaseModel):
    to_category: Category
    weight_mt: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    note: Optional[str] = None


class Transaction(BaseModel):
    txn_id: str
    item_id: str
    type: Literal["production", "purchase", "sale", "transfer", "opening"]
    weight_mt: float
    date: str
    size_label: str
    grade: str
    category: Category
    to_category: Optional[Category] = None
    to_item_id: Optional[str] = None
    balance_after: float
    note: Optional[str] = None
    user_name: str
    created_at: str


# ---------------- Auth ----------------
async def get_current_user(request: Request) -> User:
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")
    token = auth[7:].strip()
    session = await db.user_sessions.find_one({"session_token": token}, {"_id": 0})
    if not session:
        raise HTTPException(status_code=401, detail="Invalid session")
    expires_at = session["expires_at"]
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < now_utc():
        raise HTTPException(status_code=401, detail="Session expired")
    user = await db.users.find_one({"user_id": session["user_id"]}, {"_id": 0, "password_hash": 0})
    if not user or user.get("status", "approved") != "approved":
        raise HTTPException(status_code=401, detail="User not found")
    u = User(**user)
    if u.role == "admin":
        u.perms = list(PERMS)
    return u


def need(*perms: str):
    """Dependency: signed-in user holding at least one of the given permissions (admin has all)."""
    async def dep(user: User = Depends(get_current_user)) -> User:
        if not user.can(*perms):
            raise HTTPException(status_code=403, detail="You don't have permission for this. Ask the owner.")
        return user
    return dep


async def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Only the owner can do this")
    return user


@api_router.post("/auth/session")
async def create_session(body: SessionIn):
    async with httpx.AsyncClient(timeout=15) as hc:
        resp = await hc.get(EMERGENT_SESSION_URL, headers={"X-Session-ID": body.session_id})
    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Invalid session_id")
    data = resp.json()
    email = data["email"]
    existing = await db.users.find_one({"email": email}, {"_id": 0})
    if not existing and await db.users.find_one({"role": "admin"}, {"_id": 1}):
        raise HTTPException(status_code=403, detail="This Google account has no access. Ask the owner, or request access with your phone number.")
    if existing and (existing.get("role") != "admin" or existing.get("status", "approved") != "approved"):
        raise HTTPException(status_code=403, detail="This Google account has no access. Ask the owner.")
    if existing:
        user_id = existing["user_id"]
        await db.users.update_one(
            {"user_id": user_id},
            {"$set": {"name": data.get("name", ""), "picture": data.get("picture")}},
        )
    else:
        user_id = f"user_{uuid.uuid4().hex[:12]}"
        # First account on an empty database becomes the owner.
        await db.users.insert_one({
            "user_id": user_id, "email": email, "name": data.get("name", ""),
            "picture": data.get("picture"), "created_at": now_utc(),
            "role": "admin", "status": "approved", "auth": "google",
        })
    session_token = data["session_token"]
    await db.user_sessions.insert_one({
        "session_token": session_token, "user_id": user_id,
        "expires_at": now_utc() + timedelta(days=7), "created_at": now_utc(),
    })
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0})
    return {"session_token": session_token, "user": User(**user).model_dump()}


@api_router.get("/auth/me")
async def me(user: User = Depends(get_current_user)):
    return user.model_dump()


@api_router.post("/auth/logout")
async def logout(request: Request, user: User = Depends(get_current_user)):
    token = request.headers.get("Authorization", "")[7:].strip()
    await db.user_sessions.delete_one({"session_token": token})
    return {"ok": True}


# ---------------- Phone + password accounts ----------------
DUMMY_HASH = bcrypt.hashpw(b"dummy-password", bcrypt.gensalt(12)).decode()
MAX_FAILS, LOCK_MINUTES = 5, 15


def norm_phone(raw: str) -> Optional[str]:
    d = re.sub(r"\D", "", raw or "")
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    elif len(d) == 11 and d.startswith("0"):
        d = d[1:]
    return d if re.fullmatch(r"[6-9]\d{9}", d) else None


def hash_pw(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt(12)).decode()


def check_pw(p: str, h: Optional[str]) -> bool:
    try:
        return bcrypt.checkpw(p.encode(), (h or DUMMY_HASH).encode()) and bool(h)
    except ValueError:
        return False


def aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


class SignupIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    phone: str
    password: str = Field(min_length=8, max_length=128)


class PhoneLoginIn(BaseModel):
    phone: str
    password: str = Field(max_length=128)


class ChangePwIn(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class PermsIn(BaseModel):
    perms: List[str]


@api_router.post("/auth/signup")
async def signup(body: SignupIn):
    p = norm_phone(body.phone)
    if not p:
        raise HTTPException(status_code=422, detail="Enter a valid 10-digit mobile number")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Enter your name")
    doc = {"name": name, "password_hash": hash_pw(body.password), "status": "pending", "perms": [],
           "must_change_password": False, "created_at": now_utc()}
    existing = await db.users.find_one({"phone": p}, {"_id": 0})
    if existing:
        if existing.get("status") not in ("rejected", "removed"):
            raise HTTPException(status_code=409, detail="This number already has an account or a pending request")
        await db.users.update_one({"phone": p}, {"$set": doc})
    else:
        await db.users.insert_one({**doc, "user_id": f"user_{uuid.uuid4().hex[:12]}", "email": f"+91{p}",
                                   "phone": p, "role": "staff", "auth": "phone", "picture": None})
    return {"status": "pending"}


@api_router.post("/auth/login")
async def phone_login(body: PhoneLoginIn):
    p = norm_phone(body.phone)
    if not p:
        raise HTTPException(status_code=401, detail="Wrong phone number or password")
    fail = await db.login_failures.find_one({"phone": p}, {"_id": 0})
    if fail and fail.get("locked_until") and aware(fail["locked_until"]) > now_utc():
        mins = max(1, math.ceil((aware(fail["locked_until"]) - now_utc()).total_seconds() / 60))
        raise HTTPException(status_code=429, detail=f"Too many wrong attempts. Try again in {mins} min.")
    user = await db.users.find_one({"phone": p}, {"_id": 0})
    if not check_pw(body.password, user.get("password_hash") if user else None):
        recent = fail and fail.get("last_fail") and aware(fail["last_fail"]) > now_utc() - timedelta(minutes=LOCK_MINUTES)
        count = (fail.get("count", 0) if recent else 0) + 1
        upd = {"count": 0, "locked_until": now_utc() + timedelta(minutes=LOCK_MINUTES)} if count >= MAX_FAILS \
            else {"count": count, "locked_until": None}
        upd["last_fail"] = now_utc()
        await db.login_failures.update_one({"phone": p}, {"$set": upd}, upsert=True)
        if count >= MAX_FAILS:
            raise HTTPException(status_code=429, detail=f"Too many wrong attempts. Try again in {LOCK_MINUTES} min.")
        raise HTTPException(status_code=401, detail="Wrong phone number or password")
    await db.login_failures.delete_one({"phone": p})
    status = user.get("status")
    if status == "pending":
        raise HTTPException(status_code=403, detail="Your request is waiting for the owner's approval.")
    if status == "rejected":
        raise HTTPException(status_code=403, detail="Your request was not approved. You can send a new request.")
    if status != "approved":
        raise HTTPException(status_code=403, detail="Your access was removed by the owner.")
    token = secrets.token_urlsafe(32)
    await db.user_sessions.insert_one({"session_token": token, "user_id": user["user_id"],
                                       "expires_at": now_utc() + timedelta(days=30), "created_at": now_utc()})
    return {"session_token": token}


@api_router.post("/auth/change-password")
async def change_password(body: ChangePwIn, request: Request, user: User = Depends(get_current_user)):
    doc = await db.users.find_one({"user_id": user.user_id}, {"_id": 0, "password_hash": 1})
    if not doc or not doc.get("password_hash"):
        raise HTTPException(status_code=400, detail="This account signs in with Google")
    if not check_pw(body.current_password, doc["password_hash"]):
        raise HTTPException(status_code=400, detail="Current password is wrong")
    await db.users.update_one({"user_id": user.user_id},
                              {"$set": {"password_hash": hash_pw(body.new_password), "must_change_password": False}})
    token = request.headers.get("Authorization", "")[7:].strip()
    await db.user_sessions.delete_many({"user_id": user.user_id, "session_token": {"$ne": token}})
    return {"ok": True}


def public_user(u: dict) -> dict:
    c = u.get("created_at")
    return {"user_id": u["user_id"], "name": u.get("name", ""), "phone": u.get("phone"), "status": u.get("status"),
            "perms": u.get("perms", []), "created_at": c.isoformat() if isinstance(c, datetime) else c}


async def staff_or_404(user_id: str) -> dict:
    u = await db.users.find_one({"user_id": user_id, "role": "staff"}, {"_id": 0})
    if not u:
        raise HTTPException(status_code=404, detail="Person not found")
    return u


def checked_perms(perms: List[str]) -> List[str]:
    out = close_perms(perms)
    if not out:
        raise HTTPException(status_code=422, detail="Tick at least one permission")
    return out


@api_router.get("/admin/users")
async def admin_users(admin: User = Depends(require_admin)):
    users = await db.users.find({"role": "staff", "status": {"$in": ["pending", "approved"]}},
                                {"_id": 0, "password_hash": 0}).sort("created_at", -1).to_list(1000)
    return [public_user(u) for u in users]


@api_router.get("/admin/requests/count")
async def admin_request_count(admin: User = Depends(require_admin)):
    return {"pending": await db.users.count_documents({"role": "staff", "status": "pending"})}


@api_router.get("/admin/users/{user_id}")
async def admin_user(user_id: str, admin: User = Depends(require_admin)):
    return public_user(await staff_or_404(user_id))


@api_router.post("/admin/users/{user_id}/approve")
async def admin_approve(user_id: str, body: PermsIn, admin: User = Depends(require_admin)):
    u = await staff_or_404(user_id)
    if u.get("status") != "pending":
        raise HTTPException(status_code=409, detail="This request was already handled")
    await db.users.update_one({"user_id": user_id}, {"$set": {"status": "approved", "perms": checked_perms(body.perms),
                                                              "approved_at": now_utc(), "approved_by": admin.user_id}})
    return public_user(await staff_or_404(user_id))


@api_router.post("/admin/users/{user_id}/reject")
async def admin_reject(user_id: str, admin: User = Depends(require_admin)):
    u = await staff_or_404(user_id)
    if u.get("status") != "pending":
        raise HTTPException(status_code=409, detail="This request was already handled")
    await db.users.update_one({"user_id": user_id}, {"$set": {"status": "rejected", "perms": []}})
    return {"ok": True}


@api_router.put("/admin/users/{user_id}/perms")
async def admin_set_perms(user_id: str, body: PermsIn, admin: User = Depends(require_admin)):
    u = await staff_or_404(user_id)
    if u.get("status") != "approved":
        raise HTTPException(status_code=409, detail="This person doesn't have access")
    await db.users.update_one({"user_id": user_id}, {"$set": {"perms": checked_perms(body.perms)}})
    return public_user(await staff_or_404(user_id))


@api_router.post("/admin/users/{user_id}/remove")
async def admin_remove(user_id: str, admin: User = Depends(require_admin)):
    await staff_or_404(user_id)
    await db.users.update_one({"user_id": user_id}, {"$set": {"status": "removed", "perms": []}})
    await db.user_sessions.delete_many({"user_id": user_id})
    return {"ok": True}


@api_router.post("/admin/users/{user_id}/reset-password")
async def admin_reset_password(user_id: str, admin: User = Depends(require_admin)):
    u = await staff_or_404(user_id)
    temp = f"{secrets.randbelow(10 ** 8):08d}"
    await db.users.update_one({"user_id": user_id},
                              {"$set": {"password_hash": hash_pw(temp), "must_change_password": True}})
    await db.user_sessions.delete_many({"user_id": user_id})
    await db.login_failures.delete_one({"phone": u.get("phone")})
    return {"temp_password": temp}


# ---------------- Stock helpers ----------------
def fmt_num(x: Optional[float]) -> str:
    if x is None:
        return ""
    return str(int(x)) if float(x).is_integer() else str(x)


def size_label(item: dict) -> str:
    if not item.get("width") and not item.get("thickness"):
        return "Mixed sizes"
    s = f"{fmt_num(item['width'])} x {fmt_num(item['thickness'])}"
    if item.get("length"):
        s += f" x {fmt_num(item['length'])}"
    return s + " mm"


async def get_item_or_404(item_id: str) -> dict:
    item = await db.stock_items.find_one({"item_id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    return item


async def find_or_create_item(base: dict, category: str) -> dict:
    q = {
        "thickness": base["thickness"], "width": base["width"],
        "length": base.get("length"), "grade_key": gkey(base["grade"]), "category": category,
    }
    item = await db.stock_items.find_one(q, {"_id": 0})
    if item:
        return item
    ts = now_utc().isoformat()
    item = {**q, "grade": base["grade"], "item_id": f"item_{uuid.uuid4().hex[:12]}", "weight_mt": 0.0, "created_at": ts, "updated_at": ts}
    await db.stock_items.insert_one(dict(item))
    return item


async def set_weight(item_id: str, weight: float):
    await db.stock_items.update_one(
        {"item_id": item_id}, {"$set": {"weight_mt": r3(weight), "updated_at": now_utc().isoformat()}}
    )


async def inc_weight(item_id: str, delta: float, require: Optional[float] = None) -> Optional[float]:
    """Atomically add delta (rounded to 3 dp). If require is set, only applies when stock >= require."""
    q: dict = {"item_id": item_id}
    if require is not None:
        q["weight_mt"] = {"$gte": r3(require) - 1e-9}
    doc = await db.stock_items.find_one_and_update(
        q,
        [{"$set": {"weight_mt": {"$round": [{"$add": ["$weight_mt", delta]}, 3]},
                   "updated_at": now_utc().isoformat()}}],
        projection={"_id": 0, "weight_mt": 1},
        return_document=ReturnDocument.AFTER,
    )
    return None if doc is None else doc["weight_mt"]


async def log_txn(item: dict, ttype: str, weight: float, balance_after: float, user: User,
                  date: Optional[str] = None, note: Optional[str] = None,
                  to_category: Optional[str] = None, to_item_id: Optional[str] = None) -> dict:
    txn = Transaction(
        txn_id=f"txn_{uuid.uuid4().hex[:12]}", item_id=item["item_id"], type=ttype,
        weight_mt=r3(weight), date=date or now_utc().date().isoformat(),
        size_label=size_label(item), grade=item["grade"], category=item["category"],
        to_category=to_category, to_item_id=to_item_id, balance_after=r3(balance_after),
        note=note, user_name=user.name or user.email, created_at=now_utc().isoformat(),
    ).model_dump()
    await db.transactions.insert_one({**txn, "grade_key": gkey(item["grade"])})
    return txn


async def do_transfer(item: dict, to_category: str, weight: float, user: User, note: Optional[str], date: Optional[str] = None):
    # Negative stock may be moved too (source/target can go below zero).
    src_after = await inc_weight(item["item_id"], -weight)
    if src_after is None:
        raise HTTPException(status_code=404, detail="Item not found")
    target = await find_or_create_item(item, to_category)
    await inc_weight(target["item_id"], weight)
    await log_txn(item, "transfer", weight, src_after, user, date=date, note=note,
                  to_category=to_category, to_item_id=target["item_id"])
    return target


# ---------------- Stock routes ----------------
@api_router.get("/stock", response_model=List[StockItem])
async def list_stock(category: Optional[Category] = None, grade: Optional[str] = None,
                     q: Optional[str] = None, user: User = Depends(need("view_stock"))):
    query: dict = {}
    if category:
        query["category"] = category
    if grade:
        query["grade_key"] = gkey(grade)
    items = await db.stock_items.find(query, {"_id": 0}).to_list(5000)
    # Same grade grouped together; within a grade, width then thickness then length ascending.
    items.sort(key=lambda i: (gkey(i.get("grade")), float(i.get("width") or 0),
                              float(i.get("thickness") or 0), float(i.get("length") or 0)))
    if q:
        ql = q.lower().replace(" ", "")
        qk = gkey(q)
        items = [i for i in items if ql in (size_label(i) + i["grade"]).lower().replace(" ", "")
                 or (qk and qk in gkey(i["grade"]))]
    return [StockItem(**i) for i in items]


LETTER_GRADES = {"MS", "MILDSTEEL", "CHQ", "HCHCR", "OHNS", "HSS", "SS", "CRS", "HR", "CR", "SPRINGSTEEL",
                 "COPPER", "CUPPER", "BRASS", "ALUMINIUM", "ALUMINUM"}


def is_unusual_grade(g: str) -> bool:
    """Party / brand names rather than metallurgical grades (no digit and not a known letter grade)."""
    k = gkey(g)
    return not re.search(r"\d", k) and k not in LETTER_GRADES


@api_router.get("/stock/export.xlsx")
async def export_stock_excel(user: User = Depends(need("export_pdf"))):
    from fastapi.responses import Response
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    items = await db.stock_items.find({}, {"_id": 0}).to_list(5000)
    items.sort(key=lambda i: (gkey(i.get("grade")), float(i.get("width") or 0),
                              float(i.get("thickness") or 0), float(i.get("length") or 0)))
    totals = {c: r3(sum(i["weight_mt"] for i in items if i["category"] == c)) for c in CATEGORIES}
    grand = r3(sum(totals.values()))
    main = [i for i in items if i["category"] == "main" and round(i["weight_mt"], 3) != 0]
    main = [i for i in main if not is_unusual_grade(i["grade"])] + [i for i in main if is_unusual_grade(i["grade"])]

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Stock"
    thin, thick = Side(style="thin", color="000000"), Side(style="medium", color="000000")
    grid = Border(left=thin, right=thin, top=thin, bottom=thin)
    bold = Font(bold=True, color="000000", size=11)
    head_fill = PatternFill("solid", fgColor="D9D9D9")
    num = "0.000"

    blocks = min(4, max(1, math.ceil(len(main) / 60)))
    per = max(1, math.ceil(len(main) / blocks))
    last_col = blocks * 4 - 1
    ist = now_utc() + timedelta(hours=5, minutes=30)

    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=last_col)
    ws.cell(1, 1, "STOCK STATEMENT").font = Font(bold=True, color="000000", size=16)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=last_col)
    ws.cell(2, 1, f"As on {ist.strftime('%d-%m-%Y %H:%M')}").font = bold

    # Summary grid on top
    summary = [("MAIN STOCK", totals["main"]), ("END CUTTING", totals["end_cutting"]),
               ("UNDER/OVER SIZE", totals["under_over"]), ("GRAND TOTAL", grand)]
    for n, (label, val) in enumerate(summary):
        r = 4 + n
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        a = ws.cell(r, 1, label)
        ws.cell(r, 2).border = grid
        b = ws.cell(r, 3, val)
        b.number_format = num
        for c in (a, b):
            c.font = Font(bold=True, color="000000", size=12 if label == "GRAND TOTAL" else 11)
            c.border = grid
        if label == "GRAND TOTAL":
            a.fill = b.fill = head_fill

    top = 9
    ws.merge_cells(start_row=top, start_column=1, end_row=top, end_column=last_col)
    ws.cell(top, 1, f"MAIN STOCK DETAILS ({len(main)} sizes)").font = bold
    hdr = top + 1
    for b in range(blocks):
        c0 = b * 4 + 1
        for k, h in enumerate(["SIZE (W x T x L)", "GRADE", "MT"]):
            cell = ws.cell(hdr, c0 + k, h)
            cell.font, cell.fill, cell.border = bold, head_fill, grid
            cell.alignment = Alignment(horizontal="right" if k == 2 else "left")
        chunk = main[b * per:(b + 1) * per]
        for n, i in enumerate(chunk):
            r = hdr + 1 + n
            new_grade = n > 0 and gkey(chunk[n - 1]["grade"]) != gkey(i["grade"])
            border = Border(left=thin, right=thin, bottom=thin, top=thick if new_grade else thin)
            for k, v in enumerate([size_label(i), i["grade"], r3(i["weight_mt"])]):
                cell = ws.cell(r, c0 + k, v)
                cell.font, cell.border = bold, border
                if k == 2:
                    cell.number_format = num
        ws.column_dimensions[get_column_letter(c0)].width = 18
        ws.column_dimensions[get_column_letter(c0 + 1)].width = 16
        ws.column_dimensions[get_column_letter(c0 + 2)].width = 10
        if b < blocks - 1:
            ws.column_dimensions[get_column_letter(c0 + 3)].width = 2

    # Print on a single A4 page with grid lines
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.orientation = "portrait"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_options.gridLines = True
    ws.print_options.horizontalCentered = True
    ws.page_margins.left = ws.page_margins.right = 0.3
    ws.page_margins.top = ws.page_margins.bottom = 0.4
    ws.print_title_rows = f"{hdr}:{hdr}"

    buf = io.BytesIO()
    wb.save(buf)
    name = f"Stock_Statement_{ist.strftime('%d-%m-%Y')}.xlsx"
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@api_router.get("/stock/summary")
async def stock_summary(user: User = Depends(need("view_stock"))):
    totals = {c: 0.0 for c in CATEGORIES}
    counts = {c: 0 for c in CATEGORIES}
    async for i in db.stock_items.find({}, {"_id": 0, "category": 1, "weight_mt": 1}):
        totals[i["category"]] += i["weight_mt"]
        counts[i["category"]] += 1
    today = now_utc().date().isoformat()
    prod_today = 0.0
    purchase_today = 0.0
    sale_today = 0.0
    async for t in db.transactions.find({"date": today, "type": {"$in": ["production", "purchase", "sale"]}}, {"_id": 0}):
        if t["type"] == "production":
            prod_today += t["weight_mt"]
        elif t["type"] == "purchase":
            purchase_today += t["weight_mt"]
        else:
            sale_today += t["weight_mt"]
    return {
        "totals": {k: r3(v) for k, v in totals.items()},
        "counts": counts,
        "grand_total": r3(sum(totals.values())),
        "production_today": r3(prod_today),
        "purchase_today": r3(purchase_today),
        "sale_today": r3(sale_today),
    }


@api_router.get("/grades", response_model=List[str])
async def list_grades(user: User = Depends(get_current_user)):
    grades = await db.stock_items.distinct("grade")
    return sorted(grades, key=gkey)


@api_router.get("/catalog")
async def catalog(user: User = Depends(need("production", "purchase", "sale", "view_stock"))):
    """Sizes and grades for entry suggestions, without balances."""
    items = await db.stock_items.find({}, {"_id": 0, "item_id": 1, "width": 1, "thickness": 1, "length": 1,
                                           "grade": 1, "category": 1, "weight_mt": 1}).to_list(5000)
    items.sort(key=lambda i: (gkey(i.get("grade")), float(i.get("width") or 0), float(i.get("thickness") or 0)))
    return items


@api_router.post("/stock", response_model=StockItem)
async def create_stock(body: StockCreate, user: User = Depends(need("products_edit"))):
    grade = await resolve_grade(body.grade)
    if not gkey(grade):
        raise HTTPException(status_code=422, detail="Grade must contain letters or numbers")
    base = {"thickness": body.thickness, "width": body.width, "length": body.length, "grade": grade}
    existing = await db.stock_items.find_one({"thickness": body.thickness, "width": body.width, "length": body.length,
                                              "grade_key": gkey(grade), "category": body.category}, {"_id": 0})
    if existing:
        raise HTTPException(status_code=409, detail="This size & grade already exists in this category")
    item = await find_or_create_item(base, body.category)
    if body.initial_weight_mt > 0:
        await set_weight(item["item_id"], body.initial_weight_mt)
        await log_txn(item, "opening", body.initial_weight_mt, body.initial_weight_mt, user, note="Opening stock")
    return StockItem(**(await get_item_or_404(item["item_id"])))


SIZE_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*[^\d.]+\s*(\d+(?:\.\d+)?)")


def parse_category(v) -> Optional[str]:
    s = str(v or "").strip().lower().replace("-", " ").replace("_", " ")
    if not s or s.startswith("main") or s in ("prime", "regular"):
        return "main"
    if s.startswith("end") or s in ("ec", "cutting", "e/c"):
        return "end_cutting"
    if s.startswith(("under", "over", "u/o", "o/u")) or s in ("uo", "ou", "under/over size"):
        return "under_over"
    return None


def read_rows(filename: str, content: bytes) -> List[list]:
    name = (filename or "").lower()
    if name.endswith((".xlsx", ".xlsm")):
        wb = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        ws = wb.worksheets[0]
        return [list(r) for r in ws.iter_rows(values_only=True)]
    if name.endswith(".csv") or name.endswith(".txt"):
        text = content.decode("utf-8-sig", errors="ignore")
        return [r for r in csv.reader(io.StringIO(text))]
    raise HTTPException(status_code=400, detail="Upload an Excel (.xlsx) or CSV file")


@api_router.post("/stock/import")
async def import_stock(file: UploadFile = File(...), user: User = Depends(need("opening_import"))):
    rows = read_rows(file.filename, await file.read())
    rows = [(i + 1, r) for i, r in enumerate(rows) if any(c not in (None, "") for c in r)]
    if not rows:
        raise HTTPException(status_code=400, detail="File is empty")
    cols = {"size": 0, "grade": 1, "weight": 2, "category": 3}
    header = [str(c or "").strip().lower() for c in rows[0][1]]
    if any("size" in h or "grade" in h for h in header):
        found = {}
        for i, h in enumerate(header):
            if "size" in h and "size" not in found:
                found["size"] = i
            elif "grade" in h and "grade" not in found:
                found["grade"] = i
            elif ("weight" in h or "mt" in h.split() or "qty" in h or "stock" in h or "ton" in h) and "weight" not in found:
                found["weight"] = i
            elif ("cat" in h or "type" in h) and "category" not in found:
                found["category"] = i
        if not {"size", "grade", "weight"} <= found.keys():
            raise HTTPException(status_code=400, detail="Header must include Size, Grade and Weight columns")
        cols = found
        rows = rows[1:]

    def cell(r, k):
        i = cols.get(k)
        return r[i] if i is not None and i < len(r) else None

    entries = [(n, cell(r, "size"), cell(r, "grade"), cell(r, "weight"), cell(r, "category")) for n, r in rows]
    return await apply_opening(entries, user)


async def apply_opening(entries: list, user: User) -> dict:
    """entries: (row_no, size, grade, weight, category). Existing size+grade+category gets weight REPLACED."""
    created, updated, skipped = 0, 0, []
    for n, size_v, grade_v, weight_v, cat_v in entries:
        m = SIZE_RE.match(str(size_v or ""))
        grade = await resolve_grade(grade_v)
        cat = parse_category(cat_v)
        # End Cutting / Under-Over opening stock may be one lump quantity without size or grade.
        if cat in ("end_cutting", "under_over") and not str(size_v or "").strip():
            size_v = "0x0"
            grade = grade if gkey(grade) else "MIXED"
            m = SIZE_RE.match(size_v)
        try:
            weight = float(str(weight_v).replace(",", "").strip())
        except (TypeError, ValueError):
            weight = None
        if not m:
            skipped.append({"row": n, "reason": "Size not readable (use e.g. 1250x8)"})
            continue
        if not gkey(grade):
            skipped.append({"row": n, "reason": "Grade missing"})
            continue
        if weight is None or not math.isfinite(weight) or weight < 0:
            skipped.append({"row": n, "reason": "Weight missing or invalid"})
            continue
        if cat is None:
            skipped.append({"row": n, "reason": "Unknown category"})
            continue
        width, thickness = float(m.group(1)), float(m.group(2))
        base = {"width": width, "thickness": thickness, "grade": grade, "category": cat}
        item = await db.stock_items.find_one({"width": width, "thickness": thickness, "grade_key": gkey(grade),
                                              "category": cat}, {"_id": 0})
        if item:
            updated += 1
        else:
            item = await find_or_create_item({**base, "length": None}, cat)
            created += 1
        delta = r3(weight - item["weight_mt"])
        if delta != 0:
            await set_weight(item["item_id"], weight)
            await log_txn(item, "opening", delta, weight, user, note=f"Opening stock import = {fmt_num(r3(weight))} MT")
    return {"created": created, "updated": updated, "skipped": skipped}


class OpeningRow(BaseModel):
    size: Optional[str] = ""
    grade: Optional[str] = ""
    weight_mt: Optional[float] = Field(default=None, allow_inf_nan=False)
    category: Optional[str] = None


class OpeningRowsIn(BaseModel):
    rows: List[OpeningRow] = Field(min_length=1, max_length=500)


@api_router.post("/stock/import-rows")
async def import_rows(body: OpeningRowsIn, user: User = Depends(need("opening_import"))):
    entries = [(n, r.size, r.grade, r.weight_mt, r.category) for n, r in enumerate(body.rows, start=1)]
    return await apply_opening(entries, user)


@api_router.get("/stock/{item_id}", response_model=StockItem)
async def get_stock(item_id: str, user: User = Depends(need("view_stock"))):
    return StockItem(**(await get_item_or_404(item_id)))


@api_router.put("/stock/{item_id}", response_model=StockItem)
async def update_stock(item_id: str, body: StockUpdate, user: User = Depends(need("products_edit"))):
    item = await get_item_or_404(item_id)
    grade = await resolve_grade(body.grade, exclude_item_id=item_id)
    k = gkey(grade)
    if not k:
        raise HTTPException(status_code=422, detail="Grade must contain letters or numbers")
    base = {"thickness": body.thickness, "width": body.width, "length": body.length, "grade": grade, "grade_key": k}
    clash = await db.stock_items.find_one({"thickness": body.thickness, "width": body.width, "length": body.length,
                                           "grade_key": k, "category": item["category"], "item_id": {"$ne": item_id}}, {"_id": 0})
    if clash:
        raise HTTPException(status_code=409, detail="This size & grade already exists in this category")
    await db.stock_items.update_one({"item_id": item_id}, {"$set": {**base, "updated_at": now_utc().isoformat()}})
    await db.transactions.update_many({"item_id": item_id}, {"$set": {"size_label": size_label(base), "grade": grade, "grade_key": k}})
    return StockItem(**(await get_item_or_404(item_id)))


@api_router.delete("/stock/{item_id}")
async def delete_stock(item_id: str, user: User = Depends(need("products_delete"))):
    await get_item_or_404(item_id)
    await db.stock_items.delete_one({"item_id": item_id})
    return {"ok": True}


async def add_inflow(item_id: str, ttype: str, body: ProductionIn, user: User) -> StockItem:
    check_date(body.date)
    item = await get_item_or_404(item_id)
    new_w = await inc_weight(item_id, body.weight_mt)
    if new_w is None:
        raise HTTPException(status_code=404, detail="Item not found")
    await log_txn(item, ttype, body.weight_mt, new_w, user, date=body.date, note=body.note)
    return StockItem(**(await get_item_or_404(item_id)))


@api_router.post("/stock/{item_id}/production", response_model=StockItem)
async def add_production(item_id: str, body: ProductionIn, user: User = Depends(need("production"))):
    return await add_inflow(item_id, "production", body, user)


@api_router.post("/stock/{item_id}/purchase", response_model=StockItem)
async def add_purchase(item_id: str, body: ProductionIn, user: User = Depends(need("purchase"))):
    return await add_inflow(item_id, "purchase", body, user)


@api_router.post("/entries/bulk")
async def bulk_entries(body: BulkIn, user: User = Depends(get_current_user)):
    if not user.can(body.type):
        raise HTTPException(status_code=403, detail=f"You don't have permission for {body.type} entry. Ask the owner.")
    if user.role != "admin" and len(body.rows) > 1:
        raise HTTPException(status_code=403, detail="Multi entry is for the owner only. Save one entry at a time.")
    check_date(body.date)
    # 1) validate every row first so nothing is applied on a bad sheet
    parsed: list = []
    for n, r in enumerate(body.rows, start=1):
        if r.item_id:
            parsed.append(("id", r.item_id))
            continue
        m = SIZE_RE.match(r.size or "")
        grade = await resolve_grade(r.grade)
        if not m or float(m.group(1)) <= 0 or float(m.group(2)) <= 0:
            raise HTTPException(status_code=422, detail=f"Row {n}: size not readable (use e.g. 1250x8)")
        if not gkey(grade):
            raise HTTPException(status_code=422, detail=f"Row {n}: grade missing")
        parsed.append(("new", {"width": float(m.group(1)), "thickness": float(m.group(2)), "grade": grade}))
    ids = list({v for k, v in parsed if k == "id"})
    items = {i["item_id"]: i async for i in db.stock_items.find({"item_id": {"$in": ids}}, {"_id": 0})}
    if any(i not in items for i in ids):
        raise HTTPException(status_code=404, detail="Some products no longer exist; refresh and try again")
    # 2) resolve typed size + grade to a Main product, creating it if needed
    created = 0
    row_ids: List[str] = []
    for k, v in parsed:
        if k == "id":
            row_ids.append(v)
            continue
        item = await db.stock_items.find_one({"width": v["width"], "thickness": v["thickness"],
                                              "grade_key": gkey(v["grade"]), "category": "main"}, {"_id": 0})
        if not item:
            item = await find_or_create_item({**v, "length": None}, "main")
            created += 1
        items[item["item_id"]] = item
        row_ids.append(item["item_id"])
    # 3) apply
    sign = -1 if body.type == "sale" else 1
    total = 0.0
    for item_id, r in zip(row_ids, body.rows):
        new_w = await inc_weight(item_id, sign * r.weight_mt)
        if new_w is None:
            continue
        await log_txn(items[item_id], body.type, r.weight_mt, new_w, user, date=body.date, note=body.note)
        total += r.weight_mt
    return {"count": len(body.rows), "total_mt": r3(total), "created_products": created}


EXTRACT_PROMPT = """You read photos of a steel rolling mill's production / sale / purchase register or slip.
The sheet may be handwritten or printed. Extract every line item.
Each item has: size (width x thickness in mm, e.g. 1250x8; if 3 numbers are written ignore the length;
if the sheet writes thickness first (e.g. 8x1250) reorder so the larger number (width) is first),
grade (e.g. E250, IS2062, M.S, SS304; copy as written, uppercase), and weight in metric tons
(if the sheet clearly uses kg, convert to MT).
Also detect whether the sheet is production, sale (dispatch) or purchase, and the date if written.
If the sheet has a category/section per line (Main/Prime, End Cutting, Under/Over size), include it as "category"
using one of "main", "end_cutting", "under_over"; otherwise null.
Reply with ONLY JSON, no markdown:
{"type": "production"|"sale"|"purchase"|null, "date": "YYYY-MM-DD"|null,
 "rows": [{"size": "1250x8", "grade": "E250", "weight_mt": 12.5, "category": null}]}
If a value is unreadable use null for it. If no table is found return {"type": null, "date": null, "rows": []}."""


@api_router.post("/entries/extract")
async def extract_entries(file: UploadFile = File(...), user: User = Depends(need("opening_import"))):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty image")
    if (len(content) > 15 * 1024 * 1024):
        raise HTTPException(status_code=413, detail="Image too large (max 15 MB)")
    is_image = content[:3] == b"\xff\xd8\xff" or content[:8] == b"\x89PNG\r\n\x1a\n" or (content[:4] == b"RIFF" and content[8:12] == b"WEBP")
    if not is_image:
        raise HTTPException(status_code=400, detail="Please upload a JPEG, PNG or WEBP photo")
    chat = LlmChat(
        api_key=os.environ["EMERGENT_LLM_KEY"],
        session_id=f"extract_{uuid.uuid4().hex}",
        system_message="You extract tabular data from images and reply with strict JSON only.",
    ).with_model("gemini", "gemini-3-flash-preview")
    msg = UserMessage(text=EXTRACT_PROMPT, file_contents=[ImageContent(image_base64=base64.b64encode(content).decode())])
    text = ""

    async def collect():
        nonlocal text
        async for ev in chat.stream_message(msg):
            if isinstance(ev, TextDelta):
                text += ev.content
            elif isinstance(ev, StreamDone):
                break

    try:
        await asyncio.wait_for(collect(), timeout=90)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Reading the photo took too long, please try again")
    except Exception as e:
        logger.exception("extract failed")
        raise HTTPException(status_code=502, detail=f"Could not read the photo: {e}")
    m = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(m.group(0)) if m else {}
    except json.JSONDecodeError:
        data = {}
    rows = []
    for r in data.get("rows") or []:
        if not isinstance(r, dict):
            continue
        w = r.get("weight_mt")
        try:
            w = float(w) if w is not None else None
            if w is not None and (not math.isfinite(w) or w < 0):
                w = None
        except (TypeError, ValueError):
            w = None
        cat = r.get("category")
        rows.append({"size": str(r.get("size") or "").strip(), "grade": str(r.get("grade") or "").strip().upper(),
                     "weight_mt": r3(w) if w is not None else None,
                     "category": cat if cat in ("main", "end_cutting", "under_over") else None})
    etype = data.get("type") if data.get("type") in ("production", "sale", "purchase") else None
    edate = data.get("date")
    try:
        check_date(edate)
    except HTTPException:
        edate = None
    logger.info("extract: %d rows, type=%s, missing weight=%d", len(rows), etype, sum(1 for r in rows if r["weight_mt"] is None))
    return {"type": etype, "date": edate, "rows": rows}


@api_router.post("/stock/{item_id}/sale")
async def add_sale(item_id: str, body: SaleIn, user: User = Depends(need("sale"))):
    check_date(body.date)
    item = await get_item_or_404(item_id)
    if body.transfer_to and body.transfer_to == item["category"]:
        raise HTTPException(status_code=400, detail="Cannot transfer to the same category")
    # Dispatch may exceed stock; balance can go negative.
    new_w = await inc_weight(item_id, -body.weight_mt)
    if new_w is None:
        raise HTTPException(status_code=404, detail="Item not found")
    await log_txn(item, "sale", body.weight_mt, new_w, user, date=body.date, note=body.note)
    transferred = 0.0
    target_id = None
    if body.transfer_to and new_w != 0:
        item = await get_item_or_404(item_id)
        target = await do_transfer(item, body.transfer_to, new_w, user, "Remaining after sale", date=body.date)
        transferred = new_w
        target_id = target["item_id"]
    return {
        "item": StockItem(**(await get_item_or_404(item_id))).model_dump(),
        "transferred_mt": r3(transferred),
        "transfer_item_id": target_id,
    }


@api_router.post("/stock/transfer-bulk")
async def transfer_bulk(body: BulkTransferIn, user: User = Depends(need("transfer"))):
    """Move the full balance (positive or negative) of each selected item to another category."""
    moved, skipped, total = 0, 0, 0.0
    for item_id in dict.fromkeys(body.item_ids):
        item = await db.stock_items.find_one({"item_id": item_id}, {"_id": 0})
        if not item or item["category"] == body.to_category or r3(item["weight_mt"]) == 0:
            skipped += 1
            continue
        w = item["weight_mt"]
        await do_transfer(item, body.to_category, w, user, body.note or "Bulk move")
        moved += 1
        total += w
    return {"moved": moved, "skipped": skipped, "total_mt": r3(total)}


@api_router.post("/stock/{item_id}/transfer")
async def transfer_stock(item_id: str, body: TransferIn, user: User = Depends(need("transfer"))):
    item = await get_item_or_404(item_id)
    if body.to_category == item["category"]:
        raise HTTPException(status_code=400, detail="Cannot transfer to the same category")
    weight = body.weight_mt if body.weight_mt is not None else item["weight_mt"]
    if r3(weight) == 0:
        raise HTTPException(status_code=400, detail="Nothing to transfer (balance is 0)")
    target = await do_transfer(item, body.to_category, weight, user, body.note)
    return {
        "item": StockItem(**(await get_item_or_404(item_id))).model_dump(),
        "transferred_mt": r3(weight),
        "transfer_item_id": target["item_id"],
    }




def txn_query(item_id: Optional[str], type: Optional[str], date_from: Optional[str], date_to: Optional[str],
              category: Optional[str], grade: Optional[str], q: Optional[str],
              grades: Optional[str] = None) -> dict:
    """Build shared History filters for transaction list and summary."""
    query: dict = {}
    conditions: list = []

    if item_id:
        conditions.append({
            "$or": [
                {"item_id": item_id},
                {"to_item_id": item_id}
            ]
        })

    if type:
        query["type"] = type

    if date_from or date_to:
        check_date(date_from)
        check_date(date_to)
        query["date"] = {
            k: v for k, v in (
                ("$gte", date_from),
                ("$lte", date_to)
            ) if v
        }

    if category:
        conditions.append({
            "$or": [
                {"category": category},
                {
                    "type": "transfer",
                    "to_category": category
                }
            ]
        })

    # Support the existing single-grade parameter and the new multi-grade
    # comma-separated parameter. Grade keys are normalized consistently.
    grade_keys = []
    if grades:
        grade_keys.extend(gkey(value) for value in grades.split(",") if gkey(value))
    elif grade:
        grade_keys.append(gkey(grade))

    if grade_keys:
        grade_keys = list(dict.fromkeys(grade_keys))
        query["grade_key"] = {"$in": grade_keys} if len(grade_keys) > 1 else grade_keys[0]

    if q and q.strip():
        size_text = q.strip()
        size_match = re.fullmatch(
            r"(>=|<=|>|<|=)?\\s*(\\d+(?:\\.\\d+)?)"
            r"(?:\\s*(?:x|\\*|×)\\s*\\d+(?:\\.\\d+)?)?",
            size_text,
            flags=re.IGNORECASE
        )
        if not size_match:
            raise HTTPException(
                status_code=422,
                detail="Invalid size filter. Use 125, >125, >=125, <125, <=125, or 125x8. The comparison uses width only."
            )

        operator = size_match.group(1) or "="
        width = float(size_match.group(2))
        mongo_operator = {
            ">": "$gt",
            "<": "$lt",
            ">=": "$gte",
            "<=": "$lte",
            "=": "$eq"
        }[operator]

        # Width is the first number in the stored label (e.g. "125 x 8 mm").
        query["$expr"] = {
            "$let": {
                "vars": {
                    "width_match": {
                        "$regexFind": {
                            "input": {"$ifNull": ["$size_label", ""]},
                            "regex": r"^\\s*(\\d+(?:\\.\\d+)?)"
                        }
                    }
                },
                "in": {
                    mongo_operator: [
                        {
                            "$convert": {
                                "input": {
                                    "$arrayElemAt": [
                                        {"$split": ["$$width_match.match", " "]},
                                        0
                                    ]
                                },
                                "to": "double",
                                "onError": -1,
                                "onNull": -1
                            }
                        },
                        width
                    ]
                }
            }
        }

    if conditions:
        query["$and"] = conditions

    return query



@api_router.get("/transactions", response_model=List[Transaction])
async def list_transactions(item_id: Optional[str] = None, type: Optional[str] = None,
                            date_from: Optional[str] = None, date_to: Optional[str] = None,
                            category: Optional[str] = None, grade: Optional[str] = None, q: Optional[str] = None,
                            grades: Optional[str] = None, limit: int = 500,
                            user: User = Depends(need("view_history", "view_stock"))):
    query = txn_query(item_id, type, date_from, date_to, category, grade, q, grades)
    if not user.can("view_history") and not item_id:
        raise HTTPException(status_code=403, detail="You don't have permission for this. Ask the owner.")
    txns = await db.transactions.find(query, {"_id": 0}).sort("created_at", -1).to_list(limit)
    return [Transaction(**t) for t in txns]



@api_router.get("/transactions/summary")
async def transactions_summary(date_from: Optional[str] = None, date_to: Optional[str] = None,
                               category: Optional[str] = None, grade: Optional[str] = None, q: Optional[str] = None,
                               grades: Optional[str] = None,
                               user: User = Depends(need("view_history"))):
    """Totals per entry type, plus transfer totals grouped by destination."""

    query = txn_query(None, None, date_from, date_to, category, grade, q, grades)

    out = {
        t: {"count": 0, "total_mt": 0.0}
        for t in ("production", "purchase", "sale", "transfer", "opening")
    }

    transfer_by_destination = {
        c: {"count": 0, "total_mt": 0.0}
        for c in CATEGORIES
    }

    async for t in db.transactions.find(
        query,
        {"_id": 0, "type": 1, "weight_mt": 1, "to_category": 1}
    ):
        ttype = t.get("type")
        weight = float(t.get("weight_mt") or 0)

        if ttype not in out:
            continue

        out[ttype]["count"] += 1
        out[ttype]["total_mt"] += weight

        if ttype == "transfer":
            destination = t.get("to_category")

            if destination in transfer_by_destination:
                transfer_by_destination[destination]["count"] += 1
                transfer_by_destination[destination]["total_mt"] += weight

    for v in out.values():
        v["total_mt"] = r3(v["total_mt"])

    for v in transfer_by_destination.values():
        v["total_mt"] = r3(v["total_mt"])

    out["all"] = {
        "count": sum(v["count"] for v in out.values()),
        "total_mt": None
    }

    out["transfer_by_destination"] = transfer_by_destination

    return out



async def get_txn_or_404(txn_id: str) -> dict:
    t = await db.transactions.find_one({"txn_id": txn_id}, {"_id": 0})
    if not t:
        raise HTTPException(status_code=404, detail="Transaction not found")
    return t


async def apply_txn_delta(t: dict, delta: float):
    """Apply +delta of the transaction's own weight effect to stock (use -weight to reverse)."""
    if t["type"] in ("production", "purchase", "opening"):
        await inc_weight(t["item_id"], delta)
    elif t["type"] == "sale":
        await inc_weight(t["item_id"], -delta)
    else:
        await inc_weight(t["item_id"], -delta)
        if t.get("to_item_id"):
            await inc_weight(t["to_item_id"], delta)


@api_router.get("/transactions/{txn_id}", response_model=Transaction)
async def get_transaction(txn_id: str, user: User = Depends(need("view_history"))):
    return Transaction(**(await get_txn_or_404(txn_id)))


@api_router.put("/transactions/{txn_id}", response_model=Transaction)
async def amend_transaction(txn_id: str, body: TxnUpdate, user: User = Depends(need("txn_edit"))):
    check_date(body.date)
    t = await get_txn_or_404(txn_id)
    if not await db.stock_items.find_one({"item_id": t["item_id"]}, {"_id": 1}):
        raise HTTPException(status_code=409, detail="Product of this entry was deleted; cannot amend")
    delta = r3(body.weight_mt - t["weight_mt"])
    if r3(body.weight_mt) == 0 or (body.weight_mt < 0 and t["type"] not in ("transfer", "opening")):
        raise HTTPException(status_code=422, detail="Weight must be greater than 0")
    if delta != 0:
        await apply_txn_delta(t, delta)
    upd = {"weight_mt": r3(body.weight_mt), "note": body.note,
           "balance_after": r3(t["balance_after"] + (-delta if t["type"] in ("sale", "transfer") else delta))}
    if body.date:
        upd["date"] = body.date
    await db.transactions.update_one({"txn_id": txn_id}, {"$set": upd})
    return Transaction(**(await get_txn_or_404(txn_id)))


@api_router.delete("/transactions/{txn_id}")
async def delete_transaction(txn_id: str, user: User = Depends(need("txn_edit"))):
    t = await get_txn_or_404(txn_id)
    # If the product was deleted, the stock change is skipped (no-op) and the entry is simply removed.
    await apply_txn_delta(t, -t["weight_mt"])
    await db.transactions.delete_one({"txn_id": txn_id})
    return {"ok": True}


app.include_router(api_router)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    # Strip raw inputs (may contain NaN/Infinity, which can't be JSON-encoded).
    detail = [{"loc": list(e.get("loc", [])), "msg": e.get("msg", "Invalid value")} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": detail})

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)


@app.on_event("startup")
async def startup():
    await db.users.create_index("email", unique=True)
    await db.users.create_index("user_id", unique=True)
    await db.users.create_index("phone", unique=True, sparse=True)
    await db.login_failures.create_index("phone", unique=True)
    # Google accounts that already used the app are the owner(s).
    await db.users.update_many({"role": {"$exists": False}}, {"$set": {"role": "admin", "status": "approved", "auth": "google"}})
    await db.user_sessions.create_index("session_token", unique=True)
    await db.user_sessions.create_index("user_id")
    await db.user_sessions.create_index("expires_at", expireAfterSeconds=0)
    await db.stock_items.create_index("item_id", unique=True)
    await normalize_grades()
    await db.stock_items.create_index(
        [("thickness", 1), ("width", 1), ("length", 1), ("grade_key", 1), ("category", 1)], unique=True
    )
    await db.transactions.create_index([("created_at", -1)])


async def normalize_grades():
    """Merge items whose grades differ only by case/spaces/symbols; idempotent, runs at startup."""
    from collections import Counter, defaultdict
    items = await db.stock_items.find({}, {"_id": 0}).to_list(None)
    spellings: dict = defaultdict(Counter)
    for i in items:
        spellings[gkey(i["grade"])][clean_grade(i["grade"])] += 1
    canon = {k: sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0] for k, c in spellings.items()}
    groups: dict = defaultdict(list)
    for i in items:
        groups[(i["thickness"], i["width"], i.get("length"), gkey(i["grade"]), i["category"])].append(i)
    if any(len(g) > 1 or g[0]["grade"] != canon[k[3]] or g[0].get("grade_key") != k[3] for k, g in groups.items()):
        try:
            await db.stock_items.drop_index("thickness_1_width_1_length_1_grade_1_category_1")
        except Exception:
            pass
    merged = 0
    for k, grp in groups.items():
        grade = canon[k[3]]
        keep = sorted(grp, key=lambda i: (i["grade"] != grade, i.get("created_at", "")))[0]
        others = [i["item_id"] for i in grp if i is not keep]
        if others:
            await db.transactions.update_many({"item_id": {"$in": others}}, {"$set": {"item_id": keep["item_id"]}})
            await db.transactions.update_many({"to_item_id": {"$in": others}}, {"$set": {"to_item_id": keep["item_id"]}})
            await db.stock_items.delete_many({"item_id": {"$in": others}})
            merged += len(others)
        if others or keep["grade"] != grade or keep.get("grade_key") != k[3]:
            await db.stock_items.update_one({"item_id": keep["item_id"]}, {"$set": {
                "grade": grade, "grade_key": k[3], "weight_mt": r3(sum(i["weight_mt"] for i in grp))}})
            await db.transactions.update_many({"item_id": keep["item_id"]}, {"$set": {"grade": grade, "grade_key": k[3]}})
    for g in await db.transactions.distinct("grade", {"grade_key": {"$exists": False}}):
        await db.transactions.update_many({"grade": g, "grade_key": {"$exists": False}}, {"$set": {"grade_key": gkey(g)}})
    if merged:
        logger.info("normalize_grades: merged %d duplicate items", merged)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
