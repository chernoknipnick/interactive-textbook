"""Regression checks for source isolation and deterministic preparation."""
import hashlib
import importlib.util
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / "scripts"))
from site_icons import ASSET_VERSION, add_site_icons

def digest_tree(directory):
    return {str(p.relative_to(directory)):hashlib.sha256(p.read_bytes()).hexdigest()
            for p in directory.rglob("*") if p.is_file()}

class BuildTests(unittest.TestCase):
    def test_isolated_showcase(self):
        site=ROOT / "build"
        for path,role in [("","login"),("account","account"),("java-exam/teacher","teacher")]:
            page=(site/"demo"/path/"index.html").read_text(encoding="utf-8")
            self.assertIn(f'data-page="{role}"',page)
            self.assertIn("Content-Security-Policy",page)
            self.assertIn("/auth/v1/",page)
            self.assertIn("noindex",page)
            for asset in re.findall(r'<(?:link\b(?=[^>]*\brel="(?:stylesheet|icon|apple-touch-icon)")|script\b)[^>]*?(?:href|src)="([^"?]+)',page):
                target=(site/"demo"/path/asset).resolve()
                self.assertTrue(target.is_relative_to(site.resolve()) and target.is_file(),asset)
            if role=="account":
                self.assertIn('href="../../account/account.css?',page)
                self.assertIn('href="../java-exam/teacher/?view=journal"',page)
            for token in ("site-shell.js","session.js","browser-grade.js","/rest/v1/","/functions/v1/"):
                self.assertNotIn(token,page)
        self.assertNotIn('/demo/',(site/"sitemap.xml").read_text(encoding="utf-8"))
        for path in ["account/index.html","java-exam/teacher/index.html"]:
            self.assertNotIn("showcase.js",(site/path).read_text(encoding="utf-8"))

    def test_source_unchanged_and_repeatable(self):
        before=digest_tree(ROOT / "dist")
        status=subprocess.check_output(["git","status","--porcelain"],cwd=ROOT)
        subprocess.run([sys.executable,"scripts/build.py"],cwd=ROOT,check=True)
        first=digest_tree(ROOT / "build")
        subprocess.run([sys.executable,"scripts/site_icons.py"],cwd=ROOT,check=True)
        self.assertEqual(first,digest_tree(ROOT / "build"))
        self.assertEqual(before,digest_tree(ROOT / "dist"))
        self.assertEqual(status,subprocess.check_output(["git","status","--porcelain"],cwd=ROOT))
        self.assertIn(".nojekyll",first)
        index = (ROOT / "build/index.html").read_text(encoding="utf-8")
        self.assertIn(f'href="style.css?v={ASSET_VERSION}"', index)
        for page in (ROOT / "build").rglob("*.html"):
            self.assertNotIn(b"\r\n", page.read_bytes(), str(page))
            source=page.read_text(encoding="utf-8")
            for host in ("fonts.googleapis.com", "fonts.gstatic.com"):
                self.assertFalse(host in source, f"External font reference in {page}: {host}")
            self.assertEqual(1,source.count("<!-- textbook-icons -->"),str(page))
            if (ROOT / "build" / "java-exam") in page.parents:
                # The shared feedback dialog has no exam controls.
                self.assertNotIn("site-shell.js",source,str(page))
                self.assertIn("java-lab/runner.js",source,str(page))
            self.assertIn(f"light.css?v={ASSET_VERSION}",source)
            self.assertIn(f"dark.css?v={ASSET_VERSION}",source)
            # Apply the saved preference before paint on every entry point,
            # including standalone lectures and nested account/IT pages.
            theme_start=source.index(f"theme-preference.js?v={ASSET_VERSION}")
            theme_tag=source[source.rfind('<script',0,theme_start):source.index('>',theme_start)]
            self.assertNotIn('defer',theme_tag,str(page))
            self.assertNotIn('async',theme_tag,str(page))
            self.assertLess(theme_start,source.index(f"light.css?v={ASSET_VERSION}"),str(page))
        add_site_icons(ROOT / "build")
        self.assertEqual(first,digest_tree(ROOT / "build"))

if __name__=="__main__":
    unittest.main()
