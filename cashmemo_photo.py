"""
Cashmemo Web — customer photo validation (server side).
Port of CustomerPhotoCodec.kt (Android app @ d7d21e4); mirrors js/customerPhoto.js.
The server never re-encodes images: it only accepts what the app/web already produced
(JPEG/PNG/WebP header, 12..40960 bytes) and stores it as-is.
"""
import base64

MAX_PHOTO_BYTES = 40 * 1024
_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
_REVERSE = {ch: i for i, ch in enumerate(_ALPHABET)}


def has_valid_image_bytes_header(b):
    if b is None or len(b) < 12 or len(b) > MAX_PHOTO_BYTES:
        return False
    if b[0] == 0xFF and b[1] == 0xD8 and b[2] == 0xFF:
        return True
    if b[0] == 0x89 and b[1:4] == b"PNG":
        return True
    return b[0:4] == b"RIFF" and b[8:12] == b"WEBP"


def decode_base64(text):
    """Strict decoder identical to the app's: whitespace ignored, len % 4 == 0, '=' only at the very end."""
    compact = "".join(ch for ch in ("" if text is None else str(text)) if not ch.isspace())
    if not compact or len(compact) % 4 != 0:
        return None
    padding = 2 if compact.endswith("==") else 1 if compact.endswith("=") else 0
    out = bytearray()
    size = (len(compact) // 4) * 3 - padding
    for i in range(0, len(compact), 4):
        c0, c1, c2, c3 = compact[i:i + 4]
        v0, v1 = _REVERSE.get(c0, -1), _REVERSE.get(c1, -1)
        if v0 < 0 or v1 < 0:
            return None
        last = i + 4 == len(compact)
        if c2 == "=" and last and c3 == "=":
            v2 = -2
        elif c2 == "=":
            return None
        else:
            v2 = _REVERSE.get(c2, -1)
        if c3 == "=" and last:
            v3 = -2
        elif c3 == "=":
            return None
        else:
            v3 = _REVERSE.get(c3, -1)
        if v2 == -1 or v3 == -1:
            return None
        out.append(((v0 << 2) | (v1 >> 4)) & 255)
        if v2 >= 0:
            if len(out) < size:
                out.append((((v1 & 15) << 4) | (v2 >> 2)) & 255)
            if v3 >= 0 and len(out) < size:
                out.append((((v2 & 3) << 6) | v3) & 255)
    return bytes(out)


def decode_valid_photo_b64(text):
    """Base64 text -> bytes if it is a storable photo, else None."""
    if text is None or str(text).strip() == "":
        return None
    decoded = decode_base64(text)
    return decoded if decoded is not None and has_valid_image_bytes_header(decoded) else None


def encode_base64(b):
    return base64.b64encode(b).decode("ascii") if b else ""
