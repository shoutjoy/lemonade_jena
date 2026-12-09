"""Commit stable local changes and retry ordinary pushes; never force or merge."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
REMOTE = "https://github.com/shoutjoy/lemonade_jena.git"


def git(*args, root=ROOT):
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    return subprocess.check_output(["git", *args], cwd=root, env=env,
                                   stderr=subprocess.STDOUT, timeout=180)


def fingerprint(root):
    paths = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", root=root)
    digest = hashlib.sha256()
    for name in sorted(set(paths.split(b"\0")) - {b""}):
        path = root / os.fsdecode(name)
        if not path.exists():
            continue
        digest.update(name)
        stat = path.stat()
        digest.update(f"{stat.st_size}:{stat.st_mtime_ns}".encode())
    return digest.hexdigest()


def sync(root=ROOT, now=False):
    if (root / ".sync-pause").exists():
        print("Paused: .sync-pause exists")
        return
    if git("rev-parse", "--show-toplevel", root=root).decode().strip().lower() != str(root).replace("\\", "/").lower():
        raise RuntimeError("Unexpected repository root")
    if git("branch", "--show-current", root=root).strip() != b"main":
        raise RuntimeError("Automatic sync only runs on main")
    if git("remote", "get-url", "origin", root=root).decode().strip() != REMOTE:
        raise RuntimeError("Unexpected origin; refusing automatic push")
    for marker in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "rebase-merge", "rebase-apply", "index.lock"):
        location = git("rev-parse", "--git-path", marker, root=root).decode().strip()
        if (root / location).exists():
            raise RuntimeError("Git operation in progress")
    state_dir = root / ".sync-state"
    state_dir.mkdir(exist_ok=True)
    state_file = state_dir / "stable.json"
    digest = fingerprint(root)
    previous = json.loads(state_file.read_text()) if state_file.exists() else {}
    if not now and (previous.get("digest") != digest or time.time() - previous.get("since", 0) < 60):
        if previous.get("digest") != digest:
            state_file.write_text(json.dumps({"digest": digest, "since": time.time()}))
        print("Waiting for at least 60 seconds of unchanged files")
        return
    git("add", "--all", root=root)
    names = git("diff", "--cached", "--name-only", "-z", root=root).split(b"\0")
    for name in filter(None, names):
        decoded = os.fsdecode(name)
        if (root / decoded).is_file() and (root / decoded).stat().st_size > 95 * 1024 * 1024:
            raise RuntimeError(f"File exceeds source upload limit: {decoded}")
    if any(names):
        if fingerprint(root) != digest:
            raise RuntimeError("Files changed while staging; retry after edits finish")
        git("commit", "-m", "chore: sync Lemonade Jena " + time.strftime("%Y-%m-%d %H:%M:%S"), root=root)
        print("Committed local changes")
    print(git("push", "--set-upstream", "origin", "main", root=root).decode(errors="replace"))
    state_file.write_text(json.dumps({"digest": fingerprint(root), "since": time.time()}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--now", action="store_true", help="Skip stable-file delay after finishing validation")
    args = parser.parse_args()
    lock = ROOT / ".sync-state" / "sync.lock"
    lock.parent.mkdir(exist_ok=True)
    # The task scheduler also prevents overlap; exclusive file creation covers manual runs.
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        print("Another sync is running; inspect .sync-state/sync.lock if a process crashed")
        sys.exit(0)
    try:
        os.close(fd)
        sync(now=args.now)
    except (RuntimeError, subprocess.SubprocessError, OSError, ValueError) as error:
        print(getattr(error, "output", b"").decode(errors="replace"), file=sys.stderr)
        print(str(error), file=sys.stderr)
        sys.exit(1)
    finally:
        lock.unlink(missing_ok=True)
