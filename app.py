"""
Cashmemo Web - Persistent Server-Side Local Storage Backend
===========================================================
Compatible with the native Android app (Vishal_Nurshri_Cashmemo) REST API.
"""

import os
import json
import math
import time
import shutil
import socket
import mimetypes
import threading
from flask import Flask, request, jsonify, send_from_directory

mimetypes.add_type('font/woff2', '.woff2')

from cashmemo_domain import (
    DEFAULT_SETTINGS,
    normalize_settings,
    new_hex8,
    new_id,
    new_item_id,
    new_alloc_id,
    round2,
    parse_memo_type,
    parse_order_status,
    parse_todo_priority,
    increment_next_if_needed,
    today_dd_mm_yyyy,
    effective_due,
    find_open_bills,
    allocate_payment,
    customer_matches,
    matches_customer_record,
    find_matching_customer,
    reconcile_customer_from_memos,
    reconcile_matched_customer,
    reconcile_all_customers,
    plant_names_match,
)
import cashmemo_ledger
import cashmemo_photo

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DATA_DIR = os.path.join(BASE_DIR, 'data')

file_lock = threading.RLock()

app = Flask(__name__, static_folder=BASE_DIR, static_url_path='')
app.config['DATA_DIR'] = os.environ.get('CASHMEMO_DATA_DIR', DEFAULT_DATA_DIR)


class CorruptDataError(Exception):
    def __init__(self, filepath, backup_path, original_error):
        super().__init__(f"Corrupt JSON file {filepath}; backed up to {backup_path}: {original_error}")
        self.filepath = filepath
        self.backup_path = backup_path
        self.original_error = str(original_error)


@app.errorhandler(CorruptDataError)
def handle_corrupt_data_error(err):
    return jsonify({
        "success": False,
        "error": f"Storage file corrupted and preserved at {os.path.basename(err.backup_path)}. Refusing to overwrite.",
        "backupPath": err.backup_path,
        "details": err.original_error,
    }), 500


def get_data_dir():
    return app.config.get('DATA_DIR', DEFAULT_DATA_DIR)


def data_path(filename):
    return os.path.join(get_data_dir(), filename)


def repair_inconsistent_customers_once():
    """Recompute only inconsistent customer summaries from bills + payments (no-op when consistent)."""
    with file_lock:
        customers_file = data_path('customers.json')
        customers = read_json(customers_file, [])
        if not customers or not any(cashmemo_ledger.customer_needs_repair(c) for c in customers):
            return []
        bills = read_json(data_path('bills.json'), [])
        payments = read_json(data_path('payments.json'), [])
        repaired, changed_ids = cashmemo_ledger.reconcile_inconsistent_customers(customers, bills, payments)
        if changed_ids:
            write_json(customers_file, repaired)
            print(f"[repair] {len(changed_ids)} customers")
        return changed_ids


def ensure_data_files():
    """Ensure data directory and JSON files exist with clean initial states."""
    with file_lock:
        data_dir = get_data_dir()
        os.makedirs(data_dir, exist_ok=True)
        defaults = [
            (data_path('bills.json'), []),
            (data_path('customers.json'), []),
            (data_path('rates.json'), []),
            (data_path('payments.json'), []),
            (data_path('notes.json'), []),
            (data_path('todos.json'), []),
            (data_path('customer_photos.json'), {}),
            (data_path('settings.json'), dict(DEFAULT_SETTINGS)),
        ]
        for filepath, initial_content in defaults:
            if not os.path.exists(filepath):
                write_json(filepath, initial_content)
        repair_inconsistent_customers_once()


def create_app(data_dir=None):
    """Initialize data directory (including startup self-repair) and return Flask app."""
    if data_dir is not None:
        app.config['DATA_DIR'] = str(data_dir)
    ensure_data_files()
    return app


def read_json(filepath, default_val=None):
    """
    Safely read and parse JSON from a file with thread lock.
    On parse error, copy the corrupt file to *.corrupt-<timestamp> and raise
    CorruptDataError so callers refuse to overwrite user data.
    """
    with file_lock:
        if not os.path.exists(filepath):
            return default_val if not isinstance(default_val, (list, dict)) else (
                list(default_val) if isinstance(default_val, list) else dict(default_val)
            )
        try:
            with open(filepath, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception as e:
            ts = int(time.time() * 1000)
            corrupt_path = f"{filepath}.corrupt-{ts}"
            try:
                shutil.copy2(filepath, corrupt_path)
            except Exception as copy_err:
                print(f"[Storage Error] Failed backing up corrupt file {filepath}: {copy_err}")
            print(f"[Storage Error] Corrupt JSON in {filepath}, preserved at {corrupt_path}: {e}")
            raise CorruptDataError(filepath, corrupt_path, e)


def write_json(filepath, data):
    """Atomically serialize and write JSON to a file with fsync + os.replace."""
    with file_lock:
        parent = os.path.dirname(filepath)
        if parent:
            os.makedirs(parent, exist_ok=True)
        tmp_path = f"{filepath}.tmp.{threading.get_ident()}"
        try:
            with open(tmp_path, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_path, filepath)
            return True
        except Exception as e:
            print(f"[Storage Error] Failed writing {filepath}: {e}")
            try:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
            except Exception:
                pass
            return False


def create_data_snapshot(max_keep=10):
    """Create a snapshot of data/*.json inside data/snapshots/ and prune beyond max_keep."""
    with file_lock:
        snap_root = os.path.join(get_data_dir(), 'snapshots')
        os.makedirs(snap_root, exist_ok=True)
        ts = int(time.time() * 1000)
        snap_dir = os.path.join(snap_root, f"snapshot_{ts}")
        os.makedirs(snap_dir, exist_ok=True)
        for name in ('bills.json', 'customers.json', 'rates.json', 'payments.json', 'notes.json', 'todos.json', 'customer_photos.json', 'settings.json', 'extras.json'):
            src = data_path(name)
            if os.path.exists(src):
                shutil.copy2(src, os.path.join(snap_dir, name))
        # Prune older snapshots
        dirs = [
            os.path.join(snap_root, d)
            for d in os.listdir(snap_root)
            if os.path.isdir(os.path.join(snap_root, d)) and d.startswith('snapshot_')
        ]
        dirs.sort(reverse=True)
        for old_dir in dirs[max_keep:]:
            shutil.rmtree(old_dir, ignore_errors=True)
        return snap_dir


# =========================================================================
# STATIC FILE SERVING
# =========================================================================

@app.route('/')
def serve_index():
    return send_from_directory(BASE_DIR, 'index.html')


@app.route('/<path:path>')
def serve_static(path):
    return send_from_directory(BASE_DIR, path)


# =========================================================================
# SERVER INFO (LAN URLS & RECORD COUNTS)
# =========================================================================

def get_lan_ips():
    ips = []
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, family=socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith('127.') and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.2)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith('127.') and ip not in ips:
            ips.insert(0, ip)
    except Exception:
        pass
    return ips


@app.route('/api/server-info', methods=['GET'])
def get_server_info():
    bills = read_json(data_path('bills.json'), [])
    customers = read_json(data_path('customers.json'), [])
    rates = read_json(data_path('rates.json'), [])
    payments = read_json(data_path('payments.json'), [])
    notes = read_json(data_path('notes.json'), [])
    todos = read_json(data_path('todos.json'), [])
    port = request.host.split(':')[-1] if ':' in request.host else str(os.environ.get('PORT', 8080))
    ips = get_lan_ips()
    urls = [f"http://{ip}:{port}" for ip in ips]
    return jsonify({
        "ok": True,
        "hostUrl": request.host_url.rstrip('/'),
        "lanUrls": urls,
        "billsCount": len(bills),
        "customersCount": len(customers),
        "ratesCount": len(rates),
        "paymentsCount": len(payments),
        "notesCount": len(notes),
        "todosCount": len(todos),
        "dataDir": get_data_dir(),
    })


@app.route('/api/snapshot', methods=['POST'])
def create_snapshot_endpoint():
    with file_lock:
        snap_dir = create_data_snapshot(max_keep=10)
    return jsonify({"success": True, "snapshotDir": snap_dir})


# =========================================================================
# BACKEND API ENDPOINTS: SETTINGS
# =========================================================================

@app.route('/api/settings', methods=['GET'])
def get_settings():
    raw = read_json(data_path('settings.json'), dict(DEFAULT_SETTINGS))
    return jsonify(normalize_settings(raw))


