"""Phase 1 tests: Customer matching, bill reconciliation, no auto-creation, settle, API DTOs."""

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


def test_customer_matcher_rules():
    # Both sides have phone -> phones only (trimmed exact equality, ignoring name)
    assert domain.customer_matches("Ram", "9876543210", "Ramesh", " 9876543210 ") is True
    assert domain.customer_matches("Ram", "9876543210", "Ram", "9999999999") is False
    assert domain.customer_matches("Ram", "98765 43210", "Ramesh", "9876543210") is False
    # Missing phone on either side -> case-insensitive name match
    assert domain.customer_matches("Vishal Garden", "9876543210", "vishal garden", "") is True
    assert domain.customer_matches("", "", "", "") is False


def test_saving_bill_never_creates_customer(isolated_client):
    client, _ = isolated_client
    bill = {
        "memoNumber": "1001",
        "date": "28/11/2026",
        "customerName": "Random Walk In",
        "customerMobile": "9988776655",
        "customerAddress": "Village A",
        "items": [{"description": "Rose", "qty": 2, "rate": 100, "amount": 200}],
        "subtotal": 200,
        "grandTotal": 200,
        "paidAmount": 150,
        "balanceDue": 50,
        "previousDues": 0,
        "paymentMethod": "Cash",
        "isWholesale": True,
        "createdAt": 1700000001000,
        "updatedAt": 1700000001000,
    }
    res = client.post("/api/bills", json=bill)
    assert res.status_code == 200
    saved = res.get_json()["bill"]
    assert saved["isWholesale"] is True
    assert saved["createdAt"] == 1700000001000

    custs = client.get("/api/customers").get_json()
    assert custs == []


def test_add_customer_reconcile_edit_no_doubling_and_delete(isolated_client):
    client, _ = isolated_client

    # 1. Create a bill first while customer is not yet in Ledger
    b1 = {
        "id": "b_1",
        "memoNumber": "1001",
        "date": "01/11/2026",
        "customerName": "Ankit Nursery",
        "customerMobile": "9876543210",
        "items": [{"description": "Mango", "qty": 5, "rate": 100, "amount": 500}],
        "subtotal": 500,
        "grandTotal": 500,
        "paidAmount": 300,
        "balanceDue": 200,
        "previousDues": 0,
        "paymentStatusNote": "Next week",
        "createdAt": 1000,
        "updatedAt": 1000,
    }
    assert client.post("/api/bills", json=b1).status_code == 200

    # 2. Tap "+ Add" / Add Customer Profile with reconcile=True -> computes from b_1
    res = client.post("/api/customers", json={
        "name": "Ankit Nursery",
        "phoneNumber": "9876543210",
        "address": "Patna",
        "reconcile": True,
    })
    assert res.status_code == 200
    cust = res.get_json()["customer"]
    assert cust["totalPurchased"] == 500
    assert cust["totalPaid"] == 300
    assert cust["outstandingBalance"] == 200
    assert cust["lastPromiseNote"] == "Next week"

    # 3. Edit b_1 multiple times -> totals MUST NOT double!
    b1_edit = {
        **b1,
        "grandTotal": 600,
        "subtotal": 600,
        "paidAmount": 350,
        "balanceDue": 250,
        "updatedAt": 2000,
    }
    assert client.post("/api/bills", json=b1_edit).status_code == 200
    assert client.post("/api/bills", json=b1_edit).status_code == 200

    custs = client.get("/api/customers").get_json()
    assert len(custs) == 1
    assert custs[0]["totalPurchased"] == 600
    assert custs[0]["totalPaid"] == 350
    assert custs[0]["outstandingBalance"] == 250

    # 4. Second bill carrying previous dues -> running resets to second bill's balanceDue
    b2 = {
        "id": "b_2",
        "memoNumber": "1002",
        "date": "02/11/2026",
        "customerName": "Ankit Nursery",
        "customerMobile": "9876543210",
        "items": [{"description": "Lemon", "qty": 4, "rate": 100, "amount": 400}],
        "subtotal": 400,
        "previousDues": 250,
        "grandTotal": 400,
        "paidAmount": 150,
        "balanceDue": 500,  # 400 + 250 - 150
        "paymentStatusNote": "Carry Forward",
        "createdAt": 3000,
        "updatedAt": 3000,
    }
    assert client.post("/api/bills", json=b2).status_code == 200
    custs = client.get("/api/customers").get_json()
    assert custs[0]["totalPurchased"] == 1000
    assert custs[0]["totalPaid"] == 500
    assert custs[0]["outstandingBalance"] == 500

    # 5. Settle Due (recordCustomerPayment)
    pay_res = client.post(
        f"/api/customers/{cust['id']}/pay",
        json={"amount": 200, "promiseNote": "Paid in Cash"},
    )
    assert pay_res.status_code == 200
    paid_cust = pay_res.get_json()["customer"]
    assert paid_cust["outstandingBalance"] == 300
    assert paid_cust["totalPaid"] == 700
    assert paid_cust["lastPromiseNote"] == "Paid in Cash"

    # Full remaining settle clamps at 0 and sets Fully Paid
    pay_res2 = client.post(
        f"/api/customers/{cust['id']}/pay",
        json={"amount": 500, "promiseNote": "Paid in Cash"},
    )
    paid_cust2 = pay_res2.get_json()["customer"]
    assert paid_cust2["outstandingBalance"] == 0
    assert paid_cust2["lastPromiseNote"] == "Fully Paid"

    # 6. Deleting customer must NOT delete bills
    assert client.delete(f"/api/customers/{cust['id']}").status_code == 200
    assert client.get("/api/customers").get_json() == []
    assert len(client.get("/api/bills").get_json()) == 2


