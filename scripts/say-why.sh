#!/bin/bash
# say-why.sh <command…>: runs a command of the checks. When it fails, its last lines stand on the page of the run, so that nobody has to sign in to read the log.
# The commands here print no secret: gitleaks runs with --redact.
log=$(mktemp); "$@" 2>&1 | tee "$log"; code=${PIPESTATUS[0]}
if [ "$code" != 0 ]; then
  words=$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log" | tail -c 3800 | sed 's/%/%25/g; s/\r//g' | awk '{printf "%s%%0A", $0}')
  echo "::error title=${1##*/} ${2:-}::$words"
fi
exit "$code"
