#!/usr/bin/env python3
"""Generates tests/fixtures/photo_vectors.json (shared by tests/js/customerPhoto.test.mjs and tests/test_photo.py)."""
import base64, json, os, random

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests", "fixtures", "photo_vectors.json")
b64 = lambda b: base64.b64encode(bytes(b)).decode()
jpeg = [0xFF, 0xD8, 0xFF, 0xE0] + list(range(1, 11))             # 14 bytes
png = [0x89, 0x50, 0x4E, 0x47] + [0] * 10
webp = list(b"RIFF") + [0, 0, 0, 0] + list(b"WEBP") + [0, 0]
gif = list(b"GIF89a") + [0] * 10
heic = [0, 0, 0, 24] + list(b"ftypheic") + [0] * 8
rng = random.Random(7)
filler = lambda n: [0xFF, 0xD8, 0xFF] + [rng.randrange(256) for _ in range(n - 3)]

vectors = {
    "headers": [
        {"name": "jpeg", "hex": bytes(jpeg).hex(), "input": True, "store": True},
        {"name": "png", "hex": bytes(png).hex(), "input": True, "store": True},
        {"name": "webp", "hex": bytes(webp).hex(), "input": True, "store": True},
        {"name": "gif is accepted as input but never stored", "hex": bytes(gif).hex(), "input": True, "store": False},
        {"name": "heic/avif (ftyp) accepted as input only", "hex": bytes(heic).hex(), "input": True, "store": False},
        {"name": "bmp accepted as input only", "hex": (b"BM" + bytes(14)).hex(), "input": True, "store": False},
        {"name": "text", "hex": b"This is definitely not a JPEG image".hex(), "input": False, "store": False},
        {"name": "jpeg 11 bytes is too small to store", "hex": bytes(filler(11)).hex(), "input": True, "store": False},
        {"name": "jpeg 12 bytes ok", "hex": bytes(filler(12)).hex(), "input": True, "store": True},
        {"name": "jpeg 40960 bytes ok", "hex": bytes(filler(40960)).hex(), "input": True, "store": True},
        {"name": "jpeg 40961 bytes too big", "hex": bytes(filler(40961)).hex(), "input": True, "store": False},
        {"name": "2 bytes", "hex": "ffd8", "input": False, "store": False},
        {"name": "empty", "hex": "", "input": False, "store": False},
    ],
    "base64": [
        {"s": "QUJD", "hex": "414243"}, {"s": "QQ==", "hex": "41"}, {"s": "QUI=", "hex": "4142"},
        {"s": "QUJD\nREVG", "hex": "414243444546"}, {"s": " QU JD ", "hex": "414243"},
        {"s": "QR==", "hex": "41"},                       # non-zero trailing bits are tolerated, like the app
        {"s": "", "hex": None}, {"s": "AAA", "hex": None}, {"s": "AA=A", "hex": None}, {"s": "AA==AAAA", "hex": None},
        {"s": "A===", "hex": None}, {"s": "====", "hex": None}, {"s": "not-valid-base64!!!", "hex": None},
        {"s": "QUJé", "hex": None}, {"s": "QUJD=", "hex": None}, {"s": "QU=D", "hex": None},
    ],
    "roundTrip": [{"hex": bytes(x).hex(), "b64": b64(x)} for x in (jpeg, filler(1000), filler(1001), filler(1002))],
    "synced": [
        {"name": "valid jpeg", "b64": b64(jpeg), "valid": True},
        {"name": "plain text image-less", "b64": b64(b"plain text not image"), "valid": False},
        {"name": "corrupt base64", "b64": "not-valid-base64!!!", "valid": False},
        {"name": "null-ish blank", "b64": "   ", "valid": False},
        {"name": "too big", "b64": b64(filler(40961)), "valid": False},
    ],
}
with open(OUT, "w") as f:
    json.dump(vectors, f, indent=1)
    f.write("\n")
print("wrote", os.path.relpath(OUT))
