"""Phase 2 tests: PlantNameMatcher, /api/rates CRUD, updatedAt, and import policies."""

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
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.app.config["DATA_DIR"] = str(data_dir)
    flask_app.ensure_data_files()
    with flask_app.app.test_client() as client:
        yield client, data_dir


def test_plant_name_matcher_bilingual_and_devanagari():
    assert domain.plant_names_match("Genda (गेंदा)", "genda") is True
    assert domain.plant_names_match("Genda (गेंदा)", "गेंदा") is True
    assert domain.plant_names_match("Genda (गेंदा)", "Marigold (गेंदा)") is True
    assert domain.plant_names_match("Gulab - Red", "gulab red") is True
    assert domain.plant_names_match("Mango", "Guava") is False


def test_rates_crud_sets_updated_at(isolated_client):
    client, _ = isolated_client
    res = client.post("/api/rates", json={
        "name": "Genda (गेंदा)",
        "category": "Flower",
        "retailPrice": 25,
        "wholesalePrice": 15,
    })
    assert res.status_code == 200
    rate = res.get_json()["rate"]
    assert rate["updatedAt"] > 0
    assert rate["retailPrice"] == 25
    assert rate["wholesalePrice"] == 15

    res2 = client.post("/api/rates", json={
        "id": rate["id"],
        "name": "Genda (गेंदा)",
        "category": "Flower",
        "retailPrice": 30,
        "wholesalePrice": 18,
    })
    assert res2.status_code == 200
    updated = res2.get_json()["rate"]
    assert updated["updatedAt"] >= rate["updatedAt"]
    assert updated["retailPrice"] == 30

    all_rates = client.get("/api/rates").get_json()
    assert len(all_rates) == 1

    assert client.delete(f"/api/rates/{rate['id']}").status_code == 200
    assert client.get("/api/rates").get_json() == []


def test_rates_import_policies_and_counts(isolated_client):
    client, _ = isolated_client
    # Seed initial plant
    client.post("/api/rates", json={
        "name": "Genda (गेंदा)",
        "category": "Flower",
        "retailPrice": 30,
        "wholesalePrice": 20,
    })

    incoming = [
        {"name": "genda", "category": "Flower", "retailPrice": 30, "wholesalePrice": 20},  # unchanged match!
        {"name": "Rose (गुलाब)", "category": "Flower", "retailPrice": 50, "wholesalePrice": 35},  # new
        {"name": "Mango", "category": "Fruit", "retailPrice": 120, "wholesalePrice": 90},  # new
    ]

    # WAIT: when matched name differs ("Genda (गेंदा)" vs "genda"), ADD_NEW_AND_UPDATE_EXISTING updates name
    res1 = client.post("/api/rates/import", json={
        "rates": incoming,
        "policy": "ADD_NEW_AND_UPDATE_EXISTING",
    }).get_json()
    assert res1["added"] == 2
    assert res1["updated"] == 1
    assert res1["unchanged"] == 0
    assert len(res1["rates"]) == 3

    # Repeat same payload -> 0 added, 0 updated, 3 unchanged
    res2 = client.post("/api/rates/import", json={
        "rates": incoming,
        "policy": "ADD_NEW_AND_UPDATE_EXISTING",
    }).get_json()
    assert (res2["added"], res2["updated"], res2["unchanged"]) == (0, 0, 3)

    # ADD_NEW_ONLY ignores modified existing
    res3 = client.post("/api/rates/import", json={
        "rates": [
            {"name": "Mango", "category": "Fruit", "retailPrice": 150, "wholesalePrice": 100},
            {"name": "Neem", "category": "Tree", "retailPrice": 80, "wholesalePrice": 50},
        ],
        "policy": "ADD_NEW_ONLY",
    }).get_json()
    assert (res3["added"], res3["updated"], res3["unchanged"]) == (1, 0, 1)
    assert len(res3["rates"]) == 4

    # REPLACE_ALL replaces catalog completely
    res4 = client.post("/api/rates/import", json={
        "rates": [{"name": "Lemon", "category": "Fruit", "retailPrice": 60, "wholesalePrice": 40}],
        "policy": "REPLACE_ALL",
    }).get_json()
    assert res4["added"] == 1
    assert len(res4["rates"]) == 1
    assert res4["rates"][0]["name"] == "Lemon"
