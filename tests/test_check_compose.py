"""Offline regression fixtures for the existing Compose source checker."""
import copy
import importlib.util
from pathlib import Path
import tempfile
import unittest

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
                                              "dockerfile: firefox/Dockerfile.esr\n"))

    def test_reject_production_parity_drift(self):
        for name, mutate in {
            "profile": lambda c: c["services"]["firefox"].update(volumes=["esr-profile:/esr-profile"]),
            "fresh args": lambda c: c["services"]["firefox"]["environment"].update(APP_ARGS="-profile /esr-profile"),
            "ports": lambda c: c["services"]["firefox"].pop("ports"),
            "routes": lambda c: c["services"]["firefox"]["labels"].pop(),
            "network": lambda c: c["networks"]["kasm-existing"].update(name="other"),
            "volume": lambda c: c["volumes"]["kasm-profile"].update(name="other"),
            "secrets": lambda c: c["secrets"].pop("driver_api_key"),
            "driver": lambda c: c["services"]["driver"].update(image="other"),
            "build": lambda c: c["services"]["firefox"]["build"].update(dockerfile="firefox/Dockerfile"),
        }.items():
            with self.subTest(name=name), self.assertRaises(checker.CheckError):
                self.check(mutate)

    def test_reject_image_profile_override_or_signing_requirement(self):
        for suffix in ('ENV APP_ARGS="-profile /esr-profile"', "ENV APP_ARGS -profile /esr-profile",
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


if __name__ == "__main__":
    unittest.main()
