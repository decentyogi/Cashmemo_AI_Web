"""
Shared domain rules for Cashmemo Web matching Vishal_Nurshri_Cashmemo (Kotlin).
"""

import calendar
import datetime
from decimal import Decimal, ROUND_HALF_UP
import math
import os
import re
import threading
import time

_ID_LOCK = threading.Lock()
_WEYL_STEP = 0x9E3779B9
_weyl_state = int.from_bytes(os.urandom(4), "big")


def new_hex8():
    """Return 8 lowercase hex chars from a randomly seeded 32-bit Weyl sequence (zero same-ms collisions)."""
    global _weyl_state
    with _ID_LOCK:
        _weyl_state = (_weyl_state + _WEYL_STEP) & 0xFFFFFFFF
        return f"{_weyl_state:08x}"


def new_id(prefix):
    p = str(prefix or "id").rstrip("_")
    return f"{p}_{int(time.time() * 1000)}_{new_hex8()}"


def new_item_id(index=0):
    return f"itm_{int(index)}_{new_hex8()}"


def new_alloc_id():
    return f"alloc_{new_hex8()}"


MEMO_TYPE_CASH = "CASH"
MEMO_TYPE_ORDER = "ORDER"

ORDER_STATUS_PENDING = "PENDING"
ORDER_STATUS_DELIVERED = "DELIVERED"
ORDER_STATUS_CANCELLED = "CANCELLED"

TODO_PRIORITY_LOW = "LOW"
TODO_PRIORITY_MEDIUM = "MEDIUM"
TODO_PRIORITY_HIGH = "HIGH"

MILLIS_PER_DAY = 86_400_000


