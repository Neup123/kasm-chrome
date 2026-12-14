"""Offline regression fixtures for the existing Compose source checker."""
import copy
import json
import sqlite3
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import yaml

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("check_compose", ROOT / "scripts/check-compose.py")
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class IsolatedSourceTests(unittest.TestCase):
    def setUp(self):
        self.compose = yaml.safe_load((ROOT / "docker-compose.release-acceptance.yml").read_text())
        self.dockerfile = (ROOT / "scripts/Dockerfile.acceptance-bootstrap").read_text()

    def check(self, mutate=None, dockerfile=None):
        data = copy.deepcopy(self.compose)
        if mutate:
            mutate(data)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            (root / "docker-compose.release-acceptance.yml").write_text(yaml.safe_dump(data))
            (root / "scripts/Dockerfile.acceptance-bootstrap").write_text(
                self.dockerfile if dockerfile is None else dockerfile)
            checker.validate_isolated(root)

    def test_exact_repository_source(self):
        checker.validate(ROOT)
        checker.validate_isolated(ROOT)
        self.check()

    def test_reject_topology_drift(self):
        cases = {
            "missing ledger": lambda c: c["services"]["driver"]["volumes"].remove("acceptance-ledger:/var/lib/kasm-driver"),
            "host port": lambda c: c["services"]["driver"].update(ports=["8080:8080"]),
            "bind mount": lambda c: c["services"]["firefox"]["volumes"].append("/tmp:/tmp"),
            "external volume": lambda c: c["volumes"]["acceptance-profile"].update(external=True),
            "explicit volume name": lambda c: c["volumes"]["acceptance-profile"].update(name="other"),
            "external network": lambda c: c["networks"]["acceptance-private"].update(external=True),
            "noninternal network": lambda c: c["networks"]["acceptance-private"].update(internal=False),
            "driver egress": lambda c: c["services"]["driver"]["networks"].update({"acceptance-egress": {}}),
            "init network": lambda c: c["services"]["init"].update(network_mode="host"),
            "writable config": lambda c: c["services"]["driver"]["volumes"].__setitem__(0, "acceptance-managed:/run/managed"),
            "direct route": lambda c: c["services"]["firefox"]["labels"].update({"traefik.enable": "true"}),
            "gateway port": lambda c: c["services"]["gateway"].update(expose=["8081"]),
            "wrong build": lambda c: c["services"]["bootstrap"]["build"].update(dockerfile="driver/Dockerfile"),
            "forced project": lambda c: c.update(name="shared"),
            "privileged": lambda c: c["services"]["driver"].update(privileged=True),
            "missing dependency": lambda c: c["services"]["firefox"].pop("depends_on"),
        }
        for name, mutate in cases.items():
            with self.subTest(name=name), self.assertRaises(checker.CheckError):
                self.check(mutate)

    def test_reject_missing_manifest_copy(self):
        with self.assertRaises(checker.CheckError):
            self.check(dockerfile=self.dockerfile.replace(
                "COPY extension/manifest.json /extension-manifest.json", ""))


