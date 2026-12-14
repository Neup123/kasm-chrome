#!/usr/bin/env python3
"""Check the deployment's named controls without printing resolved configuration.

Requires PyYAML. This checks the source Compose/policy/image contract, and can
check operator-supplied runtime parameter shapes. It cannot validate Docker's
implementation, live proxy state, actual volume identity, signing trust, Firefox
installation, or ChatGPT interaction. Those are separate acceptance gates.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys
import subprocess

import yaml


ROOT = Path(__file__).resolve().parents[1]
EXTENSION_ID = "kasm-agent@chabad.gr"
RUNTIME_NAMES = (
    "DRIVER_IMAGE_TAG", "KASM_PROFILE_VOLUME", "KASM_DRIVER_LEDGER_VOLUME", "KASM_DOCKER_NETWORK",
    "DRIVER_PUBLIC_HOST", "TRAEFIK_HTTPS_ENTRYPOINT", "TRAEFIK_CERTRESOLVER",
    "BROWSER_AUTH_MIDDLEWARES", "BROWSER_SERVERSTRANSPORT",
)


class CheckError(Exception):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise CheckError(message)


def labels(service: dict) -> dict[str, str]:
    entries = service.get("labels", {})
    if isinstance(entries, dict):
        return {str(k): str(v) for k, v in entries.items()}
    result = {}
    for item in entries:
        key, sep, value = item.partition("=")
        require(bool(sep), "Every label must have a key and value")
        require(key not in result, "Duplicate label key")
        result[key] = value
    return result


EXTERNAL_RESOURCE_NAME = re.compile(
    r"(?:[A-Za-z0-9][A-Za-z0-9_.-]*|\$\{[A-Za-z_][A-Za-z0-9_]*(?::-[A-Za-z0-9][A-Za-z0-9_.-]*)?\})"
)


def validate_external_resource_names(compose: dict) -> None:
    """Enforce Coolify's external volume/network name validator on source YAML."""
    for category in ("volumes", "networks"):
        for resource_key, resource in compose.get(category, {}).items():
            if isinstance(resource, dict) and resource.get("external") is True:
                name = resource.get("name")
                require(
                    isinstance(name, str) and bool(EXTERNAL_RESOURCE_NAME.fullmatch(name)),
                    f"Invalid external Docker Compose {category[:-1]} name for {resource_key}: "
                    "only literal Docker names or ${NAME} / ${NAME:-default} are allowed",
                )


