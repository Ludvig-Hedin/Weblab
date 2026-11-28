"""Rejected APFS swap design and accepted in-place race, on disposable files."""
import ctypes
import os
import tempfile
from pathlib import Path

swap = ctypes.CDLL(None, use_errno=True).renamex_np
swap.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]


def exchange(a, b):
    if swap(os.fsencode(a), os.fsencode(b), 2):
        raise OSError(ctypes.get_errno(), "RENAME_SWAP")


with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    target, recovery, agent = (root / name for name in ("page.tsx", "swap", "agent"))
    target.write_bytes(b"preview")
    recovery.write_bytes(b"studio")
    agent.write_bytes(b"agent-before-save")
    os.replace(agent, target)
    exchange(recovery, target)
    assert recovery.read_bytes() != b"preview"
    # A second external atomic replacement wins immediately before rollback.
    agent.write_bytes(b"newest-agent-version")
    os.replace(agent, target)
    for attempt in range(5):
        exchange(recovery, target)
        assert recovery.read_bytes() != b"studio"
    assert target.read_bytes() == b"agent-before-save"
    assert recovery.read_bytes() == b"newest-agent-version"
    print("Five rollback swaps leave the older agent version at the project path.")

    # The writer holds the displaced inode, which is now named in recovery.
    with recovery.open("r+b") as writer:
        writer.seek(0)
        writer.truncate()
        writer.write(b"late-agent-save")
        writer.flush()
    assert target.read_bytes() != b"late-agent-save"
    print("An already-open writer can finish in recovery after rollback.")

    # A hash, in-place write and read-back cannot observe this interleaving.
    for operation, expected, intended in (
        ("save", b"preview", b"studio"),
        ("undo", b"studio", b"preview"),
    ):
        target.write_bytes(expected)
        recovery.write_bytes(target.read_bytes())
        with target.open("r+b") as studio:
            assert studio.read() == expected
            with target.open("wb") as independent:
                independent.write(b"agent-between-check-and-truncate")
                independent.flush()
                os.fsync(independent.fileno())
            studio.seek(0)
            studio.truncate()
            studio.write(intended)
            studio.flush()
            os.fsync(studio.fileno())
        assert target.read_bytes() == intended
        assert recovery.read_bytes() == expected
        print(f"Known accepted terminal-writer window: in-place {operation} verifies successfully while a completed external save disappears.")
