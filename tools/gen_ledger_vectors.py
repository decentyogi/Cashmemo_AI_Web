#!/usr/bin/env python3
"""
Generates tests/fixtures/ledger_vectors.json — the SINGLE set of vectors that both
`node --test tests/js/ledger.test.mjs` and `pytest tests/test_rollforward_ledger.py` read.

Hand cases are ported from the Android app's RollForwardTest.kt and CustomerLedgerCalculatorTest.kt
(@ d7d21e4) with their expected numbers; extra hand cases are derived by hand from the Kotlin rules.
Random cases replay the app's "Billed - Paid == Outstanding" simulation with Python's seeded PRNG.
Run:  python3 tools/gen_ledger_vectors.py   (output is deterministic; commit the JSON)
"""
import json
import os
import random

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "tests", "fixtures", "ledger_vectors.json")


def r2(x):
    return round(x * 100.0) / 100.0


def memo(mid, number=None, name="Sample Buyer", mobile="9000000001", grand=0.0, prev=0.0, paid=0.0,
         later=0.0, created=0, updated=None, mtype="CASH", note="Carry Forward"):
    return {
        "id": mid, "memoNumber": number if number is not None else mid, "customerName": name,
        "customerMobile": mobile, "grandTotal": grand, "previousDues": prev, "paidAmount": paid,
        "balanceDue": r2(max(0.0, grand + prev - paid)), "laterPaid": later, "createdAt": created,
        "updatedAt": created if updated is None else updated, "memoType": mtype, "paymentStatusNote": note,
    }


def pay(pid, amount, created, note="", cid="c1", allocations=None):
    return {"id": pid, "customerId": cid, "customerName": "", "customerMobile": "", "amount": amount,
            "createdAt": created, "note": note, "allocations": allocations or []}


def tgt(cid, number):
    return {"carriedByMemoId": cid, "carriedByMemoNumber": number}


roll = []
# ---- ported from RollForwardTest.kt ---------------------------------------------------------------
roll.append({"name": "single bill -> no targets", "memos": [memo("101", grand=2059, paid=1350, created=100)],
             "targets": {}, "openIds": ["101"]})
b1 = memo("101", grand=2059, paid=1350, created=100)
b2 = memo("102", grand=500, created=200)
roll.append({"name": "later bill without previous dues does not roll forward", "memos": [b1, b2],
             "targets": {}, "openIds": ["101", "102"]})
roll.append({"name": "later bill with previous dues rolls forward earlier due bill", "memos": [
    memo("id_a", "1038", grand=2059, paid=1350, created=100),
    memo("id_b", "1039", grand=2180, prev=709, paid=2309, created=200),
    memo("id_paid", "1035", grand=500, paid=500, created=50)],
    "targets": {"id_a": tgt("id_b", "1039")}, "openIds": ["id_b"]})
roll.append({"name": "chain A->B->C maps each to earliest later carrier", "memos": [
    memo("A", "1001", grand=1000, created=100),
    memo("B", "1002", grand=500, prev=1000, created=200),
    memo("C", "1003", grand=200, prev=1500, paid=1200, created=300)],
    "targets": {"A": tgt("B", "1002"), "B": tgt("C", "1003")}, "openIds": ["C"]})
roll.append({"name": "equal timestamps use NUMERIC memo number (999 before 1000)", "memos": [
    memo("m1000", "1000", grand=400, prev=500, created=500),
    memo("m999", "999", grand=800, paid=300, created=500)],
    "targets": {"m999": tgt("m1000", "1000")}, "openIds": ["m1000"]})