@app.route('/api/settings', methods=['POST', 'PUT'])
def save_settings():
    incoming = dict(request.get_json(silent=True) or {})
    explicit_counters = bool(incoming.pop('setCountersExplicitly', False) or incoming.pop('explicitCounterUpdate', False))
    with file_lock:
        current = normalize_settings(read_json(data_path('settings.json'), dict(DEFAULT_SETTINGS)))
        merged_raw = {**current, **incoming}
        merged_raw.pop('geminiApiKey', None)
        merged_raw.pop('firebaseConfig', None)
        normalized = normalize_settings(merged_raw)
        if not explicit_counters:
            normalized['nextMemoNumber'] = max(
                int(current.get('nextMemoNumber') or 1001),
                int(normalized.get('nextMemoNumber') or 1001),
            )
            normalized['nextOrderNumber'] = max(
                int(current.get('nextOrderNumber') or 101),
                int(normalized.get('nextOrderNumber') or 101),
            )
        write_json(data_path('settings.json'), normalized)
    return jsonify({"success": True, "settings": normalized})


# =========================================================================
# BACKEND API ENDPOINTS: BILLS (CASH MEMOS)
# =========================================================================

def normalize_bill_payload(bill_data, existing_bill=None, now_ms=None):
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    bill = dict(bill_data)
    bill.pop('laterPaid', None)
    bill.pop('linkedOrderId', None)

    bill_id = str(bill.get('id') or '').strip()
    if not bill_id:
        bill_id = new_id('memo')
    bill['id'] = bill_id

    if isinstance(bill.get('items'), list):
        clean_items = []
        for idx, it in enumerate(bill['items']):
            if it is None:
                continue
            if not isinstance(it, dict):
                raise ValueError(f"Malformed item at index {idx}")
            it_copy = dict(it)
            if not str(it_copy.get('id') or '').strip():
                it_copy['id'] = new_item_id(idx)
            clean_items.append(it_copy)
        bill['items'] = clean_items

    existing_created = int((existing_bill or {}).get('createdAt') or 0)
    incoming_created = int(bill.get('createdAt') or 0)
    bill['createdAt'] = incoming_created if incoming_created > 0 else (existing_created if existing_created > 0 else now_ms)

    incoming_updated = int(bill.get('updatedAt') or 0)
    bill['updatedAt'] = incoming_updated if incoming_updated > 0 else now_ms

    memo_type = parse_memo_type(bill.get('memoType'))
    bill['memoType'] = memo_type

    bill['isWholesale'] = bool(bill.get('isWholesale', False))
    bill['customerName'] = str(bill.get('customerName') or '').strip()
    bill['customerMobile'] = str(bill.get('customerMobile') or '').strip()
    bill['customerAddress'] = str(bill.get('customerAddress') or '').strip()
    bill['customerGstin'] = str(bill.get('customerGstin') or '').strip()
    bill['date'] = str(bill.get('date') or '').strip()
    bill['memoNumber'] = str(bill.get('memoNumber') or '').strip()
    bill['linkedMemoId'] = str(bill.get('linkedMemoId') or '').strip()
    bill['discountType'] = '%' if bill.get('discountType') == '%' else 'amount'
    bill['paymentMethod'] = str(bill.get('paymentMethod') or 'Cash').strip() or 'Cash'
    bal_due = round2(float(bill.get('balanceDue') or 0.0))
    bill['balanceDue'] = bal_due
    bill['subtotal'] = round2(float(bill.get('subtotal') or 0.0))
    bill['discount'] = round2(float(bill.get('discount') or 0.0))
    bill['taxPercentage'] = round2(float(bill.get('taxPercentage') or 0.0))
    bill['taxAmount'] = round2(float(bill.get('taxAmount') or 0.0))
    bill['grandTotal'] = round2(float(bill.get('grandTotal') or 0.0))
    bill['paidAmount'] = round2(float(bill.get('paidAmount') or 0.0))

    if memo_type == 'ORDER':
        bill['orderStatus'] = parse_order_status(bill.get('orderStatus'))
        bill['dueDate'] = str(bill.get('dueDate') or '').strip()
        bill['previousDues'] = 0.0
        bill['paymentStatusNote'] = str(bill.get('paymentStatusNote') or '').strip()
    else:
        bill['orderStatus'] = ''
        bill['dueDate'] = ''
        bill['previousDues'] = round2(float(bill.get('previousDues') or 0.0))
        if bal_due <= 0.009:
            bill['paymentStatusNote'] = 'Fully Paid'
        else:
            bill['paymentStatusNote'] = str(bill.get('paymentStatusNote') or '').strip() or 'Carry Forward'
    return bill


def _sanitize_bill_response(b):
    out = dict(b)
    out.pop('laterPaid', None)
    mtype = parse_memo_type(out.get('memoType'))
    out['memoType'] = mtype
    out['orderStatus'] = parse_order_status(out.get('orderStatus')) if mtype == 'ORDER' else ''
    out['linkedMemoId'] = str(out.get('linkedMemoId') or '').strip()
    out['dueDate'] = str(out.get('dueDate') or '').strip() if mtype == 'ORDER' else ''
    return out


@app.route('/api/bills', methods=['GET'])
def list_bills():
    bills = [_sanitize_bill_response(b) for b in read_json(data_path('bills.json'), [])]
    q = request.args.get('q', '').strip().lower()
    filter_mode = request.args.get('filter', 'ALL')
    date_filter = request.args.get('date', '').strip()
    type_filter = request.args.get('type', 'all').strip().lower()

    bills.sort(key=lambda b: int(b.get('createdAt') or 0), reverse=True)

    if type_filter == 'cash':
        bills = [b for b in bills if b.get('memoType') == 'CASH']
    elif type_filter == 'order':
        bills = [b for b in bills if b.get('memoType') == 'ORDER']

    if not q and filter_mode == 'ALL' and not date_filter:
        return jsonify(bills)

    filtered = []
    for b in bills:
        due = float(b.get('balanceDue') or 0.0)
        if filter_mode == 'PENDING_DUE' and due <= 0.009:
            continue
        if filter_mode == 'PAID' and due > 0.009:
            continue
        if date_filter and str(b.get('date', '')).strip() != date_filter:
            continue
        if q:
            item_match = any(
                q in str(it.get('description', '')).lower()
                for it in (b.get('items') or [])
            )
            match = (
                q in str(b.get('memoNumber', '')).lower()
                or q in str(b.get('customerName', '')).lower()
                or q in str(b.get('customerMobile', '')).lower()
                or q in str(b.get('customerAddress', '')).lower()
                or q in str(b.get('date', '')).lower()
                or q in str(b.get('dueDate', '')).lower()
                or item_match
            )
            if not match:
                continue
        filtered.append(b)

    return jsonify(filtered)


@app.route('/api/bills/<memo_id>', methods=['GET'])
def get_bill(memo_id):
    bills = read_json(data_path('bills.json'), [])
    for b in bills:
        if str(b.get('id')) == str(memo_id):
            return jsonify(_sanitize_bill_response(b))
    return jsonify({"error": "Bill not found"}), 404


