"""A stand-in for `docker` and `ctr` that models Docker 29.2.1's image RECORDS on the
containerd image store, for scripts/__tests__/deployProdRegistry.test.sh. No real
Docker is touched.

Rules it follows (moby docker-v29.2.1, daemon/containerd/):
- tag pull: moves the tag, deletes the NEW image's dangling record, then makes
  moby-dangling@<old image> for whatever the tag pointed to before, even if that image
  has other records. A pull that fails or is cancelled first skips that last step.
- docker tag: returns early if the name already points to the image. Otherwise, if the
  replaced name was the old image's LAST record, makes its dangling record first; then
  makes the new name; then, AS A SEPARATE STEP, deletes the new image's dangling record.
- an image ID resolves only through records (no record: "No such image").
- prune -a keeps only each existing container's Config.Image name and
  moby-dangling@<its image>. Everything else goes.

Faults, hooks and late ("pending") effects are set by the test through `fake.py ctl`.
State lives in the JSON file named by $FAKE_STATE.
"""
import json
import os
import re
import sys

STATE = os.environ["FAKE_STATE"]
ID_RE = re.compile(r"^sha256:[0-9a-f]{64}$")


def load():
    with open(STATE, encoding="utf-8") as f:
        return json.load(f)


def save(s):
    with open(STATE, "w", encoding="utf-8") as f:
        json.dump(s, f, indent=1, sort_keys=True)


def die(msg, code=1):
    sys.stderr.write(msg + "\n")
    raise SystemExit(code)


# ---- records ---------------------------------------------------------------------
def dangling(d):
    return "moby-dangling@" + d


def count(s, d):
    return sum(1 for t in s["records"].values() if t == d)


def resolve(s, ref):
    if ID_RE.match(ref):
        if count(s, ref):
            return ref
        die("Error response from daemon: No such image: " + ref)
    if ref in s["records"]:
        return s["records"][ref]
    die("Error response from daemon: No such image: " + ref)


def ensure_dangling(s, d):
    s["records"].setdefault(dangling(d), d)


def apply(s, action):
    kind = action[0]
    if kind == "delete":
        s["records"].pop(action[1], None)
    elif kind == "set":
        s["records"][action[1]] = action[2]
    elif kind == "publish":
        s["registry"][action[1]] = action[2]
    elif kind == "tag":
        tag(s, action[1], action[2], late=True)
    elif kind == "touch":
        open(action[1], "a").close()
    elif kind == "kill":  # the docker/ctr shim sends it, so it works under Git Bash too
        with open(os.path.join(os.path.dirname(STATE), "killreq"), "w") as f:
            f.write(action[1])
    elif kind == "pending":
        for a in s["pending"]:
            apply(s, a)
        s["pending"] = []
    elif kind == "container":  # a container for this service starts running this image
        c = s["containers"].setdefault(action[1], {"gen": 0})
        c.update(image=action[2], config_image=s["prefix"] + action[1] + ":main", running=True, gen=c["gen"] + 1)
    elif kind == "break_log":  # the deploy log can no longer be written, like a full disk
        out = open(os.path.join(os.path.dirname(STATE), "out"), encoding="utf-8").read()
        m = re.search(r"output in (/tmp/deploy-[A-Za-z0-9]+\.log)", out)
        if m and os.path.isfile(m.group(1)):
            os.remove(m.group(1))
            os.mkdir(m.group(1))  # a directory: every `>>` to it fails, even for root
            open(os.path.join(os.path.dirname(STATE), "log_broken"), "w").close()
    elif kind == "fault":
        s["faults"][action[1]] = action[2]
    else:
        die("fake: unknown action %r" % (action,))


def hooks(s, when, line):
    for h in s["hooks"]:
        if h["when"] != when or h["match"] not in line:
            continue
        h["seen"] = h.get("seen", 0) + 1
        if h["seen"] == h.get("nth", 1):
            for a in h["do"]:
                apply(s, a)


