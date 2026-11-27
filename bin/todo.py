#!/usr/bin/env python3
"""Read or change a chat's to-do file from a shell or a background script.

The todo plugin keeps one JSON file per chat in $CLAUDE_TODO_DIR (default
~/.claude/todo), named <session-id>.json. The pane re-reads it within a few
seconds of a change, and Claude hears of every status change made here.

  todo.py chats                         chats with open items, newest first
  todo.py [-s SESSION] list [--all]     one line per item
  todo.py [-s SESSION] get T3
  todo.py [-s SESSION] set T9 status=done note="CI passed" [--wake]
  todo.py [-s SESSION] add external "CI on PR 74028" who=Jenkins [--wake]

-s defaults to the most recently changed file. --wake starts a Claude turn
when the pane sees the change (if the chat has auto-submit on).
"""
import argparse
import datetime
import fcntl
import json
import os
import sys
import tempfile

FIELDS = {"status", "title", "detail", "progress", "who", "body", "why"}
STATUSES = {"todo", "doing", "waiting", "blocked", "done", "dropped"}


def data_dir():
    return os.path.expanduser(os.environ.get("CLAUDE_TODO_DIR") or "~/.claude/todo")


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def files():
    d = data_dir()
    if not os.path.isdir(d):
        return []
    out = [os.path.join(d, f) for f in os.listdir(d) if f.endswith(".json")]
    return sorted(out, key=os.path.getmtime, reverse=True)


def pick(session):
    if session:
        path = os.path.join(data_dir(), session if session.endswith(".json") else session + ".json")
        if not os.path.exists(path):
            sys.exit(f"no to-do file {path}")
        return path
    found = files()
    if not found:
        sys.exit(f"no to-do files in {data_dir()}")
    return found[0]


def load(path):
    for _ in range(5):
        try:
            with open(path) as f:
                return json.load(f)
        except json.JSONDecodeError:
            pass
    sys.exit(f"{path}: not valid JSON")


def save(path, db):
    db["rev"] = int(db.get("rev", 0)) + 1
    db["updated"] = now()
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".todo-")
    with os.fdopen(fd, "w") as f:
        json.dump(db, f, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def is_open(i):
    return i.get("status") not in ("done", "dropped")


def line(i):
    crit = i.get("criteria") or []
    c = f" {sum(x.get('state') == 'pass' for x in crit)}/{len(crit)}" if crit else ""
    who = f" ({i['who']})" if i.get("who") else ""
    by = f" waits on {','.join(i['blockedBy'])}" if i.get("blockedBy") else ""
    return f"{i['id']:>4} {i['section']:<8} {i['status']:<8} {i['title']}{who}{c}{by}"


def stamp(i, text):
    i.setdefault("log", []).append({"at": now(), "by": "external", "text": text})
    i["log"] = i["log"][-40:]
    i["updated"] = now()


def parse_pairs(pairs):
    out = {}
    for p in pairs:
        if "=" not in p:
            sys.exit(f"expected key=value, got {p!r}")
        k, v = p.split("=", 1)
        if k not in FIELDS | {"note"}:
            sys.exit(f"unknown field {k!r}; one of {sorted(FIELDS | {'note'})}")
        if k == "status" and v not in STATUSES:
            sys.exit(f"status must be one of {sorted(STATUSES)}")
        out[k] = v
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-s", "--session")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("chats")
    ls = sub.add_parser("list")
    ls.add_argument("--all", action="store_true")
    g = sub.add_parser("get")
    g.add_argument("id")
    st = sub.add_parser("set")
    st.add_argument("id")
    st.add_argument("pairs", nargs="+")
    st.add_argument("--wake", action="store_true")
    ad = sub.add_parser("add")
    ad.add_argument("section", choices=["claude", "user", "external"])
    ad.add_argument("title")
    ad.add_argument("pairs", nargs="*")
    ad.add_argument("--wake", action="store_true")
    a = ap.parse_args()

    if a.cmd == "chats":
        for path in files():
            db = load(path)
            open_items = [i for i in db.get("items", []) if is_open(i)]
            if not open_items:
                continue
            mine = sum(i["section"] == "user" for i in open_items)
            print(f"{os.path.basename(path)[:-5]}  {db.get('title', '')!r}  {len(open_items)} open, {mine} for you  ({db.get('cwd', '')})")
        return

    path = pick(a.session)
    if a.cmd in ("list", "get"):
        db = load(path)
        items = db.get("items", [])
        if a.cmd == "list":
            print(f"{db.get('title', '')} — {db.get('goal', '')}  [{path}]")
            for i in items:
                if a.all or is_open(i):
                    print(line(i))
        else:
            want = a.id.lstrip("#").upper()
            match = [i for i in items if i["id"] == want]
            if not match:
                sys.exit(f"no item {want}")
            print(json.dumps(match[0], indent=1))
        return

    with open(path + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        db = load(path)
        items = db.setdefault("items", [])
        pairs = parse_pairs(a.pairs)
        note = pairs.pop("note", "")
        if a.cmd == "set":
            want = a.id.lstrip("#").upper()
            match = [i for i in items if i["id"] == want]
            if not match:
                sys.exit(f"no item {want}")
            i = match[0]
            old = i.get("status")
            i.update(pairs)
            what = f"{old} -> {i['status']}" if i.get("status") != old else "updated"
            text = f"{what}{': ' + note if note else ''}"
        else:
            n = int(db.get("nextId", 1))
            i = {"id": f"T{n}", "section": a.section,
                 "kind": {"claude": "task", "user": "action", "external": "blocker"}[a.section],
                 "title": a.title, "status": "waiting" if a.section == "external" else "todo",
                 "created": now(), "updated": now(), **pairs}
            db["nextId"] = n + 1
            items.append(i)
            text = f"added from outside the chat{': ' + note if note else ''}"
        stamp(i, text)
        i["unseen"] = "; ".join(x for x in (i.get("unseen"), text) if x)
        if a.wake:
            i["wake"] = True
        save(path, db)
        print(line(i))


if __name__ == "__main__":
    main()
