"""Phase 30 tests: shared reconcile, start-up self-repair, idempotent receive-payment, Undo delete."""

import json
import os
import sys

import pytest

WEB_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if WEB_ROOT not in sys.path:
    sys.path.insert(0, WEB_ROOT)

import app as flask_app  # noqa: E402
import cashmemo_ledger as ledger  # noqa: E402


@pytest.fixture()
def isolated_client(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.create_app(str(data_dir))
    with flask_app.app.test_client() as client:
        yield client, data_dir


def _seed_three_bills(client):
    cust = client.post(
        "/api/customers",
        json={"id": "c_kisan", "name": "Kisan Nursery", "phoneNumber": "9800001039"},
    ).get_json()["customer"]
    bills = [
        {
            "id": "b1037",
            "memoNumber": "1037",
            "memoType": "CASH",
            "customerName": "Kisan Nursery",
            "customerMobile": "9800001039",
            "grandTotal": 0,
            "previousDues": 0,
            "paidAmount": 0,
            "balanceDue": 0,
            "paymentStatusNote": "Fully Paid",
            "createdAt": 1000,
            "updatedAt": 1000,
        },
        {
            "id": "b1038",
            "memoNumber": "1038",
            "memoType": "CASH",
            "customerName": "Kisan Nursery",
            "customerMobile": "9800001039",
            "grandTotal": 2059,
            "previousDues": 0,
            "paidAmount": 1350,
            "balanceDue": 709,
            "paymentStatusNote": "Carry Forward",
            "createdAt": 2000,
            "updatedAt": 2000,
        },
        {
            "id": "b1039",
            "memoNumber": "1039",
            "memoType": "CASH",
            "customerName": "Kisan Nursery",
            "customerMobile": "9800001039",
            "grandTotal": 2180,
            "previousDues": 709,
            "paidAmount": 2309,
            "balanceDue": 580,
            "paymentStatusNote": "Carry Forward",
            "createdAt": 3000,
            "updatedAt": 3000,
        },
    ]
    for b in bills:
        assert client.post("/api/bills", json=b).status_code == 200
    return cust


def test_per_bill_receive_payment_idempotency_and_undo(isolated_client):
    client, _ = isolated_client
    cust = _seed_three_bills(client)

    # Initial customer summary from #1037, #1038, #1039
    cust_now = client.get("/api/customers").get_json()[0]
    assert cust_now["outstandingBalance"] == 580.0
    assert cust_now["totalPurchased"] == 4239.0
    assert cust_now["totalPaid"] == 3659.0
    assert cust_now["lastPromiseNote"] == "Carry Forward"

    # #1038 is carried -> only #1039 is open
    open_bills = ledger.find_open_bills(client.get("/api/bills").get_json())
    assert [b["id"] for b in open_bills] == ["b1039"]

    # Validation checks
    assert client.post("/api/customers/missing_id/receive-payment", json={"amount": 100}).status_code == 404
    assert client.post(f"/api/customers/{cust['id']}/receive-payment", json={"amount": 0}).status_code == 400
    assert client.post(f"/api/customers/{cust['id']}/receive-payment", json={"amount": -10}).status_code == 400

    # Partial payment of 200 on #1039 with explicit paymentId
    r1 = client.post(
        f"/api/customers/{cust['id']}/receive-payment",
        json={
            "amount": 200,
            "method": "Cash",
            "date": "12/12/2026",
            "note": "",
            "selectedMemoIds": ["b1039"],
            "paymentId": "pay_fixed_200",
        },
    )
    assert r1.status_code == 200
    j1 = r1.get_json()
    assert j1.get("alreadyApplied") is not True
    assert j1["payment"]["id"] == "pay_fixed_200"
    assert [(a["memoId"], a["amount"]) for a in j1["payment"]["allocations"]] == [("b1039", 200.0)]
    assert j1["customer"]["outstandingBalance"] == 380.0
    assert j1["customer"]["totalPaid"] == 3859.0

    # Idempotent retry with same paymentId -> no duplicate payment or balance change
    r_dup = client.post(
        f"/api/customers/{cust['id']}/receive-payment",
        json={
            "amount": 200,
            "method": "Cash",
            "date": "12/12/2026",
            "note": "",
            "selectedMemoIds": ["b1039"],
            "paymentId": "pay_fixed_200",
        },
    )
    assert r_dup.status_code == 200
    j_dup = r_dup.get_json()
    assert j_dup["alreadyApplied"] is True
    assert j_dup["payment"]["id"] == "pay_fixed_200"
    assert len(client.get("/api/payments").get_json()) == 1
    assert client.get("/api/customers").get_json()[0]["outstandingBalance"] == 380.0

    # Pay remaining 380 -> settles cleanly
    r2 = client.post(
        f"/api/customers/{cust['id']}/receive-payment",
        json={"amount": 380, "selectedMemoIds": ["b1039"], "paymentId": "pay_fixed_380"},
    )
    assert r2.status_code == 200
    assert r2.get_json()["customer"]["outstandingBalance"] == 0.0
    assert r2.get_json()["customer"]["lastPromiseNote"] == "Fully Paid"

    # Undo both payments -> restores exact 580 summary; unknown delete is deleted: False
    del_unknown = client.delete("/api/payments/does_not_exist")
    assert del_unknown.status_code == 200
    assert del_unknown.get_json()["deleted"] is False

    del2 = client.delete("/api/payments/pay_fixed_380")
    assert del2.status_code == 200
    assert del2.get_json()["deleted"] is True
    assert del2.get_json()["customer"]["outstandingBalance"] == 380.0

    del1 = client.delete("/api/payments/pay_fixed_200")
    assert del1.status_code == 200
    assert del1.get_json()["deleted"] is True
    assert del1.get_json()["customer"]["outstandingBalance"] == 580.0
    assert del1.get_json()["customer"]["lastPromiseNote"] == "Carry Forward"

    # Payment targeting a carried-forward bill (#1038) stores 0 allocations cleanly
    r_carried = client.post(
        f"/api/customers/{cust['id']}/receive-payment",
        json={"amount": 50, "selectedMemoIds": ["b1038"], "paymentId": "pay_carried_none"},
    )
    assert r_carried.status_code == 200
    assert r_carried.get_json()["payment"]["allocations"] == []
    assert r_carried.get_json()["customer"]["outstandingBalance"] == 530.0


def test_startup_self_repair_and_consistent_mtime_noop(tmp_path):
    data_dir = tmp_path / "repair_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    cust_file = data_dir / "customers.json"
    bills_file = data_dir / "bills.json"

    cust_file.write_text(
        json.dumps([
            {
                "id": "c_broken",
                "name": "Kisan Nursery",
                "phoneNumber": "9800001039",
                "outstandingBalance": 580.0,
                "totalPurchased": 4239.0,
                "totalPaid": 0.0,
                "lastPromiseNote": "Fully Paid",
                "lastTransactionAt": 0,
            }
        ]),
        encoding="utf-8",
    )
    bills_file.write_text(
        json.dumps([
            {
                "id": "b1038",
                "memoNumber": "1038",
                "memoType": "CASH",
                "customerName": "Kisan Nursery",
                "customerMobile": "9800001039",
                "grandTotal": 2059.0,
                "previousDues": 0.0,
                "paidAmount": 1350.0,
                "balanceDue": 709.0,
                "paymentStatusNote": "Carry Forward",
                "createdAt": 2000,
                "updatedAt": 2000,
            },
            {
                "id": "b1039",
                "memoNumber": "1039",
                "memoType": "CASH",
                "customerName": "Kisan Nursery",
                "customerMobile": "9800001039",
                "grandTotal": 2180.0,
                "previousDues": 709.0,
                "paidAmount": 2309.0,
                "balanceDue": 580.0,
                "paymentStatusNote": "Carry Forward",
                "createdAt": 3000,
                "updatedAt": 3000,
            },
        ]),
        encoding="utf-8",
    )

    flask_app.create_app(str(data_dir))
    repaired = json.loads(cust_file.read_text(encoding="utf-8"))
    assert repaired[0]["totalPaid"] == 3659.0
    assert repaired[0]["lastPromiseNote"] == "Carry Forward"
    assert repaired[0]["outstandingBalance"] == 580.0

    # Consistent second startup must be a strict no-op (mtime unchanged)
    mtime_before = os.stat(cust_file).st_mtime_ns
    flask_app.create_app(str(data_dir))
    mtime_after = os.stat(cust_file).st_mtime_ns
    assert mtime_after == mtime_before


def test_restore_broken_v7_repairs_and_malformed_keeps_data(isolated_client):
    client, _ = isolated_client
    bad_res = client.post("/api/backup", data="{invalid", content_type="application/json")
    assert bad_res.status_code == 400

    v7_broken = {
        "version": 7,
        "customers": [
            {
                "id": "c_rest",
                "name": "Restore Guy",
                "phoneNumber": "9111122222",
                "outstandingBalance": 9999.0,
                "totalPurchased": 1.0,
                "totalPaid": 0.0,
                "lastPromiseNote": "Fully Paid",
            }
        ],
        "bills": [
            {
                "id": "b_r1",
                "memoNumber": "1001",
                "memoType": "CASH",
                "customerName": "Restore Guy",
                "customerMobile": "9111122222",
                "grandTotal": 1000.0,
                "previousDues": 0.0,
                "paidAmount": 400.0,
                "balanceDue": 600.0,
                "paymentStatusNote": "Carry Forward",
                "createdAt": 1000,
                "updatedAt": 1000,
            }
        ],
        "payments": [],
        "rates": [],
        "notes": [],
        "todos": [],
    }
    res = client.post("/api/backup?mode=replace", json=v7_broken)
    assert res.status_code == 200
    c = client.get("/api/customers").get_json()[0]
    assert c["outstandingBalance"] == 600.0
    assert c["totalPurchased"] == 1000.0
    assert c["totalPaid"] == 400.0
    assert c["lastPromiseNote"] == "Carry Forward"

    # Malformed backup after restore does not disturb restored customer/bill
    assert client.post("/api/backup", json={"bills": 123}).status_code == 400
    assert len(client.get("/api/bills").get_json()) == 1
    assert client.get("/api/customers").get_json()[0]["outstandingBalance"] == 600.0