def fault(s, key):
    return s["faults"].get(key)


def tag(s, src, dst, late=False):
    target = resolve(s, src)
    mode = None if late else fault(s, "tag:" + dst)
    if mode == "fail_before":
        die("Error response from daemon: tag failed", 1)
    if mode == "timeout_late":  # nothing yet; the whole tag lands later
        s["pending"].append(["tag", target, dst])
        return 124
    if mode == "ok_no_change":  # exits 0 but the tag did not move
        return 0
    recs = s["records"]
    if recs.get(dst) == target:
        return 0
    if dst in recs:
        old = recs[dst]
        last = count(s, old) == 1
        # Docker counts the old image's records, THEN acts on that count. A record deleted
        # in between is not noticed (the "tag_counted" hook models that gap).
        hooks(s, "tag_counted", s.get("line", ""))
        if last:
            ensure_dangling(s, old)
        recs.pop(dst, None)
    recs[dst] = target
    hooks(s, "tag_named", s.get("line", ""))
    if mode == "timeout_pending":  # the name moved; its deletion lands later
        s["pending"].append(["delete", dangling(target)])
        return 124
    recs.pop(dangling(target), None)
    return 1 if mode == "fail_after" else 0


def pull(s, ref):
    mode = fault(s, "pull:" + ref)
    if mode == "fail":
        die("Error response from daemon: pull failed")
    if ref not in s["registry"]:
        die("Error response from daemon: manifest unknown")
    new = s["registry"][ref]
    old = s["records"].get(ref)
    if mode == "late_move":
        s["pending"].append(["set", ref, new])
        die("context canceled")
    s["records"][ref] = new
    if mode == "cancel_after_move":
        die("context canceled")
    s["records"].pop(dangling(new), None)
    if old and old != new and mode != "no_dangling":
        ensure_dangling(s, old)
    print("Digest: " + new)
    return 0


def prune(s):
    keep = set()
    for c in s["containers"].values():
        keep.add(c["config_image"])
        keep.add(dangling(c["image"]))
    s["records"] = {n: t for n, t in s["records"].items() if n in keep}


def cid_of(svc, gen):
    import hashlib
    return hashlib.sha256(("%s-%d" % (svc, gen)).encode()).hexdigest()


def container_by_cid(s, cid):
    for svc, c in s["containers"].items():
        if cid_of(svc, c["gen"]) == cid:
            return svc, c
    die("Error: No such object: " + cid)


# ---- commands ----------------------------------------------------------------------
def compose(s, args):
    while args and args[0] in ("-p", "-f"):
        args = args[2:]
    sub, rest = args[0], args[1:]
    if sub == "config":
        print("\n".join(s["compose_images"]))
        return 0
    if sub == "ps":
        if fault(s, "ps") == "fail":
            die("Cannot connect to the Docker daemon")
        svc = rest[-1]
        c = s["containers"].get(svc)
        if c and c["running"]:
            print(cid_of(svc, c["gen"]))
        return 0
    if sub == "up":
        svcs, skip = [], False
        for a in rest:
            if skip:
                skip = False
            elif a == "--pull":
                skip = True
            elif not a.startswith("-"):
                svcs.append(a)
        mode = fault(s, "up")
        if mode == "fail_before":
            die("compose up failed")
        if mode == "noop":
            return 0
        s["up_ran"] = True
        for svc in svcs:
            ref = s["prefix"] + svc + ":main"
            if ref not in s["records"]:
                die("No such image: " + ref)
            c = s["containers"].setdefault(svc, {"gen": 0})
            c.update(image=s["records"][ref], config_image=ref, running=True, gen=c["gen"] + 1)
        return 1 if mode == "fail_after" else 0
    die("fake compose: unsupported " + sub)