class ProductionEsrSourceTests(unittest.TestCase):
    def setUp(self):
        self.release = (ROOT / "docker-compose.yml").read_text()
        self.esr = yaml.safe_load((ROOT / "docker-compose.esr.yml").read_text())
        self.recipe = (ROOT / "firefox/Dockerfile.esr").read_text()
        self.isolated = (ROOT / "docker-compose.esr-test.yml").read_text()

    def check(self, mutate=None, recipe=None):
        data = copy.deepcopy(self.esr)
        if mutate:
            mutate(data)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "firefox").mkdir()
            (root / "docker-compose.yml").write_text(self.release)
            (root / "docker-compose.esr.yml").write_text(yaml.safe_dump(data))
            (root / "docker-compose.esr-test.yml").write_text(self.isolated)
            (root / "firefox/Dockerfile.esr").write_text(self.recipe if recipe is None else recipe)
            checker.validate_production_esr(root)

    def test_exact_repository_source(self):
        checker.validate_production_esr(ROOT)
        self.check()
        self.assertEqual((ROOT / "docker-compose.esr.yml").read_text(),
                         self.release.replace("dockerfile: firefox/Dockerfile\n",
                                              "dockerfile: firefox/Dockerfile.esr\n")
                         .replace("      VNC_PW: ${VNC_PW:?existing VNC secret required}\n",
                                  "      VNC_PW: ${VNC_PW:?existing VNC secret required}\n"
                                  "      KASM_FIREFOX_PROFILE: ${KASM_FIREFOX_PROFILE:?existing Firefox profile relative to /home/kasm-user required}\n"
                                  "      KASM_ALLOW_DOWNGRADE: ${KASM_ALLOW_DOWNGRADE:-0}\n"))

    def test_reject_production_parity_drift(self):
        for name, mutate in {
            "profile": lambda c: c["services"]["firefox"].update(volumes=["esr-profile:/esr-profile"]),
            "missing profile input": lambda c: c["services"]["firefox"]["environment"].pop("KASM_FIREFOX_PROFILE"),
            "default downgrade": lambda c: c["services"]["firefox"]["environment"].update(KASM_ALLOW_DOWNGRADE="1"),
            "missing downgrade input": lambda c: c["services"]["firefox"]["environment"].pop("KASM_ALLOW_DOWNGRADE"),
            "fresh args": lambda c: c["services"]["firefox"]["environment"].update(APP_ARGS="-profile /esr-profile"),
            "ports": lambda c: c["services"]["firefox"].pop("ports"),
            "routes": lambda c: c["services"]["firefox"]["labels"].pop(),
            "network": lambda c: c["networks"]["kasm-existing"].update(name="other"),
            "volume": lambda c: c["volumes"]["kasm-profile"].update(name="other"),
            "secrets": lambda c: c["secrets"].pop("driver_api_key"),
            "missing ledger mount": lambda c: c["services"]["driver"].pop("volumes"),
            "wrong ledger": lambda c: c["volumes"]["driver-ledger"].update(name="${KASM_PROFILE_VOLUME}"),
            "driver": lambda c: c["services"]["driver"].update(image="other"),
            "build": lambda c: c["services"]["firefox"]["build"].update(dockerfile="firefox/Dockerfile"),
        }.items():
            with self.subTest(name=name), self.assertRaises(checker.CheckError):
                self.check(mutate)

    def test_reject_image_profile_override_or_signing_requirement(self):
        for suffix in ('ENV APP_ARGS="-profile /esr-profile"', "ENV APP_ARGS -profile /esr-profile",
                       "ENV MOZ_ALLOW_DOWNGRADE=1", "ENV KASM_ALLOW_DOWNGRADE=1",
                       "RUN python3 verify-xpi.py companion.xpi --require-signature",
                       "COPY artifacts/kasm-agent-signed.xpi /tmp/companion.xpi"):
            with self.subTest(suffix=suffix), self.assertRaises(checker.CheckError):
                self.check(recipe=self.recipe + "\n" + suffix + "\n")


class EsrSourceSelectionTests(unittest.TestCase):
    def test_exact_pin(self):
        checker.validate_esr_source_selection("review/candidate", "a" * 40,
                                              "review/candidate", "a" * 40,
                                              "/docker-compose.esr.yml")

    def test_reject_stale_or_incomplete_selection(self):
        for branch, sha, path in [
            ("review/candidate", "b" * 40, "/docker-compose.esr.yml"),
            ("review/candidate", "HEAD", "/docker-compose.esr.yml"),
            ("review/candidate", "a" * 7, "/docker-compose.esr.yml"),
            ("main", "a" * 40, "/docker-compose.esr.yml"),
            ("review/candidate", "a" * 40, "/docker-compose.yml"),
        ]:
            with self.subTest(branch=branch, sha=sha, path=path), self.assertRaises(checker.CheckError):
                checker.validate_esr_source_selection("review/candidate", "a" * 40,
                                                      branch, sha, path)
        with self.assertRaises(checker.CheckError):
            checker.validate_esr_source_selection("", "a" * 40, "", "a" * 40,
                                                  "/docker-compose.esr.yml")


class ExistingProfileSelectionTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("select_esr_profile", ROOT / "firefox/select-esr-profile.py")
        self.selector = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.selector)

    def test_explicit_profiles_and_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory).resolve()
            for relative in (".mozilla/firefox/kasm", ".config/mozilla/firefox/kasm"):
                profile = home / relative
                profile.mkdir(parents=True)
                for marker in ("prefs.js", "containers.json", "cookies.sqlite", "compatibility.ini"):
                    (profile / marker).write_text("synthetic marker")
                with patch.object(self.selector.os.path, "ismount", return_value=True):
                    self.assertEqual(self.selector.select(home, relative, ""), "-profile " + str(profile))
                    self.assertEqual(self.selector.select(home, relative, "", "1"),
                                     "-profile " + str(profile) + " --allow-downgrade")
                    for invalid_flag in ("true", "yes", "2", "1 --other"):
                        self.assertRaisesRegex(ValueError, "ESR_PROFILE_INVALID_DOWNGRADE_OPT_IN",
                                               self.selector.select, home, relative, "", invalid_flag)
                    self.assertRaisesRegex(ValueError, "ESR_PROFILE_CONFLICTING_APP_ARGS",
                                           self.selector.select, home, relative, "-allow-downgrade")
                    (profile / "cookies.sqlite").unlink()
                    self.assertRaisesRegex(ValueError, "ESR_PROFILE_INCOMPLETE",
                                           self.selector.select, home, relative, "")
                with patch.object(self.selector.os.path, "ismount", return_value=False):
                    self.assertRaisesRegex(ValueError, "ESR_PROFILE_HOME_NOT_MOUNTED",
                                           self.selector.select, home, relative, "")
            (home / "linked").symlink_to(home / ".mozilla/firefox/test.default-release")
            with patch.object(self.selector.os.path, "ismount", return_value=True):
                for invalid in ("../outside", "/absolute", "foo bar", "foo/../bar", "a;cmd"):
                    self.assertRaisesRegex(ValueError, "ESR_PROFILE_INVALID_PATH",
                                           self.selector.select, home, invalid, "")
                for absent in ("missing", "linked"):
                    self.assertRaisesRegex(ValueError, "ESR_PROFILE_NOT_FOUND_OR_SYMLINK",
                                           self.selector.select, home, absent, "")
                self.assertRaisesRegex(ValueError, "ESR_PROFILE_REQUIRED", self.selector.select, home, "", "")
                self.assertEqual(self.selector.select(home, "", "-profile /esr-profile"), "-profile /esr-profile")
                self.assertRaisesRegex(ValueError, "ESR_PROFILE_DOWNGRADE_REQUIRES_EXISTING_PROFILE",
                                       self.selector.select, home, "", "-profile /esr-profile", "1")