def validate(root: Path) -> None:
    compose = yaml.safe_load((root / "docker-compose.yml").read_text())
    validate_external_resource_names(compose)
    require(set(compose["services"]) == {"firefox", "driver"}, "Expected exactly firefox and driver services")
    firefox = compose["services"]["firefox"]
    driver = compose["services"]["driver"]
    require(firefox.get("ports") == ["6901:6901"], "Firefox must preserve published port 6901 only")
    require(firefox.get("volumes") == ["kasm-profile:/home/kasm-user"], "Firefox must preserve the home volume mount")
    require(firefox.get("shm_size") == "512mb", "Firefox shared memory must stay 512mb")
    require(driver.get("volumes") == ["driver-ledger:/var/lib/kasm-driver"], "Driver acceptance ledger mount required")
    require(compose["volumes"]["driver-ledger"] == {"name": "${KASM_DRIVER_LEDGER_VOLUME:?dedicated ledger volume name required}"}, "Dedicated persistent Compose-managed acceptance ledger required")
    require(driver["environment"].get("KASM_DRIVER_LEDGER_BOOTSTRAP") == "${KASM_DRIVER_LEDGER_BOOTSTRAP:-0}", "Production ledger bootstrap must be explicit and off by default")
    require(not driver.get("ports"), "Driver must not publish any port")
    require(driver.get("expose") == ["8080"], "Driver internal port must be 8080")
    require(not driver.get("read_only"), "Environment-backed Compose secrets require a writable container filesystem")
    require(driver.get("user") == "1000:1000", "Driver must run as the secret-file owner UID 1000")
    require(driver.get("cap_drop") == ["ALL"], "Driver must drop all Linux capabilities")
    require("no-new-privileges:true" in driver.get("security_opt", []), "Driver must prevent privilege escalation")
    for service in (firefox, driver):
        require("entrypoint" not in service and "command" not in service, "Do not replace image startup")
        require(service.get("restart") == "unless-stopped", "Both services must reconnect after app restart")
        require(not service.get("privileged"), "Privileged containers are forbidden")
        require("kasm-existing" in service.get("networks", {}), "Both services must share the existing network")

    volume = compose["volumes"]["kasm-profile"]
    require(volume.get("external") is True, "Existing profile volume must be external to prevent recreation/deletion")
    require(volume.get("name") == "${KASM_PROFILE_VOLUME}", "Exact existing profile volume variable is required")
    network = compose["networks"]["kasm-existing"]
    require(network.get("external") is True, "Existing Docker network must remain external")
    require(network.get("name") == "${KASM_DOCKER_NETWORK}", "Exact existing network variable is required")

    secrets = compose.get("secrets", {})
    require(secrets == {
        "driver_managed_storage": {"environment": "DRIVER_MANAGED_STORAGE"},
        "driver_api_key": {"environment": "DRIVER_API_KEY"},
    }, "Secrets must originate from the native environment-backed secret mechanism")
    require(len(firefox.get("secrets", [])) == 1, "Firefox must receive only the managed WS secret")
    managed = firefox["secrets"][0]
    require(managed.get("source") == "driver_managed_storage", "Wrong Firefox managed-storage source")
    require(managed.get("target") == f"/usr/lib/mozilla/managed-storage/{EXTENSION_ID}.json", "Wrong Firefox native managed-storage path")
    for service in (firefox, driver):
        for secret in service.get("secrets", []):
            require(secret.get("uid") == "1000" and secret.get("gid") == "1000" and secret.get("mode") == 0o400,
                    "Secret files must be readable only by UID 1000")
    require({entry["source"] for entry in driver.get("secrets", [])} == set(secrets), "Driver must receive both declared secrets")
    require(driver["environment"].get("DRIVER_MANAGED_STORAGE_FILE") == "/run/secrets/driver_managed_storage", "Driver managed-storage filename mismatch")
    require(driver["environment"].get("DRIVER_API_KEY_FILE") == "/run/secrets/driver_api_key", "Driver API key filename mismatch")

    flabels, dlabels = labels(firefox), labels(driver)
    for label in (*flabels.values(), *dlabels.values()):
        require("gzip" not in label.lower(), "Gzip middleware must remain disabled")
    require(flabels.get("traefik.http.routers.kasm-agent-browser.middlewares", "").startswith("${BROWSER_AUTH_MIDDLEWARES:?"), "Browser middleware chain must be supplied from live settings")
    require(flabels.get("traefik.http.services.kasm-agent-browser.loadbalancer.server.port") == "6901", "Browser proxy target changed")
    require(flabels.get("traefik.http.services.kasm-agent-browser.loadbalancer.server.scheme") == "https", "Kasm backend requires HTTPS")
    require(flabels.get("traefik.http.services.kasm-agent-browser.loadbalancer.serverstransport", "").startswith("${BROWSER_SERVERSTRANSPORT:?"), "Preserve the existing Kasm TLS transport")
    rule = dlabels.get("traefik.http.routers.kasm-agent-api.rule", "")
    require(rule == "Host(`${DRIVER_PUBLIC_HOST:?existing browser hostname required}`) && (Path(`/agent-driver/v1`) || PathPrefix(`/agent-driver/v1/`))", "Only the exact API prefix may be routed publicly")
    require(int(dlabels["traefik.http.routers.kasm-agent-api.priority"]) > int(flabels["traefik.http.routers.kasm-agent-browser.priority"]), "API route must be more specific than browser root")
    require(dlabels.get("traefik.http.routers.kasm-agent-api.tls") == "true", "API must use HTTPS")
    require(dlabels.get("traefik.http.services.kasm-agent-api.loadbalancer.server.port") == "8080", "Driver proxy target changed")
    require(not any("middlewares" in key for key in dlabels), "Do not inject browser login/header middleware into the API route")

    policy = json.loads((root / "firefox/policies.json").read_text())["policies"]
    extension = policy["ExtensionSettings"][EXTENSION_ID]
    require(extension == {"installation_mode": "force_installed", "install_url": "file:///opt/kasm-driver/companion.xpi"}, "Policy must force-install the local signed artifact")
    require("3rdparty" not in policy, "Do not bake runtime secrets into policies.json")
    dockerfile = (root / "firefox/Dockerfile").read_text()
    require("FROM kasmweb/firefox:1.18.0-rolling-weekly" in dockerfile, "Kasm base image version changed")
    directives = [line.split(None, 1)[0].upper() for line in dockerfile.splitlines() if line.strip() and not line.startswith("#")]
    require("ENTRYPOINT" not in directives and "CMD" not in directives, "Firefox image must inherit Kasm startup unchanged")
    require("--require-signature" in dockerfile, "Image build must check the signed artifact")
    require("/etc/firefox/policies/policies.json" in dockerfile, "Firefox policy install path missing")


