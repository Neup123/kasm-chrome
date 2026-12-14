#!/usr/bin/env bash
set -euo pipefail
# Only run on a disposable CI Docker host, never the production host.
: "${CI:?This smoke test is for disposable CI runners only}"
version=$(python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')
prefix="kasm-esr-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-1}"
network="$prefix-net"
driver="$prefix-driver"
browser="$prefix-firefox"
volume="$prefix-profile"
tmp=$(mktemp -d)
cleanup() {
  docker rm -f "$browser" "$driver" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  sudo rm -rf "$tmp"
}
trap cleanup EXIT
if [ "${SIGNED_RELEASE_SMOKE:-0}" = 1 ]; then
  # The actual production image recipe, built only on this disposable CI runner.
  # No deployment, registry push, shared host or existing profile.
  docker build -f firefox/Dockerfile -t "$prefix-firefox" .
else
  docker build -f firefox/Dockerfile.esr -t "$prefix-firefox" .
fi
docker build -f driver/Dockerfile -t "$prefix-driver" .
# Synthetic credentials are generated on the runner; never print or upload them.
python3 - "$tmp" <<'PY'
import json, pathlib, secrets, sys
p=pathlib.Path(sys.argv[1])
(p/'key').write_text(secrets.token_urlsafe(32))
(p/'managed').write_text(json.dumps({'name':'kasm-agent@chabad.gr','description':'Isolated CI fixture','type':'storage','data':{'wsUrl':'ws://driver:8080/ws','wsToken':secrets.token_urlsafe(32)}}))
(p/'browser.env').write_text('VNC_PW='+secrets.token_hex(12)+'\n')
PY
sudo chown 1000:1000 "$tmp/key" "$tmp/managed"
sudo chmod 0400 "$tmp/key" "$tmp/managed"
chmod 0600 "$tmp/browser.env"
docker network create --internal "$network"
docker volume create "$volume"
if [ "${SIGNED_RELEASE_SMOKE:-0}" = 1 ]; then
  docker run --rm --network none --user root --entrypoint /bin/sh \
    --mount "type=volume,src=$volume,dst=/esr-profile" "$prefix-firefox" \
    -c 'chown 1000:1000 /esr-profile && chmod 0700 /esr-profile'
fi
docker run -d --name "$driver" --network "$network" --network-alias driver \
  --mount "type=bind,src=$tmp/key,dst=/run/secrets/driver_api_key,readonly" \
  --mount "type=bind,src=$tmp/managed,dst=/run/secrets/driver_managed_storage,readonly" \
  "$prefix-driver"
docker run -d --name "$browser" --network "$network" --shm-size=512m \
  --env-file "$tmp/browser.env" --env "APP_ARGS=-profile /esr-profile" --mount "type=volume,src=$volume,dst=/esr-profile" \
  --mount "type=bind,src=$tmp/managed,dst=/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json,readonly" \
  "$prefix-firefox"
if [ "${SIGNED_RELEASE_SMOKE:-0}" = 1 ]; then
  browser_version=$(docker exec "$browser" firefox --version)
  printf '%s\n' "$browser_version"
  if printf '%s\n' "$browser_version" | grep -qi esr; then echo 'Expected Firefox Release, not ESR'; exit 1; fi
  docker exec "$browser" python3 -c 'import json; p=json.load(open("/etc/firefox/policies/policies.json"))["policies"]; assert "xpinstall.signatures.required" not in p.get("Preferences",{}); assert p["ExtensionSettings"]["kasm-agent@chabad.gr"]["installation_mode"]=="force_installed"'
  docker exec -i "$driver" node - "$version" --signed-release < scripts/esr-smoke.js
  docker exec -i "$browser" python3 - "$version" <<'PY'
import json, pathlib, sys, time
path = pathlib.Path('/esr-profile/extensions.json')
for _ in range(45):
    try:
        items=json.loads(path.read_text())['addons']
        addon=next(a for a in items if a['id']=='kasm-agent@chabad.gr')
        if addon.get('version') == sys.argv[1] and addon.get('active') is True and addon.get('signedState',-999) >= 2 and not addon.get('appDisabled') and not addon.get('userDisabled'):
            print('PASS: Firefox Release reports active signed extension',json.dumps({k:addon.get(k) for k in ('id','version','active','signedState','appDisabled','userDisabled')}))
            break
    except (OSError,ValueError,KeyError,StopIteration):
        pass
    time.sleep(1)
else:
    raise SystemExit('Firefox Release did not report active trusted signed extension')
PY
  # Full fixture suite already passed; keep this signature acceptance check bounded.
  echo 'PASS: stock Firefox Release signed policy installation and live bridge'
  exit 0
fi
docker exec "$browser" firefox-esr --version | tee "$tmp/esr-version"
grep -qi esr "$tmp/esr-version"
docker image inspect "$prefix-firefox" --format 'TESTED_ESR_IMAGE_ID {{.Id}}'
# Verify the actual Firefox installation record and installed XPI, not only
# the ready bridge. This reads the synthetic CI profile, never a live profile.
verify_unsigned_install() {
  docker exec -i "$browser" python3 - "$version" "$1" <<'PY'
import hashlib, json, pathlib, sys, time, zipfile
profile = pathlib.Path('/esr-profile')
extension_id = 'kasm-agent@chabad.gr'
built = pathlib.Path('/opt/kasm-driver/companion.xpi')
policy = json.loads(pathlib.Path('/etc/firefox/policies/policies.json').read_text())['policies']
assert policy['Preferences']['xpinstall.signatures.required'] == {'Value': False, 'Status': 'locked'}
assert policy['ExtensionSettings']['*'] == {'installation_mode': 'blocked'}
assert policy['ExtensionSettings'][extension_id] == {'installation_mode': 'force_installed', 'install_url': 'file:///opt/kasm-driver/companion.xpi'}
with zipfile.ZipFile(built) as archive:
    assert not any(name.startswith('META-INF/') for name in archive.namelist()), 'Expected unsigned source package'
    assert json.loads(archive.read('manifest.json'))['version'] == sys.argv[1]
expected = hashlib.sha256(built.read_bytes()).hexdigest()
for _ in range(45):
    try:
        addons = json.loads((profile/'extensions.json').read_text())['addons']
        addon = next(a for a in addons if a['id'] == extension_id)
        installed = profile/'extensions'/(extension_id+'.xpi')
        if (addon.get('version') == sys.argv[1] and addon.get('active') is True
                and addon.get('appDisabled') is False and addon.get('userDisabled') is False
                and isinstance(addon.get('signedState'), int) and addon['signedState'] < 2
                and installed.is_file() and hashlib.sha256(installed.read_bytes()).hexdigest() == expected):
            print('PASS: ESR active unsigned source extension', json.dumps({
                'phase': sys.argv[2], 'id': extension_id, 'version': addon['version'],
                'active': addon['active'], 'signedState': addon['signedState'],
                'appDisabled': addon['appDisabled'], 'userDisabled': addon['userDisabled'],
                'installed_xpi_sha256': expected, 'signature_entries_present': False
            }))
            break
    except (OSError, ValueError, KeyError, StopIteration):
        pass
    time.sleep(1)
else:
    raise SystemExit('ESR did not report active unsigned source-identical extension')
PY
}
# Only disposable synthetic fixture images may be exported by this harness.
shot_args=()
if [ -n "${RUNNER_TEMP:-}" ]; then shot_args+=(--save-fixture-shots); fi
docker exec -i "$driver" node - "$version" "${shot_args[@]}" < scripts/esr-smoke.js
verify_unsigned_install initial
docker restart "$driver"
docker exec -i "$driver" node - "$version" --after-restart "${shot_args[@]}" < scripts/esr-smoke.js
# Profile layout differs across Firefox versions. Verify the actual running
# process uses the intended mounted path, and print only synthetic-test
# diagnostics. The independent API readback after container restart remains
# the durability gate, not private SQLite schema/layout assumptions.
docker exec -i "$browser" python3 - <<'PY'
import pathlib, os, time
root=pathlib.Path('/esr-profile')
assert os.path.ismount(root), 'ESR profile is not a mount'
# Wait for Firefox background writes; no production data in this profile.
deadline=time.monotonic()+45
while time.monotonic()<deadline:
    if (root/'containers.json').is_file() and (root/'cookies.sqlite').is_file():
        break
    time.sleep(1)
else:
    print('Profile diagnostic: expected files missing from mounted path')
    for base in [root, pathlib.Path('/home/kasm-user/.mozilla/firefox'), pathlib.Path('/home/kasm-user/.config/mozilla/firefox')]:
        if base.exists():
            print(str(base), sorted(str(p.relative_to(base)) for p in base.rglob('containers.json')))
    raise SystemExit('Firefox did not write its profile into the intended volume')
print('PASS: actual Firefox profile files exist in the isolated mounted volume')
print('Profile diagnostic: local storage DB paths:', sorted(str(p.relative_to(root)) for p in root.rglob('data.sqlite')))
time.sleep(15)
PY
docker restart --time 30 "$browser"
docker exec -i "$driver" node - "$version" --after-restart --after-browser-restart "${shot_args[@]}" < scripts/esr-smoke.js
verify_unsigned_install browser-restart
if [ -n "${RUNNER_TEMP:-}" ]; then
  mkdir -p "$RUNNER_TEMP/kasm-esr-fixture-images"
  docker cp "$driver:/tmp/esr-smoke-fixture-images/." "$RUNNER_TEMP/kasm-esr-fixture-images/"
  test "$(find "$RUNNER_TEMP/kasm-esr-fixture-images" -maxdepth 1 -name '*.jpg' | wc -l)" -eq 6
fi
echo 'PASS: Kasm ESR restart, bridge reconnect and isolated fixture persistence'
