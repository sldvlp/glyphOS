#!/usr/bin/env python3
"""
check_keyhash.py - Which key signed a G1 MCUboot firmware image.

Usage:
    python3 check_keyhash.py even_g1_1.5.6.zip      # an official Even zip
    python3 check_keyhash.py app_update.bin         # or one .bin

What it checks:
    Every MCUboot image carries a KEYHASH TLV: the SHA-256 of the public key
    that signed it. The glasses' bootloader installs only images signed with
    its own key. If the official images' KEYHASH is that of MCUboot's public
    development key (root-rsa-2048.pem), images you build and sign can be
    installed over Bluetooth without opening the glasses.

It only reads files; it writes nothing to the glasses.
"""
import struct
import sys
import zipfile

IMAGE_MAGIC = 0x96F3B83D
TLV_INFO_MAGIC = 0x6907
TLV_PROT_INFO_MAGIC = 0x6908
TLV_NAMES = {0x01: "KEYHASH", 0x02: "PUBKEY", 0x10: "SHA256", 0x20: "RSA2048_PSS",
             0x21: "ECDSA224", 0x22: "ECDSA256", 0x23: "RSA3072_PSS",
             0x24: "ED25519", 0x40: "DEPENDENCY", 0x50: "SEC_CNT"}

# SHA-256 of root-rsa-2048.pem's public key (MCUboot's public development
# key), as the KEYHASH of a default NCS 2.5.1 build carries it.
KNOWN_KEYS = {
    "fc5701dc6135e1323847bdc40f04d2e5bee5833b23c29f93593d00018cfa9994":
        "MCUboot root-rsa-2048.pem (the PUBLIC development key)",
}


def parse(name, data):
    print(f"\n== {name} ({len(data)} byte)")
    if len(data) < 32:
        print("   too small")
        return None
    magic, load_addr, hdr_size, prot_tlv_size, img_size, flags = struct.unpack_from("<IIHHII", data, 0)
    if magic != IMAGE_MAGIC:
        print(f"   not an MCUboot image (magic 0x{magic:08x})")
        return None
    major, minor, rev, build = struct.unpack_from("<BBHI", data, 20)
    print(f"   version {major}.{minor}.{rev}+{build}  header 0x{hdr_size:x}  payload 0x{img_size:x}")
    off = hdr_size + img_size
    keyhash = None
    while off + 4 <= len(data):
        tmagic, tlen = struct.unpack_from("<HH", data, off)
        if tmagic not in (TLV_INFO_MAGIC, TLV_PROT_INFO_MAGIC):
            break
        end = off + tlen
        p = off + 4
        while p + 4 <= end:
            ttype, tl = struct.unpack_from("<HH", data, p)
            val = data[p + 4:p + 4 + tl]
            label = TLV_NAMES.get(ttype, f"0x{ttype:02x}")
            if ttype == 0x01:
                keyhash = val.hex()
                print(f"   {label}: {keyhash}")
            else:
                print(f"   {label}: {tl} byte")
            p += 4 + tl
        off = end
    if keyhash:
        who = KNOWN_KEYS.get(keyhash)
        if who:
            print(f"   >>> SIGNED WITH: {who}")
            print("   >>> Images you build and sign with it are accepted.")
        else:
            print("   >>> Even's private key (unknown): your own firmware needs SWD.")
    else:
        print("   no KEYHASH")
    return keyhash


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(1)
    path = sys.argv[1]
    hashes = set()
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            for n in z.namelist():
                if n.endswith(".bin"):
                    h = parse(n, z.read(n))
                    if h:
                        hashes.add(h)
    else:
        with open(path, "rb") as f:
            h = parse(path, f.read())
            if h:
                hashes.add(h)
    print()
    if not hashes:
        print("No signed image found.")
    elif hashes & KNOWN_KEYS.keys():
        print("RESULT: the public development key. Images built here install over Bluetooth (try a spare arm first).")
    else:
        print("RESULT: Even's private key. Flashing your own firmware needs SWD.")


if __name__ == "__main__":
    main()
