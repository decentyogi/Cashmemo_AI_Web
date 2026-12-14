"""Phase 32 server tests: customer photo storage, API endpoints, backup round-trip, and cleanup."""

import base64
import json
import os
import sys

import pytest

WEB_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if WEB_ROOT not in sys.path:
    sys.path.insert(0, WEB_ROOT)

import app as flask_app  # noqa: E402
import cashmemo_photo as P  # noqa: E402

MIN_JPEG = bytes([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9])
MIN_PNG = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x00])
MIN_JPEG_B64 = base64.b64encode(MIN_JPEG).decode("ascii")
MIN_PNG_B64 = base64.b64encode(MIN_PNG).decode("ascii")


@pytest.fixture()
def isolated_client(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.create_app(str(data_dir))
    with flask_app.app.test_client() as client:
        yield client, data_dir


def test_customer_photo_endpoints_and_validation(isolated_client):
    client, data_dir = isolated_client
    cust = client.post("/api/customers", json={"id": "c_pic", "name": "Ravi", "phoneNumber": "9876500001"}).get_json()["customer"]
    assert client.get(f"/api/customers/{cust['id']}/photo").status_code == 404

    # Missing customer -> 404
    assert client.put("/api/customers/unknown_c/photo", json={"photoBase64": MIN_JPEG_B64}).status_code == 404

    # Invalid payloads -> 400 and nothing stored
    oversized = bytes([0xFF, 0xD8, 0xFF, 0xE0]) + b"A" * (P.MAX_PHOTO_BYTES + 1 - 4)
    for bad in ("not base64!!!", base64.b64encode(b"plain text").decode("ascii"), base64.b64encode(oversized).decode("ascii"), ""):
        res = client.put(f"/api/customers/{cust['id']}/photo", json={"photoBase64": bad})
        assert res.status_code == 400
    assert client.get("/api/customer-photos").get_json() == {"photos": {}}

    # PUT valid JPEG -> GET meta, bytes, and customers default vs includePhotos=0
    put_res = client.put(f"/api/customers/{cust['id']}/photo", json={"photoBase64": MIN_JPEG_B64})
    assert put_res.status_code == 200
    ts = put_res.get_json()["updatedAt"]
    assert ts > 0

    assert client.get("/api/customer-photos").get_json() == {"photos": {"c_pic": ts}}
    got = client.get("/api/customers/c_pic/photo").get_json()
    assert got == {"customerId": "c_pic", "photoBase64": MIN_JPEG_B64, "updatedAt": ts}

    # customers.json never contains photoBase64
    raw_custs = json.loads((data_dir / "customers.json").read_text(encoding="utf-8"))
    assert "photoBase64" not in raw_custs[0]

    # GET /api/customers attaches photoBase64 by default; includePhotos=0 omits it
    with_photo = client.get("/api/customers").get_json()[0]
    assert with_photo["photoBase64"] == MIN_JPEG_B64
    without_photo = client.get("/api/customers?includePhotos=0").get_json()[0]
    assert "photoBase64" not in without_photo

    # POST /api/customers without photoBase64 or with identical photo leaves photo untouched
    assert client.post("/api/customers", json={"id": "c_pic", "name": "Ravi Updated"}).status_code == 200
    assert client.get("/api/customer-photos").get_json()["photos"]["c_pic"] == ts
    assert client.post("/api/customers", json={"id": "c_pic", "name": "Ravi Updated", "photoBase64": MIN_JPEG_B64}).status_code == 200
    assert client.get("/api/customer-photos").get_json()["photos"]["c_pic"] == ts

    # POST /api/customers with invalid photo leaves existing photo untouched
    assert client.post("/api/customers", json={"id": "c_pic", "photoBase64": "corrupt"}).status_code == 200
    assert client.get("/api/customers/c_pic/photo").get_json()["photoBase64"] == MIN_JPEG_B64

    # POST /api/customers with new valid PNG updates photo, stripped from customers.json
    assert client.post("/api/customers", json={"id": "c_pic", "photoBase64": MIN_PNG_B64}).status_code == 200
    assert client.get("/api/customers/c_pic/photo").get_json()["photoBase64"] == MIN_PNG_B64
    assert "photoBase64" not in json.loads((data_dir / "customers.json").read_text(encoding="utf-8"))[0]

    # Recalculate keeps photo
    assert client.post("/api/customers/recalculate").status_code == 200
    assert client.post("/api/customers/c_pic/recalculate").status_code == 200
    assert client.get("/api/customers/c_pic/photo").status_code == 200

    # DELETE photo is idempotent
    assert client.delete("/api/customers/c_pic/photo").status_code == 200
    assert client.get("/api/customers/c_pic/photo").status_code == 404
    assert client.delete("/api/customers/c_pic/photo").status_code == 200


def test_backup_photos_orphan_cleanup_and_delete_cascade(isolated_client):
    client, data_dir = isolated_client
    client.post("/api/customers", json={"id": "c1", "name": "Keep Photo"})
    client.post("/api/customers", json={"id": "c2", "name": "Drop Orphan"})
    assert client.put("/api/customers/c1/photo", json={"photoBase64": MIN_JPEG_B64}).status_code == 200
    assert client.put("/api/customers/c2/photo", json={"photoBase64": MIN_PNG_B64}).status_code == 200

    exported = client.get("/api/backup").get_json()
    by_id = {c["id"]: c for c in exported["customers"]}
    assert by_id["c1"]["photoBase64"] == MIN_JPEG_B64
    assert by_id["c2"]["photoBase64"] == MIN_PNG_B64

    # Deleting c2 also deletes c2's photo
    assert client.delete("/api/customers/c2").status_code == 200
    assert client.get("/api/customers/c2/photo").status_code == 404

    # Legacy backup WITHOUT photoBase64 in replace mode preserves c1's existing photo, drops deleted orphan
    assert client.post("/api/customers", json={"id": "c3", "name": "Soon Removed"}).status_code == 200
    assert client.put("/api/customers/c3/photo", json={"photoBase64": MIN_PNG_B64}).status_code == 200
    legacy_payload = {
        "version": 6,
        "customers": [{"id": "c1", "name": "Keep Photo"}],
        "bills": [],
        "rates": [],
    }
    assert client.post("/api/backup?mode=replace", json=legacy_payload).status_code == 200
    assert client.get("/api/customers/c1/photo").status_code == 200
    assert client.get("/api/customers/c3/photo").status_code == 404

    # Snapshot created on replace contains customer_photos.json
    snaps = sorted((data_dir / "snapshots").iterdir())
    assert len(snaps) == 1
    assert (snaps[0] / "customer_photos.json").exists()

    # Delete photo then restore full exported backup -> photo comes back
    assert client.delete("/api/customers/c1/photo").status_code == 200
    assert client.get("/api/customers/c1/photo").status_code == 404
    assert client.post("/api/backup?mode=replace", json=exported).status_code == 200
    assert client.get("/api/customers/c1/photo").get_json()["photoBase64"] == MIN_JPEG_B64
    assert client.get("/api/customers/c2/photo").get_json()["photoBase64"] == MIN_PNG_B64