def _upsert_bill_internal(bill_data):
    with file_lock:
        bills_file = data_path('bills.json')
        settings_file = data_path('settings.json')
        customers_file = data_path('customers.json')
        payments_file = data_path('payments.json')

        bills = read_json(bills_file, [])
        settings = normalize_settings(read_json(settings_file, dict(DEFAULT_SETTINGS)))
        now_ms = int(time.time() * 1000)

        linked_order_id = str(bill_data.get('linkedOrderId') or '').strip()
        incoming_id = str(bill_data.get('id') or '').strip()
        existing_idx = None
        previous_version = None
        if incoming_id:
            for i, b in enumerate(bills):
                if str(b.get('id')) == incoming_id:
                    existing_idx = i
                    previous_version = b
                    break

        clean_bill = normalize_bill_payload(bill_data, existing_bill=previous_version, now_ms=now_ms)
        memo_type = clean_bill['memoType']

        # Update memo or order counter if numeric digits >= current next
        if memo_type == 'ORDER':
            next_ord = increment_next_if_needed(settings.get('nextOrderNumber', 101), clean_bill.get('memoNumber', ''), 101)
            if next_ord != int(settings.get('nextOrderNumber') or 101):
                settings['nextOrderNumber'] = next_ord
                write_json(settings_file, settings)
        else:
            next_memo = increment_next_if_needed(settings.get('nextMemoNumber', 1001), clean_bill.get('memoNumber', ''), 1001)
            if next_memo != int(settings.get('nextMemoNumber') or 1001):
                settings['nextMemoNumber'] = next_memo
                write_json(settings_file, settings)

        if existing_idx is not None:
            bills[existing_idx] = clean_bill
        else:
            bills.insert(0, clean_bill)

        # If delivering an order alongside saving this CASH memo, mark order DELIVERED & link
        if memo_type != 'ORDER' and linked_order_id:
            for idx, b in enumerate(bills):
                if str(b.get('id')) == linked_order_id and parse_memo_type(b.get('memoType')) == 'ORDER':
                    b_copy = dict(b)
                    b_copy['orderStatus'] = 'DELIVERED'
                    b_copy['linkedMemoId'] = clean_bill['id']
                    b_copy['updatedAt'] = now_ms
                    bills[idx] = b_copy
                    break

        write_json(bills_file, bills)

        # Reconcile customer totals ONLY if customer already exists in customers.json and memoType is CASH
        if memo_type != 'ORDER':
            customers = read_json(customers_file, [])
            payments = read_json(payments_file, [])
            changed = False
            if reconcile_customer_from_memos(
                customers,
                bills,
                clean_bill.get('customerName', ''),
                clean_bill.get('customerMobile', ''),
                clean_bill.get('customerAddress', ''),
                now_ms=now_ms,
                payments=payments,
            ) is not None:
                changed = True
            if previous_version is not None and not customer_matches(
                previous_version.get('customerName', ''),
                previous_version.get('customerMobile', ''),
                clean_bill.get('customerName', ''),
                clean_bill.get('customerMobile', ''),
            ):
                if reconcile_customer_from_memos(
                    customers,
                    bills,
                    previous_version.get('customerName', ''),
                    previous_version.get('customerMobile', ''),
                    previous_version.get('customerAddress', ''),
                    now_ms=now_ms,
                    payments=payments,
                ) is not None:
                    changed = True
            if changed:
                write_json(customers_file, customers)

        return clean_bill


@app.route('/api/bills', methods=['POST'])
def save_bill():
    bill_data = request.get_json(silent=True) or {}
    saved = _upsert_bill_internal(bill_data)
    return jsonify({"success": True, "bill": saved})


@app.route('/api/bills/<memo_id>', methods=['PUT'])
def update_bill(memo_id):
    bill_data = request.get_json(silent=True) or {}
    bill_data['id'] = memo_id
    bills = read_json(data_path('bills.json'), [])
    if not any(str(b.get('id')) == str(memo_id) for b in bills):
        return jsonify({"error": "Bill not found"}), 404
    saved = _upsert_bill_internal(bill_data)
    return jsonify({"success": True, "bill": saved})


@app.route('/api/orders/<order_id>/status', methods=['POST', 'PUT'])
def update_order_status_endpoint(order_id):
    data = request.get_json(silent=True) or {}
    status = parse_order_status(data.get('orderStatus') or data.get('status'))
    now_ms = int(time.time() * 1000)
    with file_lock:
        bills_file = data_path('bills.json')
        bills = read_json(bills_file, [])
        for idx, b in enumerate(bills):
            if str(b.get('id')) == str(order_id):
                if parse_memo_type(b.get('memoType')) != 'ORDER':
                    return jsonify({"error": "Not an order memo"}), 400
                updated = dict(b)
                updated['orderStatus'] = status
                if status == 'PENDING':
                    updated['linkedMemoId'] = ''
                updated['updatedAt'] = now_ms
                bills[idx] = updated
                write_json(bills_file, bills)
                return jsonify({"success": True, "bill": updated})
    return jsonify({"error": "Order not found"}), 404


@app.route('/api/bills/<memo_id>', methods=['DELETE'])
def delete_bill(memo_id):
    now_ms = int(time.time() * 1000)
    with file_lock:
        bills_file = data_path('bills.json')
        customers_file = data_path('customers.json')
        payments_file = data_path('payments.json')
        bills = read_json(bills_file, [])
        existing_bill = None
        new_bills = []
        for b in bills:
            if str(b.get('id')) == str(memo_id) and existing_bill is None:
                existing_bill = b
            else:
                new_bills.append(b)
        if existing_bill is None:
            return jsonify({"error": "Bill not found"}), 404

        if parse_memo_type(existing_bill.get('memoType')) == 'ORDER':
            write_json(bills_file, new_bills)
            return jsonify({"success": True, "deletedId": memo_id})

        # Revert any order linked to this cash memo back to PENDING
        for idx, b in enumerate(new_bills):
            if parse_memo_type(b.get('memoType')) == 'ORDER' and str(b.get('linkedMemoId') or '') == str(memo_id):
                b_copy = dict(b)
                b_copy['orderStatus'] = 'PENDING'
                b_copy['linkedMemoId'] = ''
                b_copy['updatedAt'] = now_ms
                new_bills[idx] = b_copy
        write_json(bills_file, new_bills)

        # Remove payment allocations pointing to deleted memo (payment records remain)
        payments = read_json(payments_file, [])
        alloc_changed = False
        for p in payments:
            allocs = p.get('allocations') or []
            filtered_allocs = [a for a in allocs if str(a.get('memoId') or '') != str(memo_id)]
            if len(filtered_allocs) != len(allocs):
                p['allocations'] = filtered_allocs
                alloc_changed = True
        if alloc_changed:
            write_json(payments_file, payments)

        customers = read_json(customers_file, [])
        if reconcile_customer_from_memos(
            customers,
            new_bills,
            existing_bill.get('customerName', ''),
            existing_bill.get('customerMobile', ''),
            existing_bill.get('customerAddress', ''),
            now_ms=now_ms,
            payments=payments,
        ) is not None:
            write_json(customers_file, customers)

    return jsonify({"success": True, "deletedId": memo_id})


# =========================================================================
# BACKEND API ENDPOINTS: CUSTOMERS & LEDGER
# =========================================================================

def _read_photos_map():
    raw = read_json(data_path('customer_photos.json'), {})
    return dict(raw) if isinstance(raw, dict) else {}


def _maybe_upsert_customer_photo(cust_id, raw_b64, now_ms):
    decoded = cashmemo_photo.decode_valid_photo_b64(raw_b64)
    if decoded is None:
        return False
    canonical = cashmemo_photo.encode_base64(decoded)
    photos_file = data_path('customer_photos.json')
    photos = _read_photos_map()
    prev = photos.get(str(cust_id))
    if isinstance(prev, dict) and prev.get('photoBase64') == canonical:
        return False
    photos[str(cust_id)] = {"photoBase64": canonical, "updatedAt": int(now_ms)}
    write_json(photos_file, photos)
    return True


@app.route('/api/customer-photos', methods=['GET'])
def list_customer_photo_metas():
    photos = _read_photos_map()
    meta = {}
    for cid, entry in photos.items():
        if isinstance(entry, dict) and cashmemo_photo.decode_valid_photo_b64(entry.get('photoBase64')) is not None:
            meta[str(cid)] = int(entry.get('updatedAt') or 0)
    return jsonify({"photos": meta})


@app.route('/api/customers/<cust_id>/photo', methods=['GET'])
def get_customer_photo(cust_id):
    photos = _read_photos_map()
    entry = photos.get(str(cust_id))
    decoded = cashmemo_photo.decode_valid_photo_b64(entry.get('photoBase64')) if isinstance(entry, dict) else None
    if decoded is None:
        return jsonify({"error": "No photo"}), 404
    return jsonify({
        "customerId": str(cust_id),
        "photoBase64": cashmemo_photo.encode_base64(decoded),
        "updatedAt": int(entry.get('updatedAt') or 0),
    })


@app.route('/api/customers/<cust_id>/photo', methods=['PUT'])
def put_customer_photo(cust_id):
    data = request.get_json(silent=True) or {}
    now_ms = int(time.time() * 1000)
    with file_lock:
        customers = read_json(data_path('customers.json'), [])
        if not any(str(c.get('id')) == str(cust_id) for c in customers):
            return jsonify({"error": "Customer not found"}), 404
        decoded = cashmemo_photo.decode_valid_photo_b64(data.get('photoBase64'))
        if decoded is None:
            return jsonify({"error": "Invalid or oversized customer photo"}), 400
        photos_file = data_path('customer_photos.json')
        photos = _read_photos_map()
        photos[str(cust_id)] = {
            "photoBase64": cashmemo_photo.encode_base64(decoded),
            "updatedAt": now_ms,
        }
        write_json(photos_file, photos)
    return jsonify({"success": True, "updatedAt": now_ms})


