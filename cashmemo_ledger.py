"""
Cashmemo Web — Customer ledger (server side).
Exact port of CustomerLedgerCalculator.kt + PaymentAllocator.kt + the repair rule of
CashmemoRepository.reconcileAllInconsistentCustomersLocked (Android app @ d7d21e4).
Mirrors js/ledger.js. calculate() takes RAW bills (laterPaid absent/0) plus payment records.
"""

from cashmemo_rollforward import (
    EPSILON, round2, is_order, effective_due, memo_sort_key,
    compute_for_customer, open_bills_for_customer,
    _num, _str,
)


def _is_fully_paid_text(s):
    return _str(s).strip().lower() == "fully paid"


def matches_identity(name_a, phone_a, name_b, phone_b):
    pa, pb = _str(phone_a).strip(), _str(phone_b).strip()
    if pa and pb:
        return pa == pb
    na, nb = _str(name_a).strip(), _str(name_b).strip()
    return na != "" and na.lower() == nb.lower()


def filter_bills_for_customer(customer, memos):
    c_phone, c_name = _str(customer.get("phoneNumber")).strip(), _str(customer.get("name")).strip()
    out = [m for m in (memos or []) if matches_identity(m.get("customerName"), m.get("customerMobile"), c_name, c_phone)]
    return sorted(out, key=lambda m: _num(m.get("createdAt")), reverse=True)


def filter_payments_for_customer(customer, payments):
    c_phone, c_name = _str(customer.get("phoneNumber")).strip(), _str(customer.get("name")).strip()
    cid = _str(customer.get("id"))
    out = [p for p in (payments or []) if (cid != "" and p.get("customerId") == cid)
           or matches_identity(p.get("customerName"), p.get("customerMobile"), c_name, c_phone)]
    return sorted(out, key=lambda p: _num(p.get("createdAt")), reverse=True)


def attach_later_paid(memos, payments):
    by_memo = {}
    for p in payments or []:
        for a in (p or {}).get("allocations") or []:
            by_memo[a.get("memoId")] = round2(by_memo.get(a.get("memoId"), 0.0) + _num(a.get("amount")))
    return [dict(m, laterPaid=by_memo.get(m.get("id"), 0.0)) for m in (memos or [])]


def calculate(memos, payments):
    cash = [m for m in (memos or []) if not is_order(m)]
    pays = list(payments or [])
    if not cash and not pays:
        return {"outstanding": 0.0, "totalPurchased": 0.0, "totalPaid": 0.0,
                "lastStatusNote": "Fully Paid", "lastTransactionAt": 0}
    targets = compute_for_customer(cash)

    events = [("memo", _num(m.get("createdAt")), 0, m) for m in cash]
    events += [("pay", _num(p.get("createdAt")), 1, p) for p in pays]
    # (timestamp, memo-before-payment, then memo comparator for two memos); sort is stable like Kotlin's.
    events.sort(key=lambda e: (e[1], e[2], memo_sort_key(e[3]) if e[0] == "memo" else ()))

    balance, total_purchased, last_note, last_tx = 0.0, 0.0, "Fully Paid", 0
    for kind, _ts, _order, obj in events:
        if kind == "memo":
            grand = _num(obj.get("grandTotal"))
            total_purchased += grand
            carried_out = obj["id"] in targets
            if _num(obj.get("previousDues")) > EPSILON:
                balance = round2(max(0.0, _num(obj.get("balanceDue"))))
            else:
                balance = round2(max(0.0, balance + grand - _num(obj.get("paidAmount"))))
            last_tx = max(last_tx, _num(obj.get("createdAt")), _num(obj.get("updatedAt")))
            if not carried_out:
                if balance > EPSILON:
                    note = _str(obj.get("paymentStatusNote")).strip()
                    last_note = note if note != "" and not _is_fully_paid_text(note) else "Carry Forward"
                else:
                    last_note = "Fully Paid"
        else:
            balance = round2(max(0.0, balance - _num(obj.get("amount"))))
            last_tx = max(last_tx, _num(obj.get("createdAt")))
            if balance <= EPSILON:
                last_note = "Fully Paid"
            else:
                note = _str(obj.get("note")).strip()
                last_note = note if note != "" and not _is_fully_paid_text(note) else "Carry Forward"

    clean_billed = round2(max(0.0, total_purchased))
    clean_balance = round2(max(0.0, balance))
    reconciled_paid = round2(max(0.0, clean_billed - clean_balance))
    if clean_balance <= EPSILON:
        final_note = "Fully Paid"
    elif last_note.strip() == "" or _is_fully_paid_text(last_note):
        final_note = "Carry Forward"
    else:
        final_note = last_note
    return {"outstanding": clean_balance, "totalPurchased": clean_billed, "totalPaid": reconciled_paid,
            "lastStatusNote": final_note, "lastTransactionAt": int(last_tx) if float(last_tx).is_integer() else last_tx}


