#!/usr/bin/env bash
# Explicit planned stop for one isolated ESR candidate. Quiesce callers first.
# Never use concurrently with another stop/restart/recreate/deploy operation.
set -euo pipefail
if [ "$#" -ne 3 ]; then
  echo 'usage: bash scripts/planned-stop-esr.sh PROJECT COMPOSE_FILE PROJECT_DIRECTORY' >&2
  exit 2
fi
project=$1
file=$2
directory=$3
id=$(docker compose --project-directory "$directory" -p "$project" -f "$file" ps -q firefox)
if [[ ! "$id" =~ ^[0-9a-f]{12,64}$ ]]; then
  echo 'PLANNED STOP REFUSED: expected exactly one running firefox container' >&2
  exit 1
fi
id=$(docker inspect --format '{{.Id}}' "$id")
before=$(docker inspect --format '{{.State.Running}} {{.State.StartedAt}}' "$id")
if [[ "$before" != true\ * ]]; then
  echo 'PLANNED STOP REFUSED: target not running' >&2
  exit 1
fi
# The in-container hook is the sole authority for verified orderly exit.
# No stop command on any nonzero exit, missing receipt, or changed boot.
rc=0
receipt=$(docker exec --user 1000:1000 "$id" python3 /opt/kasm-driver/orderly-shutdown.py) || rc=$?
printf '%s\n' "$receipt"
if [ "$rc" -ne 0 ] || ! grep -q '^SHUTDOWN VERIFIED {' <<< "$receipt"; then
  echo "PLANNED STOP REFUSED: hook exit=$rc or missing verification; no stop requested" >&2
  exit 1
fi
after=$(docker inspect --format '{{.State.Running}} {{.State.StartedAt}}' "$id")
if [ "$before" != "$after" ]; then
  echo 'PLANNED STOP REFUSED: target boot changed' >&2
  exit 1
fi
echo "PLANNED STOP REQUEST id=$id"
# Target exactly the checked container, not a new service lookup or pre_stop retry.
docker stop --time 10 "$id" >/dev/null
test "$(docker inspect --format '{{.State.Running}}' "$id")" = false
echo "PLANNED STOP VERIFIED id=$id"
