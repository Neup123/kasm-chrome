#!/usr/bin/env bash
set -euo pipefail
# Only run on a disposable CI Docker host, never the production host.
: "${CI:?This smoke test is for disposable CI runners only}"
# Backup/restore is deliberately restricted to fresh GitHub-hosted CI runners.
if [ "${SIGNED_RELEASE_BACKUP_SMOKE:-0}" = 1 ] || [ "${ESR_BACKUP_SMOKE:-0}" = 1 ]; then
  test "${GITHUB_ACTIONS:-}" = true
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
  if [ "${SIGNED_RELEASE_BACKUP_SMOKE:-0}" = 1 ]; then
    test "${ESR_BACKUP_SMOKE:-0}" = 0
    test "${SIGNED_RELEASE_SMOKE:-0}" = 1
    test "${SIGNED_RELEASE_RESTART_SMOKE:-0}" = 1
  else
    test "${SIGNED_RELEASE_SMOKE:-0}" = 0
  fi
fi
# A rollback rehearsal uses only an ancestor source tree and the disposable copy.
if [ -n "${ESR_ROLLBACK_REF:-}" ]; then
  test "${ESR_BACKUP_SMOKE:-0}" = 1
  test "${SIGNED_RELEASE_SMOKE:-0}" = 0
  test "${GITHUB_ACTIONS:-}" = true
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
  test "$(git rev-parse --verify "${ESR_ROLLBACK_REF}^{commit}")" = "$ESR_ROLLBACK_REF"
  git merge-base --is-ancestor "$ESR_ROLLBACK_REF" HEAD
