#!/usr/bin/env bash
set -euo pipefail

log=$(mktemp)
trap 'rm -f "$log"' EXIT
for delay in 15 45 0; do
  if ./gradlew "$@" 2>&1 | tee "$log"; then
    exit 0
  fi
  if [[ $delay == 0 ]] || ! grep -Eq 'Received status code (429|502|503|504) from server' "$log"; then
    exit 1
  fi
  echo "Dependency server unavailable. Retrying in $delay seconds."
  sleep "$delay"
done