@app.route('/api/customers/<cust_id>/photo', methods=['DELETE'])
def delete_customer_photo(cust_id):
    with file_lock:
        photos_file = data_path('customer_photos.json')
        photos = _read_photos_map()
        if str(cust_id) in photos:
            photos.pop(str(cust_id), None)
            write_json(photos_file, photos)
    return jsonify({"success": True})


@app.route('/api/customers', methods=['GET'])
def list_customers():
    customers = read_json(data_path('customers.json'), [])
    include_photos = request.args.get('includePhotos', '1').strip() != '0'
    photos = _read_photos_map() if include_photos else {}
    out = []
    for c in customers:
        row = dict(c)
        row.pop('photoBase64', None)
        if include_photos:
            entry = photos.get(str(row.get('id') or ''))
            decoded = cashmemo_photo.decode_valid_photo_b64(entry.get('photoBase64')) if isinstance(entry, dict) else None
            if decoded is not None:
                row['photoBase64'] = cashmemo_photo.encode_base64(decoded)
        out.append(row)
    out.sort(key=lambda c: int(c.get('lastTransactionAt') or 0), reverse=True)
    return jsonify(out)


@app.route('/api/customers', methods=['POST'])
def save_customer():
    data = dict(request.get_json(silent=True) or {})
    reconcile_flag = bool(data.pop('reconcile', False)) or request.args.get('reconcile') == '1'
    incoming_photo_b64 = data.pop('photoBase64', None)
    with file_lock:
        customers_file = data_path('customers.json')
        bills_file = data_path('bills.json')
        customers = read_json(customers_file, [])
        now_ms = int(time.time() * 1000)

        cust_id = str(data.get('id') or '').strip()
        existing_idx = None
        if cust_id:
            for i, c in enumerate(customers):
                if str(c.get('id')) == cust_id:
                    existing_idx = i
                    break

        if existing_idx is not None:
            old = customers[existing_idx]
            has_last_tx = 'lastTransactionAt' in data and data.get('lastTransactionAt') is not None
            last_tx_val = int(data.get('lastTransactionAt') or 0) if has_last_tx else int(old.get('lastTransactionAt') or now_ms)
            updated = {
                **old,
                **data,
                "id": cust_id,
                "name": str(data.get('name', old.get('name', ''))).strip(),
                "phoneNumber": str(data.get('phoneNumber', old.get('phoneNumber', ''))).strip(),
                "address": str(data.get('address', old.get('address', ''))).strip(),
                "createdAt": int(data.get('createdAt') or old.get('createdAt') or now_ms),
                "lastTransactionAt": last_tx_val,
            }
            updated.pop('photoBase64', None)
            bills = read_json(bills_file, [])
            payments = read_json(data_path('payments.json'), [])
            reconcile_matched_customer(updated, bills, updated['name'], updated['phoneNumber'], updated['address'], now_ms=now_ms, payments=payments)
            customers[existing_idx] = updated
            write_json(customers_file, customers)
            _maybe_upsert_customer_photo(cust_id, incoming_photo_b64, now_ms)
            return jsonify({"success": True, "customer": updated})

        # New customer (or synced from phone with existing phone-side ID)
        new_id_val = cust_id or new_id('cust')
        clean_name = str(data.get('name') or '').strip()
        clean_phone = str(data.get('phoneNumber') or '').strip()
        clean_addr = str(data.get('address') or '').strip()
        if not clean_name and clean_phone:
            clean_name = f"Customer ({clean_phone})"

        incoming_created = int(data.get('createdAt') or 0)
        has_last_tx = 'lastTransactionAt' in data and data.get('lastTransactionAt') is not None
        last_tx_val = int(data.get('lastTransactionAt') or 0) if has_last_tx else now_ms
        new_c = {
            "id": new_id_val,
            "name": clean_name,
            "phoneNumber": clean_phone,
            "address": clean_addr,
            "outstandingBalance": round2(float(data.get('outstandingBalance') or 0.0)),
            "totalPurchased": round2(float(data.get('totalPurchased') or 0.0)),
            "totalPaid": round2(float(data.get('totalPaid') or 0.0)),
            "lastPromiseNote": str(data.get('lastPromiseNote') or 'Fully Paid').strip() or 'Fully Paid',
            "lastTransactionAt": last_tx_val,
            "createdAt": incoming_created if incoming_created > 0 else now_ms,
        }
        bills = read_json(bills_file, [])
        payments = read_json(data_path('payments.json'), [])
        reconcile_matched_customer(new_c, bills, clean_name, clean_phone, clean_addr, now_ms=now_ms, payments=payments)

        customers.append(new_c)
        write_json(customers_file, customers)
        _maybe_upsert_customer_photo(new_id_val, incoming_photo_b64, now_ms)
        return jsonify({"success": True, "customer": new_c})


def _later_paid_map(payments):
    totals = {}
    for p in payments:
        for a in (p.get('allocations') or []):
            mid = str(a.get('memoId') or '').strip()
            if not mid:
                continue
            totals[mid] = round2(totals.get(mid, 0.0) + float(a.get('amount') or 0.0))
    return totals


def _normalize_payment_payload(data, existing=None, now_ms=None):
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    pay_id = str(data.get('id') or (existing or {}).get('id') or '').strip()
    if not pay_id:
        pay_id = new_id('pay')
    created_at = int(data.get('createdAt') or (existing or {}).get('createdAt') or now_ms)
    raw_allocs = data.get('allocations') if isinstance(data.get('allocations'), list) else []
    clean_allocs = []
    for idx, a in enumerate(raw_allocs):
        if a is None:
            continue
        if not isinstance(a, dict):
            raise ValueError(f"Malformed payment allocation at index {idx}")
        memo_id = str(a.get('memoId') or '').strip()
        amt = round2(max(0.0, float(a.get('amount') or 0.0)))
        if not memo_id or amt <= 0.009:
            continue
        alloc_id = str(a.get('id') or '').strip() or new_alloc_id()
        clean_allocs.append({
            "id": alloc_id,
            "paymentId": pay_id,
            "memoId": memo_id,
            "amount": amt,
        })
    return {
        "id": pay_id,
        "customerId": str(data.get('customerId') or '').strip(),
        "customerName": str(data.get('customerName') or '').strip(),
        "customerMobile": str(data.get('customerMobile') or '').strip(),
        "amount": round2(max(0.0, float(data.get('amount') or 0.0))),
        "method": str(data.get('method') or 'Cash').strip() or 'Cash',
        "note": str(data.get('note') or '').strip(),
        "date": str(data.get('date') or '').strip() or today_dd_mm_yyyy(),
        "createdAt": created_at,
        "allocations": clean_allocs,
    }


def _reconcile_payment_customer(customers, bills, payments, payment_obj, now_ms=None):
    cust_id = str(payment_obj.get('customerId') or '').strip()
    matched = None
    if cust_id:
        matched = next((c for c in customers if str(c.get('id') or '') == cust_id), None)
    if matched is None:
        matched = find_matching_customer(
            customers, payment_obj.get('customerName', ''), payment_obj.get('customerMobile', '')
        )
    if matched is None:
        return None
    return reconcile_matched_customer(
        matched,
        bills,
        matched.get('name', ''),
        matched.get('phoneNumber', ''),
        matched.get('address', ''),
        now_ms=now_ms,
        payments=payments,
    )


@app.route('/api/payments', methods=['GET'])
def list_payments():
    payments = read_json(data_path('payments.json'), [])
    payments.sort(key=lambda p: int(p.get('createdAt') or 0), reverse=True)
    return jsonify(payments)


