#!/usr/bin/env python3
"""Offline, read-only release check with a trusted raw Ed25519 public key.
Checks format, explicit version, URL, exact byte count/hash and signature.
Never downloads, executes, signs, publishes, or reads a private key.
"""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import tempfile

REPO = "https://github.com/zeng865170091/ZRead"
MAX_EXE = 100 * 1024 * 1024
MAX_MANIFEST = 16 * 1024
KEY_PREFIX = bytes.fromhex("302a300506032b6570032100")
FIELDS = {"format", "version", "sha256", "size", "url", "signature"}

def strict_object(pairs):
    result = {}
    for k,v in pairs:
        if k in result:
            raise ValueError("Duplicate manifest field")
        result[k] = v
    return result

def version_ok(value):
    return isinstance(value,str) and bool(re.fullmatch(r"(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})",value)) and all(int(x) <= 2**32-1 for x in value.split("."))

def verify(manifest_path, exe, public_key, expected_version):
    if not re.fullmatch(r"[0-9a-f]{64}",public_key):
        raise ValueError("Public key must be 64 lowercase hex characters")
    if not manifest_path.is_file() or manifest_path.is_symlink() or manifest_path.stat().st_size>MAX_MANIFEST:
        raise ValueError("Invalid manifest file")
    with manifest_path.open("rb") as f:
        raw = f.read(MAX_MANIFEST+1)
    if len(raw)>MAX_MANIFEST:
        raise ValueError("Manifest exceeds size limit")
    m=json.loads(raw,object_pairs_hook=strict_object)
    if not isinstance(m,dict) or set(m)!=FIELDS or m["format"]!="zread-update-v1":
        raise ValueError("Invalid manifest format")
    if not version_ok(m["version"]) or m["version"]!=expected_version:
        raise ValueError("Unexpected signed version")
    if m["url"]!=f"{REPO}/releases/download/v{expected_version}/zread.exe":
        raise ValueError("Invalid release URL")
    if type(m["size"]) is not int or not 0<m["size"]<=MAX_EXE:
        raise ValueError("Invalid signed size")
    if not isinstance(m["sha256"],str) or not re.fullmatch(r"[0-9a-f]{64}",m["sha256"]):
        raise ValueError("Invalid signed SHA256")
    if not isinstance(m["signature"],str) or not re.fullmatch(r"[0-9a-f]{128}",m["signature"]):
        raise ValueError("Invalid signature encoding")
    canonical=f'ZRead-update-v1\n{m["version"]}\n{m["size"]}\n{m["sha256"]}\n{m["url"]}\n'.encode()
    with tempfile.TemporaryDirectory() as d:
        d=pathlib.Path(d)
        (d/"key.der").write_bytes(KEY_PREFIX+bytes.fromhex(public_key))
        (d/"manifest.txt").write_bytes(canonical)
        (d/"signature.bin").write_bytes(bytes.fromhex(m["signature"]))
        subprocess.run(["openssl","pkeyutl","-verify","-rawin","-pubin","-keyform","DER","-inkey",str(d/"key.der"),"-in",str(d/"manifest.txt"),"-sigfile",str(d/"signature.bin")],check=True,capture_output=True)
    if exe.name.lower()!="zread.exe" or not exe.is_file() or exe.is_symlink() or exe.stat().st_size!=m["size"]:
        raise ValueError("Executable name or size mismatch")
    h=hashlib.sha256()
    total=0
    with exe.open("rb") as f:
        while chunk:=f.read(65536):
            total+=len(chunk)
            if total>m["size"]:
                raise ValueError("Executable size changed")
            h.update(chunk)
    if total!=m["size"] or h.hexdigest()!=m["sha256"]:
        raise ValueError("Executable hash or size mismatch")
    return {"version":m["version"],"size":m["size"],"sha256":m["sha256"],"keyFingerprint":hashlib.sha256(bytes.fromhex(public_key)).hexdigest()}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--manifest",required=True,type=pathlib.Path)
    p.add_argument("--exe",required=True,type=pathlib.Path)
    p.add_argument("--public-key",required=True)
    p.add_argument("--version",required=True)
    a=p.parse_args()
    try:
        result=verify(a.manifest,a.exe,a.public_key,a.version)
    except (ValueError,OSError,subprocess.CalledProcessError) as e:
        p.exit(1,"Verification failed: "+str(e)+"\n")
    print(json.dumps(result,indent=2))

if __name__=="__main__":
    main()
