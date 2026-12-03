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
            "missing ledger": lambda c: c["services"]["driver"]["volumes"].remove("acceptance-ledger:/var/lib/kasm-driver"),
            "shared ledger": lambda c: c["volumes"]["acceptance-ledger"].update(name="other"),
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


if __name__ == "__main__":
    unittest.main()
