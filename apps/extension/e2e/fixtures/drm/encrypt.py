"""
Encrypts an ffmpeg-made H.264 DASH stream (init-stream0.m4s, chunk-stream0-*.m4s)
with CENC (AES-CTR, subsample) for the ClearKey e2e test. ffmpeg's own CENC
leaves the IVs out of fragments, so the boxes are written here.

  python3 encrypt.py <ffmpeg dash dir> <out dir>

Key ID a1b2c3d4e5f60718293a4b5c6d7e8f90, key 0123456789abcdef0123456789abcdef.
"""
import os
import struct
import sys

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

KID = bytes.fromhex('a1b2c3d4e5f60718293a4b5c6d7e8f90')
KEY = bytes.fromhex('0123456789abcdef0123456789abcdef')


def box(kind, payload):
    return struct.pack('>I', 8 + len(payload)) + kind + payload


def full(kind, version, flags, payload):
    return box(kind, struct.pack('>I', (version << 24) | flags) + payload)


def boxes(d, start, end):
    i = start
    while i + 8 <= end:
        size = struct.unpack('>I', d[i:i + 4])[0]
        yield d[i + 4:i + 8], i, size
        i += size


def rebuild(d, start, end, edit):
    """Copies the boxes in d[start:end], letting edit replace any box (returns bytes or None)."""
    out = b''
    for kind, at, size in boxes(d, start, end):
        new = edit(kind, d[at:at + size])
        out += d[at:at + size] if new is None else new
    return out


def encrypt_init(d):
    containers = {b'moov', b'trak', b'mdia', b'minf', b'stbl'}

    def edit(kind, raw):
        if kind in containers:
            return box(kind, rebuild(raw, 8, len(raw), edit))
        if kind == b'stsd':
            entry = raw[16:]
            assert entry[4:8] == b'avc1'
            sinf = box(b'sinf', box(b'frma', b'avc1') + full(b'schm', 0, 0, b'cenc' + struct.pack('>I', 0x10000)) + box(b'schi', full(b'tenc', 0, 0, b'\x00\x00\x01\x08' + KID)))
            entry = struct.pack('>I', len(entry) + len(sinf)) + b'encv' + entry[8:] + sinf
            return full(b'stsd', 0, 0, struct.pack('>I', 1) + entry)
        return None

    return rebuild(d, 0, len(d), edit)


def subsamples(sample):
    """(clear, protected) pairs per NAL: length, header and the tail stay clear, 16-byte blocks are encrypted."""
    out = []
    i = 0
    while i < len(sample):
        n = struct.unpack('>I', sample[i:i + 4])[0]
        nal_type = sample[i + 4] & 0x1F
        if 1 <= nal_type <= 5 and n > 48:
            protected = ((n - 32) // 16) * 16
            out.append((4 + n - protected, protected))
        else:
            out.append((4 + n, 0))
        i += 4 + n
    # Merge neighbours with no protected bytes into the next entry's clear part.
    merged = []
    carry = 0
    for clear, protected in out:
        if protected == 0:
            carry += clear
            continue
        merged.append((carry + clear, protected))
        carry = 0
    if carry:
        merged.append((carry, 0))
    return merged


def encrypt_chunk(d, sequence):
    moof_at = next(at for kind, at, _ in boxes(d, 0, len(d)) if kind == b'moof')
    moof_size = struct.unpack('>I', d[moof_at:moof_at + 4])[0]
    traf_kind, traf_at, traf_size = next(b for b in boxes(d, moof_at + 8, moof_at + moof_size) if b[0] == b'traf')
    trun_at = next(at for kind, at, _ in boxes(d, traf_at + 8, traf_at + traf_size) if kind == b'trun')
    flags = struct.unpack('>I', d[trun_at + 8:trun_at + 12])[0] & 0xFFFFFF
    count = struct.unpack('>I', d[trun_at + 12:trun_at + 16])[0]
    p = trun_at + 16
    data_offset = struct.unpack('>i', d[p:p + 4])[0]
    p += 4
    if flags & 0x4:
        p += 4
    sizes = []
    for _ in range(count):
        if flags & 0x100:
            p += 4
        assert flags & 0x200, 'needs per-sample sizes'
        sizes.append(struct.unpack('>I', d[p:p + 4])[0])
        p += 4
        if flags & 0x400:
            p += 4
        if flags & 0x800:
            p += 4

    body = bytearray(d)
    at = moof_at + data_offset
    entries = []
    for n, size in enumerate(sizes):
        iv = struct.pack('>II', sequence, n)
        sample = bytes(body[at:at + size])
        parts = subsamples(sample)
        enc = Cipher(algorithms.AES(KEY), modes.CTR(iv + b'\x00' * 8)).encryptor()
        q = at
        for clear, protected in parts:
            q += clear
            body[q:q + protected] = enc.update(bytes(body[q:q + protected]))
            q += protected
        entries.append(iv + struct.pack('>H', len(parts)) + b''.join(struct.pack('>HI', c, pr) for c, pr in parts))
        at += size

    saiz = full(b'saiz', 0, 0, b'\x00' + struct.pack('>I', count) + bytes(len(e) for e in entries))
    senc_payload = struct.pack('>I', count) + b''.join(entries)
    saio_size = 8 + 4 + 4 + 4
    senc = full(b'senc', 0, 2, senc_payload)
    added = len(saiz) + saio_size + len(senc)
    # saio points at the first sample's entry in senc, counted from the start of the moof.
    senc_data = (traf_at - moof_at) + traf_size + len(saiz) + saio_size + 12 + 4
    saio = full(b'saio', 0, 0, struct.pack('>II', 1, senc_data))
    assert len(saio) == saio_size

    traf = bytearray(body[traf_at:traf_at + traf_size])
    trun_rel = trun_at - traf_at
    struct.pack_into('>i', traf, trun_rel + 16, data_offset + added)
    traf = bytes(traf) + saiz + saio + senc
    traf = struct.pack('>I', len(traf)) + traf[4:]
    moof = bytes(body[moof_at:traf_at]) + traf + bytes(body[traf_at + traf_size:moof_at + moof_size])
    moof = struct.pack('>I', len(moof)) + moof[4:]
    out = bytes(body[:moof_at]) + moof + bytes(body[moof_at + moof_size:])

    # The segment's own sidx counts the moof and mdat it points at.
    for kind, s_at, s_size in boxes(out, 0, moof_at):
        if kind == b'sidx':
            version = out[s_at + 8]
            r = s_at + 12 + 4 + 4 + (8 if version == 0 else 16) + 2 + 2
            word = struct.unpack('>I', out[r:r + 4])[0]
            out = out[:r] + struct.pack('>I', (word & 0x80000000) | ((word & 0x7FFFFFFF) + added)) + out[r + 4:]
    return out


def main(src, dst):
    os.makedirs(dst, exist_ok=True)
    with open(os.path.join(src, 'init-stream0.m4s'), 'rb') as f:
        init = f.read()
    with open(os.path.join(dst, 'init.m4s'), 'wb') as f:
        f.write(encrypt_init(init))
    n = 1
    while os.path.exists(os.path.join(src, f'chunk-stream0-{n:05d}.m4s')):
        with open(os.path.join(src, f'chunk-stream0-{n:05d}.m4s'), 'rb') as f:
            chunk = f.read()
        with open(os.path.join(dst, f'seg-{n}.m4s'), 'wb') as f:
            f.write(encrypt_chunk(chunk, n))
        n += 1


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