class ContainerCompatibilityTests(ExistingProfileSelectionTests):
    def metadata(self, version):
        rows = [
            {"userContextId": 1, "public": True, "icon": "fingerprint", "color": "blue"},
            {"userContextId": 6, "public": True, "icon": "circle", "color": "blue", "name": "Fixture"},
            {"userContextId": 5, "public": False, "icon": "", "color": "", "name": "userContextIdInternal.thumbnail", "accessKey": ""},
            {"userContextId": 4294967295, "public": False, "icon": "", "color": "", "name": "userContextIdInternal.webextStorageLocal", "accessKey": ""},
        ]
        if version != 8:
            rows[0]["l10nId"] = "user-context-personal" + ("2" if version == 7 else "")
        result = {"version": version, "lastUserContextId": 6, "identities": rows}
        if version == 8:
            result["siteAssociations"] = {}
        return result

    def test_exact_reverse_migration(self):
        for version in (7, 8):
            data = self.metadata(version)
            old = copy.deepcopy(data)
            self.assertEqual(self.selector.compatible_metadata(data, "1"), self.metadata(6))
            self.assertEqual(data, old)
            with self.assertRaisesRegex(ValueError, "ESR_PROFILE_CONTAINER_DOWNGRADE_REQUIRES_OPT_IN"):
                self.selector.compatible_metadata(data, "0")
        self.assertIsNone(self.selector.compatible_metadata(self.metadata(6), "0"))

    def test_fail_closed_unknown_schema_or_semantics(self):
        for mutate in (
            lambda d: d.update(version=9),
            lambda d: d.update(siteAssociations={"fixture.invalid":6}),
            lambda d: d["identities"][1].update(userContextId=1),
            lambda d: d["identities"][1].update(userContextId=7),
            lambda d: d["identities"][1].update(policy=True),
            lambda d: d["identities"].pop(),
            lambda d: d["identities"][0].update(userContextId=4, public=False),
            lambda d: d.update(extra="unknown"),
        ):
            data = self.metadata(8)
            mutate(data)
            with self.assertRaises(ValueError):
                self.selector.compatible_metadata(data, "1")

    def test_atomic_conversion_and_read_only_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory)
            path = p / "containers.json"
            original = json.dumps(self.metadata(8)).encode()
            path.write_bytes(original)
            (p / "compatibility.ini").write_text("LastVersion=160.0.1_20261201000000/20261201000000\n")
            with sqlite3.connect(p / "cookies.sqlite") as db:
                db.execute("PRAGMA user_version=18")
            with self.assertRaisesRegex(ValueError, "ESR_PROFILE_UNSUPPORTED_COOKIE_SCHEMA"):
                self.selector.prepare_profile(p, "1")
            self.assertEqual(path.read_bytes(), original)
            with sqlite3.connect(p / "cookies.sqlite") as db:
                db.execute("PRAGMA user_version=17")
            cookie_bytes = (p / "cookies.sqlite").read_bytes()
            with patch.object(self.selector.subprocess, "run") as process:
                process.return_value.returncode = 0
                with self.assertRaisesRegex(ValueError, "ESR_PROFILE_BROWSER_NOT_STOPPED"):
                    self.selector.prepare_profile(p, "1")
                self.assertEqual(path.read_bytes(), original)
                process.return_value.returncode = 1
                self.selector.prepare_profile(p, "1")
            backups = list(p.glob(".kasm-containers-before-downgrade-*"))
            self.assertEqual(len(backups), 1)
            self.assertEqual(backups[0].read_bytes(), original)
            self.assertEqual(backups[0].stat().st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(path.read_bytes()), self.metadata(6))
            self.assertEqual((p / "cookies.sqlite").read_bytes(), cookie_bytes)
            (p / "compatibility.ini").write_text("LastVersion=153.9.0_20261201000000/20261201000000\n")
            before = path.stat().st_mtime_ns
            self.selector.prepare_profile(p, "0")
            self.assertEqual(path.stat().st_mtime_ns, before)
            self.assertEqual(list(p.glob(".kasm-containers-before-downgrade-*")), backups)



class PlannedShutdownProcessTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("shutdown", ROOT / "firefox/orderly-shutdown.py")
        self.hook = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.hook)

    def test_native_helper_is_not_an_independent_browser(self):
        # Main process, a helper without -contentproc, and an indirect child.
        lineage = {100:1, 101:100, 102:101, 103:100}
        browsers = {100:(True, True, False), 101:(False, False, False),
                    102:(False, False, True), 103:(True, True, True)}
        self.assertEqual(self.hook.select_parent(lineage, browsers), 100)

    def test_independent_browser_or_second_exact_parent_refused(self):
        lineage = {100:1, 101:100, 105:1}
        for extra in ((False, False, False), (False, True, False), (True, True, False)):
            with self.subTest(extra=extra), self.assertRaises(RuntimeError):
                self.hook.select_parent(lineage, {100:(True,True,False), 101:(False,False,True), 105:extra})
        with self.assertRaises(RuntimeError):
            self.hook.select_parent({100:1}, {100:(False,True,False)})

if __name__ == "__main__":
    unittest.main()