a = memo("A", "1038", grand=2059, paid=1350, created=100)
bb = memo("B", "1039", grand=2180, prev=709, paid=2309, created=200)
roll.append({"name": "with later bill B", "memos": [a, bb], "targets": {"A": tgt("B", "1039")}, "openIds": ["B"]})
roll.append({"name": "deleting B restores A", "memos": [a], "targets": {}, "openIds": ["A"]})
b_edit = dict(bb, previousDues=0.0, balanceDue=0.0)
roll.append({"name": "removing previous dues from B restores A", "memos": [a, b_edit], "targets": {}, "openIds": ["A"]})
roll.append({"name": "orders are ignored (never carried, never carriers)", "memos": [
    memo("C1", "1010", grand=1000, paid=200, created=100),
    memo("O1", "O-55", grand=500, prev=800, created=200, mtype="ORDER"),
    memo("C2", "1011", grand=300, prev=800, paid=500, created=300)],
    "targets": {"C1": tgt("C2", "1011")}, "openIds": ["C2"], "orderIds": ["O1"]})
# ---- hand-derived extras --------------------------------------------------------------------------
roll.append({"name": "laterPaid that clears a bill stops it being carried", "memos": [
    memo("a", "1", grand=1000, paid=291, later=709, created=100),
    memo("b", "2", grand=500, prev=709, paid=0, created=200)],
    "targets": {}, "openIds": ["b"]})
roll.append({"name": "non-numeric memo numbers sort by string after numeric", "memos": [
    memo("x2", "A-2", grand=100, prev=100, created=100),
    memo("x1", "A-1", grand=100, created=100)],
    "targets": {"x1": tgt("x2", "A-2")}, "openIds": ["x2"]})
roll.append({"name": "numeric memo number sorts before non-numeric at the same timestamp", "memos": [
    memo("mx", "X", grand=100, paid=70, created=100),
    memo("m5", "5", grand=100, prev=50, paid=150, created=100)],
    "targets": {}, "openIds": ["mx"]})
roll.append({"name": "equal timestamp + equal number falls back to id", "memos": [
    memo("id2", "7", grand=100, prev=100, paid=50, created=100),
    memo("id1", "7", grand=100, paid=0, created=100)],
    "targets": {"id1": tgt("id2", "7")}, "openIds": ["id2"]})

# ---- computeAcrossMemos ---------------------------------------------------------------------------
custA = {"id": "cA", "name": "Buyer One", "phoneNumber": "9000000001"}
custB = {"id": "cB", "name": "Buyer Two", "phoneNumber": "9000000002"}
a1 = memo("a1", "1038", "Buyer One", "9000000001", grand=2059, paid=1350, created=100)
a2 = memo("a2", "1039", "Buyer One Alt", "9000000001", grand=2180, prev=709, paid=2309, created=200)
b1m = memo("b1", "1040", "buyer two", "", grand=900, paid=500, created=150)
b2m = memo("b2", "1041", "Buyer Two", "9000000002", grand=300, prev=400, paid=450, created=250)
across = []
across.append({"name": "profile matching: phone bucket + name-only bucket (app test)", "customers": [custA, custB],
               "memos": [a1, a2, b1m, b2m],
               "targets": {"a1": tgt("a2", "1039"), "b1": tgt("b2", "1041")},
               "historyPendingSum": 830.0, "perCustomerOutstanding": {"cA": 580.0, "cB": 250.0},
               "customerMemoIds": {"cA": ["a1", "a2"], "cB": ["b1", "b2"]}})
across.append({"name": "no customers: same phone groups together",
               "customers": [],
               "memos": [memo("x1", "1", "Raj", "900", grand=100, created=10),
                         memo("x2", "2", "Raj", "900", grand=100, prev=100, paid=150, created=20)],
               "targets": {"x1": tgt("x2", "2")}})
across.append({"name": "no customers: name-only memos join the phone seen for that name elsewhere",
               "customers": [],
               "memos": [memo("y1", "1", "Meena", "", grand=100, created=10),
                         memo("y2", "2", "meena", "777", grand=100, prev=100, paid=200, created=20),
                         memo("y3", "3", "MEENA", "", grand=40, created=30)],
               "targets": {"y1": tgt("y2", "2")}})
