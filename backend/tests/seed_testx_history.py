# Seeds TESTX transactions of every type (for History filter/totals UI tests). Prints summary for TESTX.
import json
import os

import requests

B = os.environ["EXPO_BACKEND_URL"].rstrip("/") + "/api"
H = {"Authorization": "Bearer test_session_token_123"}
items = [i for i in requests.get(f"{B}/stock", headers=H).json() if i["grade"] == "TESTX"]
it = next(i for i in items if i["width"] == 933 and i["category"] == "under_over")
iid = it["item_id"]
print(requests.post(f"{B}/stock/{iid}/production", headers=H, json={"weight_mt": 2}).status_code)
print(requests.post(f"{B}/stock/{iid}/purchase", headers=H, json={"weight_mt": 1.5, "date": "2026-09-15"}).status_code)
print(requests.post(f"{B}/stock/{iid}/sale", headers=H, json={"weight_mt": 0.5}).status_code)
print(requests.post(f"{B}/stock/{iid}/transfer", headers=H, json={"to_category": "end_cutting", "weight_mt": 1}).status_code)
print(json.dumps(requests.get(f"{B}/transactions/summary", headers=H, params={"grade": "TESTX"}).json()))
print(json.dumps(requests.get(f"{B}/transactions/summary", headers=H, params={"grade": "TESTX", "date_from": "2026-10-01"}).json()))