def round2(value):
    """Round finite numeric value to 2 decimal places (symmetric half-up, never -0.0)."""
    if isinstance(value, bool):
        return 0.0
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(v) or v == 0.0:
        return 0.0
    q = Decimal(repr(abs(v))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if q == 0:
        return 0.0
    r = float(q)
    return -r if v < 0 else r


def parse_memo_type(value):
    """Port of MemoType.fromWire (default CASH)."""
    if str(value or "").strip().upper() == MEMO_TYPE_ORDER:
        return MEMO_TYPE_ORDER
    return MEMO_TYPE_CASH


def memo_type_label(value):
    return "Order Memo" if parse_memo_type(value) == MEMO_TYPE_ORDER else "Cash Memo"


def parse_order_status(value):
    """Port of OrderStatus.fromWire (default PENDING)."""
    s = str(value or "").strip().upper()
    if s in (ORDER_STATUS_PENDING, ORDER_STATUS_DELIVERED, ORDER_STATUS_CANCELLED):
        return s
    return ORDER_STATUS_PENDING


def order_status_label(value):
    s = parse_order_status(value)
    if s == ORDER_STATUS_DELIVERED:
        return "Delivered"
    if s == ORDER_STATUS_CANCELLED:
        return "Cancelled"
    return "Pending"


def parse_todo_priority(value):
    """Port of TodoPriority.fromWire (default MEDIUM)."""
    s = str(value or "").strip().upper()
    if s in (TODO_PRIORITY_LOW, TODO_PRIORITY_MEDIUM, TODO_PRIORITY_HIGH):
        return s
    return TODO_PRIORITY_MEDIUM


def effective_paid(bill, later_paid_override=None):
    lp = float(bill.get("laterPaid") or 0.0) if later_paid_override is None else float(later_paid_override or 0.0)
    paid = float(bill.get("paidAmount") or 0.0)
    return round2(paid + lp)


def effective_due(bill, later_paid_override=None):
    lp = float(bill.get("laterPaid") or 0.0) if later_paid_override is None else float(later_paid_override or 0.0)
    bal = float(bill.get("balanceDue") or 0.0)
    return round2(max(0.0, bal - lp))


def has_effective_pending_due(bill, later_paid_override=None):
    return effective_due(bill, later_paid_override) > 0.009


def with_effective_amounts(bill, later_paid_override=None):
    """Copy of bill using effectivePaid/effectiveDue for lists, exports, and printing."""
    copy_b = dict(bill)
    ep = effective_paid(copy_b, later_paid_override)
    ed = effective_due(copy_b, later_paid_override)
    pending = ed > 0.009
    copy_b["paidAmount"] = ep
    copy_b["balanceDue"] = ed
    if parse_memo_type(copy_b.get("memoType")) != MEMO_TYPE_ORDER:
        note = str(copy_b.get("paymentStatusNote") or "").strip()
        copy_b["paymentStatusNote"] = (note or "Carry Forward") if pending else "Fully Paid"
    copy_b.pop("laterPaid", None)
    return copy_b


def has_price_for_tier(rate, is_wholesale):
    if not rate:
        return False
    val = float(rate.get("wholesalePrice") or 0.0) if is_wholesale else float(rate.get("retailPrice") or 0.0)
    return val > 0.0


def price_for_tier(rate, is_wholesale):
    if not rate:
        return 0.0
    wholesale = float(rate.get("wholesalePrice") or 0.0)
    retail = float(rate.get("retailPrice") or 0.0)
    if is_wholesale:
        return wholesale if wholesale > 0.0 else retail
    return retail if retail > 0.0 else wholesale


def increment_next_if_needed(current_next, used_number, default_next=1001):
    digits = "".join(ch for ch in str(used_number or "") if ch.isdigit())
    try:
        cur = max(1, int(current_next or default_next))
    except (TypeError, ValueError):
        cur = default_next
    if not digits:
        return cur
    used = int(digits)
    return used + 1 if used >= cur else cur


def default_new_memo_number(settings, memo_type=MEMO_TYPE_CASH):
    s = settings or {}
    if parse_memo_type(memo_type) == MEMO_TYPE_ORDER:
        try:
            return max(1, int(s.get("nextOrderNumber") or 101))
        except (TypeError, ValueError):
            return 101
    try:
        return max(1, int(s.get("nextMemoNumber") or 1001))
    except (TypeError, ValueError):
        return 1001


# --- Strict dd/MM/yyyy DateUtils ---
_STRICT_DATE_RE = re.compile(r"^(\d{2})/(\d{2})/(\d{4})$")


def today_dd_mm_yyyy():
    now = datetime.datetime.now()
    return f"{now.day:02d}/{now.month:02d}/{now.year:04d}"


def today_epoch_day():
    now = datetime.date.today()
    utc_dt = datetime.datetime(now.year, now.month, now.day, tzinfo=datetime.timezone.utc)
    return int(utc_dt.timestamp()) // 86400


def parse_dd_mm_yyyy_utc_millis(text):
    clean = str(text or "").strip()
    m = _STRICT_DATE_RE.match(clean)
    if not m:
        return None
    day = int(m.group(1))
    month = int(m.group(2))
    year = int(m.group(3))
    if year < 1970 or year > 2100 or month < 1 or month > 12:
        return None
    max_day = calendar.monthrange(year, month)[1]
    if day < 1 or day > max_day:
        return None
    dt = datetime.datetime(year, month, day, tzinfo=datetime.timezone.utc)
    return int(round(dt.timestamp() * 1000))


def format_utc_millis_dd_mm_yyyy(millis):
    dt = datetime.datetime.fromtimestamp(int(millis) / 1000.0, tz=datetime.timezone.utc)
    return f"{dt.day:02d}/{dt.month:02d}/{dt.year:04d}"


def parse_dd_mm_yyyy_epoch_day(text):
    ms = parse_dd_mm_yyyy_utc_millis(text)
    if ms is None:
        return None
    return ms // MILLIS_PER_DAY


def date_sort_key(dd_mm_yyyy):
    day = parse_dd_mm_yyyy_epoch_day(dd_mm_yyyy)
    return day if day is not None else float("inf")


def is_overdue(dd_mm_yyyy, reference_epoch_day=None):
    day = parse_dd_mm_yyyy_epoch_day(dd_mm_yyyy)
    if day is None:
        return False
    ref = today_epoch_day() if reference_epoch_day is None else int(reference_epoch_day)
    return day < ref


def is_today(dd_mm_yyyy, reference_epoch_day=None):
    day = parse_dd_mm_yyyy_epoch_day(dd_mm_yyyy)
    if day is None:
        return False
    ref = today_epoch_day() if reference_epoch_day is None else int(reference_epoch_day)
    return day == ref


def is_tomorrow(dd_mm_yyyy, reference_epoch_day=None):
    day = parse_dd_mm_yyyy_epoch_day(dd_mm_yyyy)
    if day is None:
        return False
    ref = today_epoch_day() if reference_epoch_day is None else int(reference_epoch_day)
    return day == ref + 1


def clean_gstin(value):
    """Treat blank, NaN, and N/A GSTIN values as blank string."""
    s = str(value or "").strip().upper()
    if s in ("", "NAN", "N/A", "NONE", "NULL"):
        return ""
    return s


DEFAULT_SETTINGS = {
    "shopNameHindi": "विशाल नर्सरी",
    "shopNameEnglish": "Vishal Nursery",
    "tagline": "हमारे यहाँ हर प्रकार के फूल, पेड़-पौधा जैसे-गुलाब, गुलदावदी, गेंदा, क्रोटन सब गमले में तैयार पौधा भी मिलता है।",
    "phone": "",
    "email": "",
    "addressLine1": "ग्राम-कोटा, माँ ताराचण्डी रोड (माँ सीताराम मंदिर)",
    "addressLine2": "पो०-सासाराम (रोहतास), बिहार - 821115",
    "gstin": "",
    "currencySymbol": "₹",
    "memoPrefix": "VN-",
    "nextMemoNumber": 1001,
    "nextOrderNumber": 101,
    "defaultTaxPercentage": 0.0,
    "enableTax": False,
    "taxType": "GST",
    "upiVpa": "",
    "upiDefaultNote": "",
    "signerName": "VISHAL NURSERY",
    "termsNote": "Thanks For Visiting Vishal Nurshri !! Visit Again... Thanks",
    "billExportLayout": "classic_nursery",
    "scanEngine": "gemini",
    "translationMode": "english_with_hindi",
    "rateNameStyle": "roman_with_hindi",
    "geminiModel": "gemini-3.5-flash",
}


def normalize_settings(raw):
    """Normalize settings dict on load/save without injecting dummy personal info."""
    data = dict(DEFAULT_SETTINGS)
    if isinstance(raw, dict):
        for k, v in raw.items():
            if k == "geminiApiKey":
                continue  # Gemini API key must stay in browser localStorage only
            if v is not None:
                data[k] = v

    data["gstin"] = clean_gstin(data.get("gstin"))
    data["currencySymbol"] = str(data.get("currencySymbol") or "").strip() or "₹"
    try:
        data["nextMemoNumber"] = max(1, int(data.get("nextMemoNumber") or 1001))
    except (TypeError, ValueError):
        data["nextMemoNumber"] = 1001
    try:
        data["nextOrderNumber"] = max(1, int(data.get("nextOrderNumber") or 101))
    except (TypeError, ValueError):
        data["nextOrderNumber"] = 101
    try:
        data["defaultTaxPercentage"] = float(data.get("defaultTaxPercentage") or 0.0)
    except (TypeError, ValueError):
        data["defaultTaxPercentage"] = 0.0
    data["enableTax"] = bool(data.get("enableTax", False))
    data["upiVpa"] = str(data.get("upiVpa") or "").strip()
    data["upiDefaultNote"] = str(data.get("upiDefaultNote") or "").strip()
    data["phone"] = str(data.get("phone") or "").strip()
    data["email"] = str(data.get("email") or "").strip()
    data["termsNote"] = str(data.get("termsNote") or "").strip() or DEFAULT_SETTINGS["termsNote"]
    data["signerName"] = str(data.get("signerName") or "").strip() or DEFAULT_SETTINGS["signerName"]
    data["geminiModel"] = str(data.get("geminiModel") or "").strip() or DEFAULT_SETTINGS["geminiModel"]

    layout = str(data.get("billExportLayout") or "").strip()
    if layout not in ("classic_nursery", "modern_receipt"):
        legacy_theme = str(data.get("printTheme") or "").strip().lower()
        layout = "modern_receipt" if legacy_theme == "modern" else "classic_nursery"
    data["billExportLayout"] = layout
    data["printTheme"] = "modern" if layout == "modern_receipt" else "traditional"

    if data.get("scanEngine") not in ("gemini", "other_ai"):
        data["scanEngine"] = "gemini"
    if data.get("translationMode") not in ("english_with_hindi", "english_only", "original"):
        data["translationMode"] = "english_with_hindi"
    if data.get("rateNameStyle") not in ("roman_with_hindi", "english_with_hindi", "as_written"):
        data["rateNameStyle"] = "roman_with_hindi"

    return data


def customer_matches(name_a, phone_a, name_b, phone_b):
    """Port of CustomerMatcher.matches: phones if both have phones, else case-insensitive name."""
    clean_phone_a = str(phone_a or "").strip()
    clean_phone_b = str(phone_b or "").strip()
    if clean_phone_a and clean_phone_b:
        return clean_phone_a == clean_phone_b
    clean_name_a = str(name_a or "").strip()
    clean_name_b = str(name_b or "").strip()
    return bool(clean_name_a) and clean_name_a.lower() == clean_name_b.lower()


def matches_customer_record(raw_name, raw_phone, customer):
    """Port of CashmemoRepository.matchesCustomer (strict CustomerMatcher delegation)."""
    if not customer:
        return False
    return customer_matches(
        raw_name,
        raw_phone,
        customer.get("name") or "",
        customer.get("phoneNumber") or "",
    )


def find_matching_customer(customers, name, phone):
    """Port of CustomerMatcher.findMatch."""
    clean_name = str(name or "").strip()
    clean_phone = str(phone or "").strip()
    if not clean_name and not clean_phone:
        return None
    for c in customers:
        if customer_matches(c.get("name", ""), c.get("phoneNumber", ""), clean_name, clean_phone):
            return c
    return None


def find_open_bills(customer_memos):
    """Port of PaymentAllocator.findOpenBills."""
    sorted_memos = sorted(
        (m for m in (customer_memos or []) if parse_memo_type(m.get("memoType")) != MEMO_TYPE_ORDER),
        key=lambda m: (int(m.get("createdAt") or 0), str(m.get("memoNumber") or "")),
    )
    open_bills = []
    n = len(sorted_memos)
    for i, current in enumerate(sorted_memos):
        if effective_due(current) <= 0.009:
            continue
        rolled_forward = any(
            float(sorted_memos[j].get("previousDues") or 0.0) > 0.009
            for j in range(i + 1, n)
        )
        if not rolled_forward:
            open_bills.append(current)
    return open_bills


def allocate_payment(open_bills, amount):
    """Port of PaymentAllocator.allocate."""
    sorted_bills = sorted(
        (b for b in (open_bills or [])),
        key=lambda m: (int(m.get("createdAt") or 0), str(m.get("memoNumber") or "")),
    )
    clean_amount = round2(max(0.0, float(amount or 0.0)))
    remaining = clean_amount
    allocations = []
    share_by_memo_id = {}

    for bill in sorted_bills:
        due = round2(max(0.0, effective_due(bill)))
        if remaining > 0.009 and due > 0.009:
            share = round2(min(remaining, due))
        else:
            share = 0.0
        memo_id = str(bill.get("id") or "")
        share_by_memo_id[memo_id] = share
        if share > 0.009:
            allocations.append({"memoId": memo_id, "amount": share})
            remaining = round2(max(0.0, remaining - share))

    total_allocated = round2(sum(a["amount"] for a in allocations))
    return {
        "allocations": allocations,
        "shareByMemoId": share_by_memo_id,
        "totalAllocated": total_allocated,
        "remainingUnallocated": remaining,
    }


def calculate_customer_ledger(memos, payments=None):
    """Port of CustomerLedgerCalculator.calculate (expects raw memos without laterPaid + payments)."""
    cash_memos = [
        m for m in (memos or [])
        if parse_memo_type(m.get("memoType")) != MEMO_TYPE_ORDER
    ]
    clean_payments = list(payments or [])
    if not cash_memos and not clean_payments:
        return {
            "outstanding": 0.0,
            "totalPurchased": 0.0,
            "totalPaid": 0.0,
            "lastStatusNote": "Fully Paid",
            "lastTransactionAt": 0,
        }

    events = []
    for m in cash_memos:
        events.append((int(m.get("createdAt") or 0), 0, "memo", m))
    for p in clean_payments:
        events.append((int(p.get("createdAt") or 0), 1, "payment", p))
    events.sort(key=lambda e: (e[0], e[1]))

    balance = 0.0
    total_purchased = 0.0
    total_paid = 0.0
    last_note = "Fully Paid"
    last_tx_at = 0

    for _ts, _order, kind, obj in events:
        if kind == "memo":
            gt = float(obj.get("grandTotal") or 0.0)
            paid = float(obj.get("paidAmount") or 0.0)
            prev = float(obj.get("previousDues") or 0.0)
            due = float(obj.get("balanceDue") or 0.0)
            total_purchased += gt
            total_paid += paid
            if prev > 0.009:
                balance = round2(max(0.0, due))
            else:
                balance = round2(max(0.0, balance + gt - paid))
            last_tx_at = max(
                last_tx_at,
                int(obj.get("createdAt") or 0),
                int(obj.get("updatedAt") or 0),
            )
            note = str(obj.get("paymentStatusNote") or "").strip()
            last_note = (note or "Carry Forward") if balance > 0.009 else "Fully Paid"
        else:
            amt = float(obj.get("amount") or 0.0)
            total_paid += amt
            balance = round2(max(0.0, balance - amt))
            last_tx_at = max(last_tx_at, int(obj.get("createdAt") or 0))
            p_note = str(obj.get("note") or "").strip()
            last_note = "Fully Paid" if balance <= 0.009 else (p_note or "Carry Forward")

    clean_balance = round2(max(0.0, balance))
    return {
        "outstanding": clean_balance,
        "totalPurchased": round2(total_purchased),
        "totalPaid": round2(total_paid),
        "lastStatusNote": "Fully Paid" if clean_balance <= 0.009 else last_note,
        "lastTransactionAt": last_tx_at,
    }


def reconcile_matched_customer(matched, bills, raw_name="", raw_phone="", raw_address="", now_ms=None, payments=None):
    """Port of CashmemoRepository.reconcileMatchedCustomer using CustomerLedgerCalculator."""
    if now_ms is None:
        now_ms = int(time.time() * 1000)

    name = str(raw_name or "").strip()
    phone = str(raw_phone or "").strip()
    addr = str(raw_address or "").strip()
    cust_id = str(matched.get("id") or "")

    customer_memos = [
        m for m in (bills or [])
        if parse_memo_type(m.get("memoType")) != MEMO_TYPE_ORDER
        and matches_customer_record(m.get("customerName", ""), m.get("customerMobile", ""), matched)
    ]
    customer_payments = [
        p for p in (payments or [])
        if (cust_id and str(p.get("customerId") or "") == cust_id)
        or matches_customer_record(p.get("customerName", ""), p.get("customerMobile", ""), matched)
    ]

    matched["name"] = name or matched.get("name", "")
    matched["phoneNumber"] = phone or matched.get("phoneNumber", "")
    matched["address"] = addr or matched.get("address", "")

    if not customer_memos and not customer_payments:
        matched["outstandingBalance"] = 0.0
        matched["totalPurchased"] = 0.0
        matched["totalPaid"] = 0.0
        matched["lastPromiseNote"] = "Fully Paid"
        matched["lastTransactionAt"] = int(matched.get("lastTransactionAt") or 0)
        return matched

    summary = calculate_customer_ledger(customer_memos, customer_payments)
    matched["outstandingBalance"] = summary["outstanding"]
    matched["totalPurchased"] = summary["totalPurchased"]
    matched["totalPaid"] = summary["totalPaid"]
    matched["lastPromiseNote"] = summary["lastStatusNote"]
    matched["lastTransactionAt"] = (
        summary["lastTransactionAt"]
        if summary["lastTransactionAt"] > 0
        else int(matched.get("lastTransactionAt") or 0)
    )
    return matched


def reconcile_customer_from_memos(customers, bills, raw_name, raw_phone, raw_address="", now_ms=None, payments=None):
    """Recompute customer totals from bills + payments only if customer already exists in customers."""
    name = str(raw_name or "").strip()
    phone = str(raw_phone or "").strip()
    if not name and not phone:
        return None
    matched = find_matching_customer(customers, name, phone)
    if matched is None:
        return None
    return reconcile_matched_customer(
        matched, bills, name, phone, raw_address, now_ms=now_ms, payments=payments
    )


def reconcile_all_customers(customers, bills, now_ms=None, payments=None):
    """Recompute every existing customer in place from saved bills and payments."""
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    for c in customers:
        reconcile_matched_customer(
            c,
            bills,
            c.get("name", ""),
            c.get("phoneNumber", ""),
            c.get("address", ""),
            now_ms=now_ms,
            payments=payments,
        )
    return customers


def normalize_plant_name(s):
    """Port of PlantNameMatcher.normalize."""
    lower = str(s or "").lower()
    chars = []
    for ch in lower:
        if ch.isalnum() or ch.isspace() or ("\u0900" <= ch <= "\u097f"):
            chars.append(ch)
    return re.sub(r"\s+", " ", "".join(chars)).strip()


def plant_name_keys(name):
    """Port of PlantNameMatcher.keys."""
    raw = str(name or "").strip()
    if not raw:
        return set()
    result = set()
    norm_whole = normalize_plant_name(raw)
    if norm_whole:
        result.add(norm_whole)
    open_idx = raw.find("(")
    if open_idx != -1:
        before = raw[:open_idx].strip()
        norm_before = normalize_plant_name(before)
        if norm_before:
            result.add(norm_before)
        close_idx = raw.find(")", open_idx + 1)
        if close_idx != -1 and close_idx > open_idx + 1:
            inside = raw[open_idx + 1:close_idx].strip()
            norm_inside = normalize_plant_name(inside)
            if norm_inside:
                result.add(norm_inside)
    return result


def plant_names_match(name_a, name_b):
    """Port of PlantNameMatcher.matches."""
    keys_a = plant_name_keys(name_a)
    keys_b = plant_name_keys(name_b)
    if not keys_a or not keys_b:
        return False
    return bool(keys_a & keys_b)
