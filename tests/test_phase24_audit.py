"""Phase 24 audit regression tests: symmetric round2, strict CustomerMatcher, safe IDs, validated atomic backup."""

import json
import math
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
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.app.config["DATA_DIR"] = str(data_dir)
    flask_app.ensure_data_files()
    with flask_app.app.test_client() as client:
        yield client, data_dir


def test_symmetric_round2_and_zero_normalization():
    assert domain.round2(1.005) == 1.01
    assert domain.round2(-1.005) == -1.01
    assert domain.round2(2.675) == 2.68
    assert domain.round2(-2.675) == -2.68
    assert domain.round2(0.285) == 0.29
    assert domain.round2(25_000_000.75) == 25_000_000.75
    assert domain.round2(-30_000_000.555) == -30_000_000.56
    z = domain.round2(-0.001)
    assert z == 0.0 and math.copysign(1.0, z) == 1.0
    assert domain.round2(float("nan")) == 0.0
    assert domain.round2(float("inf")) == 0.0
    assert domain.round2("not-a-num") == 0.0


def test_strict_customer_matching_no_cross_phone_false_positive():
    cust = {"id": "c1", "name": "Ramesh Kumar", "phoneNumber": "9876543210"}
    assert domain.matches_customer_record("Different Name", " 9876543210 ", cust) is True
    assert domain.matches_customer_record("Ramesh Kumar", "9999999999", cust) is False
    assert domain.matches_customer_record(" ramesh kumar ", "", cust) is True
    assert domain.matches_customer_record("", "", {"id": "c2", "name": "", "phoneNumber": ""}) is False


def test_collision_proof_ids_unique_10000():
    seen = set()
    for _ in range(10000):
        cid = domain.new_id("cust")
        assert cid.startswith("cust_")
        assert len(cid.rsplit("_", 1)[-1]) == 8
        seen.add(cid)
    assert len(seen) == 10000

    alloc_seen = {domain.new_alloc_id() for _ in range(2000)}
    assert len(alloc_seen) == 2000


def test_backup_exact_validation_messages_and_atomic_rollback(isolated_client, monkeypatch):
    client, data_dir = isolated_client

    client.post("/api/customers", json={"id": "c_base", "name": "Base Customer", "phoneNumber": "9000000001"})
    client.post("/api/bills", json={
        "id": "b_base", "memoNumber": "1001", "customerName": "Base Customer",
        "customerMobile": "9000000001", "grandTotal": 200, "paidAmount": 200, "balanceDue": 0,
    })

    bills_before = (data_dir / "bills.json").read_text(encoding="utf-8")
    custs_before = (data_dir / "customers.json").read_text(encoding="utf-8")

    # Exact validation error messages
    assert client.post("/api/backup", data="   ", content_type="application/json").get_json()["error"] == "Backup file is empty"
    assert client.post("/api/backup", data="{bad", content_type="application/json").get_json()["error"] == "Invalid backup JSON format"
    assert client.post("/api/backup", json=[]).get_json()["error"] == "Invalid backup JSON: expected a JSON object"
    assert client.post("/api/backup", json={"foo": 123}).get_json()["error"] == "Unrecognized backup file: missing data sections"

    # Malformed 3rd bill leaves disk store byte-identical
    bad_3rd = {
        "version": 7,
        "bills": [
            {"id": "b1", "memoNumber": "1002", "grandTotal": 100, "paidAmount": 100, "balanceDue": 0},
            {"id": "b2", "memoNumber": "1003", "grandTotal": 150, "paidAmount": 150, "balanceDue": 0},
            {"id": "b3", "memoNumber": "1004", "grandTotal": "corrupt_string", "paidAmount": 0, "balanceDue": 0},
        ],
    }
    res_bad = client.post("/api/backup?mode=replace", json=bad_3rd)
    assert res_bad.status_code == 400
    assert (data_dir / "bills.json").read_text(encoding="utf-8") == bills_before
    assert (data_dir / "customers.json").read_text(encoding="utf-8") == custs_before

    # Simulated failure mid multi-file os.replace rolls back cleanly from snapshot
    call_count = {"n": 0}
    real_replace = os.replace

    def fail_on_second_replace(src, dst):
        call_count["n"] += 1
        if call_count["n"] == 2:
            raise OSError("Simulated mid-transaction disk fault")
        return real_replace(src, dst)

    monkeypatch.setattr(flask_app.os, "replace", fail_on_second_replace)
    good_payload = {
        "version": 7,
        "settings": {"shopNameEnglish": "Should Rollback", "nextMemoNumber": 1010},
        "bills": [{"id": "b_new", "memoNumber": "INV-1042", "grandTotal": 500, "paidAmount": 500, "balanceDue": 0}],
        "customers": [],
        "rates": [],
    }
    res_fail = client.post("/api/backup?mode=replace", json=good_payload)
    assert res_fail.status_code == 500
    assert (data_dir / "bills.json").read_text(encoding="utf-8") == bills_before
    assert (data_dir / "customers.json").read_text(encoding="utf-8") == custs_before


def test_backup_bumps_memo_and_order_counters_and_is_idempotent(isolated_client):
    client, _ = isolated_client
    payload = {
        "version": 7,
        "settings": {"shopNameEnglish": "Vishal Nursery"},
        "bills": [
            {"id": "b1", "memoNumber": "INV-1042", "memoType": "CASH", "grandTotal": 300, "paidAmount": 300, "balanceDue": 0},
            None,
            {"id": "o1", "memoNumber": "ORD-205", "memoType": "ORDER", "orderStatus": "PENDING", "grandTotal": 500, "paidAmount": 100, "balanceDue": 400},
            {"id": "b2", "memoNumber": "NO-DIGITS", "memoType": "CASH", "grandTotal": 100, "paidAmount": 100, "balanceDue": 0},
        ],
        "customers": [{"id": "", "name": "Buyer One", "phoneNumber": "9811112222"}],
        "rates": [{"id": "", "name": "Ashoka", "retailPrice": 80, "wholesalePrice": 50}],
    }
    res1 = client.post("/api/backup", json=payload)
    assert res1.status_code == 200
    sett1 = client.get("/api/settings").get_json()
    assert sett1["nextMemoNumber"] == 1043
    assert sett1["nextOrderNumber"] == 206

    # Re-importing the exact same backup is idempotent
    res2 = client.post("/api/backup", json=payload)
    assert res2.status_code == 200
    sett2 = client.get("/api/settings").get_json()
    assert sett2["nextMemoNumber"] == 1043
    assert sett2["nextOrderNumber"] == 206
    assert len(client.get("/api/bills").get_json()) == 3
