"""pytest tests/test_rollforward_ledger.py — reads the SAME vectors as tests/js/ledger.test.mjs."""
import copy
import json
import os
import sys

import pytest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

import cashmemo_ledger as L  # noqa: E402
import cashmemo_rollforward as RF  # noqa: E402

with open(os.path.join(ROOT, "tests", "fixtures", "ledger_vectors.json")) as fh:
    V = json.load(fh)


def test_round2_is_kotlin_exact():
    for value, want in [(1.005, 1.01), (2.675, 2.68), (-1.005, -1.01), (0.004, 0.0), (-0.004, 0.0), (1.115, 1.12),
                        (0.285, 0.29), (123.456, 123.46), (0.1 + 0.2, 0.3), (709, 709.0), (2059 - 1350, 709.0),
                        (float("nan"), 0.0), (float("inf"), 0.0)]:
        assert RF.round2(value) == want, value
    assert str(RF.round2(-0.004)) == "0.0"


@pytest.mark.parametrize("c", V["rollForward"], ids=lambda c: c["name"])
def test_roll_forward(c):
    targets = RF.compute_for_customer(c["memos"])
    assert targets == c["targets"]
    assert [m["id"] for m in RF.open_bills_for_customer(c["memos"])] == c["openIds"]
    assert [m["id"] for m in L.find_open_bills(c["memos"])] == c["openIds"]
    for oid in c.get("orderIds", []):
        order = next(m for m in c["memos"] if m["id"] == oid)
        assert RF.is_bill_pending_due(order, targets) is False


@pytest.mark.parametrize("c", V["across"], ids=lambda c: c["name"])
def test_across(c):
    targets = RF.compute_across_memos(c["memos"], c["customers"])
    assert targets == c["targets"]
    if "historyPendingSum" in c:
        total = RF.round2(sum(RF.effective_due_of(m, targets) for m in c["memos"]))
        assert total == c["historyPendingSum"]
        per = 0.0
        for cust in c["customers"]:
            mine = [m for m in c["memos"] if m["id"] in c["customerMemoIds"][cust["id"]]]
            out = L.calculate(mine, [])["outstanding"]
            assert out == c["perCustomerOutstanding"][cust["id"]]
            per += out
        assert RF.round2(per) == total


@pytest.mark.parametrize("c", V["ledger"], ids=lambda c: c["name"])
def test_ledger(c):
    assert L.calculate(c["memos"], c["payments"]) == c["expected"]


@pytest.mark.parametrize("c", V["allocate"], ids=lambda c: c["name"])
def test_allocate(c):
    open_bills = L.find_open_bills(c["memos"])
    assert [m["id"] for m in open_bills] == c["openIds"]
    r = L.allocate(open_bills, c["amount"])
    assert r["allocations"] == c["allocations"]
    assert r["remainingUnallocated"] == c["remainingUnallocated"]
    assert r["totalAllocated"] == c["totalAllocated"]
    for mid, due in c.get("effectiveDue", {}).items():
        assert RF.effective_due(next(m for m in c["memos"] if m["id"] == mid)) == due


def test_billed_minus_paid_equals_outstanding_on_generated_sequences():
    for c in V["random"]:
        s = L.calculate(c["memos"], c["payments"])
        assert abs(s["outstanding"] - c["expectedOutstanding"]) <= 0.02, c["name"]
        assert abs(s["outstanding"] - RF.round2(s["totalPurchased"] - s["totalPaid"])) <= 0.02, c["name"]
        assert s["totalPaid"] <= s["totalPurchased"] + 0.009, c["name"]


@pytest.mark.parametrize("c", V["reconcile"], ids=lambda c: c["name"])
def test_reconcile(c):
    before = copy.deepcopy(c["customers"])
    customers, changed = L.reconcile_inconsistent_customers(c["customers"], c["memos"], c["payments"])
    assert changed == c["expected"]["changedIds"]
    by_id = {x["id"]: x for x in customers}
    old = {x["id"]: x for x in before}
    for cid in c["expected"]["unchanged"]:
        assert by_id[cid] == old[cid]
    for cid in c["expected"]["changedIds"]:
        for key, want in c["expected"][cid].items():
            assert by_id[cid][key] == want, (cid, key)
    assert c["customers"] == before, "input must not be mutated"


def test_attach_later_paid():
    out = L.attach_later_paid([{"id": "a"}, {"id": "b"}],
                              [{"allocations": [{"memoId": "a", "amount": 100.1}, {"memoId": "b", "amount": 5}]},
                               {"allocations": [{"memoId": "a", "amount": 0.2}]}])
    assert [m["laterPaid"] for m in out] == [100.3, 5.0]
