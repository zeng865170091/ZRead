#!/usr/bin/env python3
"""Offline regression for manifest tooling using only an ephemeral test key."""
import importlib.util
import json
import pathlib
import subprocess
import tempfile
import unittest
ROOT=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("verify_update",ROOT/"verify-update-manifest.py")
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
class VerifyTest(unittest.TestCase):
    def test_signed_fixture_and_tampering(self):
        with tempfile.TemporaryDirectory() as directory:
            d=pathlib.Path(directory)
            key=d/"testing-only.pem"
            exe=d/"zread.exe"
            manifest=d/"manifest.json"
            subprocess.run(["openssl","genpkey","-algorithm","ED25519","-out",str(key)],check=True,capture_output=True)
            fixture=b"synthetic non-executable bytes"
            exe.write_bytes(fixture)
            public=subprocess.check_output(["python",str(ROOT/"sign-update-manifest.py"),"--key",str(key),"--print-public-key"],text=True).strip()
            subprocess.run(["python",str(ROOT/"sign-update-manifest.py"),"--key",str(key),"--version","9.8.7","--exe",str(exe),"--out",str(manifest)],check=True,capture_output=True)
            expected=mod.verify(manifest,exe,public,"9.8.7")
            self.assertEqual(expected["size"],len(fixture))
            exe.write_bytes(b"x"*len(fixture))
            with self.assertRaises(ValueError):
                mod.verify(manifest,exe,public,"9.8.7")
            exe.write_bytes(fixture)
            with self.assertRaises(ValueError):
                mod.verify(manifest,exe,public,"9.8.6")
            data=json.loads(manifest.read_bytes())
            data["signature"]="00"*64
            manifest.write_text(json.dumps(data))
            with self.assertRaises(subprocess.CalledProcessError):
                mod.verify(manifest,exe,public,"9.8.7")
            manifest.write_text('{"version":"9.8.7","version":"9.8.6"}')
            with self.assertRaisesRegex(ValueError,"Duplicate"):
                mod.verify(manifest,exe,public,"9.8.7")
if __name__=="__main__":
    unittest.main()
