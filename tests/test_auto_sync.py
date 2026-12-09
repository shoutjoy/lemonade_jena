import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("auto_sync", Path(__file__).resolve().parents[1] / "scripts/auto_sync.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


class AutoSyncTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.root = base / "working copy"
        self.remote = base / "remote.git"
        self.root.mkdir()
        self.run_git("init", "--bare", str(self.remote))
        self.run_git("init", "-b", "main")
        self.run_git("config", "user.name", "Sync Test")
        self.run_git("config", "user.email", "test@example.invalid")
        self.run_git("remote", "add", "origin", str(self.remote))
        (self.root / ".gitignore").write_text(".sync-state/\n.sync-pause\n")
        (self.root / "README.md").write_text("version one")
        self.remote_patch = patch.object(sync, "REMOTE", str(self.remote))
        self.remote_patch.start()
        self.addCleanup(self.remote_patch.stop)

    def run_git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, stderr=subprocess.STDOUT).strip()

    def test_commit_push_update_delete_and_no_duplicate(self):
        sync.sync(self.root, now=True)
        first = self.run_git("rev-parse", "HEAD")
        sync.sync(self.root, now=True)
        self.assertEqual(first, self.run_git("rev-parse", "HEAD"))
        (self.root / "README.md").unlink()
        (self.root / "new file.md").write_text("updated")
        sync.sync(self.root, now=True)
        self.assertNotEqual(first, self.run_git("rev-parse", "HEAD"))
        self.assertEqual(self.run_git("rev-parse", "HEAD"), self.run_git("ls-remote", "origin", "refs/heads/main").split()[0])

    def test_pause_and_settle_wait(self):
        (self.root / ".sync-pause").touch()
        sync.sync(self.root, now=True)
        self.assertFalse((self.root / ".sync-state").exists())
        (self.root / ".sync-pause").unlink()
        sync.sync(self.root)
        self.assertTrue((self.root / ".sync-state/stable.json").exists())
        self.assertEqual(b"", self.run_git("ls-remote", "origin"))

    def test_wrong_branch_and_remote_rejected(self):
        self.run_git("symbolic-ref", "HEAD", "refs/heads/feature")
        with self.assertRaisesRegex(RuntimeError, "main"):
            sync.sync(self.root, now=True)
        self.run_git("symbolic-ref", "HEAD", "refs/heads/main")
        self.run_git("remote", "set-url", "origin", "https://example.invalid/other.git")
        with self.assertRaisesRegex(RuntimeError, "origin"):
            sync.sync(self.root, now=True)

    def test_failed_push_keeps_commit_and_retries(self):
        original = sync.git
        def offline(*args, **kwargs):
            if args[0] == "push":
                raise subprocess.CalledProcessError(1, "git push", b"offline")
            return original(*args, **kwargs)
        with patch.object(sync, "git", side_effect=offline):
            with self.assertRaises(subprocess.CalledProcessError):
                sync.sync(self.root, now=True)
        commit = self.run_git("rev-parse", "HEAD")
        sync.sync(self.root, now=True)
        self.assertEqual(commit, self.run_git("rev-parse", "HEAD"))


if __name__ == "__main__":
    unittest.main()