across.append({"name": "customer without phone matches memos that have a phone via name",
               "customers": [{"id": "cX", "name": "Asha", "phoneNumber": ""}],
               "memos": [memo("z1", "1", "asha", "555", grand=80, created=10),
                         memo("z2", "2", "ASHA", "555", grand=90, prev=80, paid=160, created=20)],
               "targets": {"z1": tgt("z2", "2")}})
across.append({"name": "customer with phone matches a name-only memo (byName) and a phone memo",
               "customers": [{"id": "cK", "name": "Kiran", "phoneNumber": "111"}],
               "memos": [memo("k1", "1", "kiran", "", grand=100, created=10),
                         memo("k2", "2", "Someone", "111", grand=50, prev=100, paid=100, created=20)],
               "targets": {"k1": tgt("k2", "2")}})
across.append({"name": "same name, different phone does NOT match a customer that has a phone -> unassigned by phone",
               "customers": [{"id": "cK", "name": "Kiran", "phoneNumber": "111"}],
               "memos": [memo("q1", "1", "Kiran", "222", grand=60, created=10),
                         memo("q2", "2", "Kiran", "222", grand=10, prev=60, paid=70, created=20)],
               "targets": {"q1": tgt("q2", "2")}})
across.append({"name": "memos with neither name nor phone are ignored",
               "customers": [],
               "memos": [memo("n1", "1", "", "", grand=100, created=10),
                         memo("n2", "2", "", "", grand=100, prev=100, created=20)],
               "targets": {}})
across.append({"name": "orders ignored across customers",
               "customers": [custA],
               "memos": [memo("c1", "1", "Buyer One", "9000000001", grand=100, created=10),
                         memo("o1", "O-1", "Buyer One", "9000000001", grand=100, prev=100, created=20, mtype="ORDER")],
               "targets": {}})

# ---- ledger hand cases ------------------------------------------------------------------------------
led = []


def ledger_case(name, memos, payments, outstanding, purchased, paid, note, last_tx):
    led.append({"name": name, "memos": memos, "payments": payments, "expected": {
        "outstanding": outstanding, "totalPurchased": purchased, "totalPaid": paid,
        "lastStatusNote": note, "lastTransactionAt": last_tx}})


ledger_case("scanned bill with previous dues and partial payment", [memo("1001", grand=2060, prev=900, paid=2360, created=100)], [], 600.0, 2060.0, 1460.0, "Carry Forward", 100)
ledger_case("note never says Fully Paid while outstanding remains", [
    memo("b1", "1001", grand=2059, paid=1350, created=100, note="Fully Paid"),
    memo("b2", "1002", grand=2180, prev=709, paid=2309, created=200, note="Fully Paid")], [], 580.0, 4239.0, 3659.0, "Carry Forward", 200)
ledger_case("plain bill paid in full", [memo("1002", grand=1500, paid=1500, created=100)], [], 0.0, 1500.0, 1500.0, "Fully Paid", 100)
ledger_case("second bill carries previous dues: no double counting", [
    memo("1", grand=1000, paid=400, created=100), memo("2", grand=500, prev=600, paid=200, created=200)], [], 900.0, 1500.0, 600.0, "Carry Forward", 200)
ledger_case("payment between two bills reduces running balance", [
    memo("1", grand=4300, created=100), memo("2", grand=175, created=200)], [pay("p1", 4000, 150)], 475.0, 4475.0, 4000.0, "Carry Forward", 200)
ledger_case("overpayment never goes below zero", [memo("1", grand=500, paid=600, created=100)], [pay("p1", 200, 200)], 0.0, 500.0, 500.0, "Fully Paid", 200)
ledger_case("editing a note recomputes identically", [
    memo("1", grand=4300, created=100), memo("2", grand=175, created=200, updated=500, note="updated note"), memo("3", grand=560, created=300)],
    [pay("p1", 4000, 400)], 1035.0, 5035.0, 4000.0, "Carry Forward", 500)
