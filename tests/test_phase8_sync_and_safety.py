"""Phase 8/9 tests: Android SyncManager idempotency, timestamp preservation, corrupt JSON safety, atomic writes, and backup snapshots."""

import json
import os
import sys

import pytest

WEB_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if WEB_ROOT not in sys.path:
    sys.path.insert(0, WEB_ROOT)

import app as flask_app  # noqa: E402
import cashmemo_domain as domain  # noqa: E402


@pytest.fixture()
def isolated_client(tmp_path):
    """Run Flask test_client against an isolated temporary data directory."""
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.app.config["DATA_DIR"] = str(data_dir)
    flask_app.ensure_data_files()
    with flask_app.app.test_client() as client:
        yield client, data_dir


def _simulate_android_sync(client, local_state):
    """
    Simulate Android SyncManager two-way sync against the Flask REST API.
    Returns (pushed_count, pulled_count).
    """
    pushed = 0
    pulled = 0

    # --- Pull remote snapshots ---
    remote_bills = client.get("/api/bills").get_json()
    remote_customers = client.get("/api/customers").get_json()
    remote_rates = client.get("/api/rates").get_json()

    # Bills: match by id, newer updatedAt wins
    r_bills_by_id = {b["id"]: b for b in remote_bills}
    l_bills_by_id = {b["id"]: b for b in local_state["bills"]}
    for lid, lb in list(l_bills_by_id.items()):
        rb = r_bills_by_id.get(lid)
        if rb is None or int(lb["updatedAt"]) > int(rb.get("updatedAt") or 0):
            resp = client.post("/api/bills", json=lb)
            assert resp.status_code == 200
            saved = resp.get_json()["bill"]
            l_bills_by_id[lid] = saved
            pushed += 1
    for rid, rb in r_bills_by_id.items():
        lb = l_bills_by_id.get(rid)
        if lb is None or int(rb.get("updatedAt") or 0) > int(lb["updatedAt"]):
            l_bills_by_id[rid] = rb
            pulled += 1
    local_state["bills"] = list(l_bills_by_id.values())

    # Customers: match by id or CustomerMatcher, newer lastTransactionAt wins
    for lc in list(local_state["customers"]):
        matched = next(
            (
                rc for rc in remote_customers
                if rc["id"] == lc["id"]
                or domain.customer_matches(
                    rc.get("name", ""), rc.get("phoneNumber", ""),
                    lc.get("name", ""), lc.get("phoneNumber", "")
                )
            ),
            None,
        )
        if matched is None or int(lc.get("lastTransactionAt") or 0) > int(matched.get("lastTransactionAt") or 0):
            payload = dict(lc)
            if matched:
                payload["id"] = matched["id"]
            resp = client.post("/api/customers", json=payload)
            assert resp.status_code == 200
            lc["id"] = resp.get_json()["customer"]["id"]
            pushed += 1

    remote_customers = client.get("/api/customers").get_json()
    for rc in remote_customers:
        matched = next(
            (
                lc for lc in local_state["customers"]
                if lc["id"] == rc["id"]
                or domain.customer_matches(
                    lc.get("name", ""), lc.get("phoneNumber", ""),
                    rc.get("name", ""), rc.get("phoneNumber", "")
                )
            ),
            None,
        )
        if matched is None:
            local_state["customers"].append(rc)
            pulled += 1
        elif int(rc.get("lastTransactionAt") or 0) > int(matched.get("lastTransactionAt") or 0):
            idx = local_state["customers"].index(matched)
            local_state["customers"][idx] = rc
            pulled += 1

    # Rates: match by id or PlantNameMatcher, newer updatedAt wins
    for lr in list(local_state["rates"]):
        matched = next(
            (
                rr for rr in remote_rates
                if rr["id"] == lr["id"]
                or domain.plant_names_match(rr.get("name", ""), lr.get("name", ""))
            ),
            None,
        )
        if matched is None or int(lr.get("updatedAt") or 0) > int(matched.get("updatedAt") or 0):
            payload = dict(lr)
            if matched:
                payload["id"] = matched["id"]
            resp = client.post("/api/rates", json=payload)
            assert resp.status_code == 200
            lr["id"] = resp.get_json()["rate"]["id"]
            pushed += 1

    remote_rates = client.get("/api/rates").get_json()
    for rr in remote_rates:
        matched = next(
            (
                lr for lr in local_state["rates"]
                if lr["id"] == rr["id"]
                or domain.plant_names_match(lr.get("name", ""), rr.get("name", ""))
            ),
            None,
        )
        if matched is None:
            local_state["rates"].append(rr)
            pulled += 1
        elif int(rr.get("updatedAt") or 0) > int(matched.get("updatedAt") or 0):
            idx = local_state["rates"].index(matched)
            local_state["rates"][idx] = rr
            pulled += 1

    return pushed, pulled


