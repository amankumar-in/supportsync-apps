#!/bin/bash
# look-image.sh <image>: known faults in the packages of an image. A critical one that has a repair fails the check; the high ones are listed, each package once.
set -euo pipefail
cd "$(dirname "$0")/.."
found=$(mktemp); ./.tools/grype "docker:$1" -c .grype.yaml --only-fixed -o json > "$found" 2>/dev/null
list() { jq -r --arg s "$1" '[.matches[] | select(.vulnerability.severity == $s) | {n: .artifact.name, v: .artifact.version, t: .artifact.type, i: .vulnerability.id, f: (.vulnerability.fix.versions | join(", ")), p: (.artifact.locations[0].path // "")}] | group_by(.n + .v) | .[] | "\(.[0].n) \(.[0].v) (\(.[0].t)): \([.[].i] | unique | join(" ")), repaired in \(.[-1].f), \(.[0].p)"' "$found"; }
high=$(list High); critical=$(list Critical)
echo "High, can wait for the next versions:"; echo "${high:-none}"; echo; echo "Critical:"; echo "${critical:-none}"
[ -z "$critical" ]
