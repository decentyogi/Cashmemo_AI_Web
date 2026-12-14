"""
Cashmemo Web — RollForward (server side).
Exact port of domain/util/RollForward.kt (Android app @ d7d21e4); mirrors js/rollForward.js line for line.

Bills are dicts. Keys read: id, memoNumber, createdAt (ms), memoType ('CASH'|'ORDER'), previousDues,
balanceDue, laterPaid (derived from payment allocations; 0 when absent), customerName, customerMobile.
Targets: {bill_id: {"carriedByMemoId": str, "carriedByMemoNumber": str}}
"""

import math
import re
from decimal import Decimal, ROUND_HALF_UP

EPSILON = 0.009
LONG_MAX = 9223372036854775807
LONG_MIN = -9223372036854775808
_INT_RE = re.compile(r"^[+-]?[0-9]+$")


def round2(value):
    """Kotlin-exact round2: BigDecimal.valueOf(x).setScale(2, HALF_UP) (shortest repr, half away from zero)."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(v) or v == 0.0:
        return 0.0
    out = float(Decimal(repr(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return 0.0 if out == 0.0 else out


def _num(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0.0
    return n if math.isfinite(n) else 0.0


def _str(v):
    return "" if v is None else str(v)


def is_order(m):
    return _str(m.get("memoType")).strip().upper() == "ORDER"


def effective_due(m):
    return round2(max(0.0, _num(m.get("balanceDue")) - _num(m.get("laterPaid"))))


def has_effective_pending_due(m):
    return effective_due(m) > EPSILON


def numeric_memo_number(s):
    t = _str(s).strip()
    if not _INT_RE.match(t):
        return None
    b = int(t)
    return None if b > LONG_MAX or b < LONG_MIN else b


def memo_sort_key(m):
    """createdAt, numeric memoNumber (non-numeric last), memoNumber string, id."""
    n = numeric_memo_number(m.get("memoNumber"))
    return (_num(m.get("createdAt")), LONG_MAX if n is None else n, _str(m.get("memoNumber")), _str(m.get("id")))


def compute_for_customer(customer_memos):
    """Maps each rolled-forward bill id to the EARLIEST strictly later cash bill that carries dues forward."""
    ordered = sorted((m for m in (customer_memos or []) if not is_order(m)), key=memo_sort_key)
    result = {}
    if len(ordered) < 2:
        return result
    earliest_later_carry = None
    for current in reversed(ordered):
        if earliest_later_carry is not None and has_effective_pending_due(current):
            result[current["id"]] = {
                "carriedByMemoId": earliest_later_carry["id"],
                "carriedByMemoNumber": earliest_later_carry.get("memoNumber", ""),
            }
        if _num(current.get("previousDues")) > EPSILON:
            earliest_later_carry = current
    return result


def open_bills_for_customer(customer_memos):
    ordered = sorted((m for m in (customer_memos or []) if not is_order(m)), key=memo_sort_key)
    if not ordered:
        return []
    targets = compute_for_customer(ordered)
    return [m for m in ordered if has_effective_pending_due(m) and m["id"] not in targets]


def is_bill_pending_due(memo, targets):
    return (not is_order(memo)) and has_effective_pending_due(memo) and memo["id"] not in (targets or {})


def effective_due_of(memo, targets):
    return 0.0 if memo["id"] in (targets or {}) else effective_due(memo)


def compute_across_memos(memos, customers):
    """Targets across ALL bills, bucketed with CustomerMatcher semantics (same as the profile screen)."""
    cash = [m for m in (memos or []) if not is_order(m)]
    result = {}
    if len(cash) < 2:
        return result

    by_phone, by_name_no_phone, by_name = {}, {}, {}
    for idx, cust in enumerate(customers or []):
        phone = _str(cust.get("phoneNumber")).strip()
        name_lower = _str(cust.get("name")).strip().lower()
        if phone:
            by_phone.setdefault(phone, []).append(idx)
        elif name_lower:
            by_name_no_phone.setdefault(name_lower, []).append(idx)
        if name_lower:
            by_name.setdefault(name_lower, []).append(idx)

    buckets, unassigned = {}, []
    for memo in cash:
        m_phone = _str(memo.get("customerMobile")).strip()
        m_name = _str(memo.get("customerName")).strip().lower()
        if not m_phone and not m_name:
            continue
        matched = False
        if m_phone:
            for i in by_phone.get(m_phone, []):
                buckets.setdefault(i, []).append(memo)
                matched = True
            if m_name:
                for i in by_name_no_phone.get(m_name, []):
                    buckets.setdefault(i, []).append(memo)
                    matched = True
        else:
            for i in by_name.get(m_name, []):
                buckets.setdefault(i, []).append(memo)
                matched = True
        if not matched:
            unassigned.append(memo)

    for idx in sorted(buckets):
        if len(buckets[idx]) >= 2:
            result.update(compute_for_customer(buckets[idx]))

    if len(unassigned) >= 2:
        phone_for_name = {}
        for memo in unassigned:
            m_phone = _str(memo.get("customerMobile")).strip()
            m_name = _str(memo.get("customerName")).strip().lower()
            if m_phone and m_name and m_name not in phone_for_name:
                phone_for_name[m_name] = m_phone
        groups = {}
        for memo in unassigned:
            m_phone = _str(memo.get("customerMobile")).strip()
            m_name = _str(memo.get("customerName")).strip().lower()
            if m_phone:
                key = "p:" + m_phone
            elif m_name:
                key = "p:" + phone_for_name[m_name] if m_name in phone_for_name else "n:" + m_name
            else:
                continue
            groups.setdefault(key, []).append(memo)
        for bucket in groups.values():
            if len(bucket) >= 2:
                result.update(compute_for_customer(bucket))
    return result