@app.route('/api/payments', methods=['POST'])
def save_payment():
    data = dict(request.get_json(silent=True) or {})
    now_ms = int(time.time() * 1000)
    with file_lock:
        payments_file = data_path('payments.json')
        customers_file = data_path('customers.json')
        bills_file = data_path('bills.json')
        payments = read_json(payments_file, [])
        customers = read_json(customers_file, [])
        bills = read_json(bills_file, [])

        pay_id = str(data.get('id') or '').strip()
        existing_idx = next((i for i, p in enumerate(payments) if pay_id and str(p.get('id')) == pay_id), None)
        existing = payments[existing_idx] if existing_idx is not None else None
        entity = _normalize_payment_payload(data, existing=existing, now_ms=now_ms)
        if entity['amount'] <= 0.009:
            return jsonify({"error": "Payment amount must be greater than zero"}), 400

        if existing_idx is not None:
            payments[existing_idx] = entity
        else:
            payments.insert(0, entity)
        write_json(payments_file, payments)

        reconciled = _reconcile_payment_customer(customers, bills, payments, entity, now_ms=now_ms)
        if existing is not None and (
            str(existing.get('customerId') or '') != entity['customerId']
            or not customer_matches(
                existing.get('customerName', ''), existing.get('customerMobile', ''),
                entity['customerName'], entity['customerMobile'],
            )
        ):
            _reconcile_payment_customer(customers, bills, payments, existing, now_ms=now_ms)
        write_json(customers_file, customers)
    return jsonify({"success": True, "payment": entity, "customer": reconciled})


@app.route('/api/payments/<pay_id>', methods=['DELETE'])
def delete_payment(pay_id):
    now_ms = int(time.time() * 1000)
    with file_lock:
        payments_file = data_path('payments.json')
        customers_file = data_path('customers.json')
        bills_file = data_path('bills.json')
        payments = read_json(payments_file, [])
        existing = next((p for p in payments if str(p.get('id')) == str(pay_id)), None)
        if existing is None:
            return jsonify({"success": True, "deleted": False, "deletedId": pay_id})

        new_payments = [p for p in payments if str(p.get('id')) != str(pay_id)]
        write_json(payments_file, new_payments)

        customers = read_json(customers_file, [])
        bills = read_json(bills_file, [])
        reconciled = _reconcile_payment_customer(customers, bills, new_payments, existing, now_ms=now_ms)
        if reconciled is not None:
            write_json(customers_file, customers)
    return jsonify({"success": True, "deleted": True, "deletedId": pay_id, "customer": reconciled})


def _receive_payment_internal(cust_id, data):
    now_ms = int(time.time() * 1000)
    raw_pid = str(data.get('paymentId') or '').strip()
    pay_id = raw_pid or f"pay_{now_ms}_{new_hex8()[:6]}"

    with file_lock:
        customers_file = data_path('customers.json')
        bills_file = data_path('bills.json')
        payments_file = data_path('payments.json')
        customers = read_json(customers_file, [])
        bills = read_json(bills_file, [])
        payments = read_json(payments_file, [])

        cust = next((c for c in customers if str(c.get('id')) == str(cust_id)), None)
        if cust is None:
            return jsonify({"error": "Customer not found"}), 404

        existing_payment = next((p for p in payments if str(p.get('id')) == pay_id), None)
        if existing_payment is not None:
            return jsonify({
                "success": True,
                "payment": existing_payment,
                "customer": cust,
                "alreadyApplied": True,
            }), 200

        try:
            raw_amt = float(data.get('amount') if data.get('amount') is not None else 0.0)
        except (TypeError, ValueError):
            raw_amt = 0.0
        amount_paid = round2(max(0.0, raw_amt))
        if amount_paid <= 0.009:
            return jsonify({"error": "Payment amount must be greater than zero"}), 400

        note = str(data['note'] if 'note' in data else (data.get('promiseNote') or '')).strip()
        method = str(data.get('method') or 'Cash').strip() or 'Cash'
        pay_date = str(data.get('date') or '').strip() or today_dd_mm_yyyy()
        selected_ids = (
            set(str(x) for x in data['selectedMemoIds'])
            if isinstance(data.get('selectedMemoIds'), list)
            else None
        )

        cash_bills = [b for b in bills if parse_memo_type(b.get('memoType')) != 'ORDER']
        bills_with_lp = cashmemo_ledger.attach_later_paid(cash_bills, payments)
        customer_memos = cashmemo_ledger.filter_bills_for_customer(cust, bills_with_lp)
        open_bills = cashmemo_ledger.find_open_bills(customer_memos)
        target_bills = (
            [b for b in open_bills if str(b.get('id')) in selected_ids]
            if selected_ids is not None
            else open_bills
        )
        alloc_result = cashmemo_ledger.allocate(target_bills, amount_paid)

        new_payment = {
            "id": pay_id,
            "customerId": cust['id'],
            "customerName": cust.get('name', ''),
            "customerMobile": cust.get('phoneNumber', ''),
            "amount": amount_paid,
            "method": method,
            "note": note,
            "date": pay_date,
            "createdAt": now_ms,
            "allocations": [
                {
                    "id": f"alloc_{now_ms}_{idx}_{new_hex8()[:6]}",
                    "paymentId": pay_id,
                    "memoId": share['memoId'],
                    "amount": share['amount'],
                }
                for idx, share in enumerate(alloc_result['allocations'])
            ],
        }
        payments.insert(0, new_payment)
        write_json(payments_file, payments)

        reconcile_matched_customer(
            cust, bills, cust.get('name', ''), cust.get('phoneNumber', ''), cust.get('address', ''),
            now_ms=now_ms, payments=payments,
        )
        write_json(customers_file, customers)
        return jsonify({"success": True, "customer": cust, "payment": new_payment}), 200


@app.route('/api/customers/<cust_id>/receive-payment', methods=['POST'])
def receive_customer_payment(cust_id):
    data = request.get_json(silent=True) or {}
    return _receive_payment_internal(cust_id, data)


@app.route('/api/customers/<cust_id>/pay', methods=['POST'])
def record_customer_payment(cust_id):
    data = dict(request.get_json(silent=True) or {})
    if 'method' not in data:
        data['method'] = 'Cash'
    return _receive_payment_internal(cust_id, data)


@app.route('/api/customers/<cust_id>', methods=['DELETE'])
def delete_customer(cust_id):
    with file_lock:
        customers_file = data_path('customers.json')
        customers = read_json(customers_file, [])
        new_list = [c for c in customers if str(c.get('id')) != str(cust_id)]
        write_json(customers_file, new_list)
        photos_file = data_path('customer_photos.json')
        photos = _read_photos_map()
        if str(cust_id) in photos:
            photos.pop(str(cust_id), None)
            write_json(photos_file, photos)
    return jsonify({"success": True, "deletedId": cust_id})


@app.route('/api/customers/recalculate', methods=['POST'])
def recalculate_all_customers_endpoint():
    with file_lock:
        customers_file = data_path('customers.json')
        bills_file = data_path('bills.json')
        payments_file = data_path('payments.json')
        customers = read_json(customers_file, [])
        bills = read_json(bills_file, [])
        payments = read_json(payments_file, [])
        reconcile_all_customers(customers, bills, payments=payments)
        write_json(customers_file, customers)
        customers.sort(key=lambda c: int(c.get('lastTransactionAt') or 0), reverse=True)
    return jsonify({"success": True, "customers": customers, "count": len(customers)})


@app.route('/api/customers/<cust_id>/recalculate', methods=['POST'])
def recalculate_single_customer_endpoint(cust_id):
    with file_lock:
        customers_file = data_path('customers.json')
        bills_file = data_path('bills.json')
        payments_file = data_path('payments.json')
        customers = read_json(customers_file, [])
        bills = read_json(bills_file, [])
        payments = read_json(payments_file, [])
        for c in customers:
            if str(c.get('id')) == str(cust_id):
                reconcile_matched_customer(
                    c, bills, c.get('name', ''), c.get('phoneNumber', ''), c.get('address', ''), payments=payments
                )
                write_json(customers_file, customers)
                return jsonify({"success": True, "customer": c})
    return jsonify({"error": "Customer not found"}), 404


# =========================================================================
# BACKEND API ENDPOINTS: NOTES & TO-DO
# =========================================================================

def _normalize_note_payload(data, existing=None, now_ms=None):
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    note_id = str(data.get('id') or (existing or {}).get('id') or '').strip()
    if not note_id:
        note_id = new_id('note')
    created_at = int(data.get('createdAt') or (existing or {}).get('createdAt') or now_ms)
    updated_at = int(data.get('updatedAt') or 0) or now_ms
    return {
        "id": note_id,
        "title": str(data.get('title') or '').strip(),
        "body": str(data.get('body') or '').rstrip(),
        "customerId": str(data.get('customerId') or '').strip(),
        "customerName": str(data.get('customerName') or '').strip(),
        "isPinned": bool(data.get('isPinned', False)),
        "createdAt": created_at,
        "updatedAt": updated_at,
    }


