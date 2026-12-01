"""Phase 12 server & delivery lifecycle tests for Order Memos."""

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


def test_order_lifecycle_status_delivery_and_counter_isolation(isolated_client):
    client, _ = isolated_client

    cust = client.post(
        "/api/customers",
        json={"id": "cust_ord", "name": "Sita Nursery", "phoneNumber": "9811122233"},
    ).get_json()["customer"]

    # 1. Create an ORDER memo with advance paid and expected delivery date
    ord_payload = {
        "id": "ord_101",
        "memoNumber": "101",
        "memoType": "ORDER",
        "orderStatus": "PENDING",
        "date": "01/12/2026",
        "dueDate": "10/12/2026",
        "customerName": "Sita Nursery",
        "customerMobile": "9811122233",
        "items": [{"description": "Teak Sapling", "quantity": 20, "rate": 60, "amount": 1200}],
        "subtotal": 1200,
        "previousDues": 500,  # Forced to 0 for ORDER
        "grandTotal": 1200,
        "paidAmount": 400,
        "balanceDue": 800,
        "paymentMethod": "Online",
        "paymentStatusNote": "",
        "isWholesale": True,
        "createdAt": 1000,
        "updatedAt": 1000,
    }
    res = client.post("/api/bills", json=ord_payload)
    assert res.status_code == 200
    saved_order = res.get_json()["bill"]
    assert saved_order["memoType"] == "ORDER"
    assert saved_order["orderStatus"] == "PENDING"
    assert saved_order["dueDate"] == "10/12/2026"
    assert saved_order["previousDues"] == 0.0
    assert saved_order["paymentStatusNote"] == ""

    # Counters: nextOrderNumber -> 102, nextMemoNumber stays 1001
    settings = client.get("/api/settings").get_json()
    assert settings["nextOrderNumber"] == 102
    assert settings["nextMemoNumber"] == 1001

    # Ledger unaffected by ORDER
    cust_now = client.get("/api/customers").get_json()[0]
    assert cust_now["id"] == cust["id"]
    assert cust_now["outstandingBalance"] == 0.0
    assert cust_now["totalPurchased"] == 0.0

    # Type filtering excludes order from ?type=cash
    assert client.get("/api/bills?type=cash").get_json() == []
    assert [b["id"] for b in client.get("/api/bills?type=order").get_json()] == ["ord_101"]

    # 2. Deliver order by creating linked Cash Memo
    cash_payload = {
        "id": "cash_1001",
        "memoNumber": "1001",
        "memoType": "CASH",
        "linkedOrderId": "ord_101",
        "date": "10/12/2026",
        "customerName": "Sita Nursery",
        "customerMobile": "9811122233",
        "items": [{"description": "Teak Sapling", "quantity": 20, "rate": 60, "amount": 1200}],
        "subtotal": 1200,
        "grandTotal": 1200,
        "paidAmount": 400,
        "balanceDue": 800,
        "paymentMethod": "Online",
        "paymentStatusNote": "Carry Forward",
        "isWholesale": True,
        "createdAt": 2000,
        "updatedAt": 2000,
    }
    res_cash = client.post("/api/bills", json=cash_payload)
    assert res_cash.status_code == 200
    assert client.get("/api/settings").get_json()["nextMemoNumber"] == 1002

    # Linked order becomes DELIVERED with linkedMemoId
    orders = client.get("/api/bills?type=order").get_json()
    assert orders[0]["orderStatus"] == "DELIVERED"
    assert orders[0]["linkedMemoId"] == "cash_1001"

    # Customer ledger reflects ONLY the Cash Memo (800 due)
    cust_after = client.get("/api/customers").get_json()[0]
    assert cust_after["totalPurchased"] == 1200.0
    assert cust_after["totalPaid"] == 400.0
    assert cust_after["outstandingBalance"] == 800.0

    # 3. Revert order manually to PENDING -> clears linkedMemoId
    st_res = client.post("/api/orders/ord_101/status", json={"orderStatus": "PENDING"})
    assert st_res.status_code == 200
    assert st_res.get_json()["bill"]["orderStatus"] == "PENDING"
    assert st_res.get_json()["bill"]["linkedMemoId"] == ""

    # Mark CANCELLED then delete linked Cash Memo via re-link flow
    assert client.post("/api/orders/ord_101/status", json={"orderStatus": "CANCELLED"}).status_code == 200
    assert client.get("/api/bills?type=order").get_json()[0]["orderStatus"] == "CANCELLED"

    # Re-deliver via editing/re-saving cash memo & then deleting cash memo reverts order to PENDING
    res_cash2 = client.post("/api/bills", json={**cash_payload, "id": "cash_1002", "memoNumber": "1002"})
    assert res_cash2.status_code == 200
    assert client.get("/api/bills?type=order").get_json()[0]["linkedMemoId"] == "cash_1002"
    assert client.delete("/api/bills/cash_1002").status_code == 200
    rev_order = client.get("/api/bills?type=order").get_json()[0]
    assert rev_order["orderStatus"] == "PENDING"
    assert rev_order["linkedMemoId"] == ""
