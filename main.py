#!/usr/bin/env python3
"""Sum 29 broadsheet entrypoint (Python 3.13, standard library only).

The image is rendered at build time with real TrueType fonts
(PIL + DejaVu Serif/Sans and Liberation Serif Italic) and shipped in
this repository as entry.png. At runtime this program only verifies
that file against its embedded SHA-256 and copies it to the output
directory. No rendering, no fonts and no network at runtime.
"""

import hashlib
import os
import shutil
import sys

EXPECTED_SHA256 = "b16985befc33ee8bf4e9b406720ecdc3ca74b6523dee168e690f97cb7f709470"
IMAGE_NAME = "entry.png"
CHUNK = 1024 * 1024


def fail(message):
    print("main.py: " + message, file=sys.stderr)
    return 1


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    source = os.path.join(here, IMAGE_NAME)
    out_dir = os.environ.get("MAKEFUN_OUTPUT_DIR") or "output"
    target = os.path.join(out_dir, IMAGE_NAME)
    if not os.path.isfile(source):
        return fail("missing " + IMAGE_NAME + " next to main.py")
    digest = hashlib.sha256()
    with open(source, "rb") as handle:
        while True:
            block = handle.read(CHUNK)
            if not block:
                break
            digest.update(block)
    if digest.hexdigest() != EXPECTED_SHA256:
        return fail("SHA-256 mismatch for " + IMAGE_NAME)
    if os.path.getsize(source) > 1024 * 1024:
        return fail(IMAGE_NAME + " is over the 1 MiB limit")
    with open(source, "rb") as handle:
        if handle.read(8) != b"\x89PNG\r\n\x1a\n":
            return fail(IMAGE_NAME + " is not a PNG file")
    os.makedirs(out_dir, exist_ok=True)
    shutil.copyfile(source, target)
    print("wrote " + target + " (" + str(os.path.getsize(target)) + " bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
