import tempfile
import unittest
from pathlib import Path
import server


class HistoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        server.DB = Path(temp.name) / "attempts.db"
        server.setup()
        with server.connection() as db:
            db.execute("INSERT INTO attempts(id,started,code) VALUES(?,?,?)", ("test", 0, "a😀"))

    def append(self, base, events, submit=False):
        return server.save("test", {"base":base, "events":events}, submit)

    def test_retry_unicode_and_final_version(self):
        edit = {"ms":100, "kind":"edit", "at":1, "drop":1, "text":"Ж"}
        first = self.append(0, [edit])
        self.assertEqual(self.append(0,[edit]),first)
        submitted = self.append(1,[],True)
        self.assertEqual(self.append(1,[],True),submitted)
        with self.assertRaises(server.Problem):
            self.append(1,[edit])
        with server.connection() as db:
            self.assertEqual(server.attempt(db,"test")["code"],"aЖ")
            self.assertEqual(db.execute("SELECT COUNT(*) FROM events").fetchone()[0],1)

    def test_failed_batch_leaves_no_partial_history(self):
        good={"ms":1,"kind":"paste","at":0,"drop":0,"text":"abc"}
        bad={**good,"at":50}
        with self.assertRaises(server.Problem):
            self.append(0,[good,bad])
        with server.connection() as db:
            self.assertEqual(server.attempt(db,"test")["revision"],0)
        self.append(0,[good])
        with self.assertRaises(server.Problem):
            self.append(0,[{**good,"text":"x"}])
        with self.assertRaises(server.Problem):
            self.append(3,[])


if __name__=="__main__":
    unittest.main()
