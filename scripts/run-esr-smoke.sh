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
ledger="$prefix-ledger"
negative_ledger="$prefix-ledger-negative"
negative_driver="$prefix-ledger-negative"
donor="$prefix-donor"
donor_home="$prefix-donor-home"
tmp=$(mktemp -d)
cleanup() {
  docker rm -f "$browser" "$driver" "$negative_driver" >/dev/null 2>&1 || true
  docker volume rm "$volume" "$donor" "$donor_home" "$ledger" "$negative_ledger" >/dev/null 2>&1 || true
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
docker volume create "$ledger"
docker volume create "$negative_ledger"
# Exercise the real image CMD with synthetic secrets and no browser or network.
# A refused start must be an application exit, not a Docker or timeout failure.
expect_ledger_refusal() {
  local flag="$1"; shift
  local code=0
  timeout 20s docker run --rm --name "$negative_driver" --network none \
    --env "KASM_DRIVER_LEDGER_BOOTSTRAP=$flag" \
    --mount "type=bind,src=$tmp/key,dst=/run/secrets/driver_api_key,readonly" \
    --mount "type=bind,src=$tmp/managed,dst=/run/secrets/driver_managed_storage,readonly" \
    "$@" "$prefix-driver" > "$tmp/ledger-refusal.log" 2>&1 || code=$?
  test "$code" = 1
  grep -Fq 'Driver configuration or acceptance ledger is invalid' "$tmp/ledger-refusal.log"
}
negative_mount="type=volume,src=$negative_ledger,dst=/var/lib/kasm-driver"
expect_ledger_refusal 1
expect_ledger_refusal 0 --mount "$negative_mount"
docker run --rm --network none --mount "$negative_mount" "$prefix-driver" node -e \
  'require("node:fs").writeFileSync("/var/lib/kasm-driver/foreign","keep")'
expect_ledger_refusal 1 --mount "$negative_mount"
docker run --rm --network none --mount "$negative_mount" "$prefix-driver" node -e \
  'const fs=require("node:fs"), p="/var/lib/kasm-driver/"; if(fs.readFileSync(p+"foreign","utf8")!=="keep" || fs.existsSync(p+"acceptance.sqlite")) process.exit(1); fs.unlinkSync(p+"foreign"); fs.writeFileSync(p+"acceptance.sqlite","corrupt")'
expect_ledger_refusal 1 --mount "$negative_mount"
docker run --rm --network none --mount "$negative_mount" "$prefix-driver" node -e \
  'const fs=require("node:fs"), p="/var/lib/kasm-driver/"; if(fs.readFileSync(p+"acceptance.sqlite","utf8")!=="corrupt") process.exit(1); fs.unlinkSync(p+"acceptance.sqlite"); fs.writeFileSync(p+".ledger-initialized","kasm-driver-ledger-v1\n")'
expect_ledger_refusal 1 --mount "$negative_mount"
docker run --rm --network none --mount "$negative_mount" "$prefix-driver" node -e \
  'const fs=require("node:fs"), p="/var/lib/kasm-driver/"; if(fs.existsSync(p+"acceptance.sqlite") || fs.readFileSync(p+".ledger-initialized","utf8")!=="kasm-driver-ledger-v1\n") process.exit(1)'
echo 'PASS: actual driver refuses missing mount, unapproved empty volume, foreign contents, corrupt database and marker-only interrupted initialization'
# Seed a compatible disposable donor profile via the isolated recipe.
# The separate signed Release smoke keeps its original explicit test profile.
profile_mount=/esr-profile
profile_args=(--env "APP_ARGS=-profile /esr-profile")
seed_volume="$volume"
seed_home_args=()
if [ "${SIGNED_RELEASE_SMOKE:-0}" != 1 ]; then
  docker volume create "$donor"
  docker volume create "$donor_home"
  seed_volume="$donor"
  seed_home_args=(--mount "type=volume,src=$donor_home,dst=/home/kasm-user")
fi
docker run --rm --network none --user root --entrypoint /bin/sh \
  --mount "type=volume,src=$seed_volume,dst=/esr-profile" "$prefix-firefox" \
  -c 'chown 1000:1000 /esr-profile && chmod 0700 /esr-profile'
start_driver() {
  docker run -d --name "$driver" --network "$network" --network-alias driver \
  --env "KASM_DRIVER_LEDGER_BOOTSTRAP=$1" \
  --mount "type=volume,src=$ledger,dst=/var/lib/kasm-driver" \
  --mount "type=bind,src=$tmp/key,dst=/run/secrets/driver_api_key,readonly" \
  --mount "type=bind,src=$tmp/managed,dst=/run/secrets/driver_managed_storage,readonly" \
  "$prefix-driver"
}
start_driver 1
docker run -d --name "$browser" --network "$network" --shm-size=512m \
  --env-file "$tmp/browser.env" "${profile_args[@]}" "${seed_home_args[@]}" --mount "type=volume,src=$seed_volume,dst=$profile_mount" \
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
# Establish original IDs and cookie/localStorage markers BEFORE migration.
docker exec -i "$driver" node - "$version" < scripts/esr-smoke.js
sleep 15
docker stop --time 30 "$browser"
docker rm "$browser"
# Copy only synthetic fixture data to a separate Release-shaped home volume.
# No production volume, real account or registry edit on the real host.
# Seed only a synthetic newer-version compatibility marker on ESR data.
profile_rel=.config/mozilla/firefox/kasm
docker run --rm --network none --user root --entrypoint /bin/sh \
  --mount "type=volume,src=$donor,dst=/donor,readonly" \
  --mount "type=volume,src=$donor_home,dst=/donor-home,readonly" \
  --mount "type=volume,src=$volume,dst=/home/kasm-user" "$prefix-firefox" \
  -c 'set -eu
    test -f /donor-home/.bashrc
    cp -a /donor-home/. /home/kasm-user/
    test -f /home/kasm-user/.bashrc
    p=/home/kasm-user/.config/mozilla/firefox/kasm
    # This is the disposable fixture copy, not a live profile.
    rm -rf "$p"
    mkdir -p "$p"
    cp -a /donor/. "$p/"
    printf "[Profile0]\nName=kasm\nIsRelative=1\nPath=kasm\nDefault=1\n\n[Install4F96D1932A9F858E]\nDefault=kasm\nLocked=1\n" > /home/kasm-user/.config/mozilla/firefox/profiles.ini
    chown -R 1000:1000 /home/kasm-user/.config/mozilla
    chown 1000:1000 /home/kasm-user/.config /home/kasm-user
    echo "PASS: full initialized Kasm home copied, not a blank home"
    test -s "$p/containers.json" && test -s "$p/cookies.sqlite" && test -s "$p/compatibility.ini"'
# Negative check: missing path must fail before Firefox runs.
if docker run --rm --network none --entrypoint python3 \
    --mount "type=volume,src=$volume,dst=/home/kasm-user" \
    --env KASM_FIREFOX_PROFILE=.mozilla/firefox/nonexistent "$prefix-firefox" \
    /opt/kasm-driver/select-esr-profile.py; then
  echo 'Missing explicit profile was accepted'; exit 1
fi
selected=$(docker run --rm --network none --entrypoint python3 \
    --mount "type=volume,src=$volume,dst=/home/kasm-user" \
    --env "KASM_FIREFOX_PROFILE=$profile_rel" "$prefix-firefox" \
    /opt/kasm-driver/select-esr-profile.py)
test "$selected" = "-profile /home/kasm-user/$profile_rel"
echo 'PASS: explicit copied-profile guard resolves expected path before startup'
# Change the synthetic copy to the exact documented Release 160 container schema.
# Keep the ESR donor intact; never use real account data.
docker run --rm -i --network none --user 1000:1000 --entrypoint python3 \
  --mount "type=volume,src=$volume,dst=/home/kasm-user" "$prefix-firefox" - <<'PY'
from pathlib import Path
import re, json
p=Path("/home/kasm-user/.config/mozilla/firefox/kasm/compatibility.ini")
original=p.read_text()
updated,count=re.subn(r"(?m)^LastVersion=[^\r\n]+", "LastVersion=160.0.1_20261201000000/20261201000000", original)
assert count==1
p.write_text(updated)
c=p.with_name("containers.json")
data=json.loads(c.read_text())
assert data["version"] == 6
assert sum(i.get("name","").startswith("ESR test ") for i in data["identities"]) == 2
data["version"]=8
data["siteAssociations"]={}
for i in data["identities"]:
    i.pop("l10nId",None)
c.write_text(json.dumps(data))
print("PASS: synthetic LastVersion=160.0.1 and containers schema 8; existing IDs and session data untouched")
PY
# Negative control: the selector must refuse the newer profile without opt-in.
docker run -d --name "$browser" --network "$network" --shm-size=512m \
  --env-file "$tmp/browser.env" --env "KASM_FIREFOX_PROFILE=$profile_rel" \
  --mount "type=volume,src=$volume,dst=/home/kasm-user" \
  --mount "type=bind,src=$tmp/managed,dst=/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json,readonly" \
  "$prefix-firefox"
docker exec -i "$driver" node - "$version" --expect-downgrade-block < scripts/esr-smoke.js
docker stop --time 30 "$browser"
docker rm "$browser"
docker run --rm --network none --entrypoint python3 \
  --mount "type=volume,src=$volume,dst=/home/kasm-user,readonly" "$prefix-firefox" \
  -c 'from pathlib import Path; p=Path("/home/kasm-user/.config/mozilla/firefox/kasm"); import json; assert "LastVersion=160.0.1_" in (p/"compatibility.ini").read_text(); assert json.loads((p/"containers.json").read_text())["version"]==8; print("PASS: newer-version marker and identity schema unchanged without opt-in")'
# Positive control: same copied volume, same explicit profile, native opt-in.
docker run -d --name "$browser" --network "$network" --shm-size=512m \
  --env-file "$tmp/browser.env" --env "KASM_FIREFOX_PROFILE=$profile_rel" --env KASM_ALLOW_DOWNGRADE=1 \
  --mount "type=volume,src=$volume,dst=/home/kasm-user" \
  --mount "type=bind,src=$tmp/managed,dst=/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json,readonly" \
  "$prefix-firefox"
if ! docker exec "$browser" firefox-esr --version | tee "$tmp/esr-version"; then
  docker inspect --format 'Browser startup state={{.State.Status}} exit={{.State.ExitCode}}' "$browser"
  docker logs "$browser" 2>&1 | grep -Eo 'ESR_PROFILE_[A-Z_]+|Permission denied|Operation not permitted|No such file or directory|Profile already exists|Copying default profile to home directory' | tail -30 || true
  exit 1
fi
grep -qi esr "$tmp/esr-version"
docker image inspect "$prefix-firefox" --format 'TESTED_ESR_IMAGE_ID {{.Id}}'
# Verify the actual Firefox installation record and installed XPI, not only
# the ready bridge. This reads the synthetic CI profile, never a live profile.
verify_unsigned_install() {
  docker exec -i "$browser" python3 - "$version" "$1" <<'PY'
import hashlib, json, os, pathlib, re, sys, time, zipfile
home = pathlib.Path("/home/kasm-user")
assert os.path.ismount(home), "Production home is not a mount"
assert "-profile /esr-profile" not in os.environ.get("APP_ARGS", ""), "Fresh-profile override inherited"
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
        profile = home / os.environ["KASM_FIREFOX_PROFILE"]
        assert profile.relative_to(home).as_posix() == ".config/mozilla/firefox/kasm"
        # Observe a real browser process using the explicit native argument.
        def selected_by_process():
            for process in pathlib.Path("/proc").glob("[0-9]*/cmdline"):
                try:
                    args = process.read_bytes().split(b"\0")
                    if b"-profile" in args and args[args.index(b"-profile") + 1] == os.fsencode(profile) and ((b"--allow-downgrade" in args or b"-allow-downgrade" in args) == (sys.argv[2]=="initial")):
                        return True
                except (OSError, IndexError):
                    pass
            return False
        assert selected_by_process(), "No running browser process selected the copied path with the expected downgrade flag"
        current=json.loads((profile/"containers.json").read_text())
        backups=list(profile.glob(".kasm-containers-before-downgrade-*"))
        assert len(backups)==1 and backups[0].stat().st_mode & 0o777 == 0o600
        previous=json.loads(backups[0].read_text())
        assert previous["version"]==8 and current["version"]==6
        assert current["lastUserContextId"]==previous["lastUserContextId"]
        assert [{k:v for k,v in x.items() if k!="l10nId"} for x in current["identities"]]==previous["identities"]
        print("PASS: container schema 8 to 6, exact identity fields and counter preserved; one private metadata backup")
        assert re.search(r"(?m)^LastVersion=153\.", (profile/"compatibility.ini").read_text()), "ESR did not update compatibility marker"
        assert profile.resolve().is_relative_to(home.resolve()), 'Profile escaped home volume'
        addons = json.loads((profile/'extensions.json').read_text())['addons']
        addon = next(a for a in addons if a['id'] == extension_id)
        installed = profile/'extensions'/(extension_id+'.xpi')
        if (addon.get('version') == sys.argv[1] and addon.get('active') is True
                and addon.get('appDisabled') is False and addon.get('userDisabled') is False
                and isinstance(addon.get('signedState'), int) and addon['signedState'] < 2
                and installed.is_file() and hashlib.sha256(installed.read_bytes()).hexdigest() == expected):
            print('PASS: ESR 153 selected preserved profile; phase='+sys.argv[2])
            print('PASS: ESR home profile path', profile.relative_to(home))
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
docker exec -i "$driver" node - "$version" --after-restart --after-profile-copy "${shot_args[@]}" < scripts/esr-smoke.js
verify_unsigned_install initial | tee "$tmp/initial-install"
docker restart "$driver"
docker exec -i "$driver" node - "$version" --after-restart "${shot_args[@]}" < scripts/esr-smoke.js
# Allow Firefox to flush the fixture cookie and local storage to the home volume.
sleep 15
docker stop --time 30 "$browser"
docker rm "$browser"
# Ordinary restart after conversion must work with downgrade protection back on.
docker run -d --name "$browser" --network "$network" --shm-size=512m \
  --env-file "$tmp/browser.env" --env "KASM_FIREFOX_PROFILE=$profile_rel" \
  --mount "type=volume,src=$volume,dst=/home/kasm-user" \
  --mount "type=bind,src=$tmp/managed,dst=/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json,readonly" \
  "$prefix-firefox"
docker exec -i "$driver" node - "$version" --after-restart --after-browser-restart "${shot_args[@]}" < scripts/esr-smoke.js
verify_unsigned_install browser-restart | tee "$tmp/restarted-install"
# Same profile path and API fixture identities after restart, not a new profile.
diff <(grep '^PASS: ESR home profile path ' "$tmp/initial-install") <(grep '^PASS: ESR home profile path ' "$tmp/restarted-install")
echo 'PASS: production home mount and exact profile path preserved after browser restart'
# Explicit planned shutdown control. Inject only a synthetic hold for refusal.
# Never send an actual close to a consent or modal dialog.
docker exec --user 1000:1000 "$browser" sh -c 'd=$(cat /tmp/kasm-firefox-shutdown-current); test ! -e "$d/hold"; (set -C; echo synthetic > "$d/hold")'
boot_before=$(docker inspect --format '{{.State.Running}} {{.State.StartedAt}}' "$browser")
browser_id=$(docker inspect --format '{{.Id}}' "$browser")
if bash scripts/planned-stop-esr.sh "$browser_id" > "$tmp/planned-refusal" 2>&1; then
  echo 'Unexpected success with an existing shutdown hold'; exit 1
fi
cat "$tmp/planned-refusal"
grep -q 'Existing shutdown hold' "$tmp/planned-refusal"
grep -q 'PLANNED STOP REFUSED' "$tmp/planned-refusal"
! grep -q '^PLANNED STOP REQUEST' "$tmp/planned-refusal"
test "$boot_before" = "$(docker inspect --format '{{.State.Running}} {{.State.StartedAt}}' "$browser")"
docker exec --user 1000:1000 "$browser" sh -c 'd=$(cat /tmp/kasm-firefox-shutdown-current); test "$(cat "$d/hold")" = synthetic; test ! -e "$d/exit"; rm "$d/hold"'
echo 'PASS: duplicate planned shutdown refused; container boot unchanged'
# CI-only TLS termination; no published ports, no changes to either application image.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$tmp/tls-key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1
sudo chown 1000:1000 "$tmp/tls-key.pem"
sudo chmod 0400 "$tmp/tls-key.pem"
chmod 0644 "$tmp/cert.pem"
# Mount only fixture files, not browser credentials or profile data.
run_python_probe() {
  local phase="$1"
  local receipt_mount=()
  if [ "$phase" = after ]; then
    receipt_mount=(--mount "type=bind,src=$tmp/python-probe-before.json,dst=/fixture/python-probe-before.json,readonly")
  fi
  docker run --rm --network "$network" --user 1000:1000 --env CI=true \
    --entrypoint python3 \
    --mount "type=bind,src=$PWD/scripts,dst=/source,readonly" \
    --mount "type=bind,src=$tmp/key,dst=/fixture/key,readonly" \
    --mount "type=bind,src=$tmp/cert.pem,dst=/fixture/cert.pem,readonly" \
    --mount "type=bind,src=$tmp/tls-key.pem,dst=/fixture/tls-key.pem,readonly" \
    "${receipt_mount[@]}" "$prefix-firefox" /source/ci-acceptance-probe.py "$phase" "$version"
}
docker exec -i "$driver" node - "$version" --prepare-planned-shutdown < scripts/esr-smoke.js
run_python_probe before > "$tmp/python-probe-before.json"
chmod 0644 "$tmp/python-probe-before.json"
echo 'PASS: actual Python HTTPS acceptance-before against native Firefox'
# No artificial sleep between marker write and normal window close.
bash scripts/planned-stop-esr.sh "$browser_id" | tee "$tmp/planned-shutdown"
grep -q '^SHUTDOWN VERIFIED {' "$tmp/planned-shutdown"
grep -q '^PLANNED STOP VERIFIED ' "$tmp/planned-shutdown"
test "$(docker inspect --format '{{.State.Running}}' "$browser_id")" = false
docker rm "$browser"
# Both processes stop before either replacement starts. Save only synthetic
# test harness metadata/screenshots, not browser credentials or state.
old_driver=$(docker inspect --format '{{.Id}}' "$driver")
docker cp "$driver:/tmp/esr-smoke-identities.json" "$tmp/identities"
if [ -n "${RUNNER_TEMP:-}" ]; then
  mkdir -p "$RUNNER_TEMP/kasm-esr-fixture-images"
  docker cp "$driver:/tmp/esr-smoke-fixture-images/." "$RUNNER_TEMP/kasm-esr-fixture-images/"
fi
docker stop "$driver"
test "$(docker inspect --format '{{.State.Running}}' "$driver")" = false
docker rm "$driver"
start_driver 0
test "$(docker inspect --format '{{.Id}}' "$driver")" != "$old_driver"
test "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/kasm-driver"}}{{.Name}}{{end}}{{end}}' "$driver")" = "$ledger"
docker exec -i "$driver" sh -c 'cat >/tmp/esr-smoke-identities.json' < "$tmp/identities"
docker exec "$driver" test -f /var/lib/kasm-driver/.ledger-initialized
echo 'PASS: both services stopped, driver recreated with original acceptance ledger volume and bootstrap disabled'
docker run -d --name "$browser" --network "$network" --shm-size=512m \
  --env-file "$tmp/browser.env" --env "KASM_FIREFOX_PROFILE=$profile_rel" \
  --mount "type=volume,src=$volume,dst=/home/kasm-user" \
  --mount "type=bind,src=$tmp/managed,dst=/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json,readonly" \
  "$prefix-firefox"
run_python_probe after > "$tmp/python-probe-after.json"
echo 'PASS: actual Python HTTPS acceptance-after rejects retained ID and accepts fresh read after dual recreation'
docker exec -i "$driver" node - "$version" --after-restart --after-planned-shutdown "${shot_args[@]}" < scripts/esr-smoke.js
verify_unsigned_install browser-restart
if [ -n "${RUNNER_TEMP:-}" ]; then
  mkdir -p "$RUNNER_TEMP/kasm-esr-fixture-images"
  docker cp "$driver:/tmp/esr-smoke-fixture-images/." "$RUNNER_TEMP/kasm-esr-fixture-images/"
  test "$(find "$RUNNER_TEMP/kasm-esr-fixture-images" -maxdepth 1 -name '*.jpg' | wc -l)" -eq 8
fi
echo 'PASS: Kasm ESR restart, bridge reconnect and isolated fixture persistence'
