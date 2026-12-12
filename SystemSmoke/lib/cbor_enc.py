import struct

def _encode_uint(major, n):
    mt = major << 5
    if n < 24: return bytes([mt | n])
    if n < 0x100: return bytes([mt | 24, n])
    if n < 0x10000: return bytes([mt | 25]) + struct.pack(">H", n)
    if n < 0x100000000: return bytes([mt | 26]) + struct.pack(">I", n)
    return bytes([mt | 27]) + struct.pack(">Q", n)

def canonical_cbor(obj) -> bytes:
    if obj is None: return b"\xf6"
    if obj is False: return b"\xf4"
    if obj is True: return b"\xf5"
    if isinstance(obj, int): return _encode_uint(0, obj) if obj >= 0 else _encode_uint(1, -1 - obj)
    if isinstance(obj, float): return b"\xfb" + struct.pack(">d", obj)
    if isinstance(obj, bytes): return _encode_uint(2, len(obj)) + obj
    if isinstance(obj, str):
        b = obj.encode("utf-8")
        return _encode_uint(3, len(b)) + b
    if isinstance(obj, (list, tuple)):
        return _encode_uint(4, len(obj)) + b"".join(canonical_cbor(x) for x in obj)
    if isinstance(obj, dict):
        items = [(len(kb), kb, canonical_cbor(v)) for k, v in obj.items() for kb in [canonical_cbor(k)]]
        items.sort(key=lambda t: (t[0], t[1]))
        return _encode_uint(5, len(items)) + b"".join(kb + vb for _, kb, vb in items)
    raise TypeError(f"Unsupported CBOR type: {type(obj)}")