def find_open_bills(customer_memos):
    return open_bills_for_customer(customer_memos)


def allocate(open_bills, amount):
    ordered = sorted(open_bills or [], key=lambda b: (_num(b.get("createdAt")), _str(b.get("memoNumber"))))
    remaining = round2(max(0.0, _num(amount)))
    allocations, share_by_memo = [], {}
    for bill in ordered:
        due = round2(max(0.0, effective_due(bill)))
        share = round2(min(remaining, due)) if remaining > EPSILON and due > EPSILON else 0.0
        share_by_memo[bill["id"]] = share
        if share > EPSILON:
            allocations.append({"memoId": bill["id"], "amount": share})
            remaining = round2(max(0.0, remaining - share))
    return {"allocations": allocations, "shareByMemoId": share_by_memo,
            "totalAllocated": round2(sum(a["amount"] for a in allocations)), "remainingUnallocated": remaining}


def customer_needs_repair(c):
    out, billed, paid = _num(c.get("outstandingBalance")), _num(c.get("totalPurchased")), _num(c.get("totalPaid"))
    expected_paid = round2(max(0.0, billed - out))
    paid_mismatch = abs(expected_paid - round2(paid)) > EPSILON
    note = _str(c.get("lastPromiseNote"))
    note_mismatch = (out > EPSILON and _is_fully_paid_text(note)) or (out <= EPSILON and not _is_fully_paid_text(note))
    return paid > billed + EPSILON or paid_mismatch or note_mismatch


def reconcile_inconsistent_customers(customers, memos, payments):
    """Returns (new_customers, changed_ids). No-op unless some customer is inconsistent."""
    customers = list(customers or [])
    if not customers or not any(customer_needs_repair(c) for c in customers):
        return customers, []
    memos, payments = list(memos or []), list(payments or [])
    if not memos and not payments:
        return customers, []
    changed, out = [], []
    for c in customers:
        cust_memos = [m for m in memos if matches_identity(m.get("customerName"), m.get("customerMobile"), c.get("name"), c.get("phoneNumber"))]
        cust_pays = [p for p in payments if p.get("customerId") == c.get("id")
                     or matches_identity(p.get("customerName"), p.get("customerMobile"), c.get("name"), c.get("phoneNumber"))]
        if not cust_memos and not cust_pays:
            out.append(c)
            continue
        s = calculate(cust_memos, cust_pays)
        is_changed = (abs(s["outstanding"] - round2(c.get("outstandingBalance"))) > EPSILON
                      or abs(s["totalPurchased"] - round2(c.get("totalPurchased"))) > EPSILON
                      or abs(s["totalPaid"] - round2(c.get("totalPaid"))) > EPSILON
                      or s["lastStatusNote"] != c.get("lastPromiseNote"))
        if not is_changed:
            out.append(c)
            continue
        changed.append(c.get("id"))
        out.append(dict(c, outstandingBalance=s["outstanding"], totalPurchased=s["totalPurchased"],
                        totalPaid=s["totalPaid"], lastPromiseNote=s["lastStatusNote"],
                        lastTransactionAt=s["lastTransactionAt"] if s["lastTransactionAt"] > 0 else c.get("lastTransactionAt", 0)))
    return out, changed
