#!/usr/bin/env python3
"""Resolve one existing profile and prevent known destructive schema downgrades."""
import os
import json
import sqlite3
import subprocess
import tempfile
from pathlib import Path
import re
import sys

# Exact Mozilla source tags: FIREFOX_153_9_0esr_RELEASE and
# FIREFOX_160_0_1_RELEASE, ContextualIdentityService and CookiePersistentStorage.
# Never touch cookie rows, storage directories, or numerical identity IDs.
CONTAINER_VERSION = 6
COOKIE_SCHEMA = 17
MAX_ID = 4294967295
DEFAULT_LABELS = {i: "user-context-" + label for i, label in
                  enumerate(("personal", "work", "banking", "shopping"), 1)}
PRIVATE_NAMES = {"userContextIdInternal.thumbnail", "userContextIdInternal.webextStorageLocal"}
IDENTITY_KEYS = {"userContextId", "public", "icon", "color", "name", "l10nId", "accessKey"}

def require(condition, code):
    if not condition:
        raise ValueError(code)

def compatible_metadata(data, allow_downgrade):
    require(isinstance(data, dict), "ESR_PROFILE_INVALID_CONTAINER_METADATA")
    version = data.get("version")
    require(type(version) is int and version in (6, 7, 8),
            "ESR_PROFILE_UNSUPPORTED_CONTAINER_VERSION")
    require(set(data) <= {"version", "lastUserContextId", "identities", "siteAssociations"},
            "ESR_PROFILE_UNKNOWN_CONTAINER_FIELDS")
    require(data.get("siteAssociations", {}) == {}, "ESR_PROFILE_UNSUPPORTED_SITE_ASSOCIATIONS")
    if version != CONTAINER_VERSION:
        require(allow_downgrade == "1", "ESR_PROFILE_CONTAINER_DOWNGRADE_REQUIRES_OPT_IN")
    identities = data.get("identities")
    last = data.get("lastUserContextId")
    require(isinstance(identities, list) and identities and type(last) is int and 0 <= last < MAX_ID,
            "ESR_PROFILE_INVALID_CONTAINER_METADATA")
    seen = set()
    private = set()
    converted = []
    for identity in identities:
        require(isinstance(identity, dict) and set(identity) <= IDENTITY_KEYS,
                "ESR_PROFILE_UNKNOWN_IDENTITY_FIELDS")
        item = identity.copy()
        uid = item.get("userContextId")
        require(type(uid) is int and 0 < uid <= MAX_ID and uid not in seen
                and type(item.get("public")) is bool,
                "ESR_PROFILE_INVALID_CONTAINER_ID")
        seen.add(uid)
        require(uid == MAX_ID or uid <= last, "ESR_PROFILE_INVALID_CONTAINER_COUNTER")
        require(all(isinstance(item.get(k), str) for k in ("icon", "color")),
                "ESR_PROFILE_INVALID_CONTAINER_METADATA")
        if "name" in item:
            require(isinstance(item["name"], str), "ESR_PROFILE_INVALID_CONTAINER_METADATA")
        if item["public"]:
            require(uid < MAX_ID, "ESR_PROFILE_INVALID_CONTAINER_ID")
            label = item.get("l10nId")
            if version == 8:
                require(label is None, "ESR_PROFILE_UNKNOWN_CONTAINER_LABEL")
                if not item.get("name"):
                    require(uid in DEFAULT_LABELS, "ESR_PROFILE_UNKNOWN_CONTAINER_LABEL")
                    item["l10nId"] = DEFAULT_LABELS[uid]
            elif label is not None:
                require(uid in DEFAULT_LABELS and label in
                        ({DEFAULT_LABELS[uid]} if version == 6 else
                         {DEFAULT_LABELS[uid], DEFAULT_LABELS[uid] + "2"}),
                        "ESR_PROFILE_UNKNOWN_CONTAINER_LABEL")
                item["l10nId"] = DEFAULT_LABELS[uid]
            require(bool(item.get("name") or item.get("l10nId")), "ESR_PROFILE_UNKNOWN_CONTAINER_LABEL")
        else:
            name = item.get("name")
            require(name in PRIVATE_NAMES and name not in private and "l10nId" not in item
                    and (uid == MAX_ID) == (name == "userContextIdInternal.webextStorageLocal"),
                    "ESR_PROFILE_UNSUPPORTED_PRIVATE_IDENTITY")
            private.add(name)
        converted.append(item)
    require(private == PRIVATE_NAMES, "ESR_PROFILE_MISSING_PRIVATE_IDENTITIES")
    if version == CONTAINER_VERSION:
        return None
    return {"version": CONTAINER_VERSION, "lastUserContextId": last, "identities": converted}

def write_private(directory, prefix, content):
    fd, filename = tempfile.mkstemp(prefix=prefix, dir=directory)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        return Path(filename)
    except BaseException:
        Path(filename).unlink(missing_ok=True)
        raise

