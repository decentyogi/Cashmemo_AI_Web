"""pytest tests/test_photo.py — same vectors as tests/js/customerPhoto.test.mjs"""
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)
import cashmemo_photo as P  # noqa: E402

with open(os.path.join(ROOT, "tests", "fixtures", "photo_vectors.json")) as fh:
    V = json.load(fh)


def test_header_store_rules():
    for v in V["headers"]:
        assert P.has_valid_image_bytes_header(bytes.fromhex(v["hex"])) is v["store"], v["name"]
    assert P.has_valid_image_bytes_header(None) is False


def test_strict_base64_vectors():
    for v in V["base64"]:
        got = P.decode_base64(v["s"])
        assert (None if got is None else got.hex()) == v["hex"], v["s"]


def test_round_trip():
    for v in V["roundTrip"]:
        b = bytes.fromhex(v["hex"])
        assert P.encode_base64(b) == v["b64"]
        assert P.decode_base64(v["b64"]) == b


def test_synced_validation():
    for v in V["synced"]:
        assert (P.decode_valid_photo_b64(v["b64"]) is not None) is v["valid"], v["name"]
    assert P.decode_valid_photo_b64(None) is None
