"""Phase 15 server tests: General Notes pin/update/delete & To-Do priority/done/backup round-trip."""

import os
import sys

import pytest

WEB_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if WEB_ROOT not in sys.path:
    sys.path.insert(0, WEB_ROOT)

import app as flask_app  # noqa: E402


@pytest.fixture()
def isolated_client(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    flask_app.app.config["DATA_DIR"] = str(data_dir)
    flask_app.ensure_data_files()
    with flask_app.app.test_client() as client:
        yield client, data_dir


def test_notes_and_todos_crud_pin_done_and_backup_round_trip(isolated_client):
    client, _ = isolated_client

    # Create note, toggle pin, verify ordering/fields
    res_n = client.post(
        "/api/notes",
        json={
            "id": "note_1",
            "title": "Grafting supplies",
            "body": "Buy tape and pots  ",
            "customerId": "c1",
            "customerName": "Ashok Farm",
            "isPinned": False,
        },
    )
    assert res_n.status_code == 200
    note = res_n.get_json()["note"]
    assert note["title"] == "Grafting supplies"
    assert note["body"] == "Buy tape and pots"

    res_n_pin = client.post(
        "/api/notes",
        json={**note, "isPinned": True, "body": "Buy tape and pots"},
    )
    assert res_n_pin.status_code == 200
    assert res_n_pin.get_json()["note"]["isPinned"] is True

    # Create To-Do task, mark done, export & restore v7 backup
    res_t = client.post(
        "/api/todos",
        json={
            "id": "todo_1",
            "title": "Follow up Order #104 (Ashok Farm)",
            "dueDate": "12/12/2026",
            "priority": "high",
            "customerName": "Ashok Farm",
            "isDone": False,
        },
    )
    assert res_t.status_code == 200
    todo = res_t.get_json()["todo"]
    assert todo["priority"] == "HIGH"
    assert todo["isDone"] is False

    res_t_done = client.post(
        "/api/todos",
        json={**todo, "isDone": True, "doneAt": 1700000100000},
    )
    assert res_t_done.status_code == 200
    assert res_t_done.get_json()["todo"]["isDone"] is True
    assert res_t_done.get_json()["todo"]["doneAt"] == 1700000100000

    # Backup v7 includes both notes and todos
    backup = client.get("/api/backup").get_json()
    assert backup["version"] == 7
    assert [n["id"] for n in backup["notes"]] == ["note_1"]
    assert [t["id"] for t in backup["todos"]] == ["todo_1"]

    # Delete via API and restore from backup JSON
    assert client.delete("/api/notes/note_1").status_code == 200
    assert client.delete("/api/todos/todo_1").status_code == 200
    assert client.get("/api/notes").get_json() == []
    assert client.get("/api/todos").get_json() == []

    restore = client.post("/api/backup?mode=merge", json=backup)
    assert restore.status_code == 200
    assert [n["id"] for n in client.get("/api/notes").get_json()] == ["note_1"]
    assert [t["id"] for t in client.get("/api/todos").get_json()] == ["todo_1"]