fi
version=$(python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')
prefix="kasm-esr-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-1}"
network="$prefix-net"
driver="$prefix-driver"
browser="$prefix-firefox"
volume="$prefix-profile"
tmp=$(mktemp -d)
restored_volume=
preupgrade_restored=
cleanup() {
  docker rm -f "$browser" "$driver" >/dev/null 2>&1 || true
  if [ -n "$restored_volume" ]; then docker volume rm "$restored_volume" >/dev/null 2>&1 || true; fi
  if [ -n "$preupgrade_restored" ]; then docker volume rm "$preupgrade_restored" >/dev/null 2>&1 || true; fi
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
if [ -n "${ESR_ROLLBACK_REF:-}" ]; then
  mkdir "$tmp/prior-source"
  git archive "$ESR_ROLLBACK_REF" | tar -xf - -C "$tmp/prior-source"
  prior_version=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$tmp/prior-source/extension/manifest.json")
  test "$prior_version" != "$version"
  cmp firefox/Dockerfile.esr "$tmp/prior-source/firefox/Dockerfile.esr"
  docker build -f "$tmp/prior-source/firefox/Dockerfile.esr" -t "$prefix-prior-firefox" "$tmp/prior-source"
  prior_image=$(docker image inspect --format '{{.Id}}' "$prefix-prior-firefox")
  test "$prior_image" != "$(docker image inspect --format '{{.Id}}' "$prefix-firefox")"
  printf 'PASS: distinct prior ESR image built from %s; extension %s; image %s\n' "$ESR_ROLLBACK_REF" "$prior_version" "$prior_image"
fi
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
start_browser() {
  local profile="$1"
  local image="${2:-$prefix-firefox}"
  docker run -d --name "$browser" --network "$network" --shm-size=512m \
    --env-file "$tmp/browser.env" --env "APP_ARGS=-profile /esr-profile" --mount "type=volume,src=$profile,dst=/esr-profile" \
    --mount "type=bind,src=$tmp/managed,dst=/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json,readonly" \
    "$image"
}
wait_profile_writes() {
docker exec -i "$browser" python3 - <<'PY'
import pathlib, os, time
root=pathlib.Path('/esr-profile')
assert os.path.ismount(root), 'CI profile is not a mount'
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
}
profile_mount() {
  docker inspect --format '{{range .Mounts}}{{if eq .Destination "/esr-profile"}}{{.Name}}{{end}}{{end}}' "$browser"
}
# Shared stopped-profile archive and restore operations. No profile metadata edits.
archive_profile() {
  local source="$1" backup_dir="$2"
  mkdir -m 700 "$backup_dir"
  docker run --rm --network none --user root --entrypoint /bin/sh \
    --mount "type=volume,src=$source,dst=/source,readonly" \
    --mount "type=bind,src=$backup_dir,dst=/archive" "$prefix-firefox" -ec '
      umask 077
      test -s /source/containers.json
      test -s /source/cookies.sqlite
      tar -C /source -cpf /archive/profile.tar .
      test -s /archive/profile.tar
      cd /archive
      sha256sum profile.tar > profile.sha256
      sha256sum -c profile.sha256 >/dev/null
      tar -tf profile.tar >/dev/null
    '
  echo 'PASS: stopped synthetic profile archived from read-only volume; archive checksum verified'
}
restore_profile() {
  local target="$1" backup_dir="$2"
  if docker volume inspect "$target" >/dev/null 2>&1; then
    echo 'Restore target already exists; refusing to overwrite'
    exit 1
  fi
  docker volume create "$target" >/dev/null
  docker run --rm --network none --user root --entrypoint /bin/sh \
    --mount "type=volume,src=$target,dst=/restore,volume-nocopy" \
    --mount "type=bind,src=$backup_dir,dst=/archive,readonly" "$prefix-firefox" -ec '
      test -z "$(ls -A /restore)"
      cd /archive
      sha256sum -c profile.sha256 >/dev/null
      tar --numeric-owner --same-permissions -C /restore -xpf profile.tar
      test -s /restore/containers.json
      test -s /restore/cookies.sqlite
      test "$(stat -c %u /restore)" = 1000
    '
  echo 'PASS: checksum-verified archive restored into a separate empty volume'
}
# Only allowlisted observations; never print raw addon records or status bodies.
diagnose_rollback() {
  docker exec -i "$browser" python3 - <<'PY'
import json, pathlib
try:
    addons=json.loads(pathlib.Path('/esr-profile/extensions.json').read_text())['addons']
    addon=next((a for a in addons if a['id']=='kasm-agent@chabad.gr'), None)
    print('ROLLBACK_ADDON '+json.dumps(None if addon is None else {k:addon.get(k) for k in ('version','active','appDisabled','userDisabled','signedState')}))
except (OSError,ValueError,KeyError):
    print('ROLLBACK_ADDON unavailable')
PY
  docker exec -i "$driver" node - <<'JS'
const fs=require('node:fs');
(async()=>{
  try {
    const key=fs.readFileSync('/run/secrets/driver_api_key','utf8').trim();
    const r=await fetch('http://127.0.0.1:8080/agent-driver/v1/status',{headers:{'X-API-Key':key},signal:AbortSignal.timeout(10000)});
    const b=(await r.json()).result?.bridge;
    console.log('ROLLBACK_BRIDGE '+JSON.stringify({httpStatus:r.status,state:b?.state??null,extensionVersion:b?.extensionVersion??null}));
  } catch { console.log('ROLLBACK_BRIDGE unavailable'); }
})();
JS
}
# The controlled rollback path is independent of the existing same-image smoke.
# Each readback retains strict assertions; failed stages do not suppress recovery.
stop_browser() {
  docker stop --time 30 "$browser" >/dev/null
  test "$(docker inspect --format '{{.State.Running}}' "$browser")" = false
  docker rm "$browser" >/dev/null
}
readback_stage() {
  local label="$1" expected="$2" rc
  if docker exec -i "$driver" node - "$expected" --after-restart --diagnostic < scripts/esr-smoke.js; then
    echo "$label PASS"
    return 0
  else
    rc=$?
    echo "$label FAIL exit=$rc"
    return "$rc"
  fi
}
if [ -n "${ESR_ROLLBACK_REF:-}" ]; then
  candidate_image=$(docker image inspect --format '{{.Id}}' "$prefix-firefox")
  start_browser "$volume" "$prior_image"
  test "$(profile_mount)" = "$volume"
  test "$(docker inspect --format '{{.Image}}' "$browser")" = "$prior_image"
  prior_browser_version=$(docker exec "$browser" firefox-esr --version)
  docker exec -i "$driver" node - "$prior_version" < scripts/esr-smoke.js
  echo 'DIAGNOSTIC_STAGE baseline'
  diagnose_rollback
  wait_profile_writes
  before=$(docker inspect --format '{{.State.StartedAt}}' "$browser")
  docker restart --time 30 "$browser"
  test "$(docker inspect --format '{{.State.StartedAt}}' "$browser")" != "$before"
  test "$(profile_mount)" = "$volume"
  failed=0
  readback_stage PRIOR_RESTART_RESULT "$prior_version" || failed=1
  wait_profile_writes
  stop_browser
  preupgrade_backup="$tmp/preupgrade-backup"
  archive_profile "$volume" "$preupgrade_backup"
  restored_volume="$prefix-restored-profile"
  test "$restored_volume" != "$volume"
  restore_profile "$restored_volume" "$preupgrade_backup"
  start_browser "$restored_volume" "$prior_image"
  test "$(profile_mount)" = "$restored_volume"
  test "$(docker inspect --format '{{.Image}}' "$browser")" = "$prior_image"
  readback_stage PRIOR_RESTORE_RESULT "$prior_version" || failed=1
  echo 'DIAGNOSTIC_STAGE prior_restore'
  diagnose_rollback
  stop_browser
  start_browser "$restored_volume" "$candidate_image"
  test "$(profile_mount)" = "$restored_volume"
  test "$(docker inspect --format '{{.Image}}' "$browser")" = "$candidate_image"
  test "$(docker exec "$browser" firefox-esr --version)" = "$prior_browser_version"
  readback_stage UPGRADE_RESULT "$version" || failed=1
  echo 'DIAGNOSTIC_STAGE upgrade'
  diagnose_rollback
  stop_browser
  start_browser "$restored_volume" "$prior_image"
  test "$(profile_mount)" = "$restored_volume"
  test "$(docker inspect --format '{{.Image}}' "$browser")" = "$prior_image"
  # Direct downgrade is a diagnostic outcome, not the snapshot recovery gate.
  readback_stage DIRECT_ROLLBACK_RESULT "$prior_version" || true
  echo 'DIAGNOSTIC_STAGE direct_downgrade'
  diagnose_rollback
  stop_browser
  preupgrade_restored="$prefix-preupgrade-restored"
  test "$preupgrade_restored" != "$volume"
  test "$preupgrade_restored" != "$restored_volume"
  restore_profile "$preupgrade_restored" "$preupgrade_backup"
  start_browser "$preupgrade_restored" "$prior_image"
  test "$(profile_mount)" = "$preupgrade_restored"
  test "$(docker inspect --format '{{.Image}}' "$browser")" = "$prior_image"
  test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$browser")" = "$network"
  test "$(docker exec "$browser" firefox-esr --version)" = "$prior_browser_version"
  readback_stage SNAPSHOT_ROLLBACK_RESULT "$prior_version" || failed=1
  echo 'DIAGNOSTIC_STAGE snapshot_rollback'
  diagnose_rollback
  docker volume inspect "$restored_volume" >/dev/null
  docker volume inspect "$volume" >/dev/null
  docker run --rm --network none --user root --entrypoint /bin/sh \
    --mount "type=volume,src=$volume,dst=/source,readonly" \
    --mount "type=bind,src=$preupgrade_backup,dst=/archive,readonly" "$prefix-firefox" -ec '
      cd /archive
      sha256sum -c profile.sha256
      tar -C /source -dpf /archive/profile.tar
    '
  echo 'PASS: original pre-upgrade source volume retained and archive comparison unchanged'
  exit "$failed"
fi
start_browser "$volume"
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
  echo 'PASS: stock Firefox Release signed policy installation and live bridge'
  # Keep the existing signature smoke bounded unless the CI-only restart job opts in.
  if [ "${SIGNED_RELEASE_RESTART_SMOKE:-0}" != 1 ]; then exit 0; fi
  mode=(--signed-release)
else
  docker exec "$browser" firefox-esr --version
  docker exec -i "$driver" node - "$version" < scripts/esr-smoke.js
  mode=()
fi
# Check the fresh CI volume identity, not any existing profile or mount.
test "$(profile_mount)" = "$volume"
driver_started=$(docker inspect --format '{{.State.StartedAt}}' "$driver")
docker restart "$driver"
test "$(docker inspect --format '{{.State.StartedAt}}' "$driver")" != "$driver_started"
docker exec -i "$driver" node - "$version" "${mode[@]}" --after-restart < scripts/esr-smoke.js
echo 'PASS: disposable driver restart, reconnection and fixture readback'
# Profile layout differs across Firefox versions. Verify the actual running
# process uses the intended mounted path, and print only synthetic-test
# diagnostics. The independent API readback after container restart remains
# the durability gate, not private SQLite schema/layout assumptions.
wait_profile_writes
browser_started=$(docker inspect --format '{{.State.StartedAt}}' "$browser")
docker restart --time 30 "$browser"
test "$(docker inspect --format '{{.State.StartedAt}}' "$browser")" != "$browser_started"
test "$(profile_mount)" = "$volume"
docker exec -i "$driver" node - "$version" "${mode[@]}" --after-restart < scripts/esr-smoke.js
if [ "${SIGNED_RELEASE_SMOKE:-0}" = 1 ]; then
  docker exec -i "$browser" python3 - "$version" <<'PY'
import json, pathlib, sys, time
path = pathlib.Path('/esr-profile/extensions.json')
for _ in range(45):
    try:
        addon=next(a for a in json.loads(path.read_text())['addons'] if a['id']=='kasm-agent@chabad.gr')
        if addon.get('version') == sys.argv[1] and addon.get('active') is True and addon.get('signedState',-999) >= 2 and not addon.get('appDisabled') and not addon.get('userDisabled'):
            print('PASS: same active signed version after Firefox restart',json.dumps({k:addon.get(k) for k in ('id','version','active','signedState','appDisabled','userDisabled')}))
            break
    except (OSError,ValueError,KeyError,StopIteration):
        pass
    time.sleep(1)
else:
    raise SystemExit('Firefox Release did not report active trusted signed extension after restart')
PY
  echo 'PASS: signed Firefox Release restart, same isolated CI profile and fixture persistence'
else
  echo 'PASS: Kasm ESR restart, bridge reconnect and isolated fixture persistence'
fi

# Reuse the already-seeded synthetic fixture and readback helper; no live profile.
if [ "${SIGNED_RELEASE_BACKUP_SMOKE:-0}" = 1 ] || [ "${ESR_BACKUP_SMOKE:-0}" = 1 ]; then
  original_id=$(docker inspect --format '{{.Id}}' "$browser")
  original_image=$(docker inspect --format '{{.Image}}' "$browser")
  test "$(profile_mount)" = "$volume"
  docker stop --time 30 "$browser" >/dev/null
  test "$(docker inspect --format '{{.State.Running}}' "$browser")" = false
  docker rm "$browser" >/dev/null

  backup_dir="$tmp/profile-backup"
  archive_profile "$volume" "$backup_dir"
  restored_volume="$prefix-restored-profile"
  test "$restored_volume" != "$volume"
  restore_profile "$restored_volume" "$backup_dir"

  start_browser "$restored_volume"
  test "$(docker inspect --format '{{.Id}}' "$browser")" != "$original_id"
  test "$(docker inspect --format '{{.Image}}' "$browser")" = "$original_image"
  test "$(profile_mount)" = "$restored_volume"
  docker volume inspect "$volume" >/dev/null
  docker exec -i "$driver" node - "$version" "${mode[@]}" --after-restart < scripts/esr-smoke.js
  if [ "${SIGNED_RELEASE_SMOKE:-0}" = 1 ]; then
    docker exec -i "$browser" python3 - "$version" <<'PY'
import json, pathlib, sys, time
path = pathlib.Path('/esr-profile/extensions.json')
for _ in range(45):
    try:
        addon=next(a for a in json.loads(path.read_text())['addons'] if a['id']=='kasm-agent@chabad.gr')
        if addon.get('version') == sys.argv[1] and addon.get('active') is True and addon.get('signedState',-999) >= 2 and not addon.get('appDisabled') and not addon.get('userDisabled'):
            print('PASS: restored profile reports active signed extension',json.dumps({k:addon.get(k) for k in ('id','version','active','signedState','appDisabled','userDisabled')}))
            break
    except (OSError,ValueError,KeyError,StopIteration):
        pass
    time.sleep(1)
else:
    raise SystemExit('Restored Firefox profile did not report active trusted signed extension')
PY
    echo 'PASS: recreated signed browser on restored CI volume; original volume retained; independent markers read without reseeding'
  else
    docker exec "$browser" firefox-esr --version
    echo 'PASS: recreated unsigned ESR browser on restored CI volume; independent markers read without reseeding'
  fi
  # Prove the original stopped source still matches the archived snapshot.
  docker run --rm --network none --user root --entrypoint /bin/sh \
    --mount "type=volume,src=$volume,dst=/source,readonly" \
    --mount "type=bind,src=$backup_dir,dst=/archive,readonly" "$prefix-firefox" -ec '
      cd /archive
      sha256sum -c profile.sha256
      tar -C /source -dpf /archive/profile.tar
    '
  echo 'PASS: original source volume retained and archive comparison unchanged'
fi
