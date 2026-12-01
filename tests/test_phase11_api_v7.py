"""Phase 11 API tests: Order Memos, Payments Ledger, Notes & To-Dos, Counters, and Backup v7."""

import json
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


def test_order_memo_round_trip_filters_and_legacy_cash(isolated_client):
    client, _ = isolated_client

    # Add customer first to verify ORDER memos NEVER affect customer ledger
    cust = client.post("/api/customers", json={"id": "c1", "name": "Ravi Farm", "phoneNumber": "9800011111"}).get_json()["customer"]

    order_payload = {
        "id": "ord_1",
        "memoNumber": "101",
        "memoType": "ORDER",
        "orderStatus": "PENDING",
        "date": "01/12/2026",
        "dueDate": "05/12/2026",
        "customerName": "Ravi Farm",
        "customerMobile": "9800011111",
        "items": [{"description": "Mango", "quantity": 10, "rate": 100, "amount": 1000}],
        "subtotal": 1000,
        "previousDues": 999,  # Server must force previousDues = 0 for orders
        "grandTotal": 1000,
        "paidAmount": 300,
        "balanceDue": 700,
        "paymentStatusNote": "",  # Orders keep blank note
        "createdAt": 1000,
        "updatedAt": 1000,
    }
    res_ord = client.post("/api/bills", json=order_payload)
    assert res_ord.status_code == 200
    saved_ord = res_ord.get_json()["bill"]
    assert saved_ord["memoType"] == "ORDER"
    assert saved_ord["orderStatus"] == "PENDING"
    assert saved_ord["dueDate"] == "05/12/2026"
    assert saved_ord["previousDues"] == 0.0
    assert saved_ord["paymentStatusNote"] == ""

    # Counter advanced nextOrderNumber to 102
    assert client.get("/api/settings").get_json()["nextOrderNumber"] == 102

    # Customer ledger untouched by ORDER
    cust_after = client.get("/api/customers").get_json()[0]
    assert cust_after["id"] == cust["id"]
    assert cust_after["outstandingBalance"] == 0.0
    assert cust_after["totalPurchased"] == 0.0

    # Legacy payload with NO memoType -> CASH
    legacy_payload = {
        "id": "cash_1",
        "memoNumber": "1001",
        "date": "01/12/2026",
        "customerName": "Ravi Farm",
        "customerMobile": "9800011111",
        "grandTotal": 500,
        "paidAmount": 200,
        "balanceDue": 300,
        "createdAt": 2000,
        "updatedAt": 2000,
    }
    res_cash = client.post("/api/bills", json=legacy_payload)
    assert res_cash.status_code == 200
    saved_cash = res_cash.get_json()["bill"]
    assert saved_cash["memoType"] == "CASH"
    assert saved_cash["orderStatus"] == ""
    assert saved_cash["dueDate"] == ""
    assert saved_cash["paymentStatusNote"] == "Carry Forward"

    # ?type=all|cash|order filters
    assert len(client.get("/api/bills").get_json()) == 2
    assert [b["id"] for b in client.get("/api/bills?type=cash").get_json()] == ["cash_1"]
    assert [b["id"] for b in client.get("/api/bills?type=order").get_json()] == ["ord_1"]


