# Photo extract API tests: POST /api/entries/extract (Gemini via Emergent LLM key)
# NOTE: each LLM call costs credits — only 2 LLM calls in this file.
import io
import os
import random

import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", os.environ.get("EXPO_BACKEND_URL", "")).rstrip("/")
TOKEN = "test_session_token_123"
URL = f"{BASE_URL}/api/entries/extract"
SHEET = "/tmp/sheet.jpg"


@pytest.fixture
def auth():
    return {"Authorization": f"Bearer {TOKEN}"}


def _non_table_jpeg() -> bytes:
    # Photo-like image with shapes/texture but no table/text
    from PIL import Image, ImageDraw
    random.seed(7)
    img = Image.new("RGB", (640, 480), (90, 140, 200))
    d = ImageDraw.Draw(img)
    for _ in range(40):
        x, y, r = random.randint(0, 640), random.randint(0, 480), random.randint(10, 60)
        d.ellipse([x - r, y - r, x + r, y + r], fill=tuple(random.randint(0, 255) for _ in range(3)))
    d.polygon([(0, 480), (320, 250), (640, 480)], fill=(40, 120, 40))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=80)
    return buf.getvalue()


# --- auth / validation (no LLM cost) ---
class TestExtractValidation:
    def test_requires_auth(self):
        with open(SHEET, "rb") as f:
            r = requests.post(URL, files={"file": ("sheet.jpg", f, "image/jpeg")}, timeout=30)
        assert r.status_code == 401

    def test_empty_file_400(self, auth):
        r = requests.post(URL, files={"file": ("e.jpg", b"", "image/jpeg")}, headers=auth, timeout=30)
        assert r.status_code == 400
        assert r.json()["detail"] == "Empty image"

    def test_missing_file_422(self, auth):
        r = requests.post(URL, headers=auth, timeout=30)
        assert r.status_code == 422


# --- LLM extraction ---
class TestExtractLLM:
    def test_sale_sheet_rows(self, auth):
        with open(SHEET, "rb") as f:
            r = requests.post(URL, files={"file": ("sheet.jpg", f, "image/jpeg")}, headers=auth, timeout=120)
        assert r.status_code == 200, r.text
        d = r.json()
        print("SHEET RESULT:", d)
        assert d["type"] == "sale"
        assert d["date"] == "2026-10-27"
        rows = d["rows"]
        assert len(rows) == 3
        got = {(x["size"].replace(" ", "").lower(), x["grade"], x["weight_mt"]) for x in rows}
        assert got == {("1250x8", "E250", 12.45), ("1500x10", "IS2062", 8.2), ("1250x6", "M.S", 3.75)}

    def test_non_table_image_empty_rows(self, auth):
        r = requests.post(URL, files={"file": ("pic.jpg", _non_table_jpeg(), "image/jpeg")}, headers=auth, timeout=120)
        assert r.status_code == 200, r.text
        d = r.json()
        print("NON-TABLE RESULT:", d)
        assert d["rows"] == []
        assert set(d.keys()) == {"type", "date", "rows"}
