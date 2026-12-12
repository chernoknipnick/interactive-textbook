"""Guard the common release path without using local deployment material."""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
from release import configure, audit, private_material

class ReleaseTests(unittest.TestCase):
    def test_feature_switches_are_independent_and_default_off(self):
        source=(ROOT/"dist/account/config.js").read_text(encoding="utf-8")
        self.assertEqual(source,configure(source,False,False))
        for practice,exam in [(True,False),(False,True),(True,True)]:
            config=configure(source,practice,exam)
            self.assertEqual("javaPractice: {enabled:true}" in config,practice)
            self.assertEqual("/functions/v1/java-exam" in config,exam)
            self.assertIn('origin:""',config)

    def test_pilot_only_enables_gated_features(self):
        source=(ROOT/"dist/account/config.js").read_text(encoding="utf-8")
        config=configure(source,False,False,True)
        self.assertIn("javaPilot:true",config)
        self.assertIn("javaPractice: {enabled:false}",config)
        self.assertIn('javaExam: {api:"", origin:""}',config)
        self.assertIn('javaPilotApi:"https://', config)
        self.assertIn("/functions/v1/java-exam",config)
        for practice,exam in [(True,False),(False,True),(True,True)]:
            with self.assertRaises(ValueError):
                configure(source,practice,exam,True)

    def test_no_private_payloads_in_public_files(self):
        for name,data in [("a/materials.json",b"{}"),("api.ts",b""),("supabase/s.js",b""),
                          ("config.js",b"sb_secret_example"),("demo.js",b"window.demoRoster={};"),
                          ("example.js",b"SUPABASE_SERVICE_ROLE_KEY")]:
            with self.subTest(name=name),self.assertRaises(ValueError):
                audit(Path(name),data)
        with self.assertRaises(ValueError):
            private_material(ROOT/"build/materials.json")

    def test_missing_ticket_set_is_not_a_release(self):
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/"materials.json"
            f.write_bytes(b'{"keys":{}, "tickets":{}, "starters":{}}')
            with self.assertRaises(ValueError):
                private_material(f)