def test_legacy_pay_allocates_oldest_first_and_delete_payment_restores(isolated_client):
    client, _ = isolated_client
    cust = client.post("/api/customers", json={"id": "c_fix", "name": "Fixture A", "phoneNumber": "9999000011"}).get_json()["customer"]

    # Fixture A bills: a1 due 1000, a2 due 1500, a3 paid 800 (due 0)
    for b in (
        {"id": "a1", "memoNumber": "1001", "customerName": "Fixture A", "customerMobile": "9999000011", "grandTotal": 1000, "paidAmount": 0, "balanceDue": 1000, "createdAt": 1000, "updatedAt": 1000},
        {"id": "a2", "memoNumber": "1002", "customerName": "Fixture A", "customerMobile": "9999000011", "grandTotal": 2000, "paidAmount": 500, "balanceDue": 1500, "createdAt": 2000, "updatedAt": 2000},
        {"id": "a3", "memoNumber": "1003", "customerName": "Fixture A", "customerMobile": "9999000011", "grandTotal": 800, "paidAmount": 800, "balanceDue": 0, "createdAt": 3000, "updatedAt": 3000},
    ):
        assert client.post("/api/bills", json=b).status_code == 200

    # Legacy /pay creates real payment + allocations oldest-first (a1=1000, a2=500)
    pay_res = client.post(f"/api/customers/{cust['id']}/pay", json={"amount": 1500, "promiseNote": "Part payment"})
    assert pay_res.status_code == 200
    body = pay_res.get_json()
    assert body["customer"]["outstandingBalance"] == 1000.0
    assert body["customer"]["totalPurchased"] == 3800.0
    assert body["customer"]["totalPaid"] == 2800.0
    allocs = body["payment"]["allocations"]
    assert [(a["memoId"], a["amount"]) for a in allocs] == [("a1", 1000.0), ("a2", 500.0)]

    # Payments list returns created payment
    pays = client.get("/api/payments").get_json()
    assert len(pays) == 1
    assert pays[0]["id"] == body["payment"]["id"]

    # Delete payment restores balance to 2500
    assert client.delete(f"/api/payments/{body['payment']['id']}").status_code == 200
    recalc = client.post(f"/api/customers/{cust['id']}/recalculate").get_json()["customer"]
    assert recalc["outstandingBalance"] == 2500.0
    assert recalc["totalPaid"] == 1300.0


def test_deliver_order_link_and_delete_cash_memo_reverts_order_and_allocations(isolated_client):
    client, _ = isolated_client
    cust = client.post("/api/customers", json={"id": "c_del", "name": "Order Party", "phoneNumber": "9812345678"}).get_json()["customer"]

    # Save pending order
    assert client.post("/api/bills", json={
        "id": "ord_deliv",
        "memoNumber": "105",
        "memoType": "ORDER",
        "orderStatus": "PENDING",
        "dueDate": "10/12/2026",
        "customerName": "Order Party",
        "customerMobile": "9812345678",
        "grandTotal": 1200,
        "paidAmount": 400,
        "balanceDue": 800,
        "createdAt": 1000,
    }).status_code == 200

    # Deliver order by saving linked CASH memo
    assert client.post("/api/bills", json={
        "id": "cash_deliv",
        "memoNumber": "1010",
        "memoType": "CASH",
        "linkedOrderId": "ord_deliv",
        "customerName": "Order Party",
        "customerMobile": "9812345678",
        "grandTotal": 1200,
        "paidAmount": 400,
        "balanceDue": 800,
        "createdAt": 2000,
    }).status_code == 200

    ord_after_save = client.get("/api/bills/ord_deliv").get_json()
    assert ord_after_save["orderStatus"] == "DELIVERED"
    assert ord_after_save["linkedMemoId"] == "cash_deliv"

    # Record a payment allocated to cash_deliv
    pay_res = client.post(f"/api/customers/{cust['id']}/pay", json={"amount": 300, "promiseNote": "Cash"}).get_json()
    assert len(pay_res["payment"]["allocations"]) == 1

    # Delete cash_deliv -> order reverts to PENDING, linkedMemoId="", payment stays with 0 allocations, customer due = 0!
    assert client.delete("/api/bills/cash_deliv").status_code == 200
    ord_reverted = client.get("/api/bills/ord_deliv").get_json()
    assert ord_reverted["orderStatus"] == "PENDING"
    assert ord_reverted["linkedMemoId"] == ""

    pays_after = client.get("/api/payments").get_json()
    assert len(pays_after) == 1
    assert pays_after[0]["allocations"] == []