def test_sync_push_pull_and_second_sync_idempotent(isolated_client):
    client, _ = isolated_client

    # Seed existing remote records on server with deterministic timestamps
    assert client.post("/api/rates", json={
        "id": "rate_remote_1",
        "name": "Gulab (गुलाब)",
        "category": "Flower",
        "retailPrice": 80,
        "wholesalePrice": 60,
        "updatedAt": 1700001000000,
    }).status_code == 200
    assert client.post("/api/customers", json={
        "id": "cust_remote_1",
        "name": "Sohan Garden",
        "phoneNumber": "9811112222",
        "address": "Patna",
        "outstandingBalance": 0,
        "totalPurchased": 0,
        "totalPaid": 0,
        "lastTransactionAt": 0,
        "createdAt": 1700000500000,
    }).status_code == 200
    assert client.post("/api/bills", json={
        "id": "bill_remote_1",
        "memoNumber": "1001",
        "date": "28/11/2026",
        "customerName": "Remote Buyer",
        "items": [{"description": "Gulab", "quantity": 1, "rate": 80, "amount": 80}],
        "subtotal": 80,
        "grandTotal": 80,
        "paidAmount": 80,
        "balanceDue": 0,
        "isWholesale": False,
        "createdAt": 1700001000000,
        "updatedAt": 1700001000000,
    }).status_code == 200

    # Confirm explicit lastTransactionAt == 0 was preserved
    rem_custs = client.get("/api/customers").get_json()
    assert rem_custs[0]["lastTransactionAt"] == 0

    # Local Android state with new items + zero-tx remote customer excluded
    android_state = {
        "bills": [{
            "id": "bill_phone_1",
            "memoNumber": "1002",
            "date": "28/11/2026",
            "customerName": "Phone Buyer",
            "items": [{"description": "Genda", "quantity": 10, "rate": 25, "amount": 250}],
            "subtotal": 250,
            "grandTotal": 250,
            "paidAmount": 100,
            "balanceDue": 150,
            "isWholesale": True,
            "createdAt": 1700002000000,
            "updatedAt": 1700002000000,
        }],
        "customers": [{
            "id": "cust_phone_1",
            "name": "Phone Buyer",
            "phoneNumber": "9822223333",
            "address": "Gaya",
            "outstandingBalance": 150,
            "totalPurchased": 250,
            "totalPaid": 100,
            "lastPromiseNote": "Next Friday",
            "lastTransactionAt": 1700002000000,
            "createdAt": 1700002000000,
        }],
        "rates": [{
            "id": "rate_phone_1",
            "name": "Genda (गेंदा)",
            "category": "Seasonal",
            "retailPrice": 40,
            "wholesalePrice": 25,
            "updatedAt": 1700002000000,
        }],
    }

    # First two-way sync pushes 3 local items and pulls 3 remote items
    pushed1, pulled1 = _simulate_android_sync(client, android_state)
    assert pushed1 == 3
    assert pulled1 == 3

    # Verify bill preserved isWholesale & exact timestamps
    bills_after = {b["id"]: b for b in client.get("/api/bills").get_json()}
    assert bills_after["bill_phone_1"]["isWholesale"] is True
    assert bills_after["bill_phone_1"]["createdAt"] == 1700002000000
    assert bills_after["bill_phone_1"]["updatedAt"] == 1700002000000

    # Second immediate sync must be 100% idempotent ("nothing to update")
    pushed2, pulled2 = _simulate_android_sync(client, android_state)
    assert pushed2 == 0
    assert pulled2 == 0


