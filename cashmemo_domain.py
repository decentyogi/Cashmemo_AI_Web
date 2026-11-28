"""
Shared domain rules for Cashmemo Web matching Vishal_Nurshri_Cashmemo (Kotlin).
"""

import math
import re
import time


def round2(value):
    """Round finite numeric value to 2 decimal places (half-up like Kotlin roundToInt)."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(v):
        return 0.0
    if v >= 0:
        return math.floor(v * 100.0 + 0.5 + 1e-9) / 100.0
    return -math.floor(-v * 100.0 + 0.5 + 1e-9) / 100.0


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


def sync_customer_from_bill_locally(customers, bill, now_ms=None):
    """
    Port of CashmemoRepository.syncCustomerFromBillLocally.
    Updates customer totals incrementally on first save of a new bill ONLY if customer already exists.
    Never creates a customer.
    """
    name = str(bill.get("customerName") or "").strip()
    phone = str(bill.get("customerMobile") or "").strip()
    addr = str(bill.get("customerAddress") or "").strip()
    if not name and not phone:
        return None

    matched = find_matching_customer(customers, name, phone)
    if matched is None:
        return None

    if now_ms is None:
        now_ms = int(time.time() * 1000)

    old_bal = float(matched.get("outstandingBalance") or 0.0)
    bill_gt = float(bill.get("grandTotal") or 0.0)
    paid_now = float(bill.get("paidAmount") or 0.0)
    bal_due = float(bill.get("balanceDue") or 0.0)
    prev_dues = float(bill.get("previousDues") or 0.0)

    if prev_dues >= old_bal and old_bal > 0.0:
        new_bal = bal_due
    else:
        new_bal = round2(max(0.0, old_bal + (bill_gt - paid_now)))
    new_bal = round2(max(0.0, new_bal))

    matched["name"] = name or matched.get("name", "")
    matched["phoneNumber"] = phone or matched.get("phoneNumber", "")
    matched["address"] = addr or matched.get("address", "")
    matched["outstandingBalance"] = new_bal
    matched["totalPurchased"] = round2(float(matched.get("totalPurchased") or 0.0) + bill_gt)
    matched["totalPaid"] = round2(float(matched.get("totalPaid") or 0.0) + paid_now)
    matched["lastPromiseNote"] = "Carry Forward" if new_bal > 0.009 else "Fully Paid"
    matched["lastTransactionAt"] = int(bill.get("updatedAt") or now_ms)
    return matched


def reconcile_matched_customer(matched, bills, raw_name="", raw_phone="", raw_address="", now_ms=None):
    """Port of CashmemoRepository.reconcileCustomerFromMemos for an already-matched customer."""
    if now_ms is None:
        now_ms = int(time.time() * 1000)

    name = str(raw_name or "").strip()
    phone = str(raw_phone or "").strip()
    addr = str(raw_address or "").strip()
    c_name = str(matched.get("name") or "")
    c_phone = str(matched.get("phoneNumber") or "")

    customer_memos = [
        m for m in bills
        if str(m.get("memoType", "CASH")).upper() != "ORDER"
        and customer_matches(m.get("customerName", ""), m.get("customerMobile", ""), c_name, c_phone)
    ]
    customer_memos.sort(key=lambda m: int(m.get("createdAt") or 0))

    if not customer_memos:
        matched["name"] = name or c_name
        matched["phoneNumber"] = phone or c_phone
        matched["address"] = addr or matched.get("address", "")
        matched["outstandingBalance"] = 0.0
        matched["totalPurchased"] = 0.0
        matched["totalPaid"] = 0.0
        matched["lastPromiseNote"] = "Fully Paid"
        matched["lastTransactionAt"] = int(matched.get("lastTransactionAt") or now_ms)
        return matched

    running_bal = 0.0
    sum_purchased = 0.0
    sum_paid = 0.0
    for idx, m in enumerate(customer_memos):
        gt = float(m.get("grandTotal") or 0.0)
        paid = float(m.get("paidAmount") or 0.0)
        due = float(m.get("balanceDue") or 0.0)
        prev = float(m.get("previousDues") or 0.0)
        sum_purchased += gt
        sum_paid += paid
        if idx == 0:
            running_bal = due
        elif prev > 0.009 or (prev >= running_bal and running_bal > 0.009):
            running_bal = due
        else:
            running_bal = round2(max(0.0, running_bal + (gt - paid)))

    clean_bal = round2(max(0.0, running_bal))
    latest = customer_memos[-1]
    latest_note = str(latest.get("paymentStatusNote") or "").strip() or "Carry Forward"

    matched["name"] = name or c_name
    matched["phoneNumber"] = phone or c_phone
    matched["address"] = addr or matched.get("address", "")
    matched["outstandingBalance"] = clean_bal
    matched["totalPurchased"] = round2(sum_purchased)
    matched["totalPaid"] = round2(sum_paid)
    matched["lastPromiseNote"] = latest_note if clean_bal > 0.009 else "Fully Paid"
    matched["lastTransactionAt"] = int(latest.get("updatedAt") or latest.get("createdAt") or now_ms)
    return matched


def reconcile_customer_from_memos(customers, bills, raw_name, raw_phone, raw_address="", now_ms=None):
    """Recompute customer totals from bills only if the customer already exists in customers."""
    name = str(raw_name or "").strip()
    phone = str(raw_phone or "").strip()
    if not name and not phone:
        return None
    matched = find_matching_customer(customers, name, phone)
    if matched is None:
        return None
    return reconcile_matched_customer(matched, bills, name, phone, raw_address, now_ms=now_ms)


def reconcile_all_customers(customers, bills, now_ms=None):
    """Recompute every existing customer in place from saved bills."""
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    for c in customers:
        reconcile_matched_customer(c, bills, c.get("name", ""), c.get("phoneNumber", ""), c.get("address", ""), now_ms=now_ms)
    return customers


def normalize_plant_name(s):
    """Port of PlantNameMatcher.normalize."""
    lower = str(s or "").lower()
    chars = []
    for ch in lower:
        if ch.isalnum() or ch.isspace() or ('\u0900' <= ch <= '\u097f'):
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
