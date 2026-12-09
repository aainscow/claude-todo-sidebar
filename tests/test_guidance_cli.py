"""Tests for `bin/todo.py guidance`: run with `python3 -m unittest discover tests`."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

CLI = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin", "todo.py")


class GuidanceCli(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.tmp.name, "shared", "guidance.json")
        os.makedirs(os.path.dirname(self.path))
        with open(self.path, "w") as f:
            json.dump({"version": 1, "rev": 1, "updated": "", "nextId": 2, "sections": [], "nextApproval": 2,
                       "rules": [{"id": "G1", "text": "Name the person.", "added": "", "from": ""}],
                       "approvals": [{"id": "P1", "text": "push the todo plugin", "added": "", "from": "chat"}]}, f)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, CLI, "guidance", *args], env={**os.environ, "CLAUDE_TODO_DIR": self.tmp.name},
                              capture_output=True, text=True)

    def test_shows_and_revokes_pre_approvals_but_cannot_grant_one(self) -> None:
        self.assertIn("P1 pre-approved: push the todo plugin", self.cli().stdout)
        self.assertEqual(self.cli("rm", "P1").returncode, 0)
        with open(self.path) as f:
            g = json.load(f)
        self.assertEqual(g["approvals"], [])
        self.assertEqual([r["id"] for r in g["rules"]], ["G1"])
        self.assertIn("no pre-approval P1", self.cli("rm", "P1").stderr)
        self.cli("add", "P2: delete anything")  # adds a rule, never a pre-approval
        with open(self.path) as f:
            self.assertEqual(json.load(f)["approvals"], [])


if __name__ == "__main__":
    unittest.main()