def _normalize_todo_payload(data, existing=None, now_ms=None):
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    todo_id = str(data.get('id') or (existing or {}).get('id') or '').strip()
    if not todo_id:
        todo_id = new_id('todo')
    created_at = int(data.get('createdAt') or (existing or {}).get('createdAt') or now_ms)
    updated_at = int(data.get('updatedAt') or 0) or now_ms
    is_done = bool(data.get('isDone', False))
    done_at = int(data.get('doneAt') or 0) if is_done else 0
    return {
        "id": todo_id,
        "title": str(data.get('title') or '').strip(),
        "dueDate": str(data.get('dueDate') or '').strip(),
        "priority": parse_todo_priority(data.get('priority')),
        "customerId": str(data.get('customerId') or '').strip(),
        "customerName": str(data.get('customerName') or '').strip(),
        "isDone": is_done,
        "doneAt": done_at,
        "createdAt": created_at,
        "updatedAt": updated_at,
    }


@app.route('/api/notes', methods=['GET'])
def list_notes():
    notes = read_json(data_path('notes.json'), [])
    notes.sort(key=lambda n: (bool(n.get('isPinned')), int(n.get('updatedAt') or 0)), reverse=True)
    return jsonify(notes)


@app.route('/api/notes', methods=['POST'])
def save_note():
    data = dict(request.get_json(silent=True) or {})
    now_ms = int(time.time() * 1000)
    with file_lock:
        notes_file = data_path('notes.json')
        notes = read_json(notes_file, [])
        note_id = str(data.get('id') or '').strip()
        existing_idx = next((i for i, n in enumerate(notes) if note_id and str(n.get('id')) == note_id), None)
        existing = notes[existing_idx] if existing_idx is not None else None
        entity = _normalize_note_payload(data, existing=existing, now_ms=now_ms)
        if existing_idx is not None:
            notes[existing_idx] = entity
        else:
            notes.insert(0, entity)
        write_json(notes_file, notes)
    return jsonify({"success": True, "note": entity})


@app.route('/api/notes/<note_id>', methods=['DELETE'])
def delete_note(note_id):
    with file_lock:
        notes_file = data_path('notes.json')
        notes = read_json(notes_file, [])
        write_json(notes_file, [n for n in notes if str(n.get('id')) != str(note_id)])
    return jsonify({"success": True, "deletedId": note_id})


@app.route('/api/todos', methods=['GET'])
def list_todos():
    todos = read_json(data_path('todos.json'), [])
    return jsonify(todos)


@app.route('/api/todos', methods=['POST'])
def save_todo():
    data = dict(request.get_json(silent=True) or {})
    now_ms = int(time.time() * 1000)
    with file_lock:
        todos_file = data_path('todos.json')
        todos = read_json(todos_file, [])
        todo_id = str(data.get('id') or '').strip()
        existing_idx = next((i for i, t in enumerate(todos) if todo_id and str(t.get('id')) == todo_id), None)
        existing = todos[existing_idx] if existing_idx is not None else None
        entity = _normalize_todo_payload(data, existing=existing, now_ms=now_ms)
        if existing_idx is not None:
            todos[existing_idx] = entity
        else:
            todos.insert(0, entity)
        write_json(todos_file, todos)
    return jsonify({"success": True, "todo": entity})


@app.route('/api/todos/<todo_id>', methods=['DELETE'])
def delete_todo(todo_id):
    with file_lock:
        todos_file = data_path('todos.json')
        todos = read_json(todos_file, [])
        write_json(todos_file, [t for t in todos if str(t.get('id')) != str(todo_id)])
    return jsonify({"success": True, "deletedId": todo_id})


# =========================================================================
# BACKEND API ENDPOINTS: PLANT RATE CATALOG
# =========================================================================

@app.route('/api/rates', methods=['GET'])
def list_rates():
    rates = read_json(data_path('rates.json'), [])
    return jsonify(rates)


@app.route('/api/rates', methods=['POST'])
def save_rate():
    data = dict(request.get_json(silent=True) or {})
    with file_lock:
        rates_file = data_path('rates.json')
        rates = read_json(rates_file, [])
        rate_id = str(data.get('id') or '').strip()
        now_ms = int(time.time() * 1000)
        incoming_updated = int(data.get('updatedAt') or 0)
        updated_at = incoming_updated if incoming_updated > 0 else now_ms

        if rate_id:
            for i, r in enumerate(rates):
                if str(r.get('id')) == rate_id:
                    merged = {
                        **r,
                        **data,
                        "id": rate_id,
                        "name": str(data.get('name', r.get('name', ''))).strip(),
                        "category": str(data.get('category', r.get('category', ''))).strip(),
                        "retailPrice": round2(float(data.get('retailPrice', r.get('retailPrice', 0)) or 0)),
                        "wholesalePrice": round2(float(data.get('wholesalePrice', r.get('wholesalePrice', 0)) or 0)),
                        "updatedAt": updated_at,
                    }
                    rates[i] = merged
                    write_json(rates_file, rates)
                    return jsonify({"success": True, "rate": merged})

        new_rate = {
            "id": rate_id or new_id('pr'),
            "name": str(data.get('name') or '').strip(),
            "category": str(data.get('category') or '').strip(),
            "retailPrice": round2(float(data.get('retailPrice') or 0.0)),
            "wholesalePrice": round2(float(data.get('wholesalePrice') or 0.0)),
            "updatedAt": updated_at,
        }
        rates.append(new_rate)
        write_json(rates_file, rates)
        return jsonify({"success": True, "rate": new_rate})


@app.route('/api/rates/<rate_id>', methods=['DELETE'])
def delete_rate(rate_id):
    with file_lock:
        rates_file = data_path('rates.json')
        rates = read_json(rates_file, [])
        new_rates = [r for r in rates if str(r.get('id')) != str(rate_id)]
        write_json(rates_file, new_rates)
    return jsonify({"success": True, "deletedId": rate_id})


@app.route('/api/rates/import', methods=['POST'])
def import_rates():
    """Import plant rates with PlantNameMatcher and policy (ADD_NEW_AND_UPDATE_EXISTING | ADD_NEW_ONLY | REPLACE_ALL)."""
    data = request.get_json(silent=True) or {}
    entries = data.get('rates') if isinstance(data.get('rates'), list) else []
    policy = str(data.get('policy') or 'ADD_NEW_AND_UPDATE_EXISTING').strip().upper()
    now_ms = int(time.time() * 1000)

    clean_entries = []
    for raw in entries:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get('name') or '').strip()
        if not name:
            continue
        retail = round2(max(0.0, float(raw.get('retailPrice') or 0.0)))
        wholesale = round2(max(0.0, float(raw.get('wholesalePrice') or 0.0)))
        if retail <= 0 and wholesale <= 0:
            continue
        clean_entries.append({
            "id": str(raw.get('id') or '').strip(),
            "name": name,
            "category": str(raw.get('category') or '').strip(),
            "retailPrice": retail,
            "wholesalePrice": wholesale,
        })

    with file_lock:
        rates_file = data_path('rates.json')
        existing = read_json(rates_file, [])
        added = 0
        updated = 0
        unchanged = 0

        if policy == 'REPLACE_ALL':
            result_rates = []
            for idx, entry in enumerate(clean_entries):
                result_rates.append({
                    "id": entry["id"] or new_id('pr'),
                    "name": entry["name"],
                    "category": entry["category"],
                    "retailPrice": entry["retailPrice"],
                    "wholesalePrice": entry["wholesalePrice"],
                    "updatedAt": now_ms,
                })
                added += 1
            write_json(rates_file, result_rates)
            return jsonify({
                "success": True,
                "added": added,
                "updated": 0,
                "unchanged": 0,
                "rates": result_rates,
            })

        result_rates = list(existing)
        for idx, entry in enumerate(clean_entries):
            match_idx = None
            for i, cur in enumerate(result_rates):
                if plant_names_match(cur.get('name', ''), entry['name']):
                    match_idx = i
                    break

            if match_idx is not None:
                if policy == 'ADD_NEW_ONLY':
                    unchanged += 1
                    continue
                cur = result_rates[match_idx]
                same_cat = (entry['category'] or cur.get('category', '')) == cur.get('category', '')
                same_ret = abs(float(cur.get('retailPrice') or 0) - entry['retailPrice']) <= 0.009
                same_wh = abs(float(cur.get('wholesalePrice') or 0) - entry['wholesalePrice']) <= 0.009
                same_name = cur.get('name', '') == entry['name']
                if same_name and same_cat and same_ret and same_wh:
                    unchanged += 1
                    continue
                result_rates[match_idx] = {
                    **cur,
                    "name": entry['name'],
                    "category": entry['category'] or cur.get('category', ''),
                    "retailPrice": entry['retailPrice'],
                    "wholesalePrice": entry['wholesalePrice'],
                    "updatedAt": now_ms,
                }
                updated += 1
            else:
                result_rates.append({
                    "id": entry["id"] or new_id('pr'),
                    "name": entry["name"],
                    "category": entry["category"],
                    "retailPrice": entry["retailPrice"],
                    "wholesalePrice": entry["wholesalePrice"],
                    "updatedAt": now_ms,
                })
                added += 1

        write_json(rates_file, result_rates)
        return jsonify({
            "success": True,
            "added": added,
            "updated": updated,
            "unchanged": unchanged,
            "rates": result_rates,
        })