def docker(s, args):
    if args[:3] == ["buildx", "imagetools", "inspect"]:
        ref = args[3]
        if ref not in s["registry"]:
            die("ERROR: " + ref + ": not found")
        print("Name:      " + ref + "\nMediaType: application/vnd.oci.image.manifest.v1+json\nDigest:    " + s["registry"][ref])
        return 0
    if args[0] == "compose":
        return compose(s, args[1:])
    if args[0] == "inspect":
        fmt, cid = args[2], args[3]
        _, c = container_by_cid(s, cid)
        if fmt == "{{.Image}}":
            if fault(s, "inspect") == "fail":
                die("Cannot connect to the Docker daemon")
            print(c["image"])
        elif fmt == "{{.Config.Image}}":
            print(c["config_image"])
        elif fmt == "{{.State.Status}}":
            print(s.get("status", "running"))
        return 0
    if args[:2] == ["image", "inspect"]:
        if fault(s, "image_inspect:" + args[-1]) == "empty":  # answers 0 with no ID
            return 0
        print(resolve(s, args[-1]))
        return 0
    if args[0] == "tag":
        return tag(s, args[1], args[2])
    if args[0] == "pull":
        return pull(s, args[1])
    if args[0] == "exec":
        if "printenv" in args:
            print(s.get("env", {}).get(args[-1], ""))
        return 0
    die("fake docker: unsupported " + " ".join(args))


def ctr(s, args):
    # ctr -n moby images ls [-q] FILTER
    if fault(s, "ctr") == "fail":
        die("ctr: cannot access socket")
    rest = args[args.index("ls") + 1:]
    quiet = "-q" in rest
    rest = [a for a in rest if a != "-q"]
    filt = rest[0] if rest else ""
    if fault(s, "ctr:" + filt) == "fail":  # only this one filter fails
        die("ctr: cannot access socket")
    rows = sorted(s["records"].items())
    for f in (rest[0].split(",") if rest else []):
        m = re.match(r"^(name|target\.digest)==(.+)$", f)
        if not m:
            die("ctr: failed to list images: filters: parse error")
        key, val = m.groups()
        rows = [(n, t) for n, t in rows if (n if key == "name" else t) == val]
    if not quiet:
        print("REF TYPE DIGEST SIZE PLATFORMS LABELS")
    for n, t in rows:
        print(n if quiet else "%s application/vnd.oci.image.manifest.v1+json %s 1.0 MiB linux/amd64 -" % (n, t))
    if fault(s, "ctr_extra:" + filt):  # an unexpected extra line in the output
        print("repo/unexpected:line")
    return 0


def ctl(s, args):
    """Test controls: fake.py ctl <command> ..."""
    cmd = args[0]
    if cmd == "show":
        print(json.dumps(s["records"], sort_keys=True))
    elif cmd == "names":  # names pointing at a target
        print(" ".join(sorted(n for n, t in s["records"].items() if t == args[1])))
    elif cmd == "target":
        print(s["records"].get(args[1], ""))
    elif cmd == "running":
        c = s["containers"].get(args[1])
        print(c["image"] if c and c["running"] else "")
    elif cmd == "json":  # merge a JSON object into the state
        s.update(json.loads(args[1]))
    elif cmd == "apply":
        apply(s, json.loads(args[1]))
    elif cmd == "prune":
        prune(s)
    elif cmd == "calls":
        print("\n".join(s["calls"]))
    else:
        die("fake ctl: unknown " + cmd)
    return 0


def main():
    tool, args = sys.argv[1], sys.argv[2:]
    s = load()
    if tool == "ctl":
        rc = ctl(s, args)
        save(s)
        return rc
    line = tool + " " + " ".join(args)
    s["calls"].append(line)
    s["line"] = line
    hooks(s, "before", line)
    save(s)
    try:
        rc = docker(s, args) if tool == "docker" else ctr(s, args)
    except SystemExit:
        save(s)
        s = load()
        hooks(s, "after", line)
        save(s)
        raise
    save(s)
    s = load()
    hooks(s, "after", line)
    save(s)
    return rc


if __name__ == "__main__":
    sys.exit(main())