def validate_production_esr(root: Path) -> None:
    """Enforce complete production topology parity, except browser recipe and explicit profile input.

    The image must refuse implicit profile selection. This is a source
    check; it does not prove the configured path matches the live profile.
    """
    production = yaml.safe_load((root / "docker-compose.yml").read_text())
    esr = yaml.safe_load((root / "docker-compose.esr.yml").read_text())
    require(production["services"]["firefox"]["build"]["dockerfile"] == "firefox/Dockerfile",
            "Standard Release recipe changed")
    production["services"]["firefox"]["build"]["dockerfile"] = "firefox/Dockerfile.esr"
    production["services"]["firefox"]["environment"]["KASM_FIREFOX_PROFILE"] = (
        "${KASM_FIREFOX_PROFILE:?existing Firefox profile relative to /home/kasm-user required}")
    production["services"]["firefox"]["environment"]["KASM_ALLOW_DOWNGRADE"] = "${KASM_ALLOW_DOWNGRADE:-0}"
    require(esr == production, "Production ESR Compose must differ only in Firefox recipe and explicit profile inputs")
    recipe = (root / "firefox/Dockerfile.esr").read_text()
    require(not re.search(r"(?im)^\s*ENV\s+APP_ARGS(?:\s|=)", recipe),
            "ESR image must not select a fresh profile by default")
    require('COPY firefox/select-esr-profile.py /opt/kasm-driver/select-esr-profile.py' in recipe
            and 'ARGS="$(python3 /opt/kasm-driver/select-esr-profile.py)" || exit 1' in recipe,
            "ESR startup must use the existing-profile guard")
    require('firefox-esr --version | grep -E "153\\.[0-9.]+esr"' in recipe,
            "ESR image must remain on the reviewed schema generation")
    require("RUN python3 verify-xpi.py companion.xpi --source extension" in recipe,
            "ESR image must verify the source-built unsigned XPI")
    require(not re.search(r"(?im)^\s*ENV\s+(?:MOZ_ALLOW_DOWNGRADE|KASM_ALLOW_DOWNGRADE)(?:\s|=)", recipe),
            "ESR image must not enable downgrade globally")
    require("--require-signature" not in recipe and "kasm-agent-signed.xpi" not in recipe,
            "Production ESR image must not depend on signing")
    isolated = yaml.safe_load((root / "docker-compose.esr-test.yml").read_text())
    require(isolated["services"]["driver"].get("volumes") == ["driver-ledger:/var/lib/kasm-driver"]
            and isolated["volumes"].get("driver-ledger") == {}, "Isolated ESR ledger must be project-scoped")
    require(isolated["services"]["driver"]["environment"].get("KASM_DRIVER_LEDGER_BOOTSTRAP") == "1", "Disposable ESR ledger must bootstrap on first start")
    require(isolated["services"]["firefox"]["environment"].get("APP_ARGS") == "-profile /esr-profile",
            "Only isolated ESR Compose selects the dedicated test profile")