ledger_case("payment at same timestamp as bill is applied after it", [memo("d1", "4001", grand=400, created=5000)], [pay("pd", 100, 5000, "Paid in Cash")], 300.0, 400.0, 100.0, "Paid in Cash", 5000)
ledger_case("payment settles the bill", [memo("e1", "5001", grand=400, created=1000)], [pay("pe", 400, 2000)], 0.0, 400.0, 400.0, "Fully Paid", 2000)
ledger_case("empty input", [], [], 0.0, 0.0, 0.0, "Fully Paid", 0)
ledger_case("order memos never touch the ledger", [
    memo("o", "O-1", grand=1000, created=50, mtype="ORDER"), memo("c", "1", grand=300, created=100)], [], 300.0, 300.0, 0.0, "Carry Forward", 100)
ledger_case("custom payment note is kept while due remains", [memo("m", "1", grand=1000, created=100)], [pay("p", 300, 200, "300 on Friday")], 700.0, 1000.0, 300.0, "300 on Friday", 200)
ledger_case("a 'fully paid' payment note is ignored while due remains (case-insensitive)", [memo("m", "1", grand=1000, created=100)], [pay("p", 300, 200, "FULLY PAID")], 700.0, 1000.0, 300.0, "Carry Forward", 200)
ledger_case("bill status note is trimmed", [memo("m", "1", grand=1000, created=100, note="  Paid half  ")], [], 1000.0, 1000.0, 0.0, "Paid half", 100)
ledger_case("only payments, no bills", [], [pay("p", 100, 700)], 0.0, 0.0, 0.0, "Fully Paid", 700)
ledger_case("two equal-timestamp bills sorted by numeric memo number", [
    memo("b", "1000", grand=100, prev=50, paid=0, created=100, note="From 1000"),
    memo("a", "999", grand=100, paid=0, created=100, note="From 999")], [], 150.0, 200.0, 50.0, "From 1000", 100)
ledger_case("v2 fixture: oldest-first partial (with payment)", [
    memo("a1", "1001", grand=1000, created=1000), memo("a2", "1002", grand=2000, paid=500, created=2000),
    memo("a3", "1003", grand=800, paid=800, created=3000)], [pay("p1", 1500, 4000)], 1000.0, 3800.0, 2800.0, "Carry Forward", 4000)

# ---- allocator ---------------------------------------------------------------------------------------
alloc = [
    {"name": "oldest first, partial across two bills", "memos": [
        memo("a1", "1001", grand=1000, created=1000), memo("a2", "1002", grand=2000, paid=500, created=2000),
        memo("a3", "1003", grand=800, paid=800, created=3000)], "amount": 1500,
     "openIds": ["a1", "a2"], "allocations": [{"memoId": "a1", "amount": 1000.0}, {"memoId": "a2", "amount": 500.0}],
     "remainingUnallocated": 0.0, "totalAllocated": 1500.0},
    {"name": "rolled forward bill is not open", "memos": [
        memo("b1", "2001", grand=1000, created=1000), memo("b2", "2002", grand=600, prev=1000, created=2000)],
     "amount": 2000, "openIds": ["b2"], "allocations": [{"memoId": "b2", "amount": 1600.0}],
     "remainingUnallocated": 400.0, "totalAllocated": 1600.0},
    {"name": "laterPaid reduces due and caps the share", "memos": [
        memo("c1", "3001", grand=700, later=300, created=1000)], "amount": 999,
     "openIds": ["c1"], "allocations": [{"memoId": "c1", "amount": 400.0}], "remainingUnallocated": 599.0,
     "totalAllocated": 400.0, "effectiveDue": {"c1": 400.0}},
    {"name": "zero or negative amount allocates nothing", "memos": [memo("d1", "1", grand=100, created=1)], "amount": -5,
     "openIds": ["d1"], "allocations": [], "remainingUnallocated": 0.0, "totalAllocated": 0.0},
]