# =========================================================================
# BACKEND API ENDPOINTS: BACKUP & RESTORE
# =========================================================================

@app.route('/api/backup', methods=['GET'])
def get_backup():
    settings = normalize_settings(read_json(data_path('settings.json'), dict(DEFAULT_SETTINGS)))
    bills = [_sanitize_bill_response(b) for b in read_json(data_path('bills.json'), [])]
    payments = read_json(data_path('payments.json'), [])
    notes = read_json(data_path('notes.json'), [])
    todos = read_json(data_path('todos.json'), [])
    photos = _read_photos_map()
    customers_out = []
    for c in read_json(data_path('customers.json'), []):
        row = dict(c)
        row.pop('photoBase64', None)
        entry = photos.get(str(row.get('id') or ''))
        decoded = cashmemo_photo.decode_valid_photo_b64(entry.get('photoBase64')) if isinstance(entry, dict) else None
        if decoded is not None:
            row['photoBase64'] = cashmemo_photo.encode_base64(decoded)
        customers_out.append(row)
    payload = {
        "version": 7,
        "appName": "Cashmemo_Web",
        "exportDate": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "settings": settings,
        "bills": bills,
        "customers": customers_out,
        "rates": read_json(data_path('rates.json'), []),
        "payments": payments,
        "notes": notes,
        "todos": todos,
    }
    return jsonify(payload)


def _merge_by_id(existing_list, incoming_list, ts_field='updatedAt'):
    by_id = {}
    order = []
    for item in existing_list:
        item_id = str(item.get('id') or '').strip() if isinstance(item, dict) else ''
        if item_id:
            by_id[item_id] = item
            order.append(item_id)
    added = 0
    updated = 0
    for inc in incoming_list:
        if not isinstance(inc, dict):
            continue
        inc_id = str(inc.get('id') or '').strip()
        if not inc_id:
            continue
        if inc_id not in by_id:
            by_id[inc_id] = inc
            order.append(inc_id)
            added += 1
        else:
            existing_ts = int(by_id[inc_id].get(ts_field) or 0)
            inc_ts = int(inc.get(ts_field) or 0)
            if inc_ts > existing_ts:
                by_id[inc_id] = inc
                updated += 1
    return [by_id[i] for i in order], added, updated


def _memo_digits_int(memo_number):
    digits = ''.join(ch for ch in str(memo_number or '') if ch.isdigit())
    return int(digits) if digits else 0


def _write_bundle_atomically(file_data_map):
    """Stage all JSON writes to temp files and atomically swap; rollback previous bytes on failure."""
    tid = threading.get_ident()
    staged = []
    prev_bytes = {}
    for target_path in file_data_map:
        if os.path.exists(target_path):
            with open(target_path, 'rb') as pf:
                prev_bytes[target_path] = pf.read()
        else:
            prev_bytes[target_path] = None
    try:
        serialized = [
            (path, json.dumps(payload, ensure_ascii=False, indent=2))
            for path, payload in file_data_map.items()
        ]
        for target_path, text in serialized:
            parent = os.path.dirname(target_path)
            if parent:
                os.makedirs(parent, exist_ok=True)
            tmp_path = f"{target_path}.tmp.{tid}"
            with open(tmp_path, 'w', encoding='utf-8') as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
            staged.append((tmp_path, target_path))
        for tmp_path, target_path in staged:
            os.replace(tmp_path, target_path)
    except Exception:
        for tmp_path, _ in staged:
            try:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
            except Exception:
                pass
        for target_path, raw in prev_bytes.items():
            try:
                if raw is None:
                    if os.path.exists(target_path):
                        os.remove(target_path)
                else:
                    rollback_tmp = f"{target_path}.rb.{tid}"
                    with open(rollback_tmp, 'wb') as rf:
                        rf.write(raw)
                        rf.flush()
                        os.fsync(rf.fileno())
                    os.replace(rollback_tmp, target_path)
            except Exception:
                pass
        raise


def _validate_and_normalize_backup(raw_body, now_ms):
    if not raw_body or not raw_body.strip():
        raise ValueError("Backup file is empty")
    try:
        data = json.loads(raw_body)
    except Exception:
        raise ValueError("Invalid backup JSON format")
    if not isinstance(data, dict):
        raise ValueError("Invalid backup JSON: expected a JSON object")

    known_sections = ("settings", "bills", "customers", "rates", "payments", "notes", "todos")
    if not any(k in data for k in known_sections):
        raise ValueError("Unrecognized backup file: missing data sections")

    for arr_key in ('bills', 'memos', 'customers', 'rates', 'payments', 'notes', 'todos'):
        if arr_key in data and data[arr_key] is not None and not isinstance(data[arr_key], list):
            raise ValueError(f"Invalid backup field '{arr_key}': expected list")

    incoming_settings = data.get('settings') or data.get('businessProfile')
    if incoming_settings is not None and not isinstance(incoming_settings, dict):
        raise ValueError("Invalid backup field 'settings': expected object")

    def clean_dict_list(arr, label):
        if arr is None:
            return None
        out = []
        for idx, elem in enumerate(arr):
            if elem is None:
                continue
            if not isinstance(elem, dict):
                raise ValueError(f"Invalid backup entry in '{label}' at index {idx}: expected object")
            out.append(elem)
        return out

    def check_finite(val, field_name):
        if val is None or isinstance(val, bool):
            return 0.0
        f = float(val)
        if not math.isfinite(f):
            raise ValueError(f"Non-finite number in '{field_name}'")
        return f

    raw_bills = data.get('bills') if isinstance(data.get('bills'), list) else (
        data.get('memos') if isinstance(data.get('memos'), list) else None
    )
    bills_dicts = clean_dict_list(raw_bills, 'bills')
    incoming_bills = None
    if bills_dicts is not None:
        incoming_bills = []
        for b in bills_dicts:
            for nf in ('subtotal', 'discount', 'taxPercentage', 'taxAmount', 'previousDues', 'grandTotal', 'paidAmount', 'balanceDue'):
                if nf in b and b[nf] is not None:
                    check_finite(b[nf], f'bills.{nf}')
            if isinstance(b.get('items'), list):
                for it in b['items']:
                    if isinstance(it, dict):
                        for inf in ('quantity', 'qty', 'rate', 'amount'):
                            if inf in it and it[inf] is not None:
                                check_finite(it[inf], f'bills.items.{inf}')
            incoming_bills.append(normalize_bill_payload(b, now_ms=now_ms))

    cust_dicts = clean_dict_list(data.get('customers'), 'customers')
    incoming_customers = None
    extracted_photos = {}
    if cust_dicts is not None:
        incoming_customers = []
        for c in cust_dicts:
            c_copy = dict(c)
            raw_b64 = c_copy.pop('photoBase64', None)
            if not str(c_copy.get('id') or '').strip():
                c_copy['id'] = new_id('cust')
            decoded_photo = cashmemo_photo.decode_valid_photo_b64(raw_b64)
            if decoded_photo is not None:
                extracted_photos[str(c_copy['id'])] = {
                    "photoBase64": cashmemo_photo.encode_base64(decoded_photo),
                    "updatedAt": now_ms,
                }
            for nf in ('outstandingBalance', 'totalPurchased', 'totalPaid'):
                if nf in c_copy and c_copy[nf] is not None:
                    c_copy[nf] = round2(check_finite(c_copy[nf], f'customers.{nf}'))
            incoming_customers.append(c_copy)

    rate_dicts = clean_dict_list(data.get('rates'), 'rates')
    incoming_rates = None
    if rate_dicts is not None:
        incoming_rates = []
        for r in rate_dicts:
            r_copy = dict(r)
            if not str(r_copy.get('id') or '').strip():
                r_copy['id'] = new_id('pr')
            for nf in ('retailPrice', 'wholesalePrice'):
                if nf in r_copy and r_copy[nf] is not None:
                    r_copy[nf] = round2(max(0.0, check_finite(r_copy[nf], f'rates.{nf}')))
            incoming_rates.append(r_copy)

    pay_dicts = clean_dict_list(data.get('payments'), 'payments')
    incoming_payments = None
    if pay_dicts is not None:
        incoming_payments = []
        for p in pay_dicts:
            if 'amount' in p and p['amount'] is not None:
                check_finite(p['amount'], 'payments.amount')
            incoming_payments.append(_normalize_payment_payload(p, now_ms=now_ms))

    note_dicts = clean_dict_list(data.get('notes'), 'notes')
    incoming_notes = [_normalize_note_payload(n, now_ms=now_ms) for n in note_dicts] if note_dicts is not None else None

    todo_dicts = clean_dict_list(data.get('todos'), 'todos')
    incoming_todos = [_normalize_todo_payload(t, now_ms=now_ms) for t in todo_dicts] if todo_dicts is not None else None

    return {
        "settings": incoming_settings,
        "bills": incoming_bills,
        "customers": incoming_customers,
        "photos": extracted_photos,
        "rates": incoming_rates,
        "payments": incoming_payments,
        "notes": incoming_notes,
        "todos": incoming_todos,
    }