def test_edit_changing_customer_reconciles_old_and_new_and_delete_bill_zeroes(isolated_client):
    client, _ = isolated_client
    c_old = client.post("/api/customers", json={"name": "Old Party", "phoneNumber": "1111111111"}).get_json()["customer"]
    c_new = client.post("/api/customers", json={"name": "New Party", "phoneNumber": "2222222222"}).get_json()["customer"]

    bill = {
        "id": "b_move",
        "memoNumber": "1010",
        "date": "05/11/2026",
        "customerName": "Old Party",
        "customerMobile": "1111111111",
        "items": [{"description": "Palm", "qty": 1, "rate": 300, "amount": 300}],
        "subtotal": 300,
        "grandTotal": 300,
        "paidAmount": 100,
        "balanceDue": 200,
        "createdAt": 1000,
        "updatedAt": 1000,
    }
    assert client.post("/api/bills", json=bill).status_code == 200

    # Edit bill to reassign to New Party
    moved = {**bill, "customerName": "New Party", "customerMobile": "2222222222", "updatedAt": 2000}
    assert client.post("/api/bills", json=moved).status_code == 200

    custs = {c["id"]: c for c in client.get("/api/customers").get_json()}
    assert custs[c_old["id"]]["totalPurchased"] == 0
    assert custs[c_old["id"]]["outstandingBalance"] == 0
    assert custs[c_old["id"]]["lastPromiseNote"] == "Fully Paid"

    assert custs[c_new["id"]]["totalPurchased"] == 300
    assert custs[c_new["id"]]["outstandingBalance"] == 200

    # Delete bill -> New Party returns to 0
    assert client.delete("/api/bills/b_move").status_code == 200
    custs_after = {c["id"]: c for c in client.get("/api/customers").get_json()}
    assert custs_after[c_new["id"]]["totalPurchased"] == 0
    assert custs_after[c_new["id"]]["outstandingBalance"] == 0
    assert custs_after[c_new["id"]]["lastPromiseNote"] == "Fully Paid"


def test_recalculate_all_customers_and_settings_gstin_nan_cleanup(isolated_client):
    client, data_dir = isolated_client
    # Simulate legacy corrupt totals & "NaN" GSTIN
    with open(data_dir / "settings.json", "w", encoding="utf-8") as f:
        json.dump({"gstin": "NaN", "geminiApiKey": "should-never-persist"}, f)
    with open(data_dir / "customers.json", "w", encoding="utf-8") as f:
        json.dump([{
            "id": "c_leg",
            "name": "Legacy Buyer",
            "phoneNumber": "9999900000",
            "totalPurchased": 99999,
            "totalPaid": 88888,
            "outstandingBalance": 77777,
        }], f)
    with open(data_dir / "bills.json", "w", encoding="utf-8") as f:
        json.dump([{
            "id": "b_leg",
            "memoNumber": "1005",
            "customerName": "Legacy Buyer",
            "customerMobile": "9999900000",
            "grandTotal": 400,
            "paidAmount": 250,
            "balanceDue": 150,
            "previousDues": 0,
            "createdAt": 1000,
            "updatedAt": 1000,
        }], f)

    sett = client.get("/api/settings").get_json()
    assert sett["gstin"] == ""
    assert "geminiApiKey" not in sett

    recalc = client.post("/api/customers/recalculate")
    assert recalc.status_code == 200
    custs = recalc.get_json()["customers"]
    assert custs[0]["totalPurchased"] == 400
    assert custs[0]["totalPaid"] == 250
    assert custs[0]["outstandingBalance"] == 150
