#!/usr/bin/env python3
"""Sign a ZRead standalone update manifest using a user-held Ed25519 PEM key.
Requires OpenSSL. Never writes the private key or uploads anything.
"""
import argparse, hashlib, json, pathlib, re, subprocess, tempfile
REPO="https://github.com/zeng865170091/ZRead"
MAX=100*1024*1024
def public_key(path):
    der=subprocess.run(["openssl","pkey","-in",str(path),"-pubout","-outform","DER"],check=True,capture_output=True).stdout
    prefix=bytes.fromhex("302a300506032b6570032100")
    if len(der)!=len(prefix)+32 or not der.startswith(prefix):
        raise ValueError("Expected an Ed25519 key")
    return der[len(prefix):].hex()
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--key",required=True,type=pathlib.Path)
    p.add_argument("--print-public-key",action="store_true")
    p.add_argument("--version")
    p.add_argument("--exe",type=pathlib.Path)
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("zread-update.json"))
    a=p.parse_args()
    key=public_key(a.key)
    if a.print_public_key:
        print(key);return
    if not a.version or not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)",a.version):
        p.error("--version must be a three-part numeric version")
    if a.exe is None or a.exe.name.lower()!="zread.exe" or not a.exe.is_file():
        p.error("--exe must point to the standalone zread.exe")
    size=a.exe.stat().st_size
    if not 0<size<=MAX:p.error("EXE size outside permitted range")
    with a.exe.open("rb") as f:sha=hashlib.file_digest(f,"sha256").hexdigest()
    url=f"{REPO}/releases/download/v{a.version}/zread.exe"
    canonical=f"ZRead-update-v1\n{a.version}\n{size}\n{sha}\n{url}\n".encode()
    with tempfile.TemporaryDirectory() as d:
        payload=pathlib.Path(d)/"manifest.txt";signature=pathlib.Path(d)/"signature.bin"
        payload.write_bytes(canonical)
        subprocess.run(["openssl","pkeyutl","-sign","-rawin","-inkey",str(a.key),"-in",str(payload),"-out",str(signature)],check=True)
        sig=signature.read_bytes()
    if len(sig)!=64:raise ValueError("Unexpected Ed25519 signature size")
    result={"format":"zread-update-v1","version":a.version,"size":size,"sha256":sha,"url":url,"signature":sig.hex()}
    # Refuse to overwrite another signed release file accidentally.
    with a.out.open("x",encoding="utf-8") as f:json.dump(result,f,indent=2);f.write("\n")
    print("Signed manifest:",a.out)
if __name__=="__main__":main()