def prepare_profile(profile, allow_downgrade):
    # Reject an unreviewed browser generation or cookie schema. Read only the
    # SQLite schema version; no cookie data is selected, copied or logged.
    compatibility = (profile / "compatibility.ini").read_text()
    match = re.search(r"(?m)^LastVersion=(\d+(?:\.\d+){1,2})(?:esr)?_", compatibility)
    require(match and (match.group(1).startswith("153.") or match.group(1) == "160.0.1"),
            "ESR_PROFILE_UNREVIEWED_BROWSER_VERSION")
    if match.group(1) == "160.0.1":
        require(allow_downgrade == "1", "ESR_PROFILE_DOWNGRADE_REQUIRES_OPT_IN")
    try:
        conn = sqlite3.connect((profile / "cookies.sqlite").as_uri() + "?mode=ro", uri=True, timeout=1)
        try:
            schema = conn.execute("PRAGMA user_version").fetchone()[0]
        finally:
            conn.close()
    except sqlite3.Error:
        raise ValueError("ESR_PROFILE_COOKIE_SCHEMA_UNREADABLE") from None
    require(schema == COOKIE_SCHEMA, "ESR_PROFILE_UNSUPPORTED_COOKIE_SCHEMA")
    path = profile / "containers.json"
    original = path.read_bytes()
    try:
        data = json.loads(original)
    except (ValueError, UnicodeError):
        raise ValueError("ESR_PROFILE_INVALID_CONTAINER_METADATA") from None
    converted = compatible_metadata(data, allow_downgrade)
    if converted is None:
        print("ESR_PROFILE_CONTAINER_SCHEMA_OK version=6 cookie_schema=17", file=sys.stderr)
        return
    # Never change container metadata while a browser is running.
    for name in ("firefox", "firefox-esr"):
        result = subprocess.run(["pgrep", "-x", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        require(result.returncode == 1, "ESR_PROFILE_BROWSER_NOT_STOPPED")
    # Keep one private original per conversion, with a unique name. Atomic
    # replace preserves the live file if validation or backup fails. No cookie
    # backup is created here; a full offline profile backup remains necessary.
    backup = write_private(profile, ".kasm-containers-before-downgrade-", original)
    require(backup.read_bytes() == original, "ESR_PROFILE_METADATA_BACKUP_FAILED")
    replacement = write_private(profile, ".kasm-containers-replacement-",
                                (json.dumps(converted, ensure_ascii=False) + "\n").encode())
    try:
        require(path.read_bytes() == original, "ESR_PROFILE_CONTAINER_METADATA_CHANGED")
        os.replace(replacement, path)
        require(json.loads(path.read_bytes()) == converted, "ESR_PROFILE_CONTAINER_WRITE_FAILED")
        fd = os.open(profile, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        replacement.unlink(missing_ok=True)
    print("ESR_PROFILE_CONTAINER_MIGRATION_OK from=" + str(data["version"]) + " to=6 cookie_schema=17",
          file=sys.stderr)

def select(home, relative, app_args, allow_downgrade="0", prepare=False):
    if allow_downgrade not in ("0", "1"):
        raise ValueError("ESR_PROFILE_INVALID_DOWNGRADE_OPT_IN")
    if not relative:
        if allow_downgrade == "1":
            raise ValueError("ESR_PROFILE_DOWNGRADE_REQUIRES_EXISTING_PROFILE")
        if app_args == "-profile /esr-profile" and os.path.ismount("/esr-profile"):
            return app_args
        raise ValueError("ESR_PROFILE_REQUIRED")
    if app_args:
        raise ValueError("ESR_PROFILE_CONFLICTING_APP_ARGS")
    if not re.fullmatch(r"[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*", relative) or any(
        part in (".", "..") for part in relative.split("/")
    ):
        raise ValueError("ESR_PROFILE_INVALID_PATH")
    home = Path(home)
    if not os.path.ismount(home):
        raise ValueError("ESR_PROFILE_HOME_NOT_MOUNTED")
    profile = home / relative
    if profile.resolve() != profile or not profile.is_dir():
        raise ValueError("ESR_PROFILE_NOT_FOUND_OR_SYMLINK")
    for marker in ("prefs.js", "containers.json", "cookies.sqlite", "compatibility.ini"):
        file = profile / marker
        if not file.is_file() or file.is_symlink() or file.stat().st_size == 0:
            raise ValueError("ESR_PROFILE_INCOMPLETE")
    if not os.access(profile, os.R_OK | os.W_OK | os.X_OK):
        raise ValueError("ESR_PROFILE_NOT_WRITABLE")
    # Native opt-in only, scoped to the validated existing directory.
    # Never edit compatibility.ini or allow arbitrary startup arguments.
    if prepare:
        prepare_profile(profile, allow_downgrade)
    return "-profile " + str(profile) + (" --allow-downgrade" if allow_downgrade == "1" else "")

if __name__ == "__main__":
    try:
        if os.environ.get("MOZ_ALLOW_DOWNGRADE"):
            raise ValueError("ESR_PROFILE_DOWNGRADE_OVERRIDE_FORBIDDEN")
        args = select("/home/kasm-user", os.environ.get("KASM_FIREFOX_PROFILE", ""),
                      os.environ.get("APP_ARGS", ""), os.environ.get("KASM_ALLOW_DOWNGRADE", "0"), prepare=True)
        print("ESR_PROFILE_SELECTION_OK allow_downgrade=" + ("1" if args.endswith(" --allow-downgrade") else "0"), file=sys.stderr)
        print(args)
    except (ValueError, OSError) as exc:
        print(str(exc) if isinstance(exc, ValueError) and str(exc).startswith("ESR_PROFILE_")
              else "ESR_PROFILE_CHECK_FAILED", file=sys.stderr)
        sys.exit(1)
