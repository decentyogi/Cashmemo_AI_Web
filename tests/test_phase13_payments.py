"""Phase 13 server tests: Receive Payment selective allocation, delete payment, recalculate, Orders exclusion."""

import os
import sys

import pytest

WEB_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if WEB_ROOT not in sys.path:
    sys.path.insert(0, WEB_ROOT)

import app as flask_app  # noqa: E402


@pytest.fixture()
def isolated_client(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.app.config["DATA_DIR"] = str(data_dir)
    flask_app.ensure_data_files()
    with flask_app.app.test_client() as client:
        yield client, data_dir


def test_selective_bill_payment_allocation_and_deletion(isolated_client):
    client, _ = isolated_client

    cust = client.post(
        "/api/customers",
        json={"id": "c_pay", "name": "Mohan Gardens", "phoneNumber": "9700012345"},
    ).get_json()["customer"]

    # Create two Cash Memos and one Pending Order for the same customer
    for b in (
        {"id": "m1", "memoNumber": "1001", "memoType": "CASH", "customerName": "Mohan Gardens", "customerMobile": "9700012345", "grandTotal": 400, "paidAmount": 0, "balanceDue": 400, "createdAt": 1000, "updatedAt": 1000},
        {"id": "m2", "memoNumber": "1002", "memoType": "CASH", "customerName": "Mohan Gardens", "customerMobile": "9700012345", "grandTotal": 600, "paidAmount": 0, "balanceDue": 600, "createdAt": 2000, "updatedAt": 2000},
        {"id": "o1", "memoNumber": "101", "memoType": "ORDER", "orderStatus": "PENDING", "customerName": "Mohan Gardens", "customerMobile": "9700012345", "grandTotal": 900, "paidAmount": 100, "balanceDue": 800, "createdAt": 3000, "updatedAt": 3000},
    ):
        assert client.post("/api/bills", json=b).status_code == 200

    # Customer due should be 1000 (Orders excluded)
    cust_before = client.get("/api/customers").get_json()[0]
    assert cust_before["outstandingBalance"] == 1000.0

    # Record payment of 500 selectively applied ONLY to m2 ("Online", custom date, blank note)
    res_pay = client.post(
        f"/api/customers/{cust['id']}/pay",
        json={
            "amount": 500,
            "method": "Online",
            "date": "15/12/2026",
            "promiseNote": "",
            "selectedMemoIds": ["m2"],
        },
    )
    assert res_pay.status_code == 200
    body = res_pay.get_json()
    payment = body["payment"]
    assert payment["method"] == "Online"
    assert payment["date"] == "15/12/2026"
    assert payment["note"] == ""
    assert [(a["memoId"], a["amount"]) for a in payment["allocations"]] == [("m2", 500.0)]

    assert body["customer"]["outstandingBalance"] == 500.0
    assert body["customer"]["totalPurchased"] == 1000.0
    assert body["customer"]["totalPaid"] == 500.0

    # Delete payment -> restores customer balance to 1000 cleanly
    assert client.delete(f"/api/payments/{payment['id']}").status_code == 200
    recalc = client.post(f"/api/customers/{cust['id']}/recalculate").get_json()["customer"]
    assert recalc["outstandingBalance"] == 1000.0
    assert recalc["totalPaid"] == 0.0