def validate_isolated(root: Path) -> None:
    """Check isolated source topology, not rendered or deployed resources."""
    compose = yaml.safe_load((root / "docker-compose.release-acceptance.yml").read_text())
    services = compose["services"]
    expected_networks = {
        "init": set(),
        "firefox": {"acceptance-private", "acceptance-egress"},
        "driver": {"acceptance-private"},
        "gateway": {"acceptance-private", "acceptance-front"},
        "bootstrap": {"acceptance-private"},
    }
    expected_mounts = {
        "init": {"acceptance-managed:/managed", "acceptance-api:/api", "acceptance-gateway-auth:/auth"},
        "firefox": {"acceptance-profile:/home/kasm-user", "acceptance-managed:/usr/lib/mozilla/managed-storage:ro"},
        "driver": {"acceptance-managed:/run/managed:ro", "acceptance-api:/run/secrets:ro", "acceptance-ledger:/var/lib/kasm-driver"},
        "gateway": {"acceptance-gateway-auth:/run/gateway-auth:ro"},
        "bootstrap": {"acceptance-api:/run/secrets:ro"},
    }
    expected_builds = {
        "firefox": "firefox/Dockerfile",
        "driver": "driver/Dockerfile",
        "gateway": "firefox/Dockerfile.acceptance-gateway",
        "bootstrap": "scripts/Dockerfile.acceptance-bootstrap",
    }
    require(set(services) == set(expected_networks), "Isolated acceptance service inventory changed")
    require(compose["volumes"] == {
        "acceptance-profile": {}, "acceptance-managed": {}, "acceptance-ledger": {},
        "acceptance-api": {}, "acceptance-gateway-auth": {},
    }, "Isolated volumes must remain project-scoped named volumes")
    require(compose["networks"] == {
        "acceptance-private": {"internal": True},
        "acceptance-egress": {}, "acceptance-front": {},
    }, "Isolated networks must remain project-scoped with private internal network")
    require("name" not in compose, "Isolated project name must not be forced by source")
    for name, service in services.items():
        require(not service.get("ports"), f"Isolated {name} must not publish host ports")
        require(not service.get("privileged"), f"Isolated {name} must not be privileged")
        require("container_name" not in service and "volumes_from" not in service,
                f"Isolated {name} must not share explicitly named containers or mounts")
        require(set(service.get("networks", {})) == expected_networks[name],
                f"Isolated {name} network membership changed")
        if name == "init":
            require(service.get("network_mode") == "none", "Isolated init must have no network")
        else:
            require("network_mode" not in service, f"Isolated {name} must use declared networks")
        mounts = service.get("volumes", [])
        require(isinstance(mounts, list) and all(isinstance(m, str) for m in mounts)
                and len(mounts) == len(expected_mounts[name]) and set(mounts) == expected_mounts[name],
                f"Isolated {name} named mount contract changed")
        if name in expected_builds:
            require(service.get("build") == {"context": ".", "dockerfile": expected_builds[name]},
                    f"Isolated {name} build recipe changed")
        if name != "gateway":
            require(labels(service).get("traefik.enable") == "false",
                    f"Isolated {name} must not be routed directly")
            require("SERVICE_URL_GATEWAY_80" not in service.get("environment", {}),
                    f"Isolated {name} must not own the gateway route")
    require(services["driver"]["networks"] == {"acceptance-private": {"aliases": ["driver"]}},
            "Isolated driver alias changed")
    require(services["driver"].get("expose") == ["8080"], "Isolated driver internal port changed")
    require(services["firefox"].get("expose") == ["6901"], "Isolated browser internal port changed")
    require(set(services["gateway"].get("expose", [])) == {"80", "8081"},
            "Isolated gateway ports changed")
    require(services["gateway"].get("environment", {}).get("SERVICE_URL_GATEWAY_80") == "/",
            "Isolated gateway route declaration changed")
    require(services["driver"]["environment"].get("KASM_DRIVER_LEDGER_BOOTSTRAP") == "1", "Disposable acceptance ledger must bootstrap on first start")
    require(services["driver"].get("user") == "1000:1000"
            and services["driver"].get("cap_drop") == ["ALL"]
            and "no-new-privileges:true" in services["driver"].get("security_opt", []),
            "Isolated driver privilege contract changed")
    for name in ("firefox", "driver"):
        service = services[name]
        require("entrypoint" not in service and "command" not in service,
                f"Isolated {name} must inherit image startup")
        require(service.get("depends_on") == {"init": {"condition": "service_completed_successfully"}},
                f"Isolated {name} must wait for initialization")
    require(services["bootstrap"].get("user") == "1000:1000"
            and services["bootstrap"].get("command") == ["node", "/bootstrap.js"],
            "Isolated bootstrap execution contract changed")
    bootstrap_image = (root / "scripts/Dockerfile.acceptance-bootstrap").read_text().splitlines()
    require("COPY extension/manifest.json /extension-manifest.json" in bootstrap_image,
            "Isolated bootstrap must receive the reviewed source manifest")