def test_notes_todos_and_settings_monotonic_counters(isolated_client):
    client, _ = isolated_client

    # Notes CRUD & normalization
    n_res = client.post("/api/notes", json={"title": "  Call Ram  ", "body": "Reminder\n  ", "isPinned": True})
    assert n_res.status_code == 200
    note = n_res.get_json()["note"]
    assert note["title"] == "Call Ram"
    assert note["body"] == "Reminder"
    assert note["isPinned"] is True
    assert len(client.get("/api/notes").get_json()) == 1
    assert client.delete(f"/api/notes/{note['id']}").status_code == 200
    assert client.get("/api/notes").get_json() == []

    # Todos CRUD & normalization (doneAt = 0 when not done)
    t_res = client.post("/api/todos", json={"title": "  Pack Roses  ", "priority": "high", "isDone": False, "doneAt": 9999})
    assert t_res.status_code == 200
    todo = t_res.get_json()["todo"]
    assert todo["priority"] == "HIGH"
    assert todo["isDone"] is False
    assert todo["doneAt"] == 0
    assert len(client.get("/api/todos").get_json()) == 1
    assert client.delete(f"/api/todos/{todo['id']}").status_code == 200

    # Settings monotonic counters unless setCountersExplicitly=True
    client.post("/api/settings", json={"nextMemoNumber": 1050, "nextOrderNumber": 120})
    client.post("/api/settings", json={"nextMemoNumber": 1010, "nextOrderNumber": 105})
    s = client.get("/api/settings").get_json()
    assert s["nextMemoNumber"] == 1050
    assert s["nextOrderNumber"] == 120
    client.post("/api/settings", json={"nextMemoNumber": 1005, "nextOrderNumber": 103, "setCountersExplicitly": True})
    s2 = client.get("/api/settings").get_json()
    assert s2["nextMemoNumber"] == 1005
    assert s2["nextOrderNumber"] == 103


def test_backup_v6_v7_malformed_rejection_and_snapshots(isolated_client):
    client, data_dir = isolated_client

    # Seed valid bill + customer first
    client.post("/api/customers", json={"id": "c_keep", "name": "Keep Me"})
    client.post("/api/bills", json={"id": "b_keep", "memoNumber": "1001", "customerName": "Keep Me", "grandTotal": 200, "paidAmount": 200, "balanceDue": 0})

    # Malformed payload or bad collection type rejected with HTTP 400 without losing existing data
    bad_json_res = client.post("/api/backup", data="{corrupt_payload", content_type="application/json")
    assert bad_json_res.status_code == 400
    bad_type_res = client.post("/api/backup", json={"bills": "not-a-list"})
    assert bad_type_res.status_code == 400
    assert len(client.get("/api/bills").get_json()) == 1

    # v6 backup without payments/notes/todos restores cleanly and reconciles customer
    v6_payload = {
        "version": 6,
        "settings": {"shopNameEnglish": "Restored v6 Shop", "nextMemoNumber": 1001},
        "bills": [
            {"id": "b_v6", "memoNumber": "1002", "customerName": "Keep Me", "grandTotal": 500, "paidAmount": 100, "balanceDue": 400, "createdAt": 100, "updatedAt": 100}
        ],
        "customers": [],
        "rates": [{"id": "r_v6", "name": "Neem", "retailPrice": 120, "wholesalePrice": 80, "updatedAt": 100}],
    }
    res_v6 = client.post("/api/backup", json=v6_payload)
    assert res_v6.status_code == 200
    cust = next(c for c in client.get("/api/customers").get_json() if c["id"] == "c_keep")
    assert cust["outstandingBalance"] == 400.0
    assert cust["totalPurchased"] == 700.0

    # Add payment, note, todo and test v7 export + ?mode=replace round-trip + snapshot contents
    client.post(f"/api/customers/{cust['id']}/pay", json={"amount": 150, "promiseNote": "UPI"})
    client.post("/api/notes", json={"id": "n_v7", "title": "Note 1", "body": "Body"})
    client.post("/api/todos", json={"id": "t_v7", "title": "Task 1", "priority": "LOW"})

    exported = client.get("/api/backup").get_json()
    assert exported["version"] == 7
    assert len(exported["payments"]) == 1
    assert len(exported["notes"]) == 1
    assert len(exported["todos"]) == 1
    assert all("laterPaid" not in b for b in exported["bills"])

    # Replace mode creates snapshot containing all files (including payments/notes/todos)
    rep = client.post("/api/backup?mode=replace", json=exported)
    assert rep.status_code == 200
    snaps = sorted((data_dir / "snapshots").iterdir())
    assert len(snaps) == 1
    for fn in ("bills.json", "customers.json", "rates.json", "payments.json", "notes.json", "todos.json", "settings.json"):
        assert (snaps[0] / fn).exists(), f"Snapshot missing {fn}"

    # Verify customer balance after v7 replace restore includes payment (400 - 150 = 250)
    cust_after = client.get("/api/customers").get_json()[0]
    assert cust_after["outstandingBalance"] == 250.0
    assert cust_after["totalPaid"] == 450.0