# ---- reconcile (repair) -----------------------------------------------------------------------------
cm1 = memo("b1", "1001", "Sample Buyer", "9000000001", grand=2059, paid=1350, created=100, note="Fully Paid")
cm2 = memo("b2", "1002", "Sample Buyer", "9000000001", grand=2180, prev=709, paid=2309, created=200, note="Fully Paid")
recon = [
    {"name": "repairs a broken summary; leaves consistent / unmatched customers alone",
     "customers": [
         {"id": "c1", "name": "Sample Buyer", "phoneNumber": "9000000001", "outstandingBalance": 580.0, "totalPurchased": 4239.0,
          "totalPaid": 0.0, "lastPromiseNote": "Fully Paid", "lastTransactionAt": 0},
         {"id": "c2", "name": "Fine Customer", "phoneNumber": "9000000002", "outstandingBalance": 0.0, "totalPurchased": 100.0,
          "totalPaid": 100.0, "lastPromiseNote": "Fully Paid", "lastTransactionAt": 55},
         {"id": "c3", "name": "No Bills", "phoneNumber": "9000000003", "outstandingBalance": 50.0, "totalPurchased": 10.0,
          "totalPaid": 99.0, "lastPromiseNote": "Fully Paid", "lastTransactionAt": 7}],
     "memos": [cm1, cm2], "payments": [],
     "expected": {"changedIds": ["c1"], "c1": {"outstandingBalance": 580.0, "totalPurchased": 4239.0, "totalPaid": 3659.0,
                                                "lastPromiseNote": "Carry Forward", "lastTransactionAt": 200},
                  "unchanged": ["c2", "c3"]}},
    {"name": "everything consistent -> nothing touched",
     "customers": [{"id": "c1", "name": "Sample Buyer", "phoneNumber": "9000000001", "outstandingBalance": 580.0,
                    "totalPurchased": 4239.0, "totalPaid": 3659.0, "lastPromiseNote": "Carry Forward", "lastTransactionAt": 1}],
     "memos": [cm1, cm2], "payments": [], "expected": {"changedIds": [], "unchanged": ["c1"]}},
]

# ---- randomized invariant replay (port of billedMinusPaidEqualsOutstanding...) -----------------------
rng = random.Random(42)
rand_cases = []
for trial in range(1, 41):
    memos, payments = [], []
    running = 0.0
    t = 1_000_000
    for step in range(1, 9):
        t += 10_000
        carry_prev = running > 0.009 and rng.random() < 0.5
        prev = running if carry_prev else 0.0
        grand = r2(100.0 + rng.randrange(3000))
        payable = r2(grand + prev)
        k = rng.randrange(3)
        paid_now = 0.0 if k == 0 else (r2(payable * (0.2 + rng.random() * 0.6)) if k == 1 else payable)
        due_now = r2(max(0.0, payable - paid_now))
        memos.append({"id": "m_%d_%d" % (trial, step), "memoNumber": str(1000 + trial * 10 + step), "customerName": "Rand",
                      "customerMobile": "9", "grandTotal": grand, "previousDues": prev, "paidAmount": paid_now,
                      "balanceDue": due_now, "laterPaid": 0.0, "createdAt": t, "updatedAt": t, "memoType": "CASH",
                      "paymentStatusNote": "Carry Forward"})
        running = due_now if carry_prev else r2(max(0.0, running + grand - paid_now))
        if running > 10.0 and rng.random() < 0.5:
            t += 2_000
            amt = running if rng.random() < 0.5 else r2(running * 0.4)
            payments.append(pay("p_%d_%d" % (trial, step), amt, t))
            running = r2(max(0.0, running - amt))
    rand_cases.append({"name": "random trial %d" % trial, "memos": memos, "payments": payments, "expectedOutstanding": running})

doc = {"generatedBy": "tools/gen_ledger_vectors.py", "rollForward": roll, "across": across, "ledger": led,
       "allocate": alloc, "reconcile": recon, "random": rand_cases}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w") as f:
    json.dump(doc, f, indent=1, sort_keys=True)
    f.write("\n")
print("wrote", os.path.relpath(OUT), "-", len(roll), "rollForward,", len(across), "across,", len(led), "ledger,",
      len(alloc), "allocate,", len(recon), "reconcile,", len(rand_cases), "random")