def validate_esr_source_selection(reviewed_branch: str, reviewed_commit: str,
                                  configured_branch: str, configured_commit: str,
                                  configured_compose: str) -> None:
    """Compare read-back Coolify source fields with the reviewed checkout."""
    require(bool(reviewed_branch) and bool(re.fullmatch(r"[0-9a-f]{40}", reviewed_commit)),
            "A reviewed branch and full immutable commit SHA are required")
    require(configured_branch == reviewed_branch, "Coolify branch differs from reviewed branch")
    require(configured_commit == reviewed_commit,
            "Coolify git_commit_sha differs from reviewed commit; update the pin before deploying")
    require(configured_compose == "/docker-compose.esr.yml",
            "Coolify Compose location must be /docker-compose.esr.yml")


def validate_runtime() -> None:
    for name in RUNTIME_NAMES:
        require(bool(os.environ.get(name)), f"Required nonsecret deployment parameter is unset: {name}")
    host = os.environ["DRIVER_PUBLIC_HOST"]
    require(bool(re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?", host)), "DRIVER_PUBLIC_HOST must contain only a hostname, not a URL, port, path or rule")
    require(bool(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}", os.environ["DRIVER_IMAGE_TAG"])), "Invalid immutable image tag shape")
    for name in ("KASM_PROFILE_VOLUME", "KASM_DRIVER_LEDGER_VOLUME", "KASM_DOCKER_NETWORK", "TRAEFIK_HTTPS_ENTRYPOINT", "TRAEFIK_CERTRESOLVER"):
        require(bool(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", os.environ[name])), f"Invalid parameter shape: {name}")
    for name in ("BROWSER_AUTH_MIDDLEWARES", "BROWSER_SERVERSTRANSPORT"):
        require(bool(re.fullmatch(r"[A-Za-z0-9_@.,-]+", os.environ[name])), f"Invalid parameter shape: {name}")
        require("gzip" not in os.environ[name].lower(), "Gzip middleware is forbidden")
    require(os.environ["KASM_DRIVER_LEDGER_VOLUME"] != os.environ["KASM_PROFILE_VOLUME"], "Ledger and profile volumes must be distinct")
    require(os.environ.get("KASM_DRIVER_LEDGER_BOOTSTRAP", "0") in ("0", "1"), "Ledger bootstrap must be 0 or 1")
    require(len(os.environ["BROWSER_AUTH_MIDDLEWARES"].split(",")) >= 2, "Preserve both the Authelia and Kasm header-injection middlewares")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--runtime", action="store_true", help="Check required nonsecret deployment environment parameters; never prints values")
    parser.add_argument("--esr-source", nargs=3, metavar=("BRANCH", "SHA", "COMPOSE"),
                        help="Compare read-back Coolify source fields against the local reviewed Git branch and HEAD")
    args = parser.parse_args()
    try:
        validate(args.root)
        validate_isolated(args.root)
        validate_production_esr(args.root)
        if args.runtime:
            validate_runtime()
        if args.esr_source:
            def git(*command):
                return subprocess.check_output(["git", "-C", str(args.root), *command],
                                               text=True, stderr=subprocess.DEVNULL).strip()
            validate_esr_source_selection(git("branch", "--show-current"), git("rev-parse", "HEAD"),
                                          *args.esr_source)
            print("PASS: Coolify ESR branch, immutable commit and Compose path match reviewed checkout")
    except (CheckError, OSError, KeyError, ValueError, TypeError, yaml.YAMLError, subprocess.CalledProcessError) as error:
        # All messages here describe structure or parameter names, never values.
        if isinstance(error, CheckError):
            print(f"FAIL: {error}", file=sys.stderr)
        else:
            print(f"FAIL: Could not validate deployment source ({type(error).__name__})", file=sys.stderr)
        return 1
    print("PASS: deployment source controls (production, production ESR parity and isolated)" + (" and production runtime parameter shapes" if args.runtime else ""))
    print("NOT COVERED: Docker execution, live proxy/volume identity, signature trust, Firefox first boot, ChatGPT or rollback")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