@app.route('/api/backup', methods=['POST'])
def restore_backup():
    """
    Restore/merge backup payload (v1-v7). Validates all records in memory first,
    then commits all data files atomically with snapshot rollback on failure.
    Recomputes customer ledger balances and bumps memo/order counters.
    """
    raw_body = request.get_data(as_text=True) or ''
    now_ms = int(time.time() * 1000)
    try:
        parsed = _validate_and_normalize_backup(raw_body, now_ms=now_ms)
    except (ValueError, TypeError) as err:
        return jsonify({"success": False, "error": str(err)}), 400

    mode = request.args.get('mode', 'merge').strip().lower()
    incoming_settings = parsed['settings']
    incoming_bills = parsed['bills']
    incoming_customers = parsed['customers']
    incoming_photos = parsed.get('photos') or {}
    incoming_rates = parsed['rates']
    incoming_payments = parsed['payments']
    incoming_notes = parsed['notes']
    incoming_todos = parsed['todos']

    with file_lock:
        current_settings = normalize_settings(read_json(data_path('settings.json'), dict(DEFAULT_SETTINGS)))
        counts = {
            "billsAdded": 0, "billsUpdated": 0,
            "customersAdded": 0, "customersUpdated": 0,
            "ratesAdded": 0, "ratesUpdated": 0,
            "paymentsAdded": 0, "paymentsUpdated": 0,
            "notesAdded": 0, "notesUpdated": 0,
            "todosAdded": 0, "todosUpdated": 0,
        }

        if mode == 'replace':
            bills_final = incoming_bills if incoming_bills is not None else []
            customers_final = list(incoming_customers) if incoming_customers is not None else []
            rates_final = incoming_rates if incoming_rates is not None else []
            payments_final = incoming_payments if incoming_payments is not None else []
            notes_final = incoming_notes if incoming_notes is not None else []
            todos_final = incoming_todos if incoming_todos is not None else []
            base_settings = normalize_settings({**current_settings, **incoming_settings}) if isinstance(incoming_settings, dict) else dict(current_settings)
        else:
            bills_final = read_json(data_path('bills.json'), [])
            if incoming_bills is not None:
                bills_final, counts['billsAdded'], counts['billsUpdated'] = _merge_by_id(
                    bills_final, incoming_bills, ts_field='updatedAt'
                )

            customers_final = read_json(data_path('customers.json'), [])
            if incoming_customers is not None:
                customers_final, counts['customersAdded'], counts['customersUpdated'] = _merge_by_id(
                    customers_final, incoming_customers, ts_field='lastTransactionAt'
                )

            rates_final = read_json(data_path('rates.json'), [])
            if incoming_rates is not None:
                rates_final, counts['ratesAdded'], counts['ratesUpdated'] = _merge_by_id(
                    rates_final, incoming_rates, ts_field='updatedAt'
                )

            payments_final = read_json(data_path('payments.json'), [])
            if incoming_payments is not None:
                payments_final, counts['paymentsAdded'], counts['paymentsUpdated'] = _merge_by_id(
                    payments_final, incoming_payments, ts_field='createdAt'
                )

            notes_final = read_json(data_path('notes.json'), [])
            if incoming_notes is not None:
                notes_final, counts['notesAdded'], counts['notesUpdated'] = _merge_by_id(
                    notes_final, incoming_notes, ts_field='updatedAt'
                )

            todos_final = read_json(data_path('todos.json'), [])
            if incoming_todos is not None:
                todos_final, counts['todosAdded'], counts['todosUpdated'] = _merge_by_id(
                    todos_final, incoming_todos, ts_field='updatedAt'
                )

            base_settings = normalize_settings({**current_settings, **(incoming_settings or {})})

        base_settings.pop('geminiApiKey', None)
        base_settings.pop('firebaseConfig', None)

        max_cash_imported = 0
        max_order_imported = 0
        counter_source = bills_final if mode == 'replace' else (incoming_bills if incoming_bills is not None else [])
        for b in counter_source:
            num = _memo_digits_int(b.get('memoNumber'))
            if parse_memo_type(b.get('memoType')) == 'ORDER':
                if num > max_order_imported:
                    max_order_imported = num
            else:
                if num > max_cash_imported:
                    max_cash_imported = num

        base_settings['nextMemoNumber'] = max(
            int(current_settings.get('nextMemoNumber') or 1001),
            int(base_settings.get('nextMemoNumber') or 1001),
            (max_cash_imported + 1) if max_cash_imported > 0 else 0,
        )
        base_settings['nextOrderNumber'] = max(
            int(current_settings.get('nextOrderNumber') or 101),
            int(base_settings.get('nextOrderNumber') or 101),
            (max_order_imported + 1) if max_order_imported > 0 else 0,
        )

        reconcile_all_customers(customers_final, bills_final, now_ms=now_ms, payments=payments_final)
        customers_final, _repaired_ids = cashmemo_ledger.reconcile_inconsistent_customers(
            customers_final, bills_final, payments_final
        )
        if _repaired_ids:
            print(f"[repair] {len(_repaired_ids)} customers")

        if mode == 'replace':
            create_data_snapshot(max_keep=10)
        for c in customers_final:
            c.pop('photoBase64', None)
        existing_photos = _read_photos_map()
        photos_final = {}
        for cid, entry in existing_photos.items():
            if isinstance(entry, dict) and cashmemo_photo.decode_valid_photo_b64(entry.get('photoBase64')) is not None:
                photos_final[str(cid)] = entry
        for cid, photo_entry in incoming_photos.items():
            photos_final[str(cid)] = photo_entry
        if mode == 'replace':
            valid_customer_ids = {str(c.get('id')) for c in customers_final}
            photos_final = {cid: p for cid, p in photos_final.items() if cid in valid_customer_ids}
        bundle = {
            data_path('settings.json'): base_settings,
            data_path('bills.json'): bills_final,
            data_path('customers.json'): customers_final,
            data_path('customer_photos.json'): photos_final,
            data_path('rates.json'): rates_final,
            data_path('payments.json'): payments_final,
            data_path('notes.json'): notes_final,
            data_path('todos.json'): todos_final,
        }
        try:
            _write_bundle_atomically(bundle)
        except Exception as err:
            return jsonify({"success": False, "error": f"Failed to commit backup restore: {err}"}), 500

        if mode == 'replace':
            return jsonify({"success": True, "mode": "replace", "message": "Backup replaced successfully"})
        return jsonify({"success": True, "mode": "merge", "counts": counts, "message": "Backup merged successfully"})


# =========================================================================
# SERVER STARTUP
# =========================================================================

if __name__ == '__main__':
    ensure_data_files()
    port = int(os.environ.get('PORT', 8080))
    print("==================================================")
    print(f" Cashmemo Web Server Starting on http://127.0.0.1:{port}")
    print(f" Storage Directory: {get_data_dir()}")
    print("==================================================")
    app.run(host='0.0.0.0', port=port, debug=False)
