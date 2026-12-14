#!/usr/bin/env python3
"""Resolve one explicit pre-existing profile, without creating or changing it."""
import os
from pathlib import Path
import re
import sys

def select(home, relative, app_args, allow_downgrade="0"):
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
    return "-profile " + str(profile) + (" --allow-downgrade" if allow_downgrade == "1" else "")

if __name__ == "__main__":
    try:
        if os.environ.get("MOZ_ALLOW_DOWNGRADE"):
            raise ValueError("ESR_PROFILE_DOWNGRADE_OVERRIDE_FORBIDDEN")
        args = select("/home/kasm-user", os.environ.get("KASM_FIREFOX_PROFILE", ""),
                      os.environ.get("APP_ARGS", ""), os.environ.get("KASM_ALLOW_DOWNGRADE", "0"))
        print("ESR_PROFILE_SELECTION_OK allow_downgrade=" + ("1" if args.endswith(" --allow-downgrade") else "0"), file=sys.stderr)
        print(args)
    except (ValueError, OSError) as exc:
        print(str(exc) if isinstance(exc, ValueError) and str(exc).startswith("ESR_PROFILE_")
              else "ESR_PROFILE_CHECK_FAILED", file=sys.stderr)
        sys.exit(1)
