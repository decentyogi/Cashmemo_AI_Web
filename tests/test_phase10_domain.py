"""Phase 10 domain tests: shared fixtures (ledger_vectors.jsonl), PriceForTier, DateUtils, EffectiveAmounts, Counters."""

import json
import math
import os
import sys

import pytest

WEB_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if WEB_ROOT not in sys.path:
    sys.path.insert(0, WEB_ROOT)

import cashmemo_domain as domain  # noqa: E402

FIXTURES_PATH = os.path.join(WEB_ROOT, "tests", "fixtures", "ledger_vectors.jsonl")


def _load_fixtures():
    cases = []
    with open(FIXTURES_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                cases.append(json.loads(line))
    return cases


@pytest.mark.parametrize("case", _load_fixtures(), ids=lambda c: c["name"])
def test_ledger_and_allocator_fixtures(case):
    memos = case.get("memos", [])
    payments = case.get("payments", [])
    expected = case["expected"]

    open_bills = domain.find_open_bills(memos)
    if "openIds" in expected:
        assert [m["id"] for m in open_bills] == expected["openIds"]

    if "effectiveDue" in expected:
        assert domain.effective_due(memos[0]) == pytest.approx(expected["effectiveDue"], abs=0.005)
    if "effectivePaid" in expected:
        assert domain.effective_paid(memos[0]) == pytest.approx(expected["effectivePaid"], abs=0.005)

    if "allocateAmount" in case:
        alloc = domain.allocate_payment(open_bills, case["allocateAmount"])
        if "allocations" in expected:
            assert alloc["allocations"] == expected["allocations"]
        if "totalAllocated" in expected:
            assert alloc["totalAllocated"] == pytest.approx(expected["totalAllocated"], abs=0.005)
        if "remainingUnallocated" in expected:
            assert alloc["remainingUnallocated"] == pytest.approx(expected["remainingUnallocated"], abs=0.005)
        if "shareByMemoId" in expected:
            assert alloc["shareByMemoId"] == expected["shareByMemoId"]

    if "ledger" in expected:
        ledger = domain.calculate_customer_ledger(memos, payments)
        exp_l = expected["ledger"]
        assert ledger["outstanding"] == pytest.approx(exp_l["outstanding"], abs=0.005)
        assert ledger["totalPurchased"] == pytest.approx(exp_l["totalPurchased"], abs=0.005)
        assert ledger["totalPaid"] == pytest.approx(exp_l["totalPaid"], abs=0.005)
        assert ledger["lastStatusNote"] == exp_l["lastStatusNote"]
        assert ledger["lastTransactionAt"] == exp_l["lastTransactionAt"]


def test_enums_effective_amounts_and_counters():
    assert domain.parse_memo_type(None) == "CASH"
    assert domain.parse_memo_type("unknown") == "CASH"
    assert domain.parse_memo_type("order") == "ORDER"
    assert domain.memo_type_label("ORDER") == "Order Memo"
    assert domain.memo_type_label("CASH") == "Cash Memo"

    assert domain.parse_order_status(None) == "PENDING"
    assert domain.parse_order_status("delivered") == "DELIVERED"
    assert domain.parse_order_status("cancelled") == "CANCELLED"

    # round2 half-up checks
    assert domain.round2(1.005) == 1.01
    assert domain.round2(1000.005) == 1000.01
    assert domain.round2(-1.005) == -1.01

    bill = {
        "id": "b1",
        "memoType": "CASH",
        "paidAmount": 200.0,
        "balanceDue": 500.0,
        "laterPaid": 500.0,
        "paymentStatusNote": "Carry Forward",
    }
    assert domain.has_effective_pending_due(bill) is False
    eff = domain.with_effective_amounts(bill)
    assert eff["paidAmount"] == 700.0
    assert eff["balanceDue"] == 0.0
    assert eff["paymentStatusNote"] == "Fully Paid"
    assert "laterPaid" not in eff

    # Partial settlement preserves note
    bill2 = {**bill, "laterPaid": 300.0, "paymentStatusNote": "Next Friday"}
    eff2 = domain.with_effective_amounts(bill2)
    assert domain.has_effective_pending_due(bill2) is True
    assert eff2["paidAmount"] == 500.0
    assert eff2["balanceDue"] == 200.0
    assert eff2["paymentStatusNote"] == "Next Friday"

    # Counters
    assert domain.increment_next_if_needed(1001, "VN-1005", 1001) == 1006
    assert domain.increment_next_if_needed(1005, "1002", 1001) == 1005
    assert domain.increment_next_if_needed(101, "101", 101) == 102
    assert domain.default_new_memo_number({"nextMemoNumber": 1020, "nextOrderNumber": 115}, "ORDER") == 115
    assert domain.default_new_memo_number({"nextMemoNumber": 1020, "nextOrderNumber": 115}, "CASH") == 1020


def test_plant_rate_tier_fallbacks():
    both = {"retailPrice": 50.0, "wholesalePrice": 35.0}
    assert domain.has_price_for_tier(both, False) is True
    assert domain.has_price_for_tier(both, True) is True
    assert domain.price_for_tier(both, False) == 50.0
    assert domain.price_for_tier(both, True) == 35.0

    retail_only = {"retailPrice": 60.0, "wholesalePrice": 0.0}
    assert domain.has_price_for_tier(retail_only, True) is False
    assert domain.has_price_for_tier(retail_only, False) is True
    assert domain.price_for_tier(retail_only, True) == 60.0

    wholesale_only = {"retailPrice": 0.0, "wholesalePrice": 40.0}
    assert domain.has_price_for_tier(wholesale_only, False) is False
    assert domain.has_price_for_tier(wholesale_only, True) is True
    assert domain.price_for_tier(wholesale_only, False) == 40.0


def test_date_utils_strict_parsing_sorting_and_relative_days():
    assert domain.parse_dd_mm_yyyy_epoch_day("") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("31/02/2026") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("30/02/2026") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("31/04/2026") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("15/13/2026") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("1/1/2026") is None  # not 2-digit
    assert domain.parse_dd_mm_yyyy_epoch_day("2026-11-26") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("15/11/26") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("31/12/1969") is None
    assert domain.parse_dd_mm_yyyy_epoch_day("29/02/2026") is None  # non-leap year
    assert domain.parse_dd_mm_yyyy_epoch_day("29/02/2028") is not None  # leap day valid

    dates = ["05/01/2027", "28/11/2026", "01/12/2026", "", "15/11/2026"]
    assert sorted(dates, key=domain.date_sort_key) == [
        "15/11/2026",
        "28/11/2026",
        "01/12/2026",
        "05/01/2027",
        "",
    ]
    assert math.isinf(domain.date_sort_key("bad"))

    today = domain.parse_dd_mm_yyyy_epoch_day("26/11/2026")
    assert domain.is_overdue("25/11/2026", today) is True
    assert domain.is_overdue("31/12/2025", today) is True
    assert domain.is_overdue("26/11/2026", today) is False
    assert domain.is_overdue("27/11/2026", today) is False
    assert domain.is_overdue("invalid", today) is False
    assert domain.is_today("26/11/2026", today) is True
    assert domain.is_today("27/11/2026", today) is False
    assert domain.is_tomorrow("27/11/2026", today) is True
    assert domain.is_tomorrow("26/11/2026", today) is False

    millis = domain.parse_dd_mm_yyyy_utc_millis("09/03/2026")
    assert domain.format_utc_millis_dd_mm_yyyy(millis) == "09/03/2026"