def test_corrupt_json_creates_backup_and_refuses_overwrite(isolated_client):
    client, data_dir = isolated_client
    bills_file = data_dir / "bills.json"
    corrupt_payload = '{"broken": [1, 2, '
    bills_file.write_text(corrupt_payload, encoding="utf-8")

    res_get = client.get("/api/bills")
    assert res_get.status_code == 500
    body = res_get.get_json()
    assert body["success"] is False
    assert "corrupt" in body["error"].lower()

    corrupt_backups = list(data_dir.glob("bills.json.corrupt-*"))
    assert len(corrupt_backups) >= 1
    assert corrupt_backups[0].read_text(encoding="utf-8") == corrupt_payload
    # Original file remains untouched, never wiped to []
    assert bills_file.read_text(encoding="utf-8") == corrupt_payload

    # POST also refuses to overwrite corrupt file
    res_post = client.post("/api/bills", json={"memoNumber": "1001", "items": []})
    assert res_post.status_code == 500
    assert bills_file.read_text(encoding="utf-8") == corrupt_payload


def test_atomic_write_leaves_original_intact_on_failure(isolated_client, monkeypatch):
    _, data_dir = isolated_client
    bills_file = data_dir / "bills.json"
    original = [{"id": "b_keep", "memoNumber": "1001", "grandTotal": 500}]
    assert flask_app.write_json(str(bills_file), original) is True

    # Simulate an orphan mid-write .tmp file left behind after a crash
    orphan_tmp = data_dir / "bills.json.tmp.99999"
    orphan_tmp.write_text('{"half_written":', encoding="utf-8")
    assert json.loads(bills_file.read_text(encoding="utf-8")) == original

    # Simulate failure right before os.replace commits
    def broken_replace(_src, _dst):
        raise OSError("Simulated disk replace failure")

    monkeypatch.setattr(flask_app.os, "replace", broken_replace)
    ok = flask_app.write_json(str(bills_file), [{"id": "b_new"}])
    assert ok is False
    # Original file stays intact and clean
    assert json.loads(bills_file.read_text(encoding="utf-8")) == original


def test_backup_merge_and_replace_snapshots_pruned_to_ten(isolated_client):
    client, data_dir = isolated_client

    # Seed an existing customer and two rates
    client.post("/api/customers", json={"id": "c1", "name": "Existing", "lastTransactionAt": 500})
    client.post("/api/rates", json={"id": "r1", "name": "Old Rose", "retailPrice": 50, "updatedAt": 500})

    # Safe merge updates r1 (newer updatedAt), ignores stale change, preserves c1
    merge_res = client.post("/api/backup", json={
        "customers": [{"id": "c2", "name": "Merged In", "lastTransactionAt": 600}],
        "rates": [
            {"id": "r1", "name": "Old Rose", "retailPrice": 75, "updatedAt": 800},
        ],
    })
    assert merge_res.status_code == 200
    assert len(client.get("/api/customers").get_json()) == 2
    rates = {r["id"]: r for r in client.get("/api/rates").get_json()}
    assert rates["r1"]["retailPrice"] == 75

    # Run ?mode=replace 12 times with slight clock advances -> max 10 snapshots retained
    for i in range(12):
        # Ensure unique snapshot millisecond directory names
        import time
        time.sleep(0.005)
        rep = client.post(
            "/api/backup?mode=replace",
            json={
                "settings": {"shopNameEnglish": f"Shop v{i}", "gstin": "NaN"},
                "bills": [],
                "customers": [],
                "rates": [],
            },
        )
        assert rep.status_code == 200

    snap_dir = data_dir / "snapshots"
    snaps = sorted([p for p in snap_dir.iterdir() if p.is_dir() and p.name.startswith("snapshot_")])
    assert len(snaps) == 10

    # Gemini key never persists into settings or GET /api/backup; NaN GSTIN is cleaned
    client.post("/api/settings", json={"shopNameEnglish": "Clean Shop", "gstin": "NaN", "geminiApiKey": "SECRET-123"})
    settings = client.get("/api/settings").get_json()
    assert settings["gstin"] == ""
    assert "geminiApiKey" not in settings
    backup = client.get("/api/backup").get_json()
    assert "geminiApiKey" not in backup["settings"]
